export type TaskCategory =
  | 'counting'
  | 'spatial'
  | 'zone_relation'
  | 'containment'
  | 'route_reasoning'
  | 'comparison'
  | 'counterfactual'
  | 'occlusion'
  | 'multi_step'
  | 'abstention';

export type DifficultyLevel = 'easy' | 'medium' | 'hard' | 'expert';

export type ChallengeOperator =
  | 'none'
  | 'near_boundary'
  | 'similar_distractors'
  | 'high_density'
  | 'partial_occlusion'
  | 'full_occlusion_unanswerable'
  | 'close_numeric'
  | 'irrelevant_clutter';

export type CounterfactualOperator =
  | 'move_across_zone_boundary'
  | 'move_across_containment_boundary'
  | 'shift_nearest_candidate'
  | 'toggle_route_blocker'
  | 'occlude_target_object'
  | 'recolor_floor_theme'
  | 'shift_irrelevant_clutter';

export interface Point2D {
  x: number;
  y: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisibilityStats {
  totalProjectedPixels: number;
  visiblePixels: number;
  visibleFraction: number;
  visibilityClass: 'visible' | 'partial' | 'occluded';
  occludedBy: string[];
}

export interface SceneObject {
  id: string;
  label: string | null;
  displayTag: string | null;
  type: 'forklift' | 'worker' | 'pallet' | 'rack' | 'obstacle' | 'exit';
  cx: number;
  cy: number;
  width: number;
  height: number;
  angleDeg: number;
  zOrder: number;
  color: string;
  variant: string;
  polygon: Point2D[];
  bbox: BoundingBox;
  attributes: Record<string, unknown>;
  visibility: VisibilityStats;
}

export interface WarehouseZone {
  id: string;
  label: string;
  type: string;
  polygon: Point2D[];
  bbox: BoundingBox;
  color: string;
  strokeColor: string;
}

export interface NavGraph {
  nodes: Array<{ id: string; x: number; y: number; linkedExitId?: string; linkedBayId?: string }>;
  edges: Array<{ id: string; from: string; to: string; blocked: boolean; blockerId?: string; lengthPx: number }>;
}

export interface SceneGraph {
  sceneId: string;
  seed: number;
  generatorVersion: string;
  rendererVersion: string;
  coordinateSystem: {
    origin: 'top_left';
    units: 'px';
    pxPerMeter: number;
    width: number;
    height: number;
  };
  layoutTemplate: 'cross_aisle' | 'bay_corridor' | 'perimeter_loop';
  theme: { id: string; floorColor: string; gridColor: string; aisleColor: string };
  zones: WarehouseZone[];
  navGraph: NavGraph;
  objects: SceneObject[];
  intentionalOverlaps: Array<{ foregroundId: string; backgroundId: string; purpose: string }>;
  challengeMetadata: {
    operator: ChallengeOperator;
    difficultyTarget: DifficultyLevel;
    params: Record<string, unknown>;
  };
}

export interface ModelDescriptor {
  modelId: string;
  provider: string;
  exactModelIdentifier: string;
  displayName: string;
  isLiveApi: boolean;
  pricingKnown: boolean;
  notes?: string;
  configured?: boolean;
}

export interface BenchmarkConfig {
  name: string;
  seed: number;
  width: number;
  height: number;
  categories: TaskCategory[];
  tasksPerCategory: number;
  counterfactualPairs: number;
  difficulties: DifficultyLevel[];
  challengeOperators: ChallengeOperator[];
  modelIds: string[];
  temperature: number;
  maxTokens: number;
  imageDetail: 'high' | 'low' | 'auto';
  warmupCount: number;
  runTextOnlyControl: boolean;
}

export interface RunSummaryRecord {
  runId: string;
  name: string;
  createdAt: string;
  status: string;
  seed: number;
  generatorVersion: string;
  rendererVersion: string;
  taskSchemaVersion: string;
  promptVersion: string;
  config: BenchmarkConfig;
  manifest: {
    runId: string;
    name: string;
    createdAt: string;
    seed: number;
    versions: Record<string, string>;
    promptTemplate: string;
    promptHash: string;
    config: BenchmarkConfig;
    models: ModelDescriptor[];
    disclosures: string[];
  };
  taskCount: number;
  validTaskCount: number;
  responseCount: number;
}

export interface GroundTruthResult {
  value: string | number | boolean | null;
  shouldAbstain: boolean;
  answerType: string;
  solverName: string;
  solverVersion: string;
  tieDetected: boolean;
  tieMarginPx?: number;
  evidence: Record<string, unknown>;
}

export interface ValidityReport {
  status: 'passed' | 'warning' | 'failed';
  checks: Array<{
    name: string;
    status?: 'passed' | 'failed' | 'not_tested';
    passed: boolean;
    severity: string;
    message: string;
  }>;
  reasons: string[];
  imageSwapTested: boolean;
  imageSwapPassed: boolean;
  counterfactualPurityPassed?: boolean;
}

export interface SceneDiff {
  operator: CounterfactualOperator;
  pairType: 'change' | 'invariant';
  targetObjectId: string;
  expectedAnswerChange: boolean;
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  summary: string;
}

export interface TaskResponseItem {
  responseId: string;
  taskId: string;
  modelId: string;
  runId: string;
  rawResponse: string;
  normalizedAnswer: string | null;
  status: 'correct' | 'incorrect' | 'abstained' | 'invalid' | 'error';
  latencyMs: number;
  usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
  requestMetadata: Record<string, unknown>;
  isCorrect: boolean;
  errorCategories: string[];
  normalizationReason?: string;
  createdAt: string;
  model?: ModelDescriptor | null;
}

export interface EnrichedTask {
  taskId: string;
  sceneId: string;
  runId: string;
  category: TaskCategory;
  difficulty: DifficultyLevel;
  templateId: string;
  questionText: string;
  answerType: string;
  aliasMap: Record<string, string>;
  program: Record<string, unknown>;
  groundTruth: GroundTruthResult;
  validity: ValidityReport;
  pairId: string | null;
  pairRole: 'base' | 'change' | 'invariant' | null;
  sceneDiff?: SceneDiff | null;
  isWarmup?: boolean;
  imageUri?: string | null;
  imageSha256?: string | null;
  challengeOperator?: ChallengeOperator;
  responses?: TaskResponseItem[];
}

export interface WilsonInterval {
  proportion: number;
  count: number;
  total: number;
  lower95: number;
  upper95: number;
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
  operationalAccuracy: WilsonInterval;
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

export interface PairedComparisonResult {
  modelAId: string;
  modelBId: string;
  sharedTasks: number;
  accuracyA: number;
  accuracyB: number;
  deltaAccuracy: number;
  bootstrapDeltaCi95: [number, number];
  bootstrapPValue: number;
  mcnemarB: number;
  mcnemarC: number;
  mcnemarPValue: number;
  lowSampleWarning: boolean;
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
  researchFindings: {
    rq1LargestGap: string;
    rq2CounterfactualSensitivity: string;
    rq3InvarianceRobustness: string;
    rq4ClutterOcclusionImpact: string;
    rq5AbstentionBehavior: string;
  };
  limitations: string[];
}
