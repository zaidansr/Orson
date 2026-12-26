'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  GitCompare,
  History,
  Image as ImageIcon,
  Loader2,
  Lock,
  LockOpen,
  Minus,
  Plus,
  Scaling,
  Scissors,
  Trash2,
} from 'lucide-react';
import {
  type Clip,
  fps,
  type Job,
  kept,
  isCurrent,
  mediaUrl,
  type Project,
  totalFrames,
} from '../../lib/create/types';
import './timeline.css';

export type TimelineProps = {
  project: Project;
  selected: string;
  frame: number;
  onSeek: (id: string, frame: number) => void;
  onEdit: (action: Record<string, unknown>) => void;
};

type ClipVisualState = {
  kind: 'candidate' | 'running' | 'waiting' | 'error' | 'outdated' | 'ready' | 'still' | 'plan';
  label: string;
  detail?: string;
  progress?: number;
};

const MIN_CLIP_DESKTOP_PX = 104;
const MIN_CLIP_MOBILE_PX = 88;
const DURATION_STEP_FRAMES = Math.round(fps * 0.5);

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function inputSeconds(frames: number) {
  return String(Number((frames / fps).toFixed(3)));
}

function fmtSeconds(frames: number) {
  const sec = frames / fps;
  return `${sec.toFixed(1)}s`;
}

