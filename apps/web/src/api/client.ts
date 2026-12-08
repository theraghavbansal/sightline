import type {
  BenchmarkConfig,
  ChallengeOperator,
  CounterfactualOperator,
  DifficultyLevel,
  EnrichedTask,
  ModelDescriptor,
  RunAnalyticsResult,
  RunSummaryRecord,
  SceneGraph,
  TaskCategory,
  TaskResponseItem,
} from '../types/api';

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  if (!res.ok) {
    if (
      res.status === 401 &&
      typeof window !== 'undefined' &&
      !url.startsWith('/api/auth/login') &&
      !url.startsWith('/api/auth/status')
    ) {
      window.dispatchEvent(new CustomEvent('sightline:auth-required'));
    }
    let msg = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const sightlineApi = {
  getHealth: () =>
    apiFetch<{ status: string; service: string; seeding?: boolean; timestamp: string }>('/api/health'),

  getAuthStatus: () =>
    apiFetch<{
      authRequired: boolean;
      authenticated: boolean;
      misconfiguredPublicHost: boolean;
      publicReadOnly: boolean;
    }>('/api/auth/status'),

  loginAdmin: (token: string) =>
    apiFetch<{ ok: boolean; authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    }),

  logoutAdmin: () =>
    apiFetch<{ ok: boolean; authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  listRuns: () => apiFetch<{ runs: RunSummaryRecord[] }>('/api/runs'),

  getRun: (runId: string) =>
    apiFetch<{ run: RunSummaryRecord; liveState: Record<string, unknown> | null }>(`/api/runs/${runId}`),

  createRun: (config: Partial<BenchmarkConfig>) =>
    apiFetch<{ runId: string; manifest: RunSummaryRecord['manifest'] }>('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    }),

  generateRun: (runId: string) =>
    apiFetch<{ runId: string; sceneCount: number; taskCount: number; pairCount: number }>(
      `/api/runs/${runId}/generate`,
      { method: 'POST' },
    ),

  validateRun: (runId: string) =>
    apiFetch<{
      runId: string;
      total: number;
      passed: number;
      warning: number;
      failed: number;
      balanceReport: {
        balanced: boolean;
        majorityClassBaseline: number;
        distributionByType: Record<string, Record<string, number>>;
        notes: string[];
      };
    }>(`/api/runs/${runId}/validate`, { method: 'POST' }),

  evaluateRun: (runId: string, sync = false) =>
    apiFetch<{ runId: string; status: string; analytics?: RunAnalyticsResult }>(
      `/api/runs/${runId}/evaluate${sync ? '?sync=true' : ''}`,
      { method: 'POST' },
    ),

  controlRun: (runId: string, action: 'pause' | 'resume' | 'cancel') =>
    apiFetch<{ ok: boolean; action: string }>(`/api/runs/${runId}/${action}`, { method: 'POST' }),

  getTasks: (
    runId: string,
    params?: {
      category?: string;
      difficulty?: string;
      validity?: string;
      pairedOnly?: boolean;
      failedOnly?: boolean;
    },
  ) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set('category', params.category);
    if (params?.difficulty) qs.set('difficulty', params.difficulty);
    if (params?.validity) qs.set('validity', params.validity);
    if (params?.pairedOnly) qs.set('pairedOnly', 'true');
    if (params?.failedOnly) qs.set('failedOnly', 'true');
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ runId: string; total: number; tasks: EnrichedTask[] }>(
      `/api/runs/${runId}/tasks${query}`,
    );
  },

  getScenes: (runId: string) =>
    apiFetch<{
      scenes: Array<{
        sceneId: string;
        runId: string;
        seed: number;
        sceneGraph: SceneGraph;
        imageUri: string;
        imageSha256: string;
        width: number;
        height: number;
      }>;
    }>(`/api/runs/${runId}/scenes`),

  getResults: (runId: string) =>
    apiFetch<{ run: RunSummaryRecord; analytics: RunAnalyticsResult; recentCallsCount: number }>(
      `/api/runs/${runId}/results`,
    ),

  getTaskDetail: (taskId: string) =>
    apiFetch<{
      task: EnrichedTask;
      scene: {
        sceneId: string;
        seed: number;
        sceneGraph: SceneGraph;
        imageUri: string;
        imageSha256: string;
        width: number;
        height: number;
      };
      promptSentToModels: { promptText: string; promptHash: string };
      responses: TaskResponseItem[];
      pairedSibling: {
        task: EnrichedTask;
        scene: {
          sceneId: string;
          seed: number;
          sceneGraph: SceneGraph;
          imageUri: string;
          imageSha256: string;
          width: number;
          height: number;
        };
        responses: TaskResponseItem[];
      } | null;
    }>(`/api/tasks/${taskId}`),

  replayRun: (runId: string) =>
    apiFetch<{
      originalRunId: string;
      replayRunId: string;
      versionDifferences: string[];
      sceneImageParityCount: number;
      totalScenes: number;
      analytics: RunAnalyticsResult;
    }>(`/api/runs/${runId}/replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ evaluateNow: true }),
    }),

  compareRuns: (runAId: string, runBId: string) =>
    apiFetch<{
      runA: { runId: string; name: string; seed: number; analytics: RunAnalyticsResult };
      runB: { runId: string; name: string; seed: number; analytics: RunAnalyticsResult };
      manifestDiffs: string[];
      seedMatch: boolean;
    }>(`/api/runs/${runAId}/compare/${runBId}`),

  launchJudgeDemo: (seed?: number) =>
    apiFetch<{ runId: string; analytics: RunAnalyticsResult }>('/api/demo/judge-run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed }),
    }),

  previewScene: (params: {
    seed: number;
    difficulty: DifficultyLevel;
    challengeOperator: ChallengeOperator;
    category: TaskCategory;
    counterfactualOperator: CounterfactualOperator;
    layoutTemplate: 'cross_aisle' | 'bay_corridor' | 'perimeter_loop';
  }) =>
    apiFetch<{
      scene: SceneGraph;
      svg: string;
      task: EnrichedTask;
      counterfactual: {
        valid: boolean;
        rejectionReason: string | null;
        diff: NonNullable<EnrichedTask['sceneDiff']>;
        modifiedScene: SceneGraph;
        modifiedSvg: string;
        modifiedTask: EnrichedTask;
      };
    }>('/api/preview/scene', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  getModels: () =>
    apiFetch<{
      models: ModelDescriptor[];
      providerStatus: Record<string, { configured: boolean; baseUrl?: string }>;
    }>('/api/models'),

  saveProviderKeys: (payload: Record<string, string>) =>
    apiFetch<{
      ok: boolean;
      providerStatus: Record<string, { configured: boolean; baseUrl?: string }>;
    }>('/api/settings/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  verifyRunExport: (runId: string) =>
    apiFetch<{
      valid: boolean;
      runId: string;
      taskCount: number;
      sceneCount: number;
      verifiedImages: number;
      imageHashMismatches: string[];
      solverReverificationPasses: number;
      solverReverificationFailures: unknown[];
    }>(`/api/runs/${runId}/verify-export`, { method: 'POST' }),

  verifyUploadedZip: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch<{
      valid: boolean;
      runId: string;
      taskCount: number;
      sceneCount: number;
      verifiedImages: number;
      imageHashMismatches: string[];
      solverReverificationPasses: number;
      solverReverificationFailures: unknown[];
    }>('/api/audit/verify-bundle', { method: 'POST', body: fd });
  },

  runSelfTest: () =>
    apiFetch<{
      allPassed: boolean;
      checks: Array<{ id: string; name: string; passed: boolean; detail: string }>;
      checkedAt: string;
    }>('/api/audit/self-test'),
};
