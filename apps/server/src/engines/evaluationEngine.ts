import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ENGINE_VERSIONS,
  type BenchmarkConfig,
  type BenchmarkTask,
  type ChallengeOperator,
  type CounterfactualOperator,
  type DifficultyLevel,
  type ModelDescriptor,
  type RunManifest,
  type SceneGraph,
  type TaskCategory,
} from '../types/domain.ts';
import type { SightlineRepository, StoredSceneRecord } from '../db/repository.ts';
import {
  buildFairEvaluationPrompt,
  buildFairEvaluationPromptTemplate,
} from './adapters/base.ts';
import { getAdapterById, getRegisteredAdapters } from './adapters/registry.ts';
import { computeRunAnalytics, type RunAnalyticsResult } from './analyticsEngine.ts';
import { buildCounterfactualPair } from './counterfactualEngine.ts';
import { deterministicId, SeededRNG, sha256Hex } from './prng.ts';
import { renderSceneToAssets } from './renderEngine.ts';
import { generateScene } from './sceneEngine.ts';
import { scoreModelResponse } from './scoringEngine.ts';
import { instantiateTask } from './taskEngine.ts';
import { evaluateBatchAnswerBalance, validateTask } from './validationEngine.ts';

export interface LiveRunControlState {
  status: 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';
  totalCalls: number;
  completedCalls: number;
  errorCalls: number;
  currentModelId: string | null;
  recentEvents: Array<{
    ts: string;
    type: string;
    taskId?: string;
    modelId?: string;
    status?: string;
    latencyMs?: number;
    message: string;
  }>;
  listeners: Set<(payload: string) => void>;
}

const runControls = new Map<string, LiveRunControlState>();

export function getLiveRunState(runId: string): Omit<LiveRunControlState, 'listeners'> | null {
  const s = runControls.get(runId);
  if (!s) return null;
  return {
    status: s.status,
    totalCalls: s.totalCalls,
    completedCalls: s.completedCalls,
    errorCalls: s.errorCalls,
    currentModelId: s.currentModelId,
    recentEvents: s.recentEvents,
  };
}

export function subscribeRunEvents(runId: string, fn: (payload: string) => void): () => void {
  let state = runControls.get(runId);
  if (!state) {
    state = {
      status: 'completed',
      totalCalls: 0,
      completedCalls: 0,
      errorCalls: 0,
      currentModelId: null,
      recentEvents: [],
      listeners: new Set(),
    };
    runControls.set(runId, state);
  }
  state.listeners.add(fn);
  return () => {
    state?.listeners.delete(fn);
  };
}

function broadcastEvent(
  runId: string,
  event: {
    type: string;
    taskId?: string;
    modelId?: string;
    status?: string;
    latencyMs?: number;
    message: string;
  },
): void {
  const state = runControls.get(runId);
  if (!state) return;
  const full = { ts: new Date().toISOString(), ...event };
  state.recentEvents.unshift(full);
  if (state.recentEvents.length > 80) state.recentEvents.length = 80;
  const serialized = `data: ${JSON.stringify({
    event: full,
    progress: {
      status: state.status,
      totalCalls: state.totalCalls,
      completedCalls: state.completedCalls,
      errorCalls: state.errorCalls,
      currentModelId: state.currentModelId,
    },
  })}\n\n`;
  for (const listener of state.listeners) {
    listener(serialized);
  }
}

export function setRunControlAction(runId: string, action: 'pause' | 'resume' | 'cancel'): boolean {
  const state = runControls.get(runId);
  if (!state) return false;
  if (action === 'pause' && state.status === 'running') {
    state.status = 'paused';
    broadcastEvent(runId, { type: 'run_status', message: 'Evaluation paused by operator' });
    return true;
  }
  if (action === 'resume' && state.status === 'paused') {
    state.status = 'running';
    broadcastEvent(runId, { type: 'run_status', message: 'Evaluation resumed by operator' });
    return true;
  }
  if (action === 'cancel' && (state.status === 'running' || state.status === 'paused')) {
    state.status = 'cancelled';
    broadcastEvent(runId, { type: 'run_status', message: 'Evaluation cancelled by operator' });
    return true;
  }
  return false;
}

