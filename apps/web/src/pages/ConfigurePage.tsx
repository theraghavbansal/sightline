import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dices, GitCompareArrows, Play, RefreshCw, Sliders } from 'lucide-react';
import { sightlineApi } from '../api/client';
import { Panel, StatusBadge } from '../components/ui/Primitives';
import type {
  ChallengeOperator,
  CounterfactualOperator,
  DifficultyLevel,
  ModelDescriptor,
  TaskCategory,
} from '../types/api';

const ALL_CATEGORIES: Array<{ id: TaskCategory; label: string }> = [
  { id: 'counting', label: 'Counting' },
  { id: 'spatial', label: 'Spatial Nearest' },
  { id: 'zone_relation', label: 'Zone Intersection' },
  { id: 'containment', label: 'Polygon Containment' },
  { id: 'route_reasoning', label: 'Route Reachability' },
  { id: 'comparison', label: 'Distance Comparison' },
  { id: 'occlusion', label: 'Occlusion Visibility' },
  { id: 'multi_step', label: 'Multi-Step Filtered' },
  { id: 'abstention', label: 'Abstention (Unanswerable)' },
];

const ALL_OPERATORS: Array<{ id: ChallengeOperator; label: string }> = [
  { id: 'none', label: 'Baseline Clean' },
  { id: 'near_boundary', label: 'Near-Boundary' },
  { id: 'partial_occlusion', label: 'Partial Occlusion' },
  { id: 'high_density', label: 'High Density' },
  { id: 'similar_distractors', label: 'Similar Distractors' },
  { id: 'irrelevant_clutter', label: 'Irrelevant Clutter' },
];

const CF_OPERATORS: Array<{ id: CounterfactualOperator; label: string; kind: 'change' | 'invariant' }> = [
  { id: 'move_across_zone_boundary', label: 'Move Forklift A Across Zone Boundary', kind: 'change' },
  { id: 'move_across_containment_boundary', label: 'Shift Pallet P1 Across Storage B Border', kind: 'change' },
  { id: 'toggle_route_blocker', label: 'Toggle Hazard Barrier on Loading Bay Route', kind: 'change' },
  { id: 'shift_nearest_candidate', label: 'Shift Runner-Up Worker Closer to Exit', kind: 'change' },
  { id: 'occlude_target_object', label: 'Cover Forklift with Overhead Rack', kind: 'change' },
  { id: 'recolor_floor_theme', label: 'Recolor Warehouse Floor Theme', kind: 'invariant' },
  { id: 'shift_irrelevant_clutter', label: 'Add Irrelevant Floor Markings', kind: 'invariant' },
];

