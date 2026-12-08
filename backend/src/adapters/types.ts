import { CallerIdentity } from '../middleware/orgAuth';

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

export interface KycRecord {
  docType: string;
  kycId: string;
  customerHashId: string;
  ipfsCid: string;
  fileSha256: string;
  issuerBank: string;
  issuerMspId?: string;
  customerSigningPubKey: string;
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
  creditStatus: {
    debtGroup: number;
    debtGroupLabel: string;
    isBadDebt: boolean;
    overdueDays: number;
    totalOverdueAmountVnd: number;
    reportingBank: string;
    decisionPolicy: 'APPROVE_FAST' | 'MANUAL_REVIEW' | 'REJECT_BAD_DEBT';
    debtHistory: Array<{
      debtGroup: number;
      overdueDays: number;
      overdueAmountVnd?: number;
      updatedBy: string;
      reason: string;
      settlementProofHash?: string;
      timestamp: string;
    }>;
  };
  amlRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  amlReason: string;
  consents: Record<
    string,
    {
      status: string;
      purpose: string;
      grantedAt: string;
      expiresAt: string;
      requestedAt?: string;
      revokedAt?: string;
    }
  >;
  costSharing: {
    feePerReuseVnd: number;
    totalEarnedByIssuerVnd: number;
    reuseCount: number;
  };
  auditLogs?: Array<{
    action: string;
    actor: string;
    result: string;
    timestamp: string;
    integrityMatched: boolean;
    txId?: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface BlockchainAdapter {
  readonly mode: 'local-sim' | 'fabric';
  invoke(fnName: string, args: string[], caller: CallerIdentity): Promise<string>;
  evaluate(fnName: string, args: string[], caller: CallerIdentity): Promise<string>;
  listAllRecords(caller: CallerIdentity): Promise<KycRecord[]>;
  getBlocks(): Promise<BlockRecord[]>;
  resetState(): Promise<void>;
}
