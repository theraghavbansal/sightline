import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SightlineRepository } from '../db/repository.ts';
import { openSightlineDb } from '../db/schema.ts';
import {
  buildDefaultDemoConfig,
  getRunAnalytics,
  runCompletePipeline,
} from '../engines/evaluationEngine.ts';
import {
  buildResultsCsv,
  buildTasksJsonl,
  scrubSecrets,
} from '../engines/exportEngine.ts';
import { evaluateBatchAnswerBalance } from '../engines/validationEngine.ts';

const serverRoot = resolve(import.meta.dirname, '..', '..');
const repoRoot = resolve(serverRoot, '..', '..');
const dbPath = process.env.SIGHTLINE_DB_PATH ?? join(serverRoot, 'data', 'sightline.db');
const assetsDir = process.env.SIGHTLINE_ASSETS_DIR ?? join(serverRoot, 'data', 'assets');
const outDir = join(repoRoot, 'sample_benchmark');
const examplesDir = join(outDir, 'selected_examples');

mkdirSync(examplesDir, { recursive: true });

const db = openSightlineDb(dbPath);
const repo = new SightlineRepository(db);

const runId = 'run_demo_flagship_01';
if (!repo.getRun(runId)) {
  const cfg = buildDefaultDemoConfig(20261205, 'Flagship Warehouse Crash-Test Run');
  await runCompletePipeline(repo, cfg, assetsDir, runId);
}

const run = repo.getRun(runId)!;
const scenes = repo.getScenesForRun(runId);
const sceneMap = new Map(scenes.map((s) => [s.sceneId, s]));
const tasks = repo.getTasksForRun(runId);
const responses = repo.getResponsesWithScoresForRun(runId);
const analytics = getRunAnalytics(repo, runId);

const respByTask = new Map<string, typeof responses>();
for (const r of responses) {
  const arr = respByTask.get(r.taskId) ?? [];
  arr.push(r);
  respByTask.set(r.taskId, arr);
}

// 1. Core machine-readable exports
writeFileSync(join(outDir, 'manifest.json'), scrubSecrets(JSON.stringify(run.manifest, null, 2)), 'utf8');
writeFileSync(join(outDir, 'analytics_summary.json'), scrubSecrets(JSON.stringify(analytics, null, 2)), 'utf8');
writeFileSync(join(outDir, 'results.csv'), buildResultsCsv(analytics), 'utf8');
writeFileSync(
  join(outDir, 'tasks.jsonl'),
  buildTasksJsonl(tasks, scenes.map((s) => s.sceneGraph), responses, true),
  'utf8',
);

const responsesJsonl = responses
  .map((r) =>
    JSON.stringify({
      response_id: r.responseId,
      task_id: r.taskId,
      model_id: r.modelId,
      normalized_answer: r.normalizedAnswer,
      status: r.status,
      is_correct: r.isCorrect,
      error_categories: r.errorCategories,
      latency_ms: r.latencyMs,
      raw_response: r.rawResponse,
    }),
  )
  .join('\n');
writeFileSync(join(outDir, 'responses.jsonl'), scrubSecrets(responsesJsonl + '\n'), 'utf8');

// 2. Validation evidence summary (passed, warning, rejected tasks + answer balance)
const scoredTasks = tasks.filter((t) => !t.isWarmup);
const rejectedTasks = scoredTasks.filter((t) => t.validity.status === 'failed');
const warningTasks = scoredTasks.filter((t) => t.validity.status === 'warning');
const passedTasks = scoredTasks.filter((t) => t.validity.status === 'passed');
const balanceReport = evaluateBatchAnswerBalance(scoredTasks);

const validationSummary = {
  runId,
  seed: run.seed,
  totalGeneratedTasksExcludingWarmup: scoredTasks.length,
  passedCount: passedTasks.length,
  warningCount: warningTasks.length,
  rejectedCount: rejectedTasks.length,
  balanceReport,
  rejectedExamples: rejectedTasks.map((t) => ({
    taskId: t.taskId,
    sceneId: t.sceneId,
    category: t.category,
    difficulty: t.difficulty,
    questionText: t.questionText,
    reasons: t.validity.reasons,
    checks: t.validity.checks,
  })),
};
writeFileSync(
  join(outDir, 'validation_summary.json'),
  scrubSecrets(JSON.stringify(validationSummary, null, 2)),
  'utf8',
);

