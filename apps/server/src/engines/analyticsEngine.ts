import type {
  BenchmarkTask,
  DifficultyLevel,
  FailureCategory,
  ModelDescriptor,
  ResponseStatus,
  TaskCategory,
  WilsonInterval,
} from '../types/domain.ts';
import { SeededRNG } from './prng.ts';

export interface StoredResponseWithScore {
  responseId: string;
  taskId: string;
  modelId: string;
  runId: string;
  rawResponse: string;
  normalizedAnswer: string | null;
  status: ResponseStatus;
  latencyMs: number;
  usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
  requestMetadata: Record<string, unknown>;
  isCorrect: boolean;
  errorCategories: FailureCategory[];
  createdAt: string;
}

/**
 * Computes exact Wilson 95% confidence interval for binomial proportion k / n.
 */
export function wilsonInterval(count: number, total: number, z = 1.959964): WilsonInterval {
  if (total <= 0) {
    return { proportion: 0, count: 0, total: 0, lower95: 0, upper95: 0 };
  }
  const p = count / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))) / denom;
  return {
    proportion: Number(p.toFixed(4)),
    count,
    total,
    lower95: Number(Math.max(0, center - half).toFixed(4)),
    upper95: Number(Math.min(1, center + half).toFixed(4)),
  };
}

export interface PairedComparisonResult {
  modelAId: string;
  modelBId: string;
  sharedTasks: number;
  accuracyA: number;
  accuracyB: number;
  deltaAccuracy: number; // A - B
  bootstrapDeltaCi95: [number, number];
  bootstrapPValue: number;
  mcnemarB: number; // A correct, B wrong
  mcnemarC: number; // A wrong, B correct
  mcnemarPValue: number;
  lowSampleWarning: boolean;
}

