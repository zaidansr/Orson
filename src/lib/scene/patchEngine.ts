import {
  SceneGraph,
  SceneGraphSchema,
  ScenePatch,
  ScenePatchOp,
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
} from './schema';

const KEYFRAME_MATCH_EPSILON = 0.05;

export type PatchOpRecord = {
  op: ScenePatchOp;
  label: string;
  target?: string;
  reason?: string;
};

export type PatchApplicationResult = {
  summary: string;
  reasoning?: string;
  nextScene: SceneGraph;
  appliedOps: PatchOpRecord[];
  blockedOps: PatchOpRecord[];
  errors: string[];
  timestamp: number;
};

function clampTime(t: number, duration: number): number {
  if (t < 0) return 0;
  if (t > duration) return duration;
  return Number(t.toFixed(3));
}

export function describePatchOp(op: ScenePatchOp): { label: string; target?: string } {
  switch (op.op) {
    case 'setMeta':
      return { label: 'Update scene metadata', target: 'meta' };
    case 'setEnvironment':
      return { label: 'Update environment', target: 'environment' };
    case 'setCamera':
      return { label: 'Update camera settings', target: 'camera' };
    case 'upsertCameraKeyframe':
      return { label: `Upsert camera keyframe @ ${op.keyframe.t.toFixed(2)}s`, target: 'camera' };
    case 'deleteCameraKeyframe':
      return { label: `Delete camera keyframe @ ${op.t.toFixed(2)}s`, target: 'camera' };
    case 'replaceCameraKeyframes':
      return { label: `Replace camera path (${op.keyframes.length} keyframes)`, target: 'camera' };
    case 'upsertObject':
      return { label: `Upsert object "${op.object.name}"`, target: op.object.id };
    case 'updateObjectProps':
      return { label: `Update object "${op.id}"`, target: op.id };
    case 'deleteObject':
      return { label: `Delete object "${op.id}"`, target: op.id };
    case 'upsertObjectKeyframe':
      return {
        label: `Upsert "${op.id}" keyframe @ ${op.keyframe.t.toFixed(2)}s`,
        target: op.id,
      };
    case 'deleteObjectKeyframe':
      return { label: `Delete "${op.id}" keyframe @ ${op.t.toFixed(2)}s`, target: op.id };
    case 'upsertLight':
      return { label: `Upsert light "${op.light.name}"`, target: op.light.id };
    case 'deleteLight':
      return { label: `Delete light "${op.id}"`, target: op.id };
    case 'upsertOverlay':
      return { label: `Upsert overlay "${op.overlay.id}"`, target: op.overlay.id };
    case 'deleteOverlay':
      return { label: `Delete overlay "${op.id}"`, target: op.id };
    case 'upsertBeat':
      return { label: `Upsert beat "${op.beat.label}"`, target: op.beat.id };
    case 'deleteBeat':
      return { label: `Delete beat "${op.id}"`, target: op.id };
  }
}

function getLockBlockReason(scene: SceneGraph, op: ScenePatchOp): string | null {
  const { locks } = scene;
  switch (op.op) {
    case 'setMeta':
    case 'upsertBeat':
    case 'deleteBeat':
      return null;
    case 'setEnvironment':
      return isEnvironmentLocked(locks) ? 'Environment track is locked' : null;
    case 'setCamera':
    case 'upsertCameraKeyframe':
    case 'deleteCameraKeyframe':
    case 'replaceCameraKeyframes':
      return isCameraLocked(locks) ? 'Camera track is locked' : null;
    case 'upsertObject':
      return isObjectLocked(locks, op.object.id)
        ? locks.objects.all
          ? 'All objects are locked'
          : `Object "${op.object.id}" is locked`
        : null;
    case 'updateObjectProps':
    case 'deleteObject':
    case 'upsertObjectKeyframe':
    case 'deleteObjectKeyframe':
      return isObjectLocked(locks, op.id)
        ? locks.objects.all
          ? 'All objects are locked'
          : `Object "${op.id}" is locked`
        : null;
    case 'upsertLight':
      return isLightLocked(locks, op.light.id)
        ? locks.lights.all
          ? 'All lights are locked'
          : `Light "${op.light.id}" is locked`
        : null;
    case 'deleteLight':
      return isLightLocked(locks, op.id)
        ? locks.lights.all
          ? 'All lights are locked'
          : `Light "${op.id}" is locked`
        : null;
    case 'upsertOverlay':
      return isOverlayLocked(locks, op.overlay.id)
        ? locks.overlays.all
          ? 'All overlays are locked'
          : `Overlay "${op.overlay.id}" is locked`
        : null;
    case 'deleteOverlay':
      return isOverlayLocked(locks, op.id)
        ? locks.overlays.all
          ? 'All overlays are locked'
          : `Overlay "${op.id}" is locked`
        : null;
  }
}

