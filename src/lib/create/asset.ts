import { z } from 'zod';
import { callCodexCliJson } from '../agents/codexCli';
import { DEFAULT_PROVIDER_MODELS } from '../agents/providers';

const coord = z.number().finite().min(-20).max(20);
const size = z.number().min(0.00001).max(20);
const unit = z.number().min(0).max(1);
const count = (min: number, max: number) => z.number().int().min(min).max(max);
const vec2 = z.tuple([coord, coord]);
const vec3 = z.tuple([coord, coord, coord]);
const dimensions = z.tuple([size, size, size]);
const id = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const transform = {
  location: vec3.optional(),
  rotation: vec3.optional(),
};
const solid = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('box'), size: dimensions }),
  z.object({ kind: z.literal('ellipsoid'), size: dimensions }),
  z.object({ kind: z.literal('cylinder'), radius: size, depth: size, segments: count(8, 192).optional() }),
]);
const geometry = z.discriminatedUnion('kind', [
  ...solid.options,
  z.object({
    kind: z.literal('contour'),
    // A superellipse at each height. Optional offsets allow asymmetric silhouettes.
    levels: z
      .array(z.union([z.tuple([coord, size, size]), z.tuple([coord, size, size, coord, coord])]))
      .min(2)
      .max(96),
    exponent: z.number().min(1).max(8).optional(),
    closed: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('lathe'),
    profile: z
      .array(z.tuple([z.number().min(0).max(20), coord]))
      .min(2)
      .max(256),
    segments: count(8, 192).optional(),
    closed: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('loft'),
    rings: z.array(z.array(vec3).min(3).max(96)).min(2).max(128),
    cap: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('sweep'),
    path: z.array(vec3).min(2).max(256),
    radii: z.array(size).min(1).max(256),
    sides: count(3, 96).optional(),
    closed: z.boolean().optional(),
    section: z.array(vec2).min(3).max(96).optional(),
  }),
  z.object({
    kind: z.literal('mesh'),
    vertices: z.array(vec3).min(3).max(12000),
    faces: z
      .array(z.array(count(0, 11999)).min(3).max(64))
      .min(1)
      .max(12000),
  }),
  z.object({
    kind: z.literal('text'),
    text: z.string().min(1).max(160),
    size,
    extrusion: size.optional(),
    bevel: size.optional(),
  }),
]);
const shape = z.object({
  ...transform,
  geometry,
  bevel: z.object({ width: size, segments: count(1, 12).optional(), angle: coord.optional() }).optional(),
  smooth: z.boolean().optional(),
  subdivision: count(1, 2).optional(),
  instances: z.array(z.object(transform)).min(1).max(128).optional(),
  cutouts: z
    .array(z.object({ ...transform, geometry: solid }))
    .max(16)
    .optional(),
});
const part = z.object({
  id,
  name: z.string().trim().min(1).max(100),
  color,
  metalness: unit,
  roughness: unit,
  parentId: id.optional(),
  pivot: vec3,
  material: z
    .object({
      transmission: unit.optional(),
      coat: unit.optional(),
      ior: z.number().min(1).max(3).optional(),
      pattern: z
        .object({
          kind: z.enum(['noise', 'bands', 'checker']),
          color,
          scale: z.number().min(0.00001).max(2000),
          bump: unit.optional(),
        })
        .optional(),
    })
    .optional(),
  shapes: z.array(shape).min(1).max(64),
});

export type Part = z.infer<typeof part>;
export type Asset = { parts: Part[] };

