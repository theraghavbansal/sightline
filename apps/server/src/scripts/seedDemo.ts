import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SightlineRepository } from '../db/repository.ts';
import { openSightlineDb } from '../db/schema.ts';
import { buildDefaultDemoConfig, runCompletePipeline } from '../engines/evaluationEngine.ts';

const serverRoot = resolve(import.meta.dirname, '..', '..');
const dbPath = process.env.SIGHTLINE_DB_PATH ?? join(serverRoot, 'data', 'sightline.db');
const assetsDir = process.env.SIGHTLINE_ASSETS_DIR ?? join(serverRoot, 'data', 'assets');
mkdirSync(assetsDir, { recursive: true });

const db = openSightlineDb(dbPath);
const repo = new SightlineRepository(db);
const cfg = buildDefaultDemoConfig(20261205, 'Flagship Warehouse Crash-Test Run');
const { runId, analytics } = await runCompletePipeline(repo, cfg, assetsDir, 'run_demo_flagship_01');
console.log(`Seeded run=${runId}: validTasks=${analytics.validTasks}, models=${analytics.models.length}`);
db.close();