export function createBenchmarkRun(
  repo: SightlineRepository,
  config: BenchmarkConfig,
  customRunId?: string,
): { runId: string; manifest: RunManifest } {
  const runId = customRunId ?? deterministicId('run', config.name, config.seed, Date.now());
  const createdAt = new Date().toISOString();

  const allAdapters = getRegisteredAdapters();
  const models: ModelDescriptor[] = config.modelIds
    .map((id) => allAdapters.find((a) => a.descriptor.modelId === id)?.descriptor)
    .filter((d): d is ModelDescriptor => Boolean(d));

  for (const m of models) {
    repo.upsertModel(m);
  }

  const promptTemplateInfo = buildFairEvaluationPromptTemplate(false);

  const manifest: RunManifest = {
    runId,
    name: config.name,
    createdAt,
    seed: config.seed,
    versions: { ...ENGINE_VERSIONS },
    promptTemplate: promptTemplateInfo.promptText,
    promptHash: promptTemplateInfo.promptHash,
    config,
    models,
    disclosures: [
      'Synthetic 2D CAD warehouse scenes only; does not certify real-world industrial safety.',
      'Reference answers computed deterministically from SceneGraph & un-antialiased pixel masks.',
      'Ground truth is strictly hidden from model adapters.',
      'Expected answer type in the prompt is injected dynamically per task (boolean | integer | entity_id | abstain) via buildFairEvaluationPrompt and hashed per request.',
    ],
  };

  repo.insertRun({
    runId,
    name: config.name,
    createdAt,
    status: 'configured',
    seed: config.seed,
    generatorVersion: ENGINE_VERSIONS.generator,
    rendererVersion: ENGINE_VERSIONS.renderer,
    taskSchemaVersion: ENGINE_VERSIONS.taskSchema,
    promptVersion: ENGINE_VERSIONS.promptTemplate,
    config,
    manifest,
  });

  return { runId, manifest };
}

function saveSceneAssets(
  scene: SceneGraph,
  assetsDir: string,
): { imageUri: string; imageSha256: string; width: number; height: number } {
  mkdirSync(assetsDir, { recursive: true });
  const rendered = renderSceneToAssets(scene);
  writeFileSync(join(assetsDir, `${scene.sceneId}.png`), rendered.pngBuffer);
  writeFileSync(join(assetsDir, `${scene.sceneId}.svg`), rendered.svg, 'utf8');
  return {
    imageUri: `/assets/${scene.sceneId}.png`,
    imageSha256: rendered.imageSha256,
    width: rendered.width,
    height: rendered.height,
  };
}

