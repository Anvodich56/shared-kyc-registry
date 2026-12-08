import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  UserCheck,
  Landmark,
  Blocks,
  DatabaseZap,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Info,
  Layers,
} from 'lucide-react';
import { api, formatVnd } from './api';
import { ExplorerResponse, HealthResponse, KycRecord } from './types';
import { BankAPanel } from './components/BankAPanel';
import { CustomerWalletPanel } from './components/CustomerWalletPanel';
import { BankBPanel } from './components/BankBPanel';
import { ExplorerPanel } from './components/ExplorerPanel';

type TabKey = 'bankB' | 'bankA' | 'customer' | 'explorer';

export function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('bankB');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [records, setRecords] = useState<KycRecord[]>([]);
  const [explorer, setExplorer] = useState<ExplorerResponse | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<{
    type: 'success' | 'error' | 'info';
    msg: string;
  } | null>(null);

  const notify = useCallback((type: 'success' | 'error' | 'info', msg: string) => {
    setToast({ type, msg });
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [h, kycRes, expRes] = await Promise.all([
        api.getHealth(),
        api.listKycs(),
        api.getExplorer(),
      ]);
      setHealth(h);
      setRecords(kycRes.records);
      setExplorer(expRes);
    } catch (err) {
      notify('error', `Không kết nối được Backend API: ${(err as Error).message}`);
    }
  }, [notify]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  async function handleSeedDemo() {
    setSeeding(true);
    try {
      const res = await api.seedDemo();
      notify('success', res.message);
      await refreshAll();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSeeding(false);
    }
  }

  async function handleSeedPortfolio() {
    setSeeding(true);
    try {
      const res = await api.seedPortfolio();
      notify('success', res.message);
      await refreshAll();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSeeding(false);
    }
  }

  const tabs: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    {
      key: 'bankB',
      label: 'Ngân hàng B • Terminal Nợ xấu',
      icon: <Landmark className="h-3.5 w-3.5" />,
    },
    {
      key: 'bankA',
      label: 'Ngân hàng A • Phát hành KYC',
      icon: <Building2 className="h-3.5 w-3.5" />,
    },
    {
      key: 'customer',
      label: 'Khách hàng • Ví & Consent',
      icon: <UserCheck className="h-3.5 w-3.5" />,
    },
    {
      key: 'explorer',
      label: 'Consortium • Sổ cái & Radar',
      icon: <Blocks className="h-3.5 w-3.5" />,
    },
  ];

  const kpis = explorer?.kpis;

  return (
    <div className="min-h-screen bg-[#0B0E14] text-[#EAECEF]">
      {/* Top Global BingX-style Pro Exchange Header */}
      <header className="border-b border-[#222A38] bg-[#12161F]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          {/* Brand + Nav */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#2B6DF8] text-white">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold tracking-tight text-[#EAECEF]">
                    SHARED KYC &amp; BAD-DEBT
                  </span>
                  <span className="rounded bg-[#F0B90B]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#F0B90B]">
                    VST DEMO • {health?.blockchainMode || 'sim'}
                  </span>
                </div>
                <div className="font-mono text-[10px] text-[#848E9C]">
                  Hyperledger Fabric + Private IPFS ({health?.ipfs.mode || 'local-sim'})
                </div>
              </div>
            </div>

            <nav aria-label="Chuyển đổi màn hình vai trò" className="flex flex-wrap items-center gap-1">
              {tabs.map((t) => {
                const isActive = activeTab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setActiveTab(t.key)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold transition ${
                      isActive
                        ? 'bg-[#2B6DF8] text-white'
                        : 'text-[#848E9C] hover:bg-[#171C28] hover:text-[#EAECEF]'
                    }`}
                  >
                    {t.icon}
                    {t.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right Demo Actions (BingX VST Controls) */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedDemo}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded bg-[#F0B90B] px-3 py-1.5 text-xs font-bold text-[#0B0E14] transition hover:bg-[#D9A709] disabled:opacity-50"
            >
              <DatabaseZap className="h-3.5 w-3.5" />
              VST: Nạp 2 Case Chuẩn
            </button>

            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedPortfolio}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#2B6DF8]/50 bg-[#2B6DF8]/15 px-3 py-1.5 text-xs font-semibold text-[#6095FF] transition hover:bg-[#2B6DF8]/25 disabled:opacity-50"
            >
              <Layers className="h-3.5 w-3.5" />
              Stress Test: 5 Nhóm Nợ
            </button>
          </div>
        </div>

        {/* Live Telemetry Market Ticker Bar */}
        <div className="border-t border-[#1A202C] bg-[#0D1119] px-4 py-1.5">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-1 font-mono text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="text-[#5E6673]">CHANNEL:</span>
              <span className="font-bold text-[#EAECEF]">kyc-channel</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[#5E6673]">NỢ XẤU ĐÃ CHẶN:</span>
              <span className="font-bold text-[#F6465D] tabular-nums">
                {kpis?.preventedLoanStackingCount ?? 0} lượt
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[#5E6673]">RỦI RO TRÁNH ĐƯỢC:</span>
              <span className="font-bold text-[#0ECB81] tabular-nums">
                {formatVnd(kpis?.preventedRiskAmountVnd ?? 0)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[#5E6673]">ĐỘ TRỄ ĐO:</span>
              <span className="font-bold text-[#0ECB81] tabular-nums">
                {kpis?.avgMeasuredLatencyMs !== null && kpis?.avgMeasuredLatencyMs !== undefined
                  ? `${kpis.avgMeasuredLatencyMs} ms`
                  : '—'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[#5E6673]">BLOCK HEIGHT:</span>
              <span className="font-bold text-[#6095FF] tabular-nums">
                #{Math.max(0, (explorer?.blocks.length ?? 1) - 1)}
              </span>
            </div>
            <div className="ml-auto hidden text-[#5E6673] lg:block">
              TT 31/2024/TT-NHNN • QĐ 2345/QĐ-NHNN • Luật 91/2025/QH15
            </div>
          </div>
        </div>
      </header>

      {/* Main Terminal Canvas */}
      <main className="mx-auto max-w-[1440px] px-4 py-4">
        {toast && (
          <div
            role="status"
            className={`mb-3 flex items-center justify-between gap-3 rounded border px-3.5 py-2.5 text-xs font-medium ${
              toast.type === 'error'
                ? 'border-[#F6465D]/50 bg-[#F6465D]/15 text-[#FF7A8B]'
                : toast.type === 'info'
                ? 'border-[#F0B90B]/50 bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'border-[#0ECB81]/50 bg-[#0ECB81]/15 text-[#0ECB81]'
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0" />
              ) : toast.type === 'info' ? (
                <Info className="h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              )}
              <span>{toast.msg}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="cursor-pointer underline opacity-80 hover:opacity-100"
            >
              Ẩn
            </button>
          </div>
        )}

        {activeTab === 'bankB' && (
          <BankBPanel
            records={records}
            blocks={explorer?.blocks || []}
            onRefresh={refreshAll}
            onNotify={notify}
            onGoCustomer={() => setActiveTab('customer')}
          />
        )}
        {activeTab === 'bankA' && (
          <BankAPanel records={records} onRefresh={refreshAll} onNotify={notify} />
        )}
        {activeTab === 'customer' && (
          <CustomerWalletPanel records={records} onRefresh={refreshAll} onNotify={notify} />
        )}
        {activeTab === 'explorer' && (
          <ExplorerPanel explorer={explorer} onRefresh={refreshAll} />
        )}
      </main>
    </div>
  );
}

export default App;
