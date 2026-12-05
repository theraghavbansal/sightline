import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SightlineRepository } from '../db/repository.ts';
import {
  buildDefaultDemoConfig,
  computeManifestReplayDiff,
  createBenchmarkRun,
  evaluateRunModels,
  generateRunDataset,
  getLiveRunState,
  getRunAnalytics,
  runCompletePipeline,
  setRunControlAction,
  subscribeRunEvents,
  validateRunTasks,
} from '../engines/evaluationEngine.ts';
import {
  buildExportZipBundle,
  buildResultsCsv,
  buildTasksJsonl,
  verifyExportBundle,
} from '../engines/exportEngine.ts';
import { generateScene } from '../engines/sceneEngine.ts';
import { renderSceneSvg } from '../engines/renderEngine.ts';
import { instantiateTask } from '../engines/taskEngine.ts';
import { buildCounterfactualPair } from '../engines/counterfactualEngine.ts';
import {
  createSlidingWindowRateLimiter,
  requireProtectedMutationGuard,
} from '../security.ts';
import type {
  BenchmarkConfig,
  ChallengeOperator,
  CounterfactualOperator,
  DifficultyLevel,
  TaskCategory,
} from '../types/domain.ts';

const CreateRunSchema = z.object({
  name: z.string().min(1).max(120).default('Custom Warehouse Benchmark'),
  seed: z.number().int().min(1).max(2_147_483_647).default(20261205),
  width: z.number().int().min(640).max(1600).default(1024),
  height: z.number().int().min(480).max(1200).default(768),
  categories: z
    .array(
      z.enum([
        'counting',
        'spatial',
        'zone_relation',
        'containment',
        'route_reasoning',
        'comparison',
        'counterfactual',
        'occlusion',
        'multi_step',
        'abstention',
      ]),
    )
    .min(1)
    .default(['counting', 'spatial', 'zone_relation', 'containment', 'route_reasoning']),
  tasksPerCategory: z.number().int().min(1).max(40).default(6),
  counterfactualPairs: z.number().int().min(0).max(60).default(12),
  difficulties: z
    .array(z.enum(['easy', 'medium', 'hard', 'expert']))
    .min(1)
    .default(['easy', 'medium', 'hard', 'expert']),
  challengeOperators: z
    .array(
      z.enum([
        'none',
        'near_boundary',
        'similar_distractors',
        'high_density',
        'partial_occlusion',
        'full_occlusion_unanswerable',
        'close_numeric',
        'irrelevant_clutter',
      ]),
    )
    .min(1)
    .default(['none', 'near_boundary', 'partial_occlusion']),
  modelIds: z
    .array(z.string().min(1))
    .min(1)
    .default(['sim:cv-spatial-alpha', 'sim:cv-counting-beta', 'sim:text-only-control']),
  temperature: z.number().min(0).max(2).default(0),
  maxTokens: z.number().int().min(16).max(2048).default(120),
  imageDetail: z.enum(['high', 'low', 'auto']).default('high'),
  warmupCount: z.number().int().min(0).max(10).default(2),
  runTextOnlyControl: z.boolean().default(true),
});

