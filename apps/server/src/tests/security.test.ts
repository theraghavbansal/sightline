import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSightlineApp } from '../index.ts';
import { buildFairEvaluationPromptTemplate } from '../engines/adapters/base.ts';
import { buildDefaultDemoConfig, createBenchmarkRun } from '../engines/evaluationEngine.ts';
import { isAllowedCorsOrigin } from '../security.ts';
import { openSightlineDb } from '../db/schema.ts';
import { SightlineRepository } from '../db/repository.ts';

test('Prompt template metadata declares parameterized per-task answer types', () => {
  const tpl = buildFairEvaluationPromptTemplate(false);
  assert.ok(tpl.promptText.includes('boolean'));
  assert.ok(tpl.promptText.includes('integer'));
  assert.ok(tpl.promptText.includes('entity_id'));
  assert.ok(tpl.promptText.includes('abstain'));
  assert.equal(tpl.promptHash.length, 64);

  const tmpDir = mkdtempSync(join(tmpdir(), 'sightline-prompt-tpl-'));
  const db = openSightlineDb(join(tmpDir, 'test.db'));
  try {
    const repo = new SightlineRepository(db);
    const run = createBenchmarkRun(repo, buildDefaultDemoConfig(101, 'Template Check'));
    assert.equal(run.manifest.promptTemplate, tpl.promptText);
    assert.equal(run.manifest.promptHash, tpl.promptHash);
    assert.ok(
      run.manifest.disclosures.some((d) => d.includes('buildFairEvaluationPrompt')),
      'Manifest disclosures should document dynamic answerType prompt injection',
    );
  } finally {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Deployment security: non-loopback host without SIGHTLINE_ADMIN_TOKEN blocks mutations and data reads', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'sightline-sec-open-'));
  const prevHost = process.env.HOST;
  const prevToken = process.env.SIGHTLINE_ADMIN_TOKEN;
  delete process.env.SIGHTLINE_ADMIN_TOKEN;
  process.env.HOST = '0.0.0.0';

  const { app, db } = await createSightlineApp({
    dbPath: join(tmpDir, 'sec.db'),
    assetsDir: join(tmpDir, 'assets'),
    seedDemoOnEmpty: false,
  });

  try {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);

    for (const req of [
      { method: 'GET' as const, url: '/api/runs' },
      { method: 'GET' as const, url: '/api/tasks/nonexistent' },
      { method: 'GET' as const, url: '/assets/sample_scene.png' },
      { method: 'POST' as const, url: '/api/runs', payload: {} },
      { method: 'POST' as const, url: '/api/runs/demo/generate' },
      { method: 'POST' as const, url: '/api/runs/demo/validate' },
      { method: 'POST' as const, url: '/api/runs/demo/pause' },
      { method: 'POST' as const, url: '/api/preview/scene', payload: { seed: 1 } },
      { method: 'POST' as const, url: '/api/runs/demo/verify-export' },
      { method: 'POST' as const, url: '/api/audit/verify-bundle' },
    ]) {
      const res = await app.inject(req);
      assert.equal(res.statusCode, 403, `${req.method} ${req.url} should return 403 without token on 0.0.0.0`);
    }
  } finally {
    await app.close();
    db.close();
    rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    if (prevHost === undefined) delete process.env.HOST;
    else process.env.HOST = prevHost;
    if (prevToken === undefined) delete process.env.SIGHTLINE_ADMIN_TOKEN;
    else process.env.SIGHTLINE_ADMIN_TOKEN = prevToken;
  }
});

