import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { WilsonInterval } from '../../types/api';

export function StatusBadge({
  status,
  size = 'sm',
}: {
  status: string;
  size?: 'xs' | 'sm';
}) {
  const normalized = status.toLowerCase();
  const styles: Record<string, string> = {
    correct: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    passed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    live: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
    incorrect: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    failed: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    error: 'bg-red-500/20 text-red-300 border-red-500/40',
    abstained: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
    invalid: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    warning: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    not_tested: 'bg-slate-700/60 text-amber-200 border-amber-500/30',
    running: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35 animate-pulse',
    synthetic: 'bg-slate-700/60 text-slate-300 border-slate-600/80',
    change: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    invariant: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
    base: 'bg-slate-700/50 text-slate-300 border-slate-600/70',
  };

  const cls =
    styles[normalized] ?? 'bg-slate-800 text-slate-300 border-slate-700';
  const pad = size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs';

  return (
    <span
      className={`inline-flex items-center rounded border font-mono font-medium uppercase tracking-wider ${pad} ${cls}`}
    >
      {status}
    </span>
  );
}

export function MetricCard({
  label,
  value,
  subtext,
  interval,
  accent = 'cyan',
  lowSampleWarning = false,
  icon,
}: {
  label: string;
  value: string;
  subtext?: string;
  interval?: WilsonInterval;
  accent?: 'cyan' | 'emerald' | 'amber' | 'rose' | 'violet';
  lowSampleWarning?: boolean;
  icon?: ReactNode;
}) {
  const accentMap = {
    cyan: 'border-t-cyan-400/70',
    emerald: 'border-t-emerald-400/70',
    amber: 'border-t-amber-400/70',
    rose: 'border-t-rose-400/70',
    violet: 'border-t-violet-400/70',
  };

  return (
    <div
      className={`rounded-xl border border-slate-800/90 border-t-2 ${accentMap[accent]} bg-[#0F1624] p-4 shadow-sm`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
          {label}
        </span>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="font-display text-2xl font-bold tracking-tight text-slate-100 tabular-nums">
          {value}
        </span>
        {interval && (
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            ({interval.count}/{interval.total})
          </span>
        )}
      </div>
      {interval && interval.total > 0 && (
        <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
          95% Wilson CI: [{(interval.lower95 * 100).toFixed(1)}%, {(interval.upper95 * 100).toFixed(1)}%]
        </div>
      )}
      {subtext && <div className="mt-1 text-xs text-slate-400">{subtext}</div>}
      {lowSampleWarning && (
        <div className="mt-2 inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
          <AlertTriangle className="h-3 w-3" /> Low sample warning (n &lt; 20)
        </div>
      )}
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-slate-800/90 bg-[#0F1624] shadow-sm ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-3.5">
        <div>
          <h2 className="font-display text-sm font-semibold tracking-wide text-slate-100">
            {title}
          </h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function formatPct(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) return 'N/A';
  return `${(val * 100).toFixed(digits)}%`;
}
