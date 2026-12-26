'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import type { AgentProviderId, ReasoningEffort } from '@/lib/scene/schema';
import { useSceneStore } from '@/store/useSceneStore';

type CodexStatus = {
  available: boolean;
  loggedIn: boolean;
  version?: string | null;
  error?: string | null;
};

const PROVIDER_OPTIONS: Array<{
  id: AgentProviderId;
  label: string;
  hint: string;
  pill?: string;
}> = [
  { id: 'demo', label: 'Demo Mode (Keyless)', hint: 'Instant deterministic local agents' },
  {
    id: 'codex',
    label: 'Codex Plus (Local CLI)',
    hint: 'Local ChatGPT / Codex Plus subscription',
    pill: 'No API Key',
  },
  { id: 'openai', label: 'OpenAI', hint: 'GPT-4o / Astra JSON & Vision' },
  { id: 'gemini', label: 'Gemini', hint: 'Gemini Flash / Pro multimodal' },
  { id: 'anthropic', label: 'Anthropic', hint: 'Claude Sonnet vision & patches' },
  { id: 'openrouter', label: 'OpenRouter', hint: 'Unified multi-model gateway' },
];

const DEFAULT_MODELS: Record<AgentProviderId, string> = {
  demo: 'orson-demo-v1',
  codex: 'gpt-6.3-astra',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-sonnet-latest',
  openrouter: 'openai/gpt-4o-mini',
};

const MODEL_PRESETS: Record<AgentProviderId, string[]> = {
  demo: ['orson-demo-v1'],
  codex: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'],
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-6.3-astra'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  anthropic: ['claude-3-5-sonnet-latest', 'claude-3-7-sonnet-latest'],
  openrouter: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet'],
};

const EFFORT_OPTIONS: ReasoningEffort[] = ['low', 'medium', 'high'];

