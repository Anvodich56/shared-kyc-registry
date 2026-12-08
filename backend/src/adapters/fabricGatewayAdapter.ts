import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CallerIdentity } from '../middleware/orgAuth';
import { BlockchainAdapter, BlockRecord, KycRecord } from './types';

export interface OrgPeerConfig {
  mspId: string;
  peerEndpoint: string;
  peerHostAlias: string;
  cryptoPath: string;
  userDomain: string;
}

export interface FabricConfig {
  channelName: string;
  chaincodeName: string;
  orgs: Record<string, OrgPeerConfig>;
}

/**
 * Production Hyperledger Fabric Gateway Adapter (BLOCKCHAIN_MODE=fabric).
 * Uses distinct per-org MSP identities + submitAsync() to capture real transactionId and blockNumber from peers.
 */
export class FabricGatewayAdapter implements BlockchainAdapter {
  readonly mode = 'fabric' as const;
  private readonly cfg: FabricConfig;
  private readonly committedBlocks: BlockRecord[] = [];

  constructor(cfg: FabricConfig) {
    this.cfg = cfg;
  }

  private async withContract<T>(
    caller: CallerIdentity,
    fn: (contract: {
      submitAsync: Function;
      evaluateTransaction: Function;
    }) => Promise<T>
  ): Promise<T> {
    const orgCfg = this.cfg.orgs[caller.mspId];
    if (!orgCfg || !orgCfg.cryptoPath) {
      throw new Error(`Fabric cryptoPath not configured for MSP "${caller.mspId}".`);
    }

    const grpc = await import('@grpc/grpc-js');
    const fabricGateway = await import('@hyperledger/fabric-gateway');

    const userDir = `User1@${orgCfg.userDomain}`;
    const certDir = path.join(orgCfg.cryptoPath, 'users', userDir, 'msp', 'signcerts');
    const keyDir = path.join(orgCfg.cryptoPath, 'users', userDir, 'msp', 'keystore');
    const tlsCertPath = path.join(orgCfg.cryptoPath, 'peers', orgCfg.peerHostAlias, 'tls', 'ca.crt');

    const certFiles = fs.readdirSync(certDir);
    const keyFiles = fs.readdirSync(keyDir);

    const certificate = fs.readFileSync(path.join(certDir, certFiles[0]));
    const privateKeyPem = fs.readFileSync(path.join(keyDir, keyFiles[0]));
    const tlsRootCert = fs.readFileSync(tlsCertPath);

    const client = new grpc.Client(
      orgCfg.peerEndpoint,
      grpc.credentials.createSsl(tlsRootCert),
      { 'grpc.ssl_target_name_override': orgCfg.peerHostAlias }
    );

    const privateKey = crypto.createPrivateKey(privateKeyPem);
    const signer = fabricGateway.signers.newPrivateKeySigner(privateKey);
    const gateway = fabricGateway.connect({
      client,
      identity: { mspId: orgCfg.mspId, credentials: certificate },
      signer,
    });

    try {
      const network = gateway.getNetwork(this.cfg.channelName);
      const contract = network.getContract(this.cfg.chaincodeName);
      return await fn(contract as unknown as { submitAsync: Function; evaluateTransaction: Function });
    } finally {
      gateway.close();
      client.close();
    }
  }

  async invoke(fnName: string, args: string[], caller: CallerIdentity): Promise<string> {
    return this.withContract(caller, async (c) => {
      const submitted = await c.submitAsync(fnName, { arguments: args });
      const resultStr = Buffer.from(submitted.getResult() as Uint8Array).toString('utf8');
      const status = await submitted.getStatus();
      const realTxId = String(submitted.getTransactionId());
      const realBlockNumber = Number(status.blockNumber);

      if (!status.successful) {
        throw new Error(`Fabric commit failed for tx ${realTxId} (code=${status.code})`);
      }

      const prevHash = this.committedBlocks[this.committedBlocks.length - 1]?.blockHash || '0'.repeat(64);
      const base = {
        blockNumber: realBlockNumber,
        txId: realTxId,
        fnName,
        kycId: args[0] || 'N/A',
        actor: `${caller.bankCode} (${caller.mspId})`,
        summary: `${fnName}(${args[0] || ''})`,
        events: [],
        previousHash: prevHash,
        timestamp: new Date().toISOString(),
      };
      const blockHash = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
      this.committedBlocks.push({ ...base, blockHash });
      return resultStr;
    });
  }

  async evaluate(fnName: string, args: string[], caller: CallerIdentity): Promise<string> {
    const resultBytes = await this.withContract(caller, (c) => c.evaluateTransaction(fnName, ...args));
    return Buffer.from(resultBytes as Uint8Array).toString('utf8');
  }

  async listAllRecords(caller: CallerIdentity): Promise<KycRecord[]> {
    const raw = await this.evaluate('QueryAllKYCs', [], caller);
    return JSON.parse(raw) as KycRecord[];
  }

  async getBlocks(): Promise<BlockRecord[]> {
    return [...this.committedBlocks].reverse();
  }

  async resetState(): Promise<void> {
    this.committedBlocks.length = 0;
  }
}
