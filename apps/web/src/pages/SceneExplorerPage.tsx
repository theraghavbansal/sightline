import { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { sightlineApi } from '../api/client';
import { EvidenceCanvas } from '../components/scene/EvidenceCanvas';
import { Panel, StatusBadge } from '../components/ui/Primitives';
import type { EnrichedTask, SceneGraph, SceneObject } from '../types/api';

export function SceneExplorerPage({ activeRunId }: { activeRunId: string }) {
  const [tasks, setTasks] = useState<EnrichedTask[]>([]);
  const [scenesById, setScenesById] = useState<Map<string, SceneGraph>>(new Map());
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [selectedObject, setSelectedObject] = useState<SceneObject | null>(null);
  const [validityFilter, setValidityFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [revealAdminGroundTruth, setRevealAdminGroundTruth] = useState(false);

  useEffect(() => {
    if (!activeRunId) return;
    Promise.all([
      sightlineApi.getTasks(activeRunId, {
        validity: validityFilter,
        category: categoryFilter,
      }),
      sightlineApi.getScenes(activeRunId),
    ]).then(([tRes, sRes]) => {
      setTasks(tRes.tasks);
      const map = new Map<string, SceneGraph>();
      for (const s of sRes.scenes) map.set(s.sceneId, s.sceneGraph);
      setScenesById(map);
      if (tRes.tasks[0] && !tRes.tasks.some((t) => t.taskId === selectedTaskId)) {
        setSelectedTaskId(tRes.tasks[0].taskId);
      }
    });
  }, [activeRunId, validityFilter, categoryFilter, selectedTaskId]);

  const activeTask = tasks.find((t) => t.taskId === selectedTaskId) ?? tasks[0] ?? null;
  const activeScene = activeTask ? scenesById.get(activeTask.sceneId) ?? null : null;

  return (
    <div className="grid gap-6 xl:grid-cols-12">
      {/* Left Task/Scene Selector */}
      <Panel
        title="Scene & Task Registry"
        subtitle={`${tasks.length} tasks matching filter`}
        className="xl:col-span-4"
      >
        <div className="mb-3 grid grid-cols-2 gap-2">
          <select
            value={validityFilter}
            onChange={(e) => setValidityFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="all">All Validity</option>
            <option value="passed">Passed</option>
            <option value="warning">Warning</option>
            <option value="failed">Rejected / Invalid</option>
          </select>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-1.5 text-xs text-slate-200"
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

        <div className="max-h-[650px] space-y-1.5 overflow-y-auto pr-1">
          {tasks.map((t) => {
            const active = t.taskId === activeTask?.taskId;
            return (
              <button
                key={t.taskId}
                type="button"
                onClick={() => {
                  setSelectedTaskId(t.taskId);
                  setSelectedObject(null);
                }}
                className={`w-full rounded-lg border p-2.5 text-left transition ${
                  active
                    ? 'border-cyan-500/50 bg-cyan-500/10'
                    : 'border-slate-800 bg-[#0A0F1A] hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-mono text-[10px] text-cyan-300">{t.taskId}</span>
                  <div className="flex items-center gap-1">
                    <StatusBadge status={t.validity.status} size="xs" />
                    <StatusBadge status={t.category} size="xs" />
                  </div>
                </div>
                <div className="mt-1 line-clamp-2 text-xs text-slate-200">{t.questionText}</div>
              </button>
            );
          })}
          {tasks.length === 0 && (
            <div className="py-12 text-center text-xs text-slate-500">
              No tasks match these filters.
            </div>
          )}
        </div>
      </Panel>

      {/* Right Scene Canvas + Object Graph + Debug Reference GT */}
      <div className="space-y-6 xl:col-span-8">
        {activeTask && activeScene ? (
          <>
            <Panel
              title={`Scene ${activeScene.sceneId} (seed ${activeScene.seed})`}
              subtitle={`Layout: ${activeScene.layoutTemplate} • Challenge: ${activeScene.challengeMetadata.operator} • Difficulty: ${activeTask.difficulty}`}
              actions={
                <button
                  type="button"
                  onClick={() => setRevealAdminGroundTruth((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    revealAdminGroundTruth
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:border-cyan-500/40'
                  }`}
                >
                  {revealAdminGroundTruth ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  {revealAdminGroundTruth ? 'Hide Reference GT (Admin)' : 'Reveal Reference GT (Admin Debug)'}
                </button>
              }
            >
              <div className="mb-4 rounded-xl border border-slate-800 bg-[#0A0F1A] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono uppercase tracking-wider text-slate-400">
                    Question Prompt
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    Answer Type: <span className="text-cyan-300">{activeTask.answerType}</span>
                  </span>
                </div>
                <p className="mt-1.5 text-sm font-medium text-slate-100">{activeTask.questionText}</p>
              </div>

              <EvidenceCanvas
                scene={activeScene}
                imageUri={activeTask.imageUri}
                task={activeTask}
                showEvidenceOverlays={revealAdminGroundTruth}
                selectedObjectId={selectedObject?.id}
                onSelectObject={setSelectedObject}
              />

              {/* Critical UX Rule 11.1: Ground truth hidden behind explicit Admin Debug drawer */}
              {revealAdminGroundTruth ? (
                <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                      <Eye className="h-4 w-4" />
                      Reference Answer (Computed Deterministically From Scene)
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {activeTask.groundTruth.solverName} v{activeTask.groundTruth.solverVersion}
                    </span>
                  </div>
                  <div className="mt-2 font-mono text-base font-bold text-emerald-200">
                    {activeTask.groundTruth.shouldAbstain
                      ? 'ABSTAIN (Insufficient visual evidence)'
                      : String(activeTask.groundTruth.value)}
                  </div>
                  <div className="mt-2 text-[11px] text-slate-400">
                    Note: Hidden from all evaluated model adapters. Solver evidence is geometric truth, not model reasoning.
                  </div>
                  <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-800 bg-[#090D16] p-2.5 font-mono text-[11px] text-slate-300">
                    {JSON.stringify(
                      { program: activeTask.program, evidence: activeTask.groundTruth.evidence },
                      null,
                      2,
                    )}
                  </pre>
                </div>
              ) : (
                <div className="mt-4 flex items-center gap-2 rounded-xl border border-slate-800 bg-[#0A0F1A] px-4 py-3 text-xs text-slate-400">
                  <EyeOff className="h-4 w-4 text-slate-500" />
                  <span>
                    Reference ground truth is hidden by default to preserve blind inspection parity (PRD §11.1). Toggle Admin Debug above to reveal solver proof.
                  </span>
                </div>
              )}
            </Panel>

            <div className="grid gap-6 md:grid-cols-2">
              <Panel
                title={`Scene Objects (${activeScene.objects.length})`}
                subtitle="Click an object on the canvas or list to inspect visibility mask & geometry"
              >
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1 text-xs">
                  {activeScene.objects.map((o) => {
                    const isSel = selectedObject?.id === o.id;
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setSelectedObject(o)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left ${
                          isSel
                            ? 'border-cyan-500/50 bg-cyan-500/10'
                            : 'border-slate-800 bg-[#0A0F1A]'
                        }`}
                      >
                        <div>
                          <div className="font-mono text-[11px] font-semibold text-slate-200">
                            {o.id} {o.displayTag ? `[${o.displayTag}]` : ''}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {o.type} • ({o.cx}, {o.cy}) • z={o.zOrder}
                          </div>
                        </div>
                        <div className="text-right font-mono text-[11px] tabular-nums">
                          <div
                            className={
                              o.visibility.visibilityClass === 'occluded'
                                ? 'text-rose-400'
                                : o.visibility.visibilityClass === 'partial'
                                  ? 'text-amber-300'
                                  : 'text-emerald-300'
                            }
                          >
                            {(o.visibility.visibleFraction * 100).toFixed(1)}% vis
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {o.visibility.visiblePixels}/{o.visibility.totalProjectedPixels}px
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Panel>

              <Panel
                title="Task Validity & Visual-Dependence Checks"
                subtitle="Audited prior to scoring"
                actions={<ShieldCheck className="h-4 w-4 text-emerald-400" />}
              >
                <div className="space-y-2 text-xs">
                  {activeTask.validity.checks.map((c) => (
                    <div
                      key={c.name}
                      className="rounded-lg border border-slate-800 bg-[#0A0F1A] px-3 py-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] font-semibold text-slate-200">
                          {c.name}
                        </span>
                        <StatusBadge
                          status={
                            c.status === 'not_tested'
                              ? 'not_tested'
                              : c.passed
                                ? 'passed'
                                : c.severity === 'error'
                                  ? 'failed'
                                  : 'warning'
                          }
                          size="xs"
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">{c.message}</p>
                    </div>
                  ))}
                </div>
              </Panel>
            </div>
          </>
        ) : (
          <Panel title="Scene Explorer" subtitle="Select a task to inspect">
            <div className="py-12 text-center text-xs text-slate-400">No task selected.</div>
          </Panel>
        )}
      </div>
    </div>
  );
}
