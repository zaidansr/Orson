'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  X,
  XCircle,
} from 'lucide-react';
import { isObjectLocked, type SceneGraph } from '@/lib/scene/schema';
import { useSceneStore } from '@/store/useSceneStore';

const DEFAULT_CODEX_MODEL = 'gpt-6.3-astra';

type PendingBuild = {
  shotId: string;
  shotName: string;
  originalScene: SceneGraph;
  sceneKey: string;
  model: string;
  assets: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function summarizeAsset(value: unknown): string {
  if (value === null || value === undefined) return 'Empty';
  if (Array.isArray(value)) return `${value.length} item${value.length === 1 ? '' : 's'}`;
  if (isRecord(value)) {
    const parts = Array.isArray(value.parts)
      ? `${value.parts.length} part${value.parts.length === 1 ? '' : 's'}`
      : null;
    const label =
      typeof value.name === 'string'
        ? value.name
        : typeof value.label === 'string'
          ? value.label
          : typeof value.kind === 'string'
            ? value.kind
            : typeof value.type === 'string'
              ? value.type
              : null;
    if (parts && label) return `${label} · ${parts}`;
    if (parts) return parts;
    if (label) return label;
    const keys = Object.keys(value);
    if (keys.length === 0) return 'Empty object';
    return keys.slice(0, 4).join(', ') + (keys.length > 4 ? ` +${keys.length - 4}` : '');
  }
  return String(value).slice(0, 60);
}

export function BuilderPanel() {
  const scene = useSceneStore((s) => s.scene);
  const shots = useSceneStore((s) => s.shots);
  const activeShotId = useSceneStore((s) => s.activeShotId);
  const aiSettings = useSceneStore((s) => s.aiSettings);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingBuild | null>(null);

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  const activeShot = useMemo(
    () => shots.find((s) => s.id === activeShotId) ?? shots[0],
    [shots, activeShotId],
  );

  const codexModel = useMemo(() => {
    if (aiSettings.provider === 'codex') {
      return aiSettings.model.trim() || DEFAULT_CODEX_MODEL;
    }
    return DEFAULT_CODEX_MODEL;
  }, [aiSettings.provider, aiSettings.model]);

  const currentSceneKey = useMemo(() => JSON.stringify(scene), [scene]);

  const isPendingStale = useMemo(() => {
    if (!pending) return false;
    return pending.shotId !== activeShotId || pending.sceneKey !== currentSceneKey;
  }, [pending, activeShotId, currentSceneKey]);

  const assetEntries = useMemo(() => {
    if (!pending) return [];
    const byId = new Map(pending.originalScene.objects.map((o) => [o.id, o]));
    return Object.entries(pending.assets).map(([id, value]) => {
      const obj = byId.get(id);
      return {
        id,
        name: obj?.name ?? id,
        existsInScene: Boolean(obj),
        locked: obj ? isObjectLocked(pending.originalScene.locks, id) : false,
        summary: summarizeAsset(value),
      };
    });
  }, [pending]);

  const handleDiscard = () => {
    requestSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setPending(null);
    setError(null);
    setNotice(null);
  };

  const handleBuild = async () => {
    const store = useSceneStore.getState();
    const targetShotId = store.activeShotId;
    const targetShotName =
      store.shots.find((s) => s.id === targetShotId)?.name ?? store.scene.meta.title;
    const originalScene = store.scene;
    const sceneKey = JSON.stringify(originalScene);
    const model = codexModel;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestSeqRef.current;

    setLoading(true);
    setError(null);
    setNotice(null);

    try {
      const res = await fetch('/api/agents/builder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          scene: originalScene,
          model,
          reasoningEffort: store.aiSettings.reasoningEffort,
        }),
      });

      const data = (await res.json().catch(() => null)) as
        | { assets?: unknown; error?: string }
        | null;

      if (!mountedRef.current || requestSeqRef.current !== reqId) return;

      if (!res.ok) {
        throw new Error(data?.error || `Builder request failed (${res.status})`);
      }
      if (!data || !isRecord(data.assets)) {
        throw new Error('Builder returned an invalid assets payload.');
      }

      const latest = useSceneStore.getState();
      if (
        latest.activeShotId !== targetShotId ||
        JSON.stringify(latest.scene) !== sceneKey
      ) {
        setPending(null);
        setError('Shot changed while building. Stale result discarded.');
        return;
      }

      setPending({
        shotId: targetShotId,
        shotName: targetShotName,
        originalScene,
        sceneKey,
        model,
        assets: data.assets,
      });
    } catch (err) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestSeqRef.current !== reqId
      ) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Builder request failed.');
    } finally {
      if (mountedRef.current && requestSeqRef.current === reqId) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const handleApply = () => {
    if (!pending) return;
    if (isPendingStale) {
      setError('Shot changed since build. Rebuild to apply fresh assets.');
      return;
    }

    const store = useSceneStore.getState();
    const applied = store.applyBuiltAssets(
      pending.shotId,
      pending.originalScene,
      pending.assets,
    );

    if (!applied) {
      setError('Could not apply assets because the shot changed. Rebuild and try again.');
      return;
    }

    const count = Object.keys(pending.assets).length;
    setPending(null);
    setError(null);
    setNotice(`Applied ${count} built asset${count === 1 ? '' : 's'} to ${pending.shotName}.`);
  };

  const usingFallbackModel = aiSettings.provider !== 'codex';
  const matchedCount = assetEntries.filter((e) => e.existsInScene).length;
  const lockedCount = assetEntries.filter((e) => e.locked).length;

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-2.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
          <Boxes className="h-3.5 w-3.5 text-violet-400" />
          <span>Builder Agent</span>
        </div>
        <span
          title={`Local Codex · ${codexModel}`}
          className="px-1.5 py-0.5 rounded-full text-[9px] font-mono border bg-violet-500/15 text-violet-200 border-violet-500/35 truncate max-w-[160px]"
        >
          Codex · {codexModel}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
        <span className="truncate">
          Shot: <span className="text-zinc-200 font-medium">{activeShot?.name ?? scene.meta.title}</span>
        </span>
        <span className="font-mono text-zinc-500 shrink-0">
          {scene.objects.length} obj · {aiSettings.reasoningEffort}
        </span>
      </div>

      {usingFallbackModel && (
        <div className="text-[10px] text-zinc-500 leading-snug">
          Local Codex only — using default <span className="font-mono text-zinc-400">{DEFAULT_CODEX_MODEL}</span>.
        </div>
      )}

      <button
        type="button"
        disabled={loading || scene.objects.length === 0}
        onClick={() => void handleBuild()}
        className="w-full py-1.5 px-3 rounded-md bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/45 text-xs font-medium text-violet-100 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
      >
        {loading ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" />
            <span>Building Shot Assets...</span>
          </>
        ) : (
          <>
            <Boxes className="h-3.5 w-3.5 text-violet-300" />
            <span>Build Active Shot</span>
          </>
        )}
      </button>

      {error && (
        <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200 flex items-start gap-2">
          <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0 mt-0.5" />
          <div className="min-w-0 leading-snug">{error}</div>
        </div>
      )}

      {notice && !pending && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200 flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span className="min-w-0 leading-snug">{notice}</span>
        </div>
      )}

      {pending && (
        <div className="rounded-md border border-violet-500/35 bg-zinc-950/80 p-2 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="text-[11px] font-semibold text-zinc-100 leading-snug">
                Built Asset Review
              </div>
              <div className="text-[10px] text-zinc-400 font-mono">
                {assetEntries.length} asset{assetEntries.length === 1 ? '' : 's'} · {matchedCount} matched
                {lockedCount > 0 ? ` · ${lockedCount} locked` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={handleDiscard}
              className="text-zinc-500 hover:text-zinc-300 cursor-pointer shrink-0"
              title="Discard built assets"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {isPendingStale && (
            <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5">
              <AlertTriangle className="h-3 w-3 text-amber-400 shrink-0 mt-0.5" />
              <span>Shot changed since this build. Rebuild before applying.</span>
            </div>
          )}

          {assetEntries.length === 0 ? (
            <div className="text-[11px] text-zinc-400 py-1">No assets returned for this shot.</div>
          ) : (
            <div className="space-y-1 max-h-48 overflow-y-auto pr-0.5">
              {assetEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded border border-zinc-800 bg-zinc-900/70 px-2 py-1.5 text-[11px] space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-medium text-zinc-200 truncate">{entry.name}</span>
                    <span className="text-[9px] font-mono text-zinc-500 shrink-0">{entry.id}</span>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 text-[10px] text-zinc-400">
                    <span className="truncate">{entry.summary}</span>
                    {entry.locked ? (
                      <span className="inline-flex items-center gap-0.5 text-amber-300 shrink-0">
                        <Lock className="h-2.5 w-2.5" />
                        <span>Locked</span>
                      </span>
                    ) : !entry.existsInScene ? (
                      <span className="text-zinc-500 shrink-0">Unmatched</span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={isPendingStale || assetEntries.length === 0}
              onClick={handleApply}
              className="flex-1 py-1.5 px-2.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-xs font-medium text-emerald-100 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Check className="h-3.5 w-3.5 text-emerald-300" />
              <span>Apply Assets</span>
            </button>
            <button
              type="button"
              onClick={handleDiscard}
              className="py-1.5 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-300 cursor-pointer"
            >
              Discard
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default BuilderPanel;
