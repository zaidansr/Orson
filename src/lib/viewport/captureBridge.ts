export type CaptureHandler = (mimeType?: string, quality?: number) => string | null;

let registeredHandler: CaptureHandler | null = null;
let registeredCanvas: HTMLCanvasElement | null = null;

export function registerCaptureHandler(fn: CaptureHandler | null): void {
  registeredHandler = fn;
}

export function captureViewportDataUrl(mimeType = 'image/jpeg', quality = 0.88): string | null {
  if (!registeredHandler) return null;
  try {
    return registeredHandler(mimeType, quality);
  } catch {
    return null;
  }
}

export function registerCanvasElement(el: HTMLCanvasElement | null): void {
  registeredCanvas = el;
}

export function getViewportCanvasElement(): HTMLCanvasElement | null {
  return registeredCanvas;
}

export function captureViewportResized(width = 512, height = 288, quality = 0.72): string | null {
  const source = getViewportCanvasElement();
  if (
    !source ||
    typeof document === 'undefined' ||
    width <= 0 ||
    height <= 0 ||
    source.width <= 0 ||
    source.height <= 0
  ) {
    return captureViewportDataUrl('image/jpeg', quality);
  }

  try {
    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;
    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      return captureViewportDataUrl('image/jpeg', quality);
    }
    ctx.drawImage(source, 0, 0, width, height);
    return offscreen.toDataURL('image/jpeg', quality);
  } catch {
    return captureViewportDataUrl('image/jpeg', quality);
  }
}
