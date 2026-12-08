export interface DebtHistoryEntry {
  debtGroup: number;
  overdueDays: number;
  overdueAmountVnd?: number;
  updatedBy: string;
  reason: string;
  settlementProofHash?: string;
  timestamp: string;
}

export interface CreditStatus {
  debtGroup: number;
  debtGroupLabel: string;
  isBadDebt: boolean;
  overdueDays: number;
  totalOverdueAmountVnd: number;
  reportingBank: string;
  decisionPolicy: 'APPROVE_FAST' | 'MANUAL_REVIEW' | 'REJECT_BAD_DEBT';
  debtHistory: DebtHistoryEntry[];
}

export interface RiskFactor {
  label: string;
  impact: number;
  status: 'POSITIVE' | 'WARNING' | 'CRITICAL';
}

export interface CreditEvaluation {
  creditScore: number;
  scoreTier: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'HIGH_RISK' | 'DEFAULT';
  probabilityOfDefaultPct: number;
  recommendedCreditLimitVnd: number;
  factors: RiskFactor[];
}

export interface ConsentEntry {
  status: string;
  purpose: string;
  grantedAt: string;
  expiresAt: string;
  requestedAt?: string;
  revokedAt?: string;
}

export interface AuditLogEntry {
  action: string;
  actor: string;
  result: string;
  timestamp: string;
  integrityMatched: boolean;
  txId?: string;
}

export interface OffchainMeta {
  kycId: string;
  issuerBank: string;
  maskedName: string;
  cccdLast4: string;
}

export interface KycRecord {
  kycId: string;
  customerHashId: string;
  ipfsCid: string;
  fileSha256: string;
  issuerBank: string;
  issuerMspId?: string;
  status: string;
  creditByBank?: Record<
    string,
    {
      debtGroup: number;
      overdueDays: number;
      overdueAmountVnd: number;
      reportingBank: string;
      updatedAt: string;
    }
  >;
  creditStatus: CreditStatus;
  creditEvaluation?: CreditEvaluation;
  amlRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  amlReason: string;
  consents: Record<string, ConsentEntry>;
  costSharing: {
    feePerReuseVnd: number;
    totalEarnedByIssuerVnd: number;
    reuseCount: number;
  };
  auditLogs?: AuditLogEntry[];
  createdAt: string;
  updatedAt: string;
  offchainMeta?: OffchainMeta | null;
}

export interface BadDebtCheckResult {
  kycId: string;
  customerHashId: string;
  issuerBank: string;
  status: string;
  amlRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  amlReason: string;
  creditStatus: CreditStatus;
  creditEvaluation?: CreditEvaluation;
  decisionPolicy: string;
  alertBanner: string;
  checkedAt: string;
  latencyMs?: number;
}

export interface BatchCheckResponse {
  totalChecked: number;
  rejectedCount: number;
  latencyMs?: number;
  results: Array<BadDebtCheckResult & { query: string; found: boolean; error?: string }>;
}

export interface DecryptedProfile {
  fullName: string;
  cccdNumber: string;
  dateOfBirth: string;
  phoneNumber: string;
  address: string;
  declaredMonthlyIncomeVnd: number;
  biometricMatchScore: number;
  vneidVerified: boolean;
  issuerBank: string;
  verifiedAt: string;
}

export interface VerifyKycResult {
  verified: boolean;
  integrityMatched: boolean;
  errorCode?: string;
  message?: string;
  expectedSha256?: string;
  observedSha256?: string;
  tamperSimulated?: boolean;
  ipfsCid?: string;
  fileSha256?: string;
  creditStatus: CreditStatus;
  amlRiskLevel: string;
  decisionPolicy?: string;
  costSharing?: KycRecord['costSharing'];
  decryptedProfile: DecryptedProfile | null;
  latencyMs?: number;
  error?: string;
}

export interface BlockRecord {
  blockNumber: number;
  txId: string;
  fnName: string;
  kycId: string;
  actor: string;
  summary: string;
  events: Array<{ name: string; payload: Record<string, unknown> }>;
  previousHash: string;
  blockHash: string;
  timestamp: string;
}

export interface ExplorerResponse {
  mode: 'local-sim' | 'fabric';
  blocks: BlockRecord[];
  alerts: Array<{
    kycId: string;
    customerHashId: string;
    reportingBank: string;
    debtGroup: number;
    debtGroupLabel: string;
    isBadDebt: boolean;
    overdueDays: number;
    totalOverdueAmountVnd: number;
    amlRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
    amlReason: string;
    updatedAt: string;
  }>;
  debtGroupDistribution?: Array<{ debtGroup: number; count: number }>;
  kpis: {
    totalRecords: number;
    badDebtProfilesCount: number;
    amlHighCount: number;
    preventedLoanStackingCount: number;
    preventedRiskAmountVnd: number;
    totalReuseCount: number;
    totalCostSharingVnd: number;
    avgMeasuredLatencyMs: number | null;
    latencySampleCount: number;
  };
}

export interface HealthResponse {
  ok: boolean;
  blockchainMode: 'local-sim' | 'fabric';
  ipfs: {
    mode: string;
    connected: boolean;
    endpoint: string;
  };
  securityFeatures?: string[];
  regulations: string[];
  timestamp: string;
}