export function ProviderSettingsModal() {
  const settingsModalOpen = useSceneStore((s) => s.settingsModalOpen);
  const setSettingsModalOpen = useSceneStore((s) => s.setSettingsModalOpen);
  const aiSettings = useSceneStore((s) => s.aiSettings);
  const setAiSettings = useSceneStore((s) => s.setAiSettings);

  const [draftProvider, setDraftProvider] = useState<AgentProviderId>(aiSettings.provider);
  const [draftModel, setDraftModel] = useState<string>(aiSettings.model);
  const [draftApiKey, setDraftApiKey] = useState<string>(aiSettings.apiKey);
  const [draftEffort, setDraftEffort] = useState<ReasoningEffort>(
    aiSettings.reasoningEffort ?? 'medium',
  );

  const [codexStatus, setCodexStatus] = useState<CodexStatus | null>(null);
  const [codexLoading, setCodexLoading] = useState(false);

  const fetchCodexStatus = useCallback(async () => {
    setCodexLoading(true);
    try {
      const res = await fetch('/api/agents/codex-status', { cache: 'no-store' });
      const data = (await res.json().catch(() => null)) as CodexStatus | null;
      if (data && typeof data.available === 'boolean' && typeof data.loggedIn === 'boolean') {
        setCodexStatus(data);
      } else {
        setCodexStatus({
          available: false,
          loggedIn: false,
          error: `Unexpected status response (${res.status})`,
        });
      }
    } catch (err) {
      setCodexStatus({
        available: false,
        loggedIn: false,
        error: err instanceof Error ? err.message : 'Unable to reach codex-status endpoint',
      });
    } finally {
      setCodexLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!settingsModalOpen) return;
    setDraftProvider(aiSettings.provider);
    setDraftModel(aiSettings.model || DEFAULT_MODELS[aiSettings.provider]);
    setDraftApiKey(aiSettings.apiKey);
    setDraftEffort(aiSettings.reasoningEffort ?? 'medium');
    void fetchCodexStatus();
  }, [settingsModalOpen, aiSettings, fetchCodexStatus]);

  useEffect(() => {
    if (!settingsModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsModalOpen, setSettingsModalOpen]);

  if (!settingsModalOpen) return null;

  const handleSelectProvider = (nextProvider: AgentProviderId) => {
    setDraftProvider(nextProvider);
    setDraftModel(DEFAULT_MODELS[nextProvider]);
  };

  const handleSave = () => {
    setAiSettings({
      provider: draftProvider,
      model: draftModel.trim() || DEFAULT_MODELS[draftProvider],
      apiKey: draftApiKey,
      reasoningEffort: draftEffort,
    });
    setSettingsModalOpen(false);
  };

  const presets = MODEL_PRESETS[draftProvider];
  const hideApiKey = draftProvider === 'demo' || draftProvider === 'codex';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-none"
      onClick={() => setSettingsModalOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI Provider Settings"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] bg-[#0e0e14] border border-zinc-800 rounded-xl shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-800 bg-[#0b0b10] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-lg bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center">
              <Settings className="h-3.5 w-3.5 text-cyan-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">AI Provider Settings</h2>
              <p className="text-[11px] text-zinc-400">
                Choose keyless Demo Mode, local Codex Plus CLI, or your own API key
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSettingsModalOpen(false)}
            aria-label="Close settings modal"
            className="h-7 w-7 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-100 flex items-center justify-center cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-y-auto">
          {/* Provider Selector */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Provider
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {PROVIDER_OPTIONS.map((opt) => {
                const selected = draftProvider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectProvider(opt.id)}
                    className={`text-left rounded-lg border px-2.5 py-2 transition-colors cursor-pointer ${
                      selected
                        ? opt.id === 'demo'
                          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-100'
                          : opt.id === 'codex'
                            ? 'bg-violet-500/15 border-violet-500/45 text-violet-100'
                            : 'bg-cyan-500/15 border-cyan-500/45 text-cyan-100'
                        : 'bg-zinc-900/60 hover:bg-zinc-900 border-zinc-800 text-zinc-300'
                    }`}
                  >
                    <div className="text-xs font-medium flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 min-w-0">
                        {opt.id === 'demo' && (
                          <Sparkles className="h-3 w-3 text-emerald-400 shrink-0" />
                        )}
                        {opt.id === 'codex' && (
                          <Terminal className="h-3 w-3 text-violet-400 shrink-0" />
                        )}
                        <span className="truncate">{opt.label}</span>
                      </span>
                      {opt.pill && (
                        <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/35 text-[9px] font-medium text-violet-200 shrink-0">
                          {opt.pill}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-zinc-400 mt-0.5">{opt.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Codex Local CLI Status Box */}
          {draftProvider === 'codex' && (
            <div className="space-y-2">
              {codexLoading ? (
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2.5 text-xs text-zinc-300 flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400 shrink-0" />
                  <span>Checking local Codex CLI...</span>
                </div>
              ) : codexStatus?.available && codexStatus?.loggedIn ? (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span className="leading-snug">
                      Codex Plus Connected · Logged in using ChatGPT (
                      {codexStatus.version ?? 'codex'})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchCodexStatus()}
                    title="Recheck Codex CLI status"
                    className="px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[10px] font-medium text-emerald-100 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Recheck</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200 flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <div className="leading-snug">
                        Run <code className="px-1 py-0.5 rounded bg-amber-950/70 font-mono text-[11px] text-amber-100">codex login</code> in your terminal to connect your ChatGPT / Codex Plus subscription.
                      </div>
                      {codexStatus?.error && (
                        <div className="text-[11px] text-amber-300/80 font-mono break-words">
                          {codexStatus.error}
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void fetchCodexStatus()}
                    className="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[10px] font-medium text-amber-100 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Recheck</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Model Presets + Free-text Input */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Model ID
            </div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDraftModel(preset)}
                  className={`px-2 py-1 rounded-md border text-[11px] font-mono transition-colors cursor-pointer ${
                    draftModel === preset
                      ? draftProvider === 'codex'
                        ? 'bg-violet-500/20 border-violet-500/45 text-violet-200'
                        : 'bg-cyan-500/20 border-cyan-500/45 text-cyan-200'
                      : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
              placeholder="Enter custom model ID"
              aria-label="Model ID"
              className="w-full rounded-md bg-zinc-950 border border-zinc-800 focus:border-cyan-500/60 px-2.5 py-1.5 text-xs font-mono text-zinc-200 outline-none"
            />
          </div>

          {/* Reasoning Effort Selector for Codex Plus */}
          {draftProvider === 'codex' && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Reasoning Effort
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-zinc-950 border border-zinc-800 p-1">
                {EFFORT_OPTIONS.map((level) => {
                  const active = draftEffort === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setDraftEffort(level)}
                      className={`py-1.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                        active
                          ? 'bg-violet-500/25 border border-violet-500/45 text-violet-100'
                          : 'border border-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
                      }`}
                    >
                      {level}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Session-only API Key */}
          {!hideApiKey && (
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                  <KeyRound className="h-3 w-3 text-cyan-400" />
                  <span>API Key (Session Only)</span>
                </span>
                <input
                  type="password"
                  value={draftApiKey}
                  onChange={(e) => setDraftApiKey(e.target.value)}
                  placeholder={`Paste ${draftProvider} API key (optional if set on server)`}
                  autoComplete="off"
                  className="w-full rounded-md bg-zinc-950 border border-zinc-800 focus:border-cyan-500/60 px-2.5 py-1.5 text-xs font-mono text-zinc-200 outline-none"
                />
              </label>

              <div className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-2 text-[11px] text-zinc-400 flex items-start gap-2">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Keys stay in browser memory for this session only and are never written to
                  disk.
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-zinc-800 bg-[#0b0b10] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsModalOpen(false)}
            className="px-3 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-3.5 py-1.5 rounded-md bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/45 text-xs font-semibold text-cyan-100 cursor-pointer"
          >
            Save & Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default ProviderSettingsModal;