test('Deployment security: SIGHTLINE_ADMIN_TOKEN enforces bearer/header auth on reads and run mutations', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'sightline-sec-token-'));
  const prevHost = process.env.HOST;
  const prevToken = process.env.SIGHTLINE_ADMIN_TOKEN;
  process.env.HOST = '0.0.0.0';
  process.env.SIGHTLINE_ADMIN_TOKEN = 'test-secret-token-value';

  const { app, db } = await createSightlineApp({
    dbPath: join(tmpDir, 'sec-token.db'),
    assetsDir: join(tmpDir, 'assets'),
    seedDemoOnEmpty: false,
  });

  try {
    // Missing or wrong credentials -> 401
    for (const req of [
      { method: 'GET' as const, url: '/api/runs' },
      { method: 'POST' as const, url: '/api/runs', payload: {} },
      { method: 'POST' as const, url: '/api/runs/run_1/generate' },
      { method: 'POST' as const, url: '/api/runs/run_1/validate' },
      { method: 'POST' as const, url: '/api/runs/run_1/pause' },
      { method: 'POST' as const, url: '/api/preview/scene', payload: { seed: 1 } },
    ]) {
      const noAuth = await app.inject(req);
      assert.equal(noAuth.statusCode, 401, `${req.method} ${req.url} without token should return 401`);
      const badAuth = await app.inject({
        ...req,
        headers: { 'x-sightline-admin-token': 'wrong-token' },
      });
      assert.equal(badAuth.statusCode, 401, `${req.method} ${req.url} with bad token should return 401`);
    }

    // Valid Bearer / x-sightline-admin-token succeeds
    const authHeaders = { authorization: 'Bearer test-secret-token-value' };
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/runs',
      headers: authHeaders,
      payload: {
        name: 'Auth Guard Test Run',
        seed: 777,
        tasksPerCategory: 1,
        counterfactualPairs: 0,
        warmupCount: 0,
        modelIds: ['sim:cv-spatial-alpha'],
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json() as { runId: string };
    const runId = created.runId;

    const listRes = await app.inject({ method: 'GET', url: '/api/runs', headers: authHeaders });
    assert.equal(listRes.statusCode, 200);

    const genRes = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/generate`,
      headers: { 'x-sightline-admin-token': 'test-secret-token-value' },
    });
    assert.equal(genRes.statusCode, 200);

    const valRes = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/validate`,
      headers: authHeaders,
    });
    assert.equal(valRes.statusCode, 200);

    const ctlRes = await app.inject({
      method: 'POST',
      url: `/api/runs/${runId}/pause`,
      headers: authHeaders,
    });
    assert.equal(ctlRes.statusCode, 200);
  } finally {
    await app.close();
    db.close();
    rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    if (prevHost === undefined) delete process.env.HOST;
    else process.env.HOST = prevHost;
    if (prevToken === undefined) delete process.env.SIGHTLINE_ADMIN_TOKEN;
    else process.env.SIGHTLINE_ADMIN_TOKEN = prevToken;
  }
});

test('Deployment browser auth: cookie login session, same-origin CORS, and logout lifecycle', async () => {
  assert.equal(isAllowedCorsOrigin('https://sightline.onrender.com', 'sightline.onrender.com'), true);
  assert.equal(isAllowedCorsOrigin('https://evil.example.com', 'sightline.onrender.com'), false);

  const tmpDir = mkdtempSync(join(tmpdir(), 'sightline-sec-cookie-'));
  const prevHost = process.env.HOST;
  const prevToken = process.env.SIGHTLINE_ADMIN_TOKEN;
  process.env.HOST = '0.0.0.0';
  process.env.SIGHTLINE_ADMIN_TOKEN = 'deploy-demo-secret-123';

  const { app, db } = await createSightlineApp({
    dbPath: join(tmpDir, 'sec-cookie.db'),
    assetsDir: join(tmpDir, 'assets'),
    seedDemoOnEmpty: false,
  });

  try {
    const initialStatus = await app.inject({ method: 'GET', url: '/api/auth/status' });
    assert.equal(initialStatus.statusCode, 200);
    assert.deepEqual(initialStatus.json(), {
      authRequired: true,
      authenticated: false,
      misconfiguredPublicHost: false,
      publicReadOnly: false,
    });

    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { token: 'wrong-secret' },
    });
    assert.equal(badLogin.statusCode, 401);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: {
        host: 'sightline.onrender.com',
        origin: 'https://sightline.onrender.com',
        'x-forwarded-proto': 'https',
      },
      payload: { token: 'deploy-demo-secret-123' },
    });
    assert.equal(loginRes.statusCode, 200);
    const setCookieHeader = loginRes.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
    assert.ok(rawCookie && rawCookie.includes('sightline_admin_session='));
    assert.ok(rawCookie.includes('HttpOnly'));
    assert.ok(rawCookie.includes('Secure'));
    assert.ok(!rawCookie.includes('deploy-demo-secret-123'), 'Session cookie must not expose raw token');

    const cookiePair = rawCookie.split(';')[0]!;

    const authedStatus = await app.inject({
      method: 'GET',
      url: '/api/auth/status',
      headers: { cookie: cookiePair },
    });
    assert.equal(authedStatus.statusCode, 200);
    assert.deepEqual(authedStatus.json(), {
      authRequired: true,
      authenticated: true,
      misconfiguredPublicHost: false,
      publicReadOnly: false,
    });

    const runsWithCookie = await app.inject({
      method: 'GET',
      url: '/api/runs',
      headers: { cookie: cookiePair },
    });
    assert.equal(runsWithCookie.statusCode, 200);

    const evilCors = await app.inject({
      method: 'POST',
      url: '/api/runs',
      headers: {
        host: 'sightline.onrender.com',
        origin: 'https://evil-attacker.example.com',
        cookie: cookiePair,
      },
      payload: {},
    });
    assert.equal(evilCors.statusCode, 500);

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: cookiePair },
    });
    assert.equal(logoutRes.statusCode, 200);
    const clearedCookie = String(logoutRes.headers['set-cookie']);
    assert.ok(clearedCookie.includes('Max-Age=0'));
  } finally {
    await app.close();
    db.close();
    rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    if (prevHost === undefined) delete process.env.HOST;
    else process.env.HOST = prevHost;
    if (prevToken === undefined) delete process.env.SIGHTLINE_ADMIN_TOKEN;
    else process.env.SIGHTLINE_ADMIN_TOKEN = prevToken;
  }
});

