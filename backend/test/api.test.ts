import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../src/app';

const TOKENS = {
  BANK_A: 'test-token-org1-bank-a',
  BANK_B: 'test-token-org2-bank-b',
  NHNN_CIC_SUPERVISOR: 'test-token-org3-cic',
};

function startTestServer() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-kyc-p0p1-'));
  const app = createApp({
    blockchainMode: 'local-sim',
    dataDir: tempDir,
    hmacSecret: 'test-hmac-secret-32bytes-0123456789',
    orgTokens: TOKENS,
    enableDevTokenEndpoint: true,
    ipfsApiUrl: 'http://127.0.0.1:5001',
    corsOrigin: '*',
    fabricConfig: {
      channelName: 'kyc-channel',
      chaincodeName: 'shared-kyc',
      orgs: {},
    },
  });

  return new Promise<{ baseUrl: string; dataDir: string; close: () => Promise<void> }>((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        dataDir: tempDir,
        close: () =>
          new Promise((done) => {
            server.close(() => {
              fs.rmSync(tempDir, { recursive: true, force: true });
              done();
            });
          }),
      });
    });
  });
}

function createClientWallet() {
  const sign = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const enc = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  return {
    signingPubKeyPem: sign.publicKey,
    encryptionPubKeyPem: enc.publicKey,
    signMessage(msg: string): string {
      return crypto
        .sign('sha256', Buffer.from(msg, 'utf8'), {
          key: sign.privateKey,
          dsaEncoding: 'ieee-p1363',
        })
        .toString('base64');
    },
    rewrapAesForBank(customerWrappedAesKeyB64: string, bankPubKeyPem: string): string {
      const aesKey = crypto.privateDecrypt(
        {
          key: enc.privateKey,
          padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: 'sha256',
        },
        Buffer.from(customerWrappedAesKeyB64, 'base64')
      );
      return crypto
        .publicEncrypt(
          {
            key: bankPubKeyPem,
            padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: 'sha256',
          },
          aesKey
        )
        .toString('base64');
    },
  };
}

async function reqJson(
  baseUrl: string,
  pathname: string,
  method = 'GET',
  token?: string,
  body?: unknown
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json()) as Record<string, any>;
  return { status: res.status, data };
}

