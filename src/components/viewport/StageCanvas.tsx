'use client';

import React from 'react';
import { Canvas } from '@react-three/fiber';
import { fovToFocalLengthMm } from '@/lib/export/blenderExporter';
import { evaluateCameraAtTime } from '@/lib/scene/interpolate';
import { useSceneStore } from '@/store/useSceneStore';
import { OverlayLayer } from './OverlayLayer';
import { StageScene } from './StageScene';
import { ViewportToolbar } from './ViewportToolbar';

export function StageCanvas() {
  const meta = useSceneStore((s) => s.scene.meta);
  const cameraTrack = useSceneStore((s) => s.scene.camera);
  const currentTime = useSceneStore((s) => s.currentTime);
  const viewMode = useSceneStore((s) => s.viewMode);

  const evaluatedCam = evaluateCameraAtTime(cameraTrack, currentTime);
  const fovRounded = Math.round(evaluatedCam.fov);
  const focalLengthMm = Math.round(fovToFocalLengthMm(evaluatedCam.fov));

  return (
    <div className="relative h-full w-full overflow-hidden bg-zinc-950 select-none">
      <Canvas
        shadows="percentage"
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true }}
        camera={{ fov: 38, near: 0.1, far: 120, position: [0, 2.4, 7.6] }}
        className="block h-full w-full"
      >
        <StageScene />
      </Canvas>

      <ViewportToolbar />
      <OverlayLayer />

      {/* Director View subtle cinema frame */}
      {viewMode === 'director' && (
        <div className="pointer-events-none absolute inset-0 z-10 ring-1 ring-inset ring-white/5 shadow-[inset_0_0_80px_rgba(0,0,0,0.45)]" />
      )}

      {/* Stage View bottom-right PiP Director Monitor frame */}
      {viewMode === 'stage' && (
        <div
          className="pointer-events-none absolute right-4 bottom-4 z-10 aspect-video w-1/4 overflow-hidden rounded-md border border-cyan-400/50 shadow-2xl shadow-black/70"
        >
          <span className="inline-block rounded-br border-r border-b border-cyan-400/40 bg-zinc-950/85 px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider text-cyan-300 uppercase">
            DIRECTOR MONITOR
          </span>
        </div>
      )}

      {/* Bottom-left aspect-ratio & camera indicator pill */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-full border border-zinc-700/60 bg-zinc-900/80 px-3 py-1 font-mono text-[11px] text-zinc-300 backdrop-blur">
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            viewMode === 'director' ? 'bg-cyan-400' : 'bg-emerald-400'
          }`}
        />
        <span>
          {focalLengthMm}mm · {fovRounded}° FOV · {meta.aspect} · {meta.fps} fps
        </span>
      </div>
    </div>
  );
}

export default StageCanvas;
