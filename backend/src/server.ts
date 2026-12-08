import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { createApp } from './app';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const PORT = Number(process.env.PORT || 4000);
const blockchainMode = process.env.BLOCKCHAIN_MODE === 'fabric' ? 'fabric' : 'local-sim';

// Ephemeral dev secrets if not explicitly set in .env (never hardcoded in repo)
const hmacSecret = process.env.KYC_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
const orgTokens = {
  BANK_A: process.env.ORG_TOKEN_BANK_A || `dev-org1-${crypto.randomBytes(12).toString('hex')}`,
  BANK_B: process.env.ORG_TOKEN_BANK_B || `dev-org2-${crypto.randomBytes(12).toString('hex')}`,
  NHNN_CIC_SUPERVISOR:
    process.env.ORG_TOKEN_CIC_SUPERVISOR || `dev-org3-${crypto.randomBytes(12).toString('hex')}`,
};

const app = createApp({
  blockchainMode,
  dataDir: path.resolve(__dirname, '../data'),
  hmacSecret,
  orgTokens,
  enableDevTokenEndpoint: blockchainMode === 'local-sim',
  ipfsApiUrl: process.env.IPFS_API_URL || 'http://127.0.0.1:5001',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  fabricConfig: {
    channelName: process.env.FABRIC_CHANNEL_NAME || 'kyc-channel',
    chaincodeName: process.env.FABRIC_CHAINCODE_NAME || 'shared-kyc',
    orgs: {
      Org1MSP: {
        mspId: 'Org1MSP',
        peerEndpoint: process.env.FABRIC_ORG1_PEER_ENDPOINT || 'localhost:7051',
        peerHostAlias: process.env.FABRIC_ORG1_PEER_HOST_ALIAS || 'peer0.org1.example.com',
        cryptoPath: process.env.FABRIC_ORG1_CRYPTO_PATH || '',
        userDomain: 'org1.example.com',
      },
      Org2MSP: {
        mspId: 'Org2MSP',
        peerEndpoint: process.env.FABRIC_ORG2_PEER_ENDPOINT || 'localhost:9051',
        peerHostAlias: process.env.FABRIC_ORG2_PEER_HOST_ALIAS || 'peer0.org2.example.com',
        cryptoPath: process.env.FABRIC_ORG2_CRYPTO_PATH || '',
        userDomain: 'org2.example.com',
      },
    },
  },
});

app.listen(PORT, () => {
  console.log(`[Shared KYC & Bad-Debt Backend] Listening on http://localhost:${PORT} (mode=${blockchainMode})`);
});
