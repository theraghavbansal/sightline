import {
  type BenchmarkTask,
  type CounterfactualOperator,
  type SceneDiff,
  type SceneGraph,
} from '../types/domain.ts';
import {
  distance,
  isInsideCanvas,
  minDistanceBetweenPolygons,
  orientedBoxToPolygon,
  polygonBounds,
  polygonIntersectionMetrics,
} from './geometry.ts';
import { solveProgram } from './groundTruthEngine.ts';
import { deterministicId, SeededRNG } from './prng.ts';
import { recomputeSceneMasks, SCENE_THEMES } from './sceneEngine.ts';

function cloneScene(scene: SceneGraph): SceneGraph {
  return JSON.parse(JSON.stringify(scene)) as SceneGraph;
}

export interface CounterfactualPairResult {
  pairId: string;
  baseScene: SceneGraph;
  modifiedScene: SceneGraph;
  baseTask: BenchmarkTask;
  modifiedTask: BenchmarkTask;
  diff: SceneDiff;
  valid: boolean;
  rejectionReason?: string;
}

/**
 * Generates a paired counterfactual test from a base scene + task.
 * Guarantees exactly one controlled operator transformation, independent GT recomputation,
 * and strict validation that change pairs change GT and invariant pairs preserve GT.
 */
export function buildCounterfactualPair(params: {
  runId: string;
  baseScene: SceneGraph;
  baseTask: BenchmarkTask;
  operator: CounterfactualOperator;
  pairIndex: number;
}): CounterfactualPairResult {
  const pairId = deterministicId('pair', params.runId, params.baseTask.taskId, params.operator, params.pairIndex);
  const modifiedScene = cloneScene(params.baseScene);
  modifiedScene.sceneId = deterministicId('scene', params.baseScene.sceneId, 'cf', params.pairIndex);

  const changes: SceneDiff['changes'] = [];
  let targetObjectId = 'scene_theme';
  let summary = '';
  let pairType: 'change' | 'invariant' = 'change';
  let expectedAnswerChange = true;

  if (params.operator === 'move_across_zone_boundary') {
    pairType = 'change';
    expectedAnswerChange = true;
    targetObjectId = 'forklift_A';
    const fa = modifiedScene.objects.find((o) => o.id === 'forklift_A');
    const rz = modifiedScene.zones.find((z) => z.id === 'restricted_zone_1');
    if (fa && rz) {
      const rzRight = rz.bbox.x + rz.bbox.width;
      const before = { cx: fa.cx, cy: fa.cy };
      const currentlyIntersects = polygonIntersectionMetrics(fa.polygon, rz.polygon).intersects;
      // Translate across the right edge of restricted zone cleanly
      const newCx = currentlyIntersects ? rzRight + 44 : rzRight - 36;
      fa.cx = Number(newCx.toFixed(2));
      fa.polygon = orientedBoxToPolygon(fa.cx, fa.cy, fa.width, fa.height, fa.angleDeg);
      fa.bbox = polygonBounds(fa.polygon);
      changes.push({ field: 'objects[forklift_A].cx', before: before.cx, after: fa.cx });
      summary = currentlyIntersects
        ? `Translated Forklift A out of Restricted Zone (+${(fa.cx - before.cx).toFixed(1)}px along X)`
        : `Translated Forklift A across Restricted Zone boundary (${(fa.cx - before.cx).toFixed(1)}px along X)`;
    }
  } else if (params.operator === 'move_across_containment_boundary') {
    pairType = 'change';
    expectedAnswerChange = true;
    targetObjectId = 'pallet_1';
    const p1 = modifiedScene.objects.find((o) => o.id === 'pallet_1');
    const sb = modifiedScene.zones.find((z) => z.id === 'storage_zone_B');
    if (p1 && sb) {
      const sbLeft = sb.bbox.x;
      const beforeCx = p1.cx;
      const currentlyContained = polygonIntersectionMetrics(p1.polygon, sb.polygon).containmentRatioAInB >= 0.995;
      p1.cx = Number((currentlyContained ? sbLeft + 4 : sbLeft + 52).toFixed(2));
      p1.polygon = orientedBoxToPolygon(p1.cx, p1.cy, p1.width, p1.height, p1.angleDeg);
      p1.bbox = polygonBounds(p1.polygon);
      changes.push({ field: 'objects[pallet_1].cx', before: beforeCx, after: p1.cx });
      summary = currentlyContained
        ? `Shifted Pallet P1 straddling Storage Zone B boundary (${(p1.cx - beforeCx).toFixed(1)}px)`
        : `Shifted Pallet P1 strictly inside Storage Zone B (+${(p1.cx - beforeCx).toFixed(1)}px)`;
    }
  } else if (params.operator === 'toggle_route_blocker') {
    pairType = 'change';
    expectedAnswerChange = true;
    // Flip reachability to Loading Bay by blocking or clearing edges on its active route
    const bayNode = modifiedScene.navGraph.nodes.find((n) => n.id === 'N_BAY');
    const bayEdges = modifiedScene.navGraph.edges.filter((e) => e.from === 'N_BAY' || e.to === 'N_BAY');
    const baseGt = solveProgram(params.baseScene, params.baseTask.program);
    const wasReachable = baseGt.value === true;

    if (wasReachable) {
      // Block all direct edges into N_BAY so Loading Bay becomes unreachable
      bayEdges.forEach((edge, idx) => {
        if (!edge.blocked) {
          edge.blocked = true;
          const obsId = `obstacle_cf_barrier_${idx + 1}`;
          edge.blockerId = obsId;
          const a = modifiedScene.navGraph.nodes.find((n) => n.id === edge.from)!;
          const b = modifiedScene.navGraph.nodes.find((n) => n.id === edge.to)!;
          const bx = Number(((a.x + b.x) / 2).toFixed(2));
          const by = Number(((a.y + b.y) / 2).toFixed(2));
          const angle = Number(((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI).toFixed(1));
          const poly = orientedBoxToPolygon(bx, by, 42, 22, angle);
          modifiedScene.objects.push({
            id: obsId,
            label: `CF Barrier ${idx + 1}`,
            displayTag: 'X',
            type: 'obstacle',
            cx: bx,
            cy: by,
            width: 42,
            height: 22,
            angleDeg: angle,
            zOrder: 50,
            color: '#EF4444',
            variant: 'route_barrier',
            polygon: poly,
            bbox: polygonBounds(poly),
            attributes: { blockedEdgeId: edge.id },
            visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] },
          });
          changes.push({ field: `navGraph.edges[${edge.id}].blocked`, before: false, after: true });
        }
      });
      targetObjectId = bayNode?.id ?? 'N_BAY';
      summary = `Placed hazard barrier(s) blocking aisle routes into Loading Bay`;
    } else {
      // Clear blocked edges leading to N_BAY
      const removedIds: string[] = [];
      for (const edge of modifiedScene.navGraph.edges) {
        if (edge.blocked) {
          edge.blocked = false;
          if (edge.blockerId) removedIds.push(edge.blockerId);
          changes.push({ field: `navGraph.edges[${edge.id}].blocked`, before: true, after: false });
          edge.blockerId = undefined;
        }
      }
      modifiedScene.objects = modifiedScene.objects.filter((o) => !removedIds.includes(o.id));
      targetObjectId = removedIds[0] ?? 'navGraph';
      summary = `Cleared aisle hazard barrier(s) restoring unblocked path to Loading Bay`;
    }
  } else if (params.operator === 'shift_nearest_candidate') {
    pairType = 'change';
    expectedAnswerChange = true;
    const baseGt = solveProgram(params.baseScene, params.baseTask.program);
    const candidates = (baseGt.evidence.candidates as Array<{ id: string; distancePx: number }> | undefined) ?? [];
    const second = candidates[1];
    const targetPoint = baseGt.evidence.targetPoint as { x: number; y: number } | undefined;
    const worker = second ? modifiedScene.objects.find((o) => o.id === second.id) : undefined;
    if (worker && targetPoint && candidates[0]) {
      targetObjectId = worker.id;
      const before = { cx: worker.cx, cy: worker.cy };
      // Move runner-up 45% closer to target than current winner
      const dx = targetPoint.x - worker.cx;
      const dy = targetPoint.y - worker.cy;
      const distNow = distance({ x: worker.cx, y: worker.cy }, targetPoint);
      const desiredDist = Math.max(36, candidates[0].distancePx - 36);
      const scale = distNow > 1 ? (distNow - desiredDist) / distNow : 0;
      worker.cx = Number((worker.cx + dx * scale).toFixed(2));
      worker.cy = Number((worker.cy + dy * scale).toFixed(2));
      worker.polygon = orientedBoxToPolygon(worker.cx, worker.cy, worker.width, worker.height, worker.angleDeg);
      worker.bbox = polygonBounds(worker.polygon);
      changes.push({ field: `objects[${worker.id}].position`, before, after: { cx: worker.cx, cy: worker.cy } });
      summary = `Moved ${worker.label ?? worker.id} closer to exit, overtaking previous nearest candidate`;
    }
  } else if (params.operator === 'occlude_target_object') {
    pairType = 'change';
    expectedAnswerChange = true;
    const forklift = modifiedScene.objects.find(
      (o) => o.type === 'forklift' && o.visibility.visibleFraction >= 0.45 && o.id !== 'forklift_A',
    ) ?? modifiedScene.objects.find((o) => o.type === 'forklift');
    if (forklift) {
      targetObjectId = forklift.id;
      const rackId = 'rack_cf_occluder';
      const poly = orientedBoxToPolygon(forklift.cx, forklift.cy, 88, 56, 0);
      modifiedScene.objects.push({
        id: rackId,
        label: null,
        displayTag: null,
        type: 'rack',
        cx: forklift.cx,
        cy: forklift.cy,
        width: 88,
        height: 56,
        angleDeg: 0,
        zOrder: 75,
        color: '#334155',
        variant: 'opaque_canopy',
        polygon: poly,
        bbox: polygonBounds(poly),
        attributes: { intentionalOccluder: true },
        visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] },
      });
      modifiedScene.intentionalOverlaps.push({
        foregroundId: rackId,
        backgroundId: forklift.id,
        purpose: 'counterfactual_occlusion_count_change',
      });
      changes.push({ field: 'objects[added_occluder]', before: null, after: rackId });
      summary = `Added opaque overhead rack covering ${forklift.label ?? forklift.id} (reducing visible forklift count)`;
    }
  } else if (params.operator === 'recolor_floor_theme') {
    pairType = 'invariant';
    expectedAnswerChange = false;
    targetObjectId = 'theme';
    const beforeTheme = modifiedScene.theme.id;
    const nextThemeId =
      beforeTheme === 'slate_cad' ? 'cool_blueprint' : beforeTheme === 'cool_blueprint' ? 'amber_depot' : 'slate_cad';
    modifiedScene.theme = { ...SCENE_THEMES[nextThemeId] };
    changes.push({ field: 'theme.id', before: beforeTheme, after: nextThemeId });
    summary = `Irrelevant floor palette shift (${beforeTheme} -> ${nextThemeId}); geometry untouched`;
  } else {
    // 'shift_irrelevant_clutter'
    pairType = 'invariant';
    expectedAnswerChange = false;
    targetObjectId = 'decorations';
    const rng = new SeededRNG(`${modifiedScene.seed}:inv:${params.pairIndex}`);
    const beforeCount = modifiedScene.decorations.length;
    for (let i = 0; i < 6; i++) {
      modifiedScene.decorations.push({
        id: `deco_inv_${i + 1}`,
        kind: 'floor_stripe',
        x: rng.float(80, modifiedScene.coordinateSystem.width - 140),
        y: rng.float(80, modifiedScene.coordinateSystem.height - 120),
        width: rng.float(25, 55),
        height: 6,
        angleDeg: rng.float(-30, 30),
        color: 'rgba(148, 163, 184, 0.22)',
      });
    }
    changes.push({ field: 'decorations.length', before: beforeCount, after: modifiedScene.decorations.length });
    summary = `Added irrelevant floor scuff stripes (non-blocking visual clutter); ground truth invariant`;
  }

  const finalModifiedScene = recomputeSceneMasks(modifiedScene);

  // Clone and update task program for modified scene (especially blockedEdgeIds if route changed)
  const modifiedProgram = JSON.parse(JSON.stringify(params.baseTask.program)) as typeof params.baseTask.program;
  if (modifiedProgram.solver === 'graph_reachability') {
    modifiedProgram.blockedEdgeIds = finalModifiedScene.navGraph.edges
      .filter((e) => e.blocked)
      .map((e) => e.id);
  }

  const baseGt = solveProgram(params.baseScene, params.baseTask.program);
  const modGt = solveProgram(finalModifiedScene, modifiedProgram);

  const diff: SceneDiff = {
    operator: params.operator,
    pairType,
    targetObjectId,
    expectedAnswerChange,
    changes,
    summary,
  };

  let valid = true;
  let rejectionReason: string | undefined;

  if (changes.length === 0) {
    valid = false;
    rejectionReason = 'Operator produced zero scene changes';
  } else if (pairType === 'change' && baseGt.value === modGt.value) {
    valid = false;
    rejectionReason = `Change pair failed contract: ground truth remained ${String(baseGt.value)}`;
  } else if (pairType === 'invariant' && baseGt.value !== modGt.value) {
    valid = false;
    rejectionReason = `Invariant pair failed contract: ground truth mutated from ${String(baseGt.value)} to ${String(modGt.value)}`;
  } else if (modGt.tieDetected) {
    valid = false;
    rejectionReason = `Modified scene introduced a geometric tie (margin=${modGt.tieMarginPx}px)`;
  } else {
    // Verify counterfactual edit preserved collision-free and bounds-valid invariants
    const intentional = new Set(
      finalModifiedScene.intentionalOverlaps.map((o) => `${o.foregroundId}::${o.backgroundId}`),
    );
    const { width, height } = finalModifiedScene.coordinateSystem;
    for (let i = 0; i < finalModifiedScene.objects.length && valid; i++) {
      const a = finalModifiedScene.objects[i]!;
      if (a.type !== 'exit' && !isInsideCanvas(a.polygon, width, height, 4)) {
        valid = false;
        rejectionReason = `Counterfactual edit placed ${a.id} outside canvas bounds`;
        break;
      }
      for (let j = i + 1; j < finalModifiedScene.objects.length; j++) {
        const b = finalModifiedScene.objects[j]!;
        if (intentional.has(`${a.id}::${b.id}`) || intentional.has(`${b.id}::${a.id}`)) continue;
        if (minDistanceBetweenPolygons(a.polygon, b.polygon) < 0.5) {
          valid = false;
          rejectionReason = `Counterfactual edit caused unintended collision between ${a.id} and ${b.id}`;
          break;
        }
      }
    }
  }

  const baseTaskUpdated: BenchmarkTask = {
    ...params.baseTask,
    groundTruth: baseGt,
    pairId,
    pairRole: 'base',
    sceneDiff: diff,
  };

  const modifiedTask: BenchmarkTask = {
    ...params.baseTask,
    taskId: deterministicId('task', params.runId, finalModifiedScene.sceneId, params.baseTask.templateId, pairId, pairType),
    sceneId: finalModifiedScene.sceneId,
    program: modifiedProgram,
    groundTruth: modGt,
    pairId,
    pairRole: pairType,
    sceneDiff: diff,
  };

  return {
    pairId,
    baseScene: params.baseScene,
    modifiedScene: finalModifiedScene,
    baseTask: baseTaskUpdated,
    modifiedTask,
    diff,
    valid,
    rejectionReason,
  };
}
