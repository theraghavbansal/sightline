import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  GitCompare,
  Microscope,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { sightlineApi } from '../api/client';
import {
  CategoryGroupedChart,
  CounterfactualQuadrantChart,
  DifficultyCurveChart,
  WilsonForestChart,
} from '../components/charts/PrecisionCharts';
import { Panel, StatusBadge, formatPct } from '../components/ui/Primitives';
import type { RunAnalyticsResult, RunSummaryRecord } from '../types/api';

export function ResultsPage({
  activeRunId,
  runs,
  onRunCreated,
}: {
  activeRunId: string;
  runs: RunSummaryRecord[];
  onRunCreated: (runId: string) => Promise<void> | void;
}) {
  const [analytics, setAnalytics] = useState<RunAnalyticsResult | null>(null);
  const [run, setRun] = useState<RunSummaryRecord | null>(null);
  const [compareRunId, setCompareRunId] = useState<string>('');
  const [comparison, setComparison] = useState<Awaited<ReturnType<typeof sightlineApi.compareRuns>> | null>(null);
  const [replayInfo, setReplayInfo] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [auditReport, setAuditReport] = useState<Awaited<ReturnType<typeof sightlineApi.verifyRunExport>> | null>(null);
  const [selfTest, setSelfTest] = useState<Awaited<ReturnType<typeof sightlineApi.runSelfTest>> | null>(null);

  useEffect(() => {
    if (!activeRunId) return;
    sightlineApi.getResults(activeRunId).then((res) => {
      setRun(res.run);
      setAnalytics(res.analytics);
    });
    sightlineApi.runSelfTest().then(setSelfTest).catch(() => {});
  }, [activeRunId]);

  useEffect(() => {
    if (!activeRunId || !compareRunId || compareRunId === activeRunId) {
      setComparison(null);
      return;
    }
    sightlineApi.compareRuns(activeRunId, compareRunId).then(setComparison).catch(() => {});
  }, [activeRunId, compareRunId]);

  async function handleReplay() {
    if (!activeRunId) return;
    setReplaying(true);
    setReplayInfo(null);
    try {
      const res = await sightlineApi.replayRun(activeRunId);
      setReplayInfo(
        `Replay succeeded! New Run ${res.replayRunId}: ${res.sceneImageParityCount}/${res.totalScenes} PNG image SHA-256 checksums matched identically. Version diffs: ${
          res.versionDifferences.length === 0 ? 'None (100% parity)' : res.versionDifferences.join('; ')
        }`,
      );
      await onRunCreated(res.replayRunId);
    } finally {
      setReplaying(false);
    }
  }

  async function handleVerifyExport() {
    if (!activeRunId) return;
    const res = await sightlineApi.verifyRunExport(activeRunId);
    setAuditReport(res);
  }

  async function handleUploadZip(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await sightlineApi.verifyUploadedZip(file);
    setAuditReport(res);
  }

  if (!analytics || !run) {
    return (
      <Panel title="Benchmark Results & Statistical Observatory">
        <div className="py-12 text-center text-xs text-slate-400">Loading statistical analysis...</div>
      </Panel>
    );
  }

  return (
    <div className="space-y-6">
      {/* Export & Reproducibility Action Bar */}
      <Panel
        title={`Statistical Benchmark Report — ${run.name}`}
        subtitle={`Seed: ${run.seed} • Validated Tasks: ${analytics.validTasks} (${analytics.rejectedTasks} rejected excluded) • Prompt Hash: ${run.manifest.promptHash.slice(0, 12)}...`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/api/runs/${activeRunId}/export?format=jsonl`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0A0F1A] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50"
            >
              <Download className="h-3.5 w-3.5 text-cyan-400" /> JSONL
            </a>
            <a
              href={`/api/runs/${activeRunId}/export?format=csv`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0A0F1A] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" /> CSV
            </a>
            <a
              href={`/api/runs/${activeRunId}/export?format=zip`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <FileArchive className="h-3.5 w-3.5" /> Export Full ZIP Bundle
            </a>
            <button
              type="button"
              onClick={handleReplay}
              disabled={replaying}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${replaying ? 'animate-spin' : ''}`} />
              Deterministic Replay
            </button>
          </div>
        }
      >
        {replayInfo && (
          <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            {replayInfo}
          </div>
        )}

        {/* Full Model Scorecard Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <tr>
                <th className="py-2.5 pr-3">Model</th>
                <th className="px-2 py-2.5">Accuracy (k/n)</th>
                <th className="px-2 py-2.5">95% Wilson CI</th>
                <th className="px-2 py-2.5">CF Sensitivity</th>
                <th className="px-2 py-2.5">Invariance</th>
                <th className="px-2 py-2.5">Abstain P / R</th>
                <th className="px-2 py-2.5">Invalid / API Err</th>
                <th className="px-2 py-2.5">Latency (Mean/P95)</th>
                <th className="pl-2 py-2.5 text-right">Est. Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 tabular-nums">
              {analytics.models.map((m) => (
                <tr key={m.model.modelId} className="hover:bg-slate-800/30">
                  <td className="py-3 pr-3">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-100">{m.model.displayName}</span>
                      <StatusBadge status={m.model.isLiveApi ? 'LIVE' : 'SYNTHETIC'} size="xs" />
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">{m.model.exactModelIdentifier}</div>
                  </td>
                  <td className="px-2 py-3 font-mono font-bold text-cyan-300">
                    {formatPct(m.accuracy.proportion)}{' '}
                    <span className="text-[11px] font-normal text-slate-400">
                      ({m.accuracy.count}/{m.accuracy.total})
                    </span>
                  </td>
                  <td className="px-2 py-3 font-mono text-[11px] text-slate-300">
                    [{formatPct(m.accuracy.lower95)}, {formatPct(m.accuracy.upper95)}]
                  </td>
                  <td className="px-2 py-3 font-mono text-amber-300">
                    {formatPct(m.counterfactualSensitivity.proportion)}{' '}
                    <span className="text-[10px] text-slate-500">
                      ({m.counterfactualSensitivity.count}/{m.counterfactualSensitivity.total})
                    </span>
                  </td>
                  <td className="px-2 py-3 font-mono text-indigo-300">
                    {formatPct(m.invariance.proportion)}{' '}
                    <span className="text-[10px] text-slate-500">
                      ({m.invariance.count}/{m.invariance.total})
                    </span>
                  </td>
                  <td className="px-2 py-3 font-mono text-violet-300">
                    {formatPct(m.abstentionPrecision.proportion, 0)} / {formatPct(m.abstentionRecall.proportion, 0)}
                  </td>
                  <td className="px-2 py-3 font-mono text-[11px] text-slate-400">
                    {m.invalidCount} inv • {m.apiErrorCount} err
                  </td>
                  <td className="px-2 py-3 font-mono text-[11px] text-slate-300">
                    {m.latencyMs.mean} / {m.latencyMs.p95} ms
                  </td>
                  <td className="pl-2 py-3 text-right font-mono text-[11px] text-slate-400">
                    {m.estimatedCostUsd !== null ? `$${m.estimatedCostUsd.toFixed(4)}` : 'N/A'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Visual Analytics Grid */}
      <div className="grid gap-6 xl:grid-cols-12">
        <Panel
          title="Category Accuracy Breakdown (All Task Families)"
          subtitle="Grouped comparison with exact task denominators per category"
          className="xl:col-span-7"
        >
          <CategoryGroupedChart models={analytics.models} />
        </Panel>

        <Panel
          title="Overall Accuracy & Wilson 95% Intervals"
          subtitle="Uncertainty intervals prevent overclaiming on small samples"
          className="xl:col-span-5"
        >
          <WilsonForestChart models={analytics.models} />
        </Panel>

        <Panel
          title="Counterfactual Sensitivity vs Irrelevant Invariance"
          subtitle="Top-right = model updates answer on true visual changes & preserves answer on irrelevant shifts"
          className="xl:col-span-6"
        >
          <CounterfactualQuadrantChart models={analytics.models} />
        </Panel>

        <Panel
          title="Difficulty Complexity Curve (Easy -> Expert)"
          subtitle="Note: Difficulty bands are initial design hypotheses calibrated empirically against pilot runs"
          className="xl:col-span-6"
        >
          <DifficultyCurveChart models={analytics.models} />
        </Panel>
      </div>

      {/* Paired Statistical Comparison + Challenge Operators */}
      <div className="grid gap-6 xl:grid-cols-12">
        <Panel
          title="Paired Statistical Comparisons (Paired Bootstrap & McNemar Test)"
          subtitle="Computed strictly across identical valid task IDs where neither model errored"
          className="xl:col-span-7"
        >
          {analytics.pairedComparisons.length === 0 ? (
            <div className="text-xs text-slate-400">Evaluate at least 2 models to compute paired significance tests.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-[10px] font-mono uppercase text-slate-400">
                  <tr>
                    <th className="py-2">Model A vs Model B</th>
                    <th className="px-2 py-2">Shared n</th>
                    <th className="px-2 py-2">Delta (A - B)</th>
                    <th className="px-2 py-2">95% Bootstrap CI</th>
                    <th className="px-2 py-2">McNemar (b/c)</th>
                    <th className="py-2 text-right">p-value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono text-[11px] tabular-nums">
                  {analytics.pairedComparisons.map((pc) => (
                    <tr key={`${pc.modelAId}_${pc.modelBId}`}>
                      <td className="py-2.5 text-slate-200">
                        {pc.modelAId} <span className="text-slate-500">vs</span> {pc.modelBId}
                      </td>
                      <td className="px-2 py-2.5">{pc.sharedTasks}</td>
                      <td className={`px-2 py-2.5 font-bold ${pc.deltaAccuracy >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {pc.deltaAccuracy >= 0 ? '+' : ''}{(pc.deltaAccuracy * 100).toFixed(1)} pp
                      </td>
                      <td className="px-2 py-2.5 text-slate-300">
                        [{(pc.bootstrapDeltaCi95[0] * 100).toFixed(1)}, {(pc.bootstrapDeltaCi95[1] * 100).toFixed(1)}] pp
                      </td>
                      <td className="px-2 py-2.5 text-slate-400">
                        {pc.mcnemarB} / {pc.mcnemarC}
                      </td>
                      <td className="py-2.5 text-right text-cyan-300">
                        {pc.mcnemarPValue < 0.001 ? '<0.001' : pc.mcnemarPValue.toFixed(4)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel
          title="Adversarial Challenge Operator Breakdown"
          subtitle="Accuracy across controlled difficulty perturbations (PRD §5.7)"
          className="xl:col-span-5"
        >
          <div className="space-y-2 text-xs">
            {analytics.models.slice(0, 2).map((m) => (
              <div key={m.model.modelId} className="rounded-lg border border-slate-800 bg-[#0A0F1A] p-3">
                <div className="mb-2 font-semibold text-slate-200">{m.model.displayName}</div>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(m.byOperator).map(([op, stat]) => (
                    <div
                      key={op}
                      className="rounded border border-slate-800 bg-[#0F1624] px-2.5 py-1 font-mono text-[11px]"
                    >
                      <span className="text-slate-400">{op}: </span>
                      <span className="text-cyan-300 font-semibold">{formatPct(stat.proportion, 0)}</span>
                      <span className="text-slate-500"> ({stat.count}/{stat.total})</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Research Questions RQ1-RQ5 + Run Comparison + Export Integrity Verifier */}
      <div className="grid gap-6 xl:grid-cols-12">
        <Panel
          title="Research Questions Synthesis (RQ1–RQ5)"
          subtitle="Computed directly from persisted run records & paired controls"
          className="xl:col-span-6"
          actions={<Microscope className="h-4 w-4 text-cyan-400" />}
        >
          <div className="space-y-2.5 text-xs">
            {[
              { id: 'RQ1', title: 'Largest Performance Gaps Across Visual Categories', body: analytics.researchFindings.rq1LargestGap },
              { id: 'RQ2', title: 'Counterfactual Sensitivity (Relevant Visual Change)', body: analytics.researchFindings.rq2CounterfactualSensitivity },
              { id: 'RQ3', title: 'Visual Invariance (Irrelevant Perturbations)', body: analytics.researchFindings.rq3InvarianceRobustness },
              { id: 'RQ4', title: 'Clutter, Occlusion & Near-Boundary Impact', body: analytics.researchFindings.rq4ClutterOcclusionImpact },
              { id: 'RQ5', title: 'Abstention Behavior Under Missing Evidence', body: analytics.researchFindings.rq5AbstentionBehavior },
            ].map((rq) => (
              <div key={rq.id} className="rounded-lg border border-slate-800 bg-[#0A0F1A] p-3">
                <div className="font-mono text-[11px] font-bold text-cyan-300">
                  {rq.id} — {rq.title}
                </div>
                <p className="mt-1 text-slate-300">{rq.body}</p>
              </div>
            ))}
          </div>
        </Panel>

        <div className="space-y-6 xl:col-span-6">
          <Panel
            title="Reproducibility, Export Audit & System Self-Test"
            subtitle="Verify SHA-256 image checksums, solver recomputation, and compare runs"
            actions={<ShieldCheck className="h-4 w-4 text-emerald-400" />}
          >
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleVerifyExport}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 font-medium text-emerald-200 hover:bg-emerald-500/25"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Verify Current Run Export ZIP
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 font-medium text-slate-200 hover:border-cyan-500/50">
                  <Upload className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Re-Import & Audit ZIP</span>
                  <input type="file" accept=".zip" onChange={handleUploadZip} className="hidden" />
                </label>
              </div>

              {auditReport && (
                <div
                  className={`rounded-lg border p-3 font-mono text-[11px] ${
                    auditReport.valid
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  <div className="font-bold">
                    ZIP Integrity Audit: {auditReport.valid ? 'PASSED' : 'FAILED'}
                  </div>
                  <div className="mt-1">
                    Verified Images (SHA-256): {auditReport.verifiedImages}/{auditReport.sceneCount} •
                    Solver Re-Verification: {auditReport.solverReverificationPasses}/{auditReport.taskCount} tasks matched
                  </div>
                </div>
              )}

              {/* Run-to-Run Compare */}
              <div className="rounded-lg border border-slate-800 bg-[#0A0F1A] p-3 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-slate-200">
                  <GitCompare className="h-4 w-4 text-violet-400" /> Compare With Another Run
                </div>
                <select
                  value={compareRunId}
                  onChange={(e) => setCompareRunId(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-[#090D16] px-2.5 py-1.5 font-mono text-xs"
                >
                  <option value="">Select run to compare...</option>
                  {runs
                    .filter((r) => r.runId !== activeRunId)
                    .map((r) => (
                      <option key={r.runId} value={r.runId}>
                        {r.name} (seed {r.seed})
                      </option>
                    ))}
                </select>
                {comparison && (
                  <div className="space-y-1 pt-1 font-mono text-[11px] text-slate-300">
                    <div>
                      Seed Match: <span className="text-cyan-300">{String(comparison.seedMatch)}</span> •
                      Manifest Diffs: {comparison.manifestDiffs.length === 0 ? 'None' : comparison.manifestDiffs.join('; ')}
                    </div>
                    {comparison.runA.analytics.models.map((ma) => {
                      const mb = comparison.runB.analytics.models.find((x) => x.model.modelId === ma.model.modelId);
                      if (!mb) return null;
                      const diff = (ma.accuracy.proportion - mb.accuracy.proportion) * 100;
                      return (
                        <div key={ma.model.modelId}>
                          {ma.model.displayName}: {formatPct(ma.accuracy.proportion)} vs {formatPct(mb.accuracy.proportion)} (
                          {diff >= 0 ? '+' : ''}{diff.toFixed(1)} pp)
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Live Engine Self-Test */}
              {selfTest && (
                <div className="rounded-lg border border-slate-800 bg-[#0A0F1A] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-semibold text-slate-200">Live Engine Mathematical Invariants</span>
                    <StatusBadge status={selfTest.allPassed ? 'passed' : 'failed'} size="xs" />
                  </div>
                  <div className="space-y-1">
                    {selfTest.checks.map((c) => (
                      <div key={c.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-300">{c.name}</span>
                        <span className="font-mono text-emerald-400">{c.passed ? 'OK' : 'FAIL'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Honest Limitations */}
              <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" /> Methodological Disclosures & Limitations
                </div>
                <ul className="list-disc space-y-1 pl-4 text-[11px] text-slate-300">
                  {analytics.limitations.map((lim, idx) => (
                    <li key={idx}>{lim}</li>
                  ))}
                </ul>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
