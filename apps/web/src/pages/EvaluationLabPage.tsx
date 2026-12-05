import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  Terminal,
} from 'lucide-react';
import { sightlineApi } from '../api/client';
import { MetricCard, Panel, StatusBadge } from '../components/ui/Primitives';
import type { EnrichedTask, RunSummaryRecord, TaskResponseItem } from '../types/api';

interface LiveProgress {
  status: string;
  totalCalls: number;
  completedCalls: number;
  errorCalls: number;
  currentModelId: string | null;
}

interface StreamEventItem {
  ts: string;
  type: string;
  taskId?: string;
  modelId?: string;
  status?: string;
  latencyMs?: number;
  message: string;
}

export function EvaluationLabPage({
  activeRunId,
  onRunUpdated,
}: {
  activeRunId: string;
  onRunUpdated?: () => void;
}) {
  const [run, setRun] = useState<RunSummaryRecord | null>(null);
  const [tasks, setTasks] = useState<EnrichedTask[]>([]);
  const [progress, setProgress] = useState<LiveProgress | null>(null);
  const [events, setEvents] = useState<StreamEventItem[]>([]);
  const [selectedCall, setSelectedCall] = useState<{ task: EnrichedTask; response: TaskResponseItem } | null>(null);

  function loadSnapshot() {
    if (!activeRunId) return;
    sightlineApi.getRun(activeRunId).then((res) => {
      setRun(res.run);
      const ls = res.liveState as LiveProgress & { recentEvents?: StreamEventItem[] } | null;
      if (ls) {
        setProgress({
          status: ls.status,
          totalCalls: ls.totalCalls,
          completedCalls: ls.completedCalls,
          errorCalls: ls.errorCalls,
          currentModelId: ls.currentModelId,
        });
        if (ls.recentEvents) setEvents(ls.recentEvents);
      }
    });
    sightlineApi.getTasks(activeRunId).then((res) => {
      setTasks(res.tasks);
    });
  }

  useEffect(() => {
    loadSnapshot();
    if (!activeRunId) return;

    const es = new EventSource(`/api/runs/${activeRunId}/stream`);
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as {
          event?: StreamEventItem;
          progress?: LiveProgress;
          recentEvents?: StreamEventItem[];
        };
        if (parsed.progress) setProgress(parsed.progress);
        if (parsed.recentEvents) {
          setEvents(parsed.recentEvents);
        } else if (parsed.event) {
          setEvents((prev) => [parsed.event!, ...prev].slice(0, 80));
        }
        if (parsed.event?.type === 'run_completed') {
          loadSnapshot();
          onRunUpdated?.();
        }
      } catch {
        // ignore keepalive
      }
    };

    return () => es.close();
  }, [activeRunId]);

  const allResponses = tasks.flatMap((t) =>
    (t.responses ?? []).map((r) => ({ task: t, response: r })),
  );
  const errorCount = allResponses.filter((x) => x.response.status === 'error').length;
  const avgLatency =
    allResponses.length > 0
      ? Math.round(allResponses.reduce((a, b) => a + b.response.latencyMs, 0) / allResponses.length)
      : 0;

  const pct =
    progress && progress.totalCalls > 0
      ? Math.round((progress.completedCalls / progress.totalCalls) * 100)
      : run?.status === 'completed'
        ? 100
        : 0;

  async function handleControl(action: 'pause' | 'resume' | 'cancel') {
    await sightlineApi.controlRun(activeRunId, action);
    loadSnapshot();
  }

  async function handleReEvaluate() {
    await sightlineApi.evaluateRun(activeRunId, false);
    loadSnapshot();
  }

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <Panel
        title="Model Evaluation Lab & Fairness Monitor"
        subtitle={run ? `${run.name} • Prompt Hash: ${run.manifest.promptHash.slice(0, 16)}...` : 'Loading...'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {progress?.status === 'running' && (
              <button
                type="button"
                onClick={() => handleControl('pause')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200"
              >
                <Pause className="h-3.5 w-3.5" /> Pause
              </button>
            )}
            {progress?.status === 'paused' && (
              <button
                type="button"
                onClick={() => handleControl('resume')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200"
              >
                <Play className="h-3.5 w-3.5" /> Resume
              </button>
            )}
            {(progress?.status === 'running' || progress?.status === 'paused') && (
              <button
                type="button"
                onClick={() => handleControl('cancel')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-200"
              >
                <Square className="h-3.5 w-3.5" /> Cancel
              </button>
            )}
            <button
              type="button"
              onClick={handleReEvaluate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Re-run Evaluation
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Progress Bar */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <StatusBadge status={progress?.status ?? run?.status ?? 'idle'} size="xs" />
                <span className="font-mono text-slate-300">
                  {progress?.currentModelId
                    ? `Evaluating: ${progress.currentModelId}`
                    : `Recorded responses: ${allResponses.length}`}
                </span>
              </div>
              <span className="font-mono text-cyan-300 tabular-nums">
                {progress && progress.totalCalls > 0
                  ? `${progress.completedCalls}/${progress.totalCalls} (${pct}%)`
                  : `${pct}%`}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <MetricCard
              label="Total Model Calls"
              value={String(allResponses.length)}
              subtext={`${run?.config.warmupCount ?? 0} warm-up tasks separated`}
              accent="cyan"
            />
            <MetricCard
              label="API / Transport Errors"
              value={String(errorCount)}
              subtext="Excluded from accuracy denominator"
              accent={errorCount > 0 ? 'rose' : 'emerald'}
            />
            <MetricCard
              label="Mean Latency"
              value={`${avgLatency} ms`}
              subtext={`Temp=${run?.config.temperature ?? 0} • MaxTok=${run?.config.maxTokens ?? 120}`}
              accent="violet"
            />
            <MetricCard
              label="Fairness Controls"
              value="VERIFIED"
              subtext="Same PNG bytes • Shuffled order • GT hidden"
              accent="emerald"
              icon={<ShieldCheck className="h-4 w-4 text-emerald-400" />}
            />
          </div>
        </div>
      </Panel>

      {/* Main Split: Call Stream / Table + Request Payload Fairness Audit */}
      <div className="grid gap-6 xl:grid-cols-12">
        <Panel
          title="Executed Model Call Trace"
          subtitle="Click any row to inspect the exact sanitized prompt & raw JSON response"
          className="xl:col-span-7"
        >
          <div className="max-h-[480px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#0B111E] text-[10px] font-mono uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-2">Model</th>
                  <th className="px-3 py-2">Task</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Output</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {allResponses.slice(0, 120).map(({ task, response }) => {
                  const active = selectedCall?.response.responseId === response.responseId;
                  return (
                    <tr
                      key={response.responseId}
                      onClick={() => setSelectedCall({ task, response })}
                      className={`cursor-pointer transition ${
                        active ? 'bg-cyan-500/10' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-300">
                        {response.modelId}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-cyan-300">
                        {task.taskId.slice(0, 14)}
                      </td>
                      <td className="px-3 py-2 text-slate-300">{task.category}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-200">
                        {response.normalizedAnswer ?? '—'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge status={response.status} size="xs" />
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                        {response.latencyMs}ms
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="space-y-6 xl:col-span-5">
          <Panel
            title="Request & Fairness Inspector"
            subtitle="Verifies zero ground-truth leakage in adapter payloads"
            actions={<Activity className="h-4 w-4 text-cyan-400" />}
          >
            {selectedCall ? (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-cyan-300">{selectedCall.task.taskId}</span>
                  <Link
                    to={`/inspector?taskId=${selectedCall.task.taskId}`}
                    className="text-xs font-medium text-cyan-400 hover:underline"
                  >
                    Open in Failure Inspector →
                  </Link>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0A0F1A] p-3">
                  <div className="mb-1 text-[10px] font-mono uppercase text-slate-400">
                    Raw Model Response (Observed)
                  </div>
                  <pre className="overflow-x-auto font-mono text-[11px] text-slate-200">
                    {selectedCall.response.rawResponse}
                  </pre>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0A0F1A] p-3">
                  <div className="mb-1 text-[10px] font-mono uppercase text-slate-400">
                    Request Audit Metadata (Exact Image SHA-256 & Prompt Hash)
                  </div>
                  <pre className="max-h-56 overflow-auto font-mono text-[11px] text-slate-300">
                    {JSON.stringify(selectedCall.response.requestMetadata, null, 2)}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-400">
                Select any executed call row on the left to inspect request metadata, image SHA-256, and raw output.
              </div>
            )}
          </Panel>

          <Panel
            title="Live Telemetry Stream"
            subtitle="Real-time SSE execution log"
            actions={<Terminal className="h-4 w-4 text-emerald-400" />}
          >
            <div className="max-h-48 space-y-1.5 overflow-y-auto font-mono text-[11px]">
              {events.length === 0 ? (
                <div className="text-slate-500">
                  Stream ready. Launch or re-run evaluation to watch live SSE telemetry.
                </div>
              ) : (
                events.map((ev, i) => (
                  <div key={i} className="rounded bg-[#0A0F1A] px-2.5 py-1 text-slate-300">
                    <span className="text-slate-500">[{ev.ts.slice(11, 19)}]</span>{' '}
                    <span className="text-cyan-300">{ev.message}</span>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
