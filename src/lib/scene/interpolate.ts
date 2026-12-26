import type {
  CameraKeyframe,
  CameraTrack,
  EaseType,
  ObjectKeyframe,
  SceneGraph,
  SceneObject,
  SceneOverlay,
  Vec3,
} from './schema';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const OVERLAY_FADE_SECONDS = 0.25;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function applyEase(t: number, ease: EaseType): number {
  const u = clamp(t, 0, 1);
  switch (ease) {
    case 'linear':
      return u;
    case 'easeIn':
      return u * u * u;
    case 'easeOut': {
      const inv = 1 - u;
      return 1 - inv * inv * inv;
    }
    case 'easeInOut':
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    case 'hold':
      return u >= 1 ? 1 : 0;
  }
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** Shortest-path angular interpolation in degrees across -180..180. */
export function lerpAngleDeg(a: number, b: number, t: number): number {
  let delta = ((((b - a) % 360) + 540) % 360) - 180;
  if (delta === -180 && b > a) {
    delta = 180;
  }
  return a + delta * t;
}

export function lerpRotDeg(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    lerpAngleDeg(a[0], b[0], t),
    lerpAngleDeg(a[1], b[1], t),
    lerpAngleDeg(a[2], b[2], t),
  ];
}

export function degToRadVec3(deg: Vec3): Vec3 {
  return [deg[0] * DEG_TO_RAD, deg[1] * DEG_TO_RAD, deg[2] * DEG_TO_RAD];
}

export function radToDegVec3(rad: Vec3): Vec3 {
  return [rad[0] * RAD_TO_DEG, rad[1] * RAD_TO_DEG, rad[2] * RAD_TO_DEG];
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function catmullRomVec3(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  return [
    catmullRom1D(p0[0], p1[0], p2[0], p3[0], t),
    catmullRom1D(p0[1], p1[1], p2[1], p3[1], t),
    catmullRom1D(p0[2], p1[2], p2[2], p3[2], t),
  ];
}

function sortKeyframes<T extends { t: number }>(keyframes: readonly T[]): T[] {
  return [...keyframes].sort((a, b) => a.t - b.t);
}

function findSegmentIndex<T extends { t: number }>(sorted: readonly T[], t: number): number {
  let idx = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (t >= sorted[i].t) {
      idx = i;
    } else {
      break;
    }
  }
  return Math.min(idx, sorted.length - 2);
}

export function sampleCameraPath(camera: CameraTrack, steps = 64): Vec3[] {
  const sorted = sortKeyframes<CameraKeyframe>(camera.keyframes);
  if (sorted.length === 0) return [];
  if (sorted.length === 1) return [[...sorted[0].pos]];

  const totalSteps = Math.max(2, Math.floor(steps));
  const useSpline = camera.pathMode === 'spline' && sorted.length >= 3;
  const segmentCount = sorted.length - 1;
  const points: Vec3[] = [];

  for (let s = 0; s <= totalSteps; s++) {
    const u = s / totalSteps;
    const scaled = u * segmentCount;
    const segIdx = Math.min(Math.floor(scaled), segmentCount - 1);
    const localT = scaled - segIdx;

    const k1 = sorted[segIdx];
    const k2 = sorted[segIdx + 1];

    if (useSpline) {
      const k0 = sorted[Math.max(0, segIdx - 1)];
      const k3 = sorted[Math.min(sorted.length - 1, segIdx + 2)];
      points.push(catmullRomVec3(k0.pos, k1.pos, k2.pos, k3.pos, localT));
    } else {
      points.push(lerpVec3(k1.pos, k2.pos, localT));
    }
  }

  return points;
}

export type EvaluatedCamera = {
  pos: Vec3;
  target: Vec3;
  fov: number;
};

export function evaluateCameraAtTime(camera: CameraTrack, t: number): EvaluatedCamera {
  const sorted = sortKeyframes<CameraKeyframe>(camera.keyframes);
  if (sorted.length === 0) {
    return { pos: [0, 2, 6], target: [0, 1, 0], fov: camera.fov };
  }

  const first = sorted[0];
  if (sorted.length === 1 || t <= first.t) {
    return {
      pos: [...first.pos],
      target: [...first.target],
      fov: first.fov ?? camera.fov,
    };
  }

  const last = sorted[sorted.length - 1];
  if (t >= last.t) {
    return {
      pos: [...last.pos],
      target: [...last.target],
      fov: last.fov ?? camera.fov,
    };
  }

  const segIdx = findSegmentIndex(sorted, t);
  const k1 = sorted[segIdx];
  const k2 = sorted[segIdx + 1];
  const span = k2.t - k1.t;
  const rawT = span > 0 ? clamp((t - k1.t) / span, 0, 1) : 0;
  const easedT = applyEase(rawT, k1.ease ?? 'easeInOut');

  const fov1 = k1.fov ?? camera.fov;
  const fov2 = k2.fov ?? camera.fov;
  const useSpline = camera.pathMode === 'spline' && sorted.length >= 3;

  if (useSpline) {
    const k0 = sorted[Math.max(0, segIdx - 1)];
    const k3 = sorted[Math.min(sorted.length - 1, segIdx + 2)];
    return {
      pos: catmullRomVec3(k0.pos, k1.pos, k2.pos, k3.pos, easedT),
      target: catmullRomVec3(k0.target, k1.target, k2.target, k3.target, easedT),
      fov: lerp(fov1, fov2, easedT),
    };
  }

  return {
    pos: lerpVec3(k1.pos, k2.pos, easedT),
    target: lerpVec3(k1.target, k2.target, easedT),
    fov: lerp(fov1, fov2, easedT),
  };
}