export function ConfigurePage({
  onRunCreated,
  readOnly = false,
  onRequestUnlock,
}: {
  onRunCreated: (runId: string) => Promise<void> | void;
  readOnly?: boolean;
  onRequestUnlock?: () => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState('Warehouse Crash-Test Experiment');
  const [seed, setSeed] = useState(20261205);
  const [tasksPerCategory, setTasksPerCategory] = useState(8);
  const [counterfactualPairs, setCounterfactualPairs] = useState(20);
  const [categories, setCategories] = useState<TaskCategory[]>(ALL_CATEGORIES.map((c) => c.id));
  const [difficulties, setDifficulties] = useState<DifficultyLevel[]>(['easy', 'medium', 'hard', 'expert']);
  const [operators, setOperators] = useState<ChallengeOperator[]>(['none', 'near_boundary', 'partial_occlusion', 'irrelevant_clutter']);
  const [models, setModels] = useState<ModelDescriptor[]>([]);
  const [selectedModelIds, setSelectedModelIds] = useState<string[]>([
    'sim:cv-spatial-alpha',
    'sim:cv-counting-beta',
    'sim:text-only-control',
  ]);
  const [temperature, setTemperature] = useState(0);
  const [maxTokens, setMaxTokens] = useState(120);
  const [imageDetail, setImageDetail] = useState<'high' | 'low' | 'auto'>('high');
  const [warmupCount, setWarmupCount] = useState(2);
  const [runTextOnlyControl, setRunTextOnlyControl] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live Interactive Sandbox Preview State
  const [previewLayout, setPreviewLayout] = useState<'cross_aisle' | 'bay_corridor' | 'perimeter_loop'>('cross_aisle');
  const [previewCategory, setPreviewCategory] = useState<TaskCategory>('zone_relation');
  const [previewOp, setPreviewOp] = useState<ChallengeOperator>('near_boundary');
  const [previewCfOp, setPreviewCfOp] = useState<CounterfactualOperator>('move_across_zone_boundary');
  const [previewData, setPreviewData] = useState<Awaited<ReturnType<typeof sightlineApi.previewScene>> | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const loadModels = useCallback(() => {
    sightlineApi
      .getModels()
      .then((res) => setModels(res.models))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadModels();
    const onModelsUpdated = () => loadModels();
    window.addEventListener('sightline:models-updated', onModelsUpdated);
    return () => window.removeEventListener('sightline:models-updated', onModelsUpdated);
  }, [loadModels]);

  useEffect(() => {
    if (readOnly) {
      setPreviewLoading(false);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    sightlineApi
      .previewScene({
        seed,
        difficulty: 'hard',
        challengeOperator: previewOp,
        category: previewCategory,
        counterfactualOperator: previewCfOp,
        layoutTemplate: previewLayout,
      })
      .then((res) => {
        if (alive) setPreviewData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [readOnly, seed, previewLayout, previewCategory, previewOp, previewCfOp]);

  function toggleItem<T>(arr: T[], item: T, setter: (next: T[]) => void) {
    if (arr.includes(item)) {
      if (arr.length > 1) setter(arr.filter((x) => x !== item));
    } else {
      setter([...arr, item]);
    }
  }

  async function handleStartRun(autoEvaluate: boolean) {
    setSubmitting(true);
    setError(null);
    try {
      const created = await sightlineApi.createRun({
        name,
        seed,
        width: 1024,
        height: 768,
        categories,
        tasksPerCategory,
        counterfactualPairs,
        difficulties,
        challengeOperators: operators,
        modelIds: selectedModelIds,
        temperature,
        maxTokens,
        imageDetail,
        warmupCount,
        runTextOnlyControl,
      });

      await sightlineApi.generateRun(created.runId);
      await sightlineApi.validateRun(created.runId);
      if (autoEvaluate) {
        await sightlineApi.evaluateRun(created.runId, false);
      }
      await onRunCreated(created.runId);
      navigate(autoEvaluate ? '/lab' : '/scenes');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start benchmark run');
    } finally {
      setSubmitting(false);
    }
  }

  const estimatedTasks = categories.length * tasksPerCategory + counterfactualPairs * 2;

  return (
    <div className="grid gap-6 xl:grid-cols-12">
      {/* Left: Benchmark Configuration Builder */}
      <div className="space-y-6 xl:col-span-5">
        <Panel
          title="Benchmark Run Configuration"
          subtitle={`Estimated dataset volume: ~${estimatedTasks} validated tasks`}
          actions={<Sliders className="h-4 w-4 text-cyan-400" />}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-300">Run Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Seed</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={seed}
                    onChange={(e) => setSeed(Number(e.target.value) || 1)}
                    className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2.5 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setSeed(Math.floor(Math.random() * 900_000) + 100_000)}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2 text-slate-300 hover:bg-slate-700"
                    title="Randomize seed"
                  >
                    <Dices className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-300">Tasks / Category</span>
                  <span className="font-mono text-cyan-300">{tasksPerCategory}</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={20}
                  value={tasksPerCategory}
                  onChange={(e) => setTasksPerCategory(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-300">Counterfactual Pairs</span>
                  <span className="font-mono text-violet-300">{counterfactualPairs} pairs ({counterfactualPairs * 2} tasks)</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={36}
                  step={2}
                  value={counterfactualPairs}
                  onChange={(e) => setCounterfactualPairs(Number(e.target.value))}
                  className="w-full accent-violet-400"
                />
              </div>
            </div>

            {/* Categories */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Task Taxonomy ({categories.length}/{ALL_CATEGORIES.length})
              </label>
              <div className="flex flex-wrap gap-1.5">
                {ALL_CATEGORIES.map((c) => {
                  const active = categories.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleItem(categories, c.id, setCategories)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-800 bg-[#0A0F1A] text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Difficulties & Challenge Operators */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">Difficulty Bands</label>
                <div className="flex flex-wrap gap-1.5">
                  {(['easy', 'medium', 'hard', 'expert'] as DifficultyLevel[]).map((d) => {
                    const active = difficulties.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => toggleItem(difficulties, d, setDifficulties)}
                        className={`rounded border px-2 py-1 font-mono text-[11px] uppercase ${
                          active
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                            : 'border-slate-800 bg-[#0A0F1A] text-slate-500'
                        }`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">Adversarial Operators</label>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_OPERATORS.map((op) => {
                    const active = operators.includes(op.id);
                    return (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() => toggleItem(operators, op.id, setOperators)}
                        className={`rounded border px-2 py-1 text-[11px] ${
                          active
                            ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                            : 'border-slate-800 bg-[#0A0F1A] text-slate-500'
                        }`}
                      >
                        {op.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Model Adapters */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-300">
                  Multimodal Adapters & Controls
                </label>
                <button
                  type="button"
                  onClick={loadModels}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
                >
                  <RefreshCw className="h-2.5 w-2.5" /> Refresh Key Status
                </button>
              </div>
              <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                {models.map((m) => {
                  const checked = selectedModelIds.includes(m.modelId);
                  return (
                    <label
                      key={m.modelId}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                        checked
                          ? 'border-cyan-500/40 bg-cyan-500/10'
                          : 'border-slate-800 bg-[#0A0F1A]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleItem(selectedModelIds, m.modelId, setSelectedModelIds)}
                          className="accent-cyan-400"
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-200">{m.displayName}</div>
                          <div className="truncate font-mono text-[10px] text-slate-400">{m.exactModelIdentifier}</div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <StatusBadge status={m.isLiveApi ? 'LIVE' : 'SYNTHETIC'} size="xs" />
                        {m.isLiveApi && (
                          <span
                            className={`font-mono text-[10px] ${
                              m.configured ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                          >
                            {m.configured ? 'KEY OK' : 'NO KEY'}
                          </span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Fairness Settings */}
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-800 bg-[#0A0F1A] p-3 text-xs">
              <div>
                <label className="block text-[10px] text-slate-400">Temperature</label>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  max={1}
                  value={temperature}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#090D16] px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">Max Tokens</label>
                <input
                  type="number"
                  min={32}
                  max={1024}
                  value={maxTokens}
                  onChange={(e) => setMaxTokens(Number(e.target.value))}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#090D16] px-2 py-1 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400">Image Detail</label>
                <select
                  value={imageDetail}
                  onChange={(e) => setImageDetail(e.target.value as 'high' | 'low' | 'auto')}
                  className="mt-1 w-full rounded border border-slate-700 bg-[#090D16] px-2 py-1 font-mono text-xs"
                >
                  <option value="high">high</option>
                  <option value="low">low</option>
                  <option value="auto">auto</option>
                </select>
              </div>
              <div className="col-span-3 flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={runTextOnlyControl}
                    onChange={(e) => setRunTextOnlyControl(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  Include Blind Text-Only Control Baseline (Visual-Dependence Audit)
                </label>
                <span className="font-mono text-[10px] text-slate-400">Warmups: {warmupCount}</span>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={warmupCount}
                  onChange={(e) => setWarmupCount(Number(e.target.value))}
                  className="w-12 rounded border border-slate-700 bg-[#090D16] px-1.5 py-0.5 font-mono text-[11px]"
                />
              </div>
            </div>

            {readOnly && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                <span>Read-Only Demo Mode: unlock Admin to create custom runs or run live previews.</span>
                {onRequestUnlock && (
                  <button
                    type="button"
                    onClick={onRequestUnlock}
                    className="rounded-md bg-amber-400/20 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-400/30"
                  >
                    Unlock Admin
                  </button>
                )}
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleStartRun(true)}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition"
              >
                <Play className="h-4 w-4" />
                {submitting ? 'Building & Launching...' : 'Generate, Validate & Evaluate Live'}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleStartRun(false)}
                className="rounded-xl border border-slate-700 bg-[#0A0F1A] px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:border-cyan-500/50 disabled:opacity-50"
              >
                Generate Only
              </button>
            </div>
          </div>
        </Panel>
      </div>

      {/* Right: Interactive Live Scene & Counterfactual Pair Sandbox */}
      <div className="space-y-6 xl:col-span-7">
        <Panel
          title="Live Synthetic Warehouse & Counterfactual Sandbox"
          subtitle="Instant deterministic preview for seed + challenge operator + counterfactual transformation"
          actions={
            <button
              type="button"
              onClick={() => setSeed((s) => s + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:border-cyan-500/40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${previewLoading ? 'animate-spin' : ''}`} />
              Next Seed
            </button>
          }
        >
          <div className="mb-4 grid gap-2.5 sm:grid-cols-4 text-xs">
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-400">Layout</label>
              <select
                value={previewLayout}
                onChange={(e) => setPreviewLayout(e.target.value as typeof previewLayout)}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-xs"
              >
                <option value="cross_aisle">cross_aisle</option>
                <option value="bay_corridor">bay_corridor</option>
                <option value="perimeter_loop">perimeter_loop</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-400">Task Category</label>
              <select
                value={previewCategory}
                onChange={(e) => setPreviewCategory(e.target.value as TaskCategory)}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-xs"
              >
                {ALL_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>{c.id}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-400">Challenge Op</label>
              <select
                value={previewOp}
                onChange={(e) => setPreviewOp(e.target.value as ChallengeOperator)}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-xs"
              >
                {ALL_OPERATORS.map((o) => (
                  <option key={o.id} value={o.id}>{o.id}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-400">Counterfactual Edit</label>
              <select
                value={previewCfOp}
                onChange={(e) => setPreviewCfOp(e.target.value as CounterfactualOperator)}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-2 py-1.5 font-mono text-xs"
              >
                {CF_OPERATORS.map((c) => (
                  <option key={c.id} value={c.id}>{c.id}</option>
                ))}
              </select>
            </div>
          </div>

          {readOnly && !previewData && (
            <div className="rounded-xl border border-slate-800 bg-[#090D16] p-6 text-center space-y-2">
              <div className="text-xs font-medium text-slate-300">
                Live custom seed synthesis is protected in Public Read-Only Demo Mode.
              </div>
              <p className="text-[11px] text-slate-400">
                Browse existing generated scenes in Scene Explorer or Failure Inspector, or unlock Admin to preview new seeds.
              </p>
              {onRequestUnlock && (
                <button
                  type="button"
                  onClick={onRequestUnlock}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  Unlock Admin Sandbox
                </button>
              )}
            </div>
          )}

          {previewData && (
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-[#090D16] p-2.5">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-slate-300">BASE SCENE</span>
                    <span className="font-mono text-emerald-300">
                      Ref Answer: {String(previewData.task.groundTruth.shouldAbstain ? 'ABSTAIN' : previewData.task.groundTruth.value)}
                    </span>
                  </div>
                  <div
                    className="overflow-hidden rounded-lg border border-slate-800 [&_svg]:h-auto [&_svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: previewData.svg }}
                  />
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#090D16] p-2.5">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      <GitCompareArrows className="h-3.5 w-3.5 text-amber-400" />
                      <span className="font-mono font-semibold text-amber-200">
                        {previewData.counterfactual.diff.pairType.toUpperCase()} PAIR
                      </span>
                    </div>
                    <span className="font-mono text-cyan-300">
                      Ref Answer: {String(previewData.counterfactual.modifiedTask.groundTruth.shouldAbstain ? 'ABSTAIN' : previewData.counterfactual.modifiedTask.groundTruth.value)}
                    </span>
                  </div>
                  <div
                    className="overflow-hidden rounded-lg border border-slate-800 [&_svg]:h-auto [&_svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: previewData.counterfactual.modifiedSvg }}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-[#0A0F1A] p-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-200">Generated Question:</span>
                  <StatusBadge status={previewData.counterfactual.valid ? 'passed' : 'warning'} size="xs" />
                </div>
                <p className="text-slate-300">{previewData.task.questionText}</p>
                <div className="pt-1 font-mono text-[11px] text-amber-300">
                  Diff: {previewData.counterfactual.diff.summary}
                </div>
                {previewData.counterfactual.rejectionReason && (
                  <div className="font-mono text-[11px] text-rose-300">
                    Validator note: {previewData.counterfactual.rejectionReason}
                  </div>
                )}
              </div>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
