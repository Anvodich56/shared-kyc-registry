import { KycRecord } from '../adapters/types';

export interface RiskFactor {
  label: string;
  impact: number;
  status: 'POSITIVE' | 'WARNING' | 'CRITICAL';
}

export interface CreditEvaluation {
  creditScore: number; // 300..850
  scoreTier: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'HIGH_RISK' | 'DEFAULT';
  probabilityOfDefaultPct: number; // 0.5..98.0
  recommendedCreditLimitVnd: number;
  factors: RiskFactor[];
}

const GROUP_BASE_PENALTY: Record<number, { penalty: number; basePd: number; limitMultiplier: number }> = {
  1: { penalty: 0, basePd: 1.2, limitMultiplier: 1.0 },
  2: { penalty: 115, basePd: 18.5, limitMultiplier: 0.35 },
  3: { penalty: 245, basePd: 54.0, limitMultiplier: 0 },
  4: { penalty: 330, basePd: 76.5, limitMultiplier: 0 },
  5: { penalty: 420, basePd: 94.0, limitMultiplier: 0 },
};

/**
 * Illustrative Heuristic Credit Risk & PD% Scorecard (Minh họa quy tắc nghiệp vụ).
 * Note: Thresholds and weights are illustrative heuristics aligned with Circular 31/2024/TT-NHNN,
 * NOT a statistically calibrated empirical PD/LGD scoring model.
 */
export function evaluateCreditRisk(record: KycRecord, monthlyIncomeVnd = 22000000): CreditEvaluation {
  const { debtGroup, overdueDays, totalOverdueAmountVnd, isBadDebt } = record.creditStatus;
  const grpCfg = GROUP_BASE_PENALTY[debtGroup] || GROUP_BASE_PENALTY[5];

  let score = 790;
  const factors: RiskFactor[] = [
    {
      label: 'Định danh eKYC khớp CCCD/VNeID (QĐ 2345/QĐ-NHNN)',
      impact: 35,
      status: 'POSITIVE',
    },
  ];
  score += 35;

  if (grpCfg.penalty > 0) {
    score -= grpCfg.penalty;
    factors.push({
      label: `Phân loại ${record.creditStatus.debtGroupLabel}`,
      impact: -grpCfg.penalty,
      status: isBadDebt ? 'CRITICAL' : 'WARNING',
    });
  } else {
    factors.push({
      label: 'Lịch sử tín dụng Nhóm 1 (Đủ tiêu chuẩn TT 31/2024)',
      impact: 20,
      status: 'POSITIVE',
    });
    score += 20;
  }

  if (overdueDays > 0) {
    const dayPenalty = Math.min(140, Math.round(overdueDays * 0.45));
    score -= dayPenalty;
    factors.push({
      label: `Thời gian quá hạn (${overdueDays} ngày)`,
      impact: -dayPenalty,
      status: overdueDays > 90 ? 'CRITICAL' : 'WARNING',
    });
  }

  if (totalOverdueAmountVnd > 0) {
    const amtPenalty = Math.min(60, Math.round(totalOverdueAmountVnd / 3000000));
    score -= amtPenalty;
    factors.push({
      label: `Dư nợ quá hạn (${totalOverdueAmountVnd.toLocaleString('vi-VN')} đ)`,
      impact: -amtPenalty,
      status: totalOverdueAmountVnd >= 20000000 ? 'CRITICAL' : 'WARNING',
    });
  }

  if (record.amlRiskLevel === 'HIGH') {
    score -= 220;
    factors.push({
      label: 'Cảnh báo AML mức HIGH (Chặn giao dịch)',
      impact: -220,
      status: 'CRITICAL',
    });
  } else if (record.amlRiskLevel === 'MEDIUM') {
    score -= 70;
    factors.push({
      label: 'Cảnh báo AML mức MEDIUM (Cần rà soát)',
      impact: -70,
      status: 'WARNING',
    });
  }

  const clampedScore = Math.max(300, Math.min(850, score));
  const pdExtra = Math.min(20, overdueDays * 0.05);
  const amlPd = record.amlRiskLevel === 'HIGH' ? 35 : record.amlRiskLevel === 'MEDIUM' ? 12 : 0;
  const pd = Math.min(99.2, Math.max(0.8, Number((grpCfg.basePd + pdExtra + amlPd).toFixed(1))));

  let scoreTier: CreditEvaluation['scoreTier'] = 'EXCELLENT';
  if (clampedScore < 450) scoreTier = 'DEFAULT';
  else if (clampedScore < 580) scoreTier = 'HIGH_RISK';
  else if (clampedScore < 670) scoreTier = 'FAIR';
  else if (clampedScore < 760) scoreTier = 'GOOD';

  const baseLimit = Math.round(monthlyIncomeVnd * 3);
  const recommendedCreditLimitVnd =
    record.amlRiskLevel === 'HIGH' || isBadDebt
      ? 0
      : Math.round(baseLimit * grpCfg.limitMultiplier);

  return {
    creditScore: clampedScore,
    scoreTier,
    probabilityOfDefaultPct: pd,
    recommendedCreditLimitVnd,
    factors,
  };
}
