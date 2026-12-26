'use client';

import { BuilderPanel } from './BuilderPanel';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Eye,
  Loader2,
  Lock,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import { describePatchOp, validateAndApplyPatch } from '@/lib/scene/patchEngine';
import type {
  AgentProviderId,
  CriticFrame,
  CriticResponse,
  DirectorResponse,
  ScenePatch,
  ScenePatchOp,
  VisualDiagnostic,
} from '@/lib/scene/schema';
import { captureViewportResized } from '@/lib/viewport/captureBridge';
import { useSceneStore } from '@/store/useSceneStore';

const PROVIDER_DEFAULT_MODELS: Record<AgentProviderId, string> = {
  demo: 'orson-demo-v1',
  codex: 'gpt-6.3-astra',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-sonnet-latest',
  openrouter: 'openai/gpt-4o-mini',
};

const PROVIDER_LABELS: Record<AgentProviderId, string> = {
  demo: 'Demo Mode',
  codex: 'Codex Plus',
  openai: 'OpenAI',
  gemini: 'Gemini',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
};

type CodexStatus = {
  available: boolean;
  loggedIn: boolean;
  version?: string | null;
  error?: string | null;
};

const QUICK_PROMPTS = [
  '180° orbit',
  'Pull wider',
  'Try recolor hero',
  'Tighter hold beat',
] as const;

type PendingOpEvaluation = {
  index: number;
  op: ScenePatchOp;
  label: string;
  target?: string;
  lockedReason: string | null;
  errorReason: string | null;
  canApply: boolean;
};

type HandoffStepStatus = 'done' | 'active' | 'error';

type HandoffTraceState = {
  diagnosticId: string;
  diagnosticCategory: string;
  diagnosticTitle: string;
  fixInstruction: string;
  step: 1 | 2 | 3 | 4;
  status: HandoffStepStatus;
  error?: string;
};

function waitAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

async function waitTwoFrames(): Promise<void> {
  await waitAnimationFrame();
  await waitAnimationFrame();
}

function getBeatTimestamps(
  beats: ReadonlyArray<{ t: number; label: string }>,
  duration: number,
): Array<{ t: number; label: string }> {
  if (beats.length > 0) {
    return [...beats]
      .sort((a, b) => a.t - b.t)
      .slice(0, 3)
      .map((b) => ({
        t: Math.max(0, Math.min(duration, b.t)),
        label: b.label,
      }));
  }

  const raw = [0.5, duration * 0.5, duration * 0.85];
  const labels = ['Opening', 'Midpoint', 'Resolve'];
  return raw.map((t, idx) => ({
    t: Number(Math.max(0, Math.min(duration, t)).toFixed(2)),
    label: labels[idx],
  }));
}

function severityBadgeClass(severity: VisualDiagnostic['severity']): string {
  switch (severity) {
    case 'critical':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
    case 'warning':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
    case 'suggestion':
      return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35';
  }
}