export function generateRunDataset(
  repo: SightlineRepository,
  runId: string,
  assetsDir: string,
): { sceneCount: number; taskCount: number; pairCount: number } {
  const run = repo.getRun(runId);
  if (!run) throw new Error(`Run not found: ${runId}`);

  repo.clearRunGeneratedArtifacts(runId);
  const { config } = run;
  const rng = new SeededRNG(`generate:${runId}:${config.seed}`);

  const scenes: SceneGraph[] = [];
  const tasks: BenchmarkTask[] = [];
  const layouts: SceneGraph['layoutTemplate'][] = ['cross_aisle', 'bay_corridor', 'perimeter_loop'];
  const difficulties = config.difficulties.length > 0 ? config.difficulties : (['easy', 'medium', 'hard', 'expert'] as DifficultyLevel[]);
  const operators = config.challengeOperators.length > 0 ? config.challengeOperators : (['none'] as ChallengeOperator[]);

  // 1. Generate warm-up tasks (excluded from headline metrics, Section 10.1)
  for (let w = 0; w < config.warmupCount; w++) {
    const sceneSeed = config.seed + 9000 + w;
    const sceneId = deterministicId('scene', runId, 'warmup', w, sceneSeed);
    const scene = generateScene({
      sceneId,
      seed: sceneSeed,
      width: config.width,
      height: config.height,
      difficultyTarget: 'easy',
      challengeOperator: 'none',
      layoutTemplate: layouts[w % layouts.length],
    });
    const asset = saveSceneAssets(scene, assetsDir);
    repo.insertScene({
      sceneId,
      runId,
      seed: sceneSeed,
      sceneGraph: scene,
      imageUri: asset.imageUri,
      imageSha256: asset.imageSha256,
      width: asset.width,
      height: asset.height,
      renderVersion: ENGINE_VERSIONS.renderer,
      createdAt: new Date().toISOString(),
    });
    scenes.push(scene);
    const warmupTask = instantiateTask({
      runId,
      scene,
      category: 'counting',
      difficulty: 'easy',
      seedOffset: 900 + w,
    });
    warmupTask.isWarmup = true;
    repo.insertTask(warmupTask);
    tasks.push(warmupTask);
  }

  // 2. Generate balanced tasks per selected category
  const standardCategories = config.categories.filter((c) => c !== 'counterfactual');
  let globalIdx = 0;

  for (const category of standardCategories) {
    for (let i = 0; i < config.tasksPerCategory; i++) {
      globalIdx++;
      const diff = difficulties[i % difficulties.length]!;
      let op = operators[i % operators.length]!;

      // Ensure occlusion/abstention templates receive appropriate scene instrumentation
      const forcePartialOcc = category === 'occlusion' || op === 'partial_occlusion';
      const forceFullOcc = category === 'abstention';
      if (forceFullOcc) op = 'full_occlusion_unanswerable';
      else if (category === 'occlusion' && op === 'none') op = 'partial_occlusion';

      const sceneSeed = config.seed + globalIdx * 37;
      const sceneId = deterministicId('scene', runId, category, i, sceneSeed);
      const scene = generateScene({
        sceneId,
        seed: sceneSeed,
        width: config.width,
        height: config.height,
        difficultyTarget: diff,
        challengeOperator: op,
        layoutTemplate: layouts[globalIdx % layouts.length],
        // Alternate boolean states deliberately for balanced priors (Section 5.3 & 5.8)
        forceZoneIntersection: i % 2 === 0,
        forceContainment: i % 2 === 0,
        blockRoute: i % 2 === 0,
        includePartialOcclusion: forcePartialOcc,
        includeFullOcclusionTarget: forceFullOcc,
      });

      const asset = saveSceneAssets(scene, assetsDir);
      repo.insertScene({
        sceneId,
        runId,
        seed: sceneSeed,
        sceneGraph: scene,
        imageUri: asset.imageUri,
        imageSha256: asset.imageSha256,
        width: asset.width,
        height: asset.height,
        renderVersion: ENGINE_VERSIONS.renderer,
        createdAt: new Date().toISOString(),
      });
      scenes.push(scene);

      const task = instantiateTask({
        runId,
        scene,
        category,
        difficulty: diff,
        seedOffset: globalIdx,
      });
      repo.insertTask(task);
      tasks.push(task);
    }
  }

  // 3. Generate Counterfactual Pairs (Change pairs + Invariance pairs per Section 5.5)
  const cfPlan: Array<{ templateId: string; category: TaskCategory; operator: CounterfactualOperator; diff: DifficultyLevel }> = [
    { templateId: 'forklift_intersects_restricted_zone', category: 'zone_relation', operator: 'move_across_zone_boundary', diff: 'medium' },
    { templateId: 'pallet_contained_storage_zone', category: 'containment', operator: 'move_across_containment_boundary', diff: 'hard' },
    { templateId: 'loading_bay_reachable_route', category: 'route_reasoning', operator: 'toggle_route_blocker', diff: 'hard' },
    { templateId: 'nearest_worker_to_exit', category: 'spatial', operator: 'shift_nearest_candidate', diff: 'medium' },
    { templateId: 'count_visible_forklifts', category: 'counting', operator: 'occlude_target_object', diff: 'hard' },
    { templateId: 'forklift_intersects_restricted_zone', category: 'zone_relation', operator: 'recolor_floor_theme', diff: 'medium' },
    { templateId: 'nearest_worker_to_exit', category: 'spatial', operator: 'shift_irrelevant_clutter', diff: 'medium' },
    { templateId: 'loading_bay_reachable_route', category: 'route_reasoning', operator: 'recolor_floor_theme', diff: 'hard' },
    { templateId: 'pallet_contained_storage_zone', category: 'containment', operator: 'shift_irrelevant_clutter', diff: 'hard' },
  ];

  let pairCount = 0;
  for (let p = 0; p < config.counterfactualPairs; p++) {
    const spec = cfPlan[p % cfPlan.length]!;
    const sceneSeed = config.seed + 5000 + p * 43;
    const baseSceneId = deterministicId('scene', runId, 'cf_base', p, sceneSeed);

    const baseScene = generateScene({
      sceneId: baseSceneId,
      seed: sceneSeed,
      width: config.width,
      height: config.height,
      difficultyTarget: spec.diff,
      challengeOperator: spec.operator.includes('boundary') ? 'near_boundary' : 'none',
      layoutTemplate: layouts[p % layouts.length],
      forceZoneIntersection: p % 2 === 0,
      forceContainment: p % 2 === 0,
      blockRoute: p % 2 === 0,
    });

    const baseTaskRaw = instantiateTask({
      runId,
      scene: baseScene,
      category: 'counterfactual',
      difficulty: spec.diff,
      seedOffset: 5000 + p,
      preferredTemplateId: spec.templateId,
    });

    const pair = buildCounterfactualPair({
      runId,
      baseScene,
      baseTask: baseTaskRaw,
      operator: spec.operator,
      pairIndex: p,
    });

    if (!pair.valid) continue;
    pairCount++;

    const baseAsset = saveSceneAssets(pair.baseScene, assetsDir);
    repo.insertScene({
      sceneId: pair.baseScene.sceneId,
      runId,
      seed: pair.baseScene.seed,
      sceneGraph: pair.baseScene,
      imageUri: baseAsset.imageUri,
      imageSha256: baseAsset.imageSha256,
      width: baseAsset.width,
      height: baseAsset.height,
      renderVersion: ENGINE_VERSIONS.renderer,
      createdAt: new Date().toISOString(),
    });

    const modAsset = saveSceneAssets(pair.modifiedScene, assetsDir);
    repo.insertScene({
      sceneId: pair.modifiedScene.sceneId,
      runId,
      seed: pair.modifiedScene.seed,
      sceneGraph: pair.modifiedScene,
      imageUri: modAsset.imageUri,
      imageSha256: modAsset.imageSha256,
      width: modAsset.width,
      height: modAsset.height,
      renderVersion: ENGINE_VERSIONS.renderer,
      createdAt: new Date().toISOString(),
    });

    scenes.push(pair.baseScene, pair.modifiedScene);
    repo.insertTask(pair.baseTask);
    repo.insertTask(pair.modifiedTask);
    tasks.push(pair.baseTask, pair.modifiedTask);
  }

  // Keep RNG seeded usage deterministic
  void rng;
  repo.updateRunStatus(runId, 'generated');
  return { sceneCount: scenes.length, taskCount: tasks.length, pairCount };
}

