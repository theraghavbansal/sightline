import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SightlineRepository } from '../db/repository.ts';
import { openSightlineDb } from '../db/schema.ts';
import { getRegisteredAdapters } from '../engines/adapters/registry.ts';
import {
  buildDefaultDemoConfig,
  createBenchmarkRun,
  evaluateRunModels,
  generateRunDataset,
  validateRunTasks,
} from '../engines/evaluationEngine.ts';
import {
  buildResultsCsv,
  buildTasksJsonl,
  scrubSecrets,
} from '../engines/exportEngine.ts';

const serverRoot = resolve(import.meta.dirname, '..', '..');
const repoRoot = resolve(serverRoot, '..', '..');

// Load .env if present (Node 24 native loadEnvFile)
for (const candidate of [join(repoRoot, '.env'), join(repoRoot, '.env.local')]) {
  if (existsSync(candidate) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(candidate);
  }
}

const adapters = getRegisteredAdapters();
const requestedModelArg = process.argv.find((a) => a.startsWith('--model='))?.slice(8);
const checkOnly = process.argv.includes('--check');
const tasksPerCatArg = Number(process.argv.find((a) => a.startsWith('--tasks='))?.slice(8) ?? 4);
const cfPairsArg = Number(process.argv.find((a) => a.startsWith('--pairs='))?.slice(8) ?? 12);
const liveConfigured = adapters.filter((a) => a.descriptor.isLiveApi && a.isConfigured());

if (liveConfigured.length === 0) {
  console.error(
    [
      'No live multimodal model API key detected in environment or .env.',
      'Set one of the following in .env before running `npm run eval:live`:',
      '  - GEMINI_API_KEY=AIza...       (evaluates gemini:gemini-3.8-flash)',
      '  - OPENROUTER_API_KEY=sk-or-... (evaluates openrouter:qwen/qwen2.5-vl-72b-instruct or --model=openrouter:qwen/qwen2.5-vl-32b-instruct:free)',
      '  - OPENAI_API_KEY=sk-...        (evaluates openai:gpt-4o-mini)',
      '  - ANTHROPIC_API_KEY=sk-ant-... (evaluates anthropic:claude-sonnet-4-20250514)',
    ].join('\n'),
  );
  process.exit(1);
}

const selected = requestedModelArg
  ? liveConfigured.filter((a) => a.descriptor.modelId === requestedModelArg)
  : [liveConfigured[0]!];

if (selected.length === 0) {
  console.error(`Requested model "${requestedModelArg}" is not configured or unknown.`);
  process.exit(1);
}

const tempDir = mkdtempSync(join(tmpdir(), 'sightline-live-'));
const db = openSightlineDb(join(tempDir, 'live.db'));
const repo = new SightlineRepository(db);
const assetsDir = join(tempDir, 'assets');
const outDir = join(repoRoot, 'sample_benchmark');
mkdirSync(outDir, { recursive: true });

