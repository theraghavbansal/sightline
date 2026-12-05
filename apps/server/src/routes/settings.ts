import type { FastifyInstance } from 'fastify';
import { serverKeyVault } from '../engines/adapters/base.ts';
import { getRegisteredAdapters } from '../engines/adapters/registry.ts';
import {
  clipConvexPolygons,
  orientedBoxToPolygon,
  polygonArea,
  polygonIntersectionMetrics,
  rectToPolygon,
} from '../engines/geometry.ts';
import { solveProgram } from '../engines/groundTruthEngine.ts';
import { generateScene } from '../engines/sceneEngine.ts';
import {
  createSlidingWindowRateLimiter,
  requireProtectedMutationGuard,
} from '../security.ts';

export function registerSettingsAndAuditRoutes(app: FastifyInstance): void {
  // List all available model adapters and whether server-side credentials are configured
  app.get('/api/models', async () => {
    const adapters = getRegisteredAdapters();
    return {
      models: adapters.map((a) => ({
        ...a.descriptor,
        configured: a.isConfigured(),
      })),
      providerStatus: serverKeyVault.getPublicStatus(),
    };
  });

  // Securely set server-side API keys in runtime memory vault (never echoed back!)
  const providerRateLimit = createSlidingWindowRateLimiter(20);
  app.post(
    '/api/settings/providers',
    { preHandler: [requireProtectedMutationGuard, providerRateLimit] },
    async (req) => {
    const body = (req.body ?? {}) as {
      geminiApiKey?: string;
      openaiApiKey?: string;
      anthropicApiKey?: string;
      openrouterApiKey?: string;
      openaiCompatibleApiKey?: string;
      openaiCompatibleBaseUrl?: string;
    };

    if (body.geminiApiKey !== undefined) serverKeyVault.setKey('gemini', body.geminiApiKey);
    if (body.openaiApiKey !== undefined) serverKeyVault.setKey('openai', body.openaiApiKey);
    if (body.anthropicApiKey !== undefined) serverKeyVault.setKey('anthropic', body.anthropicApiKey);
    if (body.openrouterApiKey !== undefined) serverKeyVault.setKey('openrouter', body.openrouterApiKey);
    if (body.openaiCompatibleApiKey !== undefined) {
      serverKeyVault.setKey('openai_compatible', body.openaiCompatibleApiKey);
    }
    if (body.openaiCompatibleBaseUrl !== undefined) {
      serverKeyVault.setOpenAiCompatBaseUrl(body.openaiCompatibleBaseUrl);
    }

    return {
      ok: true,
      providerStatus: serverKeyVault.getPublicStatus(),
    };
  });

  // Live mathematical & deterministic invariant self-check for the Integrity Audit panel
  app.get('/api/audit/self-test', async () => {
    const checks: Array<{ id: string; name: string; passed: boolean; detail: string }> = [];

    // 1. Seed determinism
    const s1 = generateScene({ sceneId: 'audit_1', seed: 7777 });
    const s2 = generateScene({ sceneId: 'audit_1', seed: 7777 });
    const seedDeterministic = JSON.stringify(s1) === JSON.stringify(s2);
    checks.push({
      id: 'seed_determinism',
      name: 'Seed Determinism (SceneGraph Parity)',
      passed: seedDeterministic,
      detail: seedDeterministic ? 'Seed 7777 produced byte-identical SceneGraph' : 'Mismatch detected',
    });

    // 2. Exact polygon clipping fixture
    const sqA = rectToPolygon(0, 0, 100, 100);
    const sqB = rectToPolygon(50, 50, 100, 100);
    const metrics = polygonIntersectionMetrics(sqA, sqB);
    const areaOk = Math.abs(metrics.intersectionArea - 2500) < 0.01;
    checks.push({
      id: 'polygon_clipping',
      name: 'Sutherland-Hodgman Exact Area Fixture',
      passed: areaOk,
      detail: `Expected 2500.0 px², computed ${metrics.intersectionArea} px²`,
    });

    // 3. Metamorphic rotation invariance on OBB area
    const box0 = orientedBoxToPolygon(200, 200, 60, 30, 0);
    const box37 = orientedBoxToPolygon(200, 200, 60, 30, 37.5);
    const metaAreaOk = Math.abs(polygonArea(box0) - polygonArea(box37)) < 0.1;
    checks.push({
      id: 'metamorphic_rotation',
      name: 'Metamorphic OBB Area Under Rotation',
      passed: metaAreaOk,
      detail: `0deg=${polygonArea(box0).toFixed(2)} px², 37.5deg=${polygonArea(box37).toFixed(2)} px²`,
    });

    // 4. Mask visibility check under intentional occlusion
    const occScene = generateScene({
      sceneId: 'audit_occ',
      seed: 8888,
      includePartialOcclusion: true,
      includeFullOcclusionTarget: true,
    });
    const occRes = solveProgram(occScene, {
      solver: 'unanswerable_occlusion',
      targetObjectId: 'pallet_hidden_probe',
      expectedVisibleFractionMax: 0.02,
      reason: 'audit check',
    });
    const occOk = occRes.shouldAbstain === true;
    checks.push({
      id: 'unantialiased_mask_occlusion',
      name: 'Un-antialiased Mask Full Occlusion Verification',
      passed: occOk,
      detail: `Hidden target visibleFraction=${String(occRes.evidence.visibleFraction)} -> abstain=${occRes.shouldAbstain}`,
    });

    // 5. Clip self-check
    const disjoint = clipConvexPolygons(rectToPolygon(0, 0, 20, 20), rectToPolygon(50, 50, 20, 20));
    checks.push({
      id: 'disjoint_clip',
      name: 'Disjoint Polygon Zero-Overlap Check',
      passed: disjoint.length === 0,
      detail: `Clipped vertices=${disjoint.length}`,
    });

    return {
      allPassed: checks.every((c) => c.passed),
      checks,
      checkedAt: new Date().toISOString(),
    };
  });
}
