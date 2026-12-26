'use client';

import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  SceneGraph,
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
} from '@/lib/scene/schema';
import { useSceneStore } from '@/store/useSceneStore';

function countLockedEntities(scene: SceneGraph): number {
  let count = 0;
  if (isCameraLocked(scene.locks)) count += 1;
  if (isEnvironmentLocked(scene.locks)) count += 1;

  if (scene.locks.objects.all) {
    count += Math.max(1, scene.objects.length);
  } else {
    for (const obj of scene.objects) {
      if (isObjectLocked(scene.locks, obj.id)) count += 1;
    }
  }

  if (scene.locks.lights.all) {
    count += Math.max(1, scene.lights.length);
  } else {
    for (const light of scene.lights) {
      if (isLightLocked(scene.locks, light.id)) count += 1;
    }
  }

  if (scene.locks.overlays.all) {
    count += Math.max(1, scene.overlays.length);
  } else {
    for (const overlay of scene.overlays) {
      if (isOverlayLocked(scene.locks, overlay.id)) count += 1;
    }
  }

  return count;
}

export function StoryboardStrip() {
  const shots = useSceneStore((s) => s.shots);
  const activeShotId = useSceneStore((s) => s.activeShotId);
  const playbackScope = useSceneStore((s) => s.playbackScope);

  const selectShot = useSceneStore((s) => s.selectShot);
  const addShot = useSceneStore((s) => s.addShot);
  const duplicateShot = useSceneStore((s) => s.duplicateShot);
  const deleteShot = useSceneStore((s) => s.deleteShot);
  const moveShot = useSceneStore((s) => s.moveShot);
  const setPlaybackScope = useSceneStore((s) => s.setPlaybackScope);

  const totalDuration = shots.reduce(
    (sum, shot) => sum + Math.max(0, shot.scene.meta.duration),
    0,
  );

  return (
    <div
      role="region"
      aria-label="Storyboard Shots Strip"
      className="flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-zinc-800/90 bg-[#0b0b10] px-3 select-none"
    >
      {/* Left: SHOTS badge + total duration */}
      <div className="flex shrink-0 items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900/90 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-zinc-300 uppercase">
          <Film className="h-3 w-3 text-cyan-400" />
          SHOTS
        </span>
        <span
          title={`Total sequence duration across ${shots.length} shot${shots.length === 1 ? '' : 's'}`}
          className="font-mono text-[11px] font-medium text-zinc-400 tabular-nums"
        >
          {totalDuration.toFixed(1)}s
        </span>
      </div>

      {/* Center: Horizontal scrollable list of shot cards + trailing Add button */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1">
        {shots.map((shot, idx) => {
          const isActive = shot.id === activeShotId;
          const lockCount = countLockedEntities(shot.scene);
          const shotDuration = Math.max(0, shot.scene.meta.duration);
          const shotGoal = shot.scene.meta.shotGoal?.trim();
          const tooltip = shotGoal || shot.name;
          const canDelete = shots.length > 1;
          const canMoveLeft = idx > 0;
          const canMoveRight = idx < shots.length - 1;

          return (
            <div
              key={shot.id}
              role="button"
              tabIndex={0}
              title={tooltip}
              aria-current={isActive ? 'true' : undefined}
              onClick={() => selectShot(shot.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  selectShot(shot.id);
                }
              }}
              className={`group flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs transition-all focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 ${
                isActive
                  ? 'border-cyan-500/50 bg-cyan-500/12 text-cyan-100 shadow-[0_0_10px_rgba(6,182,212,0.16)]'
                  : 'border-zinc-800/90 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:bg-zinc-800/80 hover:text-zinc-200'
              }`}
            >
              {/* Shot Index */}
              <span
                className={`flex h-4 min-w-4 items-center justify-center rounded px-1 font-mono text-[10px] font-semibold tabular-nums ${
                  isActive
                    ? 'bg-cyan-500/25 text-cyan-200'
                    : 'bg-zinc-800 text-zinc-400 group-hover:text-zinc-200'
                }`}
              >
                {idx + 1}
              </span>

              {/* Truncated Shot Name */}
              <span className="max-w-[120px] truncate text-[11px] font-medium">
                {shot.name}
              </span>

              {/* Duration */}
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  isActive ? 'text-cyan-300/85' : 'text-zinc-500'
                }`}
              >
                {shotDuration.toFixed(1)}s
              </span>

              {/* Lock Count */}
              {lockCount > 0 && (
                <span
                  title={`${lockCount} locked ${lockCount === 1 ? 'entity' : 'entities'}`}
                  className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 font-mono text-[9px] font-medium text-amber-300 tabular-nums"
                >
                  <Lock className="h-2.5 w-2.5" />
                  {lockCount}
                </span>
              )}

              {/* Active Shot Inline Actions */}
              {isActive && (
                <div className="ml-0.5 flex items-center gap-0.5 border-l border-cyan-500/25 pl-1">
                  <button
                    type="button"
                    disabled={!canMoveLeft}
                    title="Move shot left"
                    aria-label="Move shot left"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveShot(shot.id, 'left');
                    }}
                    className="flex h-5 w-5 items-center justify-center rounded text-cyan-200/80 transition-colors hover:bg-cyan-500/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    disabled={!canMoveRight}
                    title="Move shot right"
                    aria-label="Move shot right"
                    onClick={(e) => {
                      e.stopPropagation();
                      moveShot(shot.id, 'right');
                    }}
                    className="flex h-5 w-5 items-center justify-center rounded text-cyan-200/80 transition-colors hover:bg-cyan-500/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    title="Duplicate shot"
                    aria-label="Duplicate shot"
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateShot(shot.id);
                    }}
                    className="flex h-5 w-5 items-center justify-center rounded text-cyan-200/80 transition-colors hover:bg-cyan-500/20 hover:text-white"
                  >
                    <Copy className="h-3 w-3" />
                  </button>

                  <button
                    type="button"
                    disabled={!canDelete}
                    title={canDelete ? 'Delete shot' : 'Cannot delete the only shot'}
                    aria-label="Delete shot"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (canDelete) deleteShot(shot.id);
                    }}
                    className="flex h-5 w-5 items-center justify-center rounded text-cyan-200/80 transition-colors hover:bg-rose-500/25 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-cyan-200/80"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {/* Trailing + Shot button */}
        <button
          type="button"
          onClick={addShot}
          title="Add a new shot to the storyboard"
          className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-dashed border-zinc-700/80 bg-zinc-900/50 px-2 text-[11px] font-medium text-zinc-300 transition-colors hover:border-cyan-500/50 hover:bg-cyan-500/10 hover:text-cyan-200"
        >
          <Plus className="h-3 w-3" />
          <span>Shot</span>
        </button>
      </div>

      {/* Right: Playback Scope Toggle (Shot vs Full Sequence) */}
      <div
        role="group"
        aria-label="Playback Scope"
        title="Shot loops or stops on the active shot; Full Sequence playback advances seamlessly across all shots"
        className="flex shrink-0 items-center rounded-md border border-zinc-800 bg-zinc-900/90 p-0.5"
      >
        <button
          type="button"
          onClick={() => setPlaybackScope('shot')}
          aria-pressed={playbackScope === 'shot'}
          title="Play only the active shot"
          className={`rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
            playbackScope === 'shot'
              ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/45'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Shot
        </button>
        <button
          type="button"
          onClick={() => setPlaybackScope('sequence')}
          aria-pressed={playbackScope === 'sequence'}
          title="Full Sequence: playback advances automatically across all shots in order"
          className={`rounded px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
            playbackScope === 'sequence'
              ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/45'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Full Sequence
        </button>
      </div>
    </div>
  );
}

export default StoryboardStrip;
