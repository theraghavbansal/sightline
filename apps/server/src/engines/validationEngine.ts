import {
  type BenchmarkTask,
  type SceneGraph,
  type ValidityCheckItem,
  type ValidityReport,
} from '../types/domain.ts';
import { isInsideCanvas, minDistanceBetweenPolygons } from './geometry.ts';
import { solveProgram } from './groundTruthEngine.ts';

export interface TaskValidationContext {
  scene: SceneGraph;
  task: BenchmarkTask;
  imageWidth: number;
  imageHeight: number;
  imageSha256: string;
  swapCandidateScenes: readonly SceneGraph[];
  pairedSiblingScene?: SceneGraph;
  pairedSiblingTask?: BenchmarkTask;
}

/**
 * Validates every generated task against PRD Section 5.8 and 9.3:
 * - Scene consistency (bounds, unique IDs, non-intentional collisions)
 * - Unambiguous ground truth (tie margins & boundary semantics)
 * - Visual dependence (image-swap check demonstrates answer changes on alternate scene)
 * - Counterfactual diff purity (when task belongs to a pair)
 * - Render metadata correspondence
 */
export function validateTask(ctx: TaskValidationContext): ValidityReport {
  const checks: ValidityCheckItem[] = [];
  const reasons: string[] = [];

  // 1. Scene consistency: unique IDs, canvas bounds, unintended overlaps
  const ids = ctx.scene.objects.map((o) => o.id);
  const uniqueIds = new Set(ids);
  const hasDuplicateIds = uniqueIds.size !== ids.length;
  const { width, height } = ctx.scene.coordinateSystem;
  const outOfBounds = ctx.scene.objects.filter(
    (o) => o.type !== 'exit' && !isInsideCanvas(o.polygon, width, height, 4),
  );

  const intentionalSet = new Set(
    ctx.scene.intentionalOverlaps.map((ov) => `${ov.foregroundId}::${ov.backgroundId}`),
  );
  let unintendedCollision = false;
  for (let i = 0; i < ctx.scene.objects.length; i++) {
    for (let j = i + 1; j < ctx.scene.objects.length; j++) {
      const a = ctx.scene.objects[i]!;
      const b = ctx.scene.objects[j]!;
      const isIntentional =
        intentionalSet.has(`${a.id}::${b.id}`) || intentionalSet.has(`${b.id}::${a.id}`);
      if (isIntentional) continue;
      // Barriers are allowed to sit inside aisles; non-intentional objects must not overlap substantially
      if (minDistanceBetweenPolygons(a.polygon, b.polygon) < 0.5) {
        unintendedCollision = true;
      }
    }
  }

  const sceneConsistent = !hasDuplicateIds && outOfBounds.length === 0 && !unintendedCollision;
  checks.push({
    name: 'scene_consistency',
    status: sceneConsistent ? 'passed' : 'failed',
    passed: sceneConsistent,
    severity: sceneConsistent ? 'info' : 'error',
    message: sceneConsistent
      ? 'Unique object IDs, valid canvas bounds, and zero unintended collisions'
      : `Scene integrity failed (dups=${hasDuplicateIds}, oob=${outOfBounds.length}, collision=${unintendedCollision})`,
  });
  if (!sceneConsistent) reasons.push('scene_consistency_failed');

  // 2. Unambiguous ground truth (no tie, valid solver output)
  const unambiguous = !ctx.task.groundTruth.tieDetected;
  checks.push({
    name: 'unambiguous',
    status: unambiguous ? 'passed' : 'failed',
    passed: unambiguous,
    severity: unambiguous ? 'info' : 'error',
    message: unambiguous
      ? `Deterministic answer unambiguous (margin=${ctx.task.groundTruth.tieMarginPx ?? 'N/A'})`
      : `Ambiguous geometric tie detected (margin=${ctx.task.groundTruth.tieMarginPx}px)`,
    details: { tieMarginPx: ctx.task.groundTruth.tieMarginPx },
  });
  if (!unambiguous) reasons.push('ambiguous_geometric_tie');

  // 3. Render correspondence
  const renderMatch =
    ctx.imageWidth === width &&
    ctx.imageHeight === height &&
    ctx.imageSha256.length === 64;
  checks.push({
    name: 'render_correspondence',
    status: renderMatch ? 'passed' : 'failed',
    passed: renderMatch,
    severity: renderMatch ? 'info' : 'error',
    message: renderMatch
      ? `Rendered PNG (${ctx.imageWidth}x${ctx.imageHeight}, sha256:${ctx.imageSha256.slice(0, 10)}...) matches scene coordinate space`
      : 'Rendered image metadata mismatch',
  });
  if (!renderMatch) reasons.push('render_correspondence_failed');

  // 4. Visual dependence (Image-Swap Test per Section 5.8 & MMMU-Pro)
  let imageSwapTested = false;
  let imageSwapPassed = false;
  if (ctx.task.answerType === 'abstain') {
    imageSwapTested = true;
    imageSwapPassed = ctx.task.groundTruth.shouldAbstain;
  } else {
    for (const altScene of ctx.swapCandidateScenes) {
      if (altScene.sceneId === ctx.scene.sceneId) continue;
      try {
        const altGt = solveProgram(altScene, ctx.task.program);
        imageSwapTested = true;
        if (altGt.value !== ctx.task.groundTruth.value) {
          imageSwapPassed = true;
          break;
        }
      } catch {
        // Alternate scene may lack an entity; keep searching compatible swap scene
      }
    }
  }

  const imageCheckStatus = !imageSwapTested
    ? 'not_tested'
    : imageSwapPassed
      ? 'passed'
      : 'failed';
  checks.push({
    name: 'image_required',
    status: imageCheckStatus,
    passed: imageSwapTested && imageSwapPassed,
    severity: imageCheckStatus === 'passed' ? 'info' : 'warning',
    message:
      imageCheckStatus === 'passed'
        ? 'Image-swap check confirmed answer flips when scene visual state changes'
        : imageCheckStatus === 'not_tested'
          ? 'Image-swap check not tested (no compatible alternate scene in batch)'
          : 'No opposing swap scene found in batch (flagged warning, verify balanced priors)',
  });

  // 5. Counterfactual diff purity (when paired)
  let counterfactualPurityPassed: boolean | undefined;
  if (ctx.task.pairId && ctx.pairedSiblingScene && ctx.pairedSiblingTask && ctx.task.sceneDiff) {
    const diff = ctx.task.sceneDiff;
    const baseObjCount = ctx.pairedSiblingScene.objects.length;
    const curObjCount = ctx.scene.objects.length;
    const expectedChangeOk =
      diff.pairType === 'change'
        ? ctx.task.groundTruth.value !== ctx.pairedSiblingTask.groundTruth.value
        : ctx.task.groundTruth.value === ctx.pairedSiblingTask.groundTruth.value;
    const diffNotEmpty = diff.changes.length > 0;
    counterfactualPurityPassed = expectedChangeOk && diffNotEmpty && Math.abs(baseObjCount - curObjCount) <= 4;

    checks.push({
      name: 'counterfactual_purity',
      status: counterfactualPurityPassed ? 'passed' : 'failed',
      passed: counterfactualPurityPassed,
      severity: counterfactualPurityPassed ? 'info' : 'error',
      message: counterfactualPurityPassed
        ? `Counterfactual ${diff.pairType} contract verified (${diff.operator})`
        : `Counterfactual ${diff.pairType} violated contract`,
    });
    if (!counterfactualPurityPassed) reasons.push('counterfactual_contract_failed');
  }

  const hasError = checks.some((c) => !c.passed && c.severity === 'error');
  const hasWarning = checks.some((c) => !c.passed && c.severity === 'warning');
  const status = hasError ? 'failed' : hasWarning ? 'warning' : 'passed';

  return {
    status,
    checks,
    reasons,
    imageSwapTested,
    imageSwapPassed,
    counterfactualPurityPassed,
  };
}

