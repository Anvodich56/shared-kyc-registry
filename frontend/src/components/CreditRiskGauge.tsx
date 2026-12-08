import React from 'react';
import { CreditEvaluation } from '../types';
import { formatVnd } from '../api';

export function CreditRiskGauge({ evaluation }: { evaluation: CreditEvaluation }) {
  const { creditScore, probabilityOfDefaultPct, recommendedCreditLimitVnd, scoreTier, factors } =
    evaluation;

  // Normalize score 300..850 -> 0..1
  const pct = Math.max(0, Math.min(1, (creditScore - 300) / 550));
  const radius = 64;
  const circumference = Math.PI * radius; // semicircle
  const dashOffset = circumference * (1 - pct);

  const strokeColor =
    creditScore >= 700
      ? '#0ECB81'
      : creditScore >= 580
      ? '#F0B90B'
      : '#F6465D';

  const tierLabelMap: Record<CreditEvaluation['scoreTier'], string> = {
    EXCELLENT: 'XUẤT SẮC',
    GOOD: 'TỐT',
    FAIR: 'CẦN RÀ SOÁT',
    HIGH_RISK: 'RỦI RO CAO',
    DEFAULT: 'NỢ XẤU / CHẶN',
  };

  return (
    <div className="grid grid-cols-1 gap-4 rounded-lg border border-[#222A38] bg-[#161B26] p-4 md:grid-cols-12">
      {/* Left: Semi-circular SVG Risk Gauge */}
      <div className="flex flex-col items-center justify-center border-b border-[#222A38] pb-3 md:col-span-5 md:border-r md:border-b-0 md:pr-4 md:pb-0">
        <div className="text-[11px] font-semibold tracking-wider text-[#848E9C] uppercase">
          Credit Risk Gauge (300–850)
        </div>
        <div className="relative mt-2 flex flex-col items-center">
          <svg width="168" height="96" viewBox="0 0 168 96" aria-label={`Điểm tín dụng ${creditScore}`}>
            <path
              d="M 20 84 A 64 64 0 0 1 148 84"
              fill="none"
              stroke="#222A38"
              strokeWidth="12"
              strokeLinecap="round"
            />
            <path
              d="M 20 84 A 64 64 0 0 1 148 84"
              fill="none"
              stroke={strokeColor}
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              style={{ transition: 'stroke-dashoffset 350ms ease' }}
            />
          </svg>
          <div className="-mt-11 text-center">
            <div className="font-mono text-3xl font-bold tabular-nums" style={{ color: strokeColor }}>
              {creditScore}
            </div>
            <div className="mt-0.5 font-mono text-[10px] font-semibold tracking-wider text-[#EAECEF]">
              {tierLabelMap[scoreTier]}
            </div>
          </div>
        </div>

        <div className="mt-3 grid w-full grid-cols-2 gap-2 border-t border-[#222A38] pt-2.5 text-center">
          <div>
            <div className="text-[10px] text-[#848E9C]">Xác suất vỡ nợ (PD)</div>
            <div className="font-mono text-sm font-bold tabular-nums" style={{ color: strokeColor }}>
              {probabilityOfDefaultPct}%
            </div>
          </div>
          <div>
            <div className="text-[10px] text-[#848E9C]">Hạn mức BNPL đề xuất</div>
            <div className="font-mono text-xs font-bold text-[#EAECEF] tabular-nums">
              {recommendedCreditLimitVnd > 0 ? formatVnd(recommendedCreditLimitVnd) : '0 ₫ (KHÓA)'}
            </div>
          </div>
        </div>
      </div>

      {/* Right: Explainable Risk Factors (inspired by CRIX / CredVibe open-source scorecards) */}
      <div className="md:col-span-7">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-[#848E9C] uppercase">
            Phân rã Yếu tố Rủi ro (Minh họa Heuristic)
          </span>
          <span className="font-mono text-[10px] text-[#5E6673]">Không phải mô hình PD hiệu chỉnh</span>
        </div>
        <div className="space-y-1.5">
          {factors.map((f, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-2 rounded border border-[#222A38] bg-[#11151E] px-2.5 py-1.5 text-xs"
            >
              <span className="truncate text-[#C9D1DC]">{f.label}</span>
              <span
                className={`shrink-0 font-mono text-xs font-bold tabular-nums ${
                  f.status === 'POSITIVE'
                    ? 'text-[#0ECB81]'
                    : f.status === 'WARNING'
                    ? 'text-[#F0B90B]'
                    : 'text-[#F6465D]'
                }`}
              >
                {f.impact > 0 ? `+${f.impact}` : f.impact}đ
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
