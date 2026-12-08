'use strict';

const nodeCrypto = require('node:crypto');

let Contract;
try {
  ({ Contract } = require('fabric-contract-api'));
} catch {
  Contract = class BaseContract {
    constructor(name) {
      this.name = name;
    }
  };
}

const DEBT_GROUPS = {
  1: {
    label: 'Nhóm 1 - Nợ đủ tiêu chuẩn',
    isBadDebt: false,
    decisionPolicy: 'APPROVE_FAST',
  },
  2: {
    label: 'Nhóm 2 - Nợ cần chú ý',
    isBadDebt: false,
    decisionPolicy: 'MANUAL_REVIEW',
  },
  3: {
    label: 'Nhóm 3 - Nợ dưới tiêu chuẩn (Nợ xấu)',
    isBadDebt: true,
    decisionPolicy: 'REJECT_BAD_DEBT',
  },
  4: {
    label: 'Nhóm 4 - Nợ nghi ngờ (Nợ xấu)',
    isBadDebt: true,
    decisionPolicy: 'REJECT_BAD_DEBT',
  },
  5: {
    label: 'Nhóm 5 - Nợ có khả năng mất vốn (Nợ xấu)',
    isBadDebt: true,
    decisionPolicy: 'REJECT_BAD_DEBT',
  },
};

const MSP_TO_BANK = {
  Org1MSP: 'BANK_A',
  Org2MSP: 'BANK_B',
  Org3MSP: 'NHNN_CIC_SUPERVISOR',
};

const SENSITIVE_PDC_NAME = 'ConsortiumSensitivePDC';
const FEE_PER_REUSE_VND = 15000;
const VALID_AML_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH']);

function getTxIsoTimestamp(ctx) {
  if (!ctx?.stub || typeof ctx.stub.getTxTimestamp !== 'function') {
    throw new Error('DETERMINISTIC_TIME_ERROR: ctx.stub.getTxTimestamp() is required.');
  }
  const ts = ctx.stub.getTxTimestamp();
  if (!ts || typeof ts.seconds === 'undefined') {
    throw new Error('DETERMINISTIC_TIME_ERROR: Invalid transaction timestamp from Fabric stub.');
  }
  const secs = Number(ts.seconds?.low ?? ts.seconds);
  const nanos = Number(ts.nanos ?? 0);
  const d = new Date(secs * 1000 + Math.floor(nanos / 1e6));
  return d.toISOString();
}

function getTxId(ctx, fallbackSeed = '0') {
  if (ctx?.stub && typeof ctx.stub.getTxID === 'function') {
    return ctx.stub.getTxID();
  }
  return `TX-${fallbackSeed}`;
}

function emitEvent(ctx, eventName, payload) {
  if (ctx?.stub && typeof ctx.stub.setEvent === 'function') {
    ctx.stub.setEvent(eventName, Buffer.from(JSON.stringify(payload)));
  }
}

function resolveCallerIdentity(ctx) {
  if (!ctx?.clientIdentity || typeof ctx.clientIdentity.getMSPID !== 'function') {
    throw new Error('AUTH_ERROR: ctx.clientIdentity.getMSPID() is required.');
  }
  const mspId = ctx.clientIdentity.getMSPID();
  const bankCode = MSP_TO_BANK[mspId];
  if (!bankCode) {
    throw new Error(`AUTH_ERROR: Unrecognized MSP "${mspId}".`);
  }
  let role = '';
  if (typeof ctx.clientIdentity.getAttributeValue === 'function') {
    role = ctx.clientIdentity.getAttributeValue('role') || '';
  }
  const isSupervisor = role === 'cic_supervisor' || bankCode === 'NHNN_CIC_SUPERVISOR';
  return { mspId, bankCode, role, isSupervisor };
}

function verifyCustomerEcdsaSignature(publicKeyPemOrSpki, message, signatureBase64) {
  if (!publicKeyPemOrSpki || !signatureBase64) {
    throw new Error('SIGNATURE_REQUIRED: Missing customer public key or ECDSA signature.');
  }
  const msgBuf = Buffer.from(message, 'utf8');
  const sigBuf = Buffer.from(signatureBase64, 'base64');

  // Support IEEE-P1363 (WebCrypto SubtleCrypto native output, 64 bytes for P-256) and ASN.1 DER
  const encoding = sigBuf.length === 64 ? 'ieee-p1363' : 'der';
  const ok = nodeCrypto.verify(
    'sha256',
    msgBuf,
    { key: publicKeyPemOrSpki, dsaEncoding: encoding },
    sigBuf
  );
  if (!ok) {
    throw new Error('INVALID_CUSTOMER_SIGNATURE: ECDSA signature verification failed.');
  }
}

