import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openSightlineDb(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS benchmark_runs (
      run_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL,
      seed INTEGER NOT NULL,
      generator_version TEXT NOT NULL,
      renderer_version TEXT NOT NULL,
      task_schema_version TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      config_json TEXT NOT NULL,
      manifest_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scenes (
      scene_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      seed INTEGER NOT NULL,
      scene_graph_json TEXT NOT NULL,
      image_uri TEXT NOT NULL,
      image_sha256 TEXT NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      render_version TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES benchmark_runs(run_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      task_id TEXT PRIMARY KEY,
      scene_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      category TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      template_id TEXT NOT NULL,
      question_text TEXT NOT NULL,
      answer_type TEXT NOT NULL,
      alias_map_json TEXT NOT NULL,
      numeric_tolerance_json TEXT NOT NULL,
      executable_program_json TEXT NOT NULL,
      ground_truth_json TEXT NOT NULL,
      solver_name TEXT NOT NULL,
      solver_version TEXT NOT NULL,
      validity_status TEXT NOT NULL,
      validity_evidence_json TEXT NOT NULL,
      pair_id TEXT,
      pair_role TEXT,
      scene_diff_json TEXT,
      is_warmup INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (scene_id) REFERENCES scenes(scene_id) ON DELETE CASCADE,
      FOREIGN KEY (run_id) REFERENCES benchmark_runs(run_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS models (
      model_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      exact_model_identifier TEXT NOT NULL,
      display_name TEXT NOT NULL,
      descriptor_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_responses (
      response_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      raw_response TEXT NOT NULL,
      normalized_answer TEXT,
      status TEXT NOT NULL,
      latency_ms INTEGER NOT NULL,
      usage_json TEXT NOT NULL,
      request_metadata_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE,
      FOREIGN KEY (model_id) REFERENCES models(model_id),
      FOREIGN KEY (run_id) REFERENCES benchmark_runs(run_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scores (
      score_id TEXT PRIMARY KEY,
      response_id TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      error_category TEXT NOT NULL,
      scoring_rule_version TEXT NOT NULL,
      normalization_reason TEXT NOT NULL,
      scored_at TEXT NOT NULL,
      FOREIGN KEY (response_id) REFERENCES model_responses(response_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_scenes_run ON scenes(run_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_run ON tasks(run_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_pair ON tasks(pair_id);
    CREATE INDEX IF NOT EXISTS idx_responses_run ON model_responses(run_id);
    CREATE INDEX IF NOT EXISTS idx_responses_task ON model_responses(task_id);
    CREATE INDEX IF NOT EXISTS idx_scores_resp ON scores(response_id);
  `);

  return db;
}
