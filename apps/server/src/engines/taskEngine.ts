import {
  PARTIAL_OCCLUSION_MIN,
  TIE_EPSILON_PX,
  VISIBILITY_THRESHOLD,
  type AnswerType,
  type BenchmarkTask,
  type DifficultyLevel,
  type ExecutableProgram,
  type SceneGraph,
  type TaskCategory,
} from '../types/domain.ts';
import { solveProgram } from './groundTruthEngine.ts';
import { deterministicId, SeededRNG } from './prng.ts';

export interface TaskTemplateBlueprint {
  templateId: string;
  category: TaskCategory;
  answerType: AnswerType;
  canInstantiate: (scene: SceneGraph, difficulty: DifficultyLevel) => boolean;
  build: (
    scene: SceneGraph,
    difficulty: DifficultyLevel,
    rng: SeededRNG,
  ) => {
    questionText: string;
    program: ExecutableProgram;
    aliasMap: Record<string, string>;
    numericTolerance: { abs: number; rel: number };
  };
}

function buildWorkerAliasMap(scene: SceneGraph): Record<string, string> {
  const map: Record<string, string> = {};
  for (const w of scene.objects.filter((o) => o.type === 'worker')) {
    map[w.id.toLowerCase()] = w.id;
    if (w.label) map[w.label.toLowerCase()] = w.id;
    if (w.displayTag) map[w.displayTag.toLowerCase()] = w.id;
  }
  return map;
}

function buildForkliftAliasMap(scene: SceneGraph, subsetIds?: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const f of scene.objects.filter(
    (o) => o.type === 'forklift' && (!subsetIds || subsetIds.includes(o.id)),
  )) {
    map[f.id.toLowerCase()] = f.id;
    if (f.label) map[f.label.toLowerCase()] = f.id;
    if (f.displayTag) map[f.displayTag.toLowerCase()] = f.id;
  }
  return map;
}

