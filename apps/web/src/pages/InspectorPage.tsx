import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  CheckCircle2,
  Download,
  GitCompareArrows,
  ShieldAlert,
} from 'lucide-react';
import { sightlineApi } from '../api/client';
import { EvidenceCanvas } from '../components/scene/EvidenceCanvas';
import { Panel, StatusBadge } from '../components/ui/Primitives';
import type { EnrichedTask } from '../types/api';

type TaskDetailData = Awaited<ReturnType<typeof sightlineApi.getTaskDetail>>;

export function InspectorPage({ activeRunId }: { activeRunId: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTaskId = searchParams.get('taskId') ?? '';

  const [tasks, setTasks] = useState<EnrichedTask[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'failed' | 'paired'>('failed');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [detail, setDetail] = useState<TaskDetailData | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!activeRunId) return;
    sightlineApi
      .getTasks(activeRunId, {
        failedOnly: filterMode === 'failed',
        pairedOnly: filterMode === 'paired',
        category: categoryFilter,
      })
      .then((res) => {
        setTasks(res.tasks);
        const fallback =
          res.tasks.find((t) => t.pairId && t.responses?.some((r) => !r.isCorrect)) ??
          res.tasks[0];
        if (!requestedTaskId && fallback) {
          setSearchParams({ taskId: fallback.taskId }, { replace: true });
        }
      });
  }, [activeRunId, filterMode, categoryFilter]);

  useEffect(() => {
    const targetId = requestedTaskId || tasks[0]?.taskId;
    if (!targetId) {
      setDetail(null);
      return;
    }
    setLoading(true);
    sightlineApi
      .getTaskDetail(targetId)
      .then(setDetail)
      .finally(() => setLoading(false));
  }, [requestedTaskId, tasks]);

  function selectTask(taskId: string) {
    setSearchParams({ taskId });
  }

  function exportTaskEvidence() {
    if (!detail) return;
    const blob = new Blob([JSON.stringify(detail, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${detail.task.taskId}_evidence.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="grid gap-6 xl:grid-cols-12">
      {/* Left: Failure & Counterfactual Task List */}
      <Panel
        title="Failure & Evidence Queue"
        subtitle={`${tasks.length} inspectable tasks`}
        className="xl:col-span-4"
      >
        <div className="mb-3 space-y-2">
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#090D16] p-1 text-[11px] font-medium">
            {[
              { id: 'failed', label: 'Failures' },
              { id: 'paired', label: 'Counterfactuals' },
              { id: 'all', label: 'All Tasks' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id as typeof filterMode)}
                className={`rounded-md py-1.5 transition ${
                  filterMode === tab.id
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="all">All Categories</option>
            <option value="counting">counting</option>
            <option value="spatial">spatial</option>
            <option value="zone_relation">zone_relation</option>
            <option value="containment">containment</option>
            <option value="route_reasoning">route_reasoning</option>
            <option value="comparison">comparison</option>
            <option value="counterfactual">counterfactual</option>
            <option value="occlusion">occlusion</option>
            <option value="multi_step">multi_step</option>
            <option value="abstention">abstention</option>
          </select>
        </div>

        <div className="max-h-[700px] space-y-1.5 overflow-y-auto pr-1">
          {tasks.map((t) => {
            const isSel = detail?.task.taskId === t.taskId;
            const fails = (t.responses ?? []).filter((r) => !r.isCorrect && r.status !== 'error');
            return (
              <button
                key={t.taskId}
                type="button"
                onClick={() => selectTask(t.taskId)}
                className={`w-full rounded-lg border p-2.5 text-left transition ${
                  isSel
                    ? 'border-cyan-500/60 bg-cyan-500/10'
                    : 'border-slate-800 bg-[#0A0F1A] hover:border-slate-700'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-mono text-[10px] text-cyan-300">{t.taskId}</span>
                  <div className="flex items-center gap-1">
                    {t.pairRole && <StatusBadge status={t.pairRole} size="xs" />}
                    <StatusBadge status={t.category} size="xs" />
                  </div>
                </div>
                <div className="mt-1 line-clamp-2 text-xs text-slate-200">{t.questionText}</div>
                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px]">
                  <span className="text-slate-400">diff: {t.difficulty}</span>
                  <span className={fails.length > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                    {fails.length > 0 ? `${fails.length} failed` : 'All passed'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </Panel>

      {/* Right: Evidence Canvas + Side-by-Side Counterfactual Pair + Separated Model vs GT View */}
      <div className="space-y-6 xl:col-span-8">
        {loading && (
          <Panel title="Loading Task Evidence...">
            <div className="py-12 text-center text-xs text-slate-400">Retrieving scene geometry & solver proof...</div>
          </Panel>
        )}

        {!loading && detail && (
          <>
            {/* Question & Actions Header */}
            <Panel
              title={`Evidence Inspector — ${detail.task.taskId}`}
              subtitle={`Category: ${detail.task.category} • Difficulty: ${detail.task.difficulty} • Scene: ${detail.scene.sceneId} (seed ${detail.scene.seed})`}
              actions={
                <div className="flex flex-wrap gap-2">
                  {detail.pairedSibling && (
                    <button
                      type="button"
                      onClick={() => selectTask(detail.pairedSibling!.task.taskId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25"
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" />
                      Jump to Paired Task ({detail.pairedSibling.task.pairRole})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={exportTaskEvidence}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40"
                  >
                    <Download className="h-3.5 w-3.5 text-cyan-400" /> Export Evidence JSON
                  </button>
                </div>
              }
            >
              <div className="rounded-xl border border-slate-800 bg-[#0A0F1A] p-3.5 text-sm font-medium text-slate-100">
                {detail.task.questionText}
              </div>

              {/* Counterfactual Diff Strip if paired */}
              {detail.task.sceneDiff && (
                <div className="mt-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-amber-200">
                      <GitCompareArrows className="h-4 w-4" />
                      Controlled Counterfactual Transformation ({detail.task.sceneDiff.pairType.toUpperCase()} PAIR)
                    </div>
                    <span className="font-mono text-[11px] text-amber-300">
                      op: {detail.task.sceneDiff.operator}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-200">{detail.task.sceneDiff.summary}</p>
                  <div className="mt-1.5 font-mono text-[11px] text-amber-300/90">
                    {JSON.stringify(detail.task.sceneDiff.changes)}
                  </div>
                </div>
              )}

              {/* Visual Canvas: Side-by-Side Counterfactual Pair OR Single Scene */}
              <div className={`mt-4 grid gap-4 ${detail.pairedSibling ? 'lg:grid-cols-2' : 'grid-cols-1'}`}>
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-slate-300">
                      {detail.task.pairRole ? `SELECTED (${detail.task.pairRole.toUpperCase()})` : 'SCENE CANVAS'}
                    </span>
                    <span className="font-mono text-[11px] text-emerald-300">
                      Ref GT: {detail.task.groundTruth.shouldAbstain ? 'ABSTAIN' : String(detail.task.groundTruth.value)}
                    </span>
                  </div>
                  <EvidenceCanvas
                    scene={detail.scene.sceneGraph}
                    imageUri={detail.scene.imageUri}
                    task={detail.task}
                    showEvidenceOverlays={true}
                    compact={Boolean(detail.pairedSibling)}
                  />
                </div>

                {detail.pairedSibling && (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-violet-300">
                        PAIRED SIBLING ({detail.pairedSibling.task.pairRole?.toUpperCase()})
                      </span>
                      <span className="font-mono text-[11px] text-cyan-300">
                        Ref GT: {detail.pairedSibling.task.groundTruth.shouldAbstain ? 'ABSTAIN' : String(detail.pairedSibling.task.groundTruth.value)}
                      </span>
                    </div>
                    <EvidenceCanvas
                      scene={detail.pairedSibling.scene.sceneGraph}
                      imageUri={detail.pairedSibling.scene.imageUri}
                      task={detail.pairedSibling.task}
                      showEvidenceOverlays={true}
                      compact={true}
                    />
                  </div>
                )}
              </div>
            </Panel>

            {/* CRITICAL UX RULE (PRD §11.1): Visual separation between Model Outputs and Reference Solver Proof */}
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Left Card: Observed Model Responses */}
              <Panel
                title="MODEL RESPONSES (Observed Outputs)"
                subtitle="Raw model outputs & grounded failure categories (never mixed with solver proof)"
                actions={<ShieldAlert className="h-4 w-4 text-rose-400" />}
              >
                <div className="space-y-3">
                  {detail.responses.map((resp) => {
                    const sibResp = detail.pairedSibling?.responses.find(
                      (sr) => sr.modelId === resp.modelId,
                    );
                    return (
                      <div
                        key={resp.responseId}
                        className={`rounded-xl border p-3.5 text-xs ${
                          resp.isCorrect
                            ? 'border-emerald-500/30 bg-emerald-500/5'
                            : 'border-rose-500/35 bg-rose-500/5'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-100">
                              {resp.model?.displayName ?? resp.modelId}
                            </div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {resp.latencyMs} ms • status={resp.status}
                            </div>
                          </div>
                          <StatusBadge status={resp.status} size="sm" />
                        </div>

                        <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg bg-[#090D16] p-2.5 font-mono text-[11px]">
                          <div>
                            <div className="text-[10px] text-slate-500">Normalized Output</div>
                            <div className="font-bold text-slate-100">
                              {resp.normalizedAnswer ?? 'INVALID / NULL'}
                            </div>
                          </div>
                          {sibResp && (
                            <div>
                              <div className="text-[10px] text-slate-500">
                                Paired Sibling ({detail.pairedSibling?.task.pairRole})
                              </div>
                              <div className={sibResp.isCorrect ? 'font-bold text-emerald-300' : 'font-bold text-rose-300'}>
                                {sibResp.normalizedAnswer ?? 'NULL'} ({sibResp.status})
                              </div>
                            </div>
                          )}
                        </div>

                        {resp.errorCategories.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {resp.errorCategories.map((cat) => (
                              <span
                                key={cat}
                                className="rounded border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] text-rose-200"
                              >
                                fail:{cat}
                              </span>
                            ))}
                          </div>
                        )}

                        <details className="mt-2">
                          <summary className="cursor-pointer font-mono text-[10px] text-slate-400 hover:text-slate-200">
                            Raw JSON returned by adapter
                          </summary>
                          <pre className="mt-1 overflow-x-auto rounded bg-[#090D16] p-2 font-mono text-[10px] text-slate-300">
                            {resp.rawResponse}
                          </pre>
                        </details>
                      </div>
                    );
                  })}
                </div>
              </Panel>

              {/* Right Card: Reference Answer & Deterministic Solver Evidence */}
              <Panel
                title="Reference answer (computed from scene)"
                subtitle="Deterministic solver geometry proof — NOT the model's internal reasoning"
                actions={<CheckCircle2 className="h-4 w-4 text-emerald-400" />}
                className="border-emerald-500/30"
              >
                <div className="space-y-3 text-xs">
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5">
                    <div className="flex items-center justify-between text-[11px] font-mono text-emerald-300">
                      <span>SOLVER: {detail.task.groundTruth.solverName} v{detail.task.groundTruth.solverVersion}</span>
                      <span>
                        {detail.task.groundTruth.tieMarginPx !== undefined
                          ? `margin: ${detail.task.groundTruth.tieMarginPx}px`
                          : ''}
                      </span>
                    </div>
                    <div className="mt-1.5 font-mono text-xl font-bold text-emerald-100">
                      {detail.task.groundTruth.shouldAbstain
                        ? 'ABSTAIN (Evidence absent / fully occluded)'
                        : String(detail.task.groundTruth.value)}
                    </div>
                    {detail.pairedSibling && (
                      <div className="mt-1 font-mono text-[11px] text-cyan-300">
                        Paired Sibling Reference Answer:{' '}
                        {detail.pairedSibling.task.groundTruth.shouldAbstain
                          ? 'ABSTAIN'
                          : String(detail.pairedSibling.task.groundTruth.value)}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="mb-1 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Executable Reasoning Program (AST)
                    </div>
                    <pre className="max-h-36 overflow-auto rounded-lg border border-slate-800 bg-[#090D16] p-2.5 font-mono text-[11px] text-cyan-200">
                      {JSON.stringify(detail.task.program, null, 2)}
                    </pre>
                  </div>

                  <div>
                    <div className="mb-1 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      Deterministic Solver Evidence (Scene Geometry Proof)
                    </div>
                    <pre className="max-h-60 overflow-auto rounded-lg border border-slate-800 bg-[#090D16] p-2.5 font-mono text-[11px] text-slate-300">
                      {JSON.stringify(detail.task.groundTruth.evidence, null, 2)}
                    </pre>
                  </div>
                </div>
              </Panel>
            </div>
          </>
        )}

        {!loading && !detail && (
          <Panel title="Failure Inspector" subtitle="Select a task from the queue on the left">
            <div className="py-12 text-center text-xs text-slate-400">
              No matching tasks found for this filter. Try switching to "All Tasks" or "Counterfactuals".
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