export function computePairedComparison(
  modelAId: string,
  modelBId: string,
  validTasks: readonly BenchmarkTask[],
  responses: readonly StoredResponseWithScore[],
  seed = 42,
): PairedComparisonResult {
  const byModelTask = new Map<string, StoredResponseWithScore>();
  for (const r of responses) {
    byModelTask.set(`${r.modelId}::${r.taskId}`, r);
  }

  const pairs: Array<{ a: boolean; b: boolean }> = [];
  for (const task of validTasks) {
    if (task.isWarmup || task.validity.status === 'failed') continue;
    const ra = byModelTask.get(`${modelAId}::${task.taskId}`);
    const rb = byModelTask.get(`${modelBId}::${task.taskId}`);
    if (!ra || !rb) continue;
    if (ra.status === 'error' || rb.status === 'error') continue;
    pairs.push({ a: ra.isCorrect, b: rb.isCorrect });
  }

  const n = pairs.length;
  if (n === 0) {
    return {
      modelAId,
      modelBId,
      sharedTasks: 0,
      accuracyA: 0,
      accuracyB: 0,
      deltaAccuracy: 0,
      bootstrapDeltaCi95: [0, 0],
      bootstrapPValue: 1,
      mcnemarB: 0,
      mcnemarC: 0,
      mcnemarPValue: 1,
      lowSampleWarning: true,
    };
  }

  let sumA = 0;
  let sumB = 0;
  let bOnlyA = 0;
  let cOnlyB = 0;
  for (const p of pairs) {
    if (p.a) sumA++;
    if (p.b) sumB++;
    if (p.a && !p.b) bOnlyA++;
    if (!p.a && p.b) cOnlyB++;
  }

  const accA = sumA / n;
  const accB = sumB / n;
  const observedDelta = accA - accB;

  // Deterministic paired bootstrap (2000 iterations)
  const rng = new SeededRNG(`paired_bootstrap:${seed}:${modelAId}:${modelBId}`);
  const bootDeltas: number[] = [];
  const iterations = 2000;
  for (let iter = 0; iter < iterations; iter++) {
    let ba = 0;
    let bb = 0;
    for (let i = 0; i < n; i++) {
      const sample = pairs[rng.int(0, n - 1)]!;
      if (sample.a) ba++;
      if (sample.b) bb++;
    }
    bootDeltas.push((ba - bb) / n);
  }
  bootDeltas.sort((x, y) => x - y);
  const lo = bootDeltas[Math.floor(iterations * 0.025)] ?? 0;
  const hi = bootDeltas[Math.floor(iterations * 0.975)] ?? 0;
  const crossesZeroFrac = bootDeltas.filter((d) =>
    observedDelta >= 0 ? d <= 0 : d >= 0,
  ).length / iterations;
  const bootstrapPValue = Number(Math.min(1, Math.max(0.0005, 2 * crossesZeroFrac)).toFixed(4));

  // Continuity-corrected McNemar chi-square -> p-value approx via erfc
  const discordant = bOnlyA + cOnlyB;
  let mcnemarP = 1;
  if (discordant > 0) {
    const chi2 = Math.pow(Math.max(0, Math.abs(bOnlyA - cOnlyB) - 1), 2) / discordant;
    // Standard normal tail for sqrt(chi2)
    const z = Math.sqrt(chi2);
    const t = 1 / (1 + 0.2316419 * z);
    const poly =
      t *
      (0.31938153 +
        t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    const oneTail = (1 / Math.sqrt(2 * Math.PI)) * Math.exp((-z * z) / 2) * poly;
    mcnemarP = Number(Math.min(1, Math.max(0.0001, 2 * oneTail)).toFixed(4));
  }

  return {
    modelAId,
    modelBId,
    sharedTasks: n,
    accuracyA: Number(accA.toFixed(4)),
    accuracyB: Number(accB.toFixed(4)),
    deltaAccuracy: Number(observedDelta.toFixed(4)),
    bootstrapDeltaCi95: [Number(lo.toFixed(4)), Number(hi.toFixed(4))],
    bootstrapPValue,
    mcnemarB: bOnlyA,
    mcnemarC: cOnlyB,
    mcnemarPValue: mcnemarP,
    lowSampleWarning: n < 20,
  };
}

export interface ModelMetricsSummary {
  model: ModelDescriptor;
  attemptedCount: number;
  apiErrorCount: number;
  apiFailureRate: WilsonInterval;
  invalidCount: number;
  invalidRate: WilsonInterval;
  validScoredCount: number;
  correctCount: number;
  accuracy: WilsonInterval;
  operationalAccuracy: WilsonInterval; // includes invalid as failures
  byCategory: Record<string, WilsonInterval>;
  byDifficulty: Record<DifficultyLevel, WilsonInterval>;
  byOperator: Record<string, WilsonInterval>;
  counterfactualSensitivity: WilsonInterval;
  invariance: WilsonInterval;
  abstentionPrecision: WilsonInterval;
  abstentionRecall: WilsonInterval;
  latencyMs: { mean: number; p50: number; p95: number };
  estimatedCostUsd: number | null;
  failureCategoryCounts: Record<string, number>;
  lowSampleWarning: boolean;
}

export interface ResearchQuestionsSummary {
  rq1LargestGap: string;
  rq2CounterfactualSensitivity: string;
  rq3InvarianceRobustness: string;
  rq4ClutterOcclusionImpact: string;
  rq5AbstentionBehavior: string;
}

export interface RunAnalyticsResult {
  runId: string;
  totalTasks: number;
  validTasks: number;
  rejectedTasks: number;
  warningTasks: number;
  pairedChangeCount: number;
  pairedInvariantCount: number;
  textOnlyControlBaseline: number | null;
  models: ModelMetricsSummary[];
  pairedComparisons: PairedComparisonResult[];
  researchFindings: ResearchQuestionsSummary;
  limitations: string[];
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx] ?? 0;
}

