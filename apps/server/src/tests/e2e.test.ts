import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SightlineRepository } from '../db/repository.ts';
import { openSightlineDb } from '../db/schema.ts';
import {
  buildDefaultDemoConfig,
  createBenchmarkRun,
  evaluateRunModels,
  generateRunDataset,
  validateRunTasks,
} from '../engines/evaluationEngine.ts';
import {
  buildExportZipBundle,
  buildResultsCsv,
  buildTasksJsonl,
  verifyExportBundle,
} from '../engines/exportEngine.ts';

test('9.4 Full End-to-End Acceptance Test (>=20 scenes, validation, 2+ adapters, scoring, export & re-import verification)', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'sightline-e2e-'));
  const db = openSightlineDb(join(tempDir, 'test.db'));
  const repo = new SightlineRepository(db);
  const assetsDir = join(tempDir, 'assets');

  try {
    // 1. Create run with fixed seed & configuration
    const config = buildDefaultDemoConfig(202699, 'E2E Acceptance Test');
    config.tasksPerCategory = 2; // 18 standard tasks + 10 counterfactual pairs (20 tasks) = 38 scored tasks across >= 20 scenes
    config.counterfactualPairs = 10;
    const { runId, manifest } = createBenchmarkRun(repo, config);
    assert.ok(manifest.promptHash.length === 64);

    // 2. Generate >= 20 scenes & task set
    const gen = generateRunDataset(repo, runId, assetsDir);
    assert.ok(gen.sceneCount >= 20, `Expected >=20 scenes, got ${gen.sceneCount}`);
    assert.ok(gen.pairCount >= 8, `Expected >=8 counterfactual pairs, got ${gen.pairCount}`);

    // 3. Verify every task has scene, image, question, solver & reference answer
    const scenes = repo.getScenesForRun(runId);
    const tasks = repo.getTasksForRun(runId);
    assert.equal(tasks.length, gen.taskCount);
    for (const t of tasks) {
      assert.ok(t.questionText.length > 10);
      assert.ok(t.program.solver.length > 0);
      assert.ok(t.groundTruth.solverVersion.length > 0);
    }

    // 4. Run validation & inspect checks
    const val = validateRunTasks(repo, runId);
    assert.ok(val.passed + val.warning >= 30);

    // 5 & 6. Evaluate multiple adapters on identical valid task IDs and verify sample counts + Wilson CIs
    const analytics = await evaluateRunModels(repo, runId, assetsDir);
    assert.equal(analytics.models.length, 3);
    assert.ok(analytics.pairedComparisons.length >= 1);
    for (const m of analytics.models) {
      assert.equal(m.validScoredCount, analytics.validTasks);
      assert.ok(m.accuracy.lower95 <= m.accuracy.proportion && m.accuracy.proportion <= m.accuracy.upper95);
      assert.ok(m.counterfactualSensitivity.total >= 3);
      assert.ok(m.invariance.total >= 3);
    }

    // 7. Inspect failed task + evidence
    const responses = repo.getResponsesWithScoresForRun(runId);
    const failedResp = responses.find((r) => !r.isCorrect);
    assert.ok(failedResp, 'Expected at least one inspectable model failure');
    assert.ok(failedResp.errorCategories.length >= 1);

    // 8. Export JSONL, CSV, and ZIP bundle -> re-import and verify every image SHA-256 & solver answer
    const jsonl = buildTasksJsonl(tasks, scenes.map((s) => s.sceneGraph), responses, true);
    assert.ok(jsonl.trim().split('\n').length === tasks.length);
    const csv = buildResultsCsv(analytics);
    assert.ok(csv.includes('wilson_ci95_low'));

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
    assert.equal(audit.valid, true, `Export bundle audit failed: ${JSON.stringify(audit)}`);
    assert.equal(audit.verifiedImages, scenes.length);
    assert.equal(audit.solverReverificationPasses, tasks.length);
    assert.equal(audit.solverReverificationFailures.length, 0);
  } finally {
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