function computeHighestRiskCreditStatus(creditByBank, debtHistory) {
  const entries = Object.values(creditByBank || {});
  if (entries.length === 0) {
    return {
      debtGroup: 1,
      debtGroupLabel: DEBT_GROUPS[1].label,
      isBadDebt: false,
      overdueDays: 0,
      totalOverdueAmountVnd: 0,
      reportingBank: 'UNKNOWN',
      decisionPolicy: DEBT_GROUPS[1].decisionPolicy,
      debtHistory,
    };
  }

  // Circular 31/2024/TT-NHNN Art. 9: aggregate into highest-risk debt group across all banks
  let highest = entries[0];
  let totalOverdueAmountVnd = 0;
  for (const e of entries) {
    totalOverdueAmountVnd += Number(e.overdueAmountVnd || 0);
    if (
      e.debtGroup > highest.debtGroup ||
      (e.debtGroup === highest.debtGroup && e.overdueDays > highest.overdueDays)
    ) {
      highest = e;
    }
  }

  const meta = DEBT_GROUPS[highest.debtGroup];
  return {
    debtGroup: highest.debtGroup,
    debtGroupLabel: meta.label,
    isBadDebt: meta.isBadDebt,
    overdueDays: highest.overdueDays,
    totalOverdueAmountVnd,
    reportingBank: highest.reportingBank,
    decisionPolicy: meta.decisionPolicy,
    debtHistory,
  };
}

class SharedKycContract extends Contract {
  constructor() {
    super('SharedKycContract');
  }

  async _getRecord(ctx, kycId) {
    const raw = await ctx.stub.getState(kycId);
    if (!raw || raw.length === 0) {
      throw new Error(`KYC record "${kycId}" does not exist.`);
    }
    return JSON.parse(raw.toString());
  }

  async _resolveRecord(ctx, kycIdOrCustomerHash) {
    const direct = await ctx.stub.getState(kycIdOrCustomerHash);
    if (direct && direct.length > 0) {
      return JSON.parse(direct.toString());
    }
    const idxBytes = await ctx.stub.getState(`HASH_IDX:${kycIdOrCustomerHash}`);
    if (idxBytes && idxBytes.length > 0) {
      return this._getRecord(ctx, idxBytes.toString());
    }
    throw new Error(`No KYC record found for key or customerHashId "${kycIdOrCustomerHash}".`);
  }

  async _saveRecord(ctx, record) {
    await ctx.stub.putState(record.kycId, Buffer.from(JSON.stringify(record)));
    await ctx.stub.putState(`HASH_IDX:${record.customerHashId}`, Buffer.from(record.kycId));
  }

  async _putSensitiveConsent(ctx, kycId, bankCode, consentData) {
    const key = `PDC_CONSENT:${kycId}:${bankCode}`;
    const payload = Buffer.from(JSON.stringify(consentData));
    if (typeof ctx.stub.putPrivateData === 'function') {
      await ctx.stub.putPrivateData(SENSITIVE_PDC_NAME, key, payload);
    } else {
      await ctx.stub.putState(key, payload);
    }
  }

  async _getSensitiveConsent(ctx, kycId, bankCode) {
    const key = `PDC_CONSENT:${kycId}:${bankCode}`;
    const raw =
      typeof ctx.stub.getPrivateData === 'function'
        ? await ctx.stub.getPrivateData(SENSITIVE_PDC_NAME, key)
        : await ctx.stub.getState(key);
    if (!raw || raw.length === 0) return null;
    return JSON.parse(raw.toString());
  }

  async _appendCompositeAudit(ctx, kycId, action, actor, result, timestamp, integrityMatched = true) {
    const txId = getTxId(ctx, timestamp);
    const entry = { action, actor, result, timestamp, integrityMatched, txId };
    if (typeof ctx.stub.createCompositeKey === 'function') {
      const compKey = ctx.stub.createCompositeKey('AUDIT', [kycId, timestamp, txId]);
      await ctx.stub.putState(compKey, Buffer.from(JSON.stringify(entry)));
    }
    return entry;
  }

  async _readCompositeAudits(ctx, kycId) {
    if (typeof ctx.stub.getStateByPartialCompositeKey !== 'function') {
      return [];
    }
    const iterator = await ctx.stub.getStateByPartialCompositeKey('AUDIT', [kycId]);
    const list = [];
    while (true) {
      const res = await iterator.next();
      if (res.value && res.value.value) {
        list.push(JSON.parse(res.value.value.toString()));
      }
      if (res.done) {
        await iterator.close();
        break;
      }
    }
    return list;
  }

