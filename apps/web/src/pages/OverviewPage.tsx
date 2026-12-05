import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Crosshair,
  Eye,
  GitCompareArrows,
  Layers,
  Play,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { sightlineApi } from '../api/client';
import { WilsonForestChart } from '../components/charts/PrecisionCharts';
import { MetricCard, Panel, StatusBadge, formatPct } from '../components/ui/Primitives';
import type { EnrichedTask, RunAnalyticsResult, RunSummaryRecord } from '../types/api';

export function OverviewPage({
  activeRunId,
  runs,
  onSelectRun,
  onRunCreated,
}: {
  activeRunId: string;
  runs: RunSummaryRecord[];
  onSelectRun: (runId: string) => void;
  onRunCreated: (runId: string) => Promise<void> | void;
}) {
  const [analytics, setAnalytics] = useState<RunAnalyticsResult | null>(null);
  const [failedTasks, setFailedTasks] = useState<EnrichedTask[]>([]);
  const [cfPairTask, setCfPairTask] = useState<EnrichedTask | null>(null);
  const [loading, setLoading] = useState(true);
  const [demoLoading, setDemoLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!activeRunId) return;
    let alive = true;
    setLoading(true);
    Promise.all([
      sightlineApi.getResults(activeRunId),
      sightlineApi.getTasks(activeRunId, { failedOnly: true }),
      sightlineApi.getTasks(activeRunId, { pairedOnly: true }),
    ])
      .then(([res, fails, paired]) => {
        if (!alive) return;
        setAnalytics(res.analytics);
        setFailedTasks(fails.tasks.slice(0, 6));
        const changeTask = paired.tasks.find(
          (t) =>
            t.pairRole === 'base' &&
            t.sceneDiff?.pairType === 'change' &&
            t.responses?.some((r) => !r.isCorrect),
        ) ?? paired.tasks[0] ?? null;
        setCfPairTask(changeTask);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeRunId]);

  const visualModels = (analytics?.models ?? []).filter(
    (m) => m.model.modelId !== 'sim:text-only-control',
  );
  const bestModel = [...visualModels].sort(
    (a, b) => b.accuracy.proportion - a.accuracy.proportion,
  )[0];

  async function handleRunDemo() {
    setDemoLoading(true);
    try {
      const res = await sightlineApi.launchJudgeDemo();
      await onRunCreated(res.runId);
      navigate('/inspector');
    } finally {
      setDemoLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-[#0F172A] via-[#0F1624] to-[#111D33] p-6">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="max-w-2xl space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-mono uppercase tracking-wider text-cyan-300">
              <Sparkles className="h-3.5 w-3.5" /> Visual Intelligence Crash-Test Lab
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
              How do we know a vision model actually noticed what changed?
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              SIGHTLINE programmatically generates warehouse CAD scenes, computes deterministic ground truth from scene graphs and un-antialiased visibility masks, tests visual dependence via counterfactual pairs and image swaps, and exposes exact failure evidence.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleRunDemo}
              disabled={demoLoading}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition shadow-lg shadow-cyan-500/10"
            >
              <Play className="h-4 w-4" />
              {demoLoading ? 'Generating Live Run...' : 'Run Live Judge Demo'}
            </button>
            <Link
              to={cfPairTask ? `/inspector?taskId=${cfPairTask.taskId}` : '/inspector'}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-[#0B111E] px-4 py-2.5 text-xs font-semibold text-slate-100 hover:border-cyan-500/50 transition"
            >
              <Crosshair className="h-4 w-4 text-amber-400" />
              Inspect Counterfactual Failure
            </Link>
          </div>
        </div>
      </div>

      {/* KPI Metrics Strip */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Validated Benchmark Tasks"
          value={loading ? '—' : String(analytics?.validTasks ?? 0)}
          subtext={
            analytics
              ? `${analytics.rejectedTasks} rejected, ${analytics.warningTasks} warnings excluded/flagged`
              : undefined
          }
          accent="cyan"
          icon={<Layers className="h-4 w-4 text-cyan-400" />}
        />
        <MetricCard
          label="Counterfactual Pairs"
          value={
            loading
              ? '—'
              : String((analytics?.pairedChangeCount ?? 0) + (analytics?.pairedInvariantCount ?? 0))
          }
          subtext={
            analytics
              ? `${analytics.pairedChangeCount} answer-changing • ${analytics.pairedInvariantCount} invariant`
              : undefined
          }
          accent="violet"
          icon={<GitCompareArrows className="h-4 w-4 text-violet-400" />}
        />
        <MetricCard
          label="Top Visual Model Accuracy"
          value={bestModel ? formatPct(bestModel.accuracy.proportion) : '—'}
          interval={bestModel?.accuracy}
          subtext={bestModel ? bestModel.model.displayName : 'No visual models scored'}
          accent="emerald"
          lowSampleWarning={bestModel?.lowSampleWarning}
          icon={<CheckCircle2 className="h-4 w-4 text-emerald-400" />}
        />
        <MetricCard
          label="Text-Only Control Baseline"
          value={
            analytics?.textOnlyControlBaseline !== null && analytics?.textOnlyControlBaseline !== undefined
              ? formatPct(analytics.textOnlyControlBaseline)
              : 'N/A'
          }
          subtext="Blind zero-image baseline proving visual dependence"
          accent="amber"
          icon={<ShieldAlert className="h-4 w-4 text-amber-400" />}
        />
      </div>

      {/* Main Split: Forest Plot + Judge Demo Flow */}
      <div className="grid gap-6 xl:grid-cols-12">
        <Panel
          title="Model Accuracy Overview (with 95% Wilson Confidence Intervals)"
          subtitle="API failures excluded from denominator and tracked separately; synthetic vs live API clearly tagged"
          className="xl:col-span-7"
          actions={
            <Link
              to="/results"
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              Full Statistical Report <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {analytics && analytics.models.length > 0 ? (
            <WilsonForestChart models={analytics.models} />
          ) : (
            <div className="py-12 text-center text-xs text-slate-400">
              No evaluation results yet for this run.
            </div>
          )}
        </Panel>

        <Panel
          title="End-to-End Proof Narrative (Live Run Walkthrough)"
          subtitle="Follow the controlled counterfactual demonstration step by step"
          className="xl:col-span-5"
        >
          <ol className="space-y-2.5 text-xs">
            {[
              {
                step: '1. Generate Controlled Scene & Pair',
                desc: 'Deterministic top-down warehouse CAD scene cloned with a single controlled visual edit.',
                to: '/configure',
                cta: 'Open Studio',
              },
              {
                step: '2. Deterministic Ground Truth Solver',
                desc: 'SAT polygon clipping, Dijkstra aisle graph, and un-antialiased masks verify exact answers.',
                to: '/scenes',
                cta: 'Explore Scenes',
              },
              {
                step: '3. Fair Blind Model Evaluation',
                desc: 'Identical PNG bytes, prompt hash, and JSON schema sent in shuffled order (GT hidden).',
                to: '/lab',
                cta: 'Audit Payloads',
              },
              {
                step: '4. Inspect Counterfactual Failure Evidence',
                desc: 'View side-by-side base vs modified scenes with vector geometry overlays.',
                to: cfPairTask ? `/inspector?taskId=${cfPairTask.taskId}` : '/inspector',
                cta: 'Open Inspector',
              },
              {
                step: '5. Verify & Export Portable Bundle',
                desc: 'Download ZIP + JSONL + CSV and re-verify SHA-256 image checksums & solver parity.',
                to: '/results',
                cta: 'Export & Verify',
              },
            ].map((item) => (
              <li
                key={item.step}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-[#0A0F1A] px-3.5 py-2.5"
              >
                <div>
                  <div className="font-semibold text-slate-200">{item.step}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{item.desc}</div>
                </div>
                <Link
                  to={item.to}
                  className="shrink-0 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:border-cyan-500/50"
                >
                  {item.cta}
                </Link>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      {/* Latest Inspectable Failures & Recent Runs */}
      <div className="grid gap-6 xl:grid-cols-12">
        <Panel
          title="Latest Inspectable Failures"
          subtitle="Click any task to inspect deterministic solver evidence and model outputs"
          className="xl:col-span-7"
          actions={
            <Link
              to="/inspector"
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              Open Failure Inspector <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {failedTasks.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No failures recorded in this run.
            </div>
          ) : (
            <div className="space-y-2">
              {failedTasks.map((task) => {
                const failedResps = (task.responses ?? []).filter((r) => !r.isCorrect);
                return (
                  <Link
                    key={task.taskId}
                    to={`/inspector?taskId=${task.taskId}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0A0F1A] px-3.5 py-2.5 hover:border-cyan-500/40 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] text-cyan-300">{task.taskId}</span>
                        <StatusBadge status={task.category} size="xs" />
                        <StatusBadge status={task.difficulty} size="xs" />
                        {task.pairRole && <StatusBadge status={task.pairRole} size="xs" />}
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-200">{task.questionText}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-[11px] text-rose-300">
                        {failedResps.length} model fail{failedResps.length === 1 ? '' : 's'}
                      </span>
                      <Eye className="h-4 w-4 text-slate-400" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel
          title="Recent Benchmark Runs"
          subtitle="Immutable manifests & reproducible seed snapshots"
          className="xl:col-span-5"
        >
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {runs.map((r) => {
              const isActive = r.runId === activeRunId;
              return (
                <button
                  key={r.runId}
                  type="button"
                  onClick={() => onSelectRun(r.runId)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition ${
                    isActive
                      ? 'border-cyan-500/50 bg-cyan-500/10'
                      : 'border-slate-800 bg-[#0A0F1A] hover:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-100">{r.name}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                      seed:{r.seed} • {r.validTaskCount} valid tasks
                    </div>
                  </div>
                  <StatusBadge status={r.status} size="xs" />
                </button>
              );
            })}
          </div>
        </Panel>
      </div>
    </div>
  );
}