export function validateRunTasks(
  repo: SightlineRepository,
  runId: string,
): {
  total: number;
  passed: number;
  warning: number;
  failed: number;
  balanceReport: ReturnType<typeof evaluateBatchAnswerBalance>;
} {
  const scenes = repo.getScenesForRun(runId);
  const sceneMap = new Map<string, StoredSceneRecord>(scenes.map((s) => [s.sceneId, s]));
  const allSceneGraphs = scenes.map((s) => s.sceneGraph);
  const tasks = repo.getTasksForRun(runId);
  const tasksById = new Map(tasks.map((t) => [t.taskId, t]));

  let passed = 0;
  let warning = 0;
  let failed = 0;

  for (const task of tasks) {
    const sceneRec = sceneMap.get(task.sceneId);
    if (!sceneRec) continue;

    let siblingScene: SceneGraph | undefined;
    let siblingTask: BenchmarkTask | undefined;
    if (task.pairId) {
      const sibling = tasks.find((t) => t.pairId === task.pairId && t.taskId !== task.taskId);
      if (sibling) {
        siblingTask = sibling;
        siblingScene = sceneMap.get(sibling.sceneId)?.sceneGraph;
      }
    }

    const report = validateTask({
      scene: sceneRec.sceneGraph,
      task,
      imageWidth: sceneRec.width,
      imageHeight: sceneRec.height,
      imageSha256: sceneRec.imageSha256,
      swapCandidateScenes: allSceneGraphs,
      pairedSiblingScene: siblingScene,
      pairedSiblingTask: siblingTask,
    });

    task.validity = report;
    tasksById.set(task.taskId, task);
    repo.updateTaskValidity(task.taskId, report);

    if (!task.isWarmup) {
      if (report.status === 'passed') passed++;
      else if (report.status === 'warning') warning++;
      else failed++;
    }
  }

  const balanceReport = evaluateBatchAnswerBalance(tasks.filter((t) => !t.isWarmup));
  repo.updateRunStatus(runId, 'validated');

  return {
    total: passed + warning + failed,
    passed,
    warning,
    failed,
    balanceReport,
  };
}

