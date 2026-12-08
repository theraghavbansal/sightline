import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Crosshair,
  Eye,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Play,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import type { RunSummaryRecord } from '../../types/api';
import { sightlineApi } from '../../api/client';
import { ProviderVaultModal } from './ProviderVaultModal';
import { StatusBadge } from '../ui/Primitives';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/configure', label: 'Configure', icon: Settings2 },
  { to: '/scenes', label: 'Scene Explorer', icon: Eye },
  { to: '/lab', label: 'Evaluation Lab', icon: FlaskConical },
  { to: '/results', label: 'Results', icon: BarChart3 },
  { to: '/inspector', label: 'Failure Inspector', icon: Crosshair },
];

export function LabShell({
  runs,
  activeRunId,
  onSelectRun,
  onRunCreated,
  authRequired = false,
  publicReadOnly = false,
  authenticated = true,
  onOpenUnlock,
  onLogout,
  children,
}: {
  runs: RunSummaryRecord[];
  activeRunId: string;
  onSelectRun: (runId: string) => void;
  onRunCreated: (runId: string) => Promise<void> | void;
  authRequired?: boolean;
  publicReadOnly?: boolean;
  authenticated?: boolean;
  onOpenUnlock?: () => void;
  onLogout?: () => Promise<void> | void;
  children: ReactNode;
}) {
  const [vaultOpen, setVaultOpen] = useState(false);
  const [launchingDemo, setLaunchingDemo] = useState(false);
  const navigate = useNavigate();

  const activeRun = runs.find((r) => r.runId === activeRunId) ?? runs[0];
  const isReadOnlyGuest = publicReadOnly && !authenticated;

  async function handleQuickJudgeDemo() {
    if (isReadOnlyGuest && onOpenUnlock) {
      onOpenUnlock();
      return;
    }
    setLaunchingDemo(true);
    try {
      const res = await sightlineApi.launchJudgeDemo();
      await onRunCreated(res.runId);
      navigate('/inspector');
    } finally {
      setLaunchingDemo(false);
    }
  }

  function handleOpenVault() {
    if (isReadOnlyGuest && onOpenUnlock) {
      onOpenUnlock();
      return;
    }
    setVaultOpen(true);
  }

  return (
    <div className="flex min-h-screen bg-[#090D16] text-slate-100">
      {/* Left Precision Navigation Rail */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-800/90 bg-[#0B111E] lg:flex">
        <div className="border-b border-slate-800/90 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 border border-cyan-400/40 text-cyan-300">
              <Crosshair className="h-4 w-4" />
            </div>
            <div>
              <div className="font-display text-sm font-bold tracking-wider text-slate-100">
                SIGHTLINE
              </div>
              <div className="font-mono text-[10px] uppercase tracking-widest text-cyan-400">
                Crash-Test Lab
              </div>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-medium transition ${
                    isActive
                      ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/35 shadow-sm'
                      : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-100 border border-transparent'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-slate-800/80 p-3 space-y-2">
          <button
            type="button"
            onClick={handleOpenVault}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-[#11192B] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200 transition"
          >
            <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
            <span>API Key Vault</span>
          </button>

          <button
            type="button"
            onClick={handleQuickJudgeDemo}
            disabled={launchingDemo}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{launchingDemo ? 'Running Live Demo...' : '1-Click Live Demo Run'}</span>
          </button>

          {isReadOnlyGuest && onOpenUnlock && (
            <button
              type="button"
              onClick={onOpenUnlock}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20 transition"
            >
              <Lock className="h-3 w-3" />
              <span>Read-Only · Unlock Admin</span>
            </button>
          )}

          {authRequired && authenticated && onLogout && (
            <button
              type="button"
              onClick={() => void onLogout()}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-800 bg-[#090D16] px-3 py-1.5 text-[11px] font-medium text-slate-400 hover:border-slate-700 hover:text-slate-200 transition"
            >
              <LogOut className="h-3 w-3" />
              <span>Lock Session</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Mission Control Bar */}
        <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0B111E]/95 backdrop-blur-md px-4 py-3 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Mobile quick nav */}
            <div className="flex items-center gap-2 lg:hidden">
              <Crosshair className="h-5 w-5 text-cyan-400" />
              <span className="font-display text-sm font-bold tracking-wider">SIGHTLINE</span>
            </div>

            {/* Active Run Selector */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-cyan-400" />
                <span className="text-xs font-medium text-slate-400">Active Run:</span>
                <select
                  value={activeRun?.runId ?? ''}
                  onChange={(e) => onSelectRun(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                >
                  {runs.map((r) => (
                    <option key={r.runId} value={r.runId}>
                      {r.name} (seed {r.seed}) — {r.validTaskCount} tasks
                    </option>
                  ))}
                </select>
              </div>

              {activeRun && (
                <div className="hidden items-center gap-2 sm:flex">
                  <StatusBadge status={activeRun.status} size="xs" />
                  <span className="rounded border border-slate-800 bg-[#090D16] px-2 py-0.5 font-mono text-[11px] text-slate-400">
                    gen:{activeRun.generatorVersion} • slv:{activeRun.manifest.versions?.solver ?? '1.2.0'}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleOpenVault}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#11192B] px-2.5 py-1.5 text-xs text-slate-200 hover:border-cyan-500/40 lg:hidden"
              >
                <KeyRound className="h-3.5 w-3.5 text-cyan-400" /> Keys
              </button>
              {isReadOnlyGuest && onOpenUnlock && (
                <button
                  type="button"
                  onClick={onOpenUnlock}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                >
                  <Lock className="h-3 w-3" /> Read-Only Demo
                </button>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" /> Deterministic Ground Truth
              </span>
            </div>
          </div>

          {/* Mobile Tabs */}
          <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                    isActive ? 'bg-cyan-500/20 text-cyan-200' : 'bg-slate-800/50 text-slate-400'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </div>
        </header>

        {/* Page Body */}
        <main className="lab-grid-bg flex-1 p-4 lg:p-6">{children}</main>

        {/* Responsible Synthetic Claims Footer */}
        <footer className="border-t border-slate-800/80 bg-[#0B111E] px-6 py-3 text-[11px] text-slate-500">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              SIGHTLINE Synthetic Benchmark • Ground truth computed independently by deterministic solvers (never LLM-judged).
            </span>
            <span>
              Notice: Synthetic 2D CAD performance does not certify real-world industrial safety or predict field deployment.
            </span>
          </div>
        </footer>
      </div>

      <ProviderVaultModal open={vaultOpen} onClose={() => setVaultOpen(false)} />
    </div>
  );
}
