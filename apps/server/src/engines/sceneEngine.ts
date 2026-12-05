import {
  ENGINE_VERSIONS,
  type ChallengeOperator,
  type DecorativeMark,
  type DifficultyLevel,
  type NavEdge,
  type NavGraph,
  type NavNode,
  type ObjectType,
  type SceneGraph,
  type SceneObject,
  type SceneTheme,
  type WarehouseZone,
} from '../types/domain.ts';
import {
  bboxOverlaps,
  distance,
  isInsideCanvas,
  minDistanceBetweenPolygons,
  orientedBoxToPolygon,
  polygonBounds,
  polygonIntersectionMetrics,
  rectToPolygon,
} from './geometry.ts';
import { computeVisibilityMasks } from './maskRasterizer.ts';
import { SeededRNG } from './prng.ts';

export interface SceneGenerationOptions {
  sceneId: string;
  seed: number;
  width?: number;
  height?: number;
  difficultyTarget?: DifficultyLevel;
  challengeOperator?: ChallengeOperator;
  layoutTemplate?: SceneGraph['layoutTemplate'];
  forkliftCount?: number;
  workerCount?: number;
  palletCount?: number;
  rackCount?: number;
  blockRoute?: boolean;
  forceZoneIntersection?: boolean;
  forceContainment?: boolean;
  includeFullOcclusionTarget?: boolean;
  includePartialOcclusion?: boolean;
}

export const SCENE_THEMES: Record<SceneTheme['id'], SceneTheme> = {
  slate_cad: {
    id: 'slate_cad',
    floorColor: '#0F172A',
    gridColor: '#1E293B',
    aisleColor: '#172033',
    clutterSeed: 1,
  },
  amber_depot: {
    id: 'amber_depot',
    floorColor: '#171923',
    gridColor: '#242938',
    aisleColor: '#1D2230',
    clutterSeed: 2,
  },
  cool_blueprint: {
    id: 'cool_blueprint',
    floorColor: '#0B1526',
    gridColor: '#162844',
    aisleColor: '#112039',
    clutterSeed: 3,
  },
};

const OBJECT_DIMENSIONS: Record<ObjectType, { w: number; h: number; z: number; color: string }> = {
  pallet: { w: 42, h: 36, z: 20, color: '#D97706' },
  worker: { w: 24, h: 24, z: 30, color: '#84CC16' },
  forklift: { w: 58, h: 32, z: 40, color: '#F59E0B' },
  obstacle: { w: 36, h: 36, z: 50, color: '#EF4444' },
  rack: { w: 96, h: 42, z: 60, color: '#64748B' },
  exit: { w: 56, h: 20, z: 15, color: '#10B981' },
};

function makeZone(
  id: string,
  label: string,
  type: WarehouseZone['type'],
  x: number,
  y: number,
  width: number,
  height: number,
): WarehouseZone {
  const styles: Record<WarehouseZone['type'], { color: string; stroke: string }> = {
    restricted_zone: { color: 'rgba(244, 63, 94, 0.16)', stroke: '#F43F5E' },
    storage_zone: { color: 'rgba(56, 189, 248, 0.14)', stroke: '#38BDF8' },
    loading_bay: { color: 'rgba(16, 185, 129, 0.16)', stroke: '#10B981' },
    staging_zone: { color: 'rgba(167, 139, 250, 0.14)', stroke: '#A78BFA' },
  };
  const polygon = rectToPolygon(x, y, width, height);
  return {
    id,
    label,
    type,
    polygon,
    bbox: { x, y, width, height },
    color: styles[type].color,
    strokeColor: styles[type].stroke,
  };
}