  /**
   * 1. CreateKYC - Khởi tạo hồ sơ định danh. Danh tính issuerBank lấy trực tiếp từ MSPID.
   */
  async CreateKYC(
    ctx,
    kycId,
    customerHashId,
    ipfsCid,
    fileSha256,
    customerSigningPubKey,
    initialDebtGroup = '1',
    overdueDays = '0',
    amlRiskLevel = 'LOW',
    overdueAmountVnd = '0',
    debtReason = ''
  ) {
    const caller = resolveCallerIdentity(ctx);
    if (caller.isSupervisor) {
      throw new Error('AUTH_ERROR: Supervisor node cannot issue customer eKYC directly.');
    }
    if (!kycId || !customerHashId || !ipfsCid || !fileSha256 || !customerSigningPubKey) {
      throw new Error(
        'Missing required fields: kycId, customerHashId, ipfsCid, fileSha256, customerSigningPubKey.'
      );
    }

    const existing = await ctx.stub.getState(kycId);
    if (existing && existing.length > 0) {
      throw new Error(`KYC record "${kycId}" already exists.`);
    }
    const existingHashIdx = await ctx.stub.getState(`HASH_IDX:${customerHashId}`);
    if (existingHashIdx && existingHashIdx.length > 0) {
      throw new Error(
        `DUPLICATE_IDENTITY: Customer hash "${customerHashId.slice(0, 12)}..." is already registered under "${existingHashIdx.toString()}".`
      );
    }

    const aml = String(amlRiskLevel || 'LOW').toUpperCase();
    if (!VALID_AML_LEVELS.has(aml)) {
      throw new Error(`Invalid amlRiskLevel "${amlRiskLevel}". Expected LOW | MEDIUM | HIGH.`);
    }

    const groupNum = Number(initialDebtGroup);
    if (!DEBT_GROUPS[groupNum]) {
      throw new Error(`Invalid debtGroup "${initialDebtGroup}". Expected integer 1..5.`);
    }
    const days = Math.max(0, Number(overdueDays) || 0);
    const amount = Math.max(0, Number(overdueAmountVnd) || 0);
    const now = getTxIsoTimestamp(ctx);

    const creditByBank = {
      [caller.bankCode]: {
        debtGroup: groupNum,
        overdueDays: days,
        overdueAmountVnd: amount,
        reportingBank: caller.bankCode,
        updatedAt: now,
      },
    };
    const debtHistory = [
      {
        debtGroup: groupNum,
        overdueDays: days,
        overdueAmountVnd: amount,
        updatedBy: caller.bankCode,
        reason:
          debtReason ||
          (groupNum === 1 ? 'Khởi tạo hồ sơ tín dụng sạch' : `Cập nhật nhóm nợ ${groupNum} theo TT 31/2024/TT-NHNN`),
        timestamp: now,
      },
    ];
    const creditStatus = computeHighestRiskCreditStatus(creditByBank, debtHistory);

    const record = {
      docType: 'KYCRecord',
      kycId,
      customerHashId,
      ipfsCid,
      fileSha256,
      issuerBank: caller.bankCode,
      issuerMspId: caller.mspId,
      customerSigningPubKey,
      status: 'VERIFIED',
      creditByBank,
      creditStatus,
      amlRiskLevel: aml,
      amlReason: aml === 'LOW' ? '' : 'Cảnh báo AML khi khởi tạo hồ sơ',
      consents: {},
      usedNonces: [],
      costSharing: {
        feePerReuseVnd: FEE_PER_REUSE_VND,
        totalEarnedByIssuerVnd: 0,
        reuseCount: 0,
      },
      createdAt: now,
      updatedAt: now,
    };

    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      kycId,
      'KYC_CREATED',
      caller.bankCode,
      `CREATED (${creditStatus.decisionPolicy})`,
      now,
      true
    );

