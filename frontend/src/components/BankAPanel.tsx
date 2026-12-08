import React, { useState } from 'react';
import {
  Building2,
  FilePlus2,
  ShieldAlert,
  CheckCircle2,
  Eye,
  AlertOctagon,
  RefreshCw,
} from 'lucide-react';
import { api, formatShortHash, formatVnd } from '../api';
import { KycRecord } from '../types';
import { AmlBadge, DebtGroupBadge } from './StatusBadges';

interface Props {
  records: KycRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function BankAPanel({ records, onRefresh, onNotify }: Props) {
  const [submitting, setSubmitting] = useState(false);
  const [rawEnvelopeModal, setRawEnvelopeModal] = useState<{
    cid: string;
    envelope: Record<string, unknown>;
  } | null>(null);

  const [form, setForm] = useState({
    fullName: 'Lê Thị Thu Hà',
    cccdNumber: '079195003311',
    dateOfBirth: '1995-08-19',
    phoneNumber: '0912345678',
    address: '88 Lý Thường Kiệt, Hoàn Kiếm, Hà Nội',
    declaredMonthlyIncomeVnd: 24000000,
    biometricMatchScore: 99.5,
    debtGroup: 1,
    overdueDays: 0,
    overdueAmountVnd: 0,
    debtReason: 'Khởi tạo hồ sơ tín dụng sạch (Nhóm 1)',
    amlRiskLevel: 'LOW' as 'LOW' | 'MEDIUM' | 'HIGH',
  });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.createKyc({
        ...form,
        issuerBank: 'BANK_A',
        vneidVerified: true,
      });
      onNotify(
        'success',
        `Đã mã hóa AES-256-GCM + ghi sổ cái hồ sơ ${res.record.kycId} (CID: ${formatShortHash(res.record.ipfsCid, 10)}).`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function quickUpdateDebt(
    kycId: string,
    debtGroup: number,
    overdueDays: number,
    overdueAmountVnd: number,
    reason: string
  ) {
    setSubmitting(true);
    try {
      await api.updateDebtStatus(kycId, {
        debtGroup,
        overdueDays,
        overdueAmountVnd,
        reason,
        actor: 'BANK_A',
      });
      onNotify(
        debtGroup >= 3 ? 'info' : 'success',
        `Đã đồng bộ ${kycId} sang Nhóm ${debtGroup} lên sổ cái Fabric thời gian thực.`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function quickFlagAml(kycId: string, level: 'LOW' | 'HIGH') {
    setSubmitting(true);
    try {
      await api.flagAml(
        kycId,
        level,
        level === 'HIGH'
          ? 'Cảnh báo AML mức HIGH: Giao dịch chuyển tiền bất thường xuyên biên giới'
          : 'Đã xác minh nguồn tiền hợp pháp, đưa AML về LOW'
      );
      onNotify(
        level === 'HIGH' ? 'info' : 'success',
        `Đã cập nhật cờ AML=${level} cho ${kycId}.`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function inspectCiphertext(cid: string) {
    try {
      const data = await api.getRawIpfsEnvelope(cid);
      setRawEnvelopeModal(data);
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left: Create eKYC Form */}
      <section className="rounded-lg border border-[#222A38] bg-[#12161F] p-5 lg:col-span-5">
        <div className="mb-4 flex items-center gap-2.5 border-b border-[#222A38] pb-3">
          <div className="rounded bg-[#2B6DF8]/15 p-2 text-[#6095FF]">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#EAECEF]">
              Ngân hàng A — Khởi tạo eKYC &amp; Nhóm nợ
            </h2>
            <p className="text-xs text-[#848E9C]">
              Xác thực CCCD gắn chip (QĐ 2345), mã hóa AES-256-GCM lên Private IPFS
            </p>
          </div>
        </div>

        <form onSubmit={handleCreate} className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#848E9C]">Họ và tên</label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-3 py-2 text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#848E9C]">
                Số CCCD (băm SHA-256)
              </label>
              <input
                type="text"
                required
                value={form.cccdNumber}
                onChange={(e) => setForm({ ...form, cccdNumber: e.target.value })}
                className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-3 py-2 font-mono text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#848E9C]">Ngày sinh</label>
              <input
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-2 text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#848E9C]">
                Thu nhập/tháng (VNĐ)
              </label>
              <input
                type="number"
                value={form.declaredMonthlyIncomeVnd}
                onChange={(e) =>
                  setForm({ ...form, declaredMonthlyIncomeVnd: Number(e.target.value) })
                }
                className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-2 font-mono text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#848E9C]">
                Khớp sinh trắc (%)
              </label>
              <input
                type="number"
                step="0.1"
                max="100"
                min="0"
                value={form.biometricMatchScore}
                onChange={(e) =>
                  setForm({ ...form, biometricMatchScore: Number(e.target.value) })
                }
                className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-2 font-mono text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded border border-[#222A38] bg-[#171C28] p-3">
            <div className="mb-2 text-xs font-semibold text-[#C9D1DC]">
              Phân loại nhóm nợ ban đầu (Thông tư 31/2024/TT-NHNN)
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <select
                  value={form.debtGroup}
                  onChange={(e) => {
                    const g = Number(e.target.value);
                    const defaultDays = g === 1 ? 0 : g === 2 ? 35 : g === 3 ? 120 : g === 4 ? 210 : 400;
                    const defaultAmt = g >= 2 ? 55000000 : 0;
                    setForm({
                      ...form,
                      debtGroup: g,
                      overdueDays: defaultDays,
                      overdueAmountVnd: defaultAmt,
                    });
                  }}
                  className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-2 text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
                >
                  <option value={1}>Nhóm 1 — Đủ tiêu chuẩn (&lt;10 ngày)</option>
                  <option value={2}>Nhóm 2 — Cần chú ý (10–90 ngày)</option>
                  <option value={3}>Nhóm 3 — Dưới tiêu chuẩn (91–180 ngày • Nợ xấu)</option>
                  <option value={4}>Nhóm 4 — Nghi ngờ (181–360 ngày • Nợ xấu)</option>
                  <option value={5}>Nhóm 5 — Có khả năng mất vốn (&gt;360 ngày • Nợ xấu)</option>
                </select>
              </div>
              <div>
                <select
                  value={form.amlRiskLevel}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      amlRiskLevel: e.target.value as 'LOW' | 'MEDIUM' | 'HIGH',
                    })
                  }
                  className="w-full rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-2 font-mono text-xs text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
                >
                  <option value="LOW">AML: LOW</option>
                  <option value="MEDIUM">AML: MEDIUM</option>
                  <option value="HIGH">AML: HIGH</option>
                </select>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded bg-[#2B6DF8] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#1E5AE0] disabled:opacity-50"
          >
            <FilePlus2 className="h-4 w-4" />
            Mã hóa IPFS &amp; Phát hành KYC lên Sổ cái
          </button>
        </form>
      </section>

      {/* Right: Real-Time Bad-Debt & AML Management */}
      <section className="rounded-lg border border-[#222A38] bg-[#12161F] p-5 lg:col-span-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#222A38] pb-3">
          <div>
            <h2 className="text-sm font-bold text-[#EAECEF]">
              Quản lý Hồ sơ &amp; Điều chỉnh Nợ xấu Thời gian thực
            </h2>
            <p className="text-xs text-[#848E9C]">
              Cập nhật nhóm nợ tức thì để kiểm chứng cảnh báo lan truyền sang Ngân hàng B (0 độ trễ CIC)
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRefresh()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#2A3346] bg-[#171C28] px-2.5 py-1.5 text-xs font-medium text-[#C9D1DC] hover:bg-[#1E2536]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Làm mới
          </button>
        </div>

        {records.length === 0 ? (
          <div className="rounded border border-dashed border-[#2A3346] bg-[#0B0E14]/60 p-8 text-center text-xs text-[#848E9C]">
            Chưa có hồ sơ nào trên sổ cái. Hãy bấm{' '}
            <strong className="text-[#F0B90B]">&ldquo;VST: Nạp 2 Case Chuẩn&rdquo;</strong> hoặc{' '}
            <strong className="text-[#6095FF]">&ldquo;Stress Test: 5 Nhóm Nợ&rdquo;</strong> trên thanh header.
          </div>
        ) : (
          <div className="space-y-3">
            {records.map((rec) => (
              <div
                key={rec.kycId}
                className={`rounded-lg border p-4 transition ${
                  rec.creditStatus.isBadDebt
                    ? 'border-[#F6465D]/40 bg-[#F6465D]/5'
                    : rec.creditStatus.debtGroup === 2
                    ? 'border-[#F0B90B]/40 bg-[#F0B90B]/5'
                    : 'border-[#222A38] bg-[#161B26]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#EAECEF]">
                        {rec.kycId}
                      </span>
                      {rec.offchainMeta && (
                        <span className="text-xs font-medium text-[#C9D1DC]">
                          — {rec.offchainMeta.maskedName} (CCCD ***{rec.offchainMeta.cccdLast4})
                        </span>
                      )}
                      {rec.creditEvaluation && (
                        <span className="rounded bg-[#0B0E14] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#848E9C]">
                          Score: {rec.creditEvaluation.creditScore} • PD: {rec.creditEvaluation.probabilityOfDefaultPct}%
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <DebtGroupBadge
                        debtGroup={rec.creditStatus.debtGroup}
                        isBadDebt={rec.creditStatus.isBadDebt}
                      />
                      <AmlBadge level={rec.amlRiskLevel} />
                      <span className="font-mono text-[11px] text-[#848E9C]">
                        Quá hạn: <strong className="text-[#EAECEF]">{rec.creditStatus.overdueDays}d</strong> • Dư nợ:{' '}
                        <strong className="text-[#EAECEF]">{formatVnd(rec.creditStatus.totalOverdueAmountVnd)}</strong>
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => inspectCiphertext(rec.ipfsCid)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-1 text-xs font-medium text-[#C9D1DC] hover:bg-[#1E2536]"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Ciphertext IPFS
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2 rounded border border-[#222A38] bg-[#0B0E14] p-2.5 font-mono text-[11px] text-[#848E9C] sm:grid-cols-3">
                  <div title={rec.customerHashId}>
                    <span className="text-[#5E6673]">HashID:</span> {formatShortHash(rec.customerHashId, 8)}
                  </div>
                  <div title={rec.ipfsCid}>
                    <span className="text-[#5E6673]">IPFS CID:</span> {formatShortHash(rec.ipfsCid, 8)}
                  </div>
                  <div title={rec.fileSha256}>
                    <span className="text-[#5E6673]">SHA-256:</span> {formatShortHash(rec.fileSha256, 8)}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      quickUpdateDebt(
                        rec.kycId,
                        3,
                        120,
                        42000000,
                        'Phát sinh quá hạn 120 ngày tại BANK_A (TT 31/2024/TT-NHNN)'
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#F6465D]/40 bg-[#F6465D]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FF6B7F] hover:bg-[#F6465D]/25 disabled:opacity-50"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Chuyển Nợ xấu Nhóm 3 (120d)
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      quickUpdateDebt(
                        rec.kycId,
                        4,
                        210,
                        85000000,
                        'Nợ nghi ngờ quá hạn 210 ngày tại BANK_A'
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded bg-[#F6465D] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#D9384D] disabled:opacity-50"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Chuyển Nhóm 4 (210d)
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      quickUpdateDebt(
                        rec.kycId,
                        1,
                        0,
                        0,
                        'SETTLED: Khách hàng đã tất toán toàn bộ dư nợ quá hạn'
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#0ECB81]/40 bg-[#0ECB81]/15 px-2.5 py-1 text-[11px] font-semibold text-[#0ECB81] hover:bg-[#0ECB81]/25 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Tất toán về Nhóm 1
                  </button>

                  {rec.amlRiskLevel !== 'HIGH' ? (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => quickFlagAml(rec.kycId, 'HIGH')}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-1 text-[11px] font-medium text-[#C9D1DC] hover:bg-[#1E2536] disabled:opacity-50"
                    >
                      <AlertOctagon className="h-3.5 w-3.5 text-[#F6465D]" />
                      Gắn AML HIGH
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => quickFlagAml(rec.kycId, 'LOW')}
                      className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#2A3346] bg-[#0B0E14] px-2.5 py-1 text-[11px] font-medium text-[#C9D1DC] hover:bg-[#1E2536] disabled:opacity-50"
                    >
                      Gỡ AML HIGH
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modal viewing raw AES-256-GCM ciphertext stored off-chain on IPFS */}
      {rawEnvelopeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-lg border border-[#2A3346] bg-[#12161F] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222A38] px-4 py-3">
              <div>
                <h3 className="text-sm font-bold text-[#EAECEF]">
                  Dữ liệu mã hóa off-chain trên Private IPFS
                </h3>
                <p className="font-mono text-xs text-[#848E9C]">CID: {rawEnvelopeModal.cid}</p>
              </div>
              <button
                type="button"
                onClick={() => setRawEnvelopeModal(null)}
                className="cursor-pointer rounded border border-[#2A3346] bg-[#171C28] px-2.5 py-1 text-xs font-medium text-[#EAECEF] hover:bg-[#1E2536]"
              >
                Đóng
              </button>
            </div>
            <div className="max-h-[65vh] overflow-auto bg-[#0B0E14] p-4 font-mono text-xs text-[#0ECB81]">
              <pre>{JSON.stringify(rawEnvelopeModal.envelope, null, 2)}</pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
