import { z } from 'zod';

export const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3 = z.infer<typeof Vec3Schema>;

export const EaseTypeSchema = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold']);
export type EaseType = z.infer<typeof EaseTypeSchema>;

export const GeometryTypeSchema = z.enum([
  'box',
  'sphere',
  'cylinder',
  'cone',
  'torus',
  'plane',
  'capsule',
]);
export type GeometryType = z.infer<typeof GeometryTypeSchema>;

export const LightTypeSchema = z.enum(['directional', 'point', 'spot', 'hemisphere']);
export type LightType = z.infer<typeof LightTypeSchema>;

export const OverlayPositionSchema = z.enum([
  'top-left',
  'top-center',
  'top-right',
  'center',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]);
export type OverlayPosition = z.infer<typeof OverlayPositionSchema>;

export const OverlayVariantSchema = z.enum(['title', 'lower-third', 'callout']);
export type OverlayVariant = z.infer<typeof OverlayVariantSchema>;

export const OverlayTransitionSchema = z.enum(['fade', 'slideUp', 'none']);
export type OverlayTransition = z.infer<typeof OverlayTransitionSchema>;

export const TrackLockSchema = z.object({
  all: z.boolean(),
  ids: z.array(z.string()),
});
export type TrackLock = z.infer<typeof TrackLockSchema>;

export const SceneLocksSchema = z.object({
  camera: z.boolean(),
  environment: z.boolean(),
  lights: TrackLockSchema,
  objects: TrackLockSchema,
  overlays: TrackLockSchema,
});
export type SceneLocks = z.infer<typeof SceneLocksSchema>;

export const SceneMetaSchema = z.object({
  title: z.string().min(1),
  fps: z.number().int().min(12).max(60).default(24),
  duration: z.number().min(1).max(60).default(6),
  aspect: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  shotGoal: z.string().optional(),
  styleSpec: z.string().optional(),
  audioCue: z.string().optional(),
  transition: z.enum(['cut', 'fade']).optional(),
});
export type SceneMeta = z.infer<typeof SceneMetaSchema>;

export const SceneEnvironmentSchema = z.object({
  background: z.string(),
  ambientColor: z.string(),
  ambientIntensity: z.number().min(0).max(5),
  gridVisible: z.boolean(),
  floor: z.object({
    enabled: z.boolean(),
    color: z.string(),
    roughness: z.number().min(0).max(1),
  }),
  fog: z.object({
    enabled: z.boolean(),
    color: z.string(),
    near: z.number().min(0),
    far: z.number().min(1),
  }),
});
export type SceneEnvironment = z.infer<typeof SceneEnvironmentSchema>;

export const BeatMarkerSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  t: z.number().min(0),
  notes: z.string().optional(),
});
export type BeatMarker = z.infer<typeof BeatMarkerSchema>;

export const CameraKeyframeSchema = z.object({
  t: z.number().min(0),
  pos: Vec3Schema,
  target: Vec3Schema,
  fov: z.number().min(15).max(120).optional(),
  ease: EaseTypeSchema.default('easeInOut'),
});
export type CameraKeyframe = z.infer<typeof CameraKeyframeSchema>;

export const CameraTrackSchema = z.object({
  fov: z.number().min(15).max(120).default(38),
  pathMode: z.enum(['spline', 'linear']).default('spline'),
  keyframes: z.array(CameraKeyframeSchema).min(1),
});
export type CameraTrack = z.infer<typeof CameraTrackSchema>;

export const SceneLightSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: LightTypeSchema,
  pos: Vec3Schema,
  target: Vec3Schema.optional(),
  color: z.string(),
  groundColor: z.string().optional(),
  intensity: z.number().min(0).max(20),
  castShadow: z.boolean().default(true),
  angle: z.number().min(5).max(90).optional(),
  penumbra: z.number().min(0).max(1).optional(),
  visible: z.boolean().default(true),
});
export type SceneLight = z.infer<typeof SceneLightSchema>;

/** Object rotation `rot` is always stored in DEGREES in the IR. */
export const ObjectKeyframeSchema = z.object({
  t: z.number().min(0),
  pos: Vec3Schema,
  rot: Vec3Schema,
  scale: Vec3Schema,
  ease: EaseTypeSchema.default('easeInOut'),
});
export type ObjectKeyframe = z.infer<typeof ObjectKeyframeSchema>;

