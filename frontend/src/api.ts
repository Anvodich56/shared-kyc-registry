import {
  BadDebtCheckResult,
  BatchCheckResponse,
  ExplorerResponse,
  HealthResponse,
  KycRecord,
  VerifyKycResult,
} from './types';
import { customerWallet } from './services/customerWalletCrypto';

type OrgActor = 'BANK_A' | 'BANK_B' | 'NHNN_CIC_SUPERVISOR';

let cachedOrgTokens: Record<OrgActor, string> | null = null;

async function ensureOrgTokens(): Promise<Record<OrgActor, string>> {
  if (cachedOrgTokens) return cachedOrgTokens;
  const res = await fetch('/api/dev-session-tokens');
  if (!res.ok) {
    throw new Error('Không lấy được session token tổ chức từ backend.');
  }
  const data = (await res.json()) as { tokens: Record<OrgActor, string> };
  cachedOrgTokens = data.tokens;
  return cachedOrgTokens;
}

async function requestJson<T>(
  url: string,
  options?: RequestInit,
  orgActor?: OrgActor
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };

  if (orgActor) {
    const tokens = await ensureOrgTokens();
    headers.Authorization = `Bearer ${tokens[orgActor]}`;
  }

  const res = await fetch(url, { ...options, headers });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || data.message || `HTTP ${res.status}`) as Error & {
      payload?: unknown;
      status?: number;
    };
    err.payload = data;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const api = {
  getHealth: () => requestJson<HealthResponse>('/api/health'),

  seedDemo: async () => {
    const keys = await customerWallet.ensureInitialized();
    const res = await requestJson<{
      message: string;
      seeded: Array<{ record: KycRecord; customerWrappedAesKey: string }>;
    }>(
      '/api/demo/seed',
      {
        method: 'POST',
        body: JSON.stringify(keys),
      },
      'BANK_A'
    );
    for (const item of res.seeded) {
      customerWallet.saveWrappedAesKey(item.record.kycId, item.customerWrappedAesKey);
    }
    return res;
  },

  seedPortfolio: async () => {
    const keys = await customerWallet.ensureInitialized();
    const res = await requestJson<{
      message: string;
      seeded: Array<{ record: KycRecord; customerWrappedAesKey: string }>;
    }>(
      '/api/demo/seed-portfolio',
      {
        method: 'POST',
        body: JSON.stringify(keys),
      },
      'BANK_A'
    );
    for (const item of res.seeded) {
      customerWallet.saveWrappedAesKey(item.record.kycId, item.customerWrappedAesKey);
    }
    return res;
  },

  listKycs: () => requestJson<{ records: KycRecord[] }>('/api/kyc', undefined, 'BANK_B'),

  createKyc: async (payload: Record<string, unknown>) => {
    const keys = await customerWallet.ensureInitialized();
    const res = await requestJson<{ record: KycRecord; customerWrappedAesKey: string }>(
      '/api/kyc',
      {
        method: 'POST',
        body: JSON.stringify({ ...payload, ...keys }),
      },
      'BANK_A'
    );
    customerWallet.saveWrappedAesKey(res.record.kycId, res.customerWrappedAesKey);
    return res;
  },

  updateDebtStatus: async (
    kycId: string,
    payload: {
      debtGroup: number;
      overdueDays: number;
      overdueAmountVnd: number;
      reason: string;
      actor?: OrgActor;
    }
  ) => {
    const settlementProofHash =
      payload.debtGroup === 1
        ? await sha256Hex(`SETTLEMENT_PROOF|${kycId}|${payload.reason}|${Date.now()}`)
        : '';

    return requestJson<{ record: KycRecord }>(
      `/api/kyc/${encodeURIComponent(kycId)}/debt-status`,
      {
        method: 'POST',
        body: JSON.stringify({
          debtGroup: payload.debtGroup,
          overdueDays: payload.overdueDays,
          overdueAmountVnd: payload.overdueAmountVnd,
          reason: payload.reason,
          settlementProofHash,
        }),
      },
      payload.actor || 'BANK_A'
    );
  },

  checkBadDebt: (kycIdOrCccd: string) =>
    requestJson<BadDebtCheckResult>(
      `/api/kyc/${encodeURIComponent(kycIdOrCccd)}/bad-debt-check`,
      undefined,
      'BANK_B'
    ),

  batchCheckBadDebt: (queries: string[]) =>
    requestJson<BatchCheckResponse>(
      '/api/kyc/batch-check',
      {
        method: 'POST',
        body: JSON.stringify({ queries }),
      },
      'BANK_B'
    ),

  requestAccess: (kycId: string, purpose: string) =>
    requestJson<{ record: KycRecord; warning: string }>(
      `/api/kyc/${encodeURIComponent(kycId)}/request`,
      {
        method: 'POST',
        body: JSON.stringify({ purpose }),
      },
      'BANK_B'
    ),

  grantConsent: async (kycId: string, targetBank: OrgActor = 'BANK_B') => {
    const pubRes = await requestJson<{ bankCode: string; publicKeyPem: string }>(
      `/api/orgs/${encodeURIComponent(targetBank)}/public-key`
    );
    const encryptedAesKey = await customerWallet.rewrapAesKeyForBank(kycId, pubRes.publicKeyPem);
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const nonce = customerWallet.generateNonce();
    const canonical = `${kycId}|${targetBank}|${expiresAt}|${nonce}`;
    const customerSignature = await customerWallet.signPayload(canonical);

    return requestJson<{ record: KycRecord }>(
      `/api/kyc/${encodeURIComponent(kycId)}/consent/grant`,
      {
        method: 'POST',
        body: JSON.stringify({ targetBank, encryptedAesKey, expiresAt, nonce, customerSignature }),
      },
      'BANK_B'
    );
  },

  revokeConsent: async (kycId: string, targetBank: OrgActor = 'BANK_B') => {
    const nonce = customerWallet.generateNonce();
    const canonical = `REVOKE|${kycId}|${targetBank}|${nonce}`;
    const customerSignature = await customerWallet.signPayload(canonical);

    return requestJson<{ record: KycRecord }>(
      `/api/kyc/${encodeURIComponent(kycId)}/consent/revoke`,
      {
        method: 'POST',
        body: JSON.stringify({ targetBank, nonce, customerSignature }),
      },
      'BANK_B'
    );
  },

  eraseKyc: async (kycId: string) => {
    const nonce = customerWallet.generateNonce();
    const canonical = `ERASE|${kycId}|${nonce}`;
    const customerSignature = await customerWallet.signPayload(canonical);

    const res = await requestJson<{ message: string; record: KycRecord }>(
      `/api/kyc/${encodeURIComponent(kycId)}/erase`,
      {
        method: 'POST',
        body: JSON.stringify({ nonce, customerSignature }),
      },
      'BANK_A'
    );
    customerWallet.deleteWrappedAesKey(kycId);
    return res;
  },

  verifyKyc: async (kycId: string, simulateTamper = false): Promise<VerifyKycResult> => {
    const tokens = await ensureOrgTokens();
    const res = await fetch(`/api/kyc/${encodeURIComponent(kycId)}/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokens.BANK_B}`,
      },
      body: JSON.stringify({ simulateTamper }),
    });
    const data = (await res.json()) as VerifyKycResult;
    if (!res.ok && res.status !== 409) {
      throw new Error(data.error || data.message || `HTTP ${res.status}`);
    }
    return data;
  },

  flagAml: (kycId: string, riskLevel: 'LOW' | 'MEDIUM' | 'HIGH', reason: string) =>
    requestJson<{ record: KycRecord }>(
      `/api/kyc/${encodeURIComponent(kycId)}/aml-flag`,
      {
        method: 'POST',
        body: JSON.stringify({ riskLevel, reason }),
      },
      'BANK_A'
    ),

  getExplorer: () => requestJson<ExplorerResponse>('/api/explorer/ledger', undefined, 'BANK_B'),

  getRawIpfsEnvelope: (cid: string) =>
    requestJson<{ cid: string; envelope: Record<string, unknown> }>(
      `/api/ipfs/${encodeURIComponent(cid)}/raw`,
      undefined,
      'BANK_A'
    ),
};

export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount || 0);
}

export function formatShortHash(val: string, len = 14): string {
  if (!val) return '—';
  if (val.length <= len * 2) return val;
  return `${val.slice(0, len)}…${val.slice(-6)}`;
}
