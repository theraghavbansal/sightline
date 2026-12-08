import { useEffect, useState, type SyntheticEvent } from 'react';
import { KeyRound, CheckCircle2, Lock, X } from 'lucide-react';
import { sightlineApi } from '../../api/client';

export function ProviderVaultModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [status, setStatus] = useState<Record<string, { configured: boolean; baseUrl?: string }>>({});
  const [geminiApiKey, setGemini] = useState('');
  const [openaiApiKey, setOpenai] = useState('');
  const [anthropicApiKey, setAnthropic] = useState('');
  const [openrouterApiKey, setOpenrouter] = useState('');
  const [openaiCompatibleBaseUrl, setCompatUrl] = useState('http://localhost:11434/v1');
  const [openaiCompatibleApiKey, setCompatKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    sightlineApi.getModels().then((res) => {
      setStatus(res.providerStatus);
      if (res.providerStatus.openai_compatible?.baseUrl) {
        setCompatUrl(res.providerStatus.openai_compatible.baseUrl);
      }
    }).catch(() => {});
  }, [open]);

  if (!open) return null;

  async function handleSave(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const payload: Record<string, string> = {};
      if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
      if (openaiApiKey.trim()) payload.openaiApiKey = openaiApiKey.trim();
      if (anthropicApiKey.trim()) payload.anthropicApiKey = anthropicApiKey.trim();
      if (openrouterApiKey.trim()) payload.openrouterApiKey = openrouterApiKey.trim();
      if (openaiCompatibleBaseUrl.trim()) payload.openaiCompatibleBaseUrl = openaiCompatibleBaseUrl.trim();
      if (openaiCompatibleApiKey.trim()) payload.openaiCompatibleApiKey = openaiCompatibleApiKey.trim();

      const res = await sightlineApi.saveProviderKeys(payload);
      setStatus(res.providerStatus);
      setGemini('');
      setOpenai('');
      setAnthropic('');
      setOpenrouter('');
      setCompatKey('');
      setMsg('Saved securely to server-side memory vault.');
      window.dispatchEvent(new CustomEvent('sightline:models-updated'));
      onSaved?.();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to save provider settings');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-2xl border border-slate-700/80 bg-[#0F1624] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-cyan-400" />
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Server-Side Model Provider Vault
              </h3>
              <p className="text-xs text-slate-400">
                API keys stay strictly in server memory — never written to exports, logs, or browser storage.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-5">
          {[
            { id: 'gemini', label: 'Google Gemini API Key', val: geminiApiKey, set: setGemini, placeholder: 'AIza...' },
            { id: 'openai', label: 'OpenAI API Key', val: openaiApiKey, set: setOpenai, placeholder: 'sk-...' },
            { id: 'anthropic', label: 'Anthropic API Key', val: anthropicApiKey, set: setAnthropic, placeholder: 'sk-ant-...' },
            { id: 'openrouter', label: 'OpenRouter API Key', val: openrouterApiKey, set: setOpenrouter, placeholder: 'sk-or-...' },
          ].map((p) => (
            <div key={p.id}>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-slate-300">{p.label}</label>
                {status[p.id]?.configured ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" /> CONFIGURED
                  </span>
                ) : (
                  <span className="text-[11px] font-mono text-slate-500">NOT SET</span>
                )}
              </div>
              <input
                type="password"
                value={p.val}
                onChange={(e) => p.set(e.target.value)}
                placeholder={status[p.id]?.configured ? '•••••••• (enter new key to rotate)' : p.placeholder}
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
              />
            </div>
          ))}

          <div className="rounded-lg border border-slate-800 bg-[#0A0F1A] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">OpenAI-Compatible / Local VLM (Ollama / vLLM)</span>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-400">
                <Lock className="h-3 w-3" /> Server Proxy
              </span>
            </div>
            <input
              type="text"
              value={openaiCompatibleBaseUrl}
              onChange={(e) => setCompatUrl(e.target.value)}
              placeholder="http://localhost:11434/v1"
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
            <input
              type="password"
              value={openaiCompatibleApiKey}
              onChange={(e) => setCompatKey(e.target.value)}
              placeholder="Optional local bearer key"
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {msg && (
            <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
              {msg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Keys Server-Side'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