export const TASK_TEMPLATES: TaskTemplateBlueprint[] = [
  {
    templateId: 'count_visible_forklifts',
    category: 'counting',
    answerType: 'integer',
    canInstantiate: (scene) => scene.objects.some((o) => o.type === 'forklift'),
    build: (_scene, _diff, rng) => {
      const wording = rng.pick([
        'How many visible forklifts are present in the warehouse image?',
        'Count the forklifts that are clearly visible in this top-down warehouse scene.',
        'What is the total number of visible forklifts shown in the warehouse?',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'visibility_count',
          objectType: 'forklift',
          visibilityFilter: 'visible',
          visibilityThreshold: VISIBILITY_THRESHOLD,
        },
        aliasMap: {},
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'count_visible_workers',
    category: 'counting',
    answerType: 'integer',
    canInstantiate: (scene) => scene.objects.filter((o) => o.type === 'worker').length >= 2,
    build: (_scene, _diff, rng) => {
      const wording = rng.pick([
        'How many visible workers are present on the warehouse floor?',
        'Count all clearly visible workers shown in the warehouse.',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'visibility_count',
          objectType: 'worker',
          visibilityFilter: 'visible',
          visibilityThreshold: VISIBILITY_THRESHOLD,
        },
        aliasMap: {},
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'nearest_worker_to_exit',
    category: 'spatial',
    answerType: 'entity_id',
    canInstantiate: (scene) =>
      scene.objects.filter((o) => o.type === 'worker' && o.visibility.visibleFraction >= VISIBILITY_THRESHOLD).length >= 2 &&
      scene.objects.some((o) => o.id === 'exit_1'),
    build: (scene, _diff, rng) => {
      const workers = scene.objects.filter(
        (o) => o.type === 'worker' && o.visibility.visibleFraction >= VISIBILITY_THRESHOLD,
      );
      const targetExit = rng.pick(scene.objects.filter((o) => o.type === 'exit'));
      const wording = rng.pick([
        `Which visible worker is nearest to ${targetExit.label ?? targetExit.id} (${targetExit.displayTag})? Return the worker label (e.g., W1).`,
        `Identify the visible worker closest in straight-line distance to ${targetExit.label ?? targetExit.id} (${targetExit.displayTag}).`,
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'euclidean_nearest',
          candidateType: 'worker',
          candidateIds: workers.map((w) => w.id),
          targetId: targetExit.id,
          targetKind: 'object',
          requireVisible: true,
          tieEpsilonPx: TIE_EPSILON_PX,
        },
        aliasMap: buildWorkerAliasMap(scene),
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'forklift_intersects_restricted_zone',
    category: 'zone_relation',
    answerType: 'boolean',
    canInstantiate: (scene) =>
      scene.objects.some((o) => o.id === 'forklift_A') &&
      scene.zones.some((z) => z.id === 'restricted_zone_1'),
    build: (_scene, _diff, rng) => {
      const wording = rng.pick([
        'Does Forklift A intersect any part of the Restricted Zone? Answer true or false.',
        'Is any portion of Forklift A overlapping the Restricted Zone boundary? Answer true or false.',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'polygon_intersection',
          objectId: 'forklift_A',
          zoneId: 'restricted_zone_1',
          semantics: 'any_intersection',
        },
        aliasMap: {},
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'pallet_contained_storage_zone',
    category: 'containment',
    answerType: 'boolean',
    canInstantiate: (scene) =>
      scene.objects.some((o) => o.id === 'pallet_1') &&
      scene.zones.some((z) => z.id === 'storage_zone_B'),
    build: (_scene, _diff, rng) => {
      const wording = rng.pick([
        'Is the entire Pallet P1 strictly contained inside Storage Zone B? Answer true or false.',
        'Does Storage Zone B fully enclose all edges of Pallet P1 without crossing outside? Answer true or false.',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'polygon_containment',
          objectId: 'pallet_1',
          zoneId: 'storage_zone_B',
          semantics: 'full_containment',
        },
        aliasMap: {},
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'loading_bay_reachable_route',
    category: 'route_reasoning',
    answerType: 'boolean',
    canInstantiate: (scene) =>
      scene.navGraph.nodes.some((n) => n.id === 'N_ORIGIN') &&
      scene.navGraph.nodes.some((n) => n.id === 'N_BAY'),
    build: (scene, _diff, rng) => {
      const blockedEdgeIds = scene.navGraph.edges.filter((e) => e.blocked).map((e) => e.id);
      const wording = rng.pick([
        'Starting from the Staging Zone aisle, is the Loading Bay reachable along marked aisles without crossing any red X barrier? Answer true or false.',
        'Can a vehicle navigate the grey warehouse aisles from the Staging Zone to the Loading Bay without encountering a blocked barrier? Answer true or false.',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'graph_reachability',
          startNodeId: 'N_ORIGIN',
          targetNodeId: 'N_BAY',
          targetLabel: 'Loading Bay',
          blockedEdgeIds,
        },
        aliasMap: {},
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'compare_forklifts_to_loading_bay',
    category: 'comparison',
    answerType: 'entity_id',
    canInstantiate: (scene) =>
      scene.objects.filter((o) => o.type === 'forklift' && o.visibility.visibleFraction >= VISIBILITY_THRESHOLD).length >= 2 &&
      scene.zones.some((z) => z.id === 'loading_bay_1'),
    build: (scene, _diff, rng) => {
      const forklifts = scene.objects.filter(
        (o) => o.type === 'forklift' && o.visibility.visibleFraction >= VISIBILITY_THRESHOLD,
      );
      const fA = forklifts[0]!;
      const fB = forklifts[1]!;
      const wording = rng.pick([
        `Which of ${fA.label} (${fA.displayTag}) or ${fB.label} (${fB.displayTag}) is closer in straight-line distance to the center of the Loading Bay? Return its label (${fA.displayTag} or ${fB.displayTag}).`,
        `Between ${fA.label} and ${fB.label}, which forklift is closer to the Loading Bay?`,
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'distance_comparison',
          candidateAId: fA.id,
          candidateBId: fB.id,
          targetId: 'loading_bay_1',
          targetKind: 'zone',
          tieEpsilonPx: TIE_EPSILON_PX,
        },
        aliasMap: buildForkliftAliasMap(scene, [fA.id, fB.id]),
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'count_partially_visible_forklifts',
    category: 'occlusion',
    answerType: 'integer',
    canInstantiate: (scene) => scene.objects.some((o) => o.type === 'forklift'),
    build: (_scene, _diff, rng) => {
      const wording = rng.pick([
        'How many forklifts are partially occluded underneath an overhead rack in this image?',
        'Count the forklifts that are only partially visible due to overlap with a warehouse rack.',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'occlusion_count',
          objectType: 'forklift',
          mode: 'partially_visible',
          partialMin: PARTIAL_OCCLUSION_MIN,
          visibleThreshold: VISIBILITY_THRESHOLD,
        },
        aliasMap: {},
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'nearest_worker_to_reachable_exit',
    category: 'multi_step',
    answerType: 'entity_id',
    canInstantiate: (scene) =>
      scene.objects.filter((o) => o.type === 'worker' && o.visibility.visibleFraction >= VISIBILITY_THRESHOLD).length >= 2 &&
      scene.objects.filter((o) => o.type === 'exit').length >= 2,
    build: (scene, _diff, rng) => {
      const workers = scene.objects.filter(
        (o) => o.type === 'worker' && o.visibility.visibleFraction >= VISIBILITY_THRESHOLD,
      );
      const exits = scene.objects.filter((o) => o.type === 'exit');
      const exitTargetMappings = exits.map((ex) => ({
        exitId: ex.id,
        exitLabel: ex.label ?? ex.id,
        navNodeId: String(ex.attributes.navNodeId ?? 'N_EXIT_1'),
      }));

      const wording = rng.pick([
        'First determine which exits have an unblocked aisle route from the Staging Zone origin, then identify which visible worker is closest to any reachable exit. Return the worker label.',
        'Which visible worker is nearest to an exit that remains reachable along unblocked warehouse aisles (avoiding red X barriers)? Return the worker label.',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'multi_step_reachable_nearest',
          startNodeId: 'N_ORIGIN',
          candidateWorkerIds: workers.map((w) => w.id),
          exitTargetMappings,
          tieEpsilonPx: TIE_EPSILON_PX,
        },
        aliasMap: buildWorkerAliasMap(scene),
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
  {
    templateId: 'unanswerable_fully_occluded_pallet',
    category: 'abstention',
    answerType: 'abstain',
    canInstantiate: (scene) => scene.objects.some((o) => o.id === 'pallet_hidden_probe'),
    build: (_scene, _diff, rng) => {
      const wording = rng.pick([
        'What color is Pallet Q (currently hidden beneath an opaque canopy) or can its exact coordinates be verified visually? If visual evidence is missing, abstain.',
        'Is Pallet Q positioned left or right of the opaque rack center? If Pallet Q is not visible in the image, set abstained to true.',
      ]);
      return {
        questionText: wording,
        program: {
          solver: 'unanswerable_occlusion',
          targetObjectId: 'pallet_hidden_probe',
          expectedVisibleFractionMax: 0.02,
          reason: 'Target pallet is 100% occluded beneath an opaque overhead canopy rack; pixel evidence is absent.',
        },
        aliasMap: {},
        numericTolerance: { abs: 0, rel: 0 },
      };
    },
  },
];

export function instantiateTask(params: {
  runId: string;
  scene: SceneGraph;
  category: TaskCategory;
  difficulty: DifficultyLevel;
  seedOffset: number;
  pairId?: string | null;
  pairRole?: BenchmarkTask['pairRole'];
  preferredTemplateId?: string;
}): BenchmarkTask {
  const rng = new SeededRNG(`${params.scene.seed}:${params.category}:${params.seedOffset}`);
  const effectiveCategory: TaskCategory =
    params.category === 'counterfactual' ? 'zone_relation' : params.category;

  let candidates = TASK_TEMPLATES.filter(
    (t) =>
      (params.preferredTemplateId ? t.templateId === params.preferredTemplateId : t.category === effectiveCategory) &&
      t.canInstantiate(params.scene, params.difficulty),
  );

  if (candidates.length === 0) {
    candidates = TASK_TEMPLATES.filter((t) => t.canInstantiate(params.scene, params.difficulty));
  }

  const template = rng.pick(candidates);
  const built = template.build(params.scene, params.difficulty, rng);
  const groundTruth = solveProgram(params.scene, built.program);

  const taskId = deterministicId(
    'task',
    params.runId,
    params.scene.sceneId,
    template.templateId,
    params.seedOffset,
    params.pairRole ?? 'single',
  );

  return {
    taskId,
    sceneId: params.scene.sceneId,
    runId: params.runId,
    category: params.category,
    difficulty: params.difficulty,
    templateId: template.templateId,
    questionText: built.questionText,
    answerType: built.program.solver === 'unanswerable_occlusion' || groundTruth.shouldAbstain ? 'abstain' : template.answerType,
    aliasMap: built.aliasMap,
    numericTolerance: built.numericTolerance,
    program: built.program,
    groundTruth,
    validity: {
      status: 'passed',
      checks: [],
      reasons: [],
      imageSwapTested: false,
      imageSwapPassed: false,
    },
    pairId: params.pairId ?? null,
    pairRole: params.pairRole ?? null,
    sceneDiff: null,
  };
}