test('Deployment public read-only showcase: allows read GETs without login while keeping all mutations locked', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'sightline-sec-readonly-'));
  const prevHost = process.env.HOST;
  const prevToken = process.env.SIGHTLINE_ADMIN_TOKEN;
  const prevReadOnly = process.env.SIGHTLINE_PUBLIC_READONLY;
  process.env.HOST = '0.0.0.0';
  process.env.SIGHTLINE_ADMIN_TOKEN = 'judge-admin-secret';
  process.env.SIGHTLINE_PUBLIC_READONLY = 'true';

  const { app, db } = await createSightlineApp({
    dbPath: join(tmpDir, 'sec-ro.db'),
    assetsDir: join(tmpDir, 'assets'),
    seedDemoOnEmpty: false,
  });

  try {
    const guestStatus = await app.inject({ method: 'GET', url: '/api/auth/status' });
    assert.equal(guestStatus.statusCode, 200);
    assert.deepEqual(guestStatus.json(), {
      authRequired: false,
      authenticated: false,
      misconfiguredPublicHost: false,
      publicReadOnly: true,
    });

    // Read-only GET endpoints are accessible without logging in
    const runsRes = await app.inject({ method: 'GET', url: '/api/runs' });
    assert.equal(runsRes.statusCode, 200);
    const modelsRes = await app.inject({ method: 'GET', url: '/api/models' });
    assert.equal(modelsRes.statusCode, 200);

    // Every mutating endpoint MUST still return 401 without admin login
    for (const req of [
      { method: 'POST' as const, url: '/api/runs', payload: {} },
      { method: 'POST' as const, url: '/api/runs/demo/generate' },
      { method: 'POST' as const, url: '/api/runs/demo/evaluate' },
      { method: 'POST' as const, url: '/api/demo/judge-run', payload: {} },
      { method: 'POST' as const, url: '/api/preview/scene', payload: { seed: 1 } },
      { method: 'POST' as const, url: '/api/settings/providers', payload: { openrouterApiKey: 'sk-test' } },
    ]) {
      const res = await app.inject(req);
      assert.equal(res.statusCode, 401, `${req.method} ${req.url} must still fail with 401 in public read-only mode`);
    }

    // Admin login unlocks mutations cleanly
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { token: 'judge-admin-secret' },
    });
    assert.equal(loginRes.statusCode, 200);
    const rawSetCookie = String(loginRes.headers['set-cookie']);
    const cookiePair = rawSetCookie.split(';')[0]!;

    const adminStatus = await app.inject({
      method: 'GET',
      url: '/api/auth/status',
      headers: { cookie: cookiePair },
    });
    assert.deepEqual(adminStatus.json(), {
      authRequired: true,
      authenticated: true,
      misconfiguredPublicHost: false,
      publicReadOnly: false,
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/runs',
      headers: { cookie: cookiePair },
      payload: { name: 'Unlocked Run', seed: 99, tasksPerCategory: 1, counterfactualPairs: 0, warmupCount: 0 },
    });
    assert.equal(createRes.statusCode, 201);
  } finally {
    await app.close();
    db.close();
    rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    if (prevHost === undefined) delete process.env.HOST;
    else process.env.HOST = prevHost;
    if (prevToken === undefined) delete process.env.SIGHTLINE_ADMIN_TOKEN;
    else process.env.SIGHTLINE_ADMIN_TOKEN = prevToken;
    if (prevReadOnly === undefined) delete process.env.SIGHTLINE_PUBLIC_READONLY;
    else process.env.SIGHTLINE_PUBLIC_READONLY = prevReadOnly;
  }
});