function buildLayoutGeometry(
  layout: SceneGraph['layoutTemplate'],
  width: number,
  height: number,
): {
  zones: WarehouseZone[];
  nodes: NavNode[];
  edges: Array<{ id: string; from: string; to: string }>;
  exitConfigs: Array<{ id: string; label: string; displayTag: string; cx: number; cy: number; angleDeg: number; navNodeId: string }>;
} {
  const sx = width / 1024;
  const sy = height / 768;

  if (layout === 'bay_corridor') {
    const zones: WarehouseZone[] = [
      makeZone('restricted_zone_1', 'Restricted Zone', 'restricted_zone', Math.round(110 * sx), Math.round(130 * sy), Math.round(230 * sx), Math.round(190 * sy)),
      makeZone('storage_zone_B', 'Storage Zone B', 'storage_zone', Math.round(670 * sx), Math.round(130 * sy), Math.round(240 * sx), Math.round(200 * sy)),
      makeZone('loading_bay_1', 'Loading Bay', 'loading_bay', Math.round(660 * sx), Math.round(520 * sy), Math.round(250 * sx), Math.round(160 * sy)),
      makeZone('staging_zone_1', 'Staging Zone', 'staging_zone', Math.round(110 * sx), Math.round(510 * sy), Math.round(220 * sx), Math.round(170 * sy)),
    ];

    const nodes: NavNode[] = [
      { id: 'N_ORIGIN', x: Math.round(220 * sx), y: Math.round(410 * sy) },
      { id: 'N_MID_W', x: Math.round(440 * sx), y: Math.round(410 * sy) },
      { id: 'N_MID_E', x: Math.round(620 * sx), y: Math.round(410 * sy) },
      { id: 'N_NORTH', x: Math.round(520 * sx), y: Math.round(190 * sy) },
      { id: 'N_SOUTH', x: Math.round(520 * sx), y: Math.round(600 * sy) },
      { id: 'N_BAY', x: Math.round(780 * sx), y: Math.round(570 * sy), linkedBayId: 'loading_bay_1' },
      { id: 'N_EXIT_1', x: Math.round(520 * sx), y: Math.round(58 * sy), linkedExitId: 'exit_1' },
      { id: 'N_EXIT_2', x: Math.round(940 * sx), y: Math.round(410 * sy), linkedExitId: 'exit_2' },
    ];

    const edges = [
      { id: 'E_O_W', from: 'N_ORIGIN', to: 'N_MID_W' },
      { id: 'E_W_E', from: 'N_MID_W', to: 'N_MID_E' },
      { id: 'E_W_N', from: 'N_MID_W', to: 'N_NORTH' },
      { id: 'E_E_N', from: 'N_MID_E', to: 'N_NORTH' },
      { id: 'E_W_S', from: 'N_MID_W', to: 'N_SOUTH' },
      { id: 'E_S_BAY', from: 'N_SOUTH', to: 'N_BAY' },
      { id: 'E_E_BAY', from: 'N_MID_E', to: 'N_BAY' },
      { id: 'E_N_EX1', from: 'N_NORTH', to: 'N_EXIT_1' },
      { id: 'E_E_EX2', from: 'N_MID_E', to: 'N_EXIT_2' },
    ];

    const exitConfigs = [
      { id: 'exit_1', label: 'Exit 1', displayTag: 'E1', cx: Math.round(520 * sx), cy: Math.round(18 * sy), angleDeg: 0, navNodeId: 'N_EXIT_1' },
      { id: 'exit_2', label: 'Exit 2', displayTag: 'E2', cx: Math.round(1004 * sx), cy: Math.round(410 * sy), angleDeg: 90, navNodeId: 'N_EXIT_2' },
    ];

    return { zones, nodes, edges, exitConfigs };
  }

  if (layout === 'perimeter_loop') {
    const zones: WarehouseZone[] = [
      makeZone('restricted_zone_1', 'Restricted Zone', 'restricted_zone', Math.round(390 * sx), Math.round(280 * sy), Math.round(230 * sx), Math.round(190 * sy)),
      makeZone('storage_zone_B', 'Storage Zone B', 'storage_zone', Math.round(90 * sx), Math.round(100 * sy), Math.round(210 * sx), Math.round(200 * sy)),
      makeZone('loading_bay_1', 'Loading Bay', 'loading_bay', Math.round(730 * sx), Math.round(520 * sy), Math.round(210 * sx), Math.round(170 * sy)),
      makeZone('staging_zone_1', 'Staging Zone', 'staging_zone', Math.round(730 * sx), Math.round(100 * sy), Math.round(210 * sx), Math.round(170 * sy)),
    ];

    const nodes: NavNode[] = [
      { id: 'N_ORIGIN', x: Math.round(180 * sx), y: Math.round(620 * sy) },
      { id: 'N_NW', x: Math.round(340 * sx), y: Math.round(190 * sy) },
      { id: 'N_NE', x: Math.round(680 * sx), y: Math.round(190 * sy) },
      { id: 'N_SW', x: Math.round(340 * sx), y: Math.round(580 * sy) },
      { id: 'N_SE', x: Math.round(680 * sx), y: Math.round(580 * sy) },
      { id: 'N_BAY', x: Math.round(810 * sx), y: Math.round(580 * sy), linkedBayId: 'loading_bay_1' },
      { id: 'N_EXIT_1', x: Math.round(510 * sx), y: Math.round(56 * sy), linkedExitId: 'exit_1' },
      { id: 'N_EXIT_2', x: Math.round(510 * sx), y: Math.round(712 * sy), linkedExitId: 'exit_2' },
    ];

    const edges = [
      { id: 'E_O_SW', from: 'N_ORIGIN', to: 'N_SW' },
      { id: 'E_SW_NW', from: 'N_SW', to: 'N_NW' },
      { id: 'E_NW_NE', from: 'N_NW', to: 'N_NE' },
      { id: 'E_NE_SE', from: 'N_NE', to: 'N_SE' },
      { id: 'E_SW_SE', from: 'N_SW', to: 'N_SE' },
      { id: 'E_SE_BAY', from: 'N_SE', to: 'N_BAY' },
      { id: 'E_NW_EX1', from: 'N_NW', to: 'N_EXIT_1' },
      { id: 'E_NE_EX1', from: 'N_NE', to: 'N_EXIT_1' },
      { id: 'E_SW_EX2', from: 'N_SW', to: 'N_EXIT_2' },
      { id: 'E_SE_EX2', from: 'N_SE', to: 'N_EXIT_2' },
    ];

    const exitConfigs = [
      { id: 'exit_1', label: 'Exit 1', displayTag: 'E1', cx: Math.round(510 * sx), cy: Math.round(18 * sy), angleDeg: 0, navNodeId: 'N_EXIT_1' },
      { id: 'exit_2', label: 'Exit 2', displayTag: 'E2', cx: Math.round(510 * sx), cy: Math.round(750 * sy), angleDeg: 180, navNodeId: 'N_EXIT_2' },
    ];

    return { zones, nodes, edges, exitConfigs };
  }

  // Default: 'cross_aisle'
  const zones: WarehouseZone[] = [
    makeZone('restricted_zone_1', 'Restricted Zone', 'restricted_zone', Math.round(120 * sx), Math.round(110 * sy), Math.round(240 * sx), Math.round(200 * sy)),
    makeZone('storage_zone_B', 'Storage Zone B', 'storage_zone', Math.round(660 * sx), Math.round(110 * sy), Math.round(250 * sx), Math.round(210 * sy)),
    makeZone('loading_bay_1', 'Loading Bay', 'loading_bay', Math.round(670 * sx), Math.round(510 * sy), Math.round(240 * sx), Math.round(170 * sy)),
    makeZone('staging_zone_1', 'Staging Zone', 'staging_zone', Math.round(120 * sx), Math.round(510 * sy), Math.round(230 * sx), Math.round(170 * sy)),
  ];

  const nodes: NavNode[] = [
    { id: 'N_ORIGIN', x: Math.round(235 * sx), y: Math.round(595 * sy) },
    { id: 'N_SW', x: Math.round(430 * sx), y: Math.round(595 * sy) },
    { id: 'N_CENTER', x: Math.round(512 * sx), y: Math.round(390 * sy) },
    { id: 'N_NORTH', x: Math.round(512 * sx), y: Math.round(190 * sy) },
    { id: 'N_EAST', x: Math.round(780 * sx), y: Math.round(390 * sy) },
    { id: 'N_BAY', x: Math.round(780 * sx), y: Math.round(585 * sy), linkedBayId: 'loading_bay_1' },
    { id: 'N_EXIT_1', x: Math.round(512 * sx), y: Math.round(56 * sy), linkedExitId: 'exit_1' },
    { id: 'N_EXIT_2', x: Math.round(964 * sx), y: Math.round(390 * sy), linkedExitId: 'exit_2' },
  ];

  const edges = [
    { id: 'E_O_SW', from: 'N_ORIGIN', to: 'N_SW' },
    { id: 'E_SW_C', from: 'N_SW', to: 'N_CENTER' },
    { id: 'E_C_N', from: 'N_CENTER', to: 'N_NORTH' },
    { id: 'E_C_E', from: 'N_CENTER', to: 'N_EAST' },
    { id: 'E_E_BAY', from: 'N_EAST', to: 'N_BAY' },
    { id: 'E_SW_BAY', from: 'N_SW', to: 'N_BAY' },
    { id: 'E_N_EX1', from: 'N_NORTH', to: 'N_EXIT_1' },
    { id: 'E_E_EX2', from: 'N_EAST', to: 'N_EXIT_2' },
  ];

  const exitConfigs = [
    { id: 'exit_1', label: 'Exit 1', displayTag: 'E1', cx: Math.round(512 * sx), cy: Math.round(18 * sy), angleDeg: 0, navNodeId: 'N_EXIT_1' },
    { id: 'exit_2', label: 'Exit 2', displayTag: 'E2', cx: Math.round(1006 * sx), cy: Math.round(390 * sy), angleDeg: 90, navNodeId: 'N_EXIT_2' },
  ];

  return { zones, nodes, edges, exitConfigs };
}

