export const ENGINE_VERSIONS = {
  generator: '1.2.0',
  renderer: '1.2.0',
  solver: '1.2.0',
  taskSchema: '1.1.0',
  scoringRule: '1.1.0',
  promptTemplate: 'v1.0-concise-json',
} as const;

export const VISIBILITY_THRESHOLD = 0.35; // visible_fraction >= 0.35 counts as "visible"
export const PARTIAL_OCCLUSION_MIN = 0.05; // (0.05..0.35) strictly partially visible, or (0..0.95) for partial queries
export const TIE_EPSILON_PX = 10.0; // Minimum Euclidean separation to reject ambiguous distance ties
export const GEOMETRY_EPS = 1e-6;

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

export type AnswerType = 'integer' | 'boolean' | 'entity_id' | 'abstain';

export type ObjectType = 'forklift' | 'worker' | 'pallet' | 'rack' | 'obstacle' | 'exit';

export type ZoneType = 'restricted_zone' | 'storage_zone' | 'loading_bay' | 'staging_zone';

export type ChallengeOperator =
  | 'none'
  | 'near_boundary'
  | 'similar_distractors'
  | 'high_density'
  | 'partial_occlusion'
  | 'full_occlusion_unanswerable'
  | 'close_numeric'
  | 'irrelevant_clutter';

export type PairRole = 'base' | 'change' | 'invariant';

export type CounterfactualOperator =
  | 'move_across_zone_boundary'
  | 'move_across_containment_boundary'
  | 'shift_nearest_candidate'
  | 'toggle_route_blocker'
  | 'occlude_target_object'
  | 'recolor_floor_theme'
  | 'shift_irrelevant_clutter';

export type ValidityStatus = 'passed' | 'warning' | 'failed';

export type ResponseStatus = 'correct' | 'incorrect' | 'abstained' | 'invalid' | 'error';

export type FailureCategory =
  | 'counting'
  | 'detection_visibility'
  | 'spatial_relation'
  | 'attribute'
  | 'comparison'
  | 'route_graph'
  | 'multi_step'
  | 'consistency'
  | 'abstention'
  | 'format_invalid'
  | 'unclassified';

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
  label: string | null; // Visual tag rendered on canvas ONLY when unambiguous (e.g. "Forklift A", "Exit 1"), null if unlabeled
  displayTag: string | null; // Short tag drawn on canvas (e.g., "A", "B", "E1")
  type: ObjectType;
  cx: number;
  cy: number;
  width: number;
  height: number;
  angleDeg: number; // Rotation around center in degrees
  zOrder: number;
  color: string;
  variant: string; // e.g., "standard", "heavy", "hazard_cone", "tall_rack"
  polygon: Point2D[];
  bbox: BoundingBox;
  attributes: Record<string, string | number | boolean>;
  visibility: VisibilityStats;
}

export interface WarehouseZone {
  id: string;
  label: string;
  type: ZoneType;
  polygon: Point2D[];
  bbox: BoundingBox;
  color: string;
  strokeColor: string;
}

export interface NavNode {
  id: string;
  x: number;
  y: number;
  linkedExitId?: string;
  linkedBayId?: string;
}

export interface NavEdge {
  id: string;
  from: string;
  to: string;
  blocked: boolean;
  blockerId?: string;
  lengthPx: number;
}

export interface NavGraph {
  nodes: NavNode[];
  edges: NavEdge[];
}

export interface SceneTheme {
  id: 'slate_cad' | 'amber_depot' | 'cool_blueprint';
  floorColor: string;
  gridColor: string;
  aisleColor: string;
  clutterSeed: number;
}

export interface DecorativeMark {
  id: string;
  kind: 'floor_stripe' | 'skid_mark' | 'scuff';
  x: number;
  y: number;
  width: number;
  height: number;
  angleDeg: number;
  color: string;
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
  theme: SceneTheme;
  zones: WarehouseZone[];
  navGraph: NavGraph;
  objects: SceneObject[];
  decorations: DecorativeMark[];
  intentionalOverlaps: Array<{ foregroundId: string; backgroundId: string; purpose: string }>;
  challengeMetadata: {
    operator: ChallengeOperator;
    difficultyTarget: DifficultyLevel;
    params: Record<string, string | number | boolean>;
  };
}