test('P0 & P1 E2E Suite 1: Auth 401, Isolated Keystores, Client ECDSA Consent, Re-wrap, Tamper, Revoke & Crypto-Shredding', async () => {
  const srv = await startTestServer();
  const wallet = createClientWallet();

  try {
    // 1. Unauthenticated requests must be rejected with 401
    const unauth = await reqJson(srv.baseUrl, '/api/kyc');
    assert.equal(unauth.status, 401);

    // 2. Verify isolated keystores: one file per org, zero customer private keys on disk
    const keystoreFiles = fs.readdirSync(path.join(srv.dataDir, 'keystores')).sort();
    assert.deepEqual(keystoreFiles, ['bank_a.json', 'bank_b.json', 'nhnn_cic_supervisor.json']);
    for (const f of keystoreFiles) {
      const content = fs.readFileSync(path.join(srv.dataDir, 'keystores', f), 'utf8');
      assert.ok(!content.includes('CUSTOMER'));
    }

    // 3. Bank B cannot call seed (only Org1 BANK_A)
    const forbiddenSeed = await reqJson(srv.baseUrl, '/api/demo/seed', 'POST', TOKENS.BANK_B, {});
    assert.equal(forbiddenSeed.status, 403);

    // 4. Bank A seeds with Customer public keys (private keys stay strictly in client wallet!)
    const seed = await reqJson(srv.baseUrl, '/api/demo/seed', 'POST', TOKENS.BANK_A, {
      customerSigningPubKey: wallet.signingPubKeyPem,
      customerEncryptionPubKey: wallet.encryptionPubKeyPem,
    });
    assert.equal(seed.status, 201);
    assert.equal(seed.data.ephemeralDemoCustomerKeys, null);

    const cleanSeed = seed.data.seeded[0];
    const cleanWrappedAes = cleanSeed.customerWrappedAesKey as string;
    const cleanIpfsCid = cleanSeed.record.ipfsCid as string;

    // 5. Bank B checks Group 4 Bad Debt via raw CCCD (HMAC-SHA256)
    const badCheck = await reqJson(srv.baseUrl, '/api/kyc/001092008899/bad-debt-check', 'GET', TOKENS.BANK_B);
    assert.equal(badCheck.status, 200);
    assert.equal(badCheck.data.kycId, 'KYC-2026-0002');
    assert.equal(badCheck.data.decisionPolicy, 'REJECT_BAD_DEBT');
    assert.equal(typeof badCheck.data.latencyMs, 'number');

    // 6. Bank B requests access for KYC-2026-0001
    await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/request', 'POST', TOKENS.BANK_B, {
      purpose: 'Mở thẻ tín dụng',
    });

    // 7. Customer Wallet locally unwraps K_aes, re-wraps with Bank B's public key, and signs ECDSA consent
    const bankBPub = await reqJson(srv.baseUrl, '/api/orgs/BANK_B/public-key');
    const rewrappedForB = wallet.rewrapAesForBank(cleanWrappedAes, bankBPub.data.publicKeyPem);
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const nonce1 = 'e2e-nonce-1';
    const sig1 = wallet.signMessage(`KYC-2026-0001|BANK_B|${expiresAt}|${nonce1}`);

    const grantRes = await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/consent/grant', 'POST', TOKENS.BANK_B, {
      targetBank: 'BANK_B',
      encryptedAesKey: rewrappedForB,
      expiresAt,
      nonce: nonce1,
      customerSignature: sig1,
    });
    assert.equal(grantRes.status, 200);

    // 8. Bank A cannot steal Bank B's consent
    const bankATry = await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/verify', 'POST', TOKENS.BANK_A, {});
    assert.equal(bankATry.status, 403);

    // 9. Tamper Test -> 409 HASH_MISMATCH
    const tamper = await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/verify', 'POST', TOKENS.BANK_B, {
      simulateTamper: true,
    });
    assert.equal(tamper.status, 409);
    assert.equal(tamper.data.errorCode, 'HASH_MISMATCH');

    // 10. Valid verify -> decrypts PII & records fee
    const okVerify = await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/verify', 'POST', TOKENS.BANK_B, {});
    assert.equal(okVerify.status, 200);
    assert.equal(okVerify.data.decryptedProfile.fullName, 'Nguyễn Minh Anh');
    assert.equal(okVerify.data.costSharing.totalEarnedByIssuerVnd, 15000);

    // 11. Customer-signed Revoke -> blocks further access
    const nonce2 = 'e2e-nonce-2';
    const revokeSig = wallet.signMessage(`REVOKE|KYC-2026-0001|BANK_B|${nonce2}`);
    await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/consent/revoke', 'POST', TOKENS.BANK_B, {
      targetBank: 'BANK_B',
      nonce: nonce2,
      customerSignature: revokeSig,
    });
    const afterRevoke = await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/verify', 'POST', TOKENS.BANK_B, {});
    assert.equal(afterRevoke.status, 403);

    // 12. Crypto-Shredding Erasure (Law 91/2025 Art. 4) deletes off-chain IPFS file & marks ERASED
    const nonce3 = 'e2e-erase-3';
    const eraseSig = wallet.signMessage(`ERASE|KYC-2026-0001|${nonce3}`);
    const eraseRes = await reqJson(srv.baseUrl, '/api/kyc/KYC-2026-0001/erase', 'POST', TOKENS.BANK_A, {
      nonce: nonce3,
      customerSignature: eraseSig,
    });
    assert.equal(eraseRes.status, 200);
    assert.equal(eraseRes.data.record.status, 'ERASED');

    const ipfsAfterErase = await reqJson(srv.baseUrl, `/api/ipfs/${cleanIpfsCid}/raw`, 'GET', TOKENS.BANK_A);
    assert.equal(ipfsAfterErase.status, 404);
  } finally {
    await srv.close();
  }
});

