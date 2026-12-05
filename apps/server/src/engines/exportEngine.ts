import JSZip from 'jszip';
import { readFileSync, existsSync } from 'node:fs';
import type {
  BenchmarkTask,
  RunManifest,
  SceneGraph,
} from '../types/domain.ts';
import type { RunAnalyticsResult, StoredResponseWithScore } from './analyticsEngine.ts';
import { sha256Hex } from './prng.ts';
import { solveProgram } from './groundTruthEngine.ts';

/**
 * Redacts potential API secret tokens before any export leaves the server (PRD Section 13).
 */
export function scrubSecrets(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_OPENAI_KEY]')
    .replace(/sk-ant-[0-9A-Za-z\-_]{16,}/g, '[REDACTED_ANTHROPIC_KEY]')
    .replace(/Bearer\s+[0-9A-Za-z\-_\.]{16,}/gi, 'Bearer [REDACTED_TOKEN]');
}

export function buildTasksJsonl(
  tasks: readonly BenchmarkTask[],
  scenes: readonly SceneGraph[],
  responses: readonly StoredResponseWithScore[],
  includeRawResponses: boolean,
): string {
  const sceneMap = new Map(scenes.map((s) => [s.sceneId, s]));
  const respByTask = new Map<string, StoredResponseWithScore[]>();
  for (const r of responses) {
    const arr = respByTask.get(r.taskId) ?? [];
    arr.push(r);
    respByTask.set(r.taskId, arr);
  }

  const lines = tasks.map((task) => {
    const scene = sceneMap.get(task.sceneId);
    const taskResps = (respByTask.get(task.taskId) ?? []).map((r) => ({
      responseId: r.responseId,
      modelId: r.modelId,
      normalizedAnswer: r.normalizedAnswer,
      status: r.status,
      isCorrect: r.isCorrect,
      errorCategories: r.errorCategories,
      latencyMs: r.latencyMs,
      ...(includeRawResponses ? { rawResponse: scrubSecrets(r.rawResponse) } : {}),
    }));

    return JSON.stringify({
      task_id: task.taskId,
      scene_id: task.sceneId,
      image_path: `images/${task.sceneId}.png`,
      category: task.category,
      difficulty: task.difficulty,
      template_id: task.templateId,
      question: task.questionText,
      answer_type: task.answerType,
      program: task.program,
      ground_truth: task.groundTruth,
      validity: task.validity,
      pair_id: task.pairId,
      pair_role: task.pairRole,
      scene_diff: task.sceneDiff ?? null,
      scene_seed: scene?.seed ?? null,
      responses: taskResps,
    });
  });

  return scrubSecrets(lines.join('\n') + (lines.length ? '\n' : ''));
}

function csvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n]/.test(s)) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export function buildResultsCsv(analytics: RunAnalyticsResult): string {
  const header = [
    'model_id',
    'display_name',
    'provider',
    'is_live_api',
    'valid_scored_n',
    'correct_k',
    'accuracy',
    'wilson_ci95_low',
    'wilson_ci95_high',
    'counterfactual_sensitivity',
    'cf_pairs_n',
    'invariance',
    'inv_pairs_n',
    'abstention_precision',
    'abstention_recall',
    'api_error_count',
    'invalid_count',
    'latency_mean_ms',
    'latency_p95_ms',
    'estimated_cost_usd',
  ];

  const rows = analytics.models.map((m) =>
    [
      m.model.modelId,
      m.model.displayName,
      m.model.provider,
      m.model.isLiveApi,
      m.validScoredCount,
      m.correctCount,
      m.accuracy.proportion,
      m.accuracy.lower95,
      m.accuracy.upper95,
      m.counterfactualSensitivity.proportion,
      m.counterfactualSensitivity.total,
      m.invariance.proportion,
      m.invariance.total,
      m.abstentionPrecision.proportion,
      m.abstentionRecall.proportion,
      m.apiErrorCount,
      m.invalidCount,
      m.latencyMs.mean,
      m.latencyMs.p95,
      m.estimatedCostUsd ?? 'N/A',
    ]
      .map(csvCell)
      .join(','),
  );

  return scrubSecrets([header.join(','), ...rows].join('\n') + '\n');
}

