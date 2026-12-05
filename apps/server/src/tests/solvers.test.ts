import assert from 'node:assert/strict';
import test from 'node:test';
import {
  orientedBoxToPolygon,
  polygonArea,
  polygonIntersectionMetrics,
  rectToPolygon,
  rotatePolygonAround,
  translatePolygon,
} from '../engines/geometry.ts';
import { solveProgram } from '../engines/groundTruthEngine.ts';
import { recomputeSceneMasks } from '../engines/sceneEngine.ts';
import type { SceneGraph } from '../types/domain.ts';

function buildFixtureScene(): SceneGraph {
  const zoneRestricted = rectToPolygon(100, 100, 200, 200);
  const zoneStorage = rectToPolygon(600, 100, 200, 200);
  const forkliftPoly = orientedBoxToPolygon(295, 200, 50, 30, 0); // crosses x=300 boundary (270..320)
  const palletInside = orientedBoxToPolygon(700, 200, 40, 30, 0); // strictly inside storage (600..800)

  const scene: SceneGraph = {
    sceneId: 'fixture_01',
    seed: 1,
    generatorVersion: '1.2.0',
    rendererVersion: '1.2.0',
    coordinateSystem: { origin: 'top_left', units: 'px', pxPerMeter: 16, width: 1024, height: 768 },
    layoutTemplate: 'cross_aisle',
    theme: { id: 'slate_cad', floorColor: '#0F172A', gridColor: '#1E293B', aisleColor: '#172033', clutterSeed: 1 },
    zones: [
      { id: 'restricted_zone_1', label: 'Restricted Zone', type: 'restricted_zone', polygon: zoneRestricted, bbox: { x: 100, y: 100, width: 200, height: 200 }, color: '#000', strokeColor: '#fff' },
      { id: 'storage_zone_B', label: 'Storage Zone B', type: 'storage_zone', polygon: zoneStorage, bbox: { x: 600, y: 100, width: 200, height: 200 }, color: '#000', strokeColor: '#fff' },
    ],
    navGraph: {
      nodes: [
        { id: 'N0', x: 100, y: 500 },
        { id: 'N1', x: 300, y: 500 },
        { id: 'N2', x: 500, y: 500, linkedExitId: 'exit_1' },
      ],
      edges: [
        { id: 'E01', from: 'N0', to: 'N1', blocked: false, lengthPx: 200 },
        { id: 'E12', from: 'N1', to: 'N2', blocked: true, blockerId: 'bar_1', lengthPx: 200 },
      ],
    },
    objects: [
      { id: 'forklift_A', label: 'Forklift A', displayTag: 'A', type: 'forklift', cx: 295, cy: 200, width: 50, height: 30, angleDeg: 0, zOrder: 40, color: '#F59E0B', variant: 'standard', polygon: forkliftPoly, bbox: { x: 270, y: 185, width: 50, height: 30 }, attributes: {}, visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] } },
      { id: 'pallet_1', label: 'Pallet 1', displayTag: 'P1', type: 'pallet', cx: 700, cy: 200, width: 40, height: 30, angleDeg: 0, zOrder: 20, color: '#D97706', variant: 'standard', polygon: palletInside, bbox: { x: 680, y: 185, width: 40, height: 30 }, attributes: {}, visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] } },
      { id: 'worker_1', label: 'Worker W1', displayTag: 'W1', type: 'worker', cx: 400, cy: 500, width: 24, height: 24, angleDeg: 0, zOrder: 30, color: '#84CC16', variant: 'standard', polygon: orientedBoxToPolygon(400, 500, 24, 24, 0), bbox: { x: 388, y: 488, width: 24, height: 24 }, attributes: {}, visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] } },
      { id: 'worker_2', label: 'Worker W2', displayTag: 'W2', type: 'worker', cx: 600, cy: 500, width: 24, height: 24, angleDeg: 0, zOrder: 30, color: '#84CC16', variant: 'standard', polygon: orientedBoxToPolygon(600, 500, 24, 24, 0), bbox: { x: 588, y: 488, width: 24, height: 24 }, attributes: {}, visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] } },
      { id: 'exit_1', label: 'Exit 1', displayTag: 'E1', type: 'exit', cx: 500, cy: 500, width: 56, height: 20, angleDeg: 0, zOrder: 15, color: '#10B981', variant: 'standard', polygon: orientedBoxToPolygon(500, 500, 56, 20, 0), bbox: { x: 472, y: 490, width: 56, height: 20 }, attributes: { navNodeId: 'N2' }, visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] } },
      { id: 'rack_occ', label: null, displayTag: null, type: 'rack', cx: 295, cy: 200, width: 25, height: 40, angleDeg: 0, zOrder: 60, color: '#475569', variant: 'overhead_gantry', polygon: orientedBoxToPolygon(295, 200, 25, 40, 0), bbox: { x: 282.5, y: 180, width: 25, height: 40 }, attributes: {}, visibility: { totalProjectedPixels: 0, visiblePixels: 0, visibleFraction: 1, visibilityClass: 'visible', occludedBy: [] } },
    ],
    decorations: [],
    intentionalOverlaps: [{ foregroundId: 'rack_occ', backgroundId: 'forklift_A', purpose: 'partial_test' }],
    challengeMetadata: { operator: 'near_boundary', difficultyTarget: 'hard', params: {} },
  };
  return recomputeSceneMasks(scene);
}

