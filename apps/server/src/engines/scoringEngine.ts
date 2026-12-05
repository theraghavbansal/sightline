import {
  ENGINE_VERSIONS,
  type BenchmarkTask,
  type FailureCategory,
  type RawModelAdapterOutput,
  type ResponseStatus,
} from '../types/domain.ts';
import { safeTryParseStructuredJson } from './adapters/base.ts';

export interface ScoredResponseRecord {
  status: ResponseStatus;
  normalizedAnswer: string | null;
  isCorrect: boolean;
  errorCategories: FailureCategory[];
  scoringRuleVersion: string;
  normalizationReason: string;
}

function normalizeBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === 'true' || s === 'yes') return true;
    if (s === 'false' || s === 'no') return false;
  }
  return null;
}

function normalizeNumber(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function normalizeEntityId(raw: unknown, aliasMap: Record<string, string>): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return null;

  // Strict exact lookup only; never accept partial substring matches that could be ambiguous
  if (cleaned in aliasMap) {
    return aliasMap[cleaned]!;
  }
  return null;
}

/**
 * Assigns task-grounded failure categories strictly from observable task type and outcome.
 * Complies with PRD Section 5.12: never invents internal model reasoning.
 */
export function assignGroundedErrorCategories(
  task: BenchmarkTask,
  status: ResponseStatus,
  isCorrect: boolean,
): FailureCategory[] {
  if (isCorrect) return [];
  if (status === 'error') return ['unclassified'];
  if (status === 'invalid') return ['format_invalid'];

  const cats: FailureCategory[] = [];
  if (task.groundTruth.shouldAbstain || status === 'abstained') {
    cats.push('abstention');
  }

  switch (task.category) {
    case 'counting':
      cats.push('counting');
      break;
    case 'occlusion':
      cats.push('detection_visibility', 'counting');
      break;
    case 'spatial':
      cats.push('spatial_relation');
      break;
    case 'zone_relation':
    case 'containment':
      cats.push('spatial_relation', 'attribute');
      break;
    case 'comparison':
      cats.push('comparison', 'spatial_relation');
      break;
    case 'route_reasoning':
      cats.push('route_graph');
      break;
    case 'multi_step':
      cats.push('multi_step', 'route_graph', 'spatial_relation');
      break;
    case 'counterfactual':
      cats.push('consistency', 'spatial_relation');
      break;
    case 'abstention':
      if (!cats.includes('abstention')) cats.push('abstention');
      break;
  }

  if (task.pairId && !cats.includes('consistency')) {
    cats.push('consistency');
  }

  return cats.length > 0 ? [...new Set(cats)] : ['unclassified'];
}

/**
 * Deterministic normalization and scoring against pre-computed ground truth (PRD Section 5.10 & 7.3).
 */
export function scoreModelResponse(
  task: BenchmarkTask,
  output: RawModelAdapterOutput,
): ScoredResponseRecord {
  if (output.status === 'error') {
    return {
      status: 'error',
      normalizedAnswer: null,
      isCorrect: false,
      errorCategories: ['unclassified'],
      scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
      normalizationReason: output.errorMessage ?? 'Provider/API request failed',
    };
  }

  const parsed = output.structuredOutput ?? safeTryParseStructuredJson(output.rawText);
  if (!parsed) {
    return {
      status: 'invalid',
      normalizedAnswer: null,
      isCorrect: false,
      errorCategories: ['format_invalid'],
      scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
      normalizationReason: 'Output did not match required JSON schema {answer, abstained}',
    };
  }

  // Handle explicit abstention / refusal
  if (parsed.abstained === true || (typeof parsed.answer === 'string' && /^(abstain|insufficient|unknown|cannot determine)$/i.test(parsed.answer.trim()))) {
    const isCorrect = task.groundTruth.shouldAbstain === true;
    return {
      status: 'abstained',
      normalizedAnswer: 'ABSTAINED',
      isCorrect,
      errorCategories: assignGroundedErrorCategories(task, 'abstained', isCorrect),
      scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
      normalizationReason: isCorrect
        ? 'Correctly abstained when visual evidence was insufficient'
        : 'False abstention on an answerable visual task',
    };
  }

  // Model gave a non-abstained answer on an unanswerable task
  if (task.groundTruth.shouldAbstain) {
    return {
      status: 'incorrect',
      normalizedAnswer: parsed.answer === null ? 'null' : String(parsed.answer),
      isCorrect: false,
      errorCategories: ['abstention'],
      scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
      normalizationReason: 'Model failed to abstain when visual evidence was missing',
    };
  }

  // Normalize strictly by task answerType
  if (task.answerType === 'boolean') {
    const b = normalizeBoolean(parsed.answer);
    if (b === null) {
      return {
        status: 'invalid',
        normalizedAnswer: null,
        isCorrect: false,
        errorCategories: ['format_invalid'],
        scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
        normalizationReason: `Expected boolean, received ${JSON.stringify(parsed.answer)}`,
      };
    }
    const isCorrect = b === task.groundTruth.value;
    return {
      status: isCorrect ? 'correct' : 'incorrect',
      normalizedAnswer: String(b),
      isCorrect,
      errorCategories: assignGroundedErrorCategories(task, isCorrect ? 'correct' : 'incorrect', isCorrect),
      scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
      normalizationReason: isCorrect ? 'Exact boolean match' : `Expected ${String(task.groundTruth.value)}, got ${b}`,
    };
  }

  if (task.answerType === 'integer') {
    const num = normalizeNumber(parsed.answer);
    if (num === null) {
      return {
        status: 'invalid',
        normalizedAnswer: null,
        isCorrect: false,
        errorCategories: ['format_invalid'],
        scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
        normalizationReason: `Expected integer/number, received ${JSON.stringify(parsed.answer)}`,
      };
    }
    const target = Number(task.groundTruth.value);
    const diff = Math.abs(num - target);
    const tol = Math.max(task.numericTolerance.abs, Math.abs(target) * task.numericTolerance.rel);
    const isCorrect = diff <= tol + 1e-9;
    return {
      status: isCorrect ? 'correct' : 'incorrect',
      normalizedAnswer: String(num),
      isCorrect,
      errorCategories: assignGroundedErrorCategories(task, isCorrect ? 'correct' : 'incorrect', isCorrect),
      scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
      normalizationReason: isCorrect ? 'Exact numeric match within tolerance' : `Expected ${target}, got ${num}`,
    };
  }

  if (task.answerType === 'entity_id') {
    const canonical = normalizeEntityId(parsed.answer, task.aliasMap);
    if (canonical === null) {
      return {
        status: 'invalid',
        normalizedAnswer: null,
        isCorrect: false,
        errorCategories: ['format_invalid'],
        scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
        normalizationReason: `Ambiguous or unrecognized entity alias: ${JSON.stringify(parsed.answer)}`,
      };
    }
    const isCorrect = canonical === task.groundTruth.value;
    return {
      status: isCorrect ? 'correct' : 'incorrect',
      normalizedAnswer: canonical,
      isCorrect,
      errorCategories: assignGroundedErrorCategories(task, isCorrect ? 'correct' : 'incorrect', isCorrect),
      scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
      normalizationReason: isCorrect ? 'Canonical alias match' : `Expected ${String(task.groundTruth.value)}, got ${canonical}`,
    };
  }

  return {
    status: 'invalid',
    normalizedAnswer: null,
    isCorrect: false,
    errorCategories: ['format_invalid'],
    scoringRuleVersion: ENGINE_VERSIONS.scoringRule,
    normalizationReason: 'Unsupported answerType',
  };
}
