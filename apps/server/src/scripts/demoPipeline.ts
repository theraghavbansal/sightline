import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SightlineRepository } from '../db/repository.ts';
import { openSightlineDb } from '../db/schema.ts';
import {
  buildDefaultDemoConfig,
  createBenchmarkRun,
  evaluateRunModels,
  generateRunDataset,
  validateRunTasks,
} from '../engines/evaluationEngine.ts';
import { buildExportZipBundle, verifyExportBundle } from '../engines/exportEngine.ts';

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

console.log('\n==============================================================');
console.log('  SIGHTLINE — Visual Intelligence Crash-Test Lab (Live Demo)  ');
console.log('==============================================================\n');

const tempDir = mkdtempSync(join(tmpdir(), 'sightline-demo-'));
const db = openSightlineDb(join(tempDir, 'demo.db'));
const repo = new SightlineRepository(db);
const assetsDir = join(tempDir, 'assets');

try {
  // Stage 1: Configure Run
  const config = buildDefaultDemoConfig(20261205, 'Hack2skill Live Demo Run');
  config.tasksPerCategory = 3; // 27 standard + 12 counterfactual pairs (24 tasks) = 51 scored tasks (~8s)
  config.counterfactualPairs = 12;
  const { runId, manifest } = createBenchmarkRun(repo, config);
  console.log(`[1/5 CONFIGURE] Run ID: ${runId}`);
  console.log(`    Seed: ${manifest.seed} | Prompt SHA-256: ${manifest.promptHash.slice(0, 16)}...`);

  // Stage 2: Scene & Question Generation + Deterministic Ground Truth
  const gen = generateRunDataset(repo, runId, assetsDir);
  console.log(`\n[2/5 SCENE & TASK GENERATION]`);
  console.log(`    Generated ${gen.sceneCount} warehouse CAD scenes (PNG + SVG + un-antialiased pixel masks)`);
  console.log(`    Instantiated ${gen.taskCount} tasks across 10 reasoning families (${gen.pairCount} counterfactual pairs)`);

  // Stage 3: Validation & Visual-Dependence Checks
  const val = validateRunTasks(repo, runId);
  console.log(`\n[3/5 VALIDATION & VISUAL-DEPENDENCE AUDIT]`);
  console.log(`    Passed: ${val.passed} | Warnings: ${val.warning} | Rejected (excluded): ${val.failed}`);
  console.log(`    Answer distribution balanced: ${val.balanceReport.balanced} (majority baseline: ${pct(val.balanceReport.majorityClassBaseline)})`);

  // Stage 4: Fair Multimodal Model Evaluation
  console.log(`\n[4/5 MODEL EVALUATION (Blind PNG + Prompt Hash, GT Hidden)]`);
  const analytics = await evaluateRunModels(repo, runId, assetsDir);

  // Stage 5: Results, Counterfactual Diff Proof & Bundle Verification
  console.log(`\n[5/5 RESULTS & COUNTERFACTUAL PROOF]`);
  for (const m of analytics.models) {
    console.log(
      `    • ${m.model.displayName.padEnd(40)} Acc=${pct(m.accuracy.proportion)} (${m.accuracy.count}/${m.accuracy.total}) ` +
        `95% CI [${pct(m.accuracy.lower95)}, ${pct(m.accuracy.upper95)}] | ` +
        `CF Sens=${pct(m.counterfactualSensitivity.proportion)} (${m.counterfactualSensitivity.count}/${m.counterfactualSensitivity.total}) | ` +
        `Inv=${pct(m.invariance.proportion)} (${m.invariance.count}/${m.invariance.total})`,
    );
  }

  // Highlight one real counterfactual pair trace
  const tasks = repo.getTasksForRun(runId);
  const responses = repo.getResponsesWithScoresForRun(runId);
  const cfBase = tasks.find((t) => t.pairRole === 'base' && t.sceneDiff?.pairType === 'change' && t.validity.status !== 'failed');
  const cfMod = cfBase ? tasks.find((t) => t.pairId === cfBase.pairId && t.taskId !== cfBase.taskId) : undefined;
  if (cfBase && cfMod) {
    console.log(`\n    Counterfactual Pair Proof (${cfBase.pairId}):`);
    console.log(`      Question: ${cfBase.questionText}`);
    console.log(`      Edit:     ${cfBase.sceneDiff?.summary}`);
    console.log(`      Ref GT:   Base=${String(cfBase.groundTruth.value)}  -->  Modified=${String(cfMod.groundTruth.value)}`);
    for (const m of analytics.models) {
      const rb = responses.find((r) => r.taskId === cfBase.taskId && r.modelId === m.model.modelId);
      const rm = responses.find((r) => r.taskId === cfMod.taskId && r.modelId === m.model.modelId);
      console.log(
        `      ${m.model.modelId.padEnd(24)}: Base=${rb?.normalizedAnswer} (${rb?.status}) --> Modified=${rm?.normalizedAnswer} (${rm?.status})`,
      );
    }
  }

  // Export & SHA-256 re-verify ZIP bundle
  const scenes = repo.getScenesForRun(runId);
  const zipBuf = await buildExportZipBundle({
    manifest,
    scenes: scenes.map((s) => ({ ...s.sceneGraph, imageUri: s.imageUri, imageSha256: s.imageSha256 })),
    tasks,
    responses,
    analytics,
    assetsDir,
    includeImages: true,
    includeRawResponses: true,
  });
  const audit = await verifyExportBundle(zipBuf);
  console.log(
    `\n    Reproducibility ZIP Audit: valid=${audit.valid} | ${audit.verifiedImages}/${audit.sceneCount} SHA-256 images verified | ` +
      `${audit.solverReverificationPasses}/${audit.taskCount} solver proofs re-verified.`,
  );
  console.log('\nDemo complete. Start the full interactive UI anytime with: npm run dev\n');
} finally {
  db.close();
  rmSync(tempDir, { recursive: true, force: true });
}
