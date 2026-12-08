import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CallerIdentity } from '../middleware/orgAuth';
import { BlockchainAdapter, BlockRecord, KycRecord } from './types';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const SharedKycContract = require('../../../chaincode/lib/sharedKycContract');

interface PersistedLedger {
  state: Record<string, string>;
  privateData: Record<string, string>;
  blocks: BlockRecord[];
}

export class LocalSimAdapter implements BlockchainAdapter {
  readonly mode = 'local-sim' as const;
  private readonly ledgerFile: string;
  private readonly contract: InstanceType<typeof SharedKycContract>;
  private stateMap: Map<string, string>;
  private privateDataMap: Map<string, string>;
  private blocks: BlockRecord[];

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.ledgerFile = path.join(dataDir, 'ledger-state.json');
    this.contract = new SharedKycContract();
    this.stateMap = new Map<string, string>();
    this.privateDataMap = new Map<string, string>();
    this.blocks = [];
    this.load();
  }

  private load(): void {
    if (fs.existsSync(this.ledgerFile)) {
      const parsed = JSON.parse(fs.readFileSync(this.ledgerFile, 'utf8')) as PersistedLedger;
      this.stateMap = new Map(Object.entries(parsed.state || {}));
      this.privateDataMap = new Map(Object.entries(parsed.privateData || {}));
      this.blocks = parsed.blocks || [];
      return;
    }
    this.initGenesis();
  }

  private initGenesis(): void {
    const genesisTimestamp = new Date().toISOString();
    const genesisPayload = {
      blockNumber: 0,
      txId: 'GENESIS-TX-0000',
      fnName: 'InitConsortium',
      kycId: 'SYSTEM',
      actor: 'ORDERER_CONSORTIUM',
      summary: 'Khởi tạo sổ cái Shared KYC & Bad-Debt Registry (MSP + PDC + ECDSA)',
      events: [],
      previousHash: '0'.repeat(64),
      timestamp: genesisTimestamp,
    };
    const blockHash = this.computeBlockHash(genesisPayload);
    this.blocks = [{ ...genesisPayload, blockHash }];
    this.stateMap.clear();
    this.privateDataMap.clear();
    this.save();
  }

  private save(): void {
    const obj: PersistedLedger = {
      state: Object.fromEntries(this.stateMap.entries()),
      privateData: Object.fromEntries(this.privateDataMap.entries()),
      blocks: this.blocks,
    };
    fs.writeFileSync(this.ledgerFile, JSON.stringify(obj, null, 2), 'utf8');
  }

  private computeBlockHash(blockWithoutHash: Omit<BlockRecord, 'blockHash'>): string {
    return crypto.createHash('sha256').update(JSON.stringify(blockWithoutHash)).digest('hex');
  }

  private createTxContext(
    workingState: Map<string, string>,
    workingPdc: Map<string, string>,
    capturedEvents: Array<{ name: string; payload: Record<string, unknown> }>,
    txId: string,
    caller: CallerIdentity
  ) {
    const nowMs = Date.now();
    return {
      clientIdentity: {
        getMSPID: () => caller.mspId,
        getAttributeValue: (name: string) => (name === 'role' ? caller.role : ''),
      },
      stub: {
        getTxID: () => txId,
        async getState(key: string): Promise<Buffer> {
          const val = workingState.get(key);
          return val ? Buffer.from(val, 'utf8') : Buffer.alloc(0);
        },
        async putState(key: string, value: Buffer): Promise<void> {
          workingState.set(key, value.toString('utf8'));
        },
        async getPrivateData(collection: string, key: string): Promise<Buffer> {
          const val = workingPdc.get(`${collection}:${key}`);
          return val ? Buffer.from(val, 'utf8') : Buffer.alloc(0);
        },
        async putPrivateData(collection: string, key: string, value: Buffer): Promise<void> {
          workingPdc.set(`${collection}:${key}`, value.toString('utf8'));
        },
        createCompositeKey(objectType: string, attributes: string[]): string {
          return `${objectType}~${attributes.join('~')}~`;
        },
        async getStateByPartialCompositeKey(objectType: string, attributes: string[]) {
          const prefix = `${objectType}~${attributes.join('~')}`;
          const matched: Array<{ key: string; value: Buffer }> = [];
          for (const [k, v] of workingState.entries()) {
            if (k.startsWith(prefix)) {
              matched.push({ key: k, value: Buffer.from(v, 'utf8') });
            }
          }
          let idx = 0;
          return {
            async next() {
              if (idx < matched.length) return { done: false, value: matched[idx++] };
              return { done: true, value: undefined };
            },
            async close() {},
          };
        },
        async getStateByRange() {
          const entries = [...workingState.entries()].map(([k, v]) => ({
            key: k,
            value: Buffer.from(v, 'utf8'),
          }));
          let idx = 0;
          return {
            async next() {
              if (idx < entries.length) return { done: false, value: entries[idx++] };
              return { done: true, value: undefined };
            },
            async close() {},
          };
        },
        setEvent(name: string, payload: Buffer): void {
          capturedEvents.push({
            name,
            payload: JSON.parse(payload.toString('utf8')) as Record<string, unknown>,
          });
        },
        getTxTimestamp() {
          return {
            seconds: Math.floor(nowMs / 1000),
            nanos: (nowMs % 1000) * 1e6,
          };
        },
        async getHistoryForKey(key: string) {
          const val = workingState.get(key);
          let yielded = false;
          return {
            async next() {
              if (!yielded && val) {
                yielded = true;
                return {
                  done: false,
                  value: {
                    txId,
                    isDelete: false,
                    timestamp: new Date(nowMs).toISOString(),
                    value: Buffer.from(val, 'utf8'),
                  },
                };
              }
              return { done: true, value: undefined };
            },
            async close() {},
          };
        },
      },
    };
  }

  async invoke(fnName: string, args: string[], caller: CallerIdentity): Promise<string> {
    const fn = (this.contract as Record<string, (...a: unknown[]) => Promise<string>>)[fnName];
    if (typeof fn !== 'function') {
      throw new Error(`Chaincode function "${fnName}" does not exist.`);
    }

    const workingState = new Map(this.stateMap);
    const workingPdc = new Map(this.privateDataMap);
    const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
    const txId = `TX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const ctx = this.createTxContext(workingState, workingPdc, events, txId, caller);

    const result = await fn.apply(this.contract, [ctx, ...args]);

    this.stateMap = workingState;
    this.privateDataMap = workingPdc;
    const prevBlock = this.blocks[this.blocks.length - 1];
    const timestamp = new Date().toISOString();
    const baseBlock: Omit<BlockRecord, 'blockHash'> = {
      blockNumber: prevBlock.blockNumber + 1,
      txId,
      fnName,
      kycId: args[0] || 'N/A',
      actor: `${caller.bankCode} (${caller.mspId})`,
      summary: `${fnName}(${args[0] || ''})`,
      events,
      previousHash: prevBlock.blockHash,
      timestamp,
    };
    const blockHash = this.computeBlockHash(baseBlock);
    this.blocks.push({ ...baseBlock, blockHash });
    this.save();

    return result;
  }

  async evaluate(fnName: string, args: string[], caller: CallerIdentity): Promise<string> {
    const fn = (this.contract as Record<string, (...a: unknown[]) => Promise<string>>)[fnName];
    if (typeof fn !== 'function') {
      throw new Error(`Chaincode function "${fnName}" does not exist.`);
    }
    const readOnlyState = new Map(this.stateMap);
    const readOnlyPdc = new Map(this.privateDataMap);
    const txId = `EVAL-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const ctx = this.createTxContext(readOnlyState, readOnlyPdc, [], txId, caller);
    return fn.apply(this.contract, [ctx, ...args]);
  }

  async listAllRecords(caller: CallerIdentity): Promise<KycRecord[]> {
    const raw = await this.evaluate('QueryAllKYCs', [], caller);
    const records = JSON.parse(raw) as KycRecord[];
    return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getBlocks(): Promise<BlockRecord[]> {
    return [...this.blocks].reverse();
  }

  async resetState(): Promise<void> {
    this.initGenesis();
  }
}