export function validateAndApplyPatch(scene: SceneGraph, patch: ScenePatch): PatchApplicationResult {
  const next = structuredClone(scene);
  const appliedOps: PatchOpRecord[] = [];
  const blockedOps: PatchOpRecord[] = [];
  const errors: string[] = [];

  for (const op of patch.ops) {
    const desc = describePatchOp(op);
    const lockReason = getLockBlockReason(next, op);
    if (lockReason) {
      blockedOps.push({ op, label: desc.label, target: desc.target, reason: lockReason });
      continue;
    }

    switch (op.op) {
      case 'setMeta': {
        next.meta = { ...next.meta, ...op.value };
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'setEnvironment': {
        const { floor, fog, ...rest } = op.value;
        next.environment = {
          ...next.environment,
          ...rest,
          floor: floor ? { ...next.environment.floor, ...floor } : next.environment.floor,
          fog: fog ? { ...next.environment.fog, ...fog } : next.environment.fog,
        };
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'setCamera': {
        next.camera = { ...next.camera, ...op.value };
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'upsertCameraKeyframe': {
        const t = clampTime(op.keyframe.t, next.meta.duration);
        const kf = { ...op.keyframe, t };
        const idx = next.camera.keyframes.findIndex(
          (k) => Math.abs(k.t - t) <= KEYFRAME_MATCH_EPSILON,
        );
        if (idx >= 0) {
          next.camera.keyframes[idx] = kf;
        } else {
          next.camera.keyframes.push(kf);
        }
        next.camera.keyframes.sort((a, b) => a.t - b.t);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'deleteCameraKeyframe': {
        if (next.camera.keyframes.length <= 1) {
          errors.push('Cannot delete the last remaining camera keyframe.');
          break;
        }
        const idx = next.camera.keyframes.findIndex(
          (k) => Math.abs(k.t - op.t) <= KEYFRAME_MATCH_EPSILON,
        );
        if (idx < 0) {
          errors.push(`Camera keyframe near t=${op.t.toFixed(2)}s not found.`);
          break;
        }
        next.camera.keyframes.splice(idx, 1);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'replaceCameraKeyframes': {
        if (op.keyframes.length === 0) {
          errors.push('Camera track requires at least 1 keyframe.');
          break;
        }
        next.camera.keyframes = op.keyframes
          .map((k) => ({ ...k, t: clampTime(k.t, next.meta.duration) }))
          .sort((a, b) => a.t - b.t);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'upsertObject': {
        const obj = {
          ...op.object,
          keyframes: op.object.keyframes
            .map((k) => ({ ...k, t: clampTime(k.t, next.meta.duration) }))
            .sort((a, b) => a.t - b.t),
        };
        const idx = next.objects.findIndex((o) => o.id === obj.id);
        if (idx >= 0) {
          next.objects[idx] = obj;
        } else {
          next.objects.push(obj);
        }
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'updateObjectProps': {
        const obj = next.objects.find((o) => o.id === op.id);
        if (!obj) {
          errors.push(`Object "${op.id}" not found.`);
          break;
        }
        Object.assign(obj, op.value);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'deleteObject': {
        const idx = next.objects.findIndex((o) => o.id === op.id);
        if (idx < 0) {
          errors.push(`Object "${op.id}" not found.`);
          break;
        }
        next.objects.splice(idx, 1);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'upsertObjectKeyframe': {
        const obj = next.objects.find((o) => o.id === op.id);
        if (!obj) {
          errors.push(`Object "${op.id}" not found.`);
          break;
        }
        const t = clampTime(op.keyframe.t, next.meta.duration);
        const kf = { ...op.keyframe, t };
        const idx = obj.keyframes.findIndex(
          (k) => Math.abs(k.t - t) <= KEYFRAME_MATCH_EPSILON,
        );
        if (idx >= 0) {
          obj.keyframes[idx] = kf;
        } else {
          obj.keyframes.push(kf);
        }
        obj.keyframes.sort((a, b) => a.t - b.t);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'deleteObjectKeyframe': {
        const obj = next.objects.find((o) => o.id === op.id);
        if (!obj) {
          errors.push(`Object "${op.id}" not found.`);
          break;
        }
        if (obj.keyframes.length <= 1) {
          errors.push(`Cannot delete the last remaining keyframe for "${op.id}".`);
          break;
        }
        const idx = obj.keyframes.findIndex(
          (k) => Math.abs(k.t - op.t) <= KEYFRAME_MATCH_EPSILON,
        );
        if (idx < 0) {
          errors.push(`Keyframe near t=${op.t.toFixed(2)}s not found on "${op.id}".`);
          break;
        }
        obj.keyframes.splice(idx, 1);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'upsertLight': {
        const idx = next.lights.findIndex((l) => l.id === op.light.id);
        if (idx >= 0) {
          next.lights[idx] = op.light;
        } else {
          next.lights.push(op.light);
        }
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'deleteLight': {
        const idx = next.lights.findIndex((l) => l.id === op.id);
        if (idx < 0) {
          errors.push(`Light "${op.id}" not found.`);
          break;
        }
        next.lights.splice(idx, 1);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'upsertOverlay': {
        const idx = next.overlays.findIndex((ov) => ov.id === op.overlay.id);
        if (idx >= 0) {
          next.overlays[idx] = op.overlay;
        } else {
          next.overlays.push(op.overlay);
        }
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'deleteOverlay': {
        const idx = next.overlays.findIndex((ov) => ov.id === op.id);
        if (idx < 0) {
          errors.push(`Overlay "${op.id}" not found.`);
          break;
        }
        next.overlays.splice(idx, 1);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'upsertBeat': {
        const beat = { ...op.beat, t: clampTime(op.beat.t, next.meta.duration) };
        const idx = next.beats.findIndex((b) => b.id === beat.id);
        if (idx >= 0) {
          next.beats[idx] = beat;
        } else {
          next.beats.push(beat);
        }
        next.beats.sort((a, b) => a.t - b.t);
        appliedOps.push({ op, ...desc });
        break;
      }

      case 'deleteBeat': {
        const idx = next.beats.findIndex((b) => b.id === op.id);
        if (idx < 0) {
          errors.push(`Beat "${op.id}" not found.`);
          break;
        }
        next.beats.splice(idx, 1);
        appliedOps.push({ op, ...desc });
        break;
      }
    }
  }

  const parsed = SceneGraphSchema.safeParse(next);
  if (!parsed.success) {
    const schemaErrors = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'scene'}: ${issue.message}`,
    );
    return {
      summary: patch.summary,
      reasoning: patch.reasoning,
      nextScene: scene,
      appliedOps: [],
      blockedOps,
      errors: [...errors, ...schemaErrors],
      timestamp: Date.now(),
    };
  }

  return {
    summary: patch.summary,
    reasoning: patch.reasoning,
    nextScene: parsed.data,
    appliedOps,
    blockedOps,
    errors,
    timestamp: Date.now(),
  };
}

export const DEMO_LOCK_GUARD_PATCH: ScenePatch = {
  summary: 'Tighten dramatic camera sweep while testing Lock Guard on hero & lighting',
  reasoning:
    'Camera track and beats are unlocked so the dramatic low-angle sweep applies cleanly, while locked hero_monolith and lights.all block unauthorized color/intensity overrides.',
  ops: [
    {
      op: 'replaceCameraKeyframes',
      keyframes: [
        { t: 0, pos: [-0.8, 1.8, 6.2], target: [0, 1.3, 0], fov: 40, ease: 'easeInOut' },
        { t: 2, pos: [4.8, 1.6, 3.1], target: [0, 1.35, 0], fov: 36, ease: 'easeInOut' },
        { t: 4, pos: [3.2, 2.7, -4.4], target: [0, 1.3, 0], fov: 34, ease: 'easeInOut' },
        { t: 6, pos: [-3.4, 1.7, 4.6], target: [0, 1.35, 0], fov: 32, ease: 'easeOut' },
      ],
    },
    {
      op: 'updateObjectProps',
      id: 'hero_monolith',
      value: { color: '#22c55e' },
    },
    {
      op: 'upsertLight',
      light: {
        id: 'key',
        name: 'Key Light',
        type: 'directional',
        pos: [5, 8, 5],
        target: [0, 1, 0],
        color: '#fff1db',
        intensity: 9.0,
        castShadow: true,
        visible: true,
      },
    },
    {
      op: 'upsertBeat',
      beat: {
        id: 'beat_hero_hold',
        label: 'Dramatic Hero Lock',
        t: 5.5,
        notes: 'Tighter 32mm sweep settles on locked monolith',
      },
    },
  ],
};