test('P0 & P1 E2E Suite 2: Portfolio 5 Groups, Art.9 creditByBank + CIC Supervisor Settlement, Duplicate CCCD & Hash Chain', async () => {
  const srv = await startTestServer();
  const wallet = createClientWallet();

  try {
    const portRes = await reqJson(srv.baseUrl, '/api/demo/seed-portfolio', 'POST', TOKENS.BANK_A, {
      customerSigningPubKey: wallet.signingPubKeyPem,
      customerEncryptionPubKey: wallet.encryptionPubKeyPem,
    });
    assert.equal(portRes.status, 201);
    assert.equal(portRes.data.seeded.length, 5);

    // Duplicate CCCD attempt by Bank B is blocked
    const dup = await reqJson(srv.baseUrl, '/api/kyc', 'POST', TOKENS.BANK_B, {
      kycId: 'KYC-DUP',
      fullName: 'Trần Văn Hùng Fake',
      cccdNumber: '001092008899',
      customerSigningPubKey: wallet.signingPubKeyPem,
      customerEncryptionPubKey: wallet.encryptionPubKeyPem,
    });
    assert.equal(dup.status, 400);
    assert.match(dup.data.error, /DUPLICATE_IDENTITY/);

    // Bank B cannot downgrade Bank A's Group 4 on KYC-2026-0002; reporting Group 2 keeps aggregate Group 4
    const bankBReport = await reqJson(
      srv.baseUrl,
      '/api/kyc/KYC-2026-0002/debt-status',
      'POST',
      TOKENS.BANK_B,
      { debtGroup: 2, overdueDays: 25, overdueAmountVnd: 5000000, reason: 'Nợ nhóm 2 tại Bank B' }
    );
    assert.equal(bankBReport.status, 200);
    assert.equal(bankBReport.data.record.creditStatus.debtGroup, 4);

    // Bank A downgrading without settlementProofHash fails
    const noProof = await reqJson(
      srv.baseUrl,
      '/api/kyc/KYC-2026-0002/debt-status',
      'POST',
      TOKENS.BANK_A,
      { debtGroup: 1, overdueDays: 0, overdueAmountVnd: 0, reason: 'paid' }
    );
    assert.equal(noProof.status, 400);
    assert.match(noProof.data.error, /SETTLEMENT_PROOF_REQUIRED/);

    // CIC Supervisor settles Bank A's Group 4 -> aggregate drops to Bank B's remaining Group 2!
    const settledBankA = await reqJson(
      srv.baseUrl,
      '/api/kyc/KYC-2026-0002/debt-status',
      'POST',
      TOKENS.NHNN_CIC_SUPERVISOR,
      {
        debtGroup: 1,
        overdueDays: 0,
        overdueAmountVnd: 0,
        reason: 'CIC xác nhận tất toán tại Bank A',
        settlementProofHash: 'b'.repeat(64),
      }
    );
    assert.equal(settledBankA.status, 200);
    assert.equal(settledBankA.data.record.creditStatus.debtGroup, 2);

    // Once Bank B also settles its Group 2 with proofHash, aggregate returns to Group 1
    const settledAll = await reqJson(
      srv.baseUrl,
      '/api/kyc/KYC-2026-0002/debt-status',
      'POST',
      TOKENS.BANK_B,
      {
        debtGroup: 1,
        overdueDays: 0,
        overdueAmountVnd: 0,
        reason: 'Tất toán phần nợ Bank B',
        settlementProofHash: 'c'.repeat(64),
      }
    );
    assert.equal(settledAll.status, 200);
    assert.equal(settledAll.data.record.creditStatus.debtGroup, 1);

    // Batch Check + Explorer Hash-Chain Integrity
    const batch = await reqJson(srv.baseUrl, '/api/kyc/batch-check', 'POST', TOKENS.BANK_B, {
      queries: ['KYC-2026-0001', 'KYC-2026-0002', 'KYC-2026-0003', 'KYC-2026-0004', 'KYC-2026-0005'],
    });
    assert.equal(batch.status, 200);
    assert.equal(batch.data.totalChecked, 5);

    const explorer = await reqJson(srv.baseUrl, '/api/explorer/ledger', 'GET', TOKENS.BANK_B);
    assert.equal(explorer.status, 200);
    assert.equal(typeof explorer.data.kpis.avgMeasuredLatencyMs, 'number');

    const blocksAsc = [...explorer.data.blocks].reverse();
    for (let i = 0; i < blocksAsc.length; i += 1) {
      const b = blocksAsc[i];
      const { blockHash, ...withoutHash } = b;
      const recomputed = crypto.createHash('sha256').update(JSON.stringify(withoutHash)).digest('hex');
      assert.equal(blockHash, recomputed);
      if (i > 0) assert.equal(b.previousHash, blocksAsc[i - 1].blockHash);
    }
  } finally {
    await srv.close();
  }
});