export function AgentsPanel() {
  const scene = useSceneStore((s) => s.scene);
  const shots = useSceneStore((s) => s.shots);
  const activeShotId = useSceneStore((s) => s.activeShotId);
  const styleBrief = useSceneStore((s) => s.styleBrief);
  const aiSettings = useSceneStore((s) => s.aiSettings);

  const setSettingsModalOpen = useSceneStore((s) => s.setSettingsModalOpen);
  const setAiSettings = useSceneStore((s) => s.setAiSettings);
  const applyScenePatch = useSceneStore((s) => s.applyScenePatch);

  const [codexStatus, setCodexStatus] = useState<CodexStatus | null>(null);

  const [prompt, setPrompt] = useState('');
  const [directorLoading, setDirectorLoading] = useState(false);
  const [directorError, setDirectorError] = useState<string | null>(null);

  const [pendingResponse, setPendingResponse] = useState<DirectorResponse | null>(null);
  const [checkedOps, setCheckedOps] = useState<Record<number, boolean>>({});

  const [criticLoading, setCriticLoading] = useState(false);
  const [criticError, setCriticError] = useState<string | null>(null);
  const [capturedFrames, setCapturedFrames] = useState<CriticFrame[]>([]);
  const [criticResult, setCriticResult] = useState<CriticResponse | null>(null);
  const [handoffTrace, setHandoffTrace] = useState<HandoffTraceState | null>(null);

  const activeShot = useMemo(
    () => shots.find((s) => s.id === activeShotId) ?? shots[0],
    [shots, activeShotId],
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/api/agents/codex-status', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<CodexStatus>) : null))
      .then((data) => {
        if (!cancelled && data && typeof data.available === 'boolean') {
          setCodexStatus(data);
        }
      })
      .catch(() => {
        // Ignore codex-status check failures silently when offline or unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const resolvedModel = useMemo(() => {
    if (aiSettings.provider === 'demo') return PROVIDER_DEFAULT_MODELS.demo;
    return aiSettings.model.trim() || PROVIDER_DEFAULT_MODELS[aiSettings.provider];
  }, [aiSettings.provider, aiSettings.model]);

  const evaluatedOps = useMemo<PendingOpEvaluation[]>(() => {
    if (!pendingResponse) return [];
    return pendingResponse.patch.ops.map((op, index) => {
      const desc = describePatchOp(op);
      const dryRun = validateAndApplyPatch(scene, {
        summary: pendingResponse.patch.summary,
        ops: [op],
      });
      const lockedReason = dryRun.blockedOps[0]?.reason ?? null;
      const errorReason = dryRun.errors[0] ?? null;
      return {
        index,
        op,
        label: desc.label,
        target: desc.target,
        lockedReason,
        errorReason,
        canApply: !lockedReason && !errorReason && dryRun.appliedOps.length > 0,
      };
    });
  }, [pendingResponse, scene]);

  useEffect(() => {
    if (!pendingResponse) {
      setCheckedOps({});
      return;
    }
    const defaults: Record<number, boolean> = {};
    pendingResponse.patch.ops.forEach((op, idx) => {
      const dryRun = validateAndApplyPatch(scene, {
        summary: pendingResponse.patch.summary,
        ops: [op],
      });
      defaults[idx] =
        dryRun.blockedOps.length === 0 &&
        dryRun.errors.length === 0 &&
        dryRun.appliedOps.length > 0;
    });
    setCheckedOps(defaults);
    // Only reset checkbox defaults when a new pending patch arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingResponse]);

  const selectedApplyCount = useMemo(
    () => evaluatedOps.filter((item) => item.canApply && checkedOps[item.index]).length,
    [evaluatedOps, checkedOps],
  );

  const callDirectorApi = async (
    directorPrompt: string,
    fromDiagnostic?: VisualDiagnostic,
  ): Promise<DirectorResponse> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (
      aiSettings.provider !== 'demo' &&
      aiSettings.provider !== 'codex' &&
      aiSettings.apiKey.trim()
    ) {
      headers['x-provider-api-key'] = aiSettings.apiKey.trim();
    }

    const res = await fetch('/api/agents/director', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: directorPrompt,
        scene,
        shotName: activeShot?.name,
        styleBrief,
        provider: aiSettings.provider,
        model: resolvedModel,
        reasoningEffort: aiSettings.reasoningEffort,
        ...(fromDiagnostic ? { fromCriticDiagnostic: fromDiagnostic } : {}),
      }),
    });

    const data = (await res.json().catch(() => null)) as
      | (DirectorResponse & { error?: string })
      | { error?: string }
      | null;

    if (!res.ok) {
      throw new Error(data?.error || `Director request failed (${res.status})`);
    }
    if (!data || !('patch' in data)) {
      throw new Error('Director returned an invalid response payload.');
    }

    return data;
  };

  const handleProposePatch = async (overridePrompt?: string) => {
    const targetPrompt = (overridePrompt ?? prompt).trim();
    if (!targetPrompt) {
      setDirectorError('Enter a direction prompt or select a quick chip.');
      return;
    }
    if (overridePrompt) {
      setPrompt(overridePrompt);
    }

    setDirectorLoading(true);
    setDirectorError(null);
    setHandoffTrace(null);

    try {
      const response = await callDirectorApi(targetPrompt);
      setPendingResponse(response);
    } catch (err) {
      setDirectorError(err instanceof Error ? err.message : 'Director request failed.');
    } finally {
      setDirectorLoading(false);
    }
  };

  const handleApplySelected = () => {
    if (!pendingResponse) return;
    const opsToApply = evaluatedOps
      .filter((item) => item.canApply && checkedOps[item.index])
      .map((item) => item.op);

    if (opsToApply.length === 0) return;

    const filteredPatch: ScenePatch = {
      summary: pendingResponse.patch.summary,
      reasoning: pendingResponse.patch.reasoning,
      ops: opsToApply,
    };

    const result = applyScenePatch(filteredPatch);
    if (result.errors.length > 0 && result.appliedOps.length === 0) {
      setDirectorError(result.errors.join('; '));
      return;
    }

    setPendingResponse(null);
    setDirectorError(null);
  };

  const handleDiagnoseShot = async () => {
    setCriticLoading(true);
    setCriticError(null);

    const store = useSceneStore.getState();
    const prevViewMode = store.viewMode;
    const prevTime = store.currentTime;
    const prevPlaying = store.isPlaying;
    const targetScene = store.scene;
    const targetShotId = store.activeShotId;
    const targetShotName =
      store.shots.find((s) => s.id === targetShotId)?.name ?? targetScene.meta.title;

    const frames: CriticFrame[] = [];

    try {
      store.setPlaying(false);
      store.setViewMode('director');
      await waitTwoFrames();

      const beats = getBeatTimestamps(targetScene.beats, targetScene.meta.duration);
      for (const beat of beats) {
        useSceneStore.getState().setCurrentTime(beat.t);
        await waitTwoFrames();
        const dataUrl = captureViewportResized(512, 288, 0.72);
        if (dataUrl) {
          frames.push({
            timestamp: beat.t,
            beatLabel: beat.label,
            dataUrl,
          });
        }
      }

      setCapturedFrames(frames);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (
        aiSettings.provider !== 'demo' &&
        aiSettings.provider !== 'codex' &&
        aiSettings.apiKey.trim()
      ) {
        headers['x-provider-api-key'] = aiSettings.apiKey.trim();
      }

      const res = await fetch('/api/agents/critic', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          shotId: targetShotId,
          shotName: targetShotName,
          scene: targetScene,
          frames,
          provider: aiSettings.provider,
          model: resolvedModel,
          reasoningEffort: aiSettings.reasoningEffort,
          totalShots: store.shots.length,
        }),
      });

      const data = (await res.json().catch(() => null)) as
        | (CriticResponse & { error?: string })
        | { error?: string }
        | null;

      if (!res.ok) {
        throw new Error(data?.error || `Critic request failed (${res.status})`);
      }
      if (!data || !('diagnostics' in data)) {
        throw new Error('Visual Critic returned an invalid response payload.');
      }

      setCriticResult(data);
    } catch (err) {
      setCriticError(err instanceof Error ? err.message : 'Visual Critic request failed.');
    } finally {
      const restore = useSceneStore.getState();
      restore.setViewMode(prevViewMode);
      restore.setCurrentTime(prevTime);
      restore.setPlaying(prevPlaying);
      setCriticLoading(false);
    }
  };

  const handleAutoFixDiagnostic = async (diagnostic: VisualDiagnostic) => {
    setDirectorError(null);
    setDirectorLoading(true);
    setHandoffTrace({
      diagnosticId: diagnostic.id,
      diagnosticCategory: diagnostic.category,
      diagnosticTitle: diagnostic.title,
      fixInstruction: diagnostic.fixInstruction,
      step: 3,
      status: 'active',
    });

    try {
      const response = await callDirectorApi(diagnostic.fixInstruction, diagnostic);
      setPendingResponse(response);
      setPrompt(diagnostic.fixInstruction);
      setHandoffTrace({
        diagnosticId: diagnostic.id,
        diagnosticCategory: diagnostic.category,
        diagnosticTitle: diagnostic.title,
        fixInstruction: diagnostic.fixInstruction,
        step: 4,
        status: 'done',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Auto-fix Director handoff failed.';
      setDirectorError(message);
      setHandoffTrace({
        diagnosticId: diagnostic.id,
        diagnosticCategory: diagnostic.category,
        diagnosticTitle: diagnostic.title,
        fixInstruction: diagnostic.fixInstruction,
        step: 3,
        status: 'error',
        error: message,
      });
    } finally {
      setDirectorLoading(false);
    }
  };

  const isDemo = aiSettings.provider === 'demo';
  const isCodex = aiSettings.provider === 'codex';
  const codexReady = Boolean(codexStatus?.available && codexStatus?.loggedIn);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 select-none">
      {/* Header Provider Badge + Quick Switcher + Settings Gear */}
      <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isCodex ? (
              <span
                title={`Codex Plus · ${resolvedModel}`}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium border bg-gradient-to-r from-violet-500/20 to-emerald-500/15 text-violet-200 border-violet-500/40 truncate max-w-full"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span className="truncate font-mono">Codex Plus · {resolvedModel}</span>
              </span>
            ) : (
              <>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${
                    isDemo
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isDemo ? 'bg-emerald-400' : 'bg-cyan-400'
                    }`}
                  />
                  {PROVIDER_LABELS[aiSettings.provider]}
                </span>
                <span
                  className="text-[11px] font-mono text-zinc-400 truncate"
                  title={resolvedModel}
                >
                  {resolvedModel}
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            title="Configure AI Provider & Model"
            className="h-6 w-6 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700/80 text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>

        {codexReady && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <span className="text-[10px] text-zinc-500">Quick Switch</span>
            <div className="inline-flex items-center rounded-full bg-zinc-950 border border-zinc-800 p-0.5">
              <button
                type="button"
                onClick={() =>
                  setAiSettings({
                    provider: 'demo',
                    model: PROVIDER_DEFAULT_MODELS.demo,
                  })
                }
                className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors cursor-pointer ${
                  isDemo
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                Demo
              </button>
              <button
                type="button"
                onClick={() =>
                  setAiSettings({
                    provider: 'codex',
                    model:
                      aiSettings.provider === 'codex'
                        ? aiSettings.model
                        : 'gpt-6.3-astra',
                  })
                }
                className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors cursor-pointer ${
                  isCodex
                    ? 'bg-violet-500/25 text-violet-100 border border-violet-500/45'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                Codex Plus
              </button>
            </div>
          </div>
        )}
      </div>

      <BuilderPanel />

      {/* Director Agent Section */}
      <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
            <Bot className="h-3.5 w-3.5 text-cyan-400" />
            <span>Director Agent</span>
          </div>
          <span className="text-[10px] font-mono text-zinc-500">Patch Proposer</span>
        </div>

        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleProposePatch();
            }
          }}
          placeholder="Direct camera, beats, lighting, or overlays while respecting locks..."
          className="w-full rounded-md bg-zinc-950 border border-zinc-800 focus:border-cyan-500/60 px-2.5 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 outline-none resize-none"
        />

        <div className="flex flex-wrap gap-1">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={directorLoading}
              onClick={() => void handleProposePatch(chip)}
              className="px-2 py-0.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-cyan-500/40 text-[10px] font-medium text-zinc-300 hover:text-cyan-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={directorLoading}
          onClick={() => void handleProposePatch()}
          className="w-full py-1.5 px-3 rounded-md bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/45 text-xs font-medium text-cyan-100 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {directorLoading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
              <span>Proposing Patch...</span>
            </>
          ) : (
            <>
              <Send className="h-3.5 w-3.5 text-cyan-300" />
              <span>Propose Patch</span>
            </>
          )}
        </button>

        {directorError && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200 flex items-start gap-2">
            <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 leading-snug">{directorError}</div>
          </div>
        )}
      </section>

      {/* 4-Step Agent Handoff Trace */}
      {handoffTrace && (
        <section className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-200">
              <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
              <span>Agent Handoff Trace</span>
            </div>
            <button
              type="button"
              onClick={() => setHandoffTrace(null)}
              className="text-zinc-500 hover:text-zinc-300 cursor-pointer"
              title="Dismiss trace"
            >
              <X className="h-3 w-3" />
            </button>
          </div>

          <div className="space-y-1.5 text-[11px]">
            <HandoffStepRow
              index={1}
              title="Visual Critic diagnosed"
              detail={`${handoffTrace.diagnosticCategory}: ${handoffTrace.diagnosticTitle}`}
              state="done"
            />
            <HandoffStepRow
              index={2}
              title="Fix brief handed to Director"
              detail={handoffTrace.fixInstruction}
              state="done"
            />
            <HandoffStepRow
              index={3}
              title="Director generated patch"
              detail={
                handoffTrace.status === 'error'
                  ? handoffTrace.error ?? 'Failed'
                  : handoffTrace.step >= 4
                    ? 'Patch JSON validated'
                    : 'Generating lock-safe patch...'
              }
              state={
                handoffTrace.status === 'error'
                  ? 'error'
                  : handoffTrace.step >= 4
                    ? 'done'
                    : 'active'
              }
            />
            <HandoffStepRow
              index={4}
              title="Lock Guard verified"
              detail={
                handoffTrace.step >= 4
                  ? 'Loaded into Pending Patch Diff Review below'
                  : 'Waiting for Director output'
              }
              state={handoffTrace.step >= 4 ? 'done' : 'pending'}
            />
          </div>
        </section>
      )}

      {/* Pending Patch Diff Review */}
      {pendingResponse && (
        <section className="rounded-lg border border-cyan-500/35 bg-zinc-900/80 p-2.5 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-semibold text-zinc-100 leading-snug">
                Pending Patch Diff Review
              </div>
              <div className="text-[11px] text-zinc-400 leading-snug">
                {pendingResponse.patch.summary}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPendingResponse(null)}
              className="text-zinc-500 hover:text-zinc-300 cursor-pointer shrink-0"
              title="Discard pending patch"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="rounded-md bg-zinc-950/80 border border-zinc-800 px-2 py-1.5 text-[11px] text-zinc-300 leading-relaxed">
            {pendingResponse.agentNote}
          </div>

          {pendingResponse.tokenEstimate && (
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-950 border border-zinc-800 text-[10px] font-mono text-zinc-400">
              <span>
                ~{pendingResponse.tokenEstimate.input} in / ~
                {pendingResponse.tokenEstimate.output} out tokens
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            {evaluatedOps.map((item) => {
              const isChecked = Boolean(item.canApply && checkedOps[item.index]);

              return (
                <label
                  key={item.index}
                  className={`flex items-start gap-2 rounded-md border px-2 py-1.5 text-[11px] transition-colors ${
                    item.lockedReason
                      ? 'bg-amber-500/10 border-amber-500/35 text-amber-200 cursor-not-allowed'
                      : item.errorReason
                        ? 'bg-rose-500/10 border-rose-500/35 text-rose-200 cursor-not-allowed'
                        : isChecked
                          ? 'bg-emerald-500/5 border-emerald-500/30 text-zinc-200 cursor-pointer'
                          : 'bg-zinc-950/70 border-zinc-800 text-zinc-400 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!item.canApply}
                    checked={isChecked}
                    onChange={(e) =>
                      setCheckedOps((prev) => ({
                        ...prev,
                        [item.index]: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-3.5 w-3.5 rounded accent-emerald-400 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 shrink-0"
                  />

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                      <span className="font-medium leading-snug">{item.label}</span>
                      {item.target && (
                        <span className="text-[10px] font-mono text-zinc-500">
                          {item.target}
                        </span>
                      )}
                    </div>

                    {item.lockedReason && (
                      <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-[10px] font-semibold text-amber-200">
                        <Lock className="h-2.5 w-2.5 shrink-0" />
                        <span>BLOCKED BY LOCK: {item.lockedReason}</span>
                      </div>
                    )}

                    {!item.lockedReason && item.errorReason && (
                      <div className="text-[10px] text-rose-300">{item.errorReason}</div>
                    )}
                  </div>
                </label>
              );
            })}
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={selectedApplyCount === 0}
              onClick={handleApplySelected}
              className="flex-1 py-1.5 px-2.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-xs font-medium text-emerald-100 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Check className="h-3.5 w-3.5 text-emerald-300" />
              <span>Apply Selected ({selectedApplyCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setPendingResponse(null)}
              className="py-1.5 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
            >
              Discard
            </button>
          </div>
        </section>
      )}

      {/* Visual Critic Agent Section */}
      <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
            <Eye className="h-3.5 w-3.5 text-emerald-400" />
            <span>Visual Critic Agent</span>
          </div>
          {criticResult && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold border ${
                criticResult.overallScore >= 80
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : criticResult.overallScore >= 60
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
              }`}
            >
              {Math.round(criticResult.overallScore)}/100
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={criticLoading}
          onClick={() => void handleDiagnoseShot()}
          className="w-full py-1.5 px-3 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-xs font-medium text-emerald-100 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        >
          {criticLoading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" />
              <span>Capturing Beats & Diagnosing...</span>
            </>
          ) : (
            <>
              <Camera className="h-3.5 w-3.5 text-emerald-300" />
              <span>Diagnose Shot</span>
            </>
          )}
        </button>

        {criticError && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200 flex items-start gap-2">
            <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 leading-snug">{criticError}</div>
          </div>
        )}

        {/* Captured Beat Stills Strip */}
        {capturedFrames.length > 0 && (
          <div className="grid grid-cols-3 gap-1.5">
            {capturedFrames.map((frame, idx) => (
              <div
                key={`${frame.timestamp}-${idx}`}
                className="rounded border border-zinc-800 bg-zinc-950 overflow-hidden"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={frame.dataUrl}
                  alt={`${frame.beatLabel} at ${frame.timestamp}s`}
                  className="w-full aspect-video object-cover bg-zinc-950"
                />
                <div className="px-1 py-0.5 flex items-center justify-between gap-1 text-[9px] font-mono text-zinc-400 bg-zinc-900/90">
                  <span className="truncate">{frame.beatLabel}</span>
                  <span className="shrink-0 text-cyan-300">{frame.timestamp.toFixed(1)}s</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {criticResult && (
          <div className="space-y-2">
            <p className="text-[11px] text-zinc-300 leading-relaxed bg-zinc-950/60 border border-zinc-800/80 rounded-md p-2">
              {criticResult.summary}
            </p>

            {criticResult.diagnostics.length === 0 ? (
              <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-200 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>No framing, lighting, or pacing issues detected.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {criticResult.diagnostics.map((diag) => (
                  <div
                    key={diag.id}
                    className="rounded-md border border-zinc-800 bg-zinc-950/80 p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                      <div className="flex items-center gap-1">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase border ${severityBadgeClass(diag.severity)}`}
                        >
                          {diag.severity}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[9px] font-mono text-zinc-300">
                          {diag.category}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500">
                        t={diag.timestamp.toFixed(2)}s
                      </span>
                    </div>

                    <div className="text-[11px] font-semibold text-zinc-100 leading-snug">
                      {diag.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 leading-snug">
                      {diag.detail}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] ${
                          diag.canFixRespectingLocks
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                        }`}
                      >
                        {diag.canFixRespectingLocks ? (
                          <>
                            <ShieldCheck className="h-3 w-3" />
                            <span>Lock-safe fix</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="h-3 w-3" />
                            <span>Touches locked track</span>
                          </>
                        )}
                      </span>

                      <button
                        type="button"
                        disabled={directorLoading}
                        onClick={() => void handleAutoFixDiagnostic(diag)}
                        className="px-2 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[10px] font-medium text-cyan-200 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Wand2 className="h-3 w-3" />
                        <span>Auto-Fix via Director</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function HandoffStepRow({
  index,
  title,
  detail,
  state,
}: {
  index: number;
  title: string;
  detail: string;
  state: 'done' | 'active' | 'pending' | 'error';
}) {
  return (
    <div className="flex items-start gap-2">
      <div
        className={`mt-0.5 h-4 w-4 rounded-full text-[9px] font-mono font-bold flex items-center justify-center shrink-0 border ${
          state === 'done'
            ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-300'
            : state === 'active'
              ? 'bg-cyan-500/20 border-cyan-500/45 text-cyan-200'
              : state === 'error'
                ? 'bg-rose-500/20 border-rose-500/45 text-rose-300'
                : 'bg-zinc-900 border-zinc-700 text-zinc-500'
        }`}
      >
        {state === 'active' ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : index}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-[11px] font-medium text-zinc-200">
          <span>{title}</span>
          {state === 'done' && <ArrowRight className="h-2.5 w-2.5 text-zinc-500" />}
        </div>
        <div className="text-[10px] text-zinc-400 leading-snug break-words">{detail}</div>
      </div>
    </div>
  );
}

export default AgentsPanel;
