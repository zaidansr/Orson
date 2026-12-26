'use client';

import React, { useMemo } from 'react';
import { Film, Frame, Grid3x3, Lock, Maximize2, Move, RotateCw } from 'lucide-react';
import {
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
} from '@/lib/scene/schema';
import { TransformMode, useSceneStore } from '@/store/useSceneStore';

const TRANSFORM_OPTIONS: ReadonlyArray<{
  mode: TransformMode;
  label: string;
  shortcut: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { mode: 'translate', label: 'Move', shortcut: 'W', Icon: Move },
  { mode: 'rotate', label: 'Rotate', shortcut: 'E', Icon: RotateCw },
  { mode: 'scale', label: 'Scale', shortcut: 'R', Icon: Maximize2 },
];

export function ViewportToolbar() {
  const scene = useSceneStore((s) => s.scene);
  const shots = useSceneStore((s) => s.shots);
  const activeShotId = useSceneStore((s) => s.activeShotId);
  const viewMode = useSceneStore((s) => s.viewMode);
  const transformMode = useSceneStore((s) => s.transformMode);
  const selection = useSceneStore((s) => s.selection);
  const showFramingGuides = useSceneStore((s) => s.showFramingGuides);
  const setViewMode = useSceneStore((s) => s.setViewMode);
  const setTransformMode = useSceneStore((s) => s.setTransformMode);
  const toggleFramingGuides = useSceneStore((s) => s.toggleFramingGuides);
  const updateEnvironment = useSceneStore((s) => s.updateEnvironment);

  const envLocked = isEnvironmentLocked(scene.locks);
  const gridVisible = scene.environment.gridVisible;
  const activeShotName = shots.find((s) => s.id === activeShotId)?.name ?? 'Shot';

  const selectionBadge = useMemo(() => {
    if (!selection) {
      return { name: 'None', locked: false };
    }
    switch (selection.kind) {
      case 'camera':
        return { name: 'Camera', locked: isCameraLocked(scene.locks) };
      case 'cameraTarget':
        return { name: 'Camera Target', locked: isCameraLocked(scene.locks) };
      case 'environment':
        return { name: 'Environment', locked: isEnvironmentLocked(scene.locks) };
      case 'object': {
        const obj = scene.objects.find((o) => o.id === selection.id);
        return {
          name: obj?.name ?? selection.id,
          locked: isObjectLocked(scene.locks, selection.id),
        };
      }
      case 'light': {
        const light = scene.lights.find((l) => l.id === selection.id);
        return {
          name: light?.name ?? selection.id,
          locked: isLightLocked(scene.locks, selection.id),
        };
      }
      case 'overlay': {
        const ov = scene.overlays.find((o) => o.id === selection.id);
        return {
          name: ov?.text ?? selection.id,
          locked: isOverlayLocked(scene.locks, selection.id),
        };
      }
      case 'beat': {
        const beat = scene.beats.find((b) => b.id === selection.id);
        return { name: beat?.label ?? selection.id, locked: false };
      }
    }
  }, [selection, scene]);

  return (
    <div className="pointer-events-auto absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 rounded-lg border border-zinc-700/60 bg-zinc-900/80 p-1 text-xs text-zinc-200 shadow-lg backdrop-blur">
      {/* Director / Stage segmented toggle */}
      <div className="flex items-center rounded-md bg-zinc-950/70 p-0.5">
        <button
          type="button"
          onClick={() => setViewMode('director')}
          className={`flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
            viewMode === 'director'
              ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
          title="Director View (V)"
        >
          <span>Director</span>
        </button>
        <button
          type="button"
          onClick={() => setViewMode('stage')}
          className={`flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
            viewMode === 'stage'
              ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/40'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
          title="Stage View (V)"
        >
          <span>Stage</span>
        </button>
        <span className="px-1.5 font-mono text-[10px] text-zinc-500">(V)</span>
      </div>

      <div className="h-4 w-px bg-zinc-700/70" />

      {/* Transform mode buttons */}
      <div className="flex items-center gap-0.5">
        {TRANSFORM_OPTIONS.map(({ mode, label, shortcut, Icon }) => {
          const active = transformMode === mode;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => setTransformMode(mode)}
              title={`${label} (${shortcut})`}
              className={`flex items-center gap-1 rounded px-2 py-1 transition ${
                active
                  ? 'bg-zinc-700/80 text-white ring-1 ring-zinc-500/60'
                  : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="hidden font-mono text-[10px] opacity-70 sm:inline">
                {shortcut}
              </span>
            </button>
          );
        })}
      </div>

      <div className="h-4 w-px bg-zinc-700/70" />

      {/* Grid toggle */}
      <button
        type="button"
        disabled={envLocked}
        onClick={() => updateEnvironment({ gridVisible: !gridVisible })}
        title={envLocked ? 'Environment is locked' : 'Toggle Grid'}
        className={`flex items-center gap-1 rounded px-2 py-1 transition ${
          envLocked
            ? 'cursor-not-allowed text-zinc-600'
            : gridVisible
              ? 'bg-zinc-700/70 text-cyan-300'
              : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200'
        }`}
      >
        <Grid3x3 className="h-3.5 w-3.5" />
        <span className="hidden text-[11px] sm:inline">Grid</span>
      </button>

      {/* Framing Guides toggle */}
      <button
        type="button"
        onClick={toggleFramingGuides}
        title="Toggle Rule-of-Thirds & Title-Safe guides"
        className={`flex items-center gap-1 rounded px-2 py-1 transition ${
          showFramingGuides
            ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/40'
            : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200'
        }`}
      >
        <Frame className="h-3.5 w-3.5" />
        <span className="hidden text-[11px] sm:inline">Guides</span>
      </button>

      <div className="h-4 w-px bg-zinc-700/70" />

      {/* Active Shot badge */}
      <div
        className="flex max-w-[140px] items-center gap-1 rounded bg-zinc-800/70 px-2 py-1 text-[11px] font-medium text-cyan-300/90"
        title={`Active Shot: ${activeShotName}`}
      >
        <Film className="h-3 w-3 shrink-0 text-cyan-400/80" />
        <span className="truncate">{activeShotName}</span>
      </div>

      <div className="h-4 w-px bg-zinc-700/70" />

      {/* Selected entity badge */}
      <div
        className={`flex max-w-[170px] items-center gap-1.5 rounded px-2 py-1 text-[11px] font-medium ${
          selectionBadge.locked
            ? 'border border-amber-500/35 bg-amber-500/10 text-amber-300'
            : 'bg-zinc-800/70 text-zinc-300'
        }`}
        title={
          selectionBadge.locked
            ? `${selectionBadge.name} (Locked)`
            : selectionBadge.name
        }
      >
        {selectionBadge.locked && <Lock className="h-3 w-3 shrink-0 text-amber-400" />}
        <span className="truncate">{selectionBadge.name}</span>
      </div>
    </div>
  );
}