/**
 * Computes dataset-level text-only shortcut / prior balance diagnostics (PRD Section 5.8).
 * Ensures yes/no and categorical answer distributions are balanced so blind guessing cannot score artificially high.
 */
export function evaluateBatchAnswerBalance(tasks: readonly BenchmarkTask[]): {
  balanced: boolean;
  majorityClassBaseline: number;
  distributionByType: Record<string, Record<string, number>>;
  notes: string[];
} {
  const validTasks = tasks.filter((t) => t.validity.status !== 'failed');
  const distributionByType: Record<string, Record<string, number>> = {};
  let totalWeightedMajority = 0;

  for (const t of validTasks) {
    const bucket = (distributionByType[t.answerType] ??= {});
    const key = t.groundTruth.shouldAbstain ? 'ABSTAIN' : String(t.groundTruth.value);
    bucket[key] = (bucket[key] ?? 0) + 1;
  }

  const notes: string[] = [];
  for (const [ansType, counts] of Object.entries(distributionByType)) {
    const values = Object.values(counts);
    const total = values.reduce((a, b) => a + b, 0);
    const maxCount = Math.max(...values);
    totalWeightedMajority += maxCount;
    const majorityRate = total > 0 ? maxCount / total : 0;
    if (ansType === 'boolean' && total >= 6 && majorityRate > 0.72) {
      notes.push(`Boolean answers skewed (${(majorityRate * 100).toFixed(0)}% single class)`);
    }
  }

  const majorityClassBaseline =
    validTasks.length > 0 ? Number((totalWeightedMajority / validTasks.length).toFixed(4)) : 0;

  return {
    balanced: notes.length === 0,
    majorityClassBaseline,
    distributionByType,
    notes,
  };
}
