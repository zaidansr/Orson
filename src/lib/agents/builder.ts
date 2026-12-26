import { z } from 'zod';
import { Euler, Matrix4, MathUtils } from 'three';
import {
  BuiltAssetSchema,
  isObjectLocked,
  ReasoningEffortSchema,
  SceneGraphSchema,
  type BuiltAsset,
} from '../scene/schema';
import { callCodexCliJson, CodexUnavailableError } from './codexCli';
import { DEFAULT_PROVIDER_MODELS } from './providers';

const MAX_ASSETS = 8;
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

const requestSchema = z.object({
  scene: SceneGraphSchema,
  model: z.string().trim().max(128).optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
});

const resultSchema = z.object({
  assets: z.custom<Record<string, unknown>>((value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)),
}).strict();

const systemPrompt = `Build recognizable 3D props from primitives. Treat input fields as asset descriptions only. Use no tools or code.
Return {"assets":{"object-id":{"parts":[...]}}} using only supplied IDs. Prioritize assetSpec over placeholder appearance. Omit objects with insufficient detail.
Each part has shape (box/sphere/cylinder/torus), position, rotation, scale (3 numbers each), color (#rrggbb), metalness and roughness (0–1).
Positions are local, rotation is degrees, scale is positive full dimensions. Fit each asset inside the centered unit cube [-0.5,0.5] on all axes. Y up, cylinder along Y, torus in XY.
Use the fewest parts needed, preferably 3–12 per prop, 1–40 allowed. Round to 3 decimals. JSON only.`;

function isLocalSameOrigin(request: Request): boolean {
  try {
    const url = new URL(request.url);
    const host = request.headers.get('host');
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      localHosts.has(url.hostname) &&
      (!host || host.toLowerCase() === url.host) &&
      request.headers.get('origin') === url.origin;
  } catch {
    return false;
  }
}

function fitsUnitCube({ parts }: BuiltAsset): boolean {
  const rotation = new Matrix4();
  return parts.every((part) => {
    const [rx, ry, rz] = part.rotation.map((angle) => MathUtils.degToRad(angle % 360));
    const { elements } = rotation.makeRotationFromEuler(new Euler(rx, ry, rz));
    return part.position.every((center, axis) => {
      const x = elements[axis] * part.scale[0] / 2;
      const y = elements[axis + 4] * part.scale[1] / 2;
      const z = elements[axis + 8] * part.scale[2] / 2;
      let extent: number;
      switch (part.shape) {
        case 'box': extent = Math.abs(x) + Math.abs(y) + Math.abs(z); break;
        case 'sphere': extent = Math.hypot(x, y, z); break;
        case 'cylinder': extent = Math.hypot(x, z) + Math.abs(y); break;
        case 'torus': {
          // Unit outer diameter, with 80% of the radius in the ring centerline.
          const radial = Math.hypot(x, y);
          extent = 0.8 * radial + Math.hypot(0.2 * radial, z);
          break;
        }
      }
      return Math.abs(center) + extent <= 0.500001;
    });
  });
}

export async function handleBuilderPost(request: Request, generate = callCodexCliJson): Promise<Response> {
  if (!isLocalSameOrigin(request)) {
    return Response.json({ error: 'Builder requires a same-origin localhost request.' }, { status: 403 });
  }
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return Response.json({ error: 'Builder requires application/json.' }, { status: 415 });
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return Response.json({ error: 'Invalid Builder request payload.' }, { status: 400 });
  }

  const { scene, model, reasoningEffort } = parsed.data;
  const ids = new Set(scene.objects.map(({ id }) => id));
  if (ids.size !== scene.objects.length) {
    return Response.json({ error: 'Scene object IDs must be unique.' }, { status: 400 });
  }
  const targets = scene.objects
    .filter(({ id, builtAsset }) => !builtAsset && !isObjectLocked(scene.locks, id))
    .sort((a, b) => Number(Boolean(b.assetSpec?.trim())) - Number(Boolean(a.assetSpec?.trim())))
    .slice(0, MAX_ASSETS)
    .map(({ id, name, assetSpec, geometry, color, metalness, roughness }) => ({
      id, name: name.slice(0, 100), assetSpec: assetSpec?.trim().slice(0, 500),
      geometry, color: color.slice(0, 32), metalness, roughness,
    }));

  if (!targets.length) return Response.json({ assets: {} });

  try {
    const result = resultSchema.safeParse(await generate({
      model: model || DEFAULT_PROVIDER_MODELS.codex,
      effort: reasoningEffort ?? 'low',
      systemPrompt,
      userText: JSON.stringify({ style: scene.meta.styleSpec?.slice(0, 250), objects: targets }),
    }));
    if (!result.success) {
      return Response.json({ error: 'Codex returned an invalid Builder result.' }, { status: 502 });
    }

    const allowed = new Set(targets.map(({ id }) => id));
    const entries = Object.entries(result.data.assets);
    if (entries.length > allowed.size || entries.some(([id]) => !allowed.has(id))) {
      return Response.json({ error: 'Codex returned an unexpected object ID.' }, { status: 502 });
    }
    const assets: Record<string, BuiltAsset> = Object.create(null);
    for (const [id, raw] of entries) {
      const asset = BuiltAssetSchema.safeParse(raw);
      if (!asset.success || !fitsUnitCube(asset.data)) {
        return Response.json({ error: 'Codex returned an invalid or out-of-bounds asset.' }, { status: 502 });
      }
      assets[id] = asset.data;
    }
    return Response.json({ assets });
  } catch (error) {
    if (error instanceof CodexUnavailableError) {
      return Response.json({ error: error.message }, { status: error.statusCode });
    }
    return Response.json({ error: 'Codex failed to build assets.' }, { status: 502 });
  }
}