function createSceneObject(params: {
  id: string;
  label: string | null;
  displayTag: string | null;
  type: ObjectType;
  cx: number;
  cy: number;
  angleDeg: number;
  variant?: string;
  color?: string;
  width?: number;
  height?: number;
  zOrder?: number;
  attributes?: Record<string, string | number | boolean>;
}): SceneObject {
  const spec = OBJECT_DIMENSIONS[params.type];
  const w = params.width ?? spec.w;
  const h = params.height ?? spec.h;
  const polygon = orientedBoxToPolygon(params.cx, params.cy, w, h, params.angleDeg);
  return {
    id: params.id,
    label: params.label,
    displayTag: params.displayTag,
    type: params.type,
    cx: Number(params.cx.toFixed(2)),
    cy: Number(params.cy.toFixed(2)),
    width: w,
    height: h,
    angleDeg: Number(params.angleDeg.toFixed(1)),
    zOrder: params.zOrder ?? spec.z,
    color: params.color ?? spec.color,
    variant: params.variant ?? 'standard',
    polygon,
    bbox: polygonBounds(polygon),
    attributes: params.attributes ?? {},
    visibility: {
      totalProjectedPixels: 0,
      visiblePixels: 0,
      visibleFraction: 1,
      visibilityClass: 'visible',
      occludedBy: [],
    },
  };
}

