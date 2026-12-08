import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCounterfactualPair } from '../engines/counterfactualEngine.ts';
import { renderSceneToAssets } from '../engines/renderEngine.ts';
import { generateScene } from '../engines/sceneEngine.ts';
import { instantiateTask } from '../engines/taskEngine.ts';
import { buildGeminiGenerationConfig, extractGeminiCandidateText } from '../engines/adapters/gemini.ts';
import { getAdapterById, getRegisteredAdapters } from '../engines/adapters/registry.ts';
import { evaluateBatchAnswerBalance, validateTask } from '../engines/validationEngine.ts';
import { isAllowedCorsOrigin, isLoopbackAddress } from '../security.ts';

test('9.3.5 Security helpers: strict loopback & CORS allowlist enforce origin isolation', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('0.0.0.0'), false);
  assert.equal(isAllowedCorsOrigin('http://localhost:5173'), true);
  assert.equal(isAllowedCorsOrigin('http://127.0.0.1:3001'), true);
  assert.equal(isAllowedCorsOrigin('https://evil-attacker.example.com'), false);
});

test('9.3.1 Counterfactual change pair alters ground truth and passes diff purity', () => {
  const baseScene = generateScene({
    sceneId: 'cf_val_base',
    seed: 4242,
    forceZoneIntersection: true,
    challengeOperator: 'near_boundary',
  });
  const baseTask = instantiateTask({
    runId: 'test_run',
    scene: baseScene,
    category: 'counterfactual',
    difficulty: 'medium',
    seedOffset: 1,
    preferredTemplateId: 'forklift_intersects_restricted_zone',
  });

  const pair = buildCounterfactualPair({
    runId: 'test_run',
    baseScene,
    baseTask,
    operator: 'move_across_zone_boundary',
    pairIndex: 0,
  });

  assert.equal(pair.valid, true);
  assert.notEqual(pair.baseTask.groundTruth.value, pair.modifiedTask.groundTruth.value);
  assert.equal(pair.diff.pairType, 'change');
  assert.equal(pair.diff.targetObjectId, 'forklift_A');

  const assetsMod = renderSceneToAssets(pair.modifiedScene);
  const validation = validateTask({
    scene: pair.modifiedScene,
    task: pair.modifiedTask,
    imageWidth: assetsMod.width,
    imageHeight: assetsMod.height,
    imageSha256: assetsMod.imageSha256,
    swapCandidateScenes: [pair.baseScene],
    pairedSiblingScene: pair.baseScene,
    pairedSiblingTask: pair.baseTask,
  });

  assert.equal(validation.status, 'passed');
  assert.equal(validation.counterfactualPurityPassed, true);
  assert.equal(validation.imageSwapPassed, true);
});

test('9.3.2 Counterfactual invariance pair preserves ground truth across irrelevant palette change', () => {
  const baseScene = generateScene({ sceneId: 'inv_base', seed: 9191, forceZoneIntersection: false });
  const baseTask = instantiateTask({
    runId: 'test_run',
    scene: baseScene,
    category: 'counterfactual',
    difficulty: 'medium',
    seedOffset: 2,
    preferredTemplateId: 'forklift_intersects_restricted_zone',
  });

  const pair = buildCounterfactualPair({
    runId: 'test_run',
    baseScene,
    baseTask,
    operator: 'recolor_floor_theme',
    pairIndex: 1,
  });

  assert.equal(pair.valid, true);
  assert.equal(pair.baseTask.groundTruth.value, pair.modifiedTask.groundTruth.value);
  assert.equal(pair.diff.pairType, 'invariant');
});

test('9.3.3 Ambiguous ties are flagged as failed validity and excluded', () => {
  const scene = generateScene({ sceneId: 'tie_val', seed: 3030 });
  const task = instantiateTask({
    runId: 'test_run',
    scene,
    category: 'spatial',
    difficulty: 'medium',
    seedOffset: 3,
  });
  // Inject tie flag as if two candidates were equidistant
  task.groundTruth.tieDetected = true;
  task.groundTruth.tieMarginPx = 2.0;

  const assets = renderSceneToAssets(scene);
  const validation = validateTask({
    scene,
    task,
    imageWidth: assets.width,
    imageHeight: assets.height,
    imageSha256: assets.imageSha256,
    swapCandidateScenes: [scene],
  });

  assert.equal(validation.status, 'failed');
  assert.ok(validation.reasons.includes('ambiguous_geometric_tie'));
  const imgCheck = validation.checks.find((c) => c.name === 'image_required');
  assert.ok(imgCheck);
  assert.equal(imgCheck.status, 'not_tested');
  assert.equal(imgCheck.passed, false);
});

test('9.3.4 Text-only answer prior balance check detects skew vs balanced batch', () => {
  const tasks = [];
  for (let i = 0; i < 8; i++) {
    const s = generateScene({ sceneId: `bal_${i}`, seed: 600 + i, forceZoneIntersection: i % 2 === 0 });
    tasks.push(
      instantiateTask({
        runId: 'bal_run',
        scene: s,
        category: 'zone_relation',
        difficulty: 'medium',
        seedOffset: i,
      }),
    );
  }
  const balanced = evaluateBatchAnswerBalance(tasks);
  assert.equal(balanced.balanced, true);
  assert.ok(balanced.majorityClassBaseline <= 0.65);
});

test('Gemini adapter registry & Gemini 3.x thinkingConfig/extraction support current models', () => {
  const registered = getRegisteredAdapters().map((a) => a.descriptor.modelId);
  assert.ok(registered.includes('gemini:gemini-3.8-flash'));
  assert.ok(registered.includes('gemini:gemini-3.5-flash-lite'));
  assert.ok(!registered.includes('gemini:gemini-2.5-flash'));
  assert.ok(!registered.includes('gemini:gemini-2.5-pro'));

  assert.equal(getAdapterById('gemini:gemini-3.8-flash')?.descriptor.exactModelIdentifier, 'gemini-3.8-flash');
  assert.equal(
    getAdapterById('gemini:gemini-3.1-pro-preview')?.descriptor.exactModelIdentifier,
    'gemini-3.1-pro-preview',
  );

  const flash38 = buildGeminiGenerationConfig('gemini-3.8-flash', { temperature: 0, maxTokens: 120 });
  assert.deepEqual(flash38.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(flash38.maxOutputTokens, 512);

  const lite35 = buildGeminiGenerationConfig('gemini-3.5-flash-lite', { temperature: 0, maxTokens: 120 });
  assert.deepEqual(lite35.thinkingConfig, { thinkingLevel: 'minimal' });
  assert.equal(lite35.maxOutputTokens, 256);

  const extracted = extractGeminiCandidateText({
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: 'Internal reasoning draft...' },
            { text: '{"answer": true, "abstained": false}' },
          ],
        },
      },
    ],
  });
  assert.equal(extracted, '{"answer": true, "abstained": false}');
});
