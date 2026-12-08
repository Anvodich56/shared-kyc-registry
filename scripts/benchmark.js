import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { performance } from 'node:perf_hooks';

// Run against compiled or tsx backend app
const { createApp } = require('../backend/src/app');

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyc-bench-'));
  const tokens = {
    BANK_A: 'bench-a',
    BANK_B: 'bench-b',
    NHNN_CIC_SUPERVISOR: 'bench-cic',
  };

  const app = createApp({
    blockchainMode: 'local-sim',
    dataDir: tempDir,
    hmacSecret: crypto.randomBytes(32).toString('hex'),
    orgTokens: tokens,
    enableDevTokenEndpoint: false,
    ipfsApiUrl: 'http://127.0.0.1:5001',
    corsOrigin: '*',
    fabricConfig: { channelName: 'kyc-channel', chaincodeName: 'shared-kyc', orgs: {} },
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const signPair = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const encPair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const createLatencies = [];
  const checkLatencies = [];
  const N = 30;

  const t0 = performance.now();
  for (let i = 0; i < N; i += 1) {
    const s = performance.now();
    const res = await fetch(`${baseUrl}/api/kyc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokens.BANK_A}`,
      },
      body: JSON.stringify({
        kycId: `BENCH-${i}`,
        fullName: `Khách Hàng Benchmark ${i}`,
        cccdNumber: `07920000${String(1000 + i)}`,
        customerSigningPubKey: signPair.publicKey,
        customerEncryptionPubKey: encPair.publicKey,
        debtGroup: (i % 5) + 1,
      }),
    });
    if (!res.ok) throw new Error(`Create failed at ${i}: ${res.status}`);
    createLatencies.push(performance.now() - s);
  }
  const createTotalMs = performance.now() - t0;

  const t1 = performance.now();
  for (let i = 0; i < N; i += 1) {
    const s = performance.now();
    const res = await fetch(`${baseUrl}/api/kyc/BENCH-${i}/bad-debt-check`, {
      headers: { Authorization: `Bearer ${tokens.BANK_B}` },
    });
    if (!res.ok) throw new Error(`Check failed at ${i}: ${res.status}`);
    checkLatencies.push(performance.now() - s);
  }
  const checkTotalMs = performance.now() - t1;

  const stats = (arr, totalMs) => {
    const sorted = [...arr].sort((a, b) => a - b);
    const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const tps = (arr.length / (totalMs / 1000)).toFixed(2);
    return { avgMs: avg.toFixed(2), p95Ms: p95.toFixed(2), tps };
  };

  console.log('=== LOCAL-SIM BENCHMARK (N=' + N + ') ===');
  console.log('CreateKYC (AES-256-GCM + RSA + HMAC + Chain):', stats(createLatencies, createTotalMs));
  console.log('CheckBadDebtStatus (Composite Audit + Score):', stats(checkLatencies, checkTotalMs));

  await new Promise((done) => server.close(done));
  fs.rmSync(tempDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
