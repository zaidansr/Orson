'use client';

import { evaluateOverlayAtTime } from '@/lib/scene/interpolate';
import type {
  OverlayPosition,
  OverlayVariant,
  SceneOverlay,
  StoryboardProject,
} from '@/lib/scene/schema';
import * as captureBridge from '@/lib/viewport/captureBridge';

export type WebMExportOptions = {
  scope: 'shot' | 'sequence';
  fps?: number;
  width?: number;
  height?: number;
  onProgress?: (progress: {
    percent: number;
    shotName: string;
    frame: number;
    totalFrames: number;
  }) => void;
  getState: () => {
    project: StoryboardProject;
    activeShotId: string;
    currentTime: number;
    viewMode: 'director' | 'stage';
    isPlaying: boolean;
  };
  setViewMode: (m: 'director' | 'stage') => void;
  setPlaying: (p: boolean) => void;
  selectShot: (id: string) => void;
  setCurrentTime: (t: number) => void;
};

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const;

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder API is not supported in this browser.');
  }
  for (const mime of MIME_CANDIDATES) {
    if (typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return 'video/webm';
}

function getViewportCanvas(): HTMLCanvasElement | null {
  const bridge = captureBridge as {
    getViewportCanvasElement?: () => HTMLCanvasElement | null;
  };
  if (typeof bridge.getViewportCanvasElement === 'function') {
    return bridge.getViewportCanvasElement();
  }
  if (typeof document !== 'undefined') {
    return document.querySelector('canvas');
  }
  return null;
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

async function waitForR3FRender(): Promise<void> {
  await nextAnimationFrame();
  await nextAnimationFrame();
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0 || (words.length === 1 && words[0] === '')) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

type VariantStyle = {
  titleSize: number;
  titleWeight: string;
  subtitleSize: number;
  padX: number;
  padY: number;
  radius: number;
  gap: number;
  borderColor: string;
  accentLeftBar: boolean;
};

function getVariantStyle(variant: OverlayVariant, scale: number): VariantStyle {
  switch (variant) {
    case 'title':
      return {
        titleSize: Math.round(30 * scale),
        titleWeight: '700',
        subtitleSize: Math.round(14 * scale),
        padX: Math.round(24 * scale),
        padY: Math.round(16 * scale),
        radius: Math.round(12 * scale),
        gap: Math.round(6 * scale),
        borderColor: 'rgba(255, 255, 255, 0.16)',
        accentLeftBar: false,
      };
    case 'lower-third':
      return {
        titleSize: Math.round(20 * scale),
        titleWeight: '600',
        subtitleSize: Math.round(12 * scale),
        padX: Math.round(18 * scale),
        padY: Math.round(12 * scale),
        radius: Math.round(8 * scale),
        gap: Math.round(4 * scale),
        borderColor: 'rgba(255, 255, 255, 0.12)',
        accentLeftBar: true,
      };
    case 'callout':
      return {
        titleSize: Math.round(15 * scale),
        titleWeight: '600',
        subtitleSize: Math.round(12 * scale),
        padX: Math.round(16 * scale),
        padY: Math.round(10 * scale),
        radius: Math.round(8 * scale),
        gap: Math.round(4 * scale),
        borderColor: 'rgba(34, 211, 238, 0.35)',
        accentLeftBar: false,
      };
  }
}

function computeBoxOrigin(
  position: OverlayPosition,
  boxW: number,
  boxH: number,
  canvasW: number,
  canvasH: number,
  scale: number,
): { x: number; y: number; textAlign: CanvasTextAlign } {
  const marginX = Math.round(24 * scale);
  const topMargin = Math.round(52 * scale);
  const bottomMargin = Math.round(48 * scale);

  switch (position) {
    case 'top-left':
      return { x: marginX, y: topMargin, textAlign: 'left' };
    case 'top-center':
      return { x: (canvasW - boxW) / 2, y: topMargin, textAlign: 'center' };
    case 'top-right':
      return { x: canvasW - marginX - boxW, y: topMargin, textAlign: 'right' };
    case 'center':
      return { x: (canvasW - boxW) / 2, y: (canvasH - boxH) / 2, textAlign: 'center' };
    case 'bottom-left':
      return { x: marginX, y: canvasH - bottomMargin - boxH, textAlign: 'left' };
    case 'bottom-center':
      return { x: (canvasW - boxW) / 2, y: canvasH - bottomMargin - boxH, textAlign: 'center' };
    case 'bottom-right':
      return { x: canvasW - marginX - boxW, y: canvasH - bottomMargin - boxH, textAlign: 'right' };
  }
}

function drawOverlays2D(
  ctx: CanvasRenderingContext2D,
  overlays: readonly SceneOverlay[],
  t: number,
  canvasW: number,
  canvasH: number,
): void {
  const scale = canvasH / 720;
  const maxBoxWidth = canvasW * 0.72;

  for (const overlay of overlays) {
    const evaluated = evaluateOverlayAtTime(overlay, t);
    if (!evaluated.visible || evaluated.opacity <= 0.01) continue;

    const style = getVariantStyle(overlay.variant, scale);
    const maxTextWidth = Math.max(80, maxBoxWidth - style.padX * 2);

    const titleText = overlay.text.toUpperCase();
    const subtitleText =
      overlay.subtitle && overlay.variant !== 'callout'
        ? overlay.subtitle.toUpperCase()
        : overlay.subtitle ?? '';

    const titleFont = `${style.titleWeight} ${style.titleSize}px Inter, system-ui, -apple-system, sans-serif`;
    const subFont = `500 ${style.subtitleSize}px Inter, system-ui, -apple-system, sans-serif`;

    ctx.font = titleFont;
    const titleLines = wrapTextLines(ctx, titleText, maxTextWidth);
    const titleWidth = titleLines.reduce(
      (max, line) => Math.max(max, ctx.measureText(line).width),
      0,
    );

    let subLines: string[] = [];
    let subWidth = 0;
    if (subtitleText) {
      ctx.font = subFont;
      subLines = wrapTextLines(ctx, subtitleText, maxTextWidth);
      subWidth = subLines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0);
    }

    const contentWidth = Math.max(titleWidth, subWidth, 40);
    const boxW = Math.min(maxBoxWidth, contentWidth + style.padX * 2);

    const titleLineH = Math.round(style.titleSize * 1.2);
    const subLineH = Math.round(style.subtitleSize * 1.3);
    const subBlockH = subLines.length > 0 ? style.gap + subLines.length * subLineH : 0;
    const boxH = style.padY * 2 + titleLines.length * titleLineH + subBlockH;

    const { x, y, textAlign } = computeBoxOrigin(
      overlay.position,
      boxW,
      boxH,
      canvasW,
      canvasH,
      scale,
    );
    const offsetY = evaluated.translateY * scale;

    ctx.save();
    ctx.globalAlpha = evaluated.opacity;
    ctx.translate(0, offsetY);

    drawRoundedRectPath(ctx, x, y, boxW, boxH, style.radius);
    ctx.fillStyle = `rgba(9, 11, 18, ${overlay.bgOpacity})`;
    ctx.fill();
    ctx.lineWidth = Math.max(1, scale);
    ctx.strokeStyle = style.borderColor;
    ctx.stroke();

    if (style.accentLeftBar) {
      const barW = Math.max(3, Math.round(4 * scale));
      ctx.fillStyle = '#22d3ee';
      ctx.fillRect(x, y + 1, barW, boxH - 2);
    }

    const textAnchorX =
      textAlign === 'center' ? x + boxW / 2 : textAlign === 'right' ? x + boxW - style.padX : x + style.padX;
    let cursorY = y + style.padY + style.titleSize * 0.88;

    ctx.textAlign = textAlign;
    ctx.fillStyle = overlay.color;
    ctx.font = titleFont;
    for (const line of titleLines) {
      ctx.fillText(line, textAnchorX, cursorY);
      cursorY += titleLineH;
    }

    if (subLines.length > 0) {
      cursorY += style.gap - (titleLineH - style.titleSize * 0.88) + style.subtitleSize * 0.15;
      ctx.globalAlpha = evaluated.opacity * 0.8;
      ctx.font = subFont;
      for (const line of subLines) {
        ctx.fillText(line, textAnchorX, cursorY);
        cursorY += subLineH;
      }
    }

    ctx.restore();
  }
}

/**
 * Deterministically renders and composites the WebGL viewport + 2D motion titles into a WebM Blob.
 */
export async function recordStoryboardWebM(options: WebMExportOptions): Promise<Blob> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('WebM recording is only available in a browser environment.');
  }

  const mimeType = pickSupportedMimeType();
  const initialCanvas = getViewportCanvas();
  if (!initialCanvas) {
    throw new Error('Viewport WebGL canvas element is not available.');
  }

  const initialState = options.getState();
  const { project, activeShotId, currentTime, viewMode, isPlaying } = initialState;

  const shots =
    options.scope === 'sequence'
      ? project.shots
      : [project.shots.find((s) => s.id === activeShotId) ?? project.shots[0]].filter(Boolean);

  if (shots.length === 0) {
    throw new Error('No storyboard shots available to record.');
  }

  const fps = Math.max(1, Math.round(options.fps ?? shots[0].scene.meta.fps ?? 24));
  const width = options.width ?? 1280;
  const height = options.height ?? 720;

  const offscreen = document.createElement('canvas');
  offscreen.width = width;
  offscreen.height = height;
  const ctx = offscreen.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D context for offscreen WebM compositor.');
  }

  const shotPlan = shots.map((shot) => ({
    shot,
    frameCount: Math.max(1, Math.round(shot.scene.meta.duration * fps)),
  }));
  const totalFrames = shotPlan.reduce((sum, item) => sum + item.frameCount, 0);

  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;

  try {
    options.setPlaying(false);
    options.setViewMode('director');
    await waitForR3FRender();

    stream = offscreen.captureStream(fps);
    const chunks: BlobPart[] = [];
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 6_000_000,
    });

    const stoppedPromise = new Promise<Blob>((resolve, reject) => {
      if (!recorder) {
        reject(new Error('MediaRecorder initialization failed.'));
        return;
      }
      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };
      recorder.onerror = () => {
        reject(new Error('MediaRecorder encountered an error while recording WebM.'));
      };
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType }));
      };
    });

    recorder.start(250);

    let globalFrame = 0;

    for (const { shot, frameCount } of shotPlan) {
      options.selectShot(shot.id);
      await waitForR3FRender();

      for (let f = 0; f < frameCount; f++) {
        const t =
          frameCount === 1
            ? 0
            : Math.min(shot.scene.meta.duration, (f / (frameCount - 1)) * shot.scene.meta.duration);

        options.setCurrentTime(t);
        await waitForR3FRender();

        const webglCanvas = getViewportCanvas() ?? initialCanvas;
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, width, height);

        if (webglCanvas.width > 0 && webglCanvas.height > 0) {
          const srcAspect = webglCanvas.width / webglCanvas.height;
          const dstAspect = width / height;
          let drawW = width;
          let drawH = height;
          let drawX = 0;
          let drawY = 0;

          if (srcAspect > dstAspect) {
            drawH = width / srcAspect;
            drawY = (height - drawH) / 2;
          } else if (srcAspect < dstAspect) {
            drawW = height * srcAspect;
            drawX = (width - drawW) / 2;
          }

          ctx.drawImage(webglCanvas, drawX, drawY, drawW, drawH);
        }

        drawOverlays2D(ctx, shot.scene.overlays, t, width, height);

        globalFrame += 1;
        options.onProgress?.({
          percent: Math.round((globalFrame / totalFrames) * 100),
          shotName: shot.name,
          frame: globalFrame,
          totalFrames,
        });
      }
    }

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }

    return await stoppedPromise;
  } finally {
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors during cleanup
      }
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    options.selectShot(activeShotId);
    options.setCurrentTime(currentTime);
    options.setViewMode(viewMode);
    options.setPlaying(isPlaying);
  }
}
