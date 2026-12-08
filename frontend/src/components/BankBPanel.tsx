import React, { useState } from 'react';
import {
  Search,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  Send,
  FileKey2,
  FlaskConical,
  Ban,
  CheckCircle2,
  ListChecks,
  Activity,
  History,
  FileText,
} from 'lucide-react';
import { api, formatShortHash, formatVnd } from '../api';
import { BadDebtCheckResult, BatchCheckResponse, BlockRecord, KycRecord, VerifyKycResult } from '../types';
import { AmlBadge, ConsentBadge, DebtGroupBadge } from './StatusBadges';
import { CreditRiskGauge } from './CreditRiskGauge';

interface Props {
  records: KycRecord[];
  blocks: BlockRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  onGoCustomer: () => void;
}

type BottomTab = 'decrypted' | 'debtHistory' | 'auditLogs' | 'batch';

export function BankBPanel({ records, blocks, onRefresh, onNotify, onGoCustomer }: Props) {
  const [query, setQuery] = useState('KYC-2026-0002');
  const [purpose, setPurpose] = useState('Thẩm định cấp hạn mức vay tiêu dùng / BNPL 50 triệu VNĐ');
  const [loading, setLoading] = useState(false);
  const [checkResult, setCheckResult] = useState<BadDebtCheckResult | null>(null);
  const [verifyResult, setVerifyResult] = useState<VerifyKycResult | null>(null);
  const [batchResult, setBatchResult] = useState<BatchCheckResponse | null>(null);
  const [bottomTab, setBottomTab] = useState<BottomTab>('decrypted');

  const matchedRecord = checkResult
    ? records.find((r) => r.kycId === checkResult.kycId) || null
    : null;

  async function runBadDebtCheck(target?: string) {
    const q = (target ?? query).trim();
    if (!q) return;
    setQuery(q);
    setLoading(true);
    setVerifyResult(null);
    try {
      const res = await api.checkBadDebt(q);
      setCheckResult(res);
      if (res.creditStatus.isBadDebt || res.amlRiskLevel === 'HIGH') {
        onNotify('error', res.alertBanner);
      } else {
        onNotify('success', res.alertBanner);
      }
      await onRefresh();
    } catch (err) {
      setCheckResult(null);
      onNotify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function runBatchScreening() {
    if (records.length === 0) return;
    setLoading(true);
    try {
      const res = await api.batchCheckBadDebt(records.map((r) => r.kycId));
      setBatchResult(res);
      setBottomTab('batch');
      onNotify(
        'info',
        `Đã sàng lọc hàng loạt ${res.totalChecked} hồ sơ (${res.latencyMs ?? 0}ms): phát hiện ${res.rejectedCount} hồ sơ cần cảnh báo / chặn.`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestAccess() {
    if (!checkResult) return;
    setLoading(true);
    try {
      const res = await api.requestAccess(checkResult.kycId, purpose);
      if (res.warning) {
        onNotify('info', `Đã gửi yêu cầu kèm cảnh báo: ${res.warning}`);
      } else {
        onNotify('success', `Đã gửi yêu cầu xem chi tiết hồ sơ ${checkResult.kycId} tới Khách hàng.`);
      }
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify(simulateTamper = false) {
    if (!checkResult) return;
    setLoading(true);
    try {
      const res = await api.verifyKyc(checkResult.kycId, simulateTamper);
      setVerifyResult(res);
      setBottomTab('decrypted');
      if (!res.verified || !res.integrityMatched) {
        onNotify('error', res.message || 'Phát hiện giả mạo dữ liệu IPFS!');
      } else {
        onNotify(
          'success',
          `Khớp SHA-256 100% & giải mã thành công! Đã ghi nhận phí chia sẻ 15.000 VNĐ cho ${res.creditStatus.reportingBank}.`
        );
      }
      await onRefresh();
    } catch (err) {
      setVerifyResult(null);
      onNotify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const isBadDebt = Boolean(checkResult?.creditStatus.isBadDebt);
  const isAmlHigh = checkResult?.amlRiskLevel === 'HIGH';
  const isBlocked = isBadDebt || isAmlHigh;
  const isGroup2 = !isBlocked && checkResult?.creditStatus.debtGroup === 2;
  const bankBConsent = matchedRecord?.consents?.BANK_B;

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
      {/* LEFT RAIL (3 cols): BingX-style Market Watchlist + Batch Screening */}
      <aside className="flex flex-col rounded-lg border border-[#222A38] bg-[#12161F] xl:col-span-3">
        <div className="flex items-center justify-between border-b border-[#222A38] px-3.5 py-2.5">
          <div>
            <h3 className="text-xs font-bold tracking-wide text-[#EAECEF] uppercase">
              Watchlist Hồ sơ Liên minh
            </h3>
            <p className="text-[11px] text-[#848E9C]">{records.length} khách hàng on-chain</p>
          </div>
          <button
            type="button"
            disabled={loading || records.length === 0}
            onClick={runBatchScreening}
            className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#2B6DF8]/50 bg-[#2B6DF8]/15 px-2 py-1 text-[11px] font-semibold text-[#6095FF] transition hover:bg-[#2B6DF8]/25 disabled:opacity-40"
          >
            <ListChecks className="h-3.5 w-3.5" />
            Batch Check
          </button>
        </div>

        <div className="grid grid-cols-12 border-b border-[#222A38] px-3.5 py-1.5 font-mono text-[10px] text-[#5E6673] uppercase">
          <div className="col-span-6">KYC ID / Khách</div>
          <div className="col-span-3 text-right">Score</div>
          <div className="col-span-3 text-right">Nhóm</div>
        </div>

        <div className="max-h-[540px] flex-1 divide-y divide-[#1A202C] overflow-auto">
          {records.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#848E9C]">
              Chưa có dữ liệu. Bấm <strong className="text-[#F0B90B]">VST Demo</strong> ở thanh trên cùng.
            </div>
          ) : (
            records.map((rec) => {
              const selected = checkResult?.kycId === rec.kycId;
              const score = rec.creditEvaluation?.creditScore ?? 0;
              const colorClass = rec.creditStatus.isBadDebt || rec.amlRiskLevel === 'HIGH'
                ? 'text-[#F6465D]'
                : rec.creditStatus.debtGroup === 2
                ? 'text-[#F0B90B]'
                : 'text-[#0ECB81]';

              return (
                <button
                  key={rec.kycId}
                  type="button"
                  onClick={() => runBadDebtCheck(rec.kycId)}
                  className={`grid w-full cursor-pointer grid-cols-12 items-center px-3.5 py-2.5 text-left transition ${
                    selected ? 'bg-[#1D2536]' : 'hover:bg-[#171C28]'
                  }`}
                >
                  <div className="col-span-6 min-w-0 pr-1">
                    <div className="truncate font-mono text-xs font-bold text-[#EAECEF]">
                      {rec.kycId}
                    </div>
                    <div className="truncate text-[11px] text-[#848E9C]">
                      {rec.offchainMeta?.maskedName || formatShortHash(rec.customerHashId, 6)}
                    </div>
                  </div>
                  <div className={`col-span-3 text-right font-mono text-xs font-bold tabular-nums ${colorClass}`}>
                    {score || '—'}
                  </div>
                  <div className="col-span-3 text-right">
                    <span
                      className={`inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        rec.creditStatus.isBadDebt
                          ? 'bg-[#F6465D]/15 text-[#FF6B7F]'
                          : rec.creditStatus.debtGroup === 2
                          ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                          : 'bg-[#0ECB81]/15 text-[#0ECB81]'
                      }`}
                    >
                      N{rec.creditStatus.debtGroup}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER MAIN TERMINAL (6 cols): Instant Search + Risk Verdict + Credit Gauge + Bottom Dock */}
      <div className="space-y-3 xl:col-span-6">
        {/* Search Bar */}
        <section className="rounded-lg border border-[#222A38] bg-[#12161F] p-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#5E6673]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Nhập KYC ID (KYC-2026-0002) hoặc số CCCD (001092008899)..."
                className="w-full rounded border border-[#2A3346] bg-[#0B0E14] py-2 pr-3 pl-9 font-mono text-xs text-[#EAECEF] placeholder:text-[#5E6673] focus:border-[#2B6DF8] focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => runBadDebtCheck()}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded bg-[#2B6DF8] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#1E5AE0] disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              Kiểm tra Nợ xấu tức thì
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-[#848E9C]">Tra nhanh:</span>
            <button
              type="button"
              onClick={() => runBadDebtCheck('KYC-2026-0002')}
              className="cursor-pointer rounded border border-[#F6465D]/40 bg-[#F6465D]/10 px-2 py-0.5 font-mono text-[#FF6B7F] hover:bg-[#F6465D]/20"
            >
              KYC-2026-0002 (Nợ xấu N4)
            </button>
            <button
              type="button"
              onClick={() => runBadDebtCheck('KYC-2026-0001')}
              className="cursor-pointer rounded border border-[#0ECB81]/40 bg-[#0ECB81]/10 px-2 py-0.5 font-mono text-[#0ECB81] hover:bg-[#0ECB81]/20"
            >
              KYC-2026-0001 (Sạch N1)
            </button>
            <button
              type="button"
              onClick={() => runBadDebtCheck('001092008899')}
              className="cursor-pointer rounded border border-[#2A3346] bg-[#171C28] px-2 py-0.5 font-mono text-[#C9D1DC] hover:bg-[#1E2536]"
            >
              CCCD: 001092008899
            </button>
          </div>
        </section>

        {/* Verdict + Gauge */}
        {!checkResult ? (
          <div className="rounded-lg border border-dashed border-[#2A3346] bg-[#12161F] p-10 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-[#5E6673]" />
            <p className="mt-2 text-sm font-medium text-[#C9D1DC]">
              Chọn một hồ sơ ở Watchlist bên trái hoặc bấm &ldquo;Kiểm tra Nợ xấu tức thì&rdquo;
            </p>
            <p className="mt-1 text-xs text-[#848E9C]">
              Hệ thống sẽ truy vấn sổ cái Hyperledger Fabric / SHA-256 theo thời gian thực (Zero-PII).
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Risk Verdict Banner */}
            <section
              className={`rounded-lg border p-4 ${
                isBlocked
                  ? 'border-[#F6465D] bg-[#F6465D]/10'
                  : isGroup2
                  ? 'border-[#F0B90B] bg-[#F0B90B]/10'
                  : 'border-[#0ECB81] bg-[#0ECB81]/10'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`rounded-md p-2 text-white ${
                      isBlocked ? 'bg-[#F6465D]' : isGroup2 ? 'bg-[#F0B90B] text-black' : 'bg-[#0ECB81] text-black'
                    }`}
                  >
                    {isBlocked ? (
                      <ShieldAlert className="h-6 w-6" />
                    ) : isGroup2 ? (
                      <AlertTriangle className="h-6 w-6" />
                    ) : (
                      <ShieldCheck className="h-6 w-6" />
                    )}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                          isBlocked
                            ? 'bg-[#F6465D] text-white'
                            : isGroup2
                            ? 'bg-[#F0B90B] text-black'
                            : 'bg-[#0ECB81] text-black'
                        }`}
                      >
                        {checkResult.decisionPolicy}
                      </span>
                      <span className="font-mono text-xs font-bold text-[#EAECEF]">
                        {checkResult.kycId}
                      </span>
                      <AmlBadge level={checkResult.amlRiskLevel} />
                    </div>
                    <h3
                      className={`mt-1.5 text-sm font-bold sm:text-base ${
                        isBlocked ? 'text-[#FF7A8B]' : isGroup2 ? 'text-[#F0B90B]' : 'text-[#0ECB81]'
                      }`}
                    >
                      {checkResult.alertBanner}
                    </h3>
                    <p className="mt-1 text-xs text-[#C9D1DC]">
                      {checkResult.creditStatus.debtGroupLabel} • Quá hạn{' '}
                      <strong className="font-mono">{checkResult.creditStatus.overdueDays} ngày</strong> • Dư nợ:{' '}
                      <strong className="font-mono">
                        {formatVnd(checkResult.creditStatus.totalOverdueAmountVnd)}
                      </strong>{' '}
                      • Nguồn: <strong className="font-mono">{checkResult.creditStatus.reportingBank}</strong>
                    </p>
                  </div>
                </div>

                <div className="rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-1.5 text-right font-mono text-[11px]">
                  <div className="text-[#5E6673]">Zero-PII Hash</div>
                  <div className="text-[#EAECEF]">{formatShortHash(checkResult.customerHashId, 8)}</div>
                </div>
              </div>

              {isBlocked && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-[#F6465D]/40 bg-[#0B0E14]/80 px-3 py-2 text-xs text-[#FF7A8B]">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Ban className="h-3.5 w-3.5" />
                    Khóa nút duyệt nhanh thẻ tín dụng / BNPL theo Điều 9 Thông tư 31/2024/TT-NHNN.
                  </span>
                  <span className="font-mono text-[10px]">Logged: BAD_DEBT_CHECK</span>
                </div>
              )}
            </section>

            {/* Credit Risk Gauge + Explainable Factors */}
            {checkResult.creditEvaluation && (
              <CreditRiskGauge evaluation={checkResult.creditEvaluation} />
            )}
          </div>
        )}

        {/* BingX-style Bottom Dock Tabs */}
        <section className="rounded-lg border border-[#222A38] bg-[#12161F]">
          <div className="flex flex-wrap items-center gap-1 border-b border-[#222A38] px-3 pt-2">
            {[
              { id: 'decrypted' as BottomTab, label: 'Hồ sơ Giải mã eKYC', icon: <FileText className="h-3.5 w-3.5" /> },
              { id: 'debtHistory' as BottomTab, label: 'Lịch sử Chuyển nhóm nợ', icon: <History className="h-3.5 w-3.5" /> },
              { id: 'auditLogs' as BottomTab, label: 'Nhật ký Kiểm toán', icon: <Activity className="h-3.5 w-3.5" /> },
              { id: 'batch' as BottomTab, label: 'Kết quả Batch Check', icon: <ListChecks className="h-3.5 w-3.5" /> },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBottomTab(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
                  bottomTab === tab.id
                    ? 'border-[#2B6DF8] text-[#EAECEF]'
                    : 'border-transparent text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          <div className="p-4">
            {bottomTab === 'decrypted' && (
              !verifyResult ? (
                <div className="rounded border border-dashed border-[#2A3346] bg-[#0B0E14]/60 p-5 text-center text-xs text-[#848E9C]">
                  Sau khi Khách hàng duyệt quyền ở ví, bấm{' '}
                  <strong className="text-[#0ECB81]">&ldquo;2. Giải mã &amp; Đối chiếu Hash&rdquo;</strong>{' '}
                  ở bảng Thực thi bên phải để kiểm tra SHA-256 và đọc hồ sơ chi tiết.
                </div>
              ) : !verifyResult.verified || !verifyResult.integrityMatched ? (
                <div className="rounded border border-[#F6465D] bg-[#F6465D]/10 p-4 text-xs text-[#FF7A8B]">
                  <div className="flex items-center gap-2 font-bold">
                    <ShieldAlert className="h-4 w-4" />
                    CẢNH BÁO GIẢ MẠO DỮ LIỆU OFF-CHAIN ({verifyResult.errorCode})
                  </div>
                  <p className="mt-1 text-[#EAECEF]">{verifyResult.message}</p>
                  <div className="mt-2.5 space-y-1 rounded bg-[#0B0E14] p-2.5 font-mono text-[11px]">
                    <div className="text-[#848E9C]">
                      Fabric SHA-256: <span className="text-[#0ECB81]">{verifyResult.expectedSha256}</span>
                    </div>
                    <div className="text-[#848E9C]">
                      IPFS Observed : <span className="text-[#F6465D]">{verifyResult.observedSha256}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#0ECB81]/40 bg-[#0ECB81]/10 px-3 py-2 text-xs font-semibold text-[#0ECB81]">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />
                      SHA-256 khớp 100% với Fabric • Giải mã AES-256-GCM thành công
                    </span>
                    <span className="font-mono">
                      Cost-Sharing: +{formatVnd(verifyResult.costSharing?.feePerReuseVnd || 15000)}
                    </span>
                  </div>
                  {verifyResult.decryptedProfile && (
                    <div className="grid grid-cols-2 gap-3 rounded border border-[#222A38] bg-[#0B0E14] p-3.5 text-xs sm:grid-cols-3">
                      <div>
                        <div className="text-[#5E6673]">Họ và tên</div>
                        <div className="mt-0.5 font-semibold text-[#EAECEF]">
                          {verifyResult.decryptedProfile.fullName}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#5E6673]">Số CCCD gắn chip</div>
                        <div className="mt-0.5 font-mono font-semibold text-[#EAECEF]">
                          {verifyResult.decryptedProfile.cccdNumber}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#5E6673]">Thu nhập khai báo</div>
                        <div className="mt-0.5 font-mono font-semibold text-[#0ECB81]">
                          {formatVnd(verifyResult.decryptedProfile.declaredMonthlyIncomeVnd)}/th
                        </div>
                      </div>
                      <div>
                        <div className="text-[#5E6673]">Ngày sinh / SĐT</div>
                        <div className="mt-0.5 text-[#C9D1DC]">
                          {verifyResult.decryptedProfile.dateOfBirth} • {verifyResult.decryptedProfile.phoneNumber}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#5E6673]">Sinh trắc QĐ 2345</div>
                        <div className="mt-0.5 font-mono font-semibold text-[#0ECB81]">
                          {verifyResult.decryptedProfile.biometricMatchScore}% • VNeID OK
                        </div>
                      </div>
                      <div>
                        <div className="text-[#5E6673]">Địa chỉ</div>
                        <div className="mt-0.5 truncate text-[#C9D1DC]" title={verifyResult.decryptedProfile.address}>
                          {verifyResult.decryptedProfile.address}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            )}

            {bottomTab === 'debtHistory' && (
              <div className="max-h-56 space-y-2 overflow-auto">
                {(matchedRecord?.creditStatus.debtHistory || checkResult?.creditStatus.debtHistory || []).map(
                  (h, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-2 rounded border border-[#222A38] bg-[#0B0E14] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-mono font-bold text-[#EAECEF]">Nhóm {h.debtGroup}</span>{' '}
                        <span className="text-[#848E9C]">({h.overdueDays} ngày)</span> —{' '}
                        <span className="text-[#C9D1DC]">{h.reason}</span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-[#5E6673]">{h.updatedBy}</span>
                    </div>
                  )
                )}
              </div>
            )}

            {bottomTab === 'auditLogs' && (
              <div className="max-h-56 space-y-1.5 overflow-auto">
                {[...(matchedRecord?.auditLogs || [])].reverse().map((l, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 rounded border border-[#222A38] bg-[#0B0E14] px-3 py-1.5 font-mono text-[11px]"
                  >
                    <div className="truncate">
                      <span className="font-bold text-[#6095FF]">{l.action}</span>{' '}
                      <span className="text-[#5E6673]">by {l.actor}</span> •{' '}
                      <span className="text-[#C9D1DC]">{l.result}</span>
                    </div>
                    <span className={l.integrityMatched ? 'text-[#0ECB81]' : 'text-[#F6465D]'}>
                      {l.integrityMatched ? 'OK' : 'TAMPER'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {bottomTab === 'batch' && (
              !batchResult ? (
                <div className="text-center text-xs text-[#848E9C]">
                  Bấm nút <strong>Batch Check</strong> ở Watchlist bên trái để sàng lọc toàn bộ danh sách khách hàng cùng lúc.
                </div>
              ) : (
                <div className="max-h-60 overflow-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-[#222A38] text-[10px] text-[#5E6673] uppercase">
                      <tr>
                        <th className="py-1.5">KYC ID</th>
                        <th className="py-1.5">Nhóm</th>
                        <th className="py-1.5">Score</th>
                        <th className="py-1.5">PD%</th>
                        <th className="py-1.5">Khuyến nghị</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A202C]">
                      {batchResult.results.map((r) => (
                        <tr key={r.query} className="hover:bg-[#171C28]">
                          <td className="py-1.5 font-bold text-[#EAECEF]">{r.kycId || r.query}</td>
                          <td className="py-1.5">N{r.creditStatus?.debtGroup ?? '-'}</td>
                          <td className="py-1.5">{r.creditEvaluation?.creditScore ?? '-'}</td>
                          <td className="py-1.5">{r.creditEvaluation?.probabilityOfDefaultPct ?? '-'}%</td>
                          <td
                            className={`py-1.5 font-bold ${
                              r.decisionPolicy === 'APPROVE_FAST'
                                ? 'text-[#0ECB81]'
                                : r.decisionPolicy === 'MANUAL_REVIEW'
                                ? 'text-[#F0B90B]'
                                : 'text-[#F6465D]'
                            }`}
                          >
                            {r.decisionPolicy}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>
        </section>
      </div>

      {/* RIGHT RAIL (3 cols): BingX Execution Ticket + Live Consortium Tape */}
      <aside className="space-y-3 xl:col-span-3">
        {/* eKYC Execution Ticket */}
        <section className="rounded-lg border border-[#222A38] bg-[#12161F] p-4">
          <div className="mb-3 flex items-center justify-between border-b border-[#222A38] pb-2.5">
            <h3 className="text-xs font-bold tracking-wide text-[#EAECEF] uppercase">
              Lệnh Thẩm định eKYC
            </h3>
            <ConsentBadge status={bankBConsent?.status} />
          </div>

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#848E9C]">
                Mục đích truy cập (Luật 91/2025/QH15)
              </label>
              <input
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-2 text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={!checkResult || loading || isAmlHigh}
              onClick={handleRequestAccess}
              className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded bg-[#2B6DF8] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#1E5AE0] disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              1. Gửi Yêu cầu Truy cập eKYC
            </button>

            {bankBConsent?.status === 'PENDING' && (
              <button
                type="button"
                onClick={onGoCustomer}
                className="w-full cursor-pointer rounded border border-[#2B6DF8]/50 bg-[#2B6DF8]/15 px-3 py-2 text-xs font-semibold text-[#6095FF] hover:bg-[#2B6DF8]/25"
              >
                Mở Ví Khách hàng để duyệt →
              </button>
            )}

            <div className="border-t border-[#222A38] pt-3">
              <div className="mb-2 text-[11px] text-[#848E9C]">
                Thực thi IPFS + AES-256-GCM + SHA-256
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!checkResult || loading}
                  onClick={() => handleVerify(false)}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded bg-[#0ECB81] px-3 py-2 text-xs font-bold text-[#0B0E14] transition hover:bg-[#0BB574] disabled:opacity-40"
                >
                  <FileKey2 className="h-3.5 w-3.5" />
                  2. Giải mã &amp; Đối chiếu Hash
                </button>

                <button
                  type="button"
                  disabled={!checkResult || loading}
                  onClick={() => handleVerify(true)}
                  className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-3 py-2 text-xs font-semibold text-[#F0B90B] transition hover:bg-[#F0B90B]/20 disabled:opacity-40"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  Giả lập sửa 1 byte (Tamper Test)
                </button>
              </div>
            </div>

            {matchedRecord && (
              <div className="rounded border border-[#222A38] bg-[#0B0E14] p-2.5 font-mono text-[10px] text-[#848E9C]">
                <div className="flex justify-between">
                  <span>Phí tái sử dụng KYC:</span>
                  <span className="text-[#EAECEF]">15.000 ₫</span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>IPFS CID:</span>
                  <span className="text-[#EAECEF]">{formatShortHash(matchedRecord.ipfsCid, 6)}</span>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Live Consortium Tape (BingX Recent Trades style) */}
        <section className="rounded-lg border border-[#222A38] bg-[#12161F]">
          <div className="flex items-center justify-between border-b border-[#222A38] px-3.5 py-2.5">
            <h3 className="text-xs font-bold tracking-wide text-[#EAECEF] uppercase">
              Luồng Giao dịch Liên minh
            </h3>
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#0ECB81]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#0ECB81]" />
              LIVE
            </span>
          </div>

          <div className="max-h-60 divide-y divide-[#1A202C] overflow-auto px-3 py-1 font-mono text-[11px]">
            {blocks.slice(0, 10).map((b) => {
              const isAlert =
                b.events?.some((e) => /BadDebt|AML|Tamper/.test(e.name)) ||
                b.fnName === 'UpdateDebtStatus';
              return (
                <div key={`${b.blockNumber}-${b.txId}`} className="flex items-center justify-between py-1.5">
                  <div className="min-w-0 pr-2">
                    <div className={`truncate font-semibold ${isAlert ? 'text-[#F6465D]' : 'text-[#0ECB81]'}`}>
                      #{b.blockNumber} {b.fnName}
                    </div>
                    <div className="truncate text-[10px] text-[#848E9C]">
                      {b.kycId} • {b.actor}
                    </div>
                  </div>
                  <span className="shrink-0 text-[10px] text-[#5E6673]">
                    {new Date(b.timestamp).toLocaleTimeString('vi-VN')}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </aside>
    </div>
  );
}
