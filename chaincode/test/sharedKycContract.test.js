'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
const SharedKycContract = require('../lib/sharedKycContract');

function createCustomerKeys() {
  return nodeCrypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function signPayload(privateKeyPem, payload, ieeeP1363 = false) {
  return nodeCrypto
    .sign('sha256', Buffer.from(payload, 'utf8'), {
      key: privateKeyPem,
      dsaEncoding: ieeeP1363 ? 'ieee-p1363' : 'der',
    })
    .toString('base64');
}

function createConsortiumMock(fixedNowMs) {
  const worldState = new Map();
  const privateData = new Map();
  const events = [];
  let txCounter = 0;

  function ctxFor(mspId, attrs = {}) {
    txCounter += 1;
    const txId = `tx-${txCounter}`;
    const base = fixedNowMs || Date.parse('2026-12-08T09:00:00.000Z');
    const ms = base + txCounter * 1000;

    return {
      clientIdentity: {
        getMSPID: () => mspId,
        getAttributeValue: (name) => attrs[name] || '',
      },
      stub: {
        getTxID: () => txId,
        getTxTimestamp: () => ({ seconds: Math.floor(ms / 1000), nanos: 0 }),
        async getState(key) {
          return worldState.get(key) || Buffer.alloc(0);
        },
        async putState(key, val) {
          worldState.set(key, Buffer.from(val));
        },
        async getPrivateData(collection, key) {
          return privateData.get(`${collection}:${key}`) || Buffer.alloc(0);
        },
        async putPrivateData(collection, key, val) {
          privateData.set(`${collection}:${key}`, Buffer.from(val));
        },
        createCompositeKey(objectType, attributes) {
          return `${objectType}~${attributes.join('~')}~`;
        },
        async getStateByPartialCompositeKey(objectType, attributes) {
          const prefix = `${objectType}~${attributes.join('~')}`;
          const matched = [];
          for (const [k, v] of worldState.entries()) {
            if (k.startsWith(prefix)) matched.push({ key: k, value: v });
          }
          let idx = 0;
          return {
            async next() {
              if (idx < matched.length) {
                return { done: false, value: matched[idx++] };
              }
              return { done: true, value: undefined };
            },
            async close() {},
          };
        },
        setEvent(name, payload) {
          events.push({ name, payload: JSON.parse(payload.toString()) });
        },
      },
    };
  }

  return { ctxFor, events, worldState, privateData };
}

test('P0-1 & P1-3: MSPID enforcement + creditByBank highest-risk aggregation + settlementProofHash', async () => {
  const contract = new SharedKycContract();
  const { ctxFor } = createConsortiumMock();
  const cust = createCustomerKeys();

  // Org1MSP (BANK_A) creates Bad Debt Group 4
  await contract.CreateKYC(
    ctxFor('Org1MSP'),
    'KYC-2026-0002',
    'hash-hung',
    'QmCid2',
    'sha2',
    cust.publicKey,
    '4',
    '210',
    'LOW',
    '85000000',
    'Quá hạn thẻ tín dụng 210 ngày'
  );

  // Org2MSP (BANK_B) reports Group 2 -> creditByBank preserves BANK_A Group 4 and BANK_B Group 2; aggregate remains Group 4!
  const updatedByB = JSON.parse(
    await contract.UpdateDebtStatus(ctxFor('Org2MSP'), 'KYC-2026-0002', '2', '30', '10000000', 'Chậm 30 ngày tại Bank B')
  );
  assert.equal(updatedByB.creditByBank.BANK_A.debtGroup, 4);
  assert.equal(updatedByB.creditByBank.BANK_B.debtGroup, 2);
  assert.equal(updatedByB.creditStatus.debtGroup, 4);
  assert.equal(updatedByB.creditStatus.reportingBank, 'BANK_A');
  assert.equal(updatedByB.creditStatus.totalOverdueAmountVnd, 95000000);

  // Org2MSP CANNOT downgrade BANK_A's Group 4 (only its own BANK_B entry); and downgrading BANK_B without 64-hex proof fails
  await assert.rejects(
    () => contract.UpdateDebtStatus(ctxFor('Org2MSP'), 'KYC-2026-0002', '1', '0', '0', 'paid'),
    /SETTLEMENT_PROOF_REQUIRED/
  );

  // Even with valid settlementProofHash, Org2MSP downgrading its own debt leaves BANK_A's Group 4 intact
  const proofHash = 'a'.repeat(64);
  const afterBSettled = JSON.parse(
    await contract.UpdateDebtStatus(ctxFor('Org2MSP'), 'KYC-2026-0002', '1', '0', '0', 'Đã tất toán Bank B', proofHash)
  );
  assert.equal(afterBSettled.creditByBank.BANK_B.debtGroup, 1);
  assert.equal(afterBSettled.creditStatus.debtGroup, 4);

  // Org3MSP with ABAC role=cic_supervisor CAN settle/downgrade with proofHash
  const settledByCic = JSON.parse(
    await contract.UpdateDebtStatus(
      ctxFor('Org3MSP', { role: 'cic_supervisor' }),
      'KYC-2026-0002',
      '1',
      '0',
      '0',
      'CIC xác nhận đã tất toán toàn bộ tại Bank A',
      proofHash
    )
  );
  assert.equal(settledByCic.creditStatus.debtGroup, 1);
  assert.equal(settledByCic.creditStatus.isBadDebt, false);
});

test('P0-3 & P1-1 & P1-5: Customer ECDSA P-256 Signature (DER & WebCrypto IEEE-P1363), Replay Nonce, PDC & Composite Audit', async () => {
  const contract = new SharedKycContract();
  const { ctxFor, worldState, privateData } = createConsortiumMock(Date.parse('2026-12-08T10:00:00.000Z'));
  const cust = createCustomerKeys();
  const attacker = createCustomerKeys();

  await contract.CreateKYC(
    ctxFor('Org1MSP'),
    'KYC-2026-0001',
    'hash-anh',
    'QmCid1',
    'sha-valid',
    cust.publicKey,
    '1',
    '0',
    'LOW'
  );

  // CheckBadDebtStatus writes composite key AUDIT~..., not mutating KYCRecord world state
  const rawBefore = worldState.get('KYC-2026-0001').toString();
  const check = JSON.parse(await contract.CheckBadDebtStatus(ctxFor('Org2MSP'), 'hash-anh'));
  assert.equal(check.decisionPolicy, 'APPROVE_FAST');
  const rawAfter = worldState.get('KYC-2026-0001').toString();
  assert.equal(rawBefore, rawAfter, 'CheckBadDebtStatus must not mutate main KYCRecord key');

  await contract.RequestAccess(ctxFor('Org2MSP'), 'KYC-2026-0001', 'Mở hạn mức BNPL');

  const expiresAt = '2026-12-09T10:00:00.000Z';
  const nonce1 = 'nonce-1001';
  const canonical1 = `KYC-2026-0001|BANK_B|${expiresAt}|${nonce1}`;

  // Attacker signature must fail
  const fakeSig = signPayload(attacker.privateKey, canonical1, true);
  await assert.rejects(
    () => contract.GrantConsent(ctxFor('Org2MSP'), 'KYC-2026-0001', 'BANK_B', 'wrapped-key', expiresAt, nonce1, fakeSig),
    /INVALID_CUSTOMER_SIGNATURE/
  );

  // Real WebCrypto-format IEEE-P1363 signature succeeds & stores encryptedAesKey ONLY in PDC
  const realSig1 = signPayload(cust.privateKey, canonical1, true);
  await contract.GrantConsent(ctxFor('Org2MSP'), 'KYC-2026-0001', 'BANK_B', 'pdc-secret-aes-key', expiresAt, nonce1, realSig1);

  assert.ok(!worldState.get('KYC-2026-0001').toString().includes('pdc-secret-aes-key'));
  assert.ok(privateData.get('ConsortiumSensitivePDC:PDC_CONSENT:KYC-2026-0001:BANK_B').toString().includes('pdc-secret-aes-key'));

  // Replay with same nonce must fail
  await assert.rejects(
    () => contract.GrantConsent(ctxFor('Org2MSP'), 'KYC-2026-0001', 'BANK_B', 'pdc-secret-aes-key', expiresAt, nonce1, realSig1),
    /REPLAY_DETECTED/
  );

  // Org1MSP cannot steal Org2MSP's consent
  await assert.rejects(
    () => contract.VerifyAndAuditKYC(ctxFor('Org1MSP'), 'KYC-2026-0001', 'sha-valid'),
    /CONSENT_DENIED/
  );

  // Org2MSP verifies cleanly
  const ok = JSON.parse(await contract.VerifyAndAuditKYC(ctxFor('Org2MSP'), 'KYC-2026-0001', 'sha-valid'));
  assert.equal(ok.verified, true);
  assert.equal(ok.encryptedAesKey, 'pdc-secret-aes-key');

  // Revoke requires customer ECDSA signature
  const nonce2 = 'nonce-1002';
  const revokeSig = signPayload(cust.privateKey, `REVOKE|KYC-2026-0001|BANK_B|${nonce2}`, true);
  await contract.RevokeConsent(ctxFor('Org2MSP'), 'KYC-2026-0001', 'BANK_B', nonce2, revokeSig);

  await assert.rejects(
    () => contract.VerifyAndAuditKYC(ctxFor('Org2MSP'), 'KYC-2026-0001', 'sha-valid'),
    /CONSENT_DENIED/
  );
});

test('P1-4: Key Rotation & Crypto-Shredding Erasure (Law 91/2025 Art.4)', async () => {
  const contract = new SharedKycContract();
  const { ctxFor, events } = createConsortiumMock(Date.parse('2026-12-08T10:00:00.000Z'));
  const cust = createCustomerKeys();

  await contract.CreateKYC(ctxFor('Org1MSP'), 'KYC-ERASE', 'hash-e', 'QmOld', 'shaOld', cust.publicKey, '1', '0', 'LOW');

  // Rotate key updates CID & sha256
  const rotated = JSON.parse(await contract.RotateKey(ctxFor('Org1MSP'), 'KYC-ERASE', 'QmNew', 'shaNew'));
  assert.equal(rotated.ipfsCid, 'QmNew');
  assert.equal(rotated.fileSha256, 'shaNew');

  // Erasure requires customer signature
  const nonce = 'erase-1';
  const eraseSig = signPayload(cust.privateKey, `ERASE|KYC-ERASE|${nonce}`, true);
  const erased = JSON.parse(await contract.RequestErasure(ctxFor('Org1MSP'), 'KYC-ERASE', nonce, eraseSig));
  assert.equal(erased.status, 'ERASED');
  assert.ok(events.some((e) => e.name === 'ErasureCompleted' && e.payload.ipfsCid === 'QmNew'));

  await assert.rejects(
    () => contract.RequestAccess(ctxFor('Org2MSP'), 'KYC-ERASE', 'Thử lại'),
    /ERASED/
  );
});
