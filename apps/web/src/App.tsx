import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { sightlineApi } from './api/client';
import { LabShell } from './components/layout/LabShell';
import { ConfigurePage } from './pages/ConfigurePage';
import { EvaluationLabPage } from './pages/EvaluationLabPage';
import { InspectorPage } from './pages/InspectorPage';
import { OverviewPage } from './pages/OverviewPage';
import { ResultsPage } from './pages/ResultsPage';
import { SceneExplorerPage } from './pages/SceneExplorerPage';
import type { RunSummaryRecord } from './types/api';

export function App() {
  const [runs, setRuns] = useState<RunSummaryRecord[]>([]);
  const [activeRunId, setActiveRunId] = useState<string>('');
  const [bootError, setBootError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshRuns = useCallback(async (preferRunId?: string) => {
    try {
      const res = await sightlineApi.listRuns();
      setRuns(res.runs);
      setBootError(null);
      if (preferRunId && res.runs.some((r) => r.runId === preferRunId)) {
        setActiveRunId(preferRunId);
      } else if (res.runs[0]) {
        setActiveRunId((prev) =>
          prev && res.runs.some((r) => r.runId === prev) ? prev : res.runs[0]!.runId,
        );
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Unable to connect to SIGHTLINE API');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshRuns();
  }, [refreshRuns]);

  if (loading && runs.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090D16] text-slate-300">
        <div className="text-center space-y-2">
          <div className="font-display text-lg font-bold tracking-wider text-cyan-300">
            SIGHTLINE LAB
          </div>
          <div className="font-mono text-xs text-slate-400">
            Initializing deterministic warehouse benchmark observatory...
          </div>
        </div>
      </div>
    );
  }

  if (bootError && runs.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090D16] p-6 text-slate-200">
        <div className="max-w-md rounded-2xl border border-rose-500/40 bg-[#0F1624] p-6 space-y-3">
          <div className="font-display text-base font-bold text-rose-300">
            Backend Connection Error
          </div>
          <p className="text-xs text-slate-300">{bootError}</p>
          <button
            type="button"
            onClick={() => void refreshRuns()}
            className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <LabShell
        runs={runs}
        activeRunId={activeRunId}
        onSelectRun={setActiveRunId}
        onRunCreated={(id) => refreshRuns(id)}
      >
        <Routes>
          <Route
            path="/"
            element={
              <OverviewPage
                activeRunId={activeRunId}
                runs={runs}
                onSelectRun={setActiveRunId}
                onRunCreated={(id) => refreshRuns(id)}
              />
            }
          />
          <Route
            path="/configure"
            element={<ConfigurePage onRunCreated={(id) => refreshRuns(id)} />}
          />
          <Route
            path="/scenes"
            element={<SceneExplorerPage activeRunId={activeRunId} />}
          />
          <Route
            path="/lab"
            element={
              <EvaluationLabPage
                activeRunId={activeRunId}
                onRunUpdated={() => refreshRuns(activeRunId)}
              />
            }
          />
          <Route
            path="/results"
            element={
              <ResultsPage
                activeRunId={activeRunId}
                runs={runs}
                onRunCreated={(id) => refreshRuns(id)}
              />
            }
          />
          <Route
            path="/inspector"
            element={<InspectorPage activeRunId={activeRunId} />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </LabShell>
    </BrowserRouter>
  );
}

export default App;