function canPlaceWithoutCollision(
  candidate: SceneObject,
  existing: readonly SceneObject[],
  width: number,
  height: number,
  minPad = 12,
): boolean {
  if (!isInsideCanvas(candidate.polygon, width, height, 28)) return false;
  for (const other of existing) {
    if (!bboxOverlaps(candidate.bbox, other.bbox, minPad)) continue;
    const dist = minDistanceBetweenPolygons(candidate.polygon, other.polygon);
    if (dist < minPad) return false;
  }
  return true;
}

export function recomputeSceneMasks(scene: SceneGraph): SceneGraph {
  const mask = computeVisibilityMasks(
    scene.objects,
    scene.coordinateSystem.width,
    scene.coordinateSystem.height,
  );
  const updatedObjects = scene.objects.map((obj) => ({
    ...obj,
    visibility: mask.statsById.get(obj.id) ?? obj.visibility,
  }));
  return {
    ...scene,
    objects: updatedObjects,
  };
}

export function generateScene(opts: SceneGenerationOptions): SceneGraph {
  const rng = new SeededRNG(`${opts.seed}:${opts.sceneId}:${ENGINE_VERSIONS.generator}`);
  const width = opts.width ?? 1024;
  const height = opts.height ?? 768;
  const difficulty = opts.difficultyTarget ?? 'medium';
  const operator = opts.challengeOperator ?? 'none';

  const layouts: SceneGraph['layoutTemplate'][] = ['cross_aisle', 'bay_corridor', 'perimeter_loop'];
  const layoutTemplate = opts.layoutTemplate ?? rng.pick(layouts);
  const theme: SceneTheme = { ...SCENE_THEMES.slate_cad };

  const layoutData = buildLayoutGeometry(layoutTemplate, width, height);
  const nodeMap = new Map(layoutData.nodes.map((n) => [n.id, n]));

  const objects: SceneObject[] = [];
  const intentionalOverlaps: SceneGraph['intentionalOverlaps'] = [];

  // 1. Place exits along perimeter
  for (const ex of layoutData.exitConfigs) {
    objects.push(
      createSceneObject({
        id: ex.id,
        label: ex.label,
        displayTag: ex.displayTag,
        type: 'exit',
        cx: ex.cx,
        cy: ex.cy,
        angleDeg: ex.angleDeg,
        attributes: { navNodeId: ex.navNodeId },
      }),
    );
  }

  // 2. Build nav edges and optionally place route blockers
  const navEdges: NavEdge[] = layoutData.edges.map((e) => {
    const a = nodeMap.get(e.from)!;
    const b = nodeMap.get(e.to)!;
    return {
      id: e.id,
      from: e.from,
      to: e.to,
      blocked: false,
      lengthPx: Number(distance(a, b).toFixed(2)),
    };
  });

  const blockMode = opts.blockRoute ?? rng.next() < 0.52;
  if (blockMode) {
    // Either block primary path to bay or block an exit branch
    const candidateEdges = navEdges.filter((e) =>
      ['E_E_BAY', 'E_SW_BAY', 'E_S_BAY', 'E_N_EX1', 'E_E_EX2', 'E_SE_BAY', 'E_SW_SE', 'E_NW_EX1', 'E_NE_EX1'].includes(e.id),
    );
    const chosen = rng.shuffle(candidateEdges).slice(0, difficulty === 'easy' ? 1 : 2);
    chosen.forEach((edge, i) => {
      const a = nodeMap.get(edge.from)!;
      const b = nodeMap.get(edge.to)!;
      const t = rng.float(0.38, 0.62);
      const bx = a.x + (b.x - a.x) * t;
      const by = a.y + (b.y - a.y) * t;
      const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      const obsId = `obstacle_barrier_${i + 1}`;
      edge.blocked = true;
      edge.blockerId = obsId;
      objects.push(
        createSceneObject({
          id: obsId,
          label: `Barrier ${i + 1}`,
          displayTag: 'X',
          type: 'obstacle',
          cx: bx,
          cy: by,
          angleDeg: angle,
          width: 42,
          height: 22,
          variant: 'route_barrier',
          attributes: { blockedEdgeId: edge.id },
        }),
      );
    });
  }

  const navGraph: NavGraph = { nodes: layoutData.nodes, edges: navEdges };

  // 3. Place Forklift A near or inside Restricted Zone (controlled by near_boundary or forceZoneIntersection)
  const restricted = layoutData.zones.find((z) => z.id === 'restricted_zone_1')!;
  const rzRight = restricted.bbox.x + restricted.bbox.width;
  const rzCenterY = restricted.bbox.y + restricted.bbox.height * rng.float(0.35, 0.68);
  const forkliftAInside = opts.forceZoneIntersection ?? rng.next() < 0.5;

  let faCx: number;
  if (operator === 'near_boundary') {
    // 4px..8px margin across right boundary of Restricted Zone (half width is 29)
    faCx = forkliftAInside ? rzRight - 18 : rzRight + 35;
  } else {
    faCx = forkliftAInside ? rzRight - 36 : rzRight + 62;
  }

  const forkliftA = createSceneObject({
    id: 'forklift_A',
    label: 'Forklift A',
    displayTag: 'A',
    type: 'forklift',
    cx: faCx,
    cy: rzCenterY,
    angleDeg: rng.pick([0, 90, 180, -15, 15]),
    attributes: { role: 'primary_subject', nearBoundary: operator === 'near_boundary' },
  });
  objects.push(forkliftA);

  // 4. Place Pallet P1 inside or partially overlapping Storage Zone B (for containment queries)
  const storageB = layoutData.zones.find((z) => z.id === 'storage_zone_B')!;
  const sbLeft = storageB.bbox.x;
  const sbCenterY = storageB.bbox.y + storageB.bbox.height * rng.float(0.32, 0.72);
  const p1Contained = opts.forceContainment ?? rng.next() < 0.5;
  let p1Cx: number;
  if (operator === 'near_boundary') {
    p1Cx = p1Contained ? sbLeft + 27 : sbLeft + 11; // half width 21 -> margin +6 vs -10 crossing boundary
  } else {
    p1Cx = p1Contained ? sbLeft + 52 : sbLeft + 4;
  }

  const pallet1 = createSceneObject({
    id: 'pallet_1',
    label: 'Pallet 1',
    displayTag: 'P1',
    type: 'pallet',
    cx: p1Cx,
    cy: sbCenterY,
    angleDeg: 0,
    attributes: { role: 'containment_subject' },
  });
  objects.push(pallet1);

  // Reserve counterfactual landing slots across zone boundaries so secondary objects never block counterfactual translations
  const reservedSlots: SceneObject[] = [
    createSceneObject({ id: '_res_fa_in', label: null, displayTag: null, type: 'forklift', cx: rzRight - 36, cy: rzCenterY, angleDeg: 0, width: 72, height: 68 }),
    createSceneObject({ id: '_res_fa_out', label: null, displayTag: null, type: 'forklift', cx: rzRight + 48, cy: rzCenterY, angleDeg: 0, width: 76, height: 68 }),
    createSceneObject({ id: '_res_p1_in', label: null, displayTag: null, type: 'pallet', cx: sbLeft + 52, cy: sbCenterY, angleDeg: 0, width: 56, height: 52 }),
    createSceneObject({ id: '_res_p1_out', label: null, displayTag: null, type: 'pallet', cx: sbLeft + 4, cy: sbCenterY, angleDeg: 0, width: 56, height: 52 }),
  ];
  const placementObstacles = () => [...objects, ...reservedSlots];

  // 5. Place remaining Forklifts (B, C, ...) with strict collision checks
  const targetForklifts =
    opts.forkliftCount ??
    (difficulty === 'easy' ? rng.int(2, 3) : difficulty === 'expert' ? rng.int(4, 6) : rng.int(3, 5));
  const tags = ['B', 'C', 'D', 'E', 'F'];
  for (let i = 1; i < targetForklifts; i++) {
    const tag = tags[i - 1] ?? `F${i + 1}`;
    const fid = `forklift_${tag}`;
    for (let attempt = 0; attempt < 90; attempt++) {
      const cx = rng.float(90, width - 90);
      const cy = rng.float(90, height - 90);
      const angleDeg = rng.pick([0, 45, 90, 135, 180, -45]);
      const cand = createSceneObject({
        id: fid,
        label: `Forklift ${tag}`,
        displayTag: tag,
        type: 'forklift',
        cx,
        cy,
        angleDeg,
        color: operator === 'similar_distractors' ? '#FB923C' : '#F59E0B',
      });
      // Avoid accidental restricted zone overlap for other forklifts so queries stay crisp
      const rzInter = polygonIntersectionMetrics(cand.polygon, restricted.polygon);
      if (rzInter.intersects) continue;
      if (canPlaceWithoutCollision(cand, placementObstacles(), width, height, 18)) {
        objects.push(cand);
        break;
      }
    }
  }

  // 6. Place Workers (W1, W2, ...)
  const targetWorkers =
    opts.workerCount ?? (difficulty === 'easy' ? 2 : difficulty === 'medium' ? 3 : rng.int(4, 5));
  for (let i = 0; i < targetWorkers; i++) {
    const wid = `worker_${i + 1}`;
    const tag = `W${i + 1}`;
    for (let attempt = 0; attempt < 90; attempt++) {
      const cx = rng.float(80, width - 80);
      const cy = rng.float(85, height - 85);
      const cand = createSceneObject({
        id: wid,
        label: `Worker ${tag}`,
        displayTag: tag,
        type: 'worker',
        cx,
        cy,
        angleDeg: rng.float(0, 360),
      });
      if (canPlaceWithoutCollision(cand, placementObstacles(), width, height, 20)) {
        objects.push(cand);
        break;
      }
    }
  }

  // 7. Place Pallets & Racks (and optional Distractors/Clutter)
  const targetPallets =
    opts.palletCount ?? (operator === 'high_density' ? rng.int(6, 8) : rng.int(2, 4));
  for (let i = 1; i < targetPallets; i++) {
    const pid = `pallet_${i + 1}`;
    for (let attempt = 0; attempt < 80; attempt++) {
      const cx = rng.float(80, width - 80);
      const cy = rng.float(80, height - 80);
      const cand = createSceneObject({
        id: pid,
        label: null,
        displayTag: null,
        type: 'pallet',
        cx,
        cy,
        angleDeg: rng.pick([0, 90]),
      });
      if (canPlaceWithoutCollision(cand, placementObstacles(), width, height, 14)) {
        objects.push(cand);
        break;
      }
    }
  }

  const targetRacks = opts.rackCount ?? (difficulty === 'easy' ? 2 : rng.int(3, 4));
  for (let i = 0; i < targetRacks; i++) {
    const rid = `rack_${i + 1}`;
    for (let attempt = 0; attempt < 80; attempt++) {
      const cx = rng.float(110, width - 110);
      const cy = rng.float(110, height - 110);
      const cand = createSceneObject({
        id: rid,
        label: null,
        displayTag: null,
        type: 'rack',
        cx,
        cy,
        angleDeg: rng.pick([0, 90]),
      });
      // Keep racks off nav edges so aisles remain clear
      const nearNav = navGraph.nodes.some((n) => distance(n, { x: cx, y: cy }) < 62);
      if (nearNav) continue;
      if (canPlaceWithoutCollision(cand, placementObstacles(), width, height, 20)) {
        objects.push(cand);
        break;
      }
    }
  }

  // 8. Intentional Occlusion Support (PRD Section 5.1 & 5.6)
  if (opts.includePartialOcclusion || operator === 'partial_occlusion') {
    const forklifts = objects.filter((o) => o.type === 'forklift' && o.id !== 'forklift_A');
    const target = forklifts[0] ?? forkliftA;
    const occluderId = 'rack_occluder_partial';
    // Cover ~45% of the target forklift with an elevated gantry rack (higher z-order)
    const occRack = createSceneObject({
      id: occluderId,
      label: null,
      displayTag: null,
      type: 'rack',
      cx: target.cx + 22,
      cy: target.cy - 10,
      angleDeg: 0,
      width: 68,
      height: 44,
      zOrder: 65,
      variant: 'overhead_gantry',
      color: '#475569',
      attributes: { intentionalOccluder: true },
    });
    if (isInsideCanvas(occRack.polygon, width, height, 10)) {
      objects.push(occRack);
      intentionalOverlaps.push({
        foregroundId: occluderId,
        backgroundId: target.id,
        purpose: 'partial_occlusion_visibility_test',
      });
    }
  }

  if (opts.includeFullOcclusionTarget || operator === 'full_occlusion_unanswerable') {
    // Place a hidden pallet & worker completely beneath an opaque overhead canopy rack (0% visible pixels!)
    // Used ONLY for abstention / insufficient-evidence testing (RQ5 & Section 5.6)
    const hiddenId = 'pallet_hidden_probe';
    const canopyId = 'rack_canopy_opaque';
    const cx = Math.round(width * 0.44);
    const cy = Math.round(height * 0.72);
    const hiddenPallet = createSceneObject({
      id: hiddenId,
      label: 'Pallet Q',
      displayTag: 'Q',
      type: 'pallet',
      cx,
      cy,
      angleDeg: 0,
      width: 34,
      height: 28,
      zOrder: 20,
      attributes: { hiddenAbstentionTarget: true },
    });
    const canopy = createSceneObject({
      id: canopyId,
      label: null,
      displayTag: null,
      type: 'rack',
      cx,
      cy,
      angleDeg: 0,
      width: 108,
      height: 62,
      zOrder: 70,
      variant: 'opaque_canopy',
      color: '#334155',
      attributes: { intentionalFullOccluder: true },
    });
    objects.push(hiddenPallet, canopy);
    intentionalOverlaps.push({
      foregroundId: canopyId,
      backgroundId: hiddenId,
      purpose: 'full_occlusion_abstention_probe',
    });
  }

  // 9. Optional irrelevant visual clutter (must never change ground truth)
  const decorations: DecorativeMark[] = [];
  const decoCount = operator === 'irrelevant_clutter' ? 14 : 4;
  for (let i = 0; i < decoCount; i++) {
    decorations.push({
      id: `deco_${i + 1}`,
      kind: rng.pick(['floor_stripe', 'skid_mark', 'scuff']),
      x: rng.float(60, width - 120),
      y: rng.float(60, height - 100),
      width: rng.float(22, 65),
      height: rng.float(4, 9),
      angleDeg: rng.float(-45, 45),
      color: operator === 'irrelevant_clutter' ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.12)',
    });
  }

  const rawScene: SceneGraph = {
    sceneId: opts.sceneId,
    seed: opts.seed,
    generatorVersion: ENGINE_VERSIONS.generator,
    rendererVersion: ENGINE_VERSIONS.renderer,
    coordinateSystem: {
      origin: 'top_left',
      units: 'px',
      pxPerMeter: 16,
      width,
      height,
    },
    layoutTemplate,
    theme,
    zones: layoutData.zones,
    navGraph,
    objects,
    decorations,
    intentionalOverlaps,
    challengeMetadata: {
      operator,
      difficultyTarget: difficulty,
      params: {
        forkliftCount: objects.filter((o) => o.type === 'forklift').length,
        workerCount: objects.filter((o) => o.type === 'worker').length,
        blockedEdges: navEdges.filter((e) => e.blocked).length,
      },
    },
  };

  return recomputeSceneMasks(rawScene);
}