export type EvaluatedObject = {
  pos: Vec3;
  rotDeg: Vec3;
  rotRad: Vec3;
  scale: Vec3;
};

export function evaluateObjectAtTime(obj: SceneObject, t: number): EvaluatedObject {
  const sorted = sortKeyframes<ObjectKeyframe>(obj.keyframes);
  if (sorted.length === 0) {
    return {
      pos: [0, 0, 0],
      rotDeg: [0, 0, 0],
      rotRad: [0, 0, 0],
      scale: [1, 1, 1],
    };
  }

  const first = sorted[0];
  if (sorted.length === 1 || t <= first.t) {
    const rotDeg: Vec3 = [...first.rot];
    return {
      pos: [...first.pos],
      rotDeg,
      rotRad: degToRadVec3(rotDeg),
      scale: [...first.scale],
    };
  }

  const last = sorted[sorted.length - 1];
  if (t >= last.t) {
    const rotDeg: Vec3 = [...last.rot];
    return {
      pos: [...last.pos],
      rotDeg,
      rotRad: degToRadVec3(rotDeg),
      scale: [...last.scale],
    };
  }

  const segIdx = findSegmentIndex(sorted, t);
  const k1 = sorted[segIdx];
  const k2 = sorted[segIdx + 1];
  const span = k2.t - k1.t;
  const rawT = span > 0 ? clamp((t - k1.t) / span, 0, 1) : 0;
  const easedT = applyEase(rawT, k1.ease ?? 'easeInOut');

  const rotDeg = lerpRotDeg(k1.rot, k2.rot, easedT);
  return {
    pos: lerpVec3(k1.pos, k2.pos, easedT),
    rotDeg,
    rotRad: degToRadVec3(rotDeg),
    scale: lerpVec3(k1.scale, k2.scale, easedT),
  };
}

export type EvaluatedOverlay = {
  overlay: SceneOverlay;
  visible: boolean;
  opacity: number;
  translateY: number;
};

export function evaluateOverlayAtTime(overlay: SceneOverlay, t: number): EvaluatedOverlay {
  const duration = overlay.end - overlay.start;
  const visible = duration > 0 && t >= overlay.start && t <= overlay.end;

  if (!visible) {
    return {
      overlay,
      visible: false,
      opacity: 0,
      translateY: overlay.transition === 'slideUp' ? 16 : 0,
    };
  }

  if (overlay.transition === 'none') {
    return {
      overlay,
      visible: true,
      opacity: 1,
      translateY: 0,
    };
  }

  const fadeWindow = Math.min(OVERLAY_FADE_SECONDS, duration / 2);
  const inProgress = fadeWindow > 0 ? clamp((t - overlay.start) / fadeWindow, 0, 1) : 1;
  const outProgress = fadeWindow > 0 ? clamp((overlay.end - t) / fadeWindow, 0, 1) : 1;
  const alpha = applyEase(Math.min(inProgress, outProgress), 'easeOut');

  return {
    overlay,
    visible: true,
    opacity: alpha,
    translateY: overlay.transition === 'slideUp' ? (1 - alpha) * 16 : 0,
  };
}

export type EvaluatedScene = {
  t: number;
  camera: EvaluatedCamera;
  objects: Record<string, EvaluatedObject>;
  activeOverlays: EvaluatedOverlay[];
};

export function evaluateSceneAtTime(scene: SceneGraph, t: number): EvaluatedScene {
  const clampedT = clamp(t, 0, scene.meta.duration);
  const camera = evaluateCameraAtTime(scene.camera, clampedT);

  const objects: Record<string, EvaluatedObject> = {};
  for (const obj of scene.objects) {
    objects[obj.id] = evaluateObjectAtTime(obj, clampedT);
  }

  const activeOverlays = scene.overlays
    .map((ov) => evaluateOverlayAtTime(ov, clampedT))
    .filter((ev) => ev.visible);

  return {
    t: clampedT,
    camera,
    objects,
    activeOverlays,
  };
}
