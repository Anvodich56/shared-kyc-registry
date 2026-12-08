import React from 'react';
import { ShieldAlert, ShieldCheck, AlertTriangle, Lock, Unlock, Ban } from 'lucide-react';

export function DebtGroupBadge({
  debtGroup,
  isBadDebt,
}: {
  debtGroup: number;
  isBadDebt: boolean;
}) {
  if (isBadDebt || debtGroup >= 3) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#F6465D]/40 bg-[#F6465D]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#FF6B7F]">
        <ShieldAlert className="h-3 w-3 shrink-0" />
        NHÓM {debtGroup} • NỢ XẤU
      </span>
    );
  }
  if (debtGroup === 2) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#F0B90B]/40 bg-[#F0B90B]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F0B90B]">
        <AlertTriangle className="h-3 w-3 shrink-0" />
        NHÓM 2 • CẦN CHÚ Ý
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-[#0ECB81]/40 bg-[#0ECB81]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0ECB81]">
      <ShieldCheck className="h-3 w-3 shrink-0" />
      NHÓM 1 • ĐỦ TIÊU CHUẨN
    </span>
  );
}

export function AmlBadge({ level }: { level: 'LOW' | 'MEDIUM' | 'HIGH' | string }) {
  if (level === 'HIGH') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#F6465D] bg-[#F6465D] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
        <Ban className="h-3 w-3" />
        AML: HIGH
      </span>
    );
  }
  if (level === 'MEDIUM') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#F0B90B]/50 bg-[#F0B90B]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F0B90B]">
        <AlertTriangle className="h-3 w-3" />
        AML: MED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-[#2B3548] bg-[#181E2A] px-2 py-0.5 font-mono text-[11px] font-medium text-[#848E9C]">
      AML: LOW
    </span>
  );
}

export function ConsentBadge({ status }: { status?: string }) {
  if (status === 'GRANTED') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#0ECB81]/40 bg-[#0ECB81]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0ECB81]">
        <Unlock className="h-3 w-3" />
        ĐÃ CẤP QUYỀN
      </span>
    );
  }
  if (status === 'PENDING') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#2B6DF8]/40 bg-[#2B6DF8]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#6095FF]">
        <Lock className="h-3 w-3" />
        CHỜ KHÁCH DUYỆT
      </span>
    );
  }
  if (status === 'REVOKED' || status === 'BLOCKED_AML') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#F6465D]/40 bg-[#F6465D]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#FF6B7F]">
        <Ban className="h-3 w-3" />
        {status === 'BLOCKED_AML' ? 'CHẶN DO AML' : 'ĐÃ THU HỒI'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-[#2B3548] bg-[#181E2A] px-2 py-0.5 font-mono text-[11px] font-medium text-[#848E9C]">
      <Lock className="h-3 w-3" />
      CHƯA YÊU CẦU
    </span>
  );
}