test('9.2.1 Known-answer fixtures for intersection, containment, graph reachability, and visibility', () => {
  const scene = buildFixtureScene();

  // Polygon intersection: forklift_A (270..320 x 185..215) intersects restricted_zone_1 (100..300) by 30x30 = 900 px²
  const interRes = solveProgram(scene, {
    solver: 'polygon_intersection',
    objectId: 'forklift_A',
    zoneId: 'restricted_zone_1',
    semantics: 'any_intersection',
  });
  assert.equal(interRes.value, true);
  assert.equal(Math.round(Number(interRes.evidence.intersectionArea)), 900);

  // Full containment: pallet_1 is strictly inside storage_zone_B
  const contRes = solveProgram(scene, {
    solver: 'polygon_containment',
    objectId: 'pallet_1',
    zoneId: 'storage_zone_B',
    semantics: 'full_containment',
  });
  assert.equal(contRes.value, true);

  // Graph reachability: blocked edge E12 blocks N0 -> N2
  const routeRes = solveProgram(scene, {
    solver: 'graph_reachability',
    startNodeId: 'N0',
    targetNodeId: 'N2',
    targetLabel: 'Exit 1',
    blockedEdgeIds: ['E12'],
  });
  assert.equal(routeRes.value, false);

  // Partial occlusion count: rack_occ covers middle 50% of forklift_A
  const occRes = solveProgram(scene, {
    solver: 'occlusion_count',
    objectType: 'forklift',
    mode: 'partially_visible',
    partialMin: 0.05,
    visibleThreshold: 0.35,
  });
  assert.equal(occRes.value, 1);
});

test('9.2.2 Tie detection: equidistant workers trigger tieDetected === true', () => {
  const scene = buildFixtureScene();
  // worker_1 is at x=400, worker_2 is at x=600, exit_1 is at x=500 -> both exactly 100px away!
  const res = solveProgram(scene, {
    solver: 'euclidean_nearest',
    candidateType: 'worker',
    candidateIds: ['worker_1', 'worker_2'],
    targetId: 'exit_1',
    targetKind: 'object',
    requireVisible: true,
    tieEpsilonPx: 10,
  });
  assert.equal(res.tieDetected, true);
  assert.equal(res.tieMarginPx, 0);
});

test('9.2.3 Metamorphic test: translating and rotating scene preserves intersection area', () => {
  const a = rectToPolygon(100, 100, 120, 80);
  const b = rectToPolygon(160, 120, 90, 90);
  const baseArea = polygonIntersectionMetrics(a, b).intersectionArea;

  // Translate both by (+143, -27)
  const ta = translatePolygon(a, 143, -27);
  const tb = translatePolygon(b, 143, -27);
  const transArea = polygonIntersectionMetrics(ta, tb).intersectionArea;
  assert.ok(Math.abs(baseArea - transArea) < 0.05);

  // Rotate both around (200, 200) by 33 degrees
  const ra = rotatePolygonAround(a, { x: 200, y: 200 }, 33);
  const rb = rotatePolygonAround(b, { x: 200, y: 200 }, 33);
  const rotArea = polygonIntersectionMetrics(ra, rb).intersectionArea;
  assert.ok(Math.abs(baseArea - rotArea) < 0.2);
  assert.ok(Math.abs(polygonArea(a) - polygonArea(ra)) < 0.1);
});