const dimension = z.number().positive().max(4);
const offset = z.number().min(-2).max(2);
export const BuiltAssetSchema = z.object({
  parts: z.array(z.object({
    shape: z.enum(['box', 'sphere', 'cylinder', 'torus']),
    position: z.tuple([offset, offset, offset]),
    rotation: Vec3Schema,
    scale: z.tuple([dimension, dimension, dimension]),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    metalness: z.number().min(0).max(1),
    roughness: z.number().min(0).max(1),
  })).min(1).max(40),
});
export type BuiltAsset = z.infer<typeof BuiltAssetSchema>;

export const SceneObjectSchema = z.object({
  builtAsset: BuiltAssetSchema.optional(),
  id: z.string().min(1),
  name: z.string().min(1),
  geometry: GeometryTypeSchema,
  color: z.string(),
  metalness: z.number().min(0).max(1).default(0.2),
  roughness: z.number().min(0).max(1).default(0.45),
  emissive: z.string().default('#000000'),
  emissiveIntensity: z.number().min(0).max(10).default(0),
  opacity: z.number().min(0).max(1).default(1),
  castShadow: z.boolean().default(true),
  receiveShadow: z.boolean().default(true),
  visible: z.boolean().default(true),
  assetSpec: z.string().optional(),
  motionNotes: z.string().optional(),
  keyframes: z.array(ObjectKeyframeSchema).min(1),
});
export type SceneObject = z.infer<typeof SceneObjectSchema>;

export const SceneOverlaySchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  subtitle: z.string().optional(),
  start: z.number().min(0),
  end: z.number().min(0),
  position: OverlayPositionSchema.default('bottom-left'),
  variant: OverlayVariantSchema.default('lower-third'),
  color: z.string().default('#ffffff'),
  bgOpacity: z.number().min(0).max(1).default(0.65),
  transition: OverlayTransitionSchema.default('fade'),
});
export type SceneOverlay = z.infer<typeof SceneOverlaySchema>;

export const SceneGraphSchema = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  meta: SceneMetaSchema,
  locks: SceneLocksSchema,
  environment: SceneEnvironmentSchema,
  beats: z.array(BeatMarkerSchema),
  camera: CameraTrackSchema,
  lights: z.array(SceneLightSchema),
  objects: z.array(SceneObjectSchema),
  overlays: z.array(SceneOverlaySchema),
});
export type SceneGraph = z.infer<typeof SceneGraphSchema>;

export const ScenePatchOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('setMeta'), value: SceneMetaSchema.partial() }),
  z.object({
    op: z.literal('setEnvironment'),
    value: z.object({
      background: z.string().optional(),
      ambientColor: z.string().optional(),
      ambientIntensity: z.number().min(0).max(5).optional(),
      gridVisible: z.boolean().optional(),
      floor: SceneEnvironmentSchema.shape.floor.partial().optional(),
      fog: SceneEnvironmentSchema.shape.fog.partial().optional(),
    }),
  }),
  z.object({
    op: z.literal('setCamera'),
    value: z.object({
      fov: z.number().min(15).max(120).optional(),
      pathMode: z.enum(['spline', 'linear']).optional(),
    }),
  }),
  z.object({ op: z.literal('upsertCameraKeyframe'), keyframe: CameraKeyframeSchema }),
  z.object({ op: z.literal('deleteCameraKeyframe'), t: z.number().min(0) }),
  z.object({
    op: z.literal('replaceCameraKeyframes'),
    keyframes: z.array(CameraKeyframeSchema).min(1),
  }),
  z.object({ op: z.literal('upsertObject'), object: SceneObjectSchema }),
  z.object({
    op: z.literal('updateObjectProps'),
    id: z.string().min(1),
    value: SceneObjectSchema.omit({ id: true, keyframes: true }).partial(),
  }),
  z.object({ op: z.literal('deleteObject'), id: z.string().min(1) }),
  z.object({
    op: z.literal('upsertObjectKeyframe'),
    id: z.string().min(1),
    keyframe: ObjectKeyframeSchema,
  }),
  z.object({
    op: z.literal('deleteObjectKeyframe'),
    id: z.string().min(1),
    t: z.number().min(0),
  }),
  z.object({ op: z.literal('upsertLight'), light: SceneLightSchema }),
  z.object({ op: z.literal('deleteLight'), id: z.string().min(1) }),
  z.object({ op: z.literal('upsertOverlay'), overlay: SceneOverlaySchema }),
  z.object({ op: z.literal('deleteOverlay'), id: z.string().min(1) }),
  z.object({ op: z.literal('upsertBeat'), beat: BeatMarkerSchema }),
  z.object({ op: z.literal('deleteBeat'), id: z.string().min(1) }),
]);
export type ScenePatchOp = z.infer<typeof ScenePatchOpSchema>;