export type ExecutableProgram =
  | {
      solver: 'visibility_count';
      objectType: ObjectType;
      visibilityFilter: 'visible' | 'partially_visible' | 'any_visible_or_partial';
      visibilityThreshold: number;
    }
  | {
      solver: 'euclidean_nearest';
      candidateType: ObjectType;
      candidateIds: string[];
      targetId: string;
      targetKind: 'object' | 'zone';
      requireVisible: boolean;
      tieEpsilonPx: number;
    }
  | {
      solver: 'polygon_intersection';
      objectId: string;
      zoneId: string;
      semantics: 'any_intersection' | 'center_inside';
    }
  | {
      solver: 'polygon_containment';
      objectId: string;
      zoneId: string;
      semantics: 'full_containment';
    }
  | {
      solver: 'graph_reachability';
      startNodeId: string;
      targetNodeId: string;
      targetLabel: string;
      blockedEdgeIds: string[];
    }
  | {
      solver: 'distance_comparison';
      candidateAId: string;
      candidateBId: string;
      targetId: string;
      targetKind: 'object' | 'zone';
      tieEpsilonPx: number;
    }
  | {
      solver: 'multi_step_reachable_nearest';
      startNodeId: string;
      candidateWorkerIds: string[];
      exitTargetMappings: Array<{ exitId: string; exitLabel: string; navNodeId: string }>;
      tieEpsilonPx: number;
    }
  | {
      solver: 'occlusion_count';
      objectType: ObjectType;
      mode: 'partially_visible' | 'fully_occluded' | 'visible_count';
      partialMin: number;
      visibleThreshold: number;
    }
  | {
      solver: 'unanswerable_occlusion';
      targetObjectId: string;
      expectedVisibleFractionMax: number;
      reason: string;
    };

export interface GroundTruthResult {
  value: string | number | boolean | null;
  shouldAbstain: boolean;
  answerType: AnswerType;
  solverName: string;
  solverVersion: string;
  tieDetected: boolean;
  tieMarginPx?: number;
  evidence: Record<string, unknown>;
}

export interface ValidityCheckItem {
  name: string;
  status: 'passed' | 'failed' | 'not_tested';
  passed: boolean;
  severity: 'info' | 'warning' | 'error';
  message: string;
  details?: Record<string, unknown>;
}

export interface ValidityReport {
  status: ValidityStatus;
  checks: ValidityCheckItem[];
  reasons: string[];
  imageSwapTested: boolean;
  imageSwapPassed: boolean;
  textOnlyPriorScore?: number;
  counterfactualPurityPassed?: boolean;
}

export interface SceneDiff {
  operator: CounterfactualOperator;
  pairType: 'change' | 'invariant';
  targetObjectId: string;
  expectedAnswerChange: boolean;
  changes: Array<{
    field: string;
    before: unknown;
    after: unknown;
  }>;
  summary: string;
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

export interface RunManifest {
  runId: string;
  name: string;
  createdAt: string;
  seed: number;
  versions: typeof ENGINE_VERSIONS;
  promptTemplate: string;
  promptHash: string;
  config: BenchmarkConfig;
  models: ModelDescriptor[];
  disclosures: string[];
}

export interface ModelDescriptor {
  modelId: string;
  provider: 'gemini' | 'openai' | 'anthropic' | 'openai_compatible' | 'synthetic_simulator';
  exactModelIdentifier: string;
  displayName: string;
  isLiveApi: boolean;
  pricingKnown: boolean;
  inputCostPer1MTokens?: number;
  outputCostPer1MTokens?: number;
  notes?: string;
}

export interface BenchmarkTask {
  taskId: string;
  sceneId: string;
  runId: string;
  category: TaskCategory;
  difficulty: DifficultyLevel;
  templateId: string;
  questionText: string;
  answerType: AnswerType;
  aliasMap: Record<string, string>;
  numericTolerance: { abs: number; rel: number };
  program: ExecutableProgram;
  groundTruth: GroundTruthResult;
  validity: ValidityReport;
  pairId: string | null;
  pairRole: PairRole | null;
  sceneDiff?: SceneDiff | null;
  isWarmup?: boolean;
}

export interface RawModelAdapterOutput {
  rawText: string;
  structuredOutput: { answer: unknown; abstained: boolean } | null;
  latencyMs: number;
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
  providerRequestId: string;
  status: 'ok' | 'error';
  errorMessage?: string;
  requestMetadata: {
    provider: string;
    exactModelIdentifier: string;
    temperature: number;
    maxTokens: number;
    imageDetail: string;
    imageSha256: string;
    promptHash: string;
    textOnlyMode: boolean;
    attemptCount: number;
    evaluatedAt: string;
  };
}

export interface WilsonInterval {
  proportion: number;
  count: number;
  total: number;
  lower95: number;
  upper95: number;
}
