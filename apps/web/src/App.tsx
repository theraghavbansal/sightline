import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Lock, X } from 'lucide-react';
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
  const [seeding, setSeeding] = useState(false);

  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [publicReadOnly, setPublicReadOnly] = useState(false);
  const [misconfiguredPublicHost, setMisconfiguredPublicHost] = useState(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const refreshRuns = useCallback(async (preferRunId?: string) => {
    try {
      const auth = await sightlineApi.getAuthStatus();
      setAuthRequired(auth.authRequired);
      setAuthenticated(auth.authenticated);
      setPublicReadOnly(auth.publicReadOnly);
      setMisconfiguredPublicHost(auth.misconfiguredPublicHost);

      if (auth.misconfiguredPublicHost || (auth.authRequired && !auth.authenticated)) {
        setBootError(null);
        setLoading(false);
        return;
      }

      const health = await sightlineApi.getHealth();
      if (health.seeding) {
        setSeeding(true);
        setBootError(null);
        setLoading(true);
        return;
      }
      setSeeding(false);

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

  useEffect(() => {
    const onAuthRequired = () => {
      setAuthError(null);
      setUnlockModalOpen(true);
    };
    window.addEventListener('sightline:auth-required', onAuthRequired);
    return () => window.removeEventListener('sightline:auth-required', onAuthRequired);
  }, []);

  useEffect(() => {
    if (!seeding) return;
    const timer = setInterval(() => {
      void refreshRuns();
    }, 1500);
    return () => clearInterval(timer);
  }, [seeding, refreshRuns]);

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setSubmittingAuth(true);
    setAuthError(null);
    try {
      await sightlineApi.loginAdmin(tokenInput.trim());
      setTokenInput('');
      setUnlockModalOpen(false);
      setLoading(true);
      await refreshRuns();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function handleLogout() {
    await sightlineApi.logoutAdmin();
    setUnlockModalOpen(false);
    await refreshRuns();
  }

  if (misconfiguredPublicHost) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090D16] p-6 text-slate-200">
        <div className="max-w-lg rounded-2xl border border-amber-500/40 bg-[#0F1624] p-6 space-y-3">
          <div className="font-display text-base font-bold text-amber-300">
            Admin Token Required for Non-Loopback Deployment
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            This server is exposed beyond <code className="text-cyan-300">127.0.0.1</code> without{' '}
            <code className="text-cyan-300">SIGHTLINE_ADMIN_TOKEN</code> configured. Set{' '}
            <code className="text-cyan-300">SIGHTLINE_ADMIN_TOKEN</code> in your deployment environment variables and redeploy to unlock the lab safely.
          </p>
          <button
            type="button"
            onClick={() => void refreshRuns()}
            className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Re-check Server Configuration
          </button>
        </div>
      </div>
    );
  }

  if (authRequired && !authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090D16] p-6 text-slate-200">
        <form
          onSubmit={handleLoginSubmit}
          className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0F1624] p-6 space-y-4 shadow-2xl"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-300">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <div className="font-display text-base font-bold tracking-wider text-slate-100">
                SIGHTLINE ACCESS GATE
              </div>
              <div className="text-xs text-slate-400">
                Enter your <code className="text-cyan-300">SIGHTLINE_ADMIN_TOKEN</code> to unlock this observatory
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sightline-admin-token" className="block text-xs font-medium text-slate-300">
              Admin Token
            </label>
            <input
              id="sightline-admin-token"
              type="password"
              autoComplete="current-password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste SIGHTLINE_ADMIN_TOKEN"
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {authError && <p className="text-xs text-rose-400">{authError}</p>}

          <button
            type="submit"
            disabled={submittingAuth || !tokenInput.trim()}
            className="w-full rounded-lg bg-cyan-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition"
          >
            {submittingAuth ? 'Verifying...' : 'Unlock Observatory'}
          </button>
        </form>
      </div>
    );
  }

  if ((loading || seeding) && runs.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#090D16] text-slate-300">
        <div className="text-center space-y-2">
          <div className="font-display text-lg font-bold tracking-wider text-cyan-300">
            SIGHTLINE LAB
          </div>
          <div className="font-mono text-xs text-slate-400">
            {seeding
              ? 'Generating deterministic flagship warehouse benchmark scenes (~15s on first boot)...'
              : 'Initializing deterministic warehouse benchmark observatory...'}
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
        authRequired={authRequired}
        publicReadOnly={publicReadOnly}
        authenticated={authenticated}
        onOpenUnlock={() => {
          setAuthError(null);
          setUnlockModalOpen(true);
        }}
        onLogout={handleLogout}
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
            element={
              <ConfigurePage
                onRunCreated={(id) => refreshRuns(id)}
                readOnly={publicReadOnly && !authenticated}
                onRequestUnlock={() => {
                  setAuthError(null);
                  setUnlockModalOpen(true);
                }}
              />
            }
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

      {unlockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleLoginSubmit}
            className="w-full max-w-md rounded-2xl border border-slate-700/80 bg-[#0F1624] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-cyan-300">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-display text-sm font-bold tracking-wider text-slate-100">
                    UNLOCK ADMIN ACTIONS
                  </div>
                  <div className="text-xs text-slate-400">
                    Read-only inspection is open. Enter <code className="text-cyan-300">SIGHTLINE_ADMIN_TOKEN</code> to run benchmarks or configure keys.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUnlockModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input
              type="password"
              autoFocus
              autoComplete="current-password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste SIGHTLINE_ADMIN_TOKEN"
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />

            {authError && <p className="text-xs text-rose-400">{authError}</p>}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setUnlockModalOpen(false)}
                className="flex-1 rounded-lg border border-slate-700 bg-[#0A0F1A] px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Keep Browsing Read-Only
              </button>
              <button
                type="submit"
                disabled={submittingAuth || !tokenInput.trim()}
                className="flex-1 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                {submittingAuth ? 'Verifying...' : 'Unlock Admin'}
              </button>
            </div>
          </form>
        </div>
      )}
    </BrowserRouter>
  );
}

export default App;