    emitEvent(ctx, 'KYCCreated', { kycId, issuerBank: caller.bankCode, debtGroup: creditStatus.debtGroup });
    if (creditStatus.isBadDebt) {
      emitEvent(ctx, 'BadDebtAlert', {
        kycId,
        customerHashId,
        reportingBank: caller.bankCode,
        debtGroup: creditStatus.debtGroup,
        overdueDays: creditStatus.overdueDays,
      });
    }
    return JSON.stringify(record);
  }

  /**
   * 2. UpdateDebtStatus - MSPID xác định ngân hàng báo cáo; lưu tách creditByBank & tổng hợp nhóm cao nhất (TT 31/2024 Điều 9)
   */
  async UpdateDebtStatus(
    ctx,
    kycId,
    newDebtGroup,
    overdueDays,
    overdueAmountVnd,
    reason,
    settlementProofHash = ''
  ) {
    const caller = resolveCallerIdentity(ctx);
    const record = await this._getRecord(ctx, kycId);
    if (record.status === 'ERASED') {
      throw new Error(`KYC "${kycId}" has been ERASED.`);
    }

    const targetGroup = Number(newDebtGroup);
    if (!DEBT_GROUPS[targetGroup]) {
      throw new Error(`Invalid debtGroup "${newDebtGroup}". Expected 1..5.`);
    }

    const bankKey = caller.isSupervisor ? record.creditStatus.reportingBank : caller.bankCode;
    const prevBankEntry = record.creditByBank[bankKey];
    const currentBankGroup = prevBankEntry ? prevBankEntry.debtGroup : 1;

    // Circular 31/2024 Art. 9: downgrading an existing risk group requires MSP ownership (or CIC supervisor) AND a 64-hex settlementProofHash
    if (prevBankEntry && targetGroup < currentBankGroup) {
      if (prevBankEntry.reportingBank !== caller.bankCode && !caller.isSupervisor) {
        throw new Error(
          `Circular 31/2024 Art.9 violation: ${caller.bankCode} cannot downgrade Group ${currentBankGroup} reported by ${prevBankEntry.reportingBank}.`
        );
      }
      if (!/^[a-f0-9]{64}$/i.test(String(settlementProofHash || ''))) {
        throw new Error(
          'SETTLEMENT_PROOF_REQUIRED: Downgrading a debt group requires a valid 64-hex SHA-256 settlementProofHash.'
        );
      }
    }

    const days = Math.max(0, Number(overdueDays) || 0);
    const amount = Math.max(0, Number(overdueAmountVnd) || 0);
    const now = getTxIsoTimestamp(ctx);

    record.creditByBank[bankKey] = {
      debtGroup: targetGroup,
      overdueDays: days,
      overdueAmountVnd: amount,
      reportingBank: bankKey,
      settlementProofHash: settlementProofHash || undefined,
      updatedAt: now,
    };

    const nextHistory = [
      ...record.creditStatus.debtHistory,
      {
        debtGroup: targetGroup,
        overdueDays: days,
        overdueAmountVnd: amount,
        updatedBy: caller.bankCode,
        reason: reason || `Cập nhật nhóm nợ ${targetGroup} theo TT 31/2024/TT-NHNN`,
        settlementProofHash: settlementProofHash || undefined,
        timestamp: now,
      },
    ];

    record.creditStatus = computeHighestRiskCreditStatus(record.creditByBank, nextHistory);
    record.updatedAt = now;

    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      record.kycId,
      'DEBT_STATUS_UPDATED',
      caller.bankCode,
      `${record.creditStatus.decisionPolicy} (Max Nhóm ${record.creditStatus.debtGroup}, quá hạn ${record.creditStatus.overdueDays} ngày)`,
      now,
      true
    );

    emitEvent(ctx, record.creditStatus.isBadDebt ? 'BadDebtAlert' : 'DebtStatusUpdated', {
      kycId: record.kycId,
      customerHashId: record.customerHashId,
      reportingBank: caller.bankCode,
      debtGroup: record.creditStatus.debtGroup,
      isBadDebt: record.creditStatus.isBadDebt,
      overdueDays: record.creditStatus.overdueDays,
    });

    return JSON.stringify(record);
  }

  /**
   * 3. CheckBadDebtStatus - Không ghi đè bản ghi chính (tránh xung đột MVCC), ghi composite AUDIT & phát event
   */
  async CheckBadDebtStatus(ctx, kycIdOrCustomerHash) {
    const caller = resolveCallerIdentity(ctx);
    if (!kycIdOrCustomerHash) {
      throw new Error('Missing kycIdOrCustomerHash.');
    }
    const record = await this._resolveRecord(ctx, kycIdOrCustomerHash);
    const now = getTxIsoTimestamp(ctx);

    let alertBanner = 'KHÁCH HÀNG KHÔNG CÓ NỢ XẤU — ĐỦ ĐIỀU KIỆN XIN CẤP QUYỀN eKYC';
    if (record.status === 'ERASED') {
      alertBanner = 'HỒ SƠ ĐÃ ĐƯỢC XÓA THEO YÊU CẦU CHỦ DỮ LIỆU (LUẬT 91/2025/QH15)';
    } else if (record.amlRiskLevel === 'HIGH') {
      alertBanner = `CẢNH BÁO AML MỨC HIGH — CHẶN GIAO DỊCH (${record.amlReason || 'Nghi ngờ rửa tiền'})`;
    } else if (record.creditStatus.isBadDebt) {
      alertBanner = `TỪ CHỐI CẤP TÍN DỤNG – PHÁT HIỆN NỢ XẤU NHÓM ${record.creditStatus.debtGroup} TẠI ${record.creditStatus.reportingBank} (Quá hạn ${record.creditStatus.overdueDays} ngày)`;
    } else if (record.creditStatus.debtGroup === 2) {
      alertBanner = 'CẢNH BÁO NỢ NHÓM 2 (NỢ CẦN CHÚ Ý) – YÊU CẦU THẨM ĐỊNH BỔ SUNG';
    }

    const effectivePolicy =
      record.status === 'ERASED'
        ? 'ERASED'
        : record.amlRiskLevel === 'HIGH'
        ? 'REJECT_AML_HIGH'
        : record.creditStatus.decisionPolicy;

    await this._appendCompositeAudit(
      ctx,
      record.kycId,
      'BAD_DEBT_CHECK',
      caller.bankCode,
      `${effectivePolicy} (Nhóm ${record.creditStatus.debtGroup})`,
      now,
      true
    );

    emitEvent(ctx, 'BadDebtChecked', {
      kycId: record.kycId,
      requesterBank: caller.bankCode,
      decisionPolicy: effectivePolicy,
      debtGroup: record.creditStatus.debtGroup,
    });

    return JSON.stringify({
      kycId: record.kycId,
      customerHashId: record.customerHashId,
      issuerBank: record.issuerBank,
      status: record.status,
      amlRiskLevel: record.amlRiskLevel,
      amlReason: record.amlReason,
      creditStatus: record.creditStatus,
      decisionPolicy: effectivePolicy,
      alertBanner,
      checkedAt: now,
    });
  }

  /**
   * 4. RequestAccess - Xác định requesterBank từ MSPID
   */
  async RequestAccess(ctx, kycId, purpose) {
    const caller = resolveCallerIdentity(ctx);
    const record = await this._getRecord(ctx, kycId);
    if (record.status === 'REVOKED' || record.status === 'ERASED') {
      throw new Error(`KYC "${kycId}" is ${record.status} and cannot be shared.`);
    }
    if (record.amlRiskLevel === 'HIGH') {
      throw new Error(`AML_BLOCKED: KYC "${kycId}" is flagged AML HIGH (${record.amlReason}). Sharing blocked.`);
    }

    const now = getTxIsoTimestamp(ctx);
    record.consents[caller.bankCode] = {
      status: 'PENDING',
      purpose: purpose || 'Thẩm định cấp hạn mức vay tiêu dùng / BNPL',
      grantedAt: '',
      expiresAt: '',
      requestedAt: now,
    };

    let warning = '';
    if (record.creditStatus.isBadDebt) {
      warning = `KHÁCH HÀNG ĐANG CÓ NỢ XẤU NHÓM ${record.creditStatus.debtGroup} TẠI ${record.creditStatus.reportingBank}`;
    }

    record.updatedAt = now;
    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      kycId,
      'ACCESS_REQUESTED',
      caller.bankCode,
      warning ? `PENDING (${warning})` : 'PENDING',
      now,
      true
    );

    return JSON.stringify({ record, warning });
  }

  /**
   * 5. GrantConsent - Bắt buộc chữ ký ECDSA của khách hàng + replay nonce; lưu encryptedAesKey vào PDC
   */
  async GrantConsent(ctx, kycId, targetBank, encryptedAesKey, expiresAt, nonce, customerSignature) {
    if (!kycId || !targetBank || !encryptedAesKey || !expiresAt || !nonce || !customerSignature) {
      throw new Error(
        'Missing required fields: kycId, targetBank, encryptedAesKey, expiresAt, nonce, customerSignature.'
      );
    }
    const record = await this._getRecord(ctx, kycId);
    if (record.status === 'REVOKED' || record.status === 'ERASED') {
      throw new Error(`KYC "${kycId}" is ${record.status}.`);
    }
    if (record.amlRiskLevel === 'HIGH') {
      throw new Error('AML_BLOCKED: Cannot grant consent while amlRiskLevel is HIGH.');
    }
    if (record.usedNonces.includes(nonce)) {
      throw new Error(`REPLAY_DETECTED: Nonce "${nonce}" has already been used.`);
    }

    const canonicalPayload = `${kycId}|${targetBank}|${expiresAt}|${nonce}`;
    verifyCustomerEcdsaSignature(record.customerSigningPubKey, canonicalPayload, customerSignature);

    const now = getTxIsoTimestamp(ctx);
    const prev = record.consents[targetBank] || {};
    record.consents[targetBank] = {
      status: 'GRANTED',
      purpose: prev.purpose || 'Thẩm định eKYC liên ngân hàng',
      grantedAt: now,
      expiresAt,
      requestedAt: prev.requestedAt || now,
    };
    record.usedNonces.push(nonce);
    record.updatedAt = now;

    // Sensitive wrapped AES key stored inside Private Data Collection (not on public channel state)
    await this._putSensitiveConsent(ctx, kycId, targetBank, {
      kycId,
      targetBank,
      encryptedAesKey,
      grantedAt: now,
      expiresAt,
      customerSignature,
    });
    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      kycId,
      'CONSENT_GRANTED',
      'CUSTOMER_SIGNED',
      `GRANTED_TO_${targetBank} (ECDSA Verified)`,
      now,
      true
    );

    emitEvent(ctx, 'ConsentGranted', { kycId, targetBank, expiresAt });
    return JSON.stringify(record);
  }

  /**
   * 6. RevokeConsent - Cần chữ ký ECDSA của khách hàng (hoặc CIC Supervisor khẩn cấp), xóa khóa khỏi PDC
   */
  async RevokeConsent(ctx, kycId, targetBank, nonce, customerSignature) {
    const caller = resolveCallerIdentity(ctx);
    if (!kycId || !targetBank) {
      throw new Error('Missing kycId or targetBank.');
    }
    const record = await this._getRecord(ctx, kycId);

    if (!caller.isSupervisor) {
      if (!nonce || !customerSignature) {
        throw new Error('SIGNATURE_REQUIRED: Revoking consent requires customer ECDSA signature and nonce.');
      }
      if (record.usedNonces.includes(nonce)) {
        throw new Error(`REPLAY_DETECTED: Nonce "${nonce}" has already been used.`);
      }
      const canonicalPayload = `REVOKE|${kycId}|${targetBank}|${nonce}`;
      verifyCustomerEcdsaSignature(record.customerSigningPubKey, canonicalPayload, customerSignature);
      record.usedNonces.push(nonce);
    }

    const now = getTxIsoTimestamp(ctx);
    const prev = record.consents[targetBank] || {};
    record.consents[targetBank] = {
      ...prev,
      status: 'REVOKED',
      revokedAt: now,
    };
    record.updatedAt = now;

    await this._putSensitiveConsent(ctx, kycId, targetBank, {
      kycId,
      targetBank,
      encryptedAesKey: '',
      revokedAt: now,
    });
    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      kycId,
      'CONSENT_REVOKED',
      caller.isSupervisor ? caller.bankCode : 'CUSTOMER_SIGNED',
      `REVOKED_FROM_${targetBank} (Luật 91/2025/QH15)`,
      now,
      true
    );

    emitEvent(ctx, 'ConsentRevoked', { kycId, targetBank });
    return JSON.stringify(record);
  }

  /**
   * 7. VerifyAndAuditKYC - Xác định requesterBank qua MSPID, đọc khóa từ PDC, kiểm tra SHA-256
   */
  async VerifyAndAuditKYC(ctx, kycId, observedFileSha256) {
    const caller = resolveCallerIdentity(ctx);
    if (!kycId || !observedFileSha256) {
      throw new Error('Missing kycId or observedFileSha256.');
    }
    const record = await this._getRecord(ctx, kycId);
    const now = getTxIsoTimestamp(ctx);

    if (record.status === 'REVOKED' || record.status === 'ERASED') {
      throw new Error(`KYC "${kycId}" is ${record.status}.`);
    }
    if (record.amlRiskLevel === 'HIGH') {
      throw new Error(`AML_BLOCKED: KYC "${kycId}" is flagged AML HIGH.`);
    }

    const consent = record.consents[caller.bankCode];
    const sensitive = await this._getSensitiveConsent(ctx, kycId, caller.bankCode);
    if (!consent || consent.status !== 'GRANTED' || !sensitive || !sensitive.encryptedAesKey) {
      throw new Error(`CONSENT_DENIED: "${caller.bankCode}" does not have active consent for "${kycId}".`);
    }
    if (consent.expiresAt && Date.parse(consent.expiresAt) < Date.parse(now)) {
      throw new Error(`CONSENT_EXPIRED: Consent for "${caller.bankCode}" expired at ${consent.expiresAt}.`);
    }

    const integrityMatched = observedFileSha256 === record.fileSha256;
    if (!integrityMatched) {
      await this._appendCompositeAudit(
        ctx,
        kycId,
        'TAMPER_DETECTED',
        caller.bankCode,
        `HASH_MISMATCH (expected ${record.fileSha256.slice(0, 12)}..., got ${observedFileSha256.slice(0, 12)}...)`,
        now,
        false
      );
      emitEvent(ctx, 'TamperDetected', { kycId, requesterBank: caller.bankCode });

      return JSON.stringify({
        verified: false,
        integrityMatched: false,
        errorCode: 'HASH_MISMATCH',
        message: 'Phát hiện sai lệch SHA-256 so với dữ liệu gốc trên sổ cái! Chặn giải mã hồ sơ.',
        expectedSha256: record.fileSha256,
        observedSha256: observedFileSha256,
        creditStatus: record.creditStatus,
        amlRiskLevel: record.amlRiskLevel,
      });
    }

    record.costSharing.reuseCount += 1;
    record.costSharing.totalEarnedByIssuerVnd += record.costSharing.feePerReuseVnd;
    record.updatedAt = now;
    await this._saveRecord(ctx, record);

    await this._appendCompositeAudit(
      ctx,
      kycId,
      'KYC_VERIFIED',
      caller.bankCode,
      `${record.creditStatus.decisionPolicy} (Integrity OK, fee +${record.costSharing.feePerReuseVnd} VND)`,
      now,
      true
    );

    return JSON.stringify({
      verified: true,
      integrityMatched: true,
      kycId: record.kycId,
      issuerBank: record.issuerBank,
      encryptedAesKey: sensitive.encryptedAesKey,
      creditStatus: record.creditStatus,
      amlRiskLevel: record.amlRiskLevel,
      decisionPolicy: record.creditStatus.decisionPolicy,
      costSharing: record.costSharing,
      verifiedAt: now,
    });
  }

  /**
   * 8a. FlagAML - Chỉ issuerBank hoặc CIC Supervisor được phép gắn cờ AML
   */
  async FlagAML(ctx, kycId, riskLevel, reason) {
    const caller = resolveCallerIdentity(ctx);
    const level = String(riskLevel).toUpperCase();
    if (!VALID_AML_LEVELS.has(level)) {
      throw new Error(`Invalid AML riskLevel "${riskLevel}". Expected LOW | MEDIUM | HIGH.`);
    }

    const record = await this._getRecord(ctx, kycId);
    if (caller.bankCode !== record.issuerBank && !caller.isSupervisor) {
      throw new Error(
        `AUTH_ERROR: Only issuer (${record.issuerBank}) or CIC Supervisor may update AML flags.`
      );
    }

    const now = getTxIsoTimestamp(ctx);
    record.amlRiskLevel = level;
    record.amlReason = reason || `Cảnh báo AML mức ${level}`;

    if (level === 'HIGH') {
      for (const bank of Object.keys(record.consents)) {
        if (record.consents[bank].status === 'GRANTED' || record.consents[bank].status === 'PENDING') {
          record.consents[bank].status = 'BLOCKED_AML';
          await this._putSensitiveConsent(ctx, kycId, bank, {
            kycId,
            targetBank: bank,
            encryptedAesKey: '',
            blockedAt: now,
          });
        }
      }
    }

    record.updatedAt = now;
    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      kycId,
      'AML_FLAGGED',
      caller.bankCode,
      `AML_${level}: ${record.amlReason}`,
      now,
      true
    );

    emitEvent(ctx, 'AMLAlert', { kycId, riskLevel: level, reason: record.amlReason });
    return JSON.stringify(record);
  }

  /**
   * 8b. RotateKey - Xoay khóa AES + CID mới sau khi thu hồi quyền (P1)
   */
  async RotateKey(ctx, kycId, newIpfsCid, newFileSha256) {
    const caller = resolveCallerIdentity(ctx);
    const record = await this._getRecord(ctx, kycId);
    if (caller.bankCode !== record.issuerBank && !caller.isSupervisor) {
      throw new Error(`AUTH_ERROR: Only ${record.issuerBank} or supervisor may rotate encryption CID.`);
    }
    if (!newIpfsCid || !newFileSha256) {
      throw new Error('Missing newIpfsCid or newFileSha256.');
    }
    const now = getTxIsoTimestamp(ctx);
    record.ipfsCid = newIpfsCid;
    record.fileSha256 = newFileSha256;
    record.updatedAt = now;

    // Invalidate prior consents requiring fresh re-grant with the new AES key
    for (const bank of Object.keys(record.consents)) {
      if (record.consents[bank].status === 'GRANTED') {
        record.consents[bank].status = 'ROTATED_EXPIRED';
        await this._putSensitiveConsent(ctx, kycId, bank, {
          kycId,
          targetBank: bank,
          encryptedAesKey: '',
          rotatedAt: now,
        });
      }
    }

    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      kycId,
      'KEY_ROTATED',
      caller.bankCode,
      `NEW_CID:${newIpfsCid.slice(0, 12)}...`,
      now,
      true
    );
    emitEvent(ctx, 'KeyRotated', { kycId, newIpfsCid });
    return JSON.stringify(record);
  }

  /**
   * 8c. RequestErasure - Quyền xóa dữ liệu theo Luật BVDLCN 91/2025/QH15 Điều 4 (Crypto-Shredding)
   */
  async RequestErasure(ctx, kycId, nonce, customerSignature) {
    if (!kycId || !nonce || !customerSignature) {
      throw new Error('Missing kycId, nonce, or customerSignature.');
    }
    const record = await this._getRecord(ctx, kycId);
    if (record.usedNonces.includes(nonce)) {
      throw new Error(`REPLAY_DETECTED: Nonce "${nonce}" has already been used.`);
    }
    const canonicalPayload = `ERASE|${kycId}|${nonce}`;
    verifyCustomerEcdsaSignature(record.customerSigningPubKey, canonicalPayload, customerSignature);

    const now = getTxIsoTimestamp(ctx);
    record.status = 'ERASED';
    record.usedNonces.push(nonce);
    for (const bank of Object.keys(record.consents)) {
      record.consents[bank].status = 'ERASED';
      await this._putSensitiveConsent(ctx, kycId, bank, {
        kycId,
        targetBank: bank,
        encryptedAesKey: '',
        erasedAt: now,
      });
    }
    record.updatedAt = now;
    await this._saveRecord(ctx, record);
    await this._appendCompositeAudit(
      ctx,
      kycId,
      'ERASURE_COMPLETED',
      'CUSTOMER_SIGNED',
      'CRYPTO_SHREDDED (Law 91/2025 Art.4)',
      now,
      true
    );
    emitEvent(ctx, 'ErasureCompleted', { kycId, ipfsCid: record.ipfsCid });
    return JSON.stringify(record);
  }

  /**
   * 8d. GetKYCHistory & ReadKYC & QueryAllKYCs
   */
  async GetKYCHistory(ctx, kycId) {
    const record = await this._getRecord(ctx, kycId);
    const auditLogs = await this._readCompositeAudits(ctx, kycId);
    const ledgerHistory = [];

    if (ctx?.stub && typeof ctx.stub.getHistoryForKey === 'function') {
      const iterator = await ctx.stub.getHistoryForKey(kycId);
      while (true) {
        const res = await iterator.next();
        if (res.value) {
          ledgerHistory.push({
            txId: res.value.txId,
            isDelete: res.value.isDelete,
            timestamp: res.value.timestamp,
            value: res.value.value ? JSON.parse(res.value.value.toString()) : null,
          });
        }
        if (res.done) {
          await iterator.close();
          break;
        }
      }
    }

    return JSON.stringify({
      kycId: record.kycId,
      current: record,
      debtHistory: record.creditStatus.debtHistory,
      auditLogs,
      ledgerHistory,
    });
  }

  async ReadKYC(ctx, kycId) {
    const record = await this._getRecord(ctx, kycId);
    const auditLogs = await this._readCompositeAudits(ctx, kycId);
    return JSON.stringify({ ...record, auditLogs });
  }

  async QueryAllKYCs(ctx) {
    if (!ctx?.stub || typeof ctx.stub.getStateByRange !== 'function') {
      return JSON.stringify([]);
    }
    const iterator = await ctx.stub.getStateByRange('', '');
    const records = [];
    while (true) {
      const res = await iterator.next();
      if (res.value && res.value.value) {
        try {
          const parsed = JSON.parse(res.value.value.toString());
          if (parsed && parsed.docType === 'KYCRecord') {
            const auditLogs = await this._readCompositeAudits(ctx, parsed.kycId);
            records.push({ ...parsed, auditLogs });
          }
        } catch {
          // skip non-JSON keys
        }
      }
      if (res.done) {
        await iterator.close();
        break;
      }
    }
    return JSON.stringify(records);
  }
}

module.exports = SharedKycContract;
module.exports.DEBT_GROUPS = DEBT_GROUPS;
module.exports.FEE_PER_REUSE_VND = FEE_PER_REUSE_VND;
module.exports.MSP_TO_BANK = MSP_TO_BANK;
