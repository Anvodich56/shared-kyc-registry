import crypto from 'node:crypto';
import express, { Response } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { BlockchainAdapter, KycRecord } from './adapters/types';
import { LocalSimAdapter } from './adapters/localSimAdapter';
import { FabricConfig, FabricGatewayAdapter } from './adapters/fabricGatewayAdapter';
import { BankActor, CryptoService, KycPlaintextProfile } from './services/cryptoService';
import { IpfsService } from './services/ipfsService';
import { evaluateCreditRisk } from './services/creditScoring';
import {
  AuthenticatedRequest,
  CallerIdentity,
  createOrgAuthMiddleware,
  OrgTokenMap,
} from './middleware/orgAuth';

export interface AppConfig {
  blockchainMode: 'local-sim' | 'fabric';
  dataDir: string;
  hmacSecret: string;
  orgTokens: OrgTokenMap;
  enableDevTokenEndpoint: boolean;
  ipfsApiUrl: string;
  corsOrigin: string;
  fabricConfig: FabricConfig;
}

interface CrmMeta {
  kycId: string;
  issuerBank: string;
  maskedName: string;
  cccdLast4: string;
}

function maskFullName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return name;
  return parts
    .map((p, idx) => (idx === 0 || idx === parts.length - 1 ? p : `${p[0]}***`))
    .join(' ');
}

