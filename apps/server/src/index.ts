import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SightlineRepository } from './db/repository.ts';
import { openSightlineDb } from './db/schema.ts';
import {
  buildDefaultDemoConfig,
  runCompletePipeline,
} from './engines/evaluationEngine.ts';
import { registerRunRoutes } from './routes/runs.ts';
import { registerSettingsAndAuditRoutes } from './routes/settings.ts';
import { registerTaskRoutes } from './routes/tasks.ts';
import {
  buildAdminSessionCookie,
  createSlidingWindowRateLimiter,
  deriveAdminSessionValue,
  getAuthStatus,
  isAllowedCorsOrigin,
  isHttpsRequest,
  isLoopbackAddress,
  requireProtectedMutationGuard,
  requireProtectedReadGuard,
  safeTokenMatch,
} from './security.ts';

function loadRepoEnvIfUnset(repoRoot: string): void {
  for (const fileName of ['.env', '.env.local']) {
    const filePath = join(repoRoot, fileName);
    if (!existsSync(filePath)) continue;
    const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

export async function createSightlineApp(options?: {
  dbPath?: string;
  assetsDir?: string;
  seedDemoOnEmpty?: boolean;
  deferSeedDemo?: boolean;
}) {
  const serverRoot = resolve(import.meta.dirname, '..');
  const dbPath = options?.dbPath ?? process.env.SIGHTLINE_DB_PATH ?? join(serverRoot, 'data', 'sightline.db');
  const assetsDir = options?.assetsDir ?? process.env.SIGHTLINE_ASSETS_DIR ?? join(serverRoot, 'data', 'assets');
  mkdirSync(assetsDir, { recursive: true });

  // Fast cold-start for container deployments: restore pre-baked seed DB/assets if volume is empty
  if (
    (options?.seedDemoOnEmpty ?? true) &&
    dbPath !== ':memory:' &&
    !existsSync(dbPath) &&
    process.env.SIGHTLINE_SEED_DB &&
    existsSync(process.env.SIGHTLINE_SEED_DB)
  ) {
    mkdirSync(dirname(dbPath), { recursive: true });
    copyFileSync(process.env.SIGHTLINE_SEED_DB, dbPath);
    if (process.env.SIGHTLINE_SEED_ASSETS && existsSync(process.env.SIGHTLINE_SEED_ASSETS)) {
      cpSync(process.env.SIGHTLINE_SEED_ASSETS, assetsDir, { recursive: true, force: false });
    }
  }

  const db = openSightlineDb(dbPath);
  const repo = new SightlineRepository(db);

  const bindHost = process.env.HOST ?? '127.0.0.1';
  const trustProxy =
    process.env.SIGHTLINE_TRUST_PROXY === 'true' || !isLoopbackAddress(bindHost);

  const app = Fastify({ logger: false, trustProxy });
  await app.register(cors, {
    delegator: (req, cb) => {
      const rawForwarded = req.headers['x-forwarded-host'];
      const forwardedHost =
        typeof rawForwarded === 'string'
          ? rawForwarded.split(',')[0]?.trim()
          : Array.isArray(rawForwarded)
            ? rawForwarded[0]?.split(',')[0]?.trim()
            : undefined;
      const reqHost =
        forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host : undefined);
      cb(null, {
        credentials: true,
        origin: (origin, originCb) => {
          if (isAllowedCorsOrigin(origin, reqHost)) originCb(null, true);
          else originCb(new Error('Origin not allowed by SIGHTLINE CORS policy'), false);
        },
      });
    },
  });
  await app.register(multipart, { limits: { fileSize: 50 * 1024 * 1024 } });

  let isSeedingDemo = false;

  // Guard API data access & warehouse scene assets beyond loopback unless valid SIGHTLINE_ADMIN_TOKEN / session cookie is provided
  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'OPTIONS') return;
    const pathname = req.url.split('?')[0] ?? '';
    if (
      pathname === '/api/health' ||
      pathname === '/api/auth/status' ||
      pathname === '/api/auth/login' ||
      pathname === '/api/auth/logout'
    ) {
      return;
    }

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
    seeding: isSeedingDemo,
    timestamp: new Date().toISOString(),
  }));

  app.get('/api/auth/status', async (req) => getAuthStatus(req));

  const loginRateLimit = createSlidingWindowRateLimiter(20);
  app.post('/api/auth/login', { preHandler: [loginRateLimit] }, async (req, reply) => {
    const configuredToken = process.env.SIGHTLINE_ADMIN_TOKEN?.trim();
    const status = getAuthStatus(req);
    if (!configuredToken) {
      if (status.misconfiguredPublicHost) {
        return reply.code(403).send({
          error: 'SIGHTLINE_ADMIN_TOKEN is not configured on this server.',
        });
      }
      return { ok: true, authenticated: true };
    }

    const body = (req.body ?? {}) as { token?: string };
    const candidate = typeof body.token === 'string' ? body.token.trim() : '';
    if (!candidate || !safeTokenMatch(candidate, configuredToken)) {
      return reply.code(401).send({ error: 'Invalid SIGHTLINE_ADMIN_TOKEN.' });
    }

    const cookieVal = deriveAdminSessionValue(configuredToken);
    reply.header(
      'Set-Cookie',
      buildAdminSessionCookie(cookieVal, 60 * 60 * 24 * 7, isHttpsRequest(req)),
    );
    return { ok: true, authenticated: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    reply.header('Set-Cookie', buildAdminSessionCookie('', 0, isHttpsRequest(req)));
    return { ok: true, authenticated: false };
  });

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
  let seedTimer: ReturnType<typeof setTimeout> | null = null;
  app.addHook('onClose', async () => {
    if (seedTimer) {
      clearTimeout(seedTimer);
      seedTimer = null;
    }
  });

  const runInitialSeed = async () => {
    try {
      const demoConfig = buildDefaultDemoConfig(20261205, 'Flagship Warehouse Crash-Test Run');
      await runCompletePipeline(repo, demoConfig, assetsDir, 'run_demo_flagship_01');
    } finally {
      isSeedingDemo = false;
    }
  };

  if ((options?.seedDemoOnEmpty ?? true) && repo.listRuns().length === 0) {
    isSeedingDemo = true;
    if (options?.deferSeedDemo) {
      seedTimer = setTimeout(() => {
        seedTimer = null;
        void runInitialSeed().catch((err) => {
          console.error('[SeedError] Initial flagship seeding failed:', err);
        });
      }, 25);
    } else {
      await runInitialSeed();
    }
  }

  return { app, db, repo, assetsDir };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
  loadRepoEnvIfUnset(repoRoot);
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '127.0.0.1';
  const { app } = await createSightlineApp({ deferSeedDemo: true });
  await app.listen({ port, host });
  console.log(`SIGHTLINE server listening at http://${host}:${port}`);
}