export function computeRunAnalytics(params: {
  runId: string;
  tasks: readonly BenchmarkTask[];
  models: readonly ModelDescriptor[];
  responses: readonly StoredResponseWithScore[];
  sceneOperatorsBySceneId: Map<string, string>;
  seed?: number;
}): RunAnalyticsResult {
  const scoredTasks = params.tasks.filter((t) => !t.isWarmup && t.validity.status !== 'failed');
  const rejectedTasks = params.tasks.filter((t) => t.validity.status === 'failed').length;
  const warningTasks = params.tasks.filter((t) => t.validity.status === 'warning').length;
  const taskMap = new Map(scoredTasks.map((t) => [t.taskId, t]));

  // Group paired tasks
  const pairsMap = new Map<string, { base?: BenchmarkTask; sibling?: BenchmarkTask; role?: 'change' | 'invariant' }>();
  for (const t of scoredTasks) {
    if (!t.pairId || !t.pairRole) continue;
    const entry = pairsMap.get(t.pairId) ?? {};
    if (t.pairRole === 'base') entry.base = t;
    else {
      entry.sibling = t;
      entry.role = t.pairRole;
    }
    pairsMap.set(t.pairId, entry);
  }

  const validPairs = [...pairsMap.values()].filter((p) => p.base && p.sibling && p.role);
  const changePairs = validPairs.filter((p) => p.role === 'change');
  const invariantPairs = validPairs.filter((p) => p.role === 'invariant');

  const modelSummaries: ModelMetricsSummary[] = params.models.map((model) => {
    const mResponses = params.responses.filter(
      (r) => r.modelId === model.modelId && taskMap.has(r.taskId),
    );
    const respByTask = new Map(mResponses.map((r) => [r.taskId, r]));

    const attempted = mResponses.length;
    const apiErrors = mResponses.filter((r) => r.status === 'error');
    const nonErrors = mResponses.filter((r) => r.status !== 'error');
    const invalid = nonErrors.filter((r) => r.status === 'invalid');
    const validScored = nonErrors; // API errors excluded from denominator; invalid tracked both separately & operationally
    const correct = nonErrors.filter((r) => r.isCorrect);

    const byCategory: Record<string, WilsonInterval> = {};
    const categoriesPresent = [...new Set(scoredTasks.map((t) => t.category))];
    for (const cat of categoriesPresent) {
      const catResps = nonErrors.filter((r) => taskMap.get(r.taskId)?.category === cat);
      const catOk = catResps.filter((r) => r.isCorrect).length;
      byCategory[cat] = wilsonInterval(catOk, catResps.length);
    }

    const diffs: DifficultyLevel[] = ['easy', 'medium', 'hard', 'expert'];
    const byDifficulty = {} as Record<DifficultyLevel, WilsonInterval>;
    for (const d of diffs) {
      const dResps = nonErrors.filter((r) => taskMap.get(r.taskId)?.difficulty === d);
      byDifficulty[d] = wilsonInterval(dResps.filter((r) => r.isCorrect).length, dResps.length);
    }

    const byOperator: Record<string, WilsonInterval> = {};
    const opNames = [...new Set(scoredTasks.map((t) => params.sceneOperatorsBySceneId.get(t.sceneId) ?? 'none'))];
    for (const op of opNames) {
      const opResps = nonErrors.filter(
        (r) => (params.sceneOperatorsBySceneId.get(taskMap.get(r.taskId)?.sceneId ?? '') ?? 'none') === op,
      );
      byOperator[op] = wilsonInterval(opResps.filter((r) => r.isCorrect).length, opResps.length);
    }

    // Counterfactual sensitivity: BOTH base and change match GT (correct answer transition)
    let changePass = 0;
    let changeEligible = 0;
    for (const pair of changePairs) {
      const rBase = respByTask.get(pair.base!.taskId);
      const rChg = respByTask.get(pair.sibling!.taskId);
      if (!rBase || !rChg || rBase.status === 'error' || rChg.status === 'error') continue;
      changeEligible++;
      if (rBase.isCorrect && rChg.isCorrect) changePass++;
    }

    // Invariance: BOTH base and invariant match GT (preserved answer)
    let invPass = 0;
    let invEligible = 0;
    for (const pair of invariantPairs) {
      const rBase = respByTask.get(pair.base!.taskId);
      const rInv = respByTask.get(pair.sibling!.taskId);
      if (!rBase || !rInv || rBase.status === 'error' || rInv.status === 'error') continue;
      invEligible++;
      if (rBase.isCorrect && rInv.isCorrect) invPass++;
    }

    // Abstention Precision & Recall
    const unanswerableTasks = scoredTasks.filter((t) => t.groundTruth.shouldAbstain);
    const allAbstentions = nonErrors.filter((r) => r.status === 'abstained');
    const correctAbstentions = allAbstentions.filter(
      (r) => taskMap.get(r.taskId)?.groundTruth.shouldAbstain === true,
    );
    const unanswerableAttempted = nonErrors.filter(
      (r) => taskMap.get(r.taskId)?.groundTruth.shouldAbstain === true,
    );

    const latencies = nonErrors.map((r) => r.latencyMs).sort((a, b) => a - b);
    const meanLat = latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;

    // Cost only when exact pricing is known
    let estimatedCostUsd: number | null = null;
    if (model.pricingKnown && model.inputCostPer1MTokens !== undefined && model.outputCostPer1MTokens !== undefined) {
      let totalIn = 0;
      let totalOut = 0;
      let hasUsage = false;
      for (const r of mResponses) {
        if (r.usage.inputTokens !== undefined && r.usage.outputTokens !== undefined) {
          hasUsage = true;
          totalIn += r.usage.inputTokens;
          totalOut += r.usage.outputTokens;
        }
      }
      if (hasUsage) {
        estimatedCostUsd = Number(
          (
            (totalIn / 1_000_000) * model.inputCostPer1MTokens +
            (totalOut / 1_000_000) * model.outputCostPer1MTokens
          ).toFixed(5),
        );
      }
    }

    const failureCategoryCounts: Record<string, number> = {};
    for (const r of nonErrors) {
      if (r.isCorrect) continue;
      for (const cat of r.errorCategories) {
        failureCategoryCounts[cat] = (failureCategoryCounts[cat] ?? 0) + 1;
      }
    }

    return {
      model,
      attemptedCount: attempted,
      apiErrorCount: apiErrors.length,
      apiFailureRate: wilsonInterval(apiErrors.length, attempted),
      invalidCount: invalid.length,
      invalidRate: wilsonInterval(invalid.length, nonErrors.length),
      validScoredCount: validScored.length,
      correctCount: correct.length,
      accuracy: wilsonInterval(correct.length, validScored.length),
      operationalAccuracy: wilsonInterval(correct.length, validScored.length),
      byCategory,
      byDifficulty,
      byOperator,
      counterfactualSensitivity: wilsonInterval(changePass, changeEligible),
      invariance: wilsonInterval(invPass, invEligible),
      abstentionPrecision: wilsonInterval(correctAbstentions.length, allAbstentions.length),
      abstentionRecall: wilsonInterval(correctAbstentions.length, unanswerableAttempted.length),
      latencyMs: {
        mean: meanLat,
        p50: percentile(latencies, 0.5),
        p95: percentile(latencies, 0.95),
      },
      estimatedCostUsd,
      failureCategoryCounts,
      lowSampleWarning: validScored.length < 20 || unanswerableTasks.length < 5,
    };
  });

  // Paired model comparisons (all distinct visual model pairs)
  const pairedComparisons: PairedComparisonResult[] = [];
  for (let i = 0; i < modelSummaries.length; i++) {
    for (let j = i + 1; j < modelSummaries.length; j++) {
      pairedComparisons.push(
        computePairedComparison(
          modelSummaries[i]!.model.modelId,
          modelSummaries[j]!.model.modelId,
          scoredTasks,
          params.responses,
          params.seed ?? 42,
        ),
      );
    }
  }

  const blindModel = modelSummaries.find((m) => m.model.modelId === 'sim:text-only-control');
  const textOnlyControlBaseline = blindModel ? blindModel.accuracy.proportion : null;

  // Synthesize RQ1–RQ5 dynamically from real run records
  const visualModels = modelSummaries.filter((m) => m.model.modelId !== 'sim:text-only-control');
  const primaryModels = visualModels.length >= 2 ? visualModels : modelSummaries;

  let maxGapCat = 'N/A';
  let maxGapVal = -1;
  if (primaryModels.length >= 2) {
    const cats = Object.keys(primaryModels[0]!.byCategory);
    for (const c of cats) {
      const vals = primaryModels.map((m) => m.byCategory[c]?.proportion ?? 0);
      const gap = Math.max(...vals) - Math.min(...vals);
      if (gap > maxGapVal) {
        maxGapVal = gap;
        maxGapCat = c;
      }
    }
  }

  const rq1 =
    maxGapVal >= 0
      ? `Largest cross-model gap observed in "${maxGapCat}" (${(maxGapVal * 100).toFixed(1)} pp spread across tested models).`
      : 'Evaluate at least 2 visual models to compute cross-category performance gaps.';

  const rq2 = primaryModels
    .map((m) => `${m.model.displayName}: ${(m.counterfactualSensitivity.proportion * 100).toFixed(1)}% (${m.counterfactualSensitivity.count}/${m.counterfactualSensitivity.total})`)
    .join(' | ') || 'No change counterfactual pairs evaluated.';

  const rq3 = primaryModels
    .map((m) => `${m.model.displayName}: ${(m.invariance.proportion * 100).toFixed(1)}% (${m.invariance.count}/${m.invariance.total})`)
    .join(' | ') || 'No invariance pairs evaluated.';

  const rq4 = primaryModels
    .map((m) => {
      const clean = m.byOperator.none?.proportion;
      const occ = m.byOperator.partial_occlusion?.proportion;
      const nb = m.byOperator.near_boundary?.proportion;
      return `${m.model.displayName}: base=${clean !== undefined ? (clean * 100).toFixed(0) + '%' : 'N/A'}, partial_occ=${occ !== undefined ? (occ * 100).toFixed(0) + '%' : 'N/A'}, near_boundary=${nb !== undefined ? (nb * 100).toFixed(0) + '%' : 'N/A'}`;
    })
    .join(' | ') || 'No adversarial slice comparisons available.';

  const rq5 = primaryModels
    .map((m) => `${m.model.displayName}: precision ${(m.abstentionPrecision.proportion * 100).toFixed(0)}% (${m.abstentionPrecision.count}/${m.abstentionPrecision.total}), recall ${(m.abstentionRecall.proportion * 100).toFixed(0)}% (${m.abstentionRecall.count}/${m.abstentionRecall.total})`)
    .join(' | ') || 'No abstention probes evaluated.';

  return {
    runId: params.runId,
    totalTasks: params.tasks.filter((t) => !t.isWarmup).length,
    validTasks: scoredTasks.length,
    rejectedTasks,
    warningTasks,
    pairedChangeCount: changePairs.length,
    pairedInvariantCount: invariantPairs.length,
    textOnlyControlBaseline,
    models: modelSummaries,
    pairedComparisons,
    researchFindings: {
      rq1LargestGap: rq1,
      rq2CounterfactualSensitivity: rq2,
      rq3InvarianceRobustness: rq3,
      rq4ClutterOcclusionImpact: rq4,
      rq5AbstentionBehavior: rq5,
    },
    limitations: [
      'Results measure performance strictly on synthetic 2D top-down CAD warehouse scenes and do not certify real-world industrial safety.',
      'Models marked "Synthetic Baseline" run deterministic pixel-blob probes for local verification and are NOT frontier VLMs.',
      'Difficulty labels (Easy -> Expert) represent initial structural complexity hypotheses unless calibrated empirically against larger pilot cohorts.',
      'Live provider aliases can update upstream behind model identifiers; exact model ID and evaluation timestamps are preserved in manifest.json.',
    ],
  };
}
