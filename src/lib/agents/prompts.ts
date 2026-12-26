import type { SceneGraph } from '../scene/schema';

/**
 * Rough token count estimator (~4 characters per token, minimum 1).
 */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function roundFloat(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function compactValue(value: unknown, preserveEmptyArray = false): unknown {
  if (typeof value === 'number') {
    return roundFloat(value);
  }
  if (typeof value === 'string') {
    return value === '' ? undefined : value;
  }
  if (value === null || value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    const compacted = value
      .map((item) => compactValue(item, false))
      .filter((item) => item !== undefined);
    if (compacted.length === 0 && !preserveEmptyArray) {
      return undefined;
    }
    return compacted;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      const keepEmpty = key === 'locks' || key === 'objects' || key === 'lights';
      const next = compactValue(raw, keepEmpty);
      if (next !== undefined) {
        out[key] = next;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return value;
}

/**
 * Serializes a SceneGraph into compact JSON with 2-decimal rounded floats
 * and empty optional fields trimmed to conserve LLM prompt tokens.
 */
export function serializeSceneForAgent(scene: SceneGraph): string {
  const compacted = compactValue(
    {
      meta: scene.meta,
      locks: {
        camera: scene.locks.camera,
        environment: scene.locks.environment,
        lights: {
          all: scene.locks.lights.all,
          ids: scene.locks.lights.ids,
        },
        objects: {
          all: scene.locks.objects.all,
          ids: scene.locks.objects.ids,
        },
        overlays: {
          all: scene.locks.overlays.all,
          ids: scene.locks.overlays.ids,
        },
      },
      environment: scene.environment,
      beats: scene.beats,
      camera: scene.camera,
      lights: scene.lights,
      objects: scene.objects.map(({ builtAsset, ...object }) => ({ ...object, builtParts: builtAsset?.parts.length })),
      overlays: scene.overlays,
    },
    true,
  );
  return JSON.stringify(compacted);
}

/**
 * Ultra-compact system prompt for the Director Agent.
 */
export function buildDirectorSystemPrompt(): string {
  return [
    'You are Orson Director, a 3D cinematography agent.',
    'Return ONLY strict JSON: {"patch":{"summary":string,"reasoning"?:string,"ops":ScenePatchOp[]},"agentNote":string}.',
    'Allowed ops: setMeta, setEnvironment, setCamera, upsertCameraKeyframe, deleteCameraKeyframe, replaceCameraKeyframes, upsertObject, updateObjectProps, deleteObject, upsertObjectKeyframe, deleteObjectKeyframe, upsertLight, deleteLight, upsertOverlay, deleteOverlay, upsertBeat, deleteBeat.',
    'Rules:',
    '- Obey locks: NEVER emit ops targeting locked tracks/IDs unless strictly unavoidable; prefer unlocked camera/overlay/beat/environment alternatives.',
    '- Store all object rotations (rot) in DEGREES.',
    '- For camera orbits, set camera.pathMode="spline" and use 3-4 orbital waypoints around target so paths arc cleanly and never cut through origin.',
    '- Emit minimal semantic ops grounded in existing IDs and duration.',
  ].join('\n');
}

/**
 * Ultra-compact system prompt for the Visual Critic Agent.
 */
export function buildCriticSystemPrompt(): string {
  return [
    'You are Orson Visual Critic inspecting beat keyframe images, compact SceneGraph IR, and active locks.',
    'Return ONLY strict JSON: {"overallScore":number(0-100),"summary":string,"diagnostics":VisualDiagnostic[]}.',
    'VisualDiagnostic: {"id":string,"severity":"critical"|"warning"|"suggestion","shotId":string,"timestamp":number,"category":"framing"|"occlusion"|"lighting"|"composition"|"pacing"|"continuity"|"overlay","title":string,"detail":string,"affectedIds":string[],"canFixRespectingLocks":boolean,"fixInstruction":string}.',
    'Evaluate framing, occlusion, lighting contrast, composition, pacing, continuity, and overlay legibility.',
    'Set canFixRespectingLocks accurately against scene.locks and write actionable fixInstruction citing exact IDs and timestamps.',
  ].join('\n');
}
