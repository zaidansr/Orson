'use client';

import React from 'react';
import { evaluateOverlayAtTime } from '@/lib/scene/interpolate';
import type { OverlayPosition, OverlayVariant } from '@/lib/scene/schema';
import { useSceneStore } from '@/store/useSceneStore';

const POSITION_CLASSES: Record<OverlayPosition, string> = {
  'top-left': 'top-14 left-5 items-start text-left',
  'top-center': 'top-14 left-1/2 -translate-x-1/2 items-center text-center',
  'top-right': 'top-14 right-5 items-end text-right',
  center: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 items-center text-center',
  'bottom-left': 'bottom-12 left-5 items-start text-left',
  'bottom-center': 'bottom-12 left-1/2 -translate-x-1/2 items-center text-center',
  'bottom-right': 'bottom-12 right-5 items-end text-right',
};

function getVariantClasses(variant: OverlayVariant): string {
  switch (variant) {
    case 'title':
      return 'px-5 py-3.5 rounded-xl border border-white/15 backdrop-blur-md shadow-2xl';
    case 'lower-third':
      return 'px-4 py-2.5 rounded-r-lg border-l-4 border-l-cyan-400 border border-white/10 backdrop-blur-md shadow-xl';
    case 'callout':
      return 'px-3.5 py-2 rounded-lg border border-cyan-400/35 backdrop-blur-md shadow-lg';
  }
}

export function OverlayLayer() {
  const overlays = useSceneStore((s) => s.scene.overlays);
  const currentTime = useSceneStore((s) => s.currentTime);
  const viewMode = useSceneStore((s) => s.viewMode);
  const showFramingGuides = useSceneStore((s) => s.showFramingGuides);

  if (viewMode !== 'director') {
    return null;
  }

  const activeOverlays = overlays
    .map((ov) => evaluateOverlayAtTime(ov, currentTime))
    .filter((ev) => ev.visible);

  if (!showFramingGuides && activeOverlays.length === 0) {
    return null;
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {showFramingGuides && (
        <div className="pointer-events-none absolute inset-0">
          {/* Rule-of-Thirds vertical & horizontal lines */}
          <div className="absolute inset-y-0 left-1/3 border-l border-white/15" />
          <div className="absolute inset-y-0 left-2/3 border-l border-white/15" />
          <div className="absolute inset-x-0 top-1/3 border-t border-white/15" />
          <div className="absolute inset-x-0 top-2/3 border-t border-white/15" />

          {/* Title-Safe dashed inset border (8%) */}
          <div className="absolute inset-[8%] border border-dashed border-cyan-400/20" />

          {/* Center crosshair tick */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <div className="h-px w-3 bg-white/25" />
            <div className="absolute top-1/2 left-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-white/25" />
          </div>
        </div>
      )}

      {activeOverlays.map(({ overlay, opacity, translateY }) => (
        <div
          key={overlay.id}
          className={`absolute flex max-w-[72%] flex-col ${POSITION_CLASSES[overlay.position]}`}
        >
          <div
            className={getVariantClasses(overlay.variant)}
            style={{
              opacity,
              transform: `translateY(${translateY}px)`,
              color: overlay.color,
              backgroundColor: `rgba(9, 11, 18, ${overlay.bgOpacity})`,
            }}
          >
            {overlay.variant === 'title' && (
              <>
                <div className="text-2xl font-bold tracking-tight uppercase md:text-3xl">
                  {overlay.text}
                </div>
                {overlay.subtitle && (
                  <div className="mt-1 text-xs font-medium tracking-wider uppercase opacity-80 md:text-sm">
                    {overlay.subtitle}
                  </div>
                )}
              </>
            )}

            {overlay.variant === 'lower-third' && (
              <>
                <div className="text-base font-semibold tracking-wide uppercase md:text-lg">
                  {overlay.text}
                </div>
                {overlay.subtitle && (
                  <div className="mt-0.5 text-[11px] font-medium tracking-widest uppercase opacity-75">
                    {overlay.subtitle}
                  </div>
                )}
              </>
            )}

            {overlay.variant === 'callout' && (
              <>
                <div className="text-xs font-semibold tracking-wider uppercase md:text-sm">
                  {overlay.text}
                </div>
                {overlay.subtitle && (
                  <div className="mt-0.5 text-[11px] opacity-75">{overlay.subtitle}</div>
                )}
              </>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