export const AssetSchema = z
  .object({ parts: z.array(part).min(1).max(120) })
  .superRefine(({ parts }, ctx) => {
    const parents = new Map(parts.map(({ id, parentId }) => [id, parentId]));
    let objects = 0;
    let elements = 0;
    const seen = new Set<string>();
    parts.forEach((part, index) => {
      const issue = (message: string, path: (string | number)[] = []) =>
        ctx.addIssue({ code: 'custom', path: ['parts', index, ...path], message });
      if (seen.has(part.id)) issue('Duplicate part ID', ['id']);
      seen.add(part.id);
      const ancestors = new Set([part.id]);
      for (let parent = part.parentId; parent; parent = parents.get(parent)) {
        if (!parents.has(parent) || ancestors.has(parent)) {
          issue('Parent ID must exist and ancestry must be acyclic', ['parentId']);
          break;
        }
        ancestors.add(parent);
      }
      part.shapes.forEach(({ geometry: g, instances, subdivision, cutouts }, shapeIndex) => {
        const invalid = (message: string) => issue(message, ['shapes', shapeIndex, 'geometry']);
        if (g.kind === 'loft' && g.rings.some((ring) => ring.length !== g.rings[0].length)) {
          invalid('Loft rings must have the same vertex count');
        }
        if (g.kind === 'lathe' && g.profile.every(([radius]) => radius === 0)) {
          invalid('Lathe requires a positive radius');
        }
        if (g.kind === 'sweep') {
          if (g.radii.length !== 1 && g.radii.length !== g.path.length)
            invalid('Supply one radius or one per path point');
          if (g.closed && g.path.length < 3) invalid('Closed sweep requires at least three points');
          if (
            g.path.some((point, i) => {
              const next = g.path[i + 1] ?? (g.closed ? g.path[0] : undefined);
              return next && point.every((value, axis) => value === next[axis]);
            })
          )
            invalid('Sweep neighbors must be distinct');
        }
        if (
          g.kind === 'mesh' &&
          g.faces.some(
            (face) =>
              new Set(face).size !== face.length || face.some((vertex) => vertex >= g.vertices.length),
          )
        )
          invalid('Faces must reference distinct existing vertices');
        if (g.kind === 'text' && (subdivision || cutouts?.length))
          invalid('Text supports its own extrusion and bevel');
        const copies = instances?.length ?? 1;
        objects += copies;
        let complexity = g.kind === 'ellipsoid' ? 1200 : 512;
        if (g.kind === 'mesh')
          complexity = g.vertices.length + g.faces.reduce((sum, face) => sum + face.length, 0);
        if (g.kind === 'contour') complexity = g.levels.length * 96;
        if (g.kind === 'lathe') complexity = g.profile.length * (g.segments ?? 96);
        if (g.kind === 'loft') complexity = g.rings.length * g.rings[0].length;
        if (g.kind === 'sweep') complexity = g.path.length * (g.section?.length ?? g.sides ?? 24);
        elements += copies * (complexity * 4 ** (subdivision ?? 0) + (cutouts?.length ?? 0) * 1200);
      });
    });
    if (objects > 1024 || elements > 1_000_000) {
      ctx.addIssue({ code: 'custom', path: ['parts'], message: 'Asset geometry budget exceeded' });
    }
  });

