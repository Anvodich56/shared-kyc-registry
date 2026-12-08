import React from 'react';
import {
  Activity,
  ShieldAlert,
  TrendingDown,
  Coins,
  Clock,
  Blocks,
  RefreshCw,
  BarChart3,
} from 'lucide-react';
import { formatShortHash, formatVnd } from '../api';
import { ExplorerResponse } from '../types';
import { AmlBadge, DebtGroupBadge } from './StatusBadges';

interface Props {
  explorer: ExplorerResponse | null;
  onRefresh: () => Promise<void>;
}

const GROUP_BAR_META: Record<number, { label: string; color: string }> = {
  1: { label: 'Nhóm 1 (Chuẩn)', color: '#0ECB81' },
  2: { label: 'Nhóm 2 (Chú ý)', color: '#F0B90B' },
  3: { label: 'Nhóm 3 (Nợ xấu)', color: '#FB923C' },
  4: { label: 'Nhóm 4 (Nợ xấu)', color: '#F6465D' },
  5: { label: 'Nhóm 5 (Mất vốn)', color: '#DC2626' },
};

export function ExplorerPanel({ explorer, onRefresh }: Props) {
  if (!explorer) {
    return (
      <div className="rounded-lg border border-[#222A38] bg-[#12161F] p-8 text-center text-xs text-[#848E9C]">
        Đang tải dữ liệu sổ cái liên ngân hàng...
      </div>
    );
  }

  const { kpis, alerts, blocks, mode, debtGroupDistribution = [] } = explorer;
  const maxGroupCount = Math.max(1, ...debtGroupDistribution.map((d) => d.count));

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[#F6465D]/40 bg-[#12161F] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#FF6B7F]">
            <span>Vụ vay chồng chéo Nợ xấu đã chặn</span>
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#EAECEF] tabular-nums">
            {kpis.preventedLoanStackingCount} lượt
          </div>
          <p className="mt-1 text-[11px] text-[#848E9C]">
            {kpis.badDebtProfilesCount} hồ sơ thuộc Nhóm 3–5 toàn liên minh
          </p>
        </div>

        <div className="rounded-lg border border-[#222A38] bg-[#12161F] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#848E9C]">
            <span>Dư nợ rủi ro tránh được (VNĐ)</span>
            <TrendingDown className="h-4 w-4 text-[#0ECB81]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#0ECB81] tabular-nums">
            {formatVnd(kpis.preventedRiskAmountVnd)}
          </div>
          <p className="mt-1 text-[11px] text-[#848E9C]">
            Bảo vệ hạn mức tín dụng &amp; BNPL TMĐT
          </p>
        </div>

        <div className="rounded-lg border border-[#222A38] bg-[#12161F] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#848E9C]">
            <span>Độ trễ đo thực tế (API + Crypto)</span>
            <Clock className="h-4 w-4 text-[#6095FF]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#EAECEF] tabular-nums">
            {kpis.avgMeasuredLatencyMs !== null ? `${kpis.avgMeasuredLatencyMs} ms` : 'Chưa có mẫu'}
          </div>
          <p className="mt-1 text-[11px] text-[#848E9C]">
            Trung bình qua {kpis.latencySampleCount} lượt đo trên {mode}
          </p>
        </div>

        <div className="rounded-lg border border-[#222A38] bg-[#12161F] p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#848E9C]">
            <span>Doanh thu chia sẻ phí KYC</span>
            <Coins className="h-4 w-4 text-[#F0B90B]" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#F0B90B] tabular-nums">
            {formatVnd(kpis.totalCostSharingVnd)}
          </div>
          <p className="mt-1 text-[11px] text-[#848E9C]">
            {kpis.totalReuseCount} lượt tái sử dụng hồ sơ (15.000đ/lượt)
          </p>
        </div>
      </section>

      {/* Portfolio Distribution Bar Chart (NHNN Circular 31/2024) */}
      <section className="rounded-lg border border-[#222A38] bg-[#12161F] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[#6095FF]" />
            <h3 className="text-xs font-bold tracking-wide text-[#EAECEF] uppercase">
              Phân bố Danh mục 5 Nhóm nợ (Thông tư 31/2024/TT-NHNN)
            </h3>
          </div>
          <span className="font-mono text-xs text-[#848E9C]">
            Tổng hồ sơ: <strong className="text-[#EAECEF]">{kpis.totalRecords}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
          {[1, 2, 3, 4, 5].map((grp) => {
            const found = debtGroupDistribution.find((d) => d.debtGroup === grp);
            const count = found?.count ?? 0;
            const meta = GROUP_BAR_META[grp];
            const widthPct = Math.round((count / maxGroupCount) * 100);
            return (
              <div key={grp} className="rounded border border-[#222A38] bg-[#0B0E14] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#C9D1DC]">{meta.label}</span>
                  <span className="font-mono font-bold" style={{ color: meta.color }}>
                    {count}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#1D2433]">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${widthPct}%`, backgroundColor: meta.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Bad-Debt & AML Risk Radar */}
        <section className="rounded-lg border border-[#222A38] bg-[#12161F] p-5 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between border-b border-[#222A38] pb-2.5">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#F6465D]" />
              <h3 className="text-xs font-bold tracking-wide text-[#EAECEF] uppercase">
                Radar Cảnh báo Nợ xấu (NPL) &amp; AML
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onRefresh()}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#2A3346] bg-[#171C28] px-2 py-1 text-[11px] text-[#C9D1DC] hover:bg-[#1E2536]"
            >
              <RefreshCw className="h-3 w-3" />
              Cập nhật
            </button>
          </div>

          {alerts.length === 0 ? (
            <div className="rounded border border-dashed border-[#2A3346] bg-[#0B0E14] p-6 text-center text-xs text-[#848E9C]">
              Không có cảnh báo nợ xấu hoặc AML nào đang hoạt động.
            </div>
          ) : (
            <div className="max-h-[430px] space-y-2.5 overflow-auto pr-1">
              {alerts.map((al) => (
                <div
                  key={al.kycId}
                  className="rounded border border-[#F6465D]/40 bg-[#F6465D]/10 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#EAECEF]">{al.kycId}</span>
                    <div className="flex items-center gap-1.5">
                      <DebtGroupBadge debtGroup={al.debtGroup} isBadDebt={al.isBadDebt} />
                      <AmlBadge level={al.amlRiskLevel} />
                    </div>
                  </div>
                  <div className="mt-2 font-mono text-[11px] text-[#848E9C]">
                    HashID: {formatShortHash(al.customerHashId, 10)} • Báo cáo: {al.reportingBank}
                  </div>
                  <div className="mt-1 text-[#C9D1DC]">
                    Quá hạn <strong className="font-mono">{al.overdueDays} ngày</strong> • Dư nợ:{' '}
                    <strong className="font-mono">{formatVnd(al.totalOverdueAmountVnd)}</strong>
                  </div>
                  {al.amlReason && (
                    <div className="mt-1 font-medium text-[#FF6B7F]">AML: {al.amlReason}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right: Immutable Hash-Linked Block Chain */}
        <section className="rounded-lg border border-[#222A38] bg-[#12161F] p-5 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between border-b border-[#222A38] pb-2.5">
            <div className="flex items-center gap-2">
              <Blocks className="h-4 w-4 text-[#6095FF]" />
              <h3 className="text-xs font-bold tracking-wide text-[#EAECEF] uppercase">
                Chuỗi Block Kiểm toán Bất biến ({mode === 'fabric' ? 'Hyperledger Fabric' : 'Local SHA-256 Chain'})
              </h3>
            </div>
            <span className="rounded bg-[#171C28] px-2 py-0.5 font-mono text-xs text-[#C9D1DC]">
              {blocks.length} blocks
            </span>
          </div>

          <div className="max-h-[430px] space-y-2 overflow-auto pr-1">
            {blocks.map((blk) => (
              <div
                key={`${blk.blockNumber}-${blk.txId}`}
                className="rounded border border-[#222A38] bg-[#0B0E14] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-[#2B6DF8] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                      #{blk.blockNumber}
                    </span>
                    <span className="font-mono font-bold text-[#6095FF]">{blk.fnName}</span>
                    <span className="font-mono text-[#848E9C]">• {blk.kycId}</span>
                  </div>
                  <span className="font-mono text-[11px] text-[#5E6673]">
                    {blk.actor} • {new Date(blk.timestamp).toLocaleTimeString('vi-VN')}
                  </span>
                </div>

                <div className="mt-2 grid grid-cols-1 gap-1 font-mono text-[11px] text-[#848E9C] sm:grid-cols-2">
                  <div>Prev: {formatShortHash(blk.previousHash, 10)}</div>
                  <div>Hash: {formatShortHash(blk.blockHash, 10)}</div>
                </div>

                {blk.events && blk.events.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {blk.events.map((ev, idx) => (
                      <span
                        key={idx}
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          ev.name.includes('BadDebt') || ev.name.includes('AML') || ev.name.includes('Tamper')
                            ? 'bg-[#F6465D]/15 text-[#FF6B7F]'
                            : 'bg-[#0ECB81]/15 text-[#0ECB81]'
                        }`}
                      >
                        Event: {ev.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