export function registerRunRoutes(
  app: FastifyInstance,
  repo: SightlineRepository,
  assetsDir: string,
): void {
  const evalRateLimit = createSlidingWindowRateLimiter(30);
  const mutationRateLimit = createSlidingWindowRateLimiter(60);
  // List all runs
  app.get('/api/runs', async () => {
    return { runs: repo.listRuns() };
  });

  // Get single run + manifest + live state
  app.get<{ Params: { id: string } }>('/api/runs/:id', async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    return {
      run,
      liveState: getLiveRunState(req.params.id),
    };
  });

  // POST /api/runs — Create benchmark configuration
  app.post(
    '/api/runs',
    { preHandler: [requireProtectedMutationGuard, mutationRateLimit] },
    async (req, reply) => {
    const parsed = CreateRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid run configuration', issues: parsed.error.issues });
    }
    const config: BenchmarkConfig = parsed.data;
    const { runId, manifest } = createBenchmarkRun(repo, config);
    return reply.code(201).send({ runId, manifest });
  });

  // POST /api/runs/:id/generate — Generate scenes, PNG/SVG assets, tasks, and ground truth
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/generate',
    { preHandler: [requireProtectedMutationGuard, mutationRateLimit] },
    async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    const summary = generateRunDataset(repo, req.params.id, assetsDir);
    return { runId: req.params.id, status: 'generated', ...summary };
  });

  // POST /api/runs/:id/validate — Run formal visual-dependence & ambiguity validation
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/validate',
    { preHandler: [requireProtectedMutationGuard, mutationRateLimit] },
    async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    const report = validateRunTasks(repo, req.params.id);
    return { runId: req.params.id, status: 'validated', ...report };
  });

  // POST /api/runs/:id/evaluate — Launch asynchronous (or awaited) model evaluation
  app.post<{ Params: { id: string }; Querystring: { sync?: string } }>(
    '/api/runs/:id/evaluate',
    { preHandler: [requireProtectedMutationGuard, evalRateLimit] },
    async (req, reply) => {
      const run = repo.getRun(req.params.id);
      if (!run) return reply.code(404).send({ error: 'Run not found' });

      if (req.query.sync === 'true') {
        const analytics = await evaluateRunModels(repo, req.params.id, assetsDir);
        return { runId: req.params.id, status: 'completed', analytics };
      }

      // Launch background evaluation so UI receives real-time SSE updates
      void evaluateRunModels(repo, req.params.id, assetsDir).catch((err) => {
        console.error(`[EvalError] run=${req.params.id}`, err);
        repo.updateRunStatus(req.params.id, 'failed');
      });

      return reply.code(202).send({
        runId: req.params.id,
        status: 'running',
        streamUrl: `/api/runs/${req.params.id}/stream`,
      });
    },
  );

  // Control actions: pause / resume / cancel
  app.post<{ Params: { id: string; action: string } }>(
    '/api/runs/:id/:action',
    { preHandler: [requireProtectedMutationGuard, mutationRateLimit] },
    async (req, reply) => {
      const { id, action } = req.params;
      if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
        return reply.code(404).send({ error: 'Unknown control action' });
      }
      const ok = setRunControlAction(id, action);
      return { ok, action, liveState: getLiveRunState(id) };
    },
  );

  // SSE stream for Evaluation Lab
  app.get<{ Params: { id: string } }>('/api/runs/:id/stream', async (req, reply) => {
    const runId = req.params.id;
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const current = getLiveRunState(runId);
    if (current) {
      reply.raw.write(
        `data: ${JSON.stringify({
          event: { ts: new Date().toISOString(), type: 'snapshot', message: 'Connected to run stream' },
          progress: {
            status: current.status,
            totalCalls: current.totalCalls,
            completedCalls: current.completedCalls,
            errorCalls: current.errorCalls,
            currentModelId: current.currentModelId,
          },
          recentEvents: current.recentEvents,
        })}\n\n`,
      );
    }

    const unsubscribe = subscribeRunEvents(runId, (payload) => {
      reply.raw.write(payload);
    });

    const heartbeat = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 15_000);

    req.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // GET /api/runs/:id/tasks — List tasks with optional filters & responses summary
  app.get<{
    Params: { id: string };
    Querystring: {
      category?: string;
      difficulty?: string;
      validity?: string;
      pairedOnly?: string;
      failedOnly?: string;
      includeWarmup?: string;
    };
  }>('/api/runs/:id/tasks', async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });

    const scenes = repo.getScenesForRun(req.params.id);
    const sceneMap = new Map(scenes.map((s) => [s.sceneId, s]));
    const responses = repo.getResponsesWithScoresForRun(req.params.id);
    const respByTask = new Map<string, typeof responses>();
    for (const r of responses) {
      const arr = respByTask.get(r.taskId) ?? [];
      arr.push(r);
      respByTask.set(r.taskId, arr);
    }

    let tasks = repo.getTasksForRun(req.params.id);
    if (req.query.includeWarmup !== 'true') {
      tasks = tasks.filter((t) => !t.isWarmup);
    }
    if (req.query.category && req.query.category !== 'all') {
      tasks = tasks.filter((t) => t.category === req.query.category);
    }
    if (req.query.difficulty && req.query.difficulty !== 'all') {
      tasks = tasks.filter((t) => t.difficulty === req.query.difficulty);
    }
    if (req.query.validity && req.query.validity !== 'all') {
      tasks = tasks.filter((t) => t.validity.status === req.query.validity);
    }
    if (req.query.pairedOnly === 'true') {
      tasks = tasks.filter((t) => Boolean(t.pairId));
    }
    if (req.query.failedOnly === 'true') {
      tasks = tasks.filter((t) => {
        const rs = respByTask.get(t.taskId) ?? [];
        return rs.some((r) => !r.isCorrect && r.status !== 'error');
      });
    }

    const enriched = tasks.map((t) => {
      const s = sceneMap.get(t.sceneId);
      const rs = respByTask.get(t.taskId) ?? [];
      return {
        ...t,
        imageUri: s?.imageUri ?? null,
        imageSha256: s?.imageSha256 ?? null,
        challengeOperator: s?.sceneGraph.challengeMetadata.operator ?? 'none',
        responses: rs,
      };
    });

    return {
      runId: req.params.id,
      total: enriched.length,
      tasks: enriched,
    };
  });

  // GET /api/runs/:id/scenes — List all scenes for a run
  app.get<{ Params: { id: string } }>('/api/runs/:id/scenes', async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    return { scenes: repo.getScenesForRun(req.params.id) };
  });

  // GET /api/runs/:id/results — Aggregate metrics + Wilson CIs + paired bootstrap + RQ1..RQ5
  app.get<{ Params: { id: string } }>('/api/runs/:id/results', async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    const analytics = getRunAnalytics(repo, req.params.id);
    const responses = repo.getResponsesWithScoresForRun(req.params.id);
    return {
      run,
      analytics,
      recentCallsCount: responses.length,
    };
  });

  // GET /api/runs/:id/export — JSONL, CSV, or complete portable ZIP bundle
  app.get<{
    Params: { id: string };
    Querystring: { format?: string; includeImages?: string; includeRaw?: string };
  }>('/api/runs/:id/export', async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });

    const format = (req.query.format ?? 'zip').toLowerCase();
    const includeImages = req.query.includeImages !== 'false';
    const includeRaw = req.query.includeRaw !== 'false';

    const scenes = repo.getScenesForRun(req.params.id);
    const tasks = repo.getTasksForRun(req.params.id);
    const responses = repo.getResponsesWithScoresForRun(req.params.id);
    const analytics = getRunAnalytics(repo, req.params.id);

    if (format === 'jsonl') {
      const jsonl = buildTasksJsonl(
        tasks,
        scenes.map((s) => s.sceneGraph),
        responses,
        includeRaw,
      );
      reply.header('Content-Type', 'application/x-ndjson; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="${run.runId}_tasks.jsonl"`);
      return jsonl;
    }

    if (format === 'csv') {
      const csv = buildResultsCsv(analytics);
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="${run.runId}_results.csv"`);
      return csv;
    }

    const zipBuf = await buildExportZipBundle({
      manifest: run.manifest,
      scenes: scenes.map((s) => ({
        ...s.sceneGraph,
        imageUri: s.imageUri,
        imageSha256: s.imageSha256,
      })),
      tasks,
      responses,
      analytics,
      assetsDir,
      includeImages,
      includeRawResponses: includeRaw,
    });

    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', `attachment; filename="${run.runId}_bundle.zip"`);
    return reply.send(zipBuf);
  });

  // POST /api/runs/:id/replay — Deterministic replay from manifest (Section 5.14)
  app.post<{ Params: { id: string }; Body: { evaluateNow?: boolean } }>(
    '/api/runs/:id/replay',
    { preHandler: [requireProtectedMutationGuard, evalRateLimit] },
    async (req, reply) => {
      const original = repo.getRun(req.params.id);
      if (!original) return reply.code(404).send({ error: 'Original run not found' });

      const replayConfig: BenchmarkConfig = {
        ...original.config,
        name: `${original.name} [Replay]`,
      };
      const { runId: newRunId, manifest: newManifest } = createBenchmarkRun(repo, replayConfig);
      const versionDiffs = computeManifestReplayDiff(original.manifest, newManifest);

      generateRunDataset(repo, newRunId, assetsDir);
      validateRunTasks(repo, newRunId);

      // Verify determinism against original scenes/tasks
      const origScenes = repo.getScenesForRun(original.runId);
      const newScenes = repo.getScenesForRun(newRunId);
      const exactImageMatches = origScenes.filter(
        (os, idx) => newScenes[idx]?.imageSha256 === os.imageSha256,
      ).length;

      let analytics = null;
      if (req.body?.evaluateNow !== false) {
        analytics = await evaluateRunModels(repo, newRunId, assetsDir);
      }

      return {
        originalRunId: original.runId,
        replayRunId: newRunId,
        versionDifferences: versionDiffs,
        sceneImageParityCount: exactImageMatches,
        totalScenes: origScenes.length,
        analytics,
      };
    },
  );

  // GET /api/runs/:id/compare/:otherId — Compare two runs over matching task structures
  app.get<{ Params: { id: string; otherId: string } }>(
    '/api/runs/:id/compare/:otherId',
    async (req, reply) => {
      const runA = repo.getRun(req.params.id);
      const runB = repo.getRun(req.params.otherId);
      if (!runA || !runB) return reply.code(404).send({ error: 'Run not found' });

      const analyticsA = getRunAnalytics(repo, runA.runId);
      const analyticsB = getRunAnalytics(repo, runB.runId);
      const manifestDiffs = computeManifestReplayDiff(runA.manifest, runB.manifest);

      return {
        runA: { runId: runA.runId, name: runA.name, seed: runA.seed, analytics: analyticsA },
        runB: { runId: runB.runId, name: runB.name, seed: runB.seed, analytics: analyticsB },
        manifestDiffs,
        seedMatch: runA.seed === runB.seed,
      };
    },
  );

  // POST /api/demo/judge-run — Instant 1-Click Live Hackathon Demo Run (Section 15 narrative)
  app.post<{ Body: { seed?: number; modelIds?: string[] } }>(
    '/api/demo/judge-run',
    { preHandler: [requireProtectedMutationGuard, evalRateLimit] },
    async (req) => {
      const seed = req.body?.seed ?? Math.floor(Date.now() % 1_000_000) + 1000;
      const cfg = buildDefaultDemoConfig(seed, `Live Judge Demo Run #${seed}`);
      cfg.tasksPerCategory = 4;
      cfg.counterfactualPairs = 12;
      if (req.body?.modelIds && req.body.modelIds.length >= 1) {
        cfg.modelIds = req.body.modelIds;
      }
      const { runId, analytics } = await runCompletePipeline(repo, cfg, assetsDir);
      return { runId, analytics };
    },
  );

  // POST /api/preview/scene — Interactive live scene + counterfactual preview for Configure studio
  app.post(
    '/api/preview/scene',
    { preHandler: [requireProtectedMutationGuard, mutationRateLimit] },
    async (req) => {
    const body = (req.body ?? {}) as {
      seed?: number;
      difficulty?: DifficultyLevel;
      challengeOperator?: ChallengeOperator;
      category?: TaskCategory;
      counterfactualOperator?: CounterfactualOperator;
      layoutTemplate?: 'cross_aisle' | 'bay_corridor' | 'perimeter_loop';
    };

    const seed = Number(body.seed ?? 20261205);
    const difficulty = body.difficulty ?? 'medium';
    const operator = body.challengeOperator ?? 'near_boundary';
    const category = body.category ?? 'zone_relation';
    const cfOp = body.counterfactualOperator ?? 'move_across_zone_boundary';

    const scene = generateScene({
      sceneId: `preview_${seed}`,
      seed,
      difficultyTarget: difficulty,
      challengeOperator: operator,
      layoutTemplate: body.layoutTemplate,
      includePartialOcclusion: category === 'occlusion' || operator === 'partial_occlusion',
      includeFullOcclusionTarget: category === 'abstention',
      forceZoneIntersection: true,
      forceContainment: true,
      blockRoute: false,
    });

    const task = instantiateTask({
      runId: 'preview',
      scene,
      category,
      difficulty,
      seedOffset: 1,
    });

    const pair = buildCounterfactualPair({
      runId: 'preview',
      baseScene: scene,
      baseTask: task,
      operator: cfOp,
      pairIndex: 0,
    });

    return {
      scene,
      svg: renderSceneSvg(scene),
      task,
      counterfactual: {
        valid: pair.valid,
        rejectionReason: pair.rejectionReason ?? null,
        diff: pair.diff,
        modifiedScene: pair.modifiedScene,
        modifiedSvg: renderSceneSvg(pair.modifiedScene),
        modifiedTask: pair.modifiedTask,
      },
    };
  });

  // POST /api/audit/verify-bundle — Upload exported ZIP bundle and independently verify SHA-256 + solvers
  app.post(
    '/api/audit/verify-bundle',
    { preHandler: [requireProtectedMutationGuard, mutationRateLimit] },
    async (req, reply) => {
    const data = await req.file();
    if (!data) {
      return reply.code(400).send({ error: 'Upload a .zip bundle file' });
    }
    const buf = await data.toBuffer();
    const report = await verifyExportBundle(buf);
    return report;
  });

  // Also allow verifying an existing run's exported ZIP in-place without upload
  app.post<{ Params: { id: string } }>(
    '/api/runs/:id/verify-export',
    { preHandler: [requireProtectedMutationGuard, mutationRateLimit] },
    async (req, reply) => {
    const run = repo.getRun(req.params.id);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    const scenes = repo.getScenesForRun(req.params.id);
    const tasks = repo.getTasksForRun(req.params.id);
    const responses = repo.getResponsesWithScoresForRun(req.params.id);
    const analytics = getRunAnalytics(repo, req.params.id);

    const zipBuf = await buildExportZipBundle({
      manifest: run.manifest,
      scenes: scenes.map((s) => ({ ...s.sceneGraph, imageUri: s.imageUri, imageSha256: s.imageSha256 })),
      tasks,
      responses,
      analytics,
      assetsDir,
      includeImages: true,
      includeRawResponses: true,
    });
    const report = await verifyExportBundle(zipBuf);
    return report;
  });

  // Serve raw SVG for crisp vector inspection
  app.get<{ Params: { sceneId: string } }>('/api/scenes/:sceneId/svg', async (req, reply) => {
    const scene = repo.getScene(req.params.sceneId);
    if (!scene) return reply.code(404).send({ error: 'Scene not found' });
    const svgPath = join(assetsDir, `${scene.sceneId}.svg`);
    const svg = existsSync(svgPath) ? readFileSync(svgPath, 'utf8') : renderSceneSvg(scene.sceneGraph);
    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    return svg;
  });

  // Ensure assets directory exists on registration
  mkdirSync(assetsDir, { recursive: true });
}
