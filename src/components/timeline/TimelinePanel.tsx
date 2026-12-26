'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Box,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Flag,
  Globe,
  Lock,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  Sun,
  Type,
  Unlock,
  X,
} from 'lucide-react';
import {
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
} from '@/lib/scene/schema';
import { useSceneStore } from '@/store/useSceneStore';

const KEYFRAME_MATCH_EPSILON = 0.05;
const DRAG_THRESHOLD_PX = 3;

interface DragSession {
  pointerId: number;
  startX: number;
  rectLeft: number;
  rectWidth: number;
  moved: boolean;
  previewT: number | null;
}

function clientXToTime(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  duration: number,
): number {
  if (rectWidth <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, (clientX - rectLeft) / rectWidth));
  return Number((ratio * duration).toFixed(3));
}

function formatTimecode(seconds: number): string {
  const fixed = Math.max(0, seconds).toFixed(2);
  const [whole, frac] = fixed.split('.');
  return `${whole.padStart(2, '0')}.${frac}s`;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

interface LockButtonProps {
  locked: boolean;
  onClick: () => void;
  title: string;
}

function LockButton({ locked, onClick, title }: LockButtonProps) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={title}
      aria-label={title}
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors ${
        locked
          ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
          : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200'
      }`}
    >
      {locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
    </button>
  );
}

interface VisibilityButtonProps {
  visible: boolean;
  locked: boolean;
  onClick: () => void;
  title: string;
}

function VisibilityButton({ visible, locked, onClick, title }: VisibilityButtonProps) {
  return (
    <button
      type="button"
      disabled={locked}
      onClick={(e) => {
        e.stopPropagation();
        if (!locked) onClick();
      }}
      title={locked ? `${title} (Locked)` : title}
      aria-label={title}
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors ${
        locked
          ? 'cursor-not-allowed text-zinc-600 opacity-45'
          : visible
            ? 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100'
            : 'text-zinc-600 hover:bg-zinc-800 hover:text-zinc-300'
      }`}
    >
      {visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
    </button>
  );
}

interface KeyframeDiamondProps {
  t: number;
  duration: number;
  isAtPlayhead: boolean;
  variant: 'camera' | 'object';
  locked: boolean;
  canDelete: boolean;
  label: string;
  onSelectAndJump: () => void;
  onMoveTime: (newT: number) => void;
  onDelete: () => void;
}