let checkExitCode: number | null = null;
try {
  const cfg = buildDefaultDemoConfig(20261205, `Live Multimodal Evaluation (${selected.map((s) => s.descriptor.displayName).join(', ')})`);
  cfg.categories = checkOnly ? ['zone_relation'] : cfg.categories;
  cfg.tasksPerCategory = checkOnly ? 1 : tasksPerCatArg;
  cfg.counterfactualPairs = checkOnly ? 0 : cfPairsArg;
  cfg.warmupCount = checkOnly ? 0 : 1;
  cfg.runTextOnlyControl = false; // Keep live report strictly separated from synthetic controls
  cfg.modelIds = selected.map((s) => s.descriptor.modelId);

  const { runId, manifest } = createBenchmarkRun(repo, cfg, 'run_live_vlm_eval');
  console.log(`Created ${checkOnly ? '1-task pre-flight check' : 'live evaluation run'} ${runId} for: ${cfg.modelIds.join(', ')}`);

  const gen = generateRunDataset(repo, runId, assetsDir);
  const val = validateRunTasks(repo, runId);
  const usable = val.passed + val.warning;
  console.log(`Generated ${gen.sceneCount} scenes, validated ${usable} usable tasks (${val.passed} passed, ${val.warning} warnings, ${val.failed} rejected).`);
  console.log('Calling live multimodal API adapter(s)...');

  const analytics = await evaluateRunModels(repo, runId, assetsDir);
  if (checkOnly) {
    const m = analytics.models[0]!;
    const resps = repo.getResponsesWithScoresForRun(runId);
    console.log('Pre-flight API key check result:', {
      model: m.model.exactModelIdentifier,
      provider: m.model.provider,
      apiErrors: m.apiErrorCount,
      validScored: m.validScoredCount,
      sampleRawResponse: resps[0]?.rawResponse,
      sampleStatus: resps[0]?.status,
      latencyMs: resps[0]?.latencyMs,
    });
    checkExitCode = m.apiErrorCount > 0 ? 1 : 0;
  } else {
  const scenes = repo.getScenesForRun(runId);
  const tasks = repo.getTasksForRun(runId);
  const responses = repo.getResponsesWithScoresForRun(runId);

  writeFileSync(join(outDir, 'live_manifest.json'), scrubSecrets(JSON.stringify(manifest, null, 2)), 'utf8');
  writeFileSync(join(outDir, 'live_analytics_summary.json'), scrubSecrets(JSON.stringify(analytics, null, 2)), 'utf8');
  writeFileSync(join(outDir, 'live_results.csv'), buildResultsCsv(analytics), 'utf8');
  writeFileSync(
    join(outDir, 'live_tasks.jsonl'),
    buildTasksJsonl(tasks, scenes.map((s) => s.sceneGraph), responses, true),
    'utf8',
  );

  // Build standalone Markdown live evaluation report with concrete successes & failures
  const m = analytics.models[0]!;
  const formatTraceLine = (r: (typeof responses)[number]) => {
    const t = tasks.find((tk) => tk.taskId === r.taskId);
    const gt = t?.groundTruth.shouldAbstain ? 'ABSTAIN' : String(t?.groundTruth.value);
    return [
      `- **Task \`${r.taskId}\` (${t?.category}, ${t?.difficulty})**:`,
      `  - Question: *${t?.questionText}*`,
      `  - Ground-Truth Answer: \`${gt}\` (solver: \`${t?.groundTruth.solverName}\`)`,
      `  - Model Raw Response: \`${scrubSecrets(r.rawResponse)}\` (normalized=\`${r.normalizedAnswer ?? 'null'}\`, status=\`${r.status}\`, latency=\`${r.latencyMs}ms\`, tags=\`${r.errorCategories.join(', ') || 'none'}\`)`,
    ].join('\n');
  };
  const successes = responses
    .filter((r) => r.isCorrect && r.status !== 'error')
    .slice(0, 3)
    .map(formatTraceLine);
  const failures = responses
    .filter((r) => !r.isCorrect && r.status !== 'error')
    .slice(0, 4)
    .map(formatTraceLine);

  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const reportMd = [
    `# SIGHTLINE Live Multimodal Model Evaluation Report`,
    '',
    `- **Model Identifier:** \`${m.model.exactModelIdentifier}\` (\`${m.model.provider}\` / OpenRouter)`,
    `- **Run ID:** \`${runId}\` (Seed: \`${manifest.seed}\`, Parameterized Prompt Template Hash: \`${manifest.promptHash.slice(0, 16)}...\`; per-task \`answerType\` is injected dynamically per request)`,
    `- **Valid Scored Tasks:** \`${m.validScoredCount}\` (Attempted: \`${m.attemptedCount}\`, API Errors excluded from denominator: \`${m.apiErrorCount}\`, Invalid JSON/Alias: \`${m.invalidCount}\`)`,
    `- **Overall Accuracy:** **${pct(m.accuracy.proportion)}** (\`${m.accuracy.count}/${m.accuracy.total}\`), 95% Wilson CI \`[${pct(m.accuracy.lower95)}, ${pct(m.accuracy.upper95)}]\``,
    `- **Counterfactual Sensitivity:** **${pct(m.counterfactualSensitivity.proportion)}** (\`${m.counterfactualSensitivity.count}/${m.counterfactualSensitivity.total}\`)`,
    `- **Invariance:** **${pct(m.invariance.proportion)}** (\`${m.invariance.count}/${m.invariance.total}\`)`,
    `- **Abstention Precision / Recall:** \`${pct(m.abstentionPrecision.proportion)}\` / \`${pct(m.abstentionRecall.proportion)}\``,
    `- **Mean / P95 Latency:** \`${m.latencyMs.mean} ms\` / \`${m.latencyMs.p95} ms\``,
    '',
    '## Category Accuracy',
    '| Category | k / n | Accuracy | 95% Wilson CI |',
    '|---|---|---|---|',
    ...Object.entries(m.byCategory).map(
      ([cat, s]) => `| \`${cat}\` | ${s.count}/${s.total} | ${pct(s.proportion)} | [${pct(s.lower95)}, ${pct(s.upper95)}] |`,
    ),
    '',
    '## Concrete Successful API Responses (Ground Truth vs. Model)',
    ...(successes.length > 0 ? successes : ['- No correct predictions recorded in this slice.']),
    '',
    '## Concrete Failure Examples (Observed From Live Model)',
    ...(failures.length > 0 ? failures : ['- No incorrect non-error predictions recorded in this slice.']),
    '',
    '## Disclosures',
    '- Live API results are strictly separated from synthetic baseline runs (`sim:cv-spatial-alpha`, `sim:cv-counting-beta`, `sim:text-only-control`).',
    '- API errors are excluded from the accuracy denominator and reported independently above.',
  ].join('\n');

  writeFileSync(join(outDir, 'live_eval_report.md'), scrubSecrets(reportMd), 'utf8');
  console.log(`\nLive evaluation complete!`);
  console.log(`  Accuracy: ${pct(m.accuracy.proportion)} (${m.accuracy.count}/${m.accuracy.total}), CF Sens: ${pct(m.counterfactualSensitivity.proportion)}, Inv: ${pct(m.invariance.proportion)}, Mean Latency: ${m.latencyMs.mean}ms, API Errors: ${m.apiErrorCount}`);
  console.log(`  Saved artifacts to sample_benchmark/live_eval_report.md and sample_benchmark/live_*.{json,jsonl,csv}`);
  }
} finally {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
}
if (checkExitCode !== null && checkExitCode !== 0) {
  process.exitCode = checkExitCode;
}
