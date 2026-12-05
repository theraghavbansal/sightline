import type { DatabaseSync } from 'node:sqlite';
import type {
  BenchmarkConfig,
  BenchmarkTask,
  FailureCategory,
  ModelDescriptor,
  RunManifest,
  SceneGraph,
  ValidityReport,
} from '../types/domain.ts';
import type { StoredResponseWithScore } from '../engines/analyticsEngine.ts';

export interface StoredRunRecord {
  runId: string;
  name: string;
  createdAt: string;
  status: string;
  seed: number;
  generatorVersion: string;
  rendererVersion: string;
  taskSchemaVersion: string;
  promptVersion: string;
  config: BenchmarkConfig;
  manifest: RunManifest;
}

export interface StoredSceneRecord {
  sceneId: string;
  runId: string;
  seed: number;
  sceneGraph: SceneGraph;
  imageUri: string;
  imageSha256: string;
  width: number;
  height: number;
  renderVersion: string;
  createdAt: string;
}

export class SightlineRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  insertRun(run: StoredRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO benchmark_runs (
          run_id, name, created_at, status, seed,
          generator_version, renderer_version, task_schema_version, prompt_version,
          config_json, manifest_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.runId,
        run.name,
        run.createdAt,
        run.status,
        run.seed,
        run.generatorVersion,
        run.rendererVersion,
        run.taskSchemaVersion,
        run.promptVersion,
        JSON.stringify(run.config),
        JSON.stringify(run.manifest),
      );
  }

  updateRunStatus(runId: string, status: string): void {
    this.db.prepare('UPDATE benchmark_runs SET status = ? WHERE run_id = ?').run(status, runId);
  }

  updateRunManifest(runId: string, manifest: RunManifest): void {
    this.db
      .prepare('UPDATE benchmark_runs SET manifest_json = ?, config_json = ? WHERE run_id = ?')
      .run(JSON.stringify(manifest), JSON.stringify(manifest.config), runId);
  }

  getRun(runId: string): StoredRunRecord | null {
    const row = this.db
      .prepare('SELECT * FROM benchmark_runs WHERE run_id = ?')
      .get(runId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      runId: String(row.run_id),
      name: String(row.name),
      createdAt: String(row.created_at),
      status: String(row.status),
      seed: Number(row.seed),
      generatorVersion: String(row.generator_version),
      rendererVersion: String(row.renderer_version),
      taskSchemaVersion: String(row.task_schema_version),
      promptVersion: String(row.prompt_version),
      config: JSON.parse(String(row.config_json)) as BenchmarkConfig,
      manifest: JSON.parse(String(row.manifest_json)) as RunManifest,
    };
  }

  listRuns(): Array<StoredRunRecord & { taskCount: number; validTaskCount: number; responseCount: number }> {
    const rows = this.db
      .prepare(
        `SELECT r.*,
          (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.run_id AND t.is_warmup = 0) AS task_count,
          (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.run_id AND t.is_warmup = 0 AND t.validity_status != 'failed') AS valid_task_count,
          (SELECT COUNT(*) FROM model_responses mr WHERE mr.run_id = r.run_id) AS response_count
         FROM benchmark_runs r
         ORDER BY r.created_at DESC`,
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      runId: String(row.run_id),
      name: String(row.name),
      createdAt: String(row.created_at),
      status: String(row.status),
      seed: Number(row.seed),
      generatorVersion: String(row.generator_version),
      rendererVersion: String(row.renderer_version),
      taskSchemaVersion: String(row.task_schema_version),
      promptVersion: String(row.prompt_version),
      config: JSON.parse(String(row.config_json)) as BenchmarkConfig,
      manifest: JSON.parse(String(row.manifest_json)) as RunManifest,
      taskCount: Number(row.task_count ?? 0),
      validTaskCount: Number(row.valid_task_count ?? 0),
      responseCount: Number(row.response_count ?? 0),
    }));
  }

  clearRunGeneratedArtifacts(runId: string): void {
    this.db.prepare('DELETE FROM model_responses WHERE run_id = ?').run(runId);
    this.db.prepare('DELETE FROM tasks WHERE run_id = ?').run(runId);
    this.db.prepare('DELETE FROM scenes WHERE run_id = ?').run(runId);
  }

  clearRunResponses(runId: string): void {
    this.db.prepare('DELETE FROM model_responses WHERE run_id = ?').run(runId);
  }

  upsertModel(model: ModelDescriptor): void {
    this.db
      .prepare(
        `INSERT INTO models (model_id, provider, exact_model_identifier, display_name, descriptor_json)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(model_id) DO UPDATE SET
           provider = excluded.provider,
           exact_model_identifier = excluded.exact_model_identifier,
           display_name = excluded.display_name,
           descriptor_json = excluded.descriptor_json`,
      )
      .run(
        model.modelId,
        model.provider,
        model.exactModelIdentifier,
        model.displayName,
        JSON.stringify(model),
      );
  }

  insertScene(scene: StoredSceneRecord): void {
    this.db
      .prepare(
        `INSERT INTO scenes (
          scene_id, run_id, seed, scene_graph_json, image_uri, image_sha256,
          width, height, render_version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        scene.sceneId,
        scene.runId,
        scene.seed,
        JSON.stringify(scene.sceneGraph),
        scene.imageUri,
        scene.imageSha256,
        scene.width,
        scene.height,
        scene.renderVersion,
        scene.createdAt,
      );
  }

  getScenesForRun(runId: string): StoredSceneRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM scenes WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      sceneId: String(row.scene_id),
      runId: String(row.run_id),
      seed: Number(row.seed),
      sceneGraph: JSON.parse(String(row.scene_graph_json)) as SceneGraph,
      imageUri: String(row.image_uri),
      imageSha256: String(row.image_sha256),
      width: Number(row.width),
      height: Number(row.height),
      renderVersion: String(row.render_version),
      createdAt: String(row.created_at),
    }));
  }

  getScene(sceneId: string): StoredSceneRecord | null {
    const row = this.db
      .prepare('SELECT * FROM scenes WHERE scene_id = ?')
      .get(sceneId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      sceneId: String(row.scene_id),
      runId: String(row.run_id),
      seed: Number(row.seed),
      sceneGraph: JSON.parse(String(row.scene_graph_json)) as SceneGraph,
      imageUri: String(row.image_uri),
      imageSha256: String(row.image_sha256),
      width: Number(row.width),
      height: Number(row.height),
      renderVersion: String(row.render_version),
      createdAt: String(row.created_at),
    };
  }

  insertTask(task: BenchmarkTask): void {
    this.db
      .prepare(
        `INSERT INTO tasks (
          task_id, scene_id, run_id, category, difficulty, template_id,
          question_text, answer_type, alias_map_json, numeric_tolerance_json,
          executable_program_json, ground_truth_json, solver_name, solver_version,
          validity_status, validity_evidence_json, pair_id, pair_role, scene_diff_json, is_warmup
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.taskId,
        task.sceneId,
        task.runId,
        task.category,
        task.difficulty,
        task.templateId,
        task.questionText,
        task.answerType,
        JSON.stringify(task.aliasMap),
        JSON.stringify(task.numericTolerance),
        JSON.stringify(task.program),
        JSON.stringify(task.groundTruth),
        task.groundTruth.solverName,
        task.groundTruth.solverVersion,
        task.validity.status,
        JSON.stringify(task.validity),
        task.pairId,
        task.pairRole,
        task.sceneDiff ? JSON.stringify(task.sceneDiff) : null,
        task.isWarmup ? 1 : 0,
      );
  }

  updateTaskValidity(taskId: string, validity: ValidityReport): void {
    this.db
      .prepare('UPDATE tasks SET validity_status = ?, validity_evidence_json = ? WHERE task_id = ?')
      .run(validity.status, JSON.stringify(validity), taskId);
  }

  private mapTaskRow(row: Record<string, unknown>): BenchmarkTask {
    return {
      taskId: String(row.task_id),
      sceneId: String(row.scene_id),
      runId: String(row.run_id),
      category: String(row.category) as BenchmarkTask['category'],
      difficulty: String(row.difficulty) as BenchmarkTask['difficulty'],
      templateId: String(row.template_id),
      questionText: String(row.question_text),
      answerType: String(row.answer_type) as BenchmarkTask['answerType'],
      aliasMap: JSON.parse(String(row.alias_map_json)) as Record<string, string>,
      numericTolerance: JSON.parse(String(row.numeric_tolerance_json)) as { abs: number; rel: number },
      program: JSON.parse(String(row.executable_program_json)) as BenchmarkTask['program'],
      groundTruth: JSON.parse(String(row.ground_truth_json)) as BenchmarkTask['groundTruth'],
      validity: JSON.parse(String(row.validity_evidence_json)) as ValidityReport,
      pairId: row.pair_id ? String(row.pair_id) : null,
      pairRole: row.pair_role ? (String(row.pair_role) as BenchmarkTask['pairRole']) : null,
      sceneDiff: row.scene_diff_json ? (JSON.parse(String(row.scene_diff_json)) as BenchmarkTask['sceneDiff']) : null,
      isWarmup: Number(row.is_warmup) === 1,
    };
  }

  getTasksForRun(runId: string): BenchmarkTask[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE run_id = ? ORDER BY rowid ASC')
      .all(runId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  getTask(taskId: string): BenchmarkTask | null {
    const row = this.db
      .prepare('SELECT * FROM tasks WHERE task_id = ?')
      .get(taskId) as Record<string, unknown> | undefined;
    return row ? this.mapTaskRow(row) : null;
  }

  getTasksByPairId(pairId: string): BenchmarkTask[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE pair_id = ? ORDER BY rowid ASC')
      .all(pairId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  insertResponseAndScore(params: {
    responseId: string;
    taskId: string;
    modelId: string;
    runId: string;
    rawResponse: string;
    normalizedAnswer: string | null;
    status: string;
    latencyMs: number;
    usage: Record<string, unknown>;
    requestMetadata: Record<string, unknown>;
    createdAt: string;
    scoreId: string;
    isCorrect: boolean;
    errorCategories: FailureCategory[];
    scoringRuleVersion: string;
    normalizationReason: string;
    scoredAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO model_responses (
          response_id, task_id, model_id, run_id, raw_response,
          normalized_answer, status, latency_ms, usage_json, request_metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.responseId,
        params.taskId,
        params.modelId,
        params.runId,
        params.rawResponse,
        params.normalizedAnswer,
        params.status,
        params.latencyMs,
        JSON.stringify(params.usage),
        JSON.stringify(params.requestMetadata),
        params.createdAt,
      );

    this.db
      .prepare(
        `INSERT INTO scores (
          score_id, response_id, is_correct, error_category, scoring_rule_version, normalization_reason, scored_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.scoreId,
        params.responseId,
        params.isCorrect ? 1 : 0,
        JSON.stringify(params.errorCategories),
        params.scoringRuleVersion,
        params.normalizationReason,
        params.scoredAt,
      );
  }

  getResponsesWithScoresForRun(runId: string): StoredResponseWithScore[] {
    const rows = this.db
      .prepare(
        `SELECT mr.*, s.is_correct, s.error_category
         FROM model_responses mr
         JOIN scores s ON s.response_id = mr.response_id
         WHERE mr.run_id = ?
         ORDER BY mr.rowid ASC`,
      )
      .all(runId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      responseId: String(r.response_id),
      taskId: String(r.task_id),
      modelId: String(r.model_id),
      runId: String(r.run_id),
      rawResponse: String(r.raw_response),
      normalizedAnswer: r.normalized_answer !== null ? String(r.normalized_answer) : null,
      status: String(r.status) as StoredResponseWithScore['status'],
      latencyMs: Number(r.latency_ms),
      usage: JSON.parse(String(r.usage_json)) as StoredResponseWithScore['usage'],
      requestMetadata: JSON.parse(String(r.request_metadata_json)) as Record<string, unknown>,
      isCorrect: Number(r.is_correct) === 1,
      errorCategories: JSON.parse(String(r.error_category)) as FailureCategory[],
      createdAt: String(r.created_at),
    }));
  }

  getResponsesForTask(taskId: string): Array<StoredResponseWithScore & { normalizationReason: string }> {
    const rows = this.db
      .prepare(
        `SELECT mr.*, s.is_correct, s.error_category, s.normalization_reason
         FROM model_responses mr
         JOIN scores s ON s.response_id = mr.response_id
         WHERE mr.task_id = ?
         ORDER BY mr.rowid ASC`,
      )
      .all(taskId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      responseId: String(r.response_id),
      taskId: String(r.task_id),
      modelId: String(r.model_id),
      runId: String(r.run_id),
      rawResponse: String(r.raw_response),
      normalizedAnswer: r.normalized_answer !== null ? String(r.normalized_answer) : null,
      status: String(r.status) as StoredResponseWithScore['status'],
      latencyMs: Number(r.latency_ms),
      usage: JSON.parse(String(r.usage_json)) as StoredResponseWithScore['usage'],
      requestMetadata: JSON.parse(String(r.request_metadata_json)) as Record<string, unknown>,
      isCorrect: Number(r.is_correct) === 1,
      errorCategories: JSON.parse(String(r.error_category)) as FailureCategory[],
      normalizationReason: String(r.normalization_reason ?? ''),
      createdAt: String(r.created_at),
    }));
  }
}