function KeyframeDiamond({
  t,
  duration,
  isAtPlayhead,
  variant,
  locked,
  canDelete,
  label,
  onSelectAndJump,
  onMoveTime,
  onDelete,
}: KeyframeDiamondProps) {
  const dragRef = useRef<DragSession | null>(null);
  const justDraggedRef = useRef(false);
  const [dragPreviewT, setDragPreviewT] = useState<number | null>(null);

  const isDragging = dragPreviewT !== null;
  const displayT = dragPreviewT ?? t;
  const leftPct = clampPct((displayT / duration) * 100);
  const colorClasses =
    variant === 'camera'
      ? isAtPlayhead || isDragging
        ? 'bg-cyan-300 border-white shadow-[0_0_8px_rgba(34,211,238,0.85)]'
        : 'bg-cyan-400 border-cyan-200/80 hover:bg-cyan-300'
      : isAtPlayhead || isDragging
        ? 'bg-rose-300 border-white shadow-[0_0_8px_rgba(244,114,182,0.85)]'
        : 'bg-gradient-to-br from-rose-400 to-violet-500 border-rose-200/80 hover:from-rose-300 hover:to-violet-400';

  const tooltip = `${label} @ ${t.toFixed(2)}s${
    !locked ? ' (drag to re-time' : ' (locked'
  }${!locked && canDelete ? ', double-click to delete)' : ')'}`;

  const clearDrag = (el: HTMLButtonElement, pointerId: number) => {
    dragRef.current = null;
    setDragPreviewT(null);
    if (el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (locked || e.button !== 0) return;

    const laneEl = e.currentTarget.closest('[data-timeline-lane]');
    if (!(laneEl instanceof HTMLElement)) return;
    const rect = laneEl.getBoundingClientRect();
    if (rect.width <= 0) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      rectLeft: rect.left,
      rectWidth: rect.width,
      moved: false,
      previewT: null,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    if (!drag.moved && Math.abs(e.clientX - drag.startX) <= DRAG_THRESHOLD_PX) {
      return;
    }

    drag.moved = true;
    const nextT = clientXToTime(e.clientX, drag.rectLeft, drag.rectWidth, duration);
    drag.previewT = nextT;
    setDragPreviewT(nextT);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const shouldCommit = drag.moved && drag.previewT !== null;
    const committedT = drag.previewT;
    clearDrag(e.currentTarget, e.pointerId);

    if (shouldCommit && committedT !== null) {
      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 0);
      onMoveTime(committedT);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    clearDrag(e.currentTarget, e.pointerId);
  };

  return (
    <div
      className={`group/kf absolute top-1/2 -translate-x-1/2 -translate-y-1/2 ${
        isDragging ? 'z-30' : 'z-10'
      }`}
      style={{ left: `${leftPct}%` }}
    >
      {isDragging && dragPreviewT !== null && (
        <span
          className={`pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 rounded border bg-zinc-950/95 px-1.5 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap shadow-lg ${
            variant === 'camera'
              ? 'border-cyan-500/60 text-cyan-200'
              : 'border-rose-400/60 text-rose-200'
          }`}
        >
          {dragPreviewT.toFixed(2)}s
        </span>
      )}
      <button
        type="button"
        title={tooltip}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onClick={(e) => {
          e.stopPropagation();
          if (justDraggedRef.current) {
            justDraggedRef.current = false;
            return;
          }
          onSelectAndJump();
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (!locked && canDelete) {
            onDelete();
          }
        }}
        className={`flex h-4 w-4 items-center justify-center focus:outline-none ${
          locked ? 'cursor-not-allowed opacity-55' : isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <span
          className={`block h-2.5 w-2.5 rotate-45 border transition-transform ${
            isDragging ? 'scale-125' : 'group-hover/kf:scale-125'
          } ${colorClasses}`}
        />
      </button>
      {!locked && canDelete && !isDragging && (
        <button
          type="button"
          title={`Delete keyframe @ ${t.toFixed(2)}s`}
          aria-label={`Delete keyframe at ${t.toFixed(2)} seconds`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="absolute -top-2 -right-2 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-zinc-600 bg-zinc-900 text-zinc-200 opacity-0 shadow transition-opacity group-hover/kf:opacity-100 hover:border-rose-400 hover:bg-rose-600 hover:text-white"
        >
          <X className="h-2 w-2" />
        </button>
      )}
    </div>
  );
}

interface BeatMarkerFlagProps {
  t: number;
  label: string;
  notes?: string;
  duration: number;
  isSelected: boolean;
  onSelectAndJump: () => void;
  onMoveTime: (newT: number) => void;
}

function BeatMarkerFlag({
  t,
  label,
  notes,
  duration,
  isSelected,
  onSelectAndJump,
  onMoveTime,
}: BeatMarkerFlagProps) {
  const dragRef = useRef<DragSession | null>(null);
  const justDraggedRef = useRef(false);
  const [dragPreviewT, setDragPreviewT] = useState<number | null>(null);

  const isDragging = dragPreviewT !== null;
  const displayT = dragPreviewT ?? t;
  const beatPct = clampPct((displayT / duration) * 100);

  const clearDrag = (el: HTMLButtonElement, pointerId: number) => {
    dragRef.current = null;
    setDragPreviewT(null);
    if (el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (e.button !== 0) return;

    const rulerEl = e.currentTarget.closest('[data-timeline-ruler]');
    if (!(rulerEl instanceof HTMLElement)) return;
    const rect = rulerEl.getBoundingClientRect();
    if (rect.width <= 0) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      rectLeft: rect.left,
      rectWidth: rect.width,
      moved: false,
      previewT: null,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    if (!drag.moved && Math.abs(e.clientX - drag.startX) <= DRAG_THRESHOLD_PX) {
      return;
    }

    drag.moved = true;
    const nextT = clientXToTime(e.clientX, drag.rectLeft, drag.rectWidth, duration);
    drag.previewT = nextT;
    setDragPreviewT(nextT);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const shouldCommit = drag.moved && drag.previewT !== null;
    const committedT = drag.previewT;
    clearDrag(e.currentTarget, e.pointerId);

    if (shouldCommit && committedT !== null) {
      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 0);
      onMoveTime(committedT);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    clearDrag(e.currentTarget, e.pointerId);
  };

  return (
    <button
      type="button"
      title={`${label} (${t.toFixed(2)}s)${notes ? ` — ${notes}` : ''} (drag to re-time)`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClick={(e) => {
        e.stopPropagation();
        if (justDraggedRef.current) {
          justDraggedRef.current = false;
          return;
        }
        onSelectAndJump();
      }}
      style={{ left: `${beatPct}%` }}
      className={`absolute top-0.5 flex h-5 -translate-x-1/2 items-center gap-0.5 rounded px-1 text-[10px] font-medium transition-colors ${
        isDragging
          ? 'z-30 cursor-grabbing bg-amber-400 text-zinc-950 ring-1 ring-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.7)]'
          : isSelected
            ? 'z-20 cursor-grab bg-amber-400 text-zinc-950 ring-1 ring-amber-200 shadow-[0_0_10px_rgba(251,191,36,0.55)]'
            : 'z-20 cursor-grab border border-amber-500/45 bg-amber-500/20 text-amber-300 hover:bg-amber-500/35 hover:text-amber-100'
      }`}
    >
      <Flag className="h-2.5 w-2.5 shrink-0 fill-current" />
      <span className="max-w-[64px] truncate leading-none">{label}</span>
      {isDragging && dragPreviewT !== null && (
        <span className="pointer-events-none absolute top-full left-1/2 mt-1 -translate-x-1/2 rounded border border-amber-400/60 bg-zinc-950/95 px-1.5 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap text-amber-200 shadow-lg">
          {dragPreviewT.toFixed(2)}s
        </span>
      )}
    </button>
  );
}

export function TimelinePanel() {
  const scene = useSceneStore((s) => s.scene);
  const currentTime = useSceneStore((s) => s.currentTime);
  const isPlaying = useSceneStore((s) => s.isPlaying);
  const loop = useSceneStore((s) => s.loop);
  const selection = useSceneStore((s) => s.selection);

  const setCurrentTime = useSceneStore((s) => s.setCurrentTime);
  const togglePlay = useSceneStore((s) => s.togglePlay);
  const toggleLoop = useSceneStore((s) => s.toggleLoop);
  const setSelection = useSceneStore((s) => s.setSelection);
  const jumpToBeat = useSceneStore((s) => s.jumpToBeat);

  const toggleCameraLock = useSceneStore((s) => s.toggleCameraLock);
  const toggleEnvironmentLock = useSceneStore((s) => s.toggleEnvironmentLock);
  const toggleTrackLock = useSceneStore((s) => s.toggleTrackLock);
  const toggleEntityLock = useSceneStore((s) => s.toggleEntityLock);

  const upsertCameraKeyframeAt = useSceneStore((s) => s.upsertCameraKeyframeAt);
  const deleteCameraKeyframeAt = useSceneStore((s) => s.deleteCameraKeyframeAt);
  const moveCameraKeyframeTime = useSceneStore((s) => s.moveCameraKeyframeTime);
  const upsertObjectKeyframeAt = useSceneStore((s) => s.upsertObjectKeyframeAt);
  const deleteObjectKeyframeAt = useSceneStore((s) => s.deleteObjectKeyframeAt);
  const moveObjectKeyframeTime = useSceneStore((s) => s.moveObjectKeyframeTime);
  const updateObjectProps = useSceneStore((s) => s.updateObjectProps);
  const updateLight = useSceneStore((s) => s.updateLight);
  const addBeat = useSceneStore((s) => s.addBeat);
  const moveBeatTime = useSceneStore((s) => s.moveBeatTime);

  const [objectsExpanded, setObjectsExpanded] = useState(true);
  const [lightsExpanded, setLightsExpanded] = useState(false);

  const rulerRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);

  const duration = Math.max(0.1, scene.meta.duration);
  const playheadPct = clampPct((currentTime / duration) * 100);

  const cameraLocked = isCameraLocked(scene.locks);
  const envLocked = isEnvironmentLocked(scene.locks);
  const objectsTrackLocked = scene.locks.objects.all;
  const lightsTrackLocked = scene.locks.lights.all;
  const overlaysTrackLocked = scene.locks.overlays.all;

  const selectedObject = useMemo(() => {
    if (selection?.kind !== 'object') return null;
    return scene.objects.find((o) => o.id === selection.id) ?? null;
  }, [selection, scene.objects]);

  const addKeyframeState = useMemo(() => {
    if (selectedObject) {
      const locked = isObjectLocked(scene.locks, selectedObject.id);
      return {
        mode: 'object' as const,
        objectId: selectedObject.id,
        locked,
        tooltip: locked
          ? `Object "${selectedObject.name}" is locked`
          : `Add/update keyframe for "${selectedObject.name}" @ ${currentTime.toFixed(2)}s`,
      };
    }
    return {
      mode: 'camera' as const,
      objectId: null,
      locked: cameraLocked,
      tooltip: cameraLocked
        ? 'Camera track is locked'
        : `Add/update camera keyframe @ ${currentTime.toFixed(2)}s`,
    };
  }, [selectedObject, scene.locks, cameraLocked, currentTime]);

  const handleAddKeyframe = () => {
    if (addKeyframeState.locked) return;
    if (addKeyframeState.mode === 'object' && addKeyframeState.objectId) {
      upsertObjectKeyframeAt(addKeyframeState.objectId, currentTime);
    } else {
      upsertCameraKeyframeAt(currentTime);
    }
  };

  const scrubToClientX = useCallback(
    (clientX: number) => {
      const el = rulerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      setCurrentTime(Number((ratio * duration).toFixed(3)));
    },
    [duration, setCurrentTime],
  );

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    isScrubbingRef.current = true;
    scrubToClientX(e.clientX);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    scrubToClientX(e.clientX);
  };

  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const ticks = useMemo(() => {
    const minorStep = duration <= 20 ? 0.5 : 1;
    const majorEvery = duration <= 20 ? 1 : duration <= 40 ? 2 : 5;
    const count = Math.floor(duration / minorStep + 1e-6);
    const items: Array<{ t: number; pct: number; isMajor: boolean; label?: string }> = [];

    for (let i = 0; i <= count; i++) {
      const t = Number((i * minorStep).toFixed(3));
      const isMajor = Math.abs(t % majorEvery) < 1e-4 || Math.abs((t % majorEvery) - majorEvery) < 1e-4;
      items.push({
        t,
        pct: clampPct((t / duration) * 100),
        isMajor,
        label: isMajor ? `${Math.round(t)}s` : undefined,
      });
    }
    return items;
  }, [duration]);

  const sortedBeats = useMemo(
    () => [...scene.beats].sort((a, b) => a.t - b.t),
    [scene.beats],
  );

  return (
    <section
      aria-label="Multi-Track Beat Timeline"
      className="flex h-full w-full flex-col overflow-hidden border-t border-zinc-800/90 bg-[#0d0d11] text-zinc-200 select-none"
    >
      {/* Transport Header */}
      <div className="flex h-[38px] shrink-0 items-center justify-between gap-3 border-b border-zinc-800/90 bg-[#121218] px-3">
        {/* Left: Transport Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCurrentTime(0)}
            title="Jump to Start (0.00s)"
            aria-label="Jump to Start"
            className="flex h-7 w-7 items-center justify-center rounded border border-zinc-800 bg-zinc-900/80 text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-white"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => jumpToBeat('prev')}
            disabled={scene.beats.length === 0}
            title="Previous Beat"
            aria-label="Previous Beat"
            className="flex h-7 w-7 items-center justify-center rounded border border-zinc-800 bg-zinc-900/80 text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            title="Space"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="flex h-7 w-8 items-center justify-center rounded bg-cyan-500 text-zinc-950 shadow-[0_0_12px_rgba(6,182,212,0.3)] transition-colors hover:bg-cyan-400"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[0.5px] fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => jumpToBeat('next')}
            disabled={scene.beats.length === 0}
            title="Next Beat"
            aria-label="Next Beat"
            className="flex h-7 w-7 items-center justify-center rounded border border-zinc-800 bg-zinc-900/80 text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleLoop}
            title={loop ? 'Loop Enabled' : 'Loop Disabled'}
            aria-label="Toggle Loop"
            aria-pressed={loop}
            className={`flex h-7 w-7 items-center justify-center rounded border transition-colors ${
              loop
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25'
                : 'border-zinc-800 bg-zinc-900/80 text-zinc-500 hover:border-zinc-700 hover:text-zinc-200'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>

          <div className="mx-1.5 h-4 w-px bg-zinc-800" />

          {/* Timecode & FPS */}
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs tracking-tight text-zinc-100 tabular-nums">
              {formatTimecode(currentTime)}{' '}
              <span className="text-zinc-500">/ {formatTimecode(duration)}</span>
            </span>
            <span className="rounded border border-zinc-800 bg-zinc-900/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-400">
              {scene.meta.fps} fps
            </span>
          </div>
        </div>

        {/* Right: Quick Authoring Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleAddKeyframe}
            disabled={addKeyframeState.locked}
            title={addKeyframeState.tooltip}
            className="flex h-7 items-center gap-1 rounded border border-zinc-700/80 bg-zinc-900 px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-cyan-500/50 hover:bg-zinc-800 hover:text-cyan-300 disabled:cursor-not-allowed disabled:border-zinc-800 disabled:text-zinc-600 disabled:hover:bg-zinc-900"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Keyframe</span>
          </button>

          <button
            type="button"
            onClick={() => addBeat(currentTime)}
            title={`Add Beat Marker @ ${currentTime.toFixed(2)}s`}
            className="flex h-7 items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-300 transition-colors hover:border-amber-400/50 hover:bg-amber-500/20"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Beat</span>
          </button>
        </div>
      </div>

      {/* Split Scrollable Layout */}
      <div className="flex flex-1 overflow-auto">
        {/* Left Sticky Track Header Column */}
        <div className="sticky left-0 z-30 flex w-[216px] shrink-0 flex-col border-r border-zinc-800 bg-[#111116]">
          {/* Sticky Top-Left Corner */}
          <div className="sticky top-0 z-40 flex h-7 shrink-0 items-center justify-between border-b border-zinc-800 bg-[#111116] px-2.5 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">
            <span>Tracks</span>
            <span>{scene.beats.length} beats</span>
          </div>

          {/* 1. Camera Header */}
          <div
            onClick={() => setSelection({ kind: 'camera' })}
            className={`flex h-8 shrink-0 cursor-pointer items-center justify-between gap-2 border-b border-zinc-800/70 px-2.5 transition-colors ${
              selection?.kind === 'camera'
                ? 'bg-cyan-500/10 text-cyan-200'
                : cameraLocked
                  ? 'bg-amber-500/[0.04] text-zinc-300 hover:bg-amber-500/[0.08]'
                  : 'text-zinc-300 hover:bg-zinc-800/40'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Camera className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span className="truncate text-xs font-medium">Camera</span>
            </div>
            <LockButton
              locked={cameraLocked}
              onClick={toggleCameraLock}
              title={cameraLocked ? 'Unlock Camera track' : 'Lock Camera track'}
            />
          </div>

          {/* 2. Environment Header */}
          <div
            onClick={() => setSelection({ kind: 'environment' })}
            className={`flex h-8 shrink-0 cursor-pointer items-center justify-between gap-2 border-b border-zinc-800/70 px-2.5 transition-colors ${
              selection?.kind === 'environment'
                ? 'bg-slate-500/15 text-zinc-100'
                : envLocked
                  ? 'bg-amber-500/[0.04] text-zinc-300 hover:bg-amber-500/[0.08]'
                  : 'text-zinc-300 hover:bg-zinc-800/40'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="truncate text-xs font-medium">Environment</span>
            </div>
            <LockButton
              locked={envLocked}
              onClick={toggleEnvironmentLock}
              title={envLocked ? 'Unlock Environment track' : 'Lock Environment track'}
            />
          </div>

          {/* 3. Objects Group Header */}
          <div
            onClick={() => setObjectsExpanded((v) => !v)}
            className={`flex h-8 shrink-0 cursor-pointer items-center justify-between gap-2 border-b border-zinc-800/70 px-2 transition-colors ${
              objectsTrackLocked
                ? 'bg-amber-500/[0.05] text-zinc-200 hover:bg-amber-500/[0.09]'
                : 'text-zinc-200 hover:bg-zinc-800/40'
            }`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {objectsExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              )}
              <Box className="h-3.5 w-3.5 shrink-0 text-violet-400" />
              <span className="truncate text-xs font-medium">Objects</span>
              <span className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-400">
                {scene.objects.length}
              </span>
            </div>
            <LockButton
              locked={objectsTrackLocked}
              onClick={() => toggleTrackLock('objects')}
              title={objectsTrackLocked ? 'Unlock all Objects' : 'Lock all Objects'}
            />
          </div>

          {/* Objects Sub-Rows */}
          {objectsExpanded &&
            scene.objects.map((obj) => {
              const locked = isObjectLocked(scene.locks, obj.id);
              const isSelected = selection?.kind === 'object' && selection.id === obj.id;
              return (
                <div
                  key={obj.id}
                  onClick={() => setSelection({ kind: 'object', id: obj.id })}
                  className={`flex h-7 shrink-0 cursor-pointer items-center justify-between gap-1.5 border-b border-zinc-800/50 pr-2.5 pl-6 transition-colors ${
                    locked
                      ? isSelected
                        ? 'bg-amber-500/15 text-amber-200'
                        : 'bg-amber-500/[0.06] text-zinc-300 hover:bg-amber-500/10'
                      : isSelected
                        ? 'bg-violet-500/15 text-violet-100'
                        : 'text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-200'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full ring-1 ring-white/20"
                      style={{ backgroundColor: obj.color }}
                    />
                    <span className={`truncate text-[11px] ${!obj.visible ? 'opacity-45' : ''}`}>
                      {obj.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <VisibilityButton
                      visible={obj.visible}
                      locked={locked}
                      onClick={() => updateObjectProps(obj.id, { visible: !obj.visible })}
                      title={obj.visible ? `Hide ${obj.name}` : `Show ${obj.name}`}
                    />
                    <LockButton
                      locked={locked}
                      onClick={() => toggleEntityLock('objects', obj.id)}
                      title={
                        objectsTrackLocked
                          ? `Locked by Objects track (click to toggle "${obj.name}" lock)`
                          : locked
                            ? `Unlock ${obj.name}`
                            : `Lock ${obj.name}`
                      }
                    />
                  </div>
                </div>
              );
            })}

          {/* 4. Lights Group Header */}
          <div
            onClick={() => setLightsExpanded((v) => !v)}
            className={`flex h-8 shrink-0 cursor-pointer items-center justify-between gap-2 border-b border-zinc-800/70 px-2 transition-colors ${
              lightsTrackLocked
                ? 'bg-amber-500/[0.05] text-zinc-200 hover:bg-amber-500/[0.09]'
                : 'text-zinc-200 hover:bg-zinc-800/40'
            }`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {lightsExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
              )}
              <Sun className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="truncate text-xs font-medium">Lights</span>
              <span className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-400">
                {scene.lights.length}
              </span>
            </div>
            <LockButton
              locked={lightsTrackLocked}
              onClick={() => toggleTrackLock('lights')}
              title={lightsTrackLocked ? 'Unlock all Lights' : 'Lock all Lights'}
            />
          </div>

          {/* Lights Sub-Rows */}
          {lightsExpanded &&
            scene.lights.map((light) => {
              const locked = isLightLocked(scene.locks, light.id);
              const isSelected = selection?.kind === 'light' && selection.id === light.id;
              return (
                <div
                  key={light.id}
                  onClick={() => setSelection({ kind: 'light', id: light.id })}
                  className={`flex h-7 shrink-0 cursor-pointer items-center justify-between gap-1.5 border-b border-zinc-800/50 pr-2.5 pl-6 transition-colors ${
                    locked
                      ? isSelected
                        ? 'bg-amber-500/15 text-amber-200'
                        : 'bg-amber-500/[0.06] text-zinc-300 hover:bg-amber-500/10'
                      : isSelected
                        ? 'bg-amber-400/10 text-amber-100'
                        : 'text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-200'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full ring-1 ring-white/25"
                      style={{ backgroundColor: light.color }}
                    />
                    <span className={`truncate text-[11px] ${!light.visible ? 'opacity-45' : ''}`}>
                      {light.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <VisibilityButton
                      visible={light.visible}
                      locked={locked}
                      onClick={() => updateLight(light.id, { visible: !light.visible })}
                      title={light.visible ? `Mute ${light.name}` : `Enable ${light.name}`}
                    />
                    <LockButton
                      locked={locked}
                      onClick={() => toggleEntityLock('lights', light.id)}
                      title={
                        lightsTrackLocked
                          ? `Locked by Lights track (click to toggle "${light.name}" lock)`
                          : locked
                            ? `Unlock ${light.name}`
                            : `Lock ${light.name}`
                      }
                    />
                  </div>
                </div>
              );
            })}

          {/* 5. Overlays Header */}
          <div
            className={`flex h-8 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/70 px-2.5 ${
              overlaysTrackLocked
                ? 'bg-amber-500/[0.05] text-zinc-200'
                : 'text-zinc-300'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Type className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate text-xs font-medium">Overlays</span>
              <span className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-400">
                {scene.overlays.length}
              </span>
            </div>
            <LockButton
              locked={overlaysTrackLocked}
              onClick={() => toggleTrackLock('overlays')}
              title={overlaysTrackLocked ? 'Unlock all Overlays' : 'Lock all Overlays'}
            />
          </div>
        </div>

        {/* Right Interactive Timeline Track Area */}
        <div className="relative flex min-w-[640px] flex-1 flex-col bg-[#0d0d11]">
          {/* Subtle Background Vertical Grid Lines */}
          <div className="pointer-events-none absolute inset-0 z-0">
            {ticks.map((tick) => (
              <div
                key={`grid-${tick.t}`}
                className={`absolute top-7 bottom-0 w-px ${
                  tick.isMajor ? 'bg-zinc-800/50' : 'bg-zinc-800/20'
                }`}
                style={{ left: `${tick.pct}%` }}
              />
            ))}
          </div>

          {/* Sticky Ruler & Beat Markers */}
          <div
            ref={rulerRef}
            data-timeline-ruler="true"
            onPointerDown={handleRulerPointerDown}
            onPointerMove={handleRulerPointerMove}
            onPointerUp={handleRulerPointerUp}
            onPointerCancel={handleRulerPointerUp}
            className="sticky top-0 z-20 h-7 shrink-0 cursor-ew-resize border-b border-zinc-800 bg-[#101015]/95 backdrop-blur-sm"
          >
            {/* Tick Marks */}
            {ticks.map((tick) => (
              <div
                key={`tick-${tick.t}`}
                className="pointer-events-none absolute bottom-0 flex flex-col items-start"
                style={{ left: `${tick.pct}%` }}
              >
                {tick.label !== undefined && (
                  <span
                    className={`mb-0.5 font-mono text-[10px] leading-none text-zinc-400 ${
                      tick.pct > 96 ? '-translate-x-full pr-1' : 'pl-1'
                    }`}
                  >
                    {tick.label}
                  </span>
                )}
                <div
                  className={`w-px ${
                    tick.isMajor ? 'h-2.5 bg-zinc-500' : 'h-1.5 bg-zinc-700'
                  }`}
                />
              </div>
            ))}

            {/* Golden Beat Marker Flags */}
            {sortedBeats.map((beat) => (
              <BeatMarkerFlag
                key={beat.id}
                t={beat.t}
                label={beat.label}
                notes={beat.notes}
                duration={duration}
                isSelected={selection?.kind === 'beat' && selection.id === beat.id}
                onSelectAndJump={() => {
                  setSelection({ kind: 'beat', id: beat.id });
                  setCurrentTime(beat.t);
                }}
                onMoveTime={(newT) => moveBeatTime(beat.id, newT)}
              />
            ))}

            {/* Sticky Playhead Cap in Ruler */}
            <div
              className="pointer-events-none absolute top-0 z-[25] -translate-x-1/2"
              style={{ left: `${playheadPct}%` }}
            >
              <div className="h-2.5 w-2.5 rotate-45 -translate-y-1 bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.9)]" />
            </div>
          </div>

          {/* 1. Camera Lane */}
          <div
            data-timeline-lane="true"
            onClick={() => setSelection({ kind: 'camera' })}
            className={`relative h-8 shrink-0 border-b border-zinc-800/70 ${
              cameraLocked
                ? 'bg-amber-500/[0.04]'
                : selection?.kind === 'camera'
                  ? 'bg-cyan-500/[0.05]'
                  : ''
            }`}
          >
            {/* Track span line */}
            {scene.camera.keyframes.length > 1 && (
              <div
                className="pointer-events-none absolute top-1/2 h-px -translate-y-1/2 bg-cyan-500/30"
                style={{
                  left: `${clampPct((Math.min(...scene.camera.keyframes.map((k) => k.t)) / duration) * 100)}%`,
                  width: `${clampPct(
                    ((Math.max(...scene.camera.keyframes.map((k) => k.t)) -
                      Math.min(...scene.camera.keyframes.map((k) => k.t))) /
                      duration) *
                      100,
                  )}%`,
                }}
              />
            )}
            {scene.camera.keyframes.map((kf, idx) => (
              <KeyframeDiamond
                key={`cam-kf-${idx}-${kf.t}`}
                t={kf.t}
                duration={duration}
                isAtPlayhead={Math.abs(kf.t - currentTime) <= KEYFRAME_MATCH_EPSILON}
                variant="camera"
                locked={cameraLocked}
                canDelete={scene.camera.keyframes.length > 1}
                label="Camera Keyframe"
                onSelectAndJump={() => {
                  setSelection({ kind: 'camera' });
                  setCurrentTime(kf.t);
                }}
                onMoveTime={(newT) => moveCameraKeyframeTime(kf.t, newT)}
                onDelete={() => deleteCameraKeyframeAt(kf.t)}
              />
            ))}
          </div>

          {/* 2. Environment Lane */}
          <div
            onClick={() => setSelection({ kind: 'environment' })}
            className={`relative flex h-8 shrink-0 items-center border-b border-zinc-800/70 px-1 ${
              envLocked ? 'bg-amber-500/[0.04]' : ''
            }`}
          >
            <div
              className={`flex h-4 w-full cursor-pointer items-center rounded border px-2 text-[10px] transition-colors ${
                selection?.kind === 'environment'
                  ? 'border-slate-400/50 bg-slate-600/30 text-slate-200'
                  : 'border-slate-700/60 bg-slate-800/45 text-slate-400 hover:border-slate-600'
              }`}
            >
              <span className="truncate">
                Ambient {scene.environment.ambientIntensity.toFixed(1)} ·{' '}
                {scene.environment.fog.enabled ? 'Fog On' : 'No Fog'}
              </span>
            </div>
          </div>

          {/* 3. Objects Group Summary Lane */}
          <div
            className={`relative flex h-8 shrink-0 items-center border-b border-zinc-800/70 ${
              objectsTrackLocked ? 'bg-amber-500/[0.04]' : 'bg-zinc-900/20'
            }`}
          >
            <div className="pointer-events-none px-2 text-[10px] text-zinc-600">
              {objectsExpanded ? '' : `${scene.objects.length} object tracks`}
            </div>
          </div>

          {/* Objects Sub-Lanes */}
          {objectsExpanded &&
            scene.objects.map((obj) => {
              const locked = isObjectLocked(scene.locks, obj.id);
              const isSelected = selection?.kind === 'object' && selection.id === obj.id;
              const times = obj.keyframes.map((k) => k.t);
              const minT = times.length > 0 ? Math.min(...times) : 0;
              const maxT = times.length > 0 ? Math.max(...times) : 0;

              return (
                <div
                  key={`lane-${obj.id}`}
                  data-timeline-lane="true"
                  onClick={() => setSelection({ kind: 'object', id: obj.id })}
                  className={`relative h-7 shrink-0 border-b border-zinc-800/50 ${
                    locked
                      ? 'bg-amber-500/[0.06]'
                      : isSelected
                        ? 'bg-violet-500/[0.06]'
                        : ''
                  }`}
                >
                  {obj.keyframes.length > 1 && (
                    <div
                      className="pointer-events-none absolute top-1/2 h-px -translate-y-1/2 bg-violet-400/35"
                      style={{
                        left: `${clampPct((minT / duration) * 100)}%`,
                        width: `${clampPct(((maxT - minT) / duration) * 100)}%`,
                      }}
                    />
                  )}
                  {obj.keyframes.map((kf, idx) => (
                    <KeyframeDiamond
                      key={`${obj.id}-kf-${idx}-${kf.t}`}
                      t={kf.t}
                      duration={duration}
                      isAtPlayhead={Math.abs(kf.t - currentTime) <= KEYFRAME_MATCH_EPSILON}
                      variant="object"
                      locked={locked}
                      canDelete={obj.keyframes.length > 1}
                      label={obj.name}
                      onSelectAndJump={() => {
                        setSelection({ kind: 'object', id: obj.id });
                        setCurrentTime(kf.t);
                      }}
                      onMoveTime={(newT) => moveObjectKeyframeTime(obj.id, kf.t, newT)}
                      onDelete={() => deleteObjectKeyframeAt(obj.id, kf.t)}
                    />
                  ))}
                </div>
              );
            })}

          {/* 4. Lights Group Summary Lane */}
          <div
            className={`relative flex h-8 shrink-0 items-center border-b border-zinc-800/70 ${
              lightsTrackLocked ? 'bg-amber-500/[0.04]' : 'bg-zinc-900/20'
            }`}
          >
            <div className="pointer-events-none px-2 text-[10px] text-zinc-600">
              {lightsExpanded ? '' : `${scene.lights.length} lights`}
            </div>
          </div>

          {/* Lights Sub-Lanes */}
          {lightsExpanded &&
            scene.lights.map((light) => {
              const locked = isLightLocked(scene.locks, light.id);
              const isSelected = selection?.kind === 'light' && selection.id === light.id;
              return (
                <div
                  key={`lane-${light.id}`}
                  onClick={() => setSelection({ kind: 'light', id: light.id })}
                  className={`relative flex h-7 shrink-0 cursor-pointer items-center border-b border-zinc-800/50 px-1 ${
                    locked
                      ? 'bg-amber-500/[0.06]'
                      : isSelected
                        ? 'bg-amber-400/[0.06]'
                        : ''
                  }`}
                >
                  <div
                    className={`flex h-3.5 w-full items-center rounded border px-2 text-[10px] ${
                      !light.visible ? 'opacity-35' : ''
                    } ${
                      isSelected
                        ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                        : 'border-zinc-700/60 bg-zinc-800/45 text-zinc-400'
                    }`}
                  >
                    <span className="truncate">
                      {light.type} · intensity {light.intensity.toFixed(1)}
                    </span>
                  </div>
                </div>
              );
            })}

          {/* 5. Overlays Lane (Compact Inline Pills) */}
          <div
            className={`relative h-8 shrink-0 border-b border-zinc-800/70 ${
              overlaysTrackLocked ? 'bg-amber-500/[0.04]' : ''
            }`}
          >
            {scene.overlays.map((overlay) => {
              const startClamped = Math.max(0, Math.min(duration, overlay.start));
              const endClamped = Math.max(startClamped + 0.08, Math.min(duration, overlay.end));
              const leftPct = clampPct((startClamped / duration) * 100);
              const widthPct = Math.max(
                1.5,
                clampPct(((endClamped - startClamped) / duration) * 100),
              );
              const locked = isOverlayLocked(scene.locks, overlay.id);
              const isSelected = selection?.kind === 'overlay' && selection.id === overlay.id;

              return (
                <button
                  key={overlay.id}
                  type="button"
                  title={`${overlay.text} (${overlay.start.toFixed(2)}s – ${overlay.end.toFixed(
                    2,
                  )}s)${locked ? ' [Locked]' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelection({ kind: 'overlay', id: overlay.id });
                    setCurrentTime(overlay.start);
                  }}
                  style={{
                    left: `${leftPct}%`,
                    width: `${Math.min(100 - leftPct, widthPct)}%`,
                  }}
                  className={`absolute top-1.5 flex h-5 items-center gap-1 rounded-full border px-2 text-left text-[10px] font-medium transition-colors ${
                    locked
                      ? isSelected
                        ? 'border-amber-400 bg-amber-500/25 text-amber-100'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                      : isSelected
                        ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-[0_0_8px_rgba(52,211,153,0.3)]'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:border-emerald-400/70 hover:bg-emerald-500/25'
                  }`}
                >
                  {locked && <Lock className="h-2.5 w-2.5 shrink-0 text-amber-400" />}
                  <span className="truncate">{overlay.text || overlay.id}</span>
                </button>
              );
            })}
          </div>

          {/* Vertical Cyan Playhead Line spanning Ruler and All Lanes */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 z-[25] w-px bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.65)]"
            style={{ left: `${playheadPct}%` }}
          />
        </div>
      </div>
    </section>
  );
}

export default TimelinePanel;
