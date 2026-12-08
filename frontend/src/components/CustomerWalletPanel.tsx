import React, { useState } from 'react';
import {
  UserCheck,
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Ban,
  Clock,
  History,
  Trash2,
  Cpu,
} from 'lucide-react';
import { api, formatVnd } from '../api';
import { customerWallet } from '../services/customerWalletCrypto';
import { KycRecord } from '../types';
import { AmlBadge, ConsentBadge, DebtGroupBadge } from './StatusBadges';

interface Props {
  records: KycRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function CustomerWalletPanel({ records, onRefresh, onNotify }: Props) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const activeRecord =
    records.find((r) => r.kycId === selectedId) || records[0] || null;

  async function handleGrant(kycId: string) {
    setBusy(true);
    try {
      await api.grantConsent(kycId, 'BANK_B');
      onNotify(
        'success',
        `Ví WebCrypto đã ký ECDSA P-256 & bọc lại khóa AES bằng RSA Public Key cho BANK_B (PDC + Luật 91/2025/QH15).`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(kycId: string) {
    setBusy(true);
    try {
      await api.revokeConsent(kycId, 'BANK_B');
      onNotify(
        'info',
        `Đã ký ECDSA thu hồi quyền truy cập của BANK_B và xóa khóa giải mã khỏi PDC.`
      );
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleErase(kycId: string) {
    setBusy(true);
    try {
      const res = await api.eraseKyc(kycId);
      onNotify('info', res.message);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!activeRecord) {
    return (
      <div className="rounded-lg border border-dashed border-[#2A3346] bg-[#12161F] p-10 text-center text-xs text-[#848E9C]">
        Chưa có ví khách hàng nào. Hãy bấm &ldquo;VST: Nạp 2 Case Chuẩn&rdquo; ở thanh trên cùng.
      </div>
    );
  }

  const bankBConsent = activeRecord.consents?.BANK_B;
  const hasLocalKey = customerWallet.hasWrappedAesKey(activeRecord.kycId);
  const isErased = activeRecord.status === 'ERASED';

  return (
    <div className="space-y-4">
      {/* Selector bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#222A38] bg-[#12161F] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="rounded bg-[#2B6DF8]/15 p-2 text-[#6095FF]">
            <UserCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-[#EAECEF]">
                Ví Định danh Khách hàng &amp; Quyền riêng tư (Luật BVDLCN 91/2025/QH15)
              </h2>
              <span className="inline-flex items-center gap-1 rounded border border-[#0ECB81]/40 bg-[#0ECB81]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0ECB81]">
                <Cpu className="h-3 w-3" />
                WebCrypto Browser Keys (Zero Server Custody)
              </span>
            </div>
            <p className="text-xs text-[#848E9C]">
              Khóa ECDSA P-256 &amp; RSA-OAEP không rời khỏi trình duyệt; mọi lệnh đồng ý/thu hồi/xóa đều phải có chữ ký số
            </p>
          </div>
        </div>

        <select
          aria-label="Chọn hồ sơ khách hàng"
          value={activeRecord.kycId}
          onChange={(e) => setSelectedId(e.target.value)}
          className="rounded border border-[#2A3346] bg-[#0B0E14] px-3 py-1.5 font-mono text-xs font-medium text-[#EAECEF] focus:border-[#2B6DF8] focus:outline-none"
        >
          {records.map((r) => (
            <option key={r.kycId} value={r.kycId}>
              {r.kycId} — {r.offchainMeta?.maskedName || 'Khách hàng'} (Nhóm {r.creditStatus.debtGroup}
              {r.status === 'ERASED' ? ' • ERASED' : ''})
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Personal Credit Health Card */}
        <section
          className={`rounded-lg border p-5 lg:col-span-5 ${
            activeRecord.creditStatus.isBadDebt || isErased
              ? 'border-[#F6465D]/50 bg-[#F6465D]/10'
              : activeRecord.creditStatus.debtGroup === 2
              ? 'border-[#F0B90B]/50 bg-[#F0B90B]/10'
              : 'border-[#0ECB81]/50 bg-[#0ECB81]/10'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="font-mono text-[10px] font-bold tracking-wider text-[#848E9C] uppercase">
                Thẻ Sức khỏe Tín dụng (TT 31/2024/TT-NHNN)
              </span>
              <h3 className="mt-1 text-base font-bold text-[#EAECEF]">
                {isErased ? 'HỒ SƠ ĐÃ XÓA (CRYPTO-SHREDDED)' : activeRecord.creditStatus.debtGroupLabel}
              </h3>
            </div>
            {activeRecord.creditStatus.isBadDebt || isErased ? (
              <ShieldAlert className="h-7 w-7 text-[#F6465D]" />
            ) : (
              <ShieldCheck className="h-7 w-7 text-[#0ECB81]" />
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 rounded border border-[#222A38] bg-[#0B0E14] p-3 text-xs">
            <div>
              <div className="text-[#848E9C]">Số ngày quá hạn (Max)</div>
              <div className="mt-0.5 font-mono font-bold text-[#EAECEF]">
                {activeRecord.creditStatus.overdueDays} ngày
              </div>
            </div>
            <div>
              <div className="text-[#848E9C]">Tổng dư nợ quá hạn</div>
              <div className="mt-0.5 font-mono font-bold text-[#EAECEF]">
                {formatVnd(activeRecord.creditStatus.totalOverdueAmountVnd)}
              </div>
            </div>
            <div>
              <div className="text-[#848E9C]">Tổ chức báo cáo cao nhất</div>
              <div className="mt-0.5 font-mono font-bold text-[#EAECEF]">
                {activeRecord.creditStatus.reportingBank}
              </div>
            </div>
            <div>
              <div className="text-[#848E9C]">Cảnh báo AML</div>
              <div className="mt-1">
                <AmlBadge level={activeRecord.amlRiskLevel} />
              </div>
            </div>
          </div>

          {activeRecord.creditByBank && (
            <div className="mt-3 rounded border border-[#222A38] bg-[#12161F] p-2.5 text-[11px]">
              <div className="mb-1.5 font-mono font-semibold text-[#848E9C] uppercase">
                Chi tiết theo từng Ngân hàng (Điều 9)
              </div>
              {Object.values(activeRecord.creditByBank).map((b) => (
                <div key={b.reportingBank} className="flex justify-between font-mono text-[#C9D1DC]">
                  <span>{b.reportingBank}</span>
                  <span>
                    Nhóm {b.debtGroup} ({b.overdueDays}d • {formatVnd(b.overdueAmountVnd)})
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="mt-4">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#C9D1DC]">
              <History className="h-3.5 w-3.5" />
              Lịch sử chuyển nhóm nợ trên Sổ cái
            </div>
            <div className="max-h-44 space-y-2 overflow-auto pr-1">
              {[...activeRecord.creditStatus.debtHistory].reverse().map((h, i) => (
                <div
                  key={`${h.timestamp}-${i}`}
                  className="rounded border border-[#222A38] bg-[#12161F] p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between font-semibold text-[#EAECEF]">
                    <span className="font-mono">
                      Nhóm {h.debtGroup} ({h.overdueDays}d)
                    </span>
                    <span className="font-mono text-[11px] text-[#848E9C]">{h.updatedBy}</span>
                  </div>
                  <p className="mt-1 text-[#C9D1DC]">{h.reason}</p>
                  <p className="mt-1 font-mono text-[10px] text-[#5E6673]">
                    {new Date(h.timestamp).toLocaleString('vi-VN')}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Consent Requests + Crypto-Shredding + Audit Logs */}
        <section className="space-y-4 lg:col-span-7">
          <div className="rounded-lg border border-[#222A38] bg-[#12161F] p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[#222A38] pb-2.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#6095FF]" />
                <h3 className="text-sm font-bold text-[#EAECEF]">
                  Quản lý Consent &amp; Quyền Xóa (Crypto-Shredding)
                </h3>
              </div>
              <DebtGroupBadge
                debtGroup={activeRecord.creditStatus.debtGroup}
                isBadDebt={activeRecord.creditStatus.isBadDebt}
              />
            </div>

            {!bankBConsent ? (
              <div className="rounded border border-[#222A38] bg-[#0B0E14] p-4 text-xs text-[#848E9C]">
                Hiện chưa có ngân hàng đối tác nào gửi yêu cầu xem chi tiết hồ sơ IPFS cho{' '}
                <span className="font-mono font-semibold text-[#EAECEF]">{activeRecord.kycId}</span>.
              </div>
            ) : (
              <div className="rounded border border-[#222A38] bg-[#161B26] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#EAECEF]">BANK_B</span>
                      <ConsentBadge status={bankBConsent.status} />
                    </div>
                    <p className="mt-1 text-xs text-[#C9D1DC]">
                      Mục đích: <strong>{bankBConsent.purpose}</strong>
                    </p>
                    {bankBConsent.expiresAt && (
                      <p className="mt-0.5 font-mono text-[11px] text-[#848E9C]">
                        Hiệu lực đến: {new Date(bankBConsent.expiresAt).toLocaleString('vi-VN')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy || isErased || activeRecord.amlRiskLevel === 'HIGH' || !hasLocalKey}
                      onClick={() => handleGrant(activeRecord.kycId)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded bg-[#0ECB81] px-3 py-1.5 text-xs font-bold text-[#0B0E14] hover:bg-[#0BB574] disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Ký ECDSA &amp; Đồng ý chia sẻ
                    </button>

                    <button
                      type="button"
                      disabled={busy || isErased}
                      onClick={() => handleRevoke(activeRecord.kycId)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#F6465D]/40 bg-[#F6465D]/15 px-3 py-1.5 text-xs font-bold text-[#FF6B7F] hover:bg-[#F6465D]/25 disabled:opacity-50"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Thu hồi quyền
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-[#222A38] bg-[#0B0E14] px-3.5 py-2.5 text-xs">
              <div className="text-[#848E9C]">
                Quyền xóa dữ liệu cá nhân (Luật 91/2025 Điều 4): hủy khóa + unpin IPFS
              </div>
              <button
                type="button"
                disabled={busy || isErased}
                onClick={() => handleErase(activeRecord.kycId)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#F6465D]/40 bg-[#F6465D]/10 px-2.5 py-1 text-[11px] font-bold text-[#FF6B7F] hover:bg-[#F6465D]/20 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isErased ? 'Đã xóa (Crypto-Shredded)' : 'Xóa hồ sơ (Crypto-Shredding)'}
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-[#222A38] bg-[#12161F] p-5">
            <div className="mb-3 flex items-center gap-2 border-b border-[#222A38] pb-2.5">
              <Clock className="h-4 w-4 text-[#848E9C]" />
              <h3 className="text-sm font-bold text-[#EAECEF]">
                Nhật ký Kiểm toán Composite Key (Audit Trail)
              </h3>
            </div>
            <div className="max-h-60 space-y-2 overflow-auto">
              {[...(activeRecord.auditLogs || [])].reverse().map((log, idx) => (
                <div
                  key={`${log.timestamp}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#222A38] bg-[#0B0E14] px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-mono font-bold text-[#6095FF]">{log.action}</span>{' '}
                    <span className="text-[#5E6673]">bởi</span>{' '}
                    <span className="font-mono font-semibold text-[#EAECEF]">{log.actor}</span>
                    <div className="mt-0.5 text-[#848E9C]">{log.result}</div>
                  </div>
                  <div className="text-right font-mono">
                    <span
                      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        log.integrityMatched
                          ? 'bg-[#0ECB81]/15 text-[#0ECB81]'
                          : 'bg-[#F6465D]/15 text-[#FF6B7F]'
                      }`}
                    >
                      {log.integrityMatched ? 'Hash OK' : 'TAMPER!'}
                    </span>
                    <div className="mt-0.5 text-[10px] text-[#5E6673]">
                      {new Date(log.timestamp).toLocaleTimeString('vi-VN')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