export async function evaluateRunModels(
  repo: SightlineRepository,
  runId: string,
  assetsDir: string,
): Promise<RunAnalyticsResult> {
  const run = repo.getRun(runId);
  if (!run) throw new Error(`Run not found: ${runId}`);

  repo.clearRunResponses(runId);
  repo.updateRunStatus(runId, 'running');

  const scenes = repo.getScenesForRun(runId);
  const sceneMap = new Map(scenes.map((s) => [s.sceneId, s]));
  const tasks = repo.getTasksForRun(runId).filter((t) => t.validity.status !== 'failed');

  const adapters = run.config.modelIds
    .map((id) => getAdapterById(id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  if (run.config.runTextOnlyControl && !adapters.some((a) => a.descriptor.modelId === 'sim:text-only-control')) {
    const blind = getAdapterById('sim:text-only-control');
    if (blind) {
      adapters.push(blind);
      repo.upsertModel(blind.descriptor);
      const manifest = { ...run.manifest, models: adapters.map((a) => a.descriptor) };
      repo.updateRunManifest(runId, manifest);
    }
  }

  const totalCalls = adapters.length * tasks.length;
  const control: LiveRunControlState = {
    status: 'running',
    totalCalls,
    completedCalls: 0,
    errorCalls: 0,
    currentModelId: null,
    recentEvents: [],
    listeners: runControls.get(runId)?.listeners ?? new Set(),
  };
  runControls.set(runId, control);

  broadcastEvent(runId, {
    type: 'run_started',
    message: `Starting fair evaluation: ${adapters.length} model(s) across ${tasks.length} tasks`,
  });

  // Load identical image buffers once per scene
  const imageCache = new Map<string, Buffer>();
  for (const s of scenes) {
    const p = join(assetsDir, `${s.sceneId}.png`);
    imageCache.set(s.sceneId, readFileSync(p));
  }

  const getStatus = (): LiveRunControlState['status'] => control.status;

  for (const adapter of adapters) {
    if (getStatus() === 'cancelled') break;
    control.currentModelId = adapter.descriptor.modelId;

    // Warm-up tasks run before scored tasks; scored tasks use deterministic per-model shuffle (Section 10.1)
    const warmupTasks = tasks.filter((t) => t.isWarmup);
    const scoredTasks = new SeededRNG(`eval_order:${runId}:${adapter.descriptor.modelId}`).shuffle(
      tasks.filter((t) => !t.isWarmup),
    );
    const ordered = [...warmupTasks, ...scoredTasks];

    for (const task of ordered) {
      // Honor pause/cancel cleanly
      while (getStatus() === 'paused') {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (getStatus() === 'cancelled') break;

      const sceneRec = sceneMap.get(task.sceneId);
      if (!sceneRec) continue;

      const isTextOnly = adapter.descriptor.modelId === 'sim:text-only-control';
      const imgBuffer = isTextOnly ? null : (imageCache.get(task.sceneId) ?? null);
      const { promptHash } = buildFairEvaluationPrompt(
        task.questionText,
        task.answerType,
        isTextOnly,
      );

      // STRICT FAIRNESS: Adapter input contains ZERO groundTruth or sceneGraph fields!
      const rawOut = await adapter.evaluate({
        taskId: task.taskId,
        questionText: task.questionText,
        answerType: task.answerType,
        imagePngBytes: imgBuffer,
        imageSha256: sceneRec.imageSha256,
        textOnlyMode: isTextOnly,
        temperature: run.config.temperature,
        maxTokens: run.config.maxTokens,
        imageDetail: run.config.imageDetail,
        promptTemplateVersion: ENGINE_VERSIONS.promptTemplate,
      });

      const scored = scoreModelResponse(task, rawOut);
      const responseId = deterministicId('resp', runId, task.taskId, adapter.descriptor.modelId);
      const scoreId = deterministicId('score', responseId);
      const nowIso = new Date().toISOString();

      repo.insertResponseAndScore({
        responseId,
        taskId: task.taskId,
        modelId: adapter.descriptor.modelId,
        runId,
        rawResponse: rawOut.rawText,
        normalizedAnswer: scored.normalizedAnswer,
        status: scored.status,
        latencyMs: rawOut.latencyMs,
        usage: rawOut.usage,
        requestMetadata: { ...rawOut.requestMetadata, promptHash },
        createdAt: nowIso,
        scoreId,
        isCorrect: scored.isCorrect,
        errorCategories: scored.errorCategories,
        scoringRuleVersion: scored.scoringRuleVersion,
        normalizationReason: scored.normalizationReason,
        scoredAt: nowIso,
      });

      control.completedCalls++;
      if (scored.status === 'error') control.errorCalls++;

      broadcastEvent(runId, {
        type: 'model_response',
        taskId: task.taskId,
        modelId: adapter.descriptor.modelId,
        status: scored.status,
        latencyMs: rawOut.latencyMs,
        message: `${adapter.descriptor.displayName} [${task.category}] -> ${scored.status} (${scored.normalizedAnswer ?? 'ERR'})`,
      });
    }
  }

  const currentStatus = control.status as LiveRunControlState['status'];
  if (currentStatus !== 'cancelled') {
    control.status = 'completed';
    repo.updateRunStatus(runId, 'completed');
    broadcastEvent(runId, {
      type: 'run_completed',
      message: `Evaluation finished (${control.completedCalls}/${control.totalCalls} calls)`,
    });
  } else {
    repo.updateRunStatus(runId, 'cancelled');
  }

  return getRunAnalytics(repo, runId);
}

export function getRunAnalytics(repo: SightlineRepository, runId: string): RunAnalyticsResult {
  const run = repo.getRun(runId);
  if (!run) throw new Error(`Run not found: ${runId}`);
  const scenes = repo.getScenesForRun(runId);
  const tasks = repo.getTasksForRun(runId);
  const responses = repo.getResponsesWithScoresForRun(runId);
  const sceneOps = new Map(scenes.map((s) => [s.sceneId, s.sceneGraph.challengeMetadata.operator]));

  return computeRunAnalytics({
    runId,
    tasks,
    models: run.manifest.models,
    responses,
    sceneOperatorsBySceneId: sceneOps,
    seed: run.seed,
  });
}

export async function runCompletePipeline(
  repo: SightlineRepository,
  config: BenchmarkConfig,
  assetsDir: string,
  customRunId?: string,
): Promise<{ runId: string; analytics: RunAnalyticsResult }> {
  const { runId } = createBenchmarkRun(repo, config, customRunId);
  generateRunDataset(repo, runId, assetsDir);
  validateRunTasks(repo, runId);
  const analytics = await evaluateRunModels(repo, runId, assetsDir);
  return { runId, analytics };
}

export function buildDefaultDemoConfig(seed = 20261205, name = 'Flagship Warehouse Crash-Test Run'): BenchmarkConfig {
  return {
    name,
    seed,
    width: 1024,
    height: 768,
    categories: [
      'counting',
      'spatial',
      'zone_relation',
      'containment',
      'route_reasoning',
      'comparison',
      'occlusion',
      'multi_step',
      'abstention',
    ],
    tasksPerCategory: 10, // 90 standard tasks + 24 counterfactual pairs (48 tasks) = 138 tasks (within MVP 100-200 target!)
    counterfactualPairs: 24,
    difficulties: ['easy', 'medium', 'hard', 'expert'],
    challengeOperators: ['none', 'near_boundary', 'partial_occlusion', 'high_density', 'irrelevant_clutter'],
    modelIds: ['sim:cv-spatial-alpha', 'sim:cv-counting-beta', 'sim:text-only-control'],
    temperature: 0,
    maxTokens: 120,
    imageDetail: 'high',
    warmupCount: 2,
    runTextOnlyControl: true,
  };
}

export function computeManifestReplayDiff(original: RunManifest, replayed: RunManifest): string[] {
  const diffs: string[] = [];
  if (original.versions.generator !== replayed.versions.generator) {
    diffs.push(`generatorVersion changed: ${original.versions.generator} -> ${replayed.versions.generator}`);
  }
  if (original.versions.renderer !== replayed.versions.renderer) {
    diffs.push(`rendererVersion changed: ${original.versions.renderer} -> ${replayed.versions.renderer}`);
  }
  if (original.versions.solver !== replayed.versions.solver) {
    diffs.push(`solverVersion changed: ${original.versions.solver} -> ${replayed.versions.solver}`);
  }
  if (original.promptHash !== replayed.promptHash) {
    diffs.push(`promptHash changed: ${original.promptHash.slice(0, 10)} -> ${replayed.promptHash.slice(0, 10)}`);
  }
  return diffs;
}

export function verifyImageHashMatches(assetsDir: string, sceneId: string, expectedSha256: string): boolean {
  const buf = readFileSync(join(assetsDir, `${sceneId}.png`));
  return sha256Hex(buf) === expectedSha256;
}
