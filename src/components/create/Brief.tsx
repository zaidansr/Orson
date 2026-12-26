'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Aperture,
  Film,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Play,
  RefreshCw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import type { BriefInput, Reference } from '@/lib/create/types';
import './brief.css';

type Role = Reference['roles'][number];
type Aspect = NonNullable<BriefInput['aspect']>;

const ROLES: { id: Role; label: string }[] = [
  { id: 'product', label: 'Product' },
  { id: 'style', label: 'Style' },
  { id: 'motion', label: 'Motion' },
];

const DURATIONS = [5, 10, 15, 20, 30] as const;
const ASPECTS: { value: Aspect; label: string }[] = [
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
];

const ACCEPT =
  'image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,.jpg,.jpeg,.png,.webp,.mp4,.mov,.webm';

const ALLOWED_EXT = /\.(jpe?g|png|webp|mp4|mov|webm)$/i;
const ALLOWED_MIME = /^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm))$/;

function mediaUrl(id: string): string {
  return `/api/create/media?id=${encodeURIComponent(id)}`;
}

function fmtSec(value: number): string {
  const safe = Number.isFinite(value) && value >= 0 ? value : 0;
  return `${safe.toFixed(safe % 1 === 0 ? 0 : 1)}s`;
}

function fmtTimeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function isSupportedFile(file: File): boolean {
  if (file.type && ALLOWED_MIME.test(file.type)) return true;
  return ALLOWED_EXT.test(file.name);
}