export function createApp(config: AppConfig) {
  const app = express();
  app.use(cors({ origin: config.corsOrigin === '*' ? true : config.corsOrigin }));
  app.use(express.json({ limit: '2mb' }));

  const cryptoService = new CryptoService(config.dataDir, config.hmacSecret);
  const ipfsService = new IpfsService(config.dataDir, config.blockchainMode, config.ipfsApiUrl);
  const adapter: BlockchainAdapter =
    config.blockchainMode === 'fabric'
      ? new FabricGatewayAdapter(config.fabricConfig)
      : new LocalSimAdapter(config.dataDir);

  const requireOrgAuth = createOrgAuthMiddleware(config.orgTokens);
  const crmFile = path.join(config.dataDir, 'offchain-crm.json');
  let crmIndex: Record<string, CrmMeta> = fs.existsSync(crmFile)
    ? (JSON.parse(fs.readFileSync(crmFile, 'utf8')) as Record<string, CrmMeta>)
    : {};

  const recentLatenciesMs: number[] = [];
  function recordLatency(ms: number) {
    recentLatenciesMs.push(Number(ms.toFixed(2)));
    if (recentLatenciesMs.length > 100) recentLatenciesMs.shift();
  }

  function saveCrm() {
    fs.writeFileSync(crmFile, JSON.stringify(crmIndex, null, 2), 'utf8');
  }

  async function createAndRegisterKyc(
    caller: CallerIdentity,
    params: {
      kycId?: string;
      fullName: string;
      cccdNumber: string;
      dateOfBirth: string;
      phoneNumber: string;
      address: string;
      declaredMonthlyIncomeVnd: number;
      biometricMatchScore?: number;
      vneidVerified?: boolean;
      customerSigningPubKey: string;
      customerEncryptionPubKey: string;
      debtGroup?: number;
      overdueDays?: number;
      overdueAmountVnd?: number;
      debtReason?: string;
      amlRiskLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
    }
  ) {
    const start = performance.now();
    const kycId = params.kycId || `KYC-2026-${String(Date.now()).slice(-4)}`;
    const customerHashId = cryptoService.hashCustomerIdentity(params.cccdNumber);

    const plaintextProfile: KycPlaintextProfile = {
      fullName: params.fullName,
      cccdNumber: params.cccdNumber,
      dateOfBirth: params.dateOfBirth,
      phoneNumber: params.phoneNumber,
      address: params.address,
      declaredMonthlyIncomeVnd: Number(params.declaredMonthlyIncomeVnd) || 0,
      biometricMatchScore: Number(params.biometricMatchScore ?? 99.4),
      vneidVerified: params.vneidVerified ?? true,
      issuerBank: caller.bankCode,
      verifiedAt: new Date().toISOString(),
    };

    const { envelopeBuffer, fileSha256, customerWrappedAesKey } = cryptoService.encryptKycProfile(
      plaintextProfile,
      params.customerEncryptionPubKey
    );
    const ipfsCid = await ipfsService.addFile(envelopeBuffer, `${kycId}.enc.json`);

    const ledgerRaw = await adapter.invoke(
      'CreateKYC',
      [
        kycId,
        customerHashId,
        ipfsCid,
        fileSha256,
        params.customerSigningPubKey,
        String(params.debtGroup ?? 1),
        String(params.overdueDays ?? 0),
        params.amlRiskLevel ?? 'LOW',
        String(params.overdueAmountVnd ?? 0),
        params.debtReason ?? '',
      ],
      caller
    );

    recordLatency(performance.now() - start);
    const record = JSON.parse(ledgerRaw) as KycRecord;
    crmIndex[kycId] = {
      kycId,
      issuerBank: caller.bankCode,
      maskedName: maskFullName(params.fullName),
      cccdLast4: params.cccdNumber.slice(-4),
    };
    saveCrm();

    return { record, customerWrappedAesKey, offchainMeta: crmIndex[kycId] };
  }

  function resolveCustomerKeysOrEphemeral(body: Record<string, unknown>) {
    if (
      typeof body?.customerSigningPubKey === 'string' &&
      typeof body?.customerEncryptionPubKey === 'string'
    ) {
      return {
        signingPub: body.customerSigningPubKey,
        encryptionPub: body.customerEncryptionPubKey,
        ephemeralPrivateKeys: null,
      };
    }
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
    return {
      signingPub: signPair.publicKey,
      encryptionPub: encPair.publicKey,
      ephemeralPrivateKeys: {
        signingPrivateKeyPem: signPair.privateKey,
        encryptionPrivateKeyPem: encPair.privateKey,
      },
    };
  }

  // 1. Health & Dual-Mode status
  app.get('/api/health', async (_req, res: Response) => {
    const ipfs = await ipfsService.getStatus();
    res.json({
      ok: true,
      blockchainMode: adapter.mode,
      ipfs,
      securityFeatures: [
        'MSP Identity Enforcement (ctx.clientIdentity.getMSPID)',
        'Deterministic Chaincode (getTxTimestamp)',
        'Customer ECDSA P-256 Consent Signatures + Nonce Replay Guard',
        'Isolated Per-Org Keystores (Zero Shared Private Keys)',
        'HMAC-SHA256 Customer Hashing & Crypto-Shredding Erasure',
      ],
      regulations: [
        'Thông tư 31/2024/TT-NHNN',
        'Quyết định 2345/QĐ-NHNN',
        'Luật BVDLCN 91/2025/QH15 & NĐ 356/2025',
        'NĐ 58/2021 & NĐ 133/2024 (CIC)',
        'Luật PCRT 2022 & TT 09/2023',
      ],
      timestamp: new Date().toISOString(),
    });
  });

  // 1b. Dev-only Org Session Tokens (ONLY exposed when enableDevTokenEndpoint=true in local-sim)
  app.get('/api/dev-session-tokens', (_req, res: Response) => {
    if (!config.enableDevTokenEndpoint) {
      res.status(404).json({ error: 'Disabled in production mode.' });
      return;
    }
    res.json({
      tokens: config.orgTokens,
      publicKeys: {
        BANK_A: cryptoService.getOrgPublicKey('BANK_A'),
        BANK_B: cryptoService.getOrgPublicKey('BANK_B'),
        NHNN_CIC_SUPERVISOR: cryptoService.getOrgPublicKey('NHNN_CIC_SUPERVISOR'),
      },
    });
  });

  // 1c. Public consortium directory of Org RSA-OAEP encryption keys (needed by Customer Wallet to re-wrap K_aes)
  app.get('/api/orgs/:bankCode/public-key', (req, res: Response) => {
    try {
      const bankCode = String(req.params.bankCode) as BankActor;
      res.json({ bankCode, publicKeyPem: cryptoService.getOrgPublicKey(bankCode) });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // 2a. 1-Click Demo Seed (requires authenticated BANK_A caller)
  app.post('/api/demo/seed', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (req.caller!.bankCode !== 'BANK_A') {
        res.status(403).json({ error: 'Chỉ Org1MSP (BANK_A) mới được nạp dữ liệu phát hành mẫu.' });
        return;
      }

      await adapter.resetState();
      ipfsService.resetLocalStore();
      crmIndex = {};
      saveCrm();

      const keys = resolveCustomerKeysOrEphemeral(req.body || {});
      const cleanCase = await createAndRegisterKyc(req.caller!, {
        kycId: 'KYC-2026-0001',
        fullName: 'Nguyễn Minh Anh',
        cccdNumber: '079203004821',
        dateOfBirth: '1998-04-15',
        phoneNumber: '0909123456',
        address: '45 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh',
        declaredMonthlyIncomeVnd: 28000000,
        biometricMatchScore: 99.6,
        vneidVerified: true,
        customerSigningPubKey: keys.signingPub,
        customerEncryptionPubKey: keys.encryptionPub,
        debtGroup: 1,
        overdueDays: 0,
        overdueAmountVnd: 0,
        debtReason: 'Khởi tạo hồ sơ tín dụng sạch (Nhóm 1 - Đủ tiêu chuẩn)',
        amlRiskLevel: 'LOW',
      });

      const badDebtCase = await createAndRegisterKyc(req.caller!, {
        kycId: 'KYC-2026-0002',
        fullName: 'Trần Văn Hùng',
        cccdNumber: '001092008899',
        dateOfBirth: '1992-09-22',
        phoneNumber: '0988776655',
        address: '112 Cầu Giấy, Hà Nội',
        declaredMonthlyIncomeVnd: 18500000,
        biometricMatchScore: 98.9,
        vneidVerified: true,
        customerSigningPubKey: keys.signingPub,
        customerEncryptionPubKey: keys.encryptionPub,
        debtGroup: 4,
        overdueDays: 210,
        overdueAmountVnd: 85000000,
        debtReason: 'Quá hạn thanh toán thẻ tín dụng 210 ngày theo TT 31/2024/TT-NHNN',
        amlRiskLevel: 'LOW',
      });

      res.status(201).json({
        message: 'Đã nạp 2 hồ sơ mẫu chuẩn (1 Khách sạch Nhóm 1 + 1 Khách Nợ xấu Nhóm 4)',
        seeded: [cleanCase, badDebtCase],
        ephemeralDemoCustomerKeys: keys.ephemeralPrivateKeys,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 2b. Seed 5-profile Stress Test Portfolio across all 5 NHNN debt groups
  app.post('/api/demo/seed-portfolio', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (req.caller!.bankCode !== 'BANK_A') {
        res.status(403).json({ error: 'Chỉ Org1MSP (BANK_A) mới được nạp danh mục mẫu.' });
        return;
      }

      await adapter.resetState();
      ipfsService.resetLocalStore();
      crmIndex = {};
      saveCrm();

      const keys = resolveCustomerKeysOrEphemeral(req.body || {});
      const profiles = [
        {
          kycId: 'KYC-2026-0001',
          fullName: 'Nguyễn Minh Anh',
          cccdNumber: '079203004821',
          dateOfBirth: '1998-04-15',
          phoneNumber: '0909123456',
          address: '45 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh',
          declaredMonthlyIncomeVnd: 28000000,
          biometricMatchScore: 99.6,
          debtGroup: 1,
          overdueDays: 0,
          overdueAmountVnd: 0,
          debtReason: 'Khởi tạo hồ sơ tín dụng sạch (Nhóm 1 - Đủ tiêu chuẩn)',
          amlRiskLevel: 'LOW' as const,
        },
        {
          kycId: 'KYC-2026-0002',
          fullName: 'Trần Văn Hùng',
          cccdNumber: '001092008899',
          dateOfBirth: '1992-09-22',
          phoneNumber: '0988776655',
          address: '112 Cầu Giấy, Hà Nội',
          declaredMonthlyIncomeVnd: 18500000,
          biometricMatchScore: 98.9,
          debtGroup: 4,
          overdueDays: 210,
          overdueAmountVnd: 85000000,
          debtReason: 'Quá hạn thanh toán thẻ tín dụng 210 ngày theo TT 31/2024/TT-NHNN',
          amlRiskLevel: 'LOW' as const,
        },
        {
          kycId: 'KYC-2026-0003',
          fullName: 'Phạm Thảo Vy',
          cccdNumber: '048197002244',
          dateOfBirth: '1997-11-08',
          phoneNumber: '0935112233',
          address: '20 Bạch Đằng, Hải Châu, Đà Nẵng',
          declaredMonthlyIncomeVnd: 21000000,
          biometricMatchScore: 99.2,
          debtGroup: 2,
          overdueDays: 38,
          overdueAmountVnd: 14500000,
          debtReason: 'Chậm trả kỳ BNPL 38 ngày — Nhóm 2 Cần chú ý',
          amlRiskLevel: 'LOW' as const,
        },
        {
          kycId: 'KYC-2026-0004',
          fullName: 'Hoàng Đức Mạnh',
          cccdNumber: '031089005566',
          dateOfBirth: '1989-02-17',
          phoneNumber: '0918445566',
          address: '76 Lạch Tray, Ngô Quyền, Hải Phòng',
          declaredMonthlyIncomeVnd: 16000000,
          biometricMatchScore: 97.8,
          debtGroup: 3,
          overdueDays: 125,
          overdueAmountVnd: 46000000,
          debtReason: 'Nợ dưới tiêu chuẩn quá hạn 125 ngày tại BANK_A',
          amlRiskLevel: 'MEDIUM' as const,
        },
        {
          kycId: 'KYC-2026-0005',
          fullName: 'Đặng Quốc Tuấn',
          cccdNumber: '079085009911',
          dateOfBirth: '1985-06-30',
          phoneNumber: '0977889900',
          address: '300 Điện Biên Phủ, Bình Thạnh, TP. HCM',
          declaredMonthlyIncomeVnd: 32000000,
          biometricMatchScore: 98.4,
          debtGroup: 5,
          overdueDays: 420,
          overdueAmountVnd: 195000000,
          debtReason: 'Nợ có khả năng mất vốn (>360 ngày) + giao dịch đáng ngờ',
          amlRiskLevel: 'HIGH' as const,
        },
      ];

      const seeded = [];
      for (const p of profiles) {
        seeded.push(
          await createAndRegisterKyc(req.caller!, {
            ...p,
            vneidVerified: true,
            customerSigningPubKey: keys.signingPub,
            customerEncryptionPubKey: keys.encryptionPub,
          })
        );
      }

      res.status(201).json({
        message: 'Đã nạp danh mục Stress Test 5 hồ sơ đầy đủ 5 nhóm nợ (Nhóm 1 → Nhóm 5 & AML)',
        seeded,
        ephemeralDemoCustomerKeys: keys.ephemeralPrivateKeys,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 3. List KYC summaries (requires authenticated consortium org)
  app.get('/api/kyc', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const records = await adapter.listAllRecords(req.caller!);
      const enriched = records.map((rec) => ({
        ...rec,
        offchainMeta: crmIndex[rec.kycId] || null,
        creditEvaluation: evaluateCreditRisk(rec),
      }));
      res.json({ records: enriched });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 4. Create new eKYC record (issuer derived strictly from authenticated MSP)
  app.post('/api/kyc', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const body = req.body || {};
      if (!body.fullName || !body.cccdNumber || !body.customerSigningPubKey || !body.customerEncryptionPubKey) {
        res.status(400).json({
          error: 'Thiếu thông tin bắt buộc: fullName, cccdNumber, customerSigningPubKey, customerEncryptionPubKey.',
        });
        return;
      }
      const created = await createAndRegisterKyc(req.caller!, {
        kycId: body.kycId,
        fullName: body.fullName,
        cccdNumber: body.cccdNumber,
        dateOfBirth: body.dateOfBirth || '1996-01-01',
        phoneNumber: body.phoneNumber || '0900000000',
        address: body.address || 'Việt Nam',
        declaredMonthlyIncomeVnd: Number(body.declaredMonthlyIncomeVnd ?? 20000000),
        biometricMatchScore: Number(body.biometricMatchScore ?? 99.1),
        vneidVerified: body.vneidVerified ?? true,
        customerSigningPubKey: body.customerSigningPubKey,
        customerEncryptionPubKey: body.customerEncryptionPubKey,
        debtGroup: Number(body.debtGroup ?? 1),
        overdueDays: Number(body.overdueDays ?? 0),
        overdueAmountVnd: Number(body.overdueAmountVnd ?? 0),
        debtReason: body.debtReason || '',
        amlRiskLevel: body.amlRiskLevel || 'LOW',
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 5. Get single KYC record
  app.get('/api/kyc/:kycId', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const raw = await adapter.evaluate('ReadKYC', [kycId], req.caller!);
      const record = JSON.parse(raw) as KycRecord;
      res.json({ record, offchainMeta: crmIndex[record.kycId] || null });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // 6. Real-time Debt Status Update (caller bank derived from authenticated MSP, downgrade requires 64-hex settlementProofHash)
  app.post('/api/kyc/:kycId/debt-status', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const { debtGroup, overdueDays = 0, overdueAmountVnd = 0, reason = '', settlementProofHash = '' } =
        req.body || {};
      const raw = await adapter.invoke(
        'UpdateDebtStatus',
        [
          kycId,
          String(debtGroup),
          String(overdueDays),
          String(overdueAmountVnd),
          reason,
          String(settlementProofHash),
        ],
        req.caller!
      );
      res.json({ record: JSON.parse(raw) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 7. Instant Bad-Debt Check (HMAC-SHA256 for raw CCCD; requesterBank derived from authenticated MSP)
  app.get('/api/kyc/:kycId/bad-debt-check', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    const start = performance.now();
    try {
      const rawInput = String(req.params.kycId).trim();
      const lookupKey = /^\d{9,12}$/.test(rawInput)
        ? cryptoService.hashCustomerIdentity(rawInput)
        : rawInput;

      const raw = await adapter.invoke('CheckBadDebtStatus', [lookupKey], req.caller!);
      const latencyMs = Number((performance.now() - start).toFixed(2));
      recordLatency(latencyMs);

      const parsed = JSON.parse(raw);
      const fullRecRaw = await adapter.evaluate('ReadKYC', [parsed.kycId], req.caller!);
      const fullRec = JSON.parse(fullRecRaw) as KycRecord;
      res.json({
        ...parsed,
        latencyMs,
        creditEvaluation: evaluateCreditRisk(fullRec),
      });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // 7b. Batch Bad-Debt Screening
  app.post('/api/kyc/batch-check', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    const start = performance.now();
    try {
      const { queries = [] } = req.body || {};
      if (!Array.isArray(queries) || queries.length === 0) {
        res.status(400).json({ error: 'Danh sách queries không được rỗng.' });
        return;
      }
      const results = [];
      for (const item of queries) {
        const rawInput = String(item).trim();
        const lookupKey = /^\d{9,12}$/.test(rawInput)
          ? cryptoService.hashCustomerIdentity(rawInput)
          : rawInput;
        try {
          const raw = await adapter.invoke('CheckBadDebtStatus', [lookupKey], req.caller!);
          const parsed = JSON.parse(raw);
          const fullRec = JSON.parse(
            await adapter.evaluate('ReadKYC', [parsed.kycId], req.caller!)
          ) as KycRecord;
          results.push({
            query: rawInput,
            found: true,
            ...parsed,
            creditEvaluation: evaluateCreditRisk(fullRec),
          });
        } catch (err) {
          results.push({ query: rawInput, found: false, error: (err as Error).message });
        }
      }
      const latencyMs = Number((performance.now() - start).toFixed(2));
      recordLatency(latencyMs);
      res.json({
        totalChecked: results.length,
        rejectedCount: results.filter((r) => r.found && r.decisionPolicy !== 'APPROVE_FAST').length,
        latencyMs,
        results,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 8. Request Access (requesterBank derived from authenticated MSP)
  app.post('/api/kyc/:kycId/request', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const { purpose = 'Thẩm định cấp hạn mức vay tiêu dùng / BNPL' } = req.body || {};
      const raw = await adapter.invoke('RequestAccess', [kycId, purpose], req.caller!);
      res.json(JSON.parse(raw));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 9. Customer-Signed Grant Consent (Chaincode verifies Customer ECDSA P-256 signature & nonce)
  app.post('/api/kyc/:kycId/consent/grant', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const { targetBank = 'BANK_B', encryptedAesKey, expiresAt, nonce, customerSignature } = req.body || {};
      if (!encryptedAesKey || !expiresAt || !nonce || !customerSignature) {
        res.status(400).json({
          error: 'Thiếu chữ ký ECDSA của khách hàng hoặc encryptedAesKey/expiresAt/nonce.',
        });
        return;
      }

      const raw = await adapter.invoke(
        'GrantConsent',
        [kycId, String(targetBank), String(encryptedAesKey), String(expiresAt), String(nonce), String(customerSignature)],
        req.caller!
      );
      res.json({ record: JSON.parse(raw) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 10. Customer-Signed Revoke Consent (Law 91/2025/QH15)
  app.post('/api/kyc/:kycId/consent/revoke', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const { targetBank = 'BANK_B', nonce = '', customerSignature = '' } = req.body || {};
      const raw = await adapter.invoke(
        'RevokeConsent',
        [kycId, String(targetBank), String(nonce), String(customerSignature)],
        req.caller!
      );
      res.json({ record: JSON.parse(raw) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 11. Bank B downloads encrypted IPFS file, verifies SHA-256 + PDC key, and decrypts using ONLY its isolated keystore
  app.post('/api/kyc/:kycId/verify', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    const start = performance.now();
    try {
      const kycId = String(req.params.kycId);
      const { simulateTamper = false } = req.body || {};
      const recRaw = await adapter.evaluate('ReadKYC', [kycId], req.caller!);
      const record = JSON.parse(recRaw) as KycRecord;

      const originalBuffer = await ipfsService.catFile(record.ipfsCid);
      const observedBuffer = simulateTamper
        ? ipfsService.simulateOneByteTamper(originalBuffer)
        : originalBuffer;
      const observedSha256 = cryptoService.sha256Buffer(observedBuffer);

      const verifyRaw = await adapter.invoke('VerifyAndAuditKYC', [kycId, observedSha256], req.caller!);
      const verdict = JSON.parse(verifyRaw) as {
        verified: boolean;
        integrityMatched: boolean;
        encryptedAesKey?: string;
        errorCode?: string;
        message?: string;
        creditStatus: KycRecord['creditStatus'];
        amlRiskLevel: string;
        decisionPolicy?: string;
        costSharing?: KycRecord['costSharing'];
      };

      const latencyMs = Number((performance.now() - start).toFixed(2));
      recordLatency(latencyMs);

      if (!verdict.verified || !verdict.integrityMatched || !verdict.encryptedAesKey) {
        res.status(409).json({
          ...verdict,
          latencyMs,
          tamperSimulated: Boolean(simulateTamper),
          decryptedProfile: null,
        });
        return;
      }

      const decryptedProfile = cryptoService.decryptKycProfile(
        observedBuffer,
        verdict.encryptedAesKey,
        req.caller!.bankCode
      );

      res.json({
        ...verdict,
        latencyMs,
        ipfsCid: record.ipfsCid,
        fileSha256: record.fileSha256,
        decryptedProfile,
      });
    } catch (err) {
      const msg = (err as Error).message;
      const status = /CONSENT_|AML_BLOCKED|REVOKED|ERASED/.test(msg) ? 403 : 400;
      res.status(status).json({ error: msg, verified: false });
    }
  });

  // 11b. Key Rotation (re-encrypt & assign new IPFS CID)
  app.post('/api/kyc/:kycId/rotate-key', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const { newIpfsCid, newFileSha256 } = req.body || {};
      if (!newIpfsCid || !newFileSha256) {
        res.status(400).json({ error: 'Thiếu newIpfsCid hoặc newFileSha256.' });
        return;
      }
      const raw = await adapter.invoke(
        'RotateKey',
        [kycId, String(newIpfsCid), String(newFileSha256)],
        req.caller!
      );
      res.json({ record: JSON.parse(raw) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 11c. Crypto-Shredding Erasure (Law 91/2025 Art. 4)
  app.post('/api/kyc/:kycId/erase', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const { nonce, customerSignature } = req.body || {};
      if (!nonce || !customerSignature) {
        res.status(400).json({ error: 'Thiếu nonce hoặc customerSignature.' });
        return;
      }
      const raw = await adapter.invoke(
        'RequestErasure',
        [kycId, String(nonce), String(customerSignature)],
        req.caller!
      );
      const erasedRecord = JSON.parse(raw) as KycRecord;
      await ipfsService.unpinAndGc(erasedRecord.ipfsCid);
      delete crmIndex[kycId];
      saveCrm();

      res.json({
        message: `Đã thực hiện Crypto-Shredding & gỡ ghim IPFS cho ${kycId} (Luật 91/2025/QH15 Điều 4).`,
        record: erasedRecord,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 12. Flag AML risk level (only issuerBank or CIC Supervisor allowed)
  app.post('/api/kyc/:kycId/aml-flag', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const kycId = String(req.params.kycId);
      const { riskLevel = 'HIGH', reason = 'Phát hiện giao dịch bất thường' } = req.body || {};
      const raw = await adapter.invoke('FlagAML', [kycId, riskLevel, reason], req.caller!);
      res.json({ record: JSON.parse(raw) });
    } catch (err) {
      const msg = (err as Error).message;
      res.status(/AUTH_ERROR/.test(msg) ? 403 : 400).json({ error: msg });
    }
  });

  // 13. Consortium Explorer: Real measured latency + Hash-linked blocks + Bad-Debt/AML Alerts
  app.get('/api/explorer/ledger', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const [blocks, records] = await Promise.all([
        adapter.getBlocks(),
        adapter.listAllRecords(req.caller!),
      ]);

      const alerts = records
        .filter((r) => r.creditStatus.isBadDebt || r.amlRiskLevel !== 'LOW')
        .map((r) => ({
          kycId: r.kycId,
          customerHashId: r.customerHashId,
          reportingBank: r.creditStatus.reportingBank,
          debtGroup: r.creditStatus.debtGroup,
          debtGroupLabel: r.creditStatus.debtGroupLabel,
          isBadDebt: r.creditStatus.isBadDebt,
          overdueDays: r.creditStatus.overdueDays,
          totalOverdueAmountVnd: r.creditStatus.totalOverdueAmountVnd,
          amlRiskLevel: r.amlRiskLevel,
          amlReason: r.amlReason,
          updatedAt: r.updatedAt,
        }));

      const totalBadDebtCheckHits = records.reduce(
        (sum, r) =>
          sum +
          (r.auditLogs || []).filter(
            (l) => l.action === 'BAD_DEBT_CHECK' && l.result.includes('REJECT_BAD_DEBT')
          ).length,
        0
      );

      const preventedRiskAmountVnd = records
        .filter((r) => r.creditStatus.isBadDebt)
        .reduce((sum, r) => {
          const hits = (r.auditLogs || []).filter(
            (l) => l.action === 'BAD_DEBT_CHECK' && l.result.includes('REJECT_BAD_DEBT')
          ).length;
          return sum + Math.max(1, hits) * (r.creditStatus.totalOverdueAmountVnd || 0);
        }, 0);

      const totalReuseCount = records.reduce((sum, r) => sum + r.costSharing.reuseCount, 0);
      const totalCostSharingVnd = records.reduce((sum, r) => sum + r.costSharing.totalEarnedByIssuerVnd, 0);
      const debtGroupDistribution = [1, 2, 3, 4, 5].map((grp) => ({
        debtGroup: grp,
        count: records.filter((r) => r.creditStatus.debtGroup === grp).length,
      }));

      const avgMeasuredLatencyMs =
        recentLatenciesMs.length > 0
          ? Number(
              (recentLatenciesMs.reduce((a, b) => a + b, 0) / recentLatenciesMs.length).toFixed(2)
            )
          : null;

      res.json({
        mode: adapter.mode,
        blocks,
        alerts,
        debtGroupDistribution,
        kpis: {
          totalRecords: records.length,
          badDebtProfilesCount: records.filter((r) => r.creditStatus.isBadDebt).length,
          amlHighCount: records.filter((r) => r.amlRiskLevel === 'HIGH').length,
          preventedLoanStackingCount: totalBadDebtCheckHits,
          preventedRiskAmountVnd,
          totalReuseCount,
          totalCostSharingVnd,
          avgMeasuredLatencyMs,
          latencySampleCount: recentLatenciesMs.length,
        },
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 14. Read encrypted IPFS envelope preview
  app.get('/api/ipfs/:cid/raw', requireOrgAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const cid = String(req.params.cid);
      const buf = await ipfsService.catFile(cid);
      res.json({ cid, envelope: JSON.parse(buf.toString('utf8')) });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // 15. Serve built Frontend static bundle in production (single-origin full-stack deploy)
  const frontendDistDir = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDistDir)) {
    app.use(express.static(frontendDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDistDir, 'index.html'));
    });
  }

  return app;
}
