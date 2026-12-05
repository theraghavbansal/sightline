import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SightlineRepository } from './db/repository.ts';
import { openSightlineDb } from './db/schema.ts';
import {
  buildDefaultDemoConfig,
  runCompletePipeline,
} from './engines/evaluationEngine.ts';
import { registerRunRoutes } from './routes/runs.ts';
import { registerSettingsAndAuditRoutes } from './routes/settings.ts';
import { registerTaskRoutes } from './routes/tasks.ts';
import { isAllowedCorsOrigin, requireProtectedMutationGuard, requireProtectedReadGuard } from './security.ts';

export async function createSightlineApp(options?: {
  dbPath?: string;
  assetsDir?: string;
  seedDemoOnEmpty?: boolean;
}) {
  const serverRoot = resolve(import.meta.dirname, '..');
  const dbPath = options?.dbPath ?? process.env.SIGHTLINE_DB_PATH ?? join(serverRoot, 'data', 'sightline.db');
  const assetsDir = options?.assetsDir ?? process.env.SIGHTLINE_ASSETS_DIR ?? join(serverRoot, 'data', 'assets');
  mkdirSync(assetsDir, { recursive: true });

  const db = openSightlineDb(dbPath);
  const repo = new SightlineRepository(db);

  const app = Fastify({ logger: false });
  await app.register(cors, {
    origin: (origin, cb) => {
      if (isAllowedCorsOrigin(origin)) cb(null, true);
      else cb(new Error('Origin not allowed by SIGHTLINE CORS policy'), false);
    },
  });
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } });

  // Guard API data access & warehouse scene assets beyond loopback unless valid SIGHTLINE_ADMIN_TOKEN is provided
  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'OPTIONS') return;
    const pathname = req.url.split('?')[0] ?? '';
    if (pathname === '/api/health') return;

    const isProtectedAsset =
      pathname.startsWith('/assets/') && /\.(png|svg|json)$/i.test(pathname);
    if (pathname === '/api' || pathname.startsWith('/api/') || isProtectedAsset) {
      if (req.method === 'GET' || req.method === 'HEAD') {
        await requireProtectedReadGuard(req, reply);
      } else {
        await requireProtectedMutationGuard(req, reply);
      }
    }
  });

  await app.register(fastifyStatic, {
    root: assetsDir,
    prefix: '/assets/',
    decorateReply: false,
  });

  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'sightline-server',
    timestamp: new Date().toISOString(),
  }));

  registerRunRoutes(app, repo, assetsDir);
  registerTaskRoutes(app, repo);
  registerSettingsAndAuditRoutes(app);

  // Serve built frontend bundle in production if apps/web/dist exists
  const webDist = resolve(serverRoot, '..', 'web', 'dist');
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      decorateReply: true,
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/assets')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  // First-boot flagship benchmark run (uses full real deterministic pipeline, zero mocked static JSON)
  if ((options?.seedDemoOnEmpty ?? true) && repo.listRuns().length === 0) {
    const demoConfig = buildDefaultDemoConfig(20261205, 'Flagship Warehouse Crash-Test Run');
    await runCompletePipeline(repo, demoConfig, assetsDir, 'run_demo_flagship_01');
  }

  return { app, db, repo, assetsDir };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '127.0.0.1';
  const { app } = await createSightlineApp();
  await app.listen({ port, host });
  console.log(`SIGHTLINE server listening at http://${host}:${port}`);
}