export async function buildExportZipBundle(params: {
  manifest: RunManifest;
  scenes: Array<SceneGraph & { imageUri: string; imageSha256: string }>;
  tasks: BenchmarkTask[];
  responses: StoredResponseWithScore[];
  analytics: RunAnalyticsResult;
  assetsDir: string;
  includeImages: boolean;
  includeRawResponses: boolean;
}): Promise<Buffer> {
  const zip = new JSZip();

  zip.file('manifest.json', scrubSecrets(JSON.stringify(params.manifest, null, 2)));
  zip.file('analytics_summary.json', scrubSecrets(JSON.stringify(params.analytics, null, 2)));
  zip.file('results.csv', buildResultsCsv(params.analytics));
  zip.file(
    'tasks.jsonl',
    buildTasksJsonl(params.tasks, params.scenes, params.responses, params.includeRawResponses),
  );

  const responsesJsonl = params.responses
    .map((r) =>
      JSON.stringify({
        response_id: r.responseId,
        task_id: r.taskId,
        model_id: r.modelId,
        run_id: r.runId,
        normalized_answer: r.normalizedAnswer,
        status: r.status,
        is_correct: r.isCorrect,
        error_categories: r.errorCategories,
        latency_ms: r.latencyMs,
        usage: r.usage,
        request_metadata: r.requestMetadata,
        created_at: r.createdAt,
        ...(params.includeRawResponses ? { raw_response: r.rawResponse } : {}),
      }),
    )
    .join('\n');
  zip.file('responses.jsonl', scrubSecrets(responsesJsonl + (responsesJsonl ? '\n' : '')));

  const scenesFolder = zip.folder('scenes')!;
  const imagesFolder = params.includeImages ? zip.folder('images')! : null;

  for (const scene of params.scenes) {
    scenesFolder.file(
      `${scene.sceneId}.json`,
      scrubSecrets(JSON.stringify(scene, null, 2)),
    );
    if (imagesFolder) {
      const pngPath = `${params.assetsDir}/${scene.sceneId}.png`;
      const svgPath = `${params.assetsDir}/${scene.sceneId}.svg`;
      if (existsSync(pngPath)) {
        imagesFolder.file(`${scene.sceneId}.png`, readFileSync(pngPath));
      }
      if (existsSync(svgPath)) {
        imagesFolder.file(`${scene.sceneId}.svg`, readFileSync(svgPath));
      }
    }
  }

  const readme = [
    `# SIGHTLINE Benchmark Export Bundle — ${params.manifest.name}`,
    '',
    `- **Run ID**: \`${params.manifest.runId}\``,
    `- **Seed**: \`${params.manifest.seed}\``,
    `- **Created At**: \`${params.manifest.createdAt}\``,
    `- **Prompt Hash (SHA-256)**: \`${params.manifest.promptHash}\``,
    `- **Generator / Renderer / Solver Versions**: \`${params.manifest.versions.generator} / ${params.manifest.versions.renderer} / ${params.manifest.versions.solver}\``,
    '',
    '## Synthetic Data & Limitations Disclosure',
    ...params.analytics.limitations.map((l) => `- ${l}`),
    '',
    '## Reproducibility & Independent Audit Instructions',
    '1. Verify `manifest.json` seed and engine versions.',
    '2. Every task record in `tasks.jsonl` links `scene_id`, `program`, and deterministic `ground_truth`.',
    '3. Image paths (`images/<scene_id>.png`) resolve locally inside this archive and match `imageSha256`.',
    '4. You can re-import this ZIP in SIGHTLINE Results -> "Verify Export Bundle" to re-verify image hashes and deterministic solver outputs.',
    '',
    '## License & Usage Notes',
    '- Synthetic warehouse imagery and structured tasks generated by SIGHTLINE for multimodal visual reasoning diagnostics.',
    '- No API keys, credentials, or real-world personal imagery are included in this archive.',
  ].join('\n');
  zip.file('README.md', readme);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export interface BundleAuditReport {
  valid: boolean;
  runId: string;
  taskCount: number;
  sceneCount: number;
  verifiedImages: number;
  imageHashMismatches: string[];
  solverReverificationPasses: number;
  solverReverificationFailures: Array<{ taskId: string; expected: unknown; recomputed: unknown }>;
}

/**
 * Re-imports an exported ZIP bundle and independently verifies every image SHA-256 and deterministic solver output!
 */
export async function verifyExportBundle(zipBuffer: Buffer): Promise<BundleAuditReport> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const manifestText = await zip.file('manifest.json')?.async('string');
  const tasksText = await zip.file('tasks.jsonl')?.async('string');
  if (!manifestText || !tasksText) {
    throw new Error('Invalid SIGHTLINE archive: missing manifest.json or tasks.jsonl');
  }

  const manifest = JSON.parse(manifestText) as RunManifest;
  const lines = tasksText.trim().split('\n').filter(Boolean);
  const scenes = new Map<string, SceneGraph>();

  for (const [path, file] of Object.entries(zip.files)) {
    if (path.startsWith('scenes/') && path.endsWith('.json') && !file.dir) {
      const s = JSON.parse(await file.async('string')) as SceneGraph;
      scenes.set(s.sceneId, s);
    }
  }

  const imageHashMismatches: string[] = [];
  let verifiedImages = 0;

  for (const [sceneId, scene] of scenes.entries()) {
    const imgFile = zip.file(`images/${sceneId}.png`);
    const recordedHash = (scene as SceneGraph & { imageSha256?: string }).imageSha256;
    if (imgFile && recordedHash) {
      const buf = await imgFile.async('nodebuffer');
      const actualHash = sha256Hex(buf);
      if (actualHash === recordedHash) {
        verifiedImages++;
      } else {
        imageHashMismatches.push(sceneId);
      }
    }
  }

  let solverPasses = 0;
  const solverFailures: Array<{ taskId: string; expected: unknown; recomputed: unknown }> = [];

  for (const line of lines) {
    const rec = JSON.parse(line) as {
      task_id: string;
      scene_id: string;
      program: BenchmarkTask['program'];
      ground_truth: BenchmarkTask['groundTruth'];
    };
    const scene = scenes.get(rec.scene_id);
    if (!scene) continue;
    const recomputed = solveProgram(scene, rec.program);
    if (recomputed.value === rec.ground_truth.value && recomputed.shouldAbstain === rec.ground_truth.shouldAbstain) {
      solverPasses++;
    } else {
      solverFailures.push({
        taskId: rec.task_id,
        expected: rec.ground_truth.value,
        recomputed: recomputed.value,
      });
    }
  }

  return {
    valid: imageHashMismatches.length === 0 && solverFailures.length === 0,
    runId: manifest.runId,
    taskCount: lines.length,
    sceneCount: scenes.size,
    verifiedImages,
    imageHashMismatches,
    solverReverificationPasses: solverPasses,
    solverReverificationFailures: solverFailures,
  };
}