// 3. Curate representative visual examples with PNG + SVG + SceneGraph JSON + Solver & Model trace
function saveExample(slug: string, task: (typeof tasks)[number]) {
  const sceneRec = sceneMap.get(task.sceneId);
  if (!sceneRec) return null;
  const pngSrc = join(assetsDir, `${sceneRec.sceneId}.png`);
  const svgSrc = join(assetsDir, `${sceneRec.sceneId}.svg`);
  const pngName = `${slug}.png`;
  const svgName = `${slug}.svg`;
  if (existsSync(pngSrc)) copyFileSync(pngSrc, join(examplesDir, pngName));
  if (existsSync(svgSrc)) copyFileSync(svgSrc, join(examplesDir, svgName));

  const taskResps = respByTask.get(task.taskId) ?? [];
  const bundle = {
    exampleSlug: slug,
    taskId: task.taskId,
    sceneId: task.sceneId,
    imageFile: pngName,
    imageSha256: sceneRec.imageSha256,
    category: task.category,
    difficulty: task.difficulty,
    questionText: task.questionText,
    answerType: task.answerType,
    pairId: task.pairId,
    pairRole: task.pairRole,
    sceneDiff: task.sceneDiff ?? null,
    program: task.program,
    referenceGroundTruth: task.groundTruth,
    validity: task.validity,
    modelResponses: taskResps.map((r) => ({
      modelId: r.modelId,
      normalizedAnswer: r.normalizedAnswer,
      status: r.status,
      isCorrect: r.isCorrect,
      errorCategories: r.errorCategories,
      latencyMs: r.latencyMs,
      rawResponse: r.rawResponse,
    })),
  };

  writeFileSync(
    join(examplesDir, `${slug}_trace.json`),
    scrubSecrets(JSON.stringify(bundle, null, 2)),
    'utf8',
  );
  writeFileSync(
    join(examplesDir, `${slug}_scene.json`),
    scrubSecrets(JSON.stringify(sceneRec.sceneGraph, null, 2)),
    'utf8',
  );
  return bundle;
}

// Find counterfactual change pair where Alpha succeeded on base and Beta failed or Alpha flipped while Beta didn't
const validScored = scoredTasks.filter((t) => t.validity.status !== 'failed');
const changeBaseTask =
  validScored.find((t) => {
    if (t.pairRole !== 'base' || t.sceneDiff?.pairType !== 'change') return false;
    const sibling = validScored.find((s) => s.pairId === t.pairId && s.taskId !== t.taskId);
    if (!sibling) return false;
    const rAlphaMod = (respByTask.get(sibling.taskId) ?? []).find((r) => r.modelId === 'sim:cv-spatial-alpha');
    const rBetaMod = (respByTask.get(sibling.taskId) ?? []).find((r) => r.modelId === 'sim:cv-counting-beta');
    return rAlphaMod?.isCorrect && rBetaMod && !rBetaMod.isCorrect;
  }) ??
  validScored.find((t) => t.pairRole === 'base' && t.sceneDiff?.pairType === 'change');

const changeSiblingTask = changeBaseTask
  ? validScored.find((s) => s.pairId === changeBaseTask.pairId && s.taskId !== changeBaseTask.taskId)
  : undefined;

const invariantBaseTask = validScored.find((t) => t.pairRole === 'base' && t.sceneDiff?.pairType === 'invariant');
const invariantSiblingTask = invariantBaseTask
  ? validScored.find((s) => s.pairId === invariantBaseTask.pairId && s.taskId !== invariantBaseTask.taskId)
  : undefined;

const occlusionFailTask =
  validScored.find(
    (t) =>
      t.category === 'occlusion' &&
      (respByTask.get(t.taskId) ?? []).some((r) => r.modelId === 'sim:cv-spatial-alpha' && !r.isCorrect),
  ) ?? validScored.find((t) => t.category === 'occlusion');

const multiStepTask =
  validScored.find(
    (t) =>
      t.category === 'multi_step' &&
      (respByTask.get(t.taskId) ?? []).some((r) => r.modelId === 'sim:cv-counting-beta' && !r.isCorrect),
  ) ?? validScored.find((t) => t.category === 'multi_step');

const abstentionTask =
  validScored.find(
    (t) =>
      t.category === 'abstention' &&
      (respByTask.get(t.taskId) ?? []).some((r) => r.modelId === 'sim:cv-counting-beta' && !r.isCorrect),
  ) ?? validScored.find((t) => t.category === 'abstention');

const rejectedTask = rejectedTasks[0];

const manifestOfExamples = {
  cfChangeBase: changeBaseTask ? saveExample('01_cf_change_base', changeBaseTask) : null,
  cfChangeModified: changeSiblingTask ? saveExample('02_cf_change_modified', changeSiblingTask) : null,
  cfInvariantBase: invariantBaseTask ? saveExample('03_cf_invariant_base', invariantBaseTask) : null,
  cfInvariantModified: invariantSiblingTask ? saveExample('04_cf_invariant_modified', invariantSiblingTask) : null,
  partialOcclusion: occlusionFailTask ? saveExample('05_partial_occlusion', occlusionFailTask) : null,
  multiStepRoute: multiStepTask ? saveExample('06_multistep_route', multiStepTask) : null,
  abstentionProbe: abstentionTask ? saveExample('07_abstention_hidden_target', abstentionTask) : null,
  rejectedInvalidTie: rejectedTask ? saveExample('08_rejected_invalid_tie', rejectedTask) : null,
};

writeFileSync(
  join(examplesDir, 'examples_index.json'),
  scrubSecrets(JSON.stringify(manifestOfExamples, null, 2)),
  'utf8',
);

console.log('Generated sample_benchmark successfully:');
console.log(JSON.stringify({
  totalTasks: scoredTasks.length,
  passed: passedTasks.length,
  warning: warningTasks.length,
  rejected: rejectedTasks.length,
  examples: Object.fromEntries(Object.entries(manifestOfExamples).map(([k, v]) => [k, v?.taskId ?? null])),
}, null, 2));

db.close();
