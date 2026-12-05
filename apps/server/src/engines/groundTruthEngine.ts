import {
  ENGINE_VERSIONS,
  PARTIAL_OCCLUSION_MIN,
  VISIBILITY_THRESHOLD,
  type ExecutableProgram,
  type GroundTruthResult,
  type Point2D,
  type SceneGraph,
  type SceneObject,
} from '../types/domain.ts';
import {
  distance,
  minBoundaryMargin,
  polygonCentroid,
  polygonIntersectionMetrics,
} from './geometry.ts';

function getEntityCentroid(
  scene: SceneGraph,
  targetId: string,
  targetKind: 'object' | 'zone',
): { point: Point2D; label: string } {
  if (targetKind === 'object') {
    const obj = scene.objects.find((o) => o.id === targetId);
    if (!obj) throw new Error(`Target object not found: ${targetId}`);
    return { point: { x: obj.cx, y: obj.cy }, label: obj.label ?? obj.id };
  }
  const zone = scene.zones.find((z) => z.id === targetId);
  if (!zone) throw new Error(`Target zone not found: ${targetId}`);
  return { point: polygonCentroid(zone.polygon), label: zone.label };
}

function shortestNavPath(
  scene: SceneGraph,
  startNodeId: string,
  targetNodeId: string,
  blockedEdgeIds: readonly string[],
): {
  reachable: boolean;
  pathNodes: string[];
  pathCoords: Point2D[];
  pathLengthPx: number;
} {
  const blockedSet = new Set(blockedEdgeIds);
  const nodeMap = new Map(scene.navGraph.nodes.map((n) => [n.id, n]));
  const adj = new Map<string, Array<{ to: string; len: number }>>();

  for (const node of scene.navGraph.nodes) {
    adj.set(node.id, []);
  }
  for (const edge of scene.navGraph.edges) {
    if (edge.blocked || blockedSet.has(edge.id)) continue;
    adj.get(edge.from)?.push({ to: edge.to, len: edge.lengthPx });
    adj.get(edge.to)?.push({ to: edge.from, len: edge.lengthPx });
  }

  // Dijkstra shortest unblocked path
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const visited = new Set<string>();

  for (const node of scene.navGraph.nodes) {
    dist.set(node.id, Infinity);
    prev.set(node.id, null);
  }
  dist.set(startNodeId, 0);

  while (true) {
    let bestNode: string | null = null;
    let bestDist = Infinity;
    for (const [nid, d] of dist.entries()) {
      if (!visited.has(nid) && d < bestDist) {
        bestDist = d;
        bestNode = nid;
      }
    }
    if (bestNode === null || bestNode === targetNodeId) break;
    visited.add(bestNode);

    for (const edge of adj.get(bestNode) ?? []) {
      if (visited.has(edge.to)) continue;
      const alt = bestDist + edge.len;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, bestNode);
      }
    }
  }

  const finalDist = dist.get(targetNodeId) ?? Infinity;
  if (!Number.isFinite(finalDist)) {
    return { reachable: false, pathNodes: [], pathCoords: [], pathLengthPx: Infinity };
  }

  const pathNodes: string[] = [];
  let curr: string | null = targetNodeId;
  while (curr !== null) {
    pathNodes.unshift(curr);
    curr = prev.get(curr) ?? null;
  }

  const pathCoords = pathNodes
    .map((id) => nodeMap.get(id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
    .map((n) => ({ x: n.x, y: n.y }));

  return {
    reachable: true,
    pathNodes,
    pathCoords,
    pathLengthPx: Number(finalDist.toFixed(2)),
  };
}

function isObjectVisible(obj: SceneObject, threshold = VISIBILITY_THRESHOLD): boolean {
  return obj.visibility.visibleFraction >= threshold;
}

function isObjectPartiallyVisible(
  obj: SceneObject,
  partialMin = PARTIAL_OCCLUSION_MIN,
  upperMax = 0.92,
): boolean {
  return (
    obj.visibility.visibleFraction >= partialMin &&
    obj.visibility.visibleFraction < upperMax &&
    obj.visibility.occludedBy.length > 0
  );
}

/**
 * Deterministic ground-truth solver engine.
 * Computes verified answers exclusively from structured scene state and pixel masks.
 */
export function solveProgram(scene: SceneGraph, program: ExecutableProgram): GroundTruthResult {
  switch (program.solver) {
    case 'visibility_count': {
      const matching = scene.objects.filter((o) => o.type === program.objectType);
      const counted = matching.filter((o) => {
        if (program.visibilityFilter === 'visible') {
          return o.visibility.visibleFraction >= program.visibilityThreshold;
        }
        if (program.visibilityFilter === 'partially_visible') {
          return isObjectPartiallyVisible(o);
        }
        return o.visibility.visibleFraction >= PARTIAL_OCCLUSION_MIN;
      });
      const excluded = matching.filter((o) => !counted.some((c) => c.id === o.id));

      return {
        value: counted.length,
        shouldAbstain: false,
        answerType: 'integer',
        solverName: 'visibility_count',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: false,
        evidence: {
          objectType: program.objectType,
          visibilityThreshold: program.visibilityThreshold,
          countedIds: counted.map((o) => o.id),
          countedPoints: counted.map((o) => ({ id: o.id, cx: o.cx, cy: o.cy, visibleFraction: o.visibility.visibleFraction })),
          excludedIds: excluded.map((o) => ({
            id: o.id,
            visibleFraction: o.visibility.visibleFraction,
            occludedBy: o.visibility.occludedBy,
          })),
        },
      };
    }

    case 'euclidean_nearest': {
      const target = getEntityCentroid(scene, program.targetId, program.targetKind);
      const candidates = scene.objects.filter(
        (o) =>
          o.type === program.candidateType &&
          program.candidateIds.includes(o.id) &&
          (!program.requireVisible || isObjectVisible(o)),
      );

      if (candidates.length === 0) {
        return {
          value: null,
          shouldAbstain: true,
          answerType: 'abstain',
          solverName: 'euclidean_nearest',
          solverVersion: ENGINE_VERSIONS.solver,
          tieDetected: false,
          evidence: { reason: 'No visible candidates available' },
        };
      }

      const scored = candidates
        .map((c) => ({
          id: c.id,
          label: c.label ?? c.id,
          from: { x: c.cx, y: c.cy },
          to: target.point,
          distancePx: Number(distance({ x: c.cx, y: c.cy }, target.point).toFixed(2)),
        }))
        .sort((a, b) => a.distancePx - b.distancePx || a.id.localeCompare(b.id));

      const winner = scored[0]!;
      const runnerUp = scored[1];
      const tieMarginPx = runnerUp
        ? Number((runnerUp.distancePx - winner.distancePx).toFixed(2))
        : Infinity;
      const tieDetected = runnerUp !== undefined && tieMarginPx < program.tieEpsilonPx;

      return {
        value: winner.id,
        shouldAbstain: false,
        answerType: 'entity_id',
        solverName: 'euclidean_nearest',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected,
        tieMarginPx: Number.isFinite(tieMarginPx) ? tieMarginPx : 9999,
        evidence: {
          targetId: program.targetId,
          targetPoint: target.point,
          winnerId: winner.id,
          winnerDistancePx: winner.distancePx,
          tieMarginPx: Number.isFinite(tieMarginPx) ? tieMarginPx : null,
          candidates: scored,
        },
      };
    }

    case 'polygon_intersection': {
      const obj = scene.objects.find((o) => o.id === program.objectId);
      const zone = scene.zones.find((z) => z.id === program.zoneId);
      if (!obj || !zone) {
        throw new Error(`Missing object (${program.objectId}) or zone (${program.zoneId})`);
      }
      const metrics = polygonIntersectionMetrics(obj.polygon, zone.polygon);
      const margin = minBoundaryMargin(obj.polygon, zone.polygon);

      const intersects =
        program.semantics === 'any_intersection'
          ? metrics.intersects
          : metrics.containmentRatioAInB > 0 && margin > -Math.max(obj.width, obj.height) / 2;

      return {
        value: intersects,
        shouldAbstain: false,
        answerType: 'boolean',
        solverName: 'polygon_intersection',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: metrics.boundaryTouchOnly,
        tieMarginPx: Math.abs(margin),
        evidence: {
          objectId: obj.id,
          zoneId: zone.id,
          semantics: program.semantics,
          intersectionArea: metrics.intersectionArea,
          containmentRatio: metrics.containmentRatioAInB,
          boundaryMarginPx: margin,
          boundaryTouchOnly: metrics.boundaryTouchOnly,
          intersectionPolygon: metrics.intersectionPolygon,
          objectPolygon: obj.polygon,
          zonePolygon: zone.polygon,
        },
      };
    }

    case 'polygon_containment': {
      const obj = scene.objects.find((o) => o.id === program.objectId);
      const zone = scene.zones.find((z) => z.id === program.zoneId);
      if (!obj || !zone) {
        throw new Error(`Missing object (${program.objectId}) or zone (${program.zoneId})`);
      }
      const metrics = polygonIntersectionMetrics(obj.polygon, zone.polygon);
      const margin = minBoundaryMargin(obj.polygon, zone.polygon);
      const contained = metrics.containmentRatioAInB >= 0.995 && margin >= 0;

      return {
        value: contained,
        shouldAbstain: false,
        answerType: 'boolean',
        solverName: 'polygon_containment',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: Math.abs(margin) < 1.5,
        tieMarginPx: Number(Math.abs(margin).toFixed(2)),
        evidence: {
          objectId: obj.id,
          zoneId: zone.id,
          semantics: program.semantics,
          containmentRatio: metrics.containmentRatioAInB,
          intersectionArea: metrics.intersectionArea,
          minBoundaryMarginPx: margin,
          objectPolygon: obj.polygon,
          zonePolygon: zone.polygon,
        },
      };
    }

    case 'graph_reachability': {
      const res = shortestNavPath(
        scene,
        program.startNodeId,
        program.targetNodeId,
        program.blockedEdgeIds,
      );
      const blockedEdges = scene.navGraph.edges
        .filter((e) => e.blocked || program.blockedEdgeIds.includes(e.id))
        .map((e) => ({ id: e.id, from: e.from, to: e.to, blockerId: e.blockerId ?? null }));

      return {
        value: res.reachable,
        shouldAbstain: false,
        answerType: 'boolean',
        solverName: 'graph_reachability',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: false,
        evidence: {
          startNodeId: program.startNodeId,
          targetNodeId: program.targetNodeId,
          targetLabel: program.targetLabel,
          reachable: res.reachable,
          shortestPathNodes: res.pathNodes,
          shortestPathCoords: res.pathCoords,
          pathLengthPx: Number.isFinite(res.pathLengthPx) ? res.pathLengthPx : null,
          blockedEdges,
        },
      };
    }

    case 'distance_comparison': {
      const objA = scene.objects.find((o) => o.id === program.candidateAId);
      const objB = scene.objects.find((o) => o.id === program.candidateBId);
      if (!objA || !objB) {
        throw new Error(`Missing candidate objects for comparison`);
      }
      const target = getEntityCentroid(scene, program.targetId, program.targetKind);
      const distA = Number(distance({ x: objA.cx, y: objA.cy }, target.point).toFixed(2));
      const distB = Number(distance({ x: objB.cx, y: objB.cy }, target.point).toFixed(2));
      const delta = Number(Math.abs(distA - distB).toFixed(2));
      const winner = distA <= distB ? objA.id : objB.id;

      return {
        value: winner,
        shouldAbstain: false,
        answerType: 'entity_id',
        solverName: 'distance_comparison',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: delta < program.tieEpsilonPx,
        tieMarginPx: delta,
        evidence: {
          targetId: program.targetId,
          targetPoint: target.point,
          candidates: [
            { id: objA.id, label: objA.label ?? objA.id, from: { x: objA.cx, y: objA.cy }, to: target.point, distancePx: distA },
            { id: objB.id, label: objB.label ?? objB.id, from: { x: objB.cx, y: objB.cy }, to: target.point, distancePx: distB },
          ].sort((x, y) => x.distancePx - y.distancePx),
          deltaPx: delta,
          winnerId: winner,
        },
      };
    }

    case 'multi_step_reachable_nearest': {
      const blockedIds = scene.navGraph.edges.filter((e) => e.blocked).map((e) => e.id);
      const exitReachability = program.exitTargetMappings.map((em) => {
        const path = shortestNavPath(scene, program.startNodeId, em.navNodeId, blockedIds);
        const exitObj = scene.objects.find((o) => o.id === em.exitId);
        return {
          ...em,
          reachable: path.reachable,
          pathNodes: path.pathNodes,
          pathCoords: path.pathCoords,
          pathLengthPx: Number.isFinite(path.pathLengthPx) ? path.pathLengthPx : null,
          exitPoint: exitObj ? { x: exitObj.cx, y: exitObj.cy } : null,
        };
      });

      const reachableExits = exitReachability.filter((e) => e.reachable && e.exitPoint !== null);
      if (reachableExits.length === 0) {
        return {
          value: null,
          shouldAbstain: true,
          answerType: 'abstain',
          solverName: 'multi_step_reachable_nearest',
          solverVersion: ENGINE_VERSIONS.solver,
          tieDetected: false,
          evidence: {
            reason: 'No exits have an unblocked route from origin',
            exitReachability,
          },
        };
      }

      const workers = scene.objects.filter(
        (o) =>
          o.type === 'worker' &&
          program.candidateWorkerIds.includes(o.id) &&
          isObjectVisible(o),
      );

      const pairs: Array<{
        workerId: string;
        workerLabel: string;
        exitId: string;
        exitLabel: string;
        from: Point2D;
        to: Point2D;
        distancePx: number;
      }> = [];

      for (const w of workers) {
        for (const ex of reachableExits) {
          pairs.push({
            workerId: w.id,
            workerLabel: w.label ?? w.id,
            exitId: ex.exitId,
            exitLabel: ex.exitLabel,
            from: { x: w.cx, y: w.cy },
            to: ex.exitPoint!,
            distancePx: Number(distance({ x: w.cx, y: w.cy }, ex.exitPoint!).toFixed(2)),
          });
        }
      }

      pairs.sort((a, b) => a.distancePx - b.distancePx || a.workerId.localeCompare(b.workerId));
      const best = pairs[0];
      if (!best) {
        return {
          value: null,
          shouldAbstain: true,
          answerType: 'abstain',
          solverName: 'multi_step_reachable_nearest',
          solverVersion: ENGINE_VERSIONS.solver,
          tieDetected: false,
          evidence: { reason: 'No visible candidate workers', exitReachability },
        };
      }

      // Check tie against next distinct worker
      const nextDistinctWorker = pairs.find((p) => p.workerId !== best.workerId);
      const tieMarginPx = nextDistinctWorker
        ? Number((nextDistinctWorker.distancePx - best.distancePx).toFixed(2))
        : 9999;

      const winningExitRoute = reachableExits.find((e) => e.exitId === best.exitId);

      return {
        value: best.workerId,
        shouldAbstain: false,
        answerType: 'entity_id',
        solverName: 'multi_step_reachable_nearest',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: nextDistinctWorker !== undefined && tieMarginPx < program.tieEpsilonPx,
        tieMarginPx,
        evidence: {
          reachableExits: reachableExits.map((e) => e.exitId),
          blockedExits: exitReachability.filter((e) => !e.reachable).map((e) => e.exitId),
          winningPair: best,
          winningExitRouteCoords: winningExitRoute?.pathCoords ?? [],
          candidates: pairs.slice(0, 6),
          tieMarginPx,
        },
      };
    }

    case 'occlusion_count': {
      const candidates = scene.objects.filter((o) => o.type === program.objectType);
      const matched = candidates.filter((o) => {
        if (program.mode === 'partially_visible') {
          return isObjectPartiallyVisible(o, PARTIAL_OCCLUSION_MIN, 0.92);
        }
        if (program.mode === 'fully_occluded') {
          return o.visibility.visibleFraction <= 0.01;
        }
        return o.visibility.visibleFraction >= program.visibleThreshold;
      });

      return {
        value: matched.length,
        shouldAbstain: false,
        answerType: 'integer',
        solverName: 'occlusion_count',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: false,
        evidence: {
          mode: program.mode,
          objectType: program.objectType,
          matchedIds: matched.map((m) => m.id),
          objectBreakdown: candidates.map((c) => ({
            id: c.id,
            visiblePixels: c.visibility.visiblePixels,
            totalProjectedPixels: c.visibility.totalProjectedPixels,
            visibleFraction: c.visibility.visibleFraction,
            visibilityClass: c.visibility.visibilityClass,
            occludedBy: c.visibility.occludedBy,
          })),
        },
      };
    }

    case 'unanswerable_occlusion': {
      const target = scene.objects.find((o) => o.id === program.targetObjectId);
      const visibleFraction = target ? target.visibility.visibleFraction : 0;
      const isHidden = visibleFraction <= program.expectedVisibleFractionMax;

      return {
        value: isHidden ? null : (target?.cx ?? null),
        shouldAbstain: isHidden,
        answerType: 'abstain',
        solverName: 'unanswerable_occlusion',
        solverVersion: ENGINE_VERSIONS.solver,
        tieDetected: !isHidden,
        evidence: {
          targetObjectId: program.targetObjectId,
          visibleFraction,
          expectedVisibleFractionMax: program.expectedVisibleFractionMax,
          occludedBy: target?.visibility.occludedBy ?? [],
          reason: program.reason,
        },
      };
    }
  }
}
