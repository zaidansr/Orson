import { evaluateCameraAtTime, evaluateObjectAtTime } from '../scene/interpolate';
import {
  CriticResponseSchema,
  ScenePatchSchema,
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
  type CameraKeyframe,
  type CriticResponse,
  type SceneGraph,
  type SceneObject,
  type ScenePatch,
  type ScenePatchOp,
  type Vec3,
  type VisualDiagnostic,
} from '../scene/schema';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function roundVec3(v: Vec3): Vec3 {
  return [round2(v[0]), round2(v[1]), round2(v[2])];
}

function subVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scaleVec3(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function lenVec3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function distVec3(a: Vec3, b: Vec3): number {
  return lenVec3(subVec3(a, b));
}

function findPrimaryObject(scene: SceneGraph): SceneObject | undefined {
  const visible = scene.objects.filter((o) => o.visible);
  const pool = visible.length > 0 ? visible : scene.objects;
  if (pool.length === 0) return undefined;

  const priority = pool.find((o) =>
    /(hero|subject|core|robot|product|center)/i.test(`${o.id} ${o.name}`),
  );
  return priority ?? pool[0];
}

function getTargetAtTime(scene: SceneGraph, t: number): Vec3 {
  const evalCam = evaluateCameraAtTime(scene.camera, t);
  const primary = findPrimaryObject(scene);
  if (!primary) return evalCam.target;
  const evalObj = evaluateObjectAtTime(primary, t);
  // Blend toward hero center if camera target is near origin
  if (lenVec3(evalCam.target) < 0.05) {
    return evalObj.pos;
  }
  return evalCam.target;
}

function buildOrbitWaypoints(
  center: Vec3,
  startPos: Vec3,
  duration: number,
  sweepDeg: number,
  minRadius: number,
  heightOffset = 0.25,
): CameraKeyframe[] {
  const offset = subVec3(startPos, center);
  const horizDist = Math.hypot(offset[0], offset[2]);
  const radius = Math.max(minRadius, horizDist || minRadius);
  const baseAngle = Math.atan2(offset[2], offset[0]);
  const baseY = Math.max(1.2, center[1] + Math.max(0.6, offset[1]) + heightOffset);
  const steps = 4;
  const sweepRad = (sweepDeg * Math.PI) / 180;

  const keyframes: CameraKeyframe[] = [];
  for (let i = 0; i < steps; i++) {
    const frac = i / (steps - 1);
    const angle = baseAngle + sweepRad * frac;
    const t = round2(duration * frac);
    const pos: Vec3 = roundVec3([
      center[0] + Math.cos(angle) * radius,
      baseY + Math.sin(frac * Math.PI) * 0.35,
      center[2] + Math.sin(angle) * radius,
    ]);
    keyframes.push({
      t,
      pos,
      target: roundVec3(center),
      ease: i === 0 ? 'easeOut' : i === steps - 1 ? 'easeIn' : 'easeInOut',
    });
  }
  return keyframes;
}

function buildCriticFixPatch(
  scene: SceneGraph,
  diag: VisualDiagnostic,
): { patch: ScenePatch; agentNote: string } {
  const ops: ScenePatchOp[] = [];
  const notes: string[] = [];
  const duration = scene.meta.duration;
  const ts = Math.min(duration, Math.max(0, round2(diag.timestamp)));
  const cameraLocked = isCameraLocked(scene.locks);

  switch (diag.category) {
    case 'framing': {
      if (!cameraLocked) {
        const evalCam = evaluateCameraAtTime(scene.camera, ts);
        const primary = findPrimaryObject(scene);
        const target = primary
          ? evaluateObjectAtTime(primary, ts).pos
          : evalCam.target;
        const delta = subVec3(evalCam.pos, target);
        const currentDist = Math.max(0.5, lenVec3(delta));
        const unit = scaleVec3(delta, 1 / currentDist);
        const isTooFar = currentDist > 11.5 || /far|distant|small/i.test(diag.detail);
        const desiredDist = isTooFar ? 7.2 : 5.2;
        const nextPos = roundVec3(addVec3(target, scaleVec3(unit, desiredDist)));
        if (nextPos[1] < 1.1) nextPos[1] = 1.4;

        ops.push({
          op: 'setCamera',
          value: { fov: isTooFar ? 34 : 42, pathMode: 'spline' },
        });
        ops.push({
          op: 'upsertCameraKeyframe',
          keyframe: {
            t: ts,
            pos: nextPos,
            target: roundVec3(target),
            fov: isTooFar ? 34 : 42,
            ease: 'easeInOut',
          },
        });
        notes.push(`Adjusted camera framing at t=${ts}s to ${desiredDist}m from subject.`);
      } else {
        ops.push({
          op: 'upsertBeat',
          beat: {
            id: `beat-framing-${Math.round(ts * 10)}`,
            label: 'Reframe Note (Cam Locked)',
            t: ts,
            notes: diag.fixInstruction,
          },
        });
        notes.push('Camera is locked; logged framing note as a beat marker.');
      }
      break;
    }

    case 'composition': {
      if (!cameraLocked) {
        ops.push({ op: 'setCamera', value: { pathMode: 'spline' } });
        if (scene.camera.keyframes.length >= 2) {
          const first = evaluateCameraAtTime(scene.camera, 0);
          const waypoints = buildOrbitWaypoints(
            first.target,
            first.pos,
            duration,
            110,
            4.8,
            0.2,
          );
          ops.push({ op: 'replaceCameraKeyframes', keyframes: waypoints });
        }
        notes.push('Switched camera pathMode to spline with smooth arc waypoints.');
      } else {
        ops.push({
          op: 'upsertBeat',
          beat: {
            id: `beat-comp-${Math.round(ts * 10)}`,
            label: 'Composition Marker',
            t: ts,
            notes: 'Camera track locked; preserved current path.',
          },
        });
        notes.push('Camera is locked; recorded composition beat without altering camera.');
      }
      break;
    }

    case 'lighting': {
      if (!scene.locks.lights.all) {
        const unlockedLight = scene.lights.find((l) => !isLightLocked(scene.locks, l.id));
        if (unlockedLight && /low|dark|intensity/i.test(diag.detail + diag.title)) {
          ops.push({
            op: 'upsertLight',
            light: {
              ...unlockedLight,
              visible: true,
              intensity: round2(Math.max(2.6, unlockedLight.intensity + 1.4)),
            },
          });
          notes.push(`Boosted ${unlockedLight.name} intensity for stronger key contrast.`);
        } else {
          const rimId = 'rim-light-demo';
          const existingRim = scene.lights.find((l) => l.id === rimId);
          if (!existingRim || !isLightLocked(scene.locks, rimId)) {
            ops.push({
              op: 'upsertLight',
              light: {
                id: rimId,
                name: 'Rim Separation Light',
                type: 'directional',
                pos: [-3.8, 4.2, -4.5],
                target: [0, 1, 0],
                color: '#a5b4fc',
                intensity: 2.2,
                castShadow: false,
                visible: true,
              },
            });
            notes.push('Added cool rim separation light behind primary subject.');
          }
        }
      } else if (!isEnvironmentLocked(scene.locks)) {
        ops.push({
          op: 'setEnvironment',
          value: {
            ambientIntensity: round2(Math.min(1.6, scene.environment.ambientIntensity + 0.45)),
          },
        });
        notes.push('Lights are locked; raised environment ambientIntensity instead.');
      } else if (!cameraLocked) {
        ops.push({ op: 'setCamera', value: { fov: 40 } });
        notes.push('Lights and environment are locked; tuned camera FOV to open shadow framing.');
      } else {
        ops.push({
          op: 'upsertBeat',
          beat: {
            id: `beat-light-${Math.round(ts * 10)}`,
            label: 'Lighting Review',
            t: ts,
            notes: diag.fixInstruction,
          },
        });
        notes.push('Lights/environment locked; added beat note for manual lighting pass.');
      }
      break;
    }

    case 'occlusion': {
      if (!cameraLocked) {
        const evalCam = evaluateCameraAtTime(scene.camera, ts);
        const target = evalCam.target;
        const delta = subVec3(evalCam.pos, target);
        const angleRad = (42 * Math.PI) / 180;
        const cos = Math.cos(angleRad);
        const sin = Math.sin(angleRad);
        const rotatedX = delta[0] * cos - delta[2] * sin;
        const rotatedZ = delta[0] * sin + delta[2] * cos;
        const clearedPos = roundVec3([
          target[0] + rotatedX,
          Math.max(1.8, evalCam.pos[1] + 0.65),
          target[2] + rotatedZ,
        ]);
        ops.push({ op: 'setCamera', value: { pathMode: 'spline' } });
        ops.push({
          op: 'upsertCameraKeyframe',
          keyframe: {
            t: ts,
            pos: clearedPos,
            target: roundVec3(target),
            ease: 'easeInOut',
          },
        });
        notes.push(`Orbited camera +42° and elevated at t=${ts}s to clear occlusion.`);
      } else {
        const occluderId = diag.affectedIds.find((id) => !isObjectLocked(scene.locks, id));
        const occluder = scene.objects.find((o) => o.id === occluderId);
        if (occluder) {
          const ev = evaluateObjectAtTime(occluder, ts);
          ops.push({
            op: 'upsertObjectKeyframe',
            id: occluder.id,
            keyframe: {
              t: ts,
              pos: roundVec3([ev.pos[0] + 1.8, ev.pos[1], ev.pos[2]]),
              rot: roundVec3(ev.rotDeg),
              scale: roundVec3(ev.scale),
              ease: 'easeInOut',
            },
          });
          notes.push(`Camera locked; shifted unlocked occluder "${occluder.name}" aside at t=${ts}s.`);
        } else {
          ops.push({
            op: 'upsertBeat',
            beat: {
              id: `beat-occl-${Math.round(ts * 10)}`,
              label: 'Occlusion Note',
              t: ts,
              notes: diag.fixInstruction,
            },
          });
          notes.push('Camera and occluder are locked; logged beat marker.');
        }
      }
      break;
    }

    case 'overlay': {
      const unlockedOverlays = scene.overlays.filter(
        (ov) => !isOverlayLocked(scene.locks, ov.id),
      );
      if (unlockedOverlays.length > 0) {
        let cursor = 0.3;
        for (const ov of unlockedOverlays) {
          const span = Math.min(3.0, Math.max(1.5, ov.end - ov.start));
          const start = round2(Math.min(Math.max(cursor, ov.start), Math.max(0.2, duration - 1.6)));
          const end = round2(Math.min(duration - 0.1, start + span));
          ops.push({
            op: 'upsertOverlay',
            overlay: {
              ...ov,
              start,
              end,
              bgOpacity: Math.max(0.72, ov.bgOpacity),
            },
          });
          cursor = end + 0.25;
        }
        notes.push('De-conflicted and tightened overlay windows for legibility.');
      } else {
        ops.push({
          op: 'upsertBeat',
          beat: {
            id: `beat-overlay-${Math.round(ts * 10)}`,
            label: 'Overlay Timing Note',
            t: ts,
            notes: diag.fixInstruction,
          },
        });
        notes.push('Overlays are locked; logged timing note as beat.');
      }
      break;
    }

    case 'pacing': {
      const longOverlay = scene.overlays.find(
        (ov) =>
          (diag.affectedIds.includes(ov.id) || ov.end - ov.start > 4.5) &&
          !isOverlayLocked(scene.locks, ov.id),
      );
      if (longOverlay) {
        ops.push({
          op: 'upsertOverlay',
          overlay: {
            ...longOverlay,
            end: round2(Math.min(longOverlay.end, longOverlay.start + 3.2)),
          },
        });
        notes.push(`Trimmed "${longOverlay.text}" overlay duration to <= 3.2s.`);
      } else if (!cameraLocked) {
        const holdTime = round2(Math.min(duration * 0.72, Math.max(1.0, ts)));
        const cam = evaluateCameraAtTime(scene.camera, holdTime);
        ops.push({
          op: 'upsertCameraKeyframe',
          keyframe: {
            t: holdTime,
            pos: roundVec3(cam.pos),
            target: roundVec3(cam.target),
            fov: round2(cam.fov),
            ease: 'hold',
          },
        });
        notes.push(`Added dramatic hold keyframe at t=${holdTime}s.`);
      } else {
        ops.push({
          op: 'upsertBeat',
          beat: {
            id: `beat-pace-${Math.round(ts * 10)}`,
            label: 'Hero Hold',
            t: ts,
            notes: 'Pacing hold beat.',
          },
        });
        notes.push('Added pacing beat marker.');
      }
      break;
    }

    case 'continuity': {
      const targetObj = scene.objects.find(
        (o) =>
          (diag.affectedIds.includes(o.id) || !o.assetSpec) &&
          !isObjectLocked(scene.locks, o.id),
      );
      if (targetObj) {
        ops.push({
          op: 'updateObjectProps',
          id: targetObj.id,
          value: {
            assetSpec: `${targetObj.geometry} hero asset; brushed PBR finish (${targetObj.color}) for Codex/Astra look-dev`,
            motionNotes: targetObj.motionNotes || 'Maintain consistent pivot & silhouette across shots.',
          },
        });
        notes.push(`Documented assetSpec on "${targetObj.name}" for downstream continuity.`);
      } else {
        ops.push({
          op: 'setMeta',
          value: {
            styleSpec: scene.meta.styleSpec || 'Dark studio key/rim look-dev with crisp hero silhouette.',
            shotGoal: scene.meta.shotGoal || 'Preserve hero asset continuity across storyboard cuts.',
          },
        });
        notes.push('Objects locked; updated scene meta.styleSpec for continuity handoff.');
      }
      break;
    }
  }

  const patch = ScenePatchSchema.parse({
    summary: `Critic Fix (${diag.category}): ${diag.title}`,
    reasoning: diag.fixInstruction,
    ops,
  });

  return {
    patch,
    agentNote: notes.join(' ') || `Applied targeted ${diag.category} fix.`,
  };
}

const COLOR_KEYWORDS: Array<{ pattern: RegExp; hex: string; label: string }> = [
  { pattern: /\bgreen\b/i, hex: '#22c55e', label: 'emerald green' },
  { pattern: /\bred\b/i, hex: '#ef4444', label: 'crimson red' },
  { pattern: /\bblue\b/i, hex: '#3b82f6', label: 'cobalt blue' },
  { pattern: /\bcyan\b|\bteal\b/i, hex: '#06b6d4', label: 'cyan' },
  { pattern: /\bgold\b|\bamber\b|\byellow\b/i, hex: '#f59e0b', label: 'warm gold' },
  { pattern: /\bpurple\b|\bviolet\b/i, hex: '#a855f7', label: 'violet' },
  { pattern: /\borange\b/i, hex: '#f97316', label: 'amber orange' },
  { pattern: /\bwhite\b|\bsilver\b/i, hex: '#e2e8f0', label: 'silver white' },
];

/**
 * Deterministic local Director Agent for Demo Mode and unit tests.
 */
export function runDemoDirector(
  scene: SceneGraph,
  prompt: string,
  fromCriticDiagnostic?: VisualDiagnostic,
): { patch: ScenePatch; agentNote: string } {
  if (fromCriticDiagnostic) {
    return buildCriticFixPatch(scene, fromCriticDiagnostic);
  }

  const lower = prompt.toLowerCase();
  const duration = scene.meta.duration;
  const ops: ScenePatchOp[] = [];
  const notes: string[] = [];
  const primary = findPrimaryObject(scene);
  const startCam = evaluateCameraAtTime(scene.camera, 0);
  const endCam = evaluateCameraAtTime(scene.camera, duration);
  const target = getTargetAtTime(scene, 0);

  // 1. Recolor / object modification (including intentional lock-test trigger when requested)
  const matchedColor = COLOR_KEYWORDS.find((c) => c.pattern.test(prompt));
  const asksRecolor = /\brecolor\b|\bcolor\b|\bpaint\b|\bhero\b/i.test(prompt) && matchedColor;
  const asksHeroMod = /\block\b/i.test(lower) && /\bhero\b/i.test(lower);

  if (primary && (asksRecolor || (matchedColor && /\bobject|mesh|cube|sphere|box|capsule|cylinder\b/i.test(lower)) || asksHeroMod)) {
    const nextColor = matchedColor?.hex ?? '#22c55e';
    ops.push({
      op: 'updateObjectProps',
      id: primary.id,
      value: { color: nextColor },
    });
    notes.push(
      `Requested color update on "${primary.name}" (${primary.id}) to ${matchedColor?.label ?? nextColor}.`,
    );
  }

  // 2. Camera orbit / 180 / 360 / arc
  if (/\borbit\b|\b180\b|\b360\b|\barc\b|\bturntable\b|\bsweep\b/i.test(lower)) {
    const sweep = /\b360\b/.test(lower) ? 270 : /\b180\b/.test(lower) ? 180 : 135;
    const waypoints = buildOrbitWaypoints(target, startCam.pos, duration, sweep, 4.8);
    ops.push({ op: 'setCamera', value: { pathMode: 'spline' } });
    ops.push({ op: 'replaceCameraKeyframes', keyframes: waypoints });
    notes.push(`Built ${sweep}° spline camera orbit with ${waypoints.length} waypoints around target.`);
  } else if (/\bcloser\b|\bpush\b|\bzoom in\b|\bdolly in\b|\btight\b/i.test(lower)) {
    // 3. Push / closer
    const delta = subVec3(endCam.pos, target);
    const dist = Math.max(0.5, lenVec3(delta));
    const unit = scaleVec3(delta, 1 / dist);
    const nextPos = roundVec3(addVec3(target, scaleVec3(unit, 3.9)));
    ops.push({ op: 'setCamera', value: { fov: 32, pathMode: 'spline' } });
    ops.push({
      op: 'upsertCameraKeyframe',
      keyframe: {
        t: duration,
        pos: nextPos,
        target: roundVec3(target),
        fov: 32,
        ease: 'easeInOut',
      },
    });
    notes.push('Pushed camera closer to subject with tighter 32° lens.');
  } else if (/\bwide\b|\bpull\b|\bzoom out\b|\bestablishing\b/i.test(lower)) {
    // 4. Pull back / wide
    const delta = subVec3(endCam.pos, target);
    const dist = Math.max(0.5, lenVec3(delta));
    const unit = scaleVec3(delta, 1 / dist);
    const nextPos = roundVec3(addVec3(target, scaleVec3(unit, 8.6)));
    nextPos[1] = round2(Math.max(2.6, nextPos[1] + 0.8));
    ops.push({ op: 'setCamera', value: { fov: 48, pathMode: 'spline' } });
    ops.push({
      op: 'upsertCameraKeyframe',
      keyframe: {
        t: duration,
        pos: nextPos,
        target: roundVec3(target),
        fov: 48,
        ease: 'easeOut',
      },
    });
    notes.push('Pulled camera wide to 8.6m with 48° FOV.');
  }

  // 5. Slower / hold / pacing
  if (/\bslower\b|\bslow\b|\bhold\b|\bpause\b|\blinger\b/i.test(lower)) {
    const newDuration = /\bslower\b|\bslow\b/.test(lower)
      ? round2(Math.min(14, duration + 2))
      : duration;
    if (newDuration !== duration) {
      ops.push({ op: 'setMeta', value: { duration: newDuration } });
    }
    const holdT = round2(newDuration * 0.7);
    const midCam = evaluateCameraAtTime(scene.camera, Math.min(duration, holdT));
    ops.push({
      op: 'upsertCameraKeyframe',
      keyframe: {
        t: holdT,
        pos: roundVec3(midCam.pos),
        target: roundVec3(midCam.target),
        fov: round2(midCam.fov),
        ease: 'hold',
      },
    });
    ops.push({
      op: 'upsertBeat',
      beat: {
        id: 'beat-hold',
        label: 'Hero Hold',
        t: holdT,
        notes: 'Linger on hero silhouette.',
      },
    });
    notes.push(`Added hero hold pacing beat at t=${holdT}s.`);
  }

  // 6. Lighting / mood
  if (/\bbright\b|\blight\b|\bwarm\b|\bmoody\b|\bdark\b|\brim\b/i.test(lower)) {
    const isDarkMood = /\bmoody\b|\bdark\b/.test(lower);
    const isWarm = /\bwarm\b/.test(lower);
    const keyLight = scene.lights[0];

    if (keyLight) {
      ops.push({
        op: 'upsertLight',
        light: {
          ...keyLight,
          visible: true,
          color: isWarm ? '#ffd2a1' : isDarkMood ? '#93c5fd' : '#ffffff',
          intensity: isDarkMood
            ? round2(Math.max(1.2, keyLight.intensity * 0.75))
            : round2(Math.min(8, keyLight.intensity + 1.5)),
        },
      });
      notes.push(
        isDarkMood
          ? `Dialed "${keyLight.name}" for moody contrast.`
          : `Boosted "${keyLight.name}" brightness${isWarm ? ' with warm key tone' : ''}.`,
      );
    } else {
      ops.push({
        op: 'upsertLight',
        light: {
          id: 'key-light-demo',
          name: 'Studio Key Light',
          type: 'directional',
          pos: [4, 6, 4],
          target: [0, 1, 0],
          color: isWarm ? '#ffd2a1' : '#ffffff',
          intensity: isDarkMood ? 1.8 : 3.2,
          castShadow: true,
          visible: true,
        },
      });
      notes.push('Added studio key light.');
    }

    if (isDarkMood || isWarm) {
      ops.push({
        op: 'setEnvironment',
        value: {
          background: isDarkMood ? '#090b10' : '#141118',
          ambientIntensity: isDarkMood ? 0.25 : 0.55,
        },
      });
      notes.push('Adjusted environment backdrop and ambient fill.');
    }
  }

  // 7. Overlay / title / caption
  if (/\btitle\b|\bcaption\b|\boverlay\b|\blower-third\b|\bcallout\b/i.test(lower)) {
    const quoted = prompt.match(/["']([^"']{2,60})["']/)?.[1];
    const isTitle = /\btitle\b/.test(lower);
    const text = quoted ?? (isTitle ? scene.meta.title : `${scene.meta.title} — Hero Reveal`);
    ops.push({
      op: 'upsertOverlay',
      overlay: {
        id: isTitle ? 'overlay-title' : 'overlay-callout',
        text,
        subtitle: isTitle ? scene.meta.shotGoal : undefined,
        start: 0.4,
        end: round2(Math.max(1.8, Math.min(duration - 0.2, 3.6))),
        position: isTitle ? 'center' : 'bottom-left',
        variant: isTitle ? 'title' : 'lower-third',
        color: '#f8fafc',
        bgOpacity: 0.72,
        transition: 'fade',
      },
    });
    notes.push(`Added ${isTitle ? 'title' : 'lower-third'} overlay "${text}".`);
  }

  // 8. Fallback if nothing matched
  if (ops.length === 0) {
    if (!isCameraLocked(scene.locks)) {
      const midT = round2(duration * 0.5);
      const midCam = evaluateCameraAtTime(scene.camera, midT);
      ops.push({ op: 'setCamera', value: { pathMode: 'spline' } });
      ops.push({
        op: 'upsertCameraKeyframe',
        keyframe: {
          t: midT,
          pos: roundVec3([midCam.pos[0] + 0.8, Math.max(1.5, midCam.pos[1] + 0.3), midCam.pos[2]]),
          target: roundVec3(target),
          ease: 'easeInOut',
        },
      });
      notes.push(`Refined spline camera arc at t=${midT}s for "${prompt.trim()}".`);
    } else {
      ops.push({
        op: 'upsertBeat',
        beat: {
          id: 'beat-direction',
          label: 'Director Note',
          t: round2(duration * 0.5),
          notes: prompt.trim().slice(0, 120),
        },
      });
      notes.push('Camera is locked; logged direction as a midpoint beat marker.');
    }
  }

  const patch = ScenePatchSchema.parse({
    summary: notes[0] ?? `Applied direction: ${prompt.trim().slice(0, 60)}`,
    reasoning: `Demo Director interpreted "${prompt.trim()}" against current SceneGraph IR.`,
    ops,
  });

  return {
    patch,
    agentNote: notes.join(' '),
  };
}

/**
 * Deterministic local Visual Critic Agent for Demo Mode and unit tests.
 * Analyzes evaluated camera geometry, lighting, overlays, occlusion, and asset continuity.
 */
export function runDemoCritic(
  scene: SceneGraph,
  shotId: string,
  totalShots = 1,
): CriticResponse {
  const diagnostics: VisualDiagnostic[] = [];
  const duration = scene.meta.duration;

  const sampleTimes = Array.from(
    new Set([
      0,
      round2(duration * 0.5),
      round2(duration),
      ...scene.beats.map((b) => round2(Math.min(duration, Math.max(0, b.t)))),
    ]),
  ).sort((a, b) => a - b);

  // 1. Framing distance check
  let minDist = Infinity;
  let minDistT = 0;
  let maxDist = 0;
  let maxDistT = 0;

  for (const t of sampleTimes) {
    const cam = evaluateCameraAtTime(scene.camera, t);
    const d = distVec3(cam.pos, cam.target);
    if (d < minDist) {
      minDist = d;
      minDistT = t;
    }
    if (d > maxDist) {
      maxDist = d;
      maxDistT = t;
    }
  }

  if (minDist < 3.6) {
    diagnostics.push({
      id: `${shotId}-diag-framing-close`,
      severity: minDist < 2.4 ? 'critical' : 'warning',
      shotId,
      timestamp: minDistT,
      category: 'framing',
      title: 'Camera frames too tight on subject',
      detail: `Camera approaches within ${round2(minDist)}m of target at t=${minDistT}s (< 3.6m safe margin).`,
      affectedIds: ['camera'],
      canFixRespectingLocks: !isCameraLocked(scene.locks),
      fixInstruction: `Pull camera back to >= 5.0m from target at t=${minDistT}s or widen FOV to 42°.`,
    });
  } else if (maxDist > 11.5) {
    diagnostics.push({
      id: `${shotId}-diag-framing-far`,
      severity: 'suggestion',
      shotId,
      timestamp: maxDistT,
      category: 'framing',
      title: 'Subject reads small in wide frame',
      detail: `Camera distance reaches ${round2(maxDist)}m at t=${maxDistT}s (> 11.5m), reducing hero silhouette weight.`,
      affectedIds: ['camera'],
      canFixRespectingLocks: !isCameraLocked(scene.locks),
      fixInstruction: `Move camera closer (~7.2m) at t=${maxDistT}s or tighten FOV to 34°.`,
    });
  }

  // 2. Camera pathMode linear check
  if (scene.camera.pathMode === 'linear' && scene.camera.keyframes.length >= 3) {
    diagnostics.push({
      id: `${shotId}-diag-linear-path`,
      severity: 'warning',
      shotId,
      timestamp: round2(duration * 0.5),
      category: 'composition',
      title: 'Linear camera path cuts across arc',
      detail: `Camera uses pathMode="linear" across ${scene.camera.keyframes.length} keyframes, which can slice awkwardly near the subject.`,
      affectedIds: ['camera'],
      canFixRespectingLocks: !isCameraLocked(scene.locks),
      fixInstruction: 'Switch camera.pathMode to "spline" so orbital keyframes interpolate smoothly.',
    });
  }

  // 3. Lighting intensity & rim separation checks
  const visibleLights = scene.lights.filter((l) => l.visible);
  const totalIntensity = visibleLights.reduce((acc, l) => acc + l.intensity, 0);
  const lightsAllLocked = scene.locks.lights.all;

  if (totalIntensity < 1.5) {
    diagnostics.push({
      id: `${shotId}-diag-lighting-low`,
      severity: totalIntensity < 0.8 ? 'critical' : 'warning',
      shotId,
      timestamp: 0,
      category: 'lighting',
      title: 'Scene illumination is under-exposed',
      detail: `Total visible light intensity is ${round2(totalIntensity)} (< 1.5), flattening subject form.`,
      affectedIds: visibleLights.map((l) => l.id),
      canFixRespectingLocks: !lightsAllLocked,
      fixInstruction: lightsAllLocked
        ? 'Lights are locked; raise environment.ambientIntensity or adjust framing contrast.'
        : `Boost primary key light intensity >= 2.6 or add a studio key light.`,
    });
  } else if (visibleLights.length < 2) {
    diagnostics.push({
      id: `${shotId}-diag-lighting-rim`,
      severity: 'suggestion',
      shotId,
      timestamp: 0,
      category: 'lighting',
      title: 'Single-light rig lacks rim separation',
      detail: `Only ${visibleLights.length} visible light detected; a rim/back light will separate the hero silhouette from the backdrop.`,
      affectedIds: visibleLights.map((l) => l.id),
      canFixRespectingLocks: !lightsAllLocked,
      fixInstruction: 'Add a secondary directional rim light behind the target at intensity ~2.2.',
    });
  }

  // 4. Overlay overlap & pacing checks
  const sortedOverlays = [...scene.overlays].sort((a, b) => a.start - b.start);
  for (let i = 0; i < sortedOverlays.length - 1; i++) {
    const a = sortedOverlays[i];
    const b = sortedOverlays[i + 1];
    if (a.start < b.end && b.start < a.end) {
      diagnostics.push({
        id: `${shotId}-diag-overlay-overlap-${i}`,
        severity: 'warning',
        shotId,
        timestamp: round2(b.start),
        category: 'overlay',
        title: 'Overlapping text overlays reduce legibility',
        detail: `Overlays "${a.text}" and "${b.text}" overlap around t=${round2(b.start)}s.`,
        affectedIds: [a.id, b.id],
        canFixRespectingLocks:
          !isOverlayLocked(scene.locks, a.id) || !isOverlayLocked(scene.locks, b.id),
        fixInstruction: `Sequence overlays "${a.id}" and "${b.id}" cleanly without overlapping time windows.`,
      });
      break;
    }
  }

  for (const ov of sortedOverlays) {
    if (ov.end - ov.start > 4.5) {
      diagnostics.push({
        id: `${shotId}-diag-overlay-long-${ov.id}`,
        severity: 'suggestion',
        shotId,
        timestamp: round2(ov.start),
        category: 'pacing',
        title: 'Overlay lingers longer than 4.5s',
        detail: `Overlay "${ov.text}" stays onscreen for ${round2(ov.end - ov.start)}s, slowing perceived pacing.`,
        affectedIds: [ov.id],
        canFixRespectingLocks: !isOverlayLocked(scene.locks, ov.id),
        fixInstruction: `Trim overlay "${ov.id}" end time to <= ${round2(ov.start + 3.2)}s.`,
      });
      break;
    }
  }

  // 5. Occlusion heuristic check
  const visibleObjects = scene.objects.filter((o) => o.visible);
  const flaggedOccluders = new Set<string>();

  for (const t of sampleTimes) {
    const cam = evaluateCameraAtTime(scene.camera, t);
    const ray = subVec3(cam.target, cam.pos);
    const rayLen = lenVec3(ray);
    if (rayLen < 0.25) continue;
    const dir = scaleVec3(ray, 1 / rayLen);

    for (const obj of visibleObjects) {
      if (flaggedOccluders.has(obj.id)) continue;
      const ev = evaluateObjectAtTime(obj, t);
      // Skip object if it is essentially the framing target itself
      if (distVec3(ev.pos, cam.target) <= 0.7) continue;

      const toObj = subVec3(ev.pos, cam.pos);
      const proj = dotVec3(toObj, dir);
      if (proj <= 0.5 || proj >= rayLen - 0.65) continue;

      const closestPoint = addVec3(cam.pos, scaleVec3(dir, proj));
      const perpDist = distVec3(ev.pos, closestPoint);
      const approxRadius = Math.max(ev.scale[0], ev.scale[1], ev.scale[2]) * 0.55;

      if (perpDist < approxRadius) {
        flaggedOccluders.add(obj.id);
        diagnostics.push({
          id: `${shotId}-diag-occlusion-${obj.id}`,
          severity: 'warning',
          shotId,
          timestamp: t,
          category: 'occlusion',
          title: `Object "${obj.name}" occludes camera sightline`,
          detail: `"${obj.name}" (${obj.id}) crosses between camera and target at t=${t}s.`,
          affectedIds: [obj.id, 'camera'],
          canFixRespectingLocks:
            !isCameraLocked(scene.locks) || !isObjectLocked(scene.locks, obj.id),
          fixInstruction: `Orbit or elevate camera at t=${t}s to clear line-of-sight past "${obj.id}".`,
        });
      }
    }
  }

  // 6. Continuity / assetSpec check
  if (totalShots >= 1) {
    const missingSpecs = visibleObjects.filter(
      (o) => !o.assetSpec || o.assetSpec.trim().length === 0,
    );
    if (missingSpecs.length > 0) {
      const targetIds = missingSpecs.slice(0, 2).map((o) => o.id);
      diagnostics.push({
        id: `${shotId}-diag-continuity-spec`,
        severity: 'suggestion',
        shotId,
        timestamp: 0,
        category: 'continuity',
        title: 'Missing assetSpec on scene objects',
        detail: `${missingSpecs.map((o) => o.name).slice(0, 2).join(', ')} lack assetSpec metadata for downstream Codex/Astra/Ada look-dev.`,
        affectedIds: targetIds,
        canFixRespectingLocks: targetIds.some((id) => !isObjectLocked(scene.locks, id)),
        fixInstruction: `Add descriptive assetSpec notes on ${targetIds.join(', ')} for cross-shot continuity.`,
      });
    }
  }

  const penalty = diagnostics.reduce((sum, d) => {
    if (d.severity === 'critical') return sum + 18;
    if (d.severity === 'warning') return sum + 10;
    return sum + 4;
  }, 0);

  const overallScore = Math.max(35, Math.min(98, 96 - penalty));
  const summary =
    diagnostics.length === 0
      ? 'Clean framing, balanced lighting, and lock-safe pacing across all beats.'
      : `Score ${overallScore}/100 with ${diagnostics.length} diagnostic${
          diagnostics.length === 1 ? '' : 's'
        } (${diagnostics[0].title}).`;

  return CriticResponseSchema.parse({
    overallScore,
    summary,
    diagnostics,
    provider: 'demo',
    model: 'orson-demo-v1',
  });
}