export const ScenePatchSchema = z.object({
  summary: z.string(),
  reasoning: z.string().optional(),
  ops: z.array(ScenePatchOpSchema),
});
export type ScenePatch = z.infer<typeof ScenePatchSchema>;

export const isCameraLocked = (locks: SceneLocks): boolean => locks.camera;

export const isEnvironmentLocked = (locks: SceneLocks): boolean => locks.environment;

export const isLightLocked = (locks: SceneLocks, id: string): boolean =>
  locks.lights.all || locks.lights.ids.includes(id);

export const isObjectLocked = (locks: SceneLocks, id: string): boolean =>
  locks.objects.all || locks.objects.ids.includes(id);

export const isOverlayLocked = (locks: SceneLocks, id: string): boolean =>
  locks.overlays.all || locks.overlays.ids.includes(id);

// --- Multi-Shot Storyboard Schemas ---

export const StoryboardShotSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  scene: SceneGraphSchema,
});
export type StoryboardShot = z.infer<typeof StoryboardShotSchema>;

export const StoryboardProjectSchema = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  id: z.string().min(1),
  title: z.string().min(1),
  tagline: z.string().default(''),
  styleBrief: z.string().default(''),
  shots: z.array(StoryboardShotSchema).min(1),
});
export type StoryboardProject = z.infer<typeof StoryboardProjectSchema>;

// --- AI Agent Schemas ---

export const AgentProviderIdSchema = z.enum([
  'demo',
  'codex',
  'openai',
  'gemini',
  'anthropic',
  'openrouter',
]);
export type AgentProviderId = z.infer<typeof AgentProviderIdSchema>;

export const ReasoningEffortSchema = z.enum(['low', 'medium', 'high']);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const VisualDiagnosticCategorySchema = z.enum([
  'framing',
  'occlusion',
  'lighting',
  'composition',
  'pacing',
  'continuity',
  'overlay',
]);
export type VisualDiagnosticCategory = z.infer<typeof VisualDiagnosticCategorySchema>;

export const VisualDiagnosticSchema = z.object({
  id: z.string().min(1),
  severity: z.enum(['critical', 'warning', 'suggestion']),
  shotId: z.string().min(1),
  timestamp: z.number().min(0),
  category: VisualDiagnosticCategorySchema,
  title: z.string().min(1),
  detail: z.string().min(1),
  affectedIds: z.array(z.string()).default([]),
  canFixRespectingLocks: z.boolean(),
  fixInstruction: z.string().min(1),
});
export type VisualDiagnostic = z.infer<typeof VisualDiagnosticSchema>;

export const DirectorRequestSchema = z.object({
  prompt: z.string().min(1),
  scene: SceneGraphSchema,
  shotName: z.string().optional(),
  styleBrief: z.string().optional(),
  provider: AgentProviderIdSchema.default('demo'),
  model: z.string().optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  fromCriticDiagnostic: VisualDiagnosticSchema.optional(),
});
export type DirectorRequest = z.infer<typeof DirectorRequestSchema>;

export const DirectorResponseSchema = z.object({
  patch: ScenePatchSchema,
  agentNote: z.string(),
  provider: AgentProviderIdSchema,
  model: z.string(),
  tokenEstimate: z
    .object({
      input: z.number().int(),
      output: z.number().int(),
    })
    .optional(),
});
export type DirectorResponse = z.infer<typeof DirectorResponseSchema>;

export const CriticFrameSchema = z.object({
  timestamp: z.number().min(0),
  beatLabel: z.string(),
  dataUrl: z.string().min(1),
});
export type CriticFrame = z.infer<typeof CriticFrameSchema>;

export const CriticRequestSchema = z.object({
  shotId: z.string().min(1),
  shotName: z.string().optional(),
  scene: SceneGraphSchema,
  frames: z.array(CriticFrameSchema).default([]),
  provider: AgentProviderIdSchema.default('demo'),
  model: z.string().optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  totalShots: z.number().int().min(1).default(1),
});
export type CriticRequest = z.infer<typeof CriticRequestSchema>;

export const CriticResponseSchema = z.object({
  overallScore: z.number().min(0).max(100),
  summary: z.string(),
  diagnostics: z.array(VisualDiagnosticSchema),
  provider: AgentProviderIdSchema,
  model: z.string(),
});
export type CriticResponse = z.infer<typeof CriticResponseSchema>;