async function uploadOne(file: File): Promise<{ ref?: Reference; error?: string }> {
  if (!isSupportedFile(file)) {
    return { error: 'Unsupported format. Use JPEG, PNG, WebP, MP4, MOV, or WebM.' };
  }
  if (file.size > 64 * 1024 * 1024) return { error: 'Choose a file of up to 64 MiB.' };
  const body = new FormData();
  body.append('file', file);
  try {
    const res = await fetch('/api/create/upload', { method: 'POST', body });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const msg =
        data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : `Upload failed (${res.status}).`;
      return { error: msg };
    }
    if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
      return { error: data.error };
    }
    if (
      data &&
      typeof data === 'object' &&
      'id' in data &&
      typeof data.id === 'string' &&
      'kind' in data &&
      (data.kind === 'image' || data.kind === 'video')
    ) {
      return { ref: data as Reference };
    }
    return { error: 'Invalid upload response.' };
  } catch {
    return { error: 'Could not reach the local server.' };
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

// Keep large drops from decoding every movie simultaneously.
async function uploadBatch(files: File[]) {
  const result: Awaited<ReturnType<typeof uploadOne>>[] = [];
  for (let offset = 0; offset < files.length; offset += 2) {
    result.push(...(await Promise.all(files.slice(offset, offset + 2).map(uploadOne))));
  }
  return result;
}

interface RefCardProps {
  item: Reference;
  disabled?: boolean;
  replacing: boolean;
  trimOpen: boolean;
  onToggleTrim: () => void;
  onToggleRole: (role: Role | 'auto') => void;
  onTrimChange: (start: number | undefined, end: number | undefined) => void;
  onReplace: () => void;
  onRemove: () => void;
  onPreview: (detectedDuration?: number) => void;
}

function ReferenceCard({
  item,
  disabled,
  replacing,
  trimOpen,
  onToggleTrim,
  onToggleRole,
  onTrimChange,
  onReplace,
  onRemove,
  onPreview,
}: RefCardProps) {
  const [broken, setBroken] = useState(false);
  const [videoDuration, setVideoDuration] = useState<number | undefined>(item.duration);

  useEffect(() => {
    setBroken(false);
    setVideoDuration(item.duration);
  }, [item.id, item.duration]);

  const src = mediaUrl(item.id);
  const maxDur = videoDuration && videoDuration > 0 ? roundTenth(videoDuration) : undefined;
  const trimStart = item.start ?? 0;
  const trimEnd = item.end ?? maxDur;
  const hasTrim =
    item.kind === 'video' &&
    ((item.start !== undefined && item.start > 0) ||
      (item.end !== undefined && maxDur !== undefined && item.end < maxDur - 0.05));

  const fillLeft = maxDur ? clamp((trimStart / maxDur) * 100, 0, 100) : 0;
  const fillRight = maxDur && trimEnd !== undefined ? clamp((trimEnd / maxDur) * 100, fillLeft, 100) : 100;

  return (
    <div className="ref-card">
      <div className="ref-card-main">
        <button
          type="button"
          className="ref-thumb-btn"
          onClick={() => onPreview(videoDuration)}
          aria-label={`Preview ${item.name}`}
          title="Preview"
        >
          {broken ? (
            item.kind === 'video' ? (
              <Film size={15} strokeWidth={1.6} aria-hidden="true" />
            ) : (
              <ImageIcon size={15} strokeWidth={1.6} aria-hidden="true" />
            )
          ) : item.kind === 'video' ? (
            <>
              <video
                className="ref-thumb-media"
                src={src}
                muted
                playsInline
                preload="metadata"
                poster={src + '&poster=1'}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) setVideoDuration(d);
                }}
                onError={() => setBroken(true)}
              />
              <span className="ref-thumb-badge" aria-hidden="true">
                <Play size={8} fill="currentColor" strokeWidth={0} />
              </span>
            </>
          ) : (
            <img
              className="ref-thumb-media"
              src={src}
              alt=""
              loading="lazy"
              onError={() => setBroken(true)}
            />
          )}
        </button>

        <div className="ref-body">
          <div className="ref-name-row">
            <span className="ref-name" title={item.name}>
              {item.name}
            </span>
            <span className="ref-kind">
              {item.kind === 'video'
                ? maxDur
                  ? hasTrim && trimEnd !== undefined
                    ? `${fmtSec(trimStart)}–${fmtSec(trimEnd)}`
                    : fmtSec(maxDur)
                  : 'Video'
                : 'Image'}
            </span>
          </div>

          <div className="ref-roles" role="group" aria-label={`Roles for ${item.name}`}>
            <button
              type="button"
              className={`ref-role${item.roles.length === 0 ? ' ref-role-active' : ''}`}
              aria-pressed={item.roles.length === 0}
              disabled={disabled || replacing}
              onClick={() => onToggleRole('auto')}
              title="Let Orson infer the role"
            >
              Auto
            </button>
            {ROLES.map((r) => {
              const active = item.roles.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  className={`ref-role${active ? ' ref-role-active' : ''}`}
                  aria-pressed={active}
                  disabled={disabled || replacing}
                  onClick={() => onToggleRole(r.id)}
                >
                  {r.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ref-actions">
          {item.kind === 'video' && (
            <button
              type="button"
              className={`ref-icon-btn${trimOpen || hasTrim ? ' ref-icon-active' : ''}`}
              onClick={onToggleTrim}
              disabled={disabled || replacing}
              aria-expanded={trimOpen}
              aria-label={`Trim ${item.name}`}
              title="Trim video range"
            >
              <Scissors size={13} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="ref-icon-btn"
            onClick={onReplace}
            disabled={disabled || replacing}
            aria-label={`Replace ${item.name}`}
            title="Replace reference"
          >
            {replacing ? (
              <Loader2 size={13} strokeWidth={1.75} className="ref-spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={13} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="ref-icon-btn"
            onClick={onRemove}
            disabled={disabled || replacing}
            aria-label={`Remove ${item.name}`}
            title="Remove reference (keeps original file)"
          >
            <X size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </div>

      {item.kind === 'video' && trimOpen && (
        <div className="ref-trim">
          <div className="ref-trim-bar" aria-hidden="true">
            <div
              className="ref-trim-fill"
              style={{ left: `${fillLeft}%`, width: `${Math.max(2, fillRight - fillLeft)}%` }}
            />
          </div>
          <div className="ref-trim-fields">
            <div className="ref-trim-pair">
              <label className="ref-trim-label">
                In
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max={maxDur !== undefined ? Math.max(0, (trimEnd ?? maxDur) - 0.1) : undefined}
                  className="ref-trim-input"
                  value={item.start ?? 0}
                  disabled={disabled || replacing}
                  onChange={(e) => {
                    const parsed = parseFloat(e.target.value);
                    const nextStart = Number.isFinite(parsed)
                      ? roundTenth(Math.max(0, maxDur ? Math.min(parsed, maxDur - 0.1) : parsed))
                      : 0;
                    const clampedEnd =
                      trimEnd !== undefined && nextStart >= trimEnd
                        ? maxDur
                          ? roundTenth(Math.min(maxDur, nextStart + 0.1))
                          : roundTenth(nextStart + 0.1)
                        : item.end;
                    onTrimChange(nextStart > 0 ? nextStart : undefined, clampedEnd);
                  }}
                />
              </label>
              <label className="ref-trim-label">
                Out
                <input
                  type="number"
                  step="0.1"
                  min={roundTenth(trimStart + 0.1)}
                  max={maxDur}
                  className="ref-trim-input"
                  value={trimEnd ?? ''}
                  placeholder={maxDur ? String(maxDur) : 'end'}
                  disabled={disabled || replacing}
                  onChange={(e) => {
                    if (e.target.value === '') {
                      onTrimChange(item.start, undefined);
                      return;
                    }
                    const parsed = parseFloat(e.target.value);
                    if (!Number.isFinite(parsed)) return;
                    const upper = maxDur ?? parsed;
                    const nextEnd = roundTenth(clamp(parsed, trimStart + 0.1, upper));
                    const isFull = maxDur !== undefined && nextEnd >= maxDur - 0.05;
                    onTrimChange(item.start, isFull ? undefined : nextEnd);
                  }}
                />
              </label>
            </div>
            <span className="ref-trim-summary">
              {trimEnd !== undefined ? `${fmtSec(Math.max(0, trimEnd - trimStart))} selected` : 'To end'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

interface PreviewState {
  item: Reference;
  duration?: number;
}

function ReferencePreviewModal({ preview, onClose }: { preview: PreviewState; onClose: () => void }) {
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const { item } = preview;
  const src = mediaUrl(item.id);
  const start = item.start ?? 0;
  const end = item.end;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="ref-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ref-modal-panel">
        <div className="ref-modal-head">
          <span className="ref-modal-title" title={item.name}>
            {item.name}
          </span>
          {item.kind === 'video' && (start > 0 || end !== undefined) && (
            <span className="ref-modal-meta">
              {fmtSec(start)}–{end !== undefined ? fmtSec(end) : fmtSec(preview.duration ?? 0)}
            </span>
          )}
          <button type="button" className="ref-modal-close" onClick={onClose} aria-label="Close preview">
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
        <div className="ref-modal-stage">
          {failed ? (
            <div className="ref-modal-fallback">
              <AlertCircle size={20} strokeWidth={1.5} />
              <span>Preview unavailable for this file.</span>
            </div>
          ) : item.kind === 'video' ? (
            <video
              ref={videoRef}
              className="ref-modal-media"
              src={src}
              controls
              muted
              poster={src + '&poster=1'}
              autoPlay
              playsInline
              onLoadedMetadata={() => {
                if (videoRef.current && start > 0) {
                  videoRef.current.currentTime = start;
                }
              }}
              onTimeUpdate={() => {
                const v = videoRef.current;
                if (v && end !== undefined && v.currentTime >= end) {
                  v.pause();
                }
              }}
              onError={() => setFailed(true)}
            />
          ) : (
            <img className="ref-modal-media" src={src} alt={item.name} onError={() => setFailed(true)} />
          )}
        </div>
      </div>
    </div>
  );
}

export function References({
  value,
  onChange,
  disabled,
  onBusy,
}: {
  onBusy?: (busy: boolean) => void;
  value: Reference[];
  onChange: (refs: Reference[]) => void;
  disabled?: boolean;
}) {
  const addInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<{ key: string; name: string }[]>([]);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ key: string; name: string; message: string }[]>([]);
  const [trimOpenIds, setTrimOpenIds] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<PreviewState | null>(null);

  useEffect(() => {
    onBusy?.(pending.length > 0 || !!replacingId);
  }, [onBusy, pending.length, replacingId]);
  const pushError = useCallback((name: string, message: string) => {
    const key = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setErrors((prev) => [...prev, { key, name, message }]);
  }, []);

  const uploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (disabled) return;
      const files = Array.from(fileList);
      if (!files.length) return;

      const batch = files.map((file, i) => ({
        file,
        key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      }));
      setPending((prev) => [...prev, ...batch.map((b) => ({ key: b.key, name: b.file.name }))]);

      const uploads = await uploadBatch(files);
      const results = batch.map((b, i) => ({ key: b.key, name: b.file.name, ...uploads[i] }));

      const doneKeys = new Set(batch.map((b) => b.key));
      setPending((prev) => prev.filter((p) => !doneKeys.has(p.key)));

      const added: Reference[] = [];
      for (const r of results) {
        if (r.ref) added.push(r.ref);
        else pushError(r.name, r.error ?? 'Could not attach file.');
      }
      if (added.length > 0) {
        onChange([...valueRef.current, ...added]);
      }
    },
    [disabled, onChange, pushError],
  );

  const handleReplaceFile = useCallback(
    async (file: File | undefined) => {
      const targetId = replaceTargetRef.current;
      replaceTargetRef.current = null;
      if (!file || !targetId || disabled) return;

      setReplacingId(targetId);
      const res = await uploadOne(file);
      setReplacingId(null);

      if (!res.ref) {
        pushError(file.name, res.error ?? 'Could not replace file.');
        return;
      }

      const uploaded = res.ref;
      const next = valueRef.current.map((item) =>
        item.id === targetId
          ? {
              ...uploaded,
              roles: item.roles,
            }
          : item,
      );
      onChange(next);
    },
    [disabled, onChange, pushError],
  );

  const updateItem = (id: string, patch: Partial<Reference>) => {
    onChange(value.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const toggleRole = (item: Reference, role: Role | 'auto') => {
    if (role === 'auto') {
      updateItem(item.id, { roles: [] });
      return;
    }
    const exists = item.roles.includes(role);
    const roles = exists ? item.roles.filter((r) => r !== role) : [...item.roles, role];
    updateItem(item.id, { roles });
  };

  const hasItems = value.length > 0 || pending.length > 0;

  return (
    <div
      className={`ref-root${dragging ? ' ref-drag' : ''}`}
      onDragOver={(e) => {
        if (disabled || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragging(false);
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        setDragging(false);
        void uploadFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={addInputRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="ref-input-hidden"
        disabled={disabled}
        onChange={(e) => {
          if (e.target.files) void uploadFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={ACCEPT}
        className="ref-input-hidden"
        disabled={disabled}
        onChange={(e) => {
          void handleReplaceFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {hasItems ? (
        <>
          <div className="ref-head">
            <div className="ref-head-left">
              <span className="ref-label">References{value.length > 0 ? ` · ${value.length}` : ''}</span>
            </div>
            <button
              type="button"
              className="ref-add-btn"
              disabled={disabled}
              onClick={() => addInputRef.current?.click()}
            >
              <Paperclip size={12} strokeWidth={1.75} aria-hidden="true" />
              Add
            </button>
          </div>

          <div className="ref-list">
            {value.map((item) => (
              <ReferenceCard
                key={item.id}
                item={item}
                disabled={disabled}
                replacing={replacingId === item.id}
                trimOpen={Boolean(trimOpenIds[item.id])}
                onToggleTrim={() => setTrimOpenIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                onToggleRole={(role) => toggleRole(item, role)}
                onTrimChange={(start, end) => updateItem(item.id, { start, end })}
                onReplace={() => {
                  replaceTargetRef.current = item.id;
                  replaceInputRef.current?.click();
                }}
                onRemove={() => onChange(value.filter((r) => r.id !== item.id))}
                onPreview={(duration) => setPreview({ item, duration })}
              />
            ))}

            {pending.map((p) => (
              <div key={p.key} className="ref-card ref-card-pending">
                <Loader2 size={13} strokeWidth={1.8} className="ref-spin" aria-hidden="true" />
                <span className="ref-name">{p.name}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <button
          type="button"
          className="ref-drop-empty"
          disabled={disabled}
          onClick={() => addInputRef.current?.click()}
        >
          <span className="ref-drop-empty-left">
            <Paperclip size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Attach images or video</span>
          </span>
        </button>
      )}

      {errors.length > 0 && (
        <div className="ref-errors" role="alert">
          {errors.map((err) => (
            <div key={err.key} className="ref-err-item">
              <span>
                <strong>{err.name}:</strong> {err.message}
              </span>
              <button
                type="button"
                className="ref-err-dismiss"
                aria-label={`Dismiss error for ${err.name}`}
                onClick={() => setErrors((prev) => prev.filter((x) => x.key !== err.key))}
              >
                <X size={12} strokeWidth={2} />
              </button>
            </div>
          ))}
        </div>
      )}

      {preview && <ReferencePreviewModal preview={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

export function Brief({
  onPlan,
  busy,
  error,
  recent,
  onOpen,
  onDelete,
}: {
  onPlan: (input: BriefInput) => void;
  busy: boolean;
  error: string;
  recent: { id: string; title: string; updated: number }[];
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const promptId = useId();

  const [prompt, setPrompt] = useState('');
  const [seconds, setSeconds] = useState<number | undefined>(undefined);
  const [aspect, setAspect] = useState<Aspect | undefined>(undefined);
  const [refs, setRefs] = useState<Reference[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [composerDrag, setComposerDrag] = useState(false);
  const [composerError, setComposerError] = useState('');

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(360, Math.max(132, el.scrollHeight))}px`;
  }, [prompt]);

  const [pendingFiles, setPendingFiles] = useState(false);
  const [importing, setImporting] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const stored = localStorage.getItem('orson.new');
      if (stored) {
        const saved: BriefInput = JSON.parse(stored);
        setPrompt(saved.prompt || '');
        setSeconds(saved.seconds);
        setAspect(saved.aspect);
        if (Array.isArray(saved.refs)) setRefs(saved.refs);
      }
    } catch {}
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready)
      try {
        localStorage.setItem('orson.new', JSON.stringify({ prompt, seconds, aspect, refs }));
      } catch {}
  }, [ready, prompt, seconds, aspect, refs]);
  const canPlan = prompt.trim().length > 0 && !busy && !pendingFiles && !importing;

  const submit = () => {
    if (!canPlan) return;
    onPlan({
      prompt: prompt.trim(),
      seconds,
      aspect,
      refs,
    });
  };

  const handleComposerDrop = async (fileList: FileList) => {
    if (busy || importing || !fileList.length) return;
    setImporting(true);
    setComposerError('');
    const files = Array.from(fileList);
    const uploads = await uploadBatch(files);
    const results = files.map((f, i) => ({ name: f.name, ...uploads[i] }));
    const added: Reference[] = [];
    const failed: string[] = [];
    for (const r of results) {
      if (r.ref) added.push(r.ref);
      else failed.push(`${r.name}: ${r.error ?? 'Upload failed.'}`);
    }
    setImporting(false);
    if (added.length > 0) setRefs((prev) => [...prev, ...added]);
    if (failed.length > 0) setComposerError(failed.join(' '));
  };

  const displayError = error || composerError;

  return (
    <div className="brief-shell">
      <header className="brief-header">
        <div className="brief-brand">
          <Aperture size={20} strokeWidth={1.6} className="brief-brand-icon" aria-hidden="true" />
          <span className="brief-brand-name">Orson</span>
        </div>
      </header>

      <main className={`brief-main${recent.length > 0 ? ' brief-has-recent' : ''}`}>
        <h1 className="brief-heading">Describe your film</h1>

        <form
          className={`brief-composer${composerDrag ? ' brief-drag' : ''}`}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onDragOver={(e) => {
            if (busy || !e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            if (!composerDrag) setComposerDrag(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setComposerDrag(false);
            }
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setComposerDrag(false);
            void handleComposerDrop(e.dataTransfer.files);
          }}
        >
          {composerDrag && <div className="brief-drop-overlay">Drop references to attach</div>}

          <label htmlFor={promptId} className="ref-input-hidden">
            Film brief
          </label>
          <textarea
            id={promptId}
            ref={textareaRef}
            className="brief-textarea"
            value={prompt}
            disabled={busy}
            placeholder="Describe the product, shots, pacing, lighting, and any exact text to show."
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />

          <div className="brief-refs-wrap">
            <References
              value={refs}
              onChange={setRefs}
              disabled={busy || importing}
              onBusy={setPendingFiles}
            />
          </div>

          <div className="brief-bar">
            <div className="brief-options">
              <label className="brief-select-wrap">
                <span className="brief-select-label">Length</span>
                <select
                  className="brief-select"
                  aria-label="Duration"
                  disabled={busy}
                  value={seconds ?? ''}
                  onChange={(e) => setSeconds(e.target.value === '' ? undefined : Number(e.target.value))}
                >
                  <option value="">Auto</option>
                  {DURATIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}s
                    </option>
                  ))}
                </select>
              </label>

              <label className="brief-select-wrap">
                <span className="brief-select-label">Frame</span>
                <select
                  className="brief-select"
                  aria-label="Aspect ratio"
                  disabled={busy}
                  value={aspect ?? ''}
                  onChange={(e) => setAspect(e.target.value === '' ? undefined : (e.target.value as Aspect))}
                >
                  <option value="">Auto</option>
                  {ASPECTS.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <button type="submit" className="brief-submit" disabled={!canPlan}>
              {busy && <Loader2 size={14} strokeWidth={2} className="brief-spin" aria-hidden="true" />}
              {busy ? 'Creating timeline…' : pendingFiles || importing ? 'Importing…' : 'Create timeline'}
            </button>
          </div>
        </form>

        <div className="brief-meta">
          <p className="brief-note">
            Codex receives your prompts, reference images, sampled video frames and preview stills.
          </p>

          {displayError && (
            <div className="brief-alert" role="alert">
              <AlertCircle size={15} strokeWidth={1.75} aria-hidden="true" />
              <span>{displayError}</span>
            </div>
          )}
        </div>

        {recent.length > 0 && (
          <section className="brief-recent" aria-label="Recent projects">
            <h2 className="brief-recent-head">Recent</h2>
            <ul className="brief-recent-list">
              {recent.map((proj) => {
                const confirming = confirmDeleteId === proj.id;
                return (
                  <li key={proj.id} className="brief-recent-row">
                    <button type="button" className="brief-recent-open" onClick={() => onOpen(proj.id)}>
                      <span className="brief-recent-title">{proj.title || 'Untitled film'}</span>
                      <span className="brief-recent-time">{fmtTimeAgo(proj.updated)}</span>
                    </button>

                    <div className="brief-recent-actions">
                      {confirming ? (
                        <>
                          <button
                            type="button"
                            className="brief-recent-action"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="brief-recent-action brief-danger"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDelete(proj.id);
                            }}
                          >
                            Delete
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="brief-recent-action"
                          aria-label={`Delete ${proj.title || 'Untitled film'}`}
                          title="Delete project (keeps original files)"
                          onClick={() => setConfirmDeleteId(proj.id)}
                        >
                          <Trash2 size={13.5} strokeWidth={1.65} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