const SYSTEM_PROMPT = `Design a high-fidelity 3D product for a commercial. Return only JSON {parts:[...]}.
Use the attached product views to match silhouette, proportions, surface transitions, assembly seams,
controls, and exact visible branding. Use the brief to resolve intent. Infer only what is needed for
unseen surfaces. Make a coherent manufactured product with physically plausible thicknesses,
carefully aligned components, and small highlight-catching bevels. Spend detail on features visible
in close-ups. Omit scenery, lights, cameras, backdrops, and graphics outside the product.
The complete assembled asset is centered in X and Y, rests at Z=0, and its longest overall
dimension is 2 Blender units. Front faces -Y, right is +X, up is +Z. All part pivots are world
coordinates; position pivots on real hinge or rotation axes. IDs are unique lowercase ASCII
slugs. Preserve prior IDs and unchanged shape data for surviving parts, even if their names change.

Every part requires id, name, color (six-digit hex), metalness, roughness (both 0..1), pivot [x,y,z],
and shapes (one or more); parentId is the animation relationship. For each moving assembly, set the parent part's pivot at its actual joint. Give every rigidly connected detail (shell, bolts, cushion, print) its parentId. NEVER use a single part for independently moving left and right sides. Never group opposite sides in one instance array if either side moves.
Optional material: {transmission?,coat?,ior?,pattern?:{kind:"noise"|"bands"|"checker",color,scale,bump?}}.
Each shape is {geometry,location?,rotation?,bevel?:{width,segments?,angle?},smooth?,subdivision?,
instances?,cutouts?}. Locations and XYZ Euler rotations in radians are world transforms.
Instances replace the single placement by composing each instance transform with the shape
transform. Each instance is {location?,rotation?}. Cutouts are local {geometry,location?,rotation?}
using box, ellipsoid or cylinder. Start from a closed solid for cutouts. A bevel angle is in radians.
Smooth curved surfaces and let bevels carry edge highlights. Use up to two subdivision levels on
suitable quad cages only. Geometry variants:
- {kind:"box"|"ellipsoid",size:[width,depth,height]} (full extents)
- {kind:"cylinder",radius,depth,segments?} along local Z
- {kind:"lathe",profile:[[radius,z],...],segments?,closed?}; profile ordered along the surface.
  For a solid use axis points at each end. For a hollow shell use closed=true to connect the
  final profile point to the first, without duplicating it.
- PREFERRED for smooth organic shells, cushions, cases, rounded rectangles, flared or oval parts:
  {kind:"contour",levels:[[z,xRadius,yRadius],...],exponent?,closed?}. Each level is a superellipse in local XY.
  Radii are HALF extents. Optional two more numbers [z,xRadius,yRadius,xCenter,yCenter] offset a level.
  Exponent 2 = ellipse, 4 = rounded rectangle. Rotate the whole shape to change its axis.
  Solid end caps by default. For a ring or hollow body, travel around the cross section from
  outside to inside and set closed=true to join back to the start with no caps. No duplicate levels.
  Prefer smooth contours to hand-coded lofts, avoid surplus interior panels and protruding corners.
- {kind:"loft",rings:[[[x,y,z],...],...],cap?}; corresponding vertices in equally sized
  rings, consistently wound, with no duplicated closing vertex. End caps default to true.
- {kind:"sweep",path:[[x,y,z],...],radii:[...],sides?,closed?,section?}; one radius or one per
  point. An optional [[u,v],...] section is scaled by the radius, with its first axis projected
  from local +X (local +Y for paths aligned with X). Use enough points for a smooth silhouette.
  Closed paths must not repeat their first point. Open paths get end caps.
- {kind:"mesh",vertices:[[x,y,z],...],faces:[[zeroBasedIndex,...],...]}
- {kind:"text",text,size,extrusion?,bevel?}; centered in local XY, faces +Z by default.
  Rotate +PI/2 about X to face the front. Preserve exact spelling and case.
Use the simplest forms that reproduce each visible feature. Keep JSON compact, prefer 8-18 grouped parts, 25-45 shapes, round coordinates to 3 decimals and use instances. Aim under 5000 output tokens. Do not emit code.`;

// A revision returns only replacement parts. Retain untouched geometry by ID.
export function mergeRevision(previous: Asset, raw: unknown) {
  const changes = z.object({ parts: z.array(z.unknown()), removed: z.array(id).default([]) }).safeParse(raw);
  if (!changes.success) return raw;
  const { parts, removed } = changes.data;
  const byId = new Set(parts.map((value) => (value as { id?: string } | null)?.id));
  return { parts: [...previous.parts.filter((p) => !byId.has(p.id) && !removed.includes(p.id)), ...parts] };
}

export async function generateAsset(
  brief: string,
  images: Array<{ dataUrl: string; label: string }>,
  previous?: Asset,
  signal?: AbortSignal,
): Promise<Asset> {
  const userText = previous
    ? `Design revision: ${brief}\nPrevious asset:\n${JSON.stringify(AssetSchema.parse(previous))}`
    : brief;
  const systemPrompt =
    SYSTEM_PROMPT +
    (previous
      ? ' Revision mode: return {parts:[only new or changed parts with complete shapes],removed:[ids to delete]}. Unmentioned parts persist exactly. Use original IDs. For a replacement design remove obsolete parts.'
      : '');
  const args = {
    signal,
    timeoutMs: 360000,
    model: DEFAULT_PROVIDER_MODELS.codex,
    effort: 'low' as const,
    systemPrompt,
    images,
  };
  const merge = (raw: unknown) => (previous ? mergeRevision(previous, raw) : raw);
  const raw = await callCodexCliJson({ ...args, userText });
  const result = AssetSchema.safeParse(merge(raw));
  if (result.success) return result.data;

  const issues = result.error.issues.slice(0, 12).map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  return AssetSchema.parse(
    merge(
      await callCodexCliJson({
        ...args,
        userText: `${userText}\nReturn a corrected response in the same mode. Validation errors:\n${issues.join('\n')}\nInvalid attempt:\n${JSON.stringify(raw).slice(0, 100_000)}`,
      }),
    ),
  );
}