function fmtTimecode(frames: number) {
  const safe = Math.max(0, frames);
  const totalSec = safe / fps;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor(((safe % fps) / fps) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function fmtRuler(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function normProgress(raw: number) {
  const pct = raw <= 1 ? raw * 100 : raw;
  return clamp(Math.round(pct), 0, 100);
}

function resolveClipState(clip: Clip, jobs: Job[]): ClipVisualState {
  if (clip.candidate) {
    return { kind: 'candidate', label: 'Review', detail: 'Pending candidate take' };
  }
  const activeJob = jobs.find(
    (j) => j.scene === clip.id && (j.status === 'running' || j.status === 'waiting'),
  );
  if (activeJob) {
    if (activeJob.status === 'waiting') {
      return { kind: 'waiting', label: 'Queued', detail: activeJob.label };
    }
    const progress = normProgress(activeJob.progress);
    return {
      kind: 'running',
      label: progress > 0 ? `${progress}%` : 'Render',
      detail: activeJob.label,
      progress,
    };
  }
  const failedJob = jobs.find((j) => j.scene === clip.id && j.status === 'failed');
  if (clip.error || failedJob) {
    return {
      kind: 'error',
      label: 'Error',
      detail: clip.error || failedJob?.error || 'Render failed',
    };
  }
  const take = kept(clip);
  if (take && !isCurrent(clip)) {
    return { kind: 'outdated', label: 'Outdated', detail: 'Changed since last take' };
  }
  if (take) {
    return { kind: 'ready', label: 'Ready', detail: 'Rendered take ready' };
  }
  if (clip.still) {
    return { kind: 'still', label: 'Still', detail: 'Composition still only' };
  }
  return { kind: 'plan', label: 'Plan', detail: 'Not yet rendered' };
}

function StateIcon({ kind }: { kind: ClipVisualState['kind'] }) {
  switch (kind) {
    case 'candidate':
      return <GitCompare size={10} aria-hidden="true" />;
    case 'running':
      return <Loader2 size={10} className="tl-spin" aria-hidden="true" />;
    case 'waiting':
      return <Clock size={10} aria-hidden="true" />;
    case 'error':
      return <AlertCircle size={10} aria-hidden="true" />;
    case 'outdated':
      return <History size={10} aria-hidden="true" />;
    case 'ready':
      return <Check size={10} aria-hidden="true" />;
    case 'still':
      return <ImageIcon size={10} aria-hidden="true" />;
    case 'plan':
    default:
      return <span className="tl-plan-dot" aria-hidden="true" />;
  }
}

export function Timeline({ project, selected, frame, onSeek, onEdit }: TimelineProps) {
  const scenes = project.scenes;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const clipEls = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragIdRef = useRef<string | null>(null);
  const scrubbingRef = useRef(false);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, true>>({});
  const [isNarrow, setIsNarrow] = useState(false);

  const total = useMemo(() => totalFrames(scenes), [scenes]);

  const selectedIndex = useMemo(() => scenes.findIndex((c) => c.id === selected), [scenes, selected]);
  const selectedClip = selectedIndex >= 0 ? scenes[selectedIndex] : undefined;

  const safeFrame = selectedClip ? clamp(Math.floor(frame), 0, Math.max(0, selectedClip.frames - 1)) : 0;

  const clipStarts = useMemo(() => {
    const starts: number[] = [];
    let cursor = 0;
    for (const c of scenes) {
      starts.push(cursor);
      cursor += c.frames;
    }
    return starts;
  }, [scenes]);

  const globalFrame = selectedClip ? clipStarts[selectedIndex] + safeFrame : 0;

  const candidateClip = selectedClip?.candidate ? selectedClip : undefined;
  const editDisabled = Boolean(candidateClip);

  const targetFrames = useMemo(() => {
    if (project.brief.seconds === undefined || !scenes.length) return undefined;
    return Math.max(scenes.length, Math.round(project.brief.seconds * fps));
  }, [project.brief.seconds, scenes.length]);

  const hasMismatch = targetFrames !== undefined && Math.abs(targetFrames - total) >= 1;

  const [durationDraft, setDurationDraft] = useState<string>(
    selectedClip ? inputSeconds(selectedClip.frames) : '',
  );
  const durationFocusedRef = useRef(false);

  useEffect(() => {
    if (!durationFocusedRef.current) {
      setDurationDraft(selectedClip ? inputSeconds(selectedClip.frames) : '');
    }
  }, [selectedClip?.id, selectedClip?.frames]);

  // Track narrow layout for responsive minimum clip widths
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 640px)');
    const sync = () => setIsNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Reveal selected clip smoothly within the horizontal scroll container only
  useEffect(() => {
    if (!selected || scrubbingRef.current) return;
    const scroller = scrollRef.current;
    const el = clipEls.current.get(selected);
    if (!scroller || !el) return;

    const pad = 16;
    const left = el.offsetLeft;
    const right = left + el.offsetWidth;
    const viewLeft = scroller.scrollLeft;
    const viewRight = viewLeft + scroller.clientWidth;

    let targetLeft: number | null = null;
    if (left - pad < viewLeft) {
      targetLeft = Math.max(0, left - pad);
    } else if (right + pad > viewRight) {
      targetLeft = Math.max(0, right + pad - scroller.clientWidth);
    }

    if (targetLeft !== null) {
      const reduced =
        typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      scroller.scrollTo({ left: targetLeft, behavior: reduced ? 'auto' : 'smooth' });
    }
  }, [selected, scenes.length]);

  // Sizing: proportional flex-grow & flex-basis with readable minimum
  const minClipPx = isNarrow ? MIN_CLIP_MOBILE_PX : MIN_CLIP_DESKTOP_PX;
  const totalSec = total / fps;
  const pxPerSec = totalSec > 90 ? 18 : totalSec > 45 ? 28 : 44;
  const pxPerFrame = pxPerSec / fps;

  // Dynamic ruler tick interval so timecodes never overlap
  const rulerStepSec = useMemo(() => {
    if (totalSec <= 12) return 1;
    if (totalSec <= 24) return 2;
    if (totalSec <= 60) return 5;
    if (totalSec <= 150) return 10;
    return 30;
  }, [totalSec]);

  const rulerTicks = useMemo(() => {
    if (total <= 0) return [];
    const list: number[] = [];
    for (let s = 0; s <= Math.ceil(totalSec); s += rulerStepSec) {
      if (s * fps < total) list.push(s);
    }
    return list;
  }, [total, totalSec, rulerStepSec]);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      if (!scenes.length) return;
      const track = trackRef.current;
      if (!track) return;

      for (let i = 0; i < scenes.length; i++) {
        const clip = scenes[i];
        const el = clipEls.current.get(clip.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (clientX < rect.left) {
          onSeek(clip.id, 0);
          return;
        }
        if (clientX >= rect.left && clientX <= rect.right) {
          const ratio = rect.width > 0 ? clamp((clientX - rect.left) / rect.width, 0, 1) : 0;
          const targetFrame = clamp(Math.floor(ratio * clip.frames), 0, Math.max(0, clip.frames - 1));
          onSeek(clip.id, targetFrame);
          return;
        }
      }
      const last = scenes[scenes.length - 1];
      onSeek(last.id, Math.max(0, last.frames - 1));
    },
    [scenes, onSeek],
  );

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scenes.length || e.button !== 0) return;
    scrubbingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const commitDuration = useCallback(
    (rawValue: string) => {
      if (!selectedClip || selectedClip.locked || editDisabled) return;
      const parsed = Number.parseFloat(rawValue);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setDurationDraft(inputSeconds(selectedClip.frames));
        return;
      }
      const nextFrames = clamp(Math.round(parsed * fps), 1, 3600 * fps);
      setDurationDraft(inputSeconds(nextFrames));
      if (nextFrames !== selectedClip.frames) {
        onEdit({ op: 'duration', id: selectedClip.id, frames: nextFrames });
      }
    },
    [selectedClip, editDisabled, onEdit],
  );

  const stepDuration = (deltaFrames: number) => {
    if (!selectedClip || selectedClip.locked || editDisabled) return;
    const nextFrames = clamp(selectedClip.frames + deltaFrames, 1, 3600 * fps);
    if (nextFrames !== selectedClip.frames) {
      onEdit({ op: 'duration', id: selectedClip.id, frames: nextFrames });
    }
  };

  const canSplit = Boolean(
    selectedClip && !selectedClip.locked && !editDisabled && safeFrame > 0 && safeFrame < selectedClip.frames,
  );
  const canDelete = Boolean(selectedClip && !editDisabled && scenes.length > 1 && !selectedClip.locked);
  const canFit = Boolean(!editDisabled && hasMismatch && targetFrames !== undefined);

  const clearDrag = useCallback(() => {
    dragIdRef.current = null;
    setDragId(null);
    setDropSlot(null);
  }, []);

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, id: string) => {
    if (editDisabled) {
      e.preventDefault();
      return;
    }
    dragIdRef.current = id;
    setDragId(id);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', id);
    } catch {
      // Ignore synthetic drag environments without writable dataTransfer
    }
  };

  const handleClipDragOver = (e: React.DragEvent<HTMLDivElement>, idx: number) => {
    if (editDisabled || !dragIdRef.current) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX >= rect.left + rect.width / 2;
    const slot = after ? idx + 1 : idx;
    if (slot !== dropSlot) setDropSlot(slot);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const activeDragId = dragIdRef.current;
    const slot = dropSlot;
    clearDrag();
    if (editDisabled || !activeDragId || slot === null) return;

    const fromIdx = scenes.findIndex((c) => c.id === activeDragId);
    if (fromIdx < 0) return;

    const rawTo = slot > fromIdx ? slot - 1 : slot;
    const to = clamp(rawTo, 0, scenes.length - 1);
    if (to !== fromIdx) {
      onEdit({ op: 'move', id: activeDragId, to });
    }
  };

  const handleClipKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, idx: number) => {
    const clip = scenes[idx];
    if (!clip) return;

    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      if (editDisabled) return;
      e.preventDefault();
      const delta = e.key === 'ArrowLeft' ? -1 : 1;
      const to = clamp(idx + delta, 0, scenes.length - 1);
      if (to !== idx) {
        onEdit({ op: 'move', id: clip.id, to });
      }
      return;
    }

    if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      if (e.key === 'ArrowLeft') {
        if (clip.id === selected && safeFrame > 0) {
          onSeek(clip.id, safeFrame - 1);
        } else if (idx > 0) {
          const prev = scenes[idx - 1];
          onSeek(prev.id, Math.max(0, prev.frames - 1));
        }
      } else if (clip.id === selected && safeFrame < clip.frames - 1) {
        onSeek(clip.id, safeFrame + 1);
      } else if (idx < scenes.length - 1) {
        onSeek(scenes[idx + 1].id, 0);
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prevIdx = Math.max(0, idx - 1);
      const target = scenes[prevIdx];
      onSeek(target.id, 0);
      clipEls.current.get(target.id)?.focus();
      return;
    }

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const nextIdx = Math.min(scenes.length - 1, idx + 1);
      const target = scenes[nextIdx];
      onSeek(target.id, 0);
      clipEls.current.get(target.id)?.focus();
      return;
    }

    if (e.key === 'Home') {
      e.preventDefault();
      const first = scenes[0];
      onSeek(first.id, 0);
      clipEls.current.get(first.id)?.focus();
      return;
    }

    if (e.key === 'End') {
      e.preventDefault();
      const last = scenes[scenes.length - 1];
      onSeek(last.id, Math.max(0, last.frames - 1));
      clipEls.current.get(last.id)?.focus();
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      if (e.key === ' ') return; // Let global Space toggle Studio playback
      e.preventDefault();
      onSeek(clip.id, 0);
      return;
    }

    if (editDisabled) return;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      onEdit({ op: 'duplicate', id: clip.id });
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (scenes.length > 1 && !clip.locked) {
        e.preventDefault();
        onEdit({ op: 'delete', id: clip.id });
      }
      return;
    }

    if (!e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 's') {
      if (!clip.locked && clip.id === selected && safeFrame > 0 && safeFrame < clip.frames) {
        e.preventDefault();
        onEdit({ op: 'split', id: clip.id, frame: safeFrame });
      }
      return;
    }

    if (!e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      onEdit({ op: 'lock', id: clip.id });
    }
  };

  const dragFromIdx = dragId ? scenes.findIndex((c) => c.id === dragId) : -1;
  const isNoopSlot =
    dropSlot !== null && dragFromIdx >= 0 && (dropSlot === dragFromIdx || dropSlot === dragFromIdx + 1);

  return (
    <section
      className="tl-root"
      aria-label="Scene timeline"
      data-edit-disabled={editDisabled ? 'true' : undefined}
    >
      <div className="tl-bar">
        <div className="tl-meta">
          <span
            className="tl-timecode"
            aria-label={`Playhead ${fmtTimecode(globalFrame)} of ${fmtTimecode(total)}`}
          >
            <span className="tl-time-cur">{fmtTimecode(globalFrame)}</span>
            <span className="tl-time-sep">/</span>
            <span className="tl-time-tot">{fmtTimecode(total)}</span>
          </span>
          <span className="tl-count">
            {scenes.length} {scenes.length === 1 ? 'scene' : 'scenes'}
          </span>
          {hasMismatch && targetFrames !== undefined && (
            <span className="tl-mismatch" title={`Brief target is ${fmtSeconds(targetFrames)}`}>
              Target {fmtSeconds(targetFrames)}
            </span>
          )}
          {candidateClip && (
            <span
              className="tl-blocked"
              title={`Keep or discard candidate on "${candidateClip.name}" to edit timeline`}
            >
              Reviewing {candidateClip.name}
            </span>
          )}
        </div>

        <div className="tl-controls" role="toolbar" aria-label="Timeline actions">
          <div className="tl-group" role="group" aria-label="Clip structure">
            <button
              type="button"
              className="tl-btn"
              disabled={editDisabled}
              onClick={() => onEdit({ op: 'add', id: selectedClip?.id ?? '' })}
              title={editDisabled ? 'Resolve candidate before adding' : 'Add scene'}
              aria-label="Add scene"
            >
              <Plus size={13} aria-hidden="true" />
              <span className="tl-btn-label">Add</span>
            </button>
            <button
              type="button"
              className="tl-btn"
              disabled={editDisabled || !selectedClip}
              onClick={() => selectedClip && onEdit({ op: 'duplicate', id: selectedClip.id })}
              title={editDisabled ? 'Resolve candidate before duplicating' : 'Duplicate scene (Ctrl/Cmd+D)'}
              aria-label="Duplicate scene"
            >
              <Copy size={12.5} aria-hidden="true" />
              <span className="tl-btn-label">Dup</span>
            </button>
            <button
              type="button"
              className="tl-btn"
              disabled={!canSplit}
              onClick={() =>
                selectedClip && canSplit && onEdit({ op: 'split', id: selectedClip.id, frame: safeFrame })
              }
              title={
                editDisabled
                  ? 'Resolve candidate before splitting'
                  : canSplit
                    ? `Split at frame ${safeFrame} (S)`
                    : 'Move playhead inside scene to split'
              }
              aria-label="Split scene at playhead"
            >
              <Scissors size={12.5} aria-hidden="true" />
              <span className="tl-btn-label">Split</span>
            </button>
            <button
              type="button"
              className="tl-btn tl-btn-danger"
              disabled={!canDelete}
              onClick={() => selectedClip && canDelete && onEdit({ op: 'delete', id: selectedClip.id })}
              title={
                editDisabled
                  ? 'Resolve candidate before deleting'
                  : selectedClip?.locked
                    ? 'Protected scene — unlock to delete'
                    : scenes.length <= 1
                      ? 'Keep at least one scene'
                      : 'Delete scene (Del)'
              }
              aria-label="Delete scene"
            >
              <Trash2 size={12.5} aria-hidden="true" />
              <span className="tl-btn-label">Del</span>
            </button>
          </div>

          <div className="tl-group tl-dur-group" role="group" aria-label="Scene duration">
            <button
              type="button"
              className="tl-icon-btn"
              disabled={editDisabled || !selectedClip || selectedClip.locked || selectedClip.frames <= 1}
              onClick={() => stepDuration(-DURATION_STEP_FRAMES)}
              title="Shorten scene by 0.5s"
              aria-label="Shorten scene duration"
            >
              <Minus size={11} aria-hidden="true" />
            </button>
            <label className="tl-dur-wrap" title="Selected scene duration in seconds">
              <input
                type="text"
                inputMode="decimal"
                className="tl-dur-input"
                aria-label="Scene duration in seconds"
                disabled={editDisabled || !selectedClip || selectedClip.locked}
                value={durationDraft}
                onFocus={(e) => {
                  durationFocusedRef.current = true;
                  e.currentTarget.select();
                }}
                onChange={(e) => setDurationDraft(e.target.value)}
                onBlur={() => {
                  if (durationFocusedRef.current) commitDuration(durationDraft);
                  durationFocusedRef.current = false;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    durationFocusedRef.current = false;
                    setDurationDraft(selectedClip ? inputSeconds(selectedClip.frames) : '');
                    e.currentTarget.blur();
                  }
                }}
              />
              <span className="tl-dur-unit">s</span>
            </label>
            <button
              type="button"
              className="tl-icon-btn"
              disabled={editDisabled || !selectedClip || selectedClip.locked}
              onClick={() => stepDuration(DURATION_STEP_FRAMES)}
              title="Extend scene by 0.5s"
              aria-label="Extend scene duration"
            >
              <Plus size={11} aria-hidden="true" />
            </button>
          </div>

          <div className="tl-group" role="group" aria-label="Protection and timing fit">
            <button
              type="button"
              className={`tl-btn ${selectedClip?.locked ? 'tl-btn-active' : ''}`}
              disabled={editDisabled || !selectedClip}
              aria-pressed={Boolean(selectedClip?.locked)}
              onClick={() => selectedClip && onEdit({ op: 'lock', id: selectedClip.id })}
              title={selectedClip?.locked ? 'Scene is protected (L)' : 'Protect scene from brief updates (L)'}
              aria-label={selectedClip?.locked ? 'Unprotect scene' : 'Protect scene'}
            >
              {selectedClip?.locked ? (
                <Lock size={12} aria-hidden="true" />
              ) : (
                <LockOpen size={12} aria-hidden="true" />
              )}
              <span className="tl-btn-label">{selectedClip?.locked ? 'Protected' : 'Protect'}</span>
            </button>
            <button
              type="button"
              className={`tl-btn ${canFit ? 'tl-btn-mint' : ''}`}
              disabled={!canFit}
              onClick={() =>
                targetFrames !== undefined && canFit && onEdit({ op: 'fit', frames: targetFrames })
              }
              title={
                targetFrames === undefined
                  ? 'No target duration set in brief'
                  : hasMismatch
                    ? `Fit timeline to ${fmtSeconds(targetFrames)}`
                    : `Timeline matches target (${fmtSeconds(targetFrames)})`
              }
              aria-label={
                targetFrames !== undefined
                  ? `Fit timeline to ${fmtSeconds(targetFrames)}`
                  : 'Fit timeline duration'
              }
            >
              <Scaling size={12} aria-hidden="true" />
              <span className="tl-btn-label">
                {canFit && targetFrames !== undefined ? `Fit ${fmtSeconds(targetFrames)}` : 'Fit'}
              </span>
            </button>
          </div>
        </div>
      </div>

      <div ref={scrollRef} className="tl-scroll">
        {scenes.length === 0 ? (
          <div className="tl-empty">
            <span>No scenes yet.</span>
            <button
              type="button"
              className="tl-btn tl-btn-mint"
              disabled={editDisabled}
              onClick={() => onEdit({ op: 'add', id: '' })}
            >
              <Plus size={12} aria-hidden="true" />
              <span>Add first scene</span>
            </button>
          </div>
        ) : (
          <div className="tl-inner">
            <div
              ref={rulerRef}
              className="tl-ruler"
              role="slider"
              aria-label="Timeline playhead scrub"
              aria-valuemin={0}
              aria-valuemax={Math.max(0, total - 1)}
              aria-valuenow={globalFrame}
              tabIndex={0}
              onKeyDown={(e) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
                e.preventDefault();
                const target =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? total - 1
                      : clamp(globalFrame + (e.key === 'ArrowLeft' ? -1 : 1), 0, total - 1);
                const i = clipStarts.findLastIndex((start) => start <= target);
                if (i >= 0) onSeek(scenes[i].id, target - clipStarts[i]);
              }}
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerCancel={handleRulerPointerUp}
            >
              {rulerTicks.map((sec) => {
                const pct = total > 0 ? ((sec * fps) / total) * 100 : 0;
                return (
                  <span key={sec} className="tl-tick" style={{ left: `${pct}%` }}>
                    <span className="tl-tick-label">{fmtRuler(sec)}</span>
                  </span>
                );
              })}
            </div>

            <div
              ref={trackRef}
              className="tl-strip"
              role="list"
              aria-label="Scenes"
              onDragOver={(e) => {
                if (!editDisabled && dragIdRef.current) {
                  e.preventDefault();
                }
              }}
              onDrop={handleDrop}
            >
              {scenes.map((clip, idx) => {
                const isSelected = clip.id === selected;
                const state = resolveClipState(clip, project.jobs);
                const thumbKey = isCurrent(clip) ? kept(clip)?.key : (clip.still?.key ?? kept(clip)?.key);
                const thumbId = thumbKey ? `${project.id}:${thumbKey}` : undefined;
                const thumbSrc =
                  thumbKey && thumbId && !failedThumbs[thumbId]
                    ? mediaUrl(project.id, thumbKey, 'still')
                    : undefined;
                const playheadPct =
                  isSelected && clip.frames > 0 ? clamp((safeFrame / clip.frames) * 100, 0, 99.4) : null;
                const showDropBefore = !isNoopSlot && dropSlot === idx;
                const showDropAfter = !isNoopSlot && idx === scenes.length - 1 && dropSlot === scenes.length;
                const basis = Math.max(minClipPx, Math.round(clip.frames * pxPerFrame));

                const ariaLabel = [
                  `Scene ${idx + 1}: ${clip.name}`,
                  fmtSeconds(clip.frames),
                  state.label,
                  clip.locked ? 'protected' : '',
                  state.detail ?? '',
                ]
                  .filter(Boolean)
                  .join(', ');

                return (
                  <div
                    key={clip.id}
                    ref={(node) => {
                      if (node) clipEls.current.set(clip.id, node);
                      else clipEls.current.delete(clip.id);
                    }}
                    role="listitem"
                    aria-current={isSelected ? 'true' : undefined}
                    aria-label={ariaLabel}
                    tabIndex={isSelected || (selectedIndex < 0 && idx === 0) ? 0 : -1}
                    draggable={!editDisabled}
                    className={[
                      'tl-clip',
                      isSelected ? 'tl-selected' : '',
                      dragId === clip.id ? 'tl-dragging' : '',
                      clip.locked ? 'tl-locked' : '',
                      `tl-state-${state.kind}`,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{
                      flexGrow: Math.max(1, clip.frames),
                      flexShrink: 0,
                      flexBasis: `${basis}px`,
                      minWidth: `${minClipPx}px`,
                    }}
                    title={`${idx + 1}. ${clip.name} · ${fmtSeconds(clip.frames)}${state.detail ? ` — ${state.detail}` : ''}${!editDisabled ? ' (Drag or Alt+Arrow to reorder)' : ''}`}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, 0, 1) : 0;
                      const localFrame = clamp(
                        Math.floor(ratio * clip.frames),
                        0,
                        Math.max(0, clip.frames - 1),
                      );
                      onSeek(clip.id, localFrame);
                    }}
                    onKeyDown={(e) => handleClipKeyDown(e, idx)}
                    onDragStart={(e) => handleDragStart(e, clip.id)}
                    onDragOver={(e) => handleClipDragOver(e, idx)}
                    onDragEnd={clearDrag}
                  >
                    {showDropBefore && <span className="tl-drop-line tl-drop-left" aria-hidden="true" />}
                    {showDropAfter && <span className="tl-drop-line tl-drop-right" aria-hidden="true" />}

                    <div className="tl-media">
                      {thumbSrc ? (
                        <img
                          src={thumbSrc}
                          alt=""
                          className="tl-thumb"
                          draggable={false}
                          loading="eager"
                          onError={() => {
                            if (thumbId) {
                              setFailedThumbs((prev) =>
                                prev[thumbId] ? prev : { ...prev, [thumbId]: true },
                              );
                            }
                          }}
                        />
                      ) : (
                        <div className="tl-placeholder" aria-hidden="true" />
                      )}
                      <div className="tl-scrim" aria-hidden="true" />
                    </div>

                    <div className="tl-clip-top">
                      <span className="tl-idx">{String(idx + 1).padStart(2, '0')}</span>
                      <span className="tl-name">{clip.name}</span>
                      {clip.locked && (
                        <span className="tl-lock-mark" aria-hidden="true">
                          <Lock size={9.5} />
                        </span>
                      )}
                    </div>

                    <div className="tl-clip-bot">
                      <span className={`tl-state tl-s-${state.kind}`}>
                        <StateIcon kind={state.kind} />
                        <span>{state.label}</span>
                      </span>
                      <span className="tl-dur">{fmtSeconds(clip.frames)}</span>
                    </div>

                    {state.kind === 'running' && (
                      <div className="tl-progress" aria-hidden="true">
                        <div className="tl-progress-fill" style={{ width: `${state.progress ?? 0}%` }} />
                      </div>
                    )}

                    {playheadPct !== null && (
                      <div className="tl-playhead" style={{ left: `${playheadPct}%` }} aria-hidden="true" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
