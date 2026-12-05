import assert from 'node:assert/strict';
import test from 'node:test';
import { decodePngRgba } from '../engines/adapters/simulators.ts';
import { isInsideCanvas, minDistanceBetweenPolygons } from '../engines/geometry.ts';
import { renderSceneToAssets } from '../engines/renderEngine.ts';
import { generateScene } from '../engines/sceneEngine.ts';
import type { ChallengeOperator, DifficultyLevel, SceneGraph } from '../types/domain.ts';

test('9.1.1 Seed determinism: same seed and config yield identical SceneGraph and PNG SHA-256', () => {
  const a = generateScene({ sceneId: 'det_01', seed: 123456, difficultyTarget: 'hard', challengeOperator: 'near_boundary' });
  const b = generateScene({ sceneId: 'det_01', seed: 123456, difficultyTarget: 'hard', challengeOperator: 'near_boundary' });
  assert.equal(JSON.stringify(a), JSON.stringify(b));

  const renderA = renderSceneToAssets(a);
  const renderB = renderSceneToAssets(b);
  assert.equal(renderA.imageSha256, renderB.imageSha256);
  assert.equal(renderA.width, a.coordinateSystem.width);
  assert.equal(renderA.height, a.coordinateSystem.height);
});

test('9.1.2-9.1.4 Bounds, collision constraints, and unique IDs across diverse seeds', () => {
  const layouts: SceneGraph['layoutTemplate'][] = ['cross_aisle', 'bay_corridor', 'perimeter_loop'];
  for (let i = 0; i < 20; i++) {
    const scene = generateScene({
      sceneId: `prop_${i}`,
      seed: 1000 + i * 73,
      layoutTemplate: layouts[i % layouts.length],
      difficultyTarget: i % 2 === 0 ? 'medium' : 'expert',
    });

    const ids = scene.objects.map((o) => o.id);
    assert.equal(new Set(ids).size, ids.length, `Duplicate object ID in scene ${scene.sceneId}`);

    for (const obj of scene.objects) {
      if (obj.type !== 'exit') {
        assert.equal(
          isInsideCanvas(obj.polygon, scene.coordinateSystem.width, scene.coordinateSystem.height, 4),
          true,
          `Object ${obj.id} outside canvas bounds`,
        );
      }
    }

    const intentional = new Set(scene.intentionalOverlaps.map((x) => `${x.foregroundId}::${x.backgroundId}`));
    for (let x = 0; x < scene.objects.length; x++) {
      for (let y = x + 1; y < scene.objects.length; y++) {
        const oa = scene.objects[x]!;
        const ob = scene.objects[y]!;
        if (intentional.has(`${oa.id}::${ob.id}`) || intentional.has(`${ob.id}::${oa.id}`)) continue;
        assert.ok(
          minDistanceBetweenPolygons(oa.polygon, ob.polygon) >= 0.5,
          `Unintended overlap between ${oa.id} and ${ob.id} in ${scene.sceneId}`,
        );
      }
    }
  }
});

test('9.1.5 Renderer correspondence: PNG pixels match object coordinates and visibility masks', () => {
  const scene = generateScene({
    sceneId: 'render_corr_01',
    seed: 55123,
    includePartialOcclusion: true,
    includeFullOcclusionTarget: true,
  });
  const rendered = renderSceneToAssets(scene);
  const decoded = decodePngRgba(rendered.pngBuffer);
  assert.equal(decoded.width, scene.coordinateSystem.width);
  assert.equal(decoded.height, scene.coordinateSystem.height);

  // Verify visible forklift center pixel is NOT background floor color (#0F172A -> R=15,G=23,B=42)
  const visibleForklift = scene.objects.find((o) => o.type === 'forklift' && o.visibility.visibleFraction > 0.9);
  assert.ok(visibleForklift, 'Expected at least one unoccluded forklift');
  const px = Math.round(visibleForklift.cx);
  const py = Math.round(visibleForklift.cy);
  const idx = (py * decoded.width + px) * 4;
  const r = decoded.rgba[idx]!;
  const g = decoded.rgba[idx + 1]!;
  const b = decoded.rgba[idx + 2]!;
  assert.notEqual(`${r},${g},${b}`, '15,23,42', 'Rendered pixel at forklift centroid should not be floor background');

  // Verify hidden probe pallet has 0 visible pixels in un-antialiased mask
  const hidden = scene.objects.find((o) => o.id === 'pallet_hidden_probe');
  assert.ok(hidden);
  assert.equal(hidden.visibility.visibleFraction, 0);
});

test('9.1.6 Property-based invariants across challenge operators and difficulty profiles', () => {
  const diffs: DifficultyLevel[] = ['easy', 'medium', 'hard', 'expert'];
  const ops: ChallengeOperator[] = ['none', 'near_boundary', 'high_density', 'partial_occlusion', 'irrelevant_clutter'];

  for (let i = 0; i < 12; i++) {
    const scene = generateScene({
      sceneId: `pbt_${i}`,
      seed: 900 + i * 17,
      difficultyTarget: diffs[i % diffs.length],
      challengeOperator: ops[i % ops.length],
    });
    assert.ok(scene.zones.length >= 3);
    assert.ok(scene.navGraph.nodes.length >= 6);
    assert.ok(scene.objects.some((o) => o.type === 'forklift'));
    assert.ok(scene.objects.some((o) => o.type === 'worker'));
    assert.ok(scene.objects.some((o) => o.type === 'exit'));
  }
});
