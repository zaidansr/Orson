'use client';

import { create } from 'zustand';
import { evaluateCameraAtTime, evaluateObjectAtTime } from '@/lib/scene/interpolate';
import { PatchApplicationResult, validateAndApplyPatch } from '@/lib/scene/patchEngine';
import {
  AgentProviderId,
  BeatMarker,
  CameraKeyframe,
  CameraTrack,
  GeometryType,
  LightType,
  ObjectKeyframe,
  ReasoningEffort,
  SceneEnvironment,
  SceneGraph,
  SceneGraphSchema,
  SceneLight,
  SceneMeta,
  SceneObject,
  SceneOverlay,
  ScenePatch,
  StoryboardProject,
  StoryboardShot,
  isCameraLocked,
  isObjectLocked,
} from '@/lib/scene/schema';
import {
  STORYBOARD_TEMPLATES,
  getStoryboardById,
  getTemplateById,
} from '@/lib/scene/templates';

const MAX_HISTORY = 50;
const KEYFRAME_MATCH_EPSILON = 0.05;

export type SelectionTarget =
  | { kind: 'camera' }
  | { kind: 'cameraTarget' }
  | { kind: 'environment' }
  | { kind: 'object'; id: string }
  | { kind: 'light'; id: string }
  | { kind: 'overlay'; id: string }
  | { kind: 'beat'; id: string }
  | null;

export type ViewMode = 'director' | 'stage';
export type TransformMode = 'translate' | 'rotate' | 'scale';
export type LockTrack = 'lights' | 'objects' | 'overlays';
export type PlaybackScope = 'shot' | 'sequence';
export type RightDockTab = 'inspector' | 'agents' | 'ir';
export type AiSettings = {
  provider: AgentProviderId;
  model: string;
  apiKey: string;
  reasoningEffort: ReasoningEffort;
};

type EnvironmentPartial = Partial<Omit<SceneEnvironment, 'floor' | 'fog'>> & {
  floor?: Partial<SceneEnvironment['floor']>;
  fog?: Partial<SceneEnvironment['fog']>;
};

export interface SceneStoreState {
  scene: SceneGraph;
  activeTemplateId: string;
  projectId: string;
  projectTitle: string;
  styleBrief: string;
  shots: StoryboardShot[];
  activeShotId: string;
  currentTime: number;
  isPlaying: boolean;
  loop: boolean;
  playbackScope: PlaybackScope;
  showFramingGuides: boolean;
  selection: SelectionTarget;
  viewMode: ViewMode;
  transformMode: TransformMode;
  isDraggingGizmo: boolean;
  activeRightTab: RightDockTab;
  exportModalOpen: boolean;
  settingsModalOpen: boolean;
  aiSettings: AiSettings;
  past: SceneGraph[];
  future: SceneGraph[];
  lastPatchResult: PatchApplicationResult | null;

  setCurrentTime: (t: number) => void;
  togglePlay: () => void;
  setPlaying: (playing: boolean) => void;
  toggleLoop: () => void;
  setPlaybackScope: (scope: PlaybackScope) => void;
  toggleFramingGuides: () => void;
  setSelection: (sel: SelectionTarget) => void;
  setViewMode: (mode: ViewMode) => void;
  setTransformMode: (mode: TransformMode) => void;
  setDraggingGizmo: (dragging: boolean) => void;
  setActiveRightTab: (tab: RightDockTab) => void;
  setExportModalOpen: (open: boolean) => void;
  setSettingsModalOpen: (open: boolean) => void;
  setAiSettings: (partial: Partial<AiSettings>) => void;
  jumpToBeat: (direction: 'prev' | 'next') => void;

  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  loadTemplate: (templateId: string) => void;
  resetTemplate: () => void;

  loadStoryboard: (storyboardId: string) => void;
  updateProjectMeta: (partial: { title?: string; styleBrief?: string }) => void;
  selectShot: (shotId: string) => void;
  addShot: () => void;
  duplicateShot: (shotId: string) => void;
  deleteShot: (shotId: string) => void;
  moveShot: (shotId: string, dir: 'left' | 'right') => void;
  renameShot: (shotId: string, name: string) => void;
  advanceToNextShot: () => boolean;
  getProject: () => StoryboardProject;

  toggleCameraLock: () => void;
  toggleEnvironmentLock: () => void;
  toggleTrackLock: (track: LockTrack) => void;
  toggleEntityLock: (track: LockTrack, id: string) => void;

  applyBuiltAssets: (shotId: string, original: SceneGraph, assets: Record<string, unknown>) => boolean;
  applyScenePatch: (patch: ScenePatch) => PatchApplicationResult;
  replaceSceneFromJson: (rawJson: string) => { ok: boolean; error?: string };
  updateMeta: (partial: Partial<SceneMeta>) => void;
  updateEnvironment: (partial: EnvironmentPartial) => void;
  updateCameraTrack: (partial: Partial<Pick<CameraTrack, 'fov' | 'pathMode'>>) => void;
  upsertCameraKeyframeAt: (t: number, partial?: Partial<Omit<CameraKeyframe, 't'>>) => void;
  deleteCameraKeyframeAt: (t: number) => void;
  moveCameraKeyframeTime: (oldT: number, newT: number) => void;

  addObject: (geometry?: GeometryType) => void;
  updateObjectProps: (id: string, patch: Partial<Omit<SceneObject, 'id' | 'keyframes'>>) => void;
  upsertObjectKeyframeAt: (
    id: string,
    t: number,
    partial?: Partial<Omit<ObjectKeyframe, 't'>>,
  ) => void;
  deleteObjectKeyframeAt: (id: string, t: number) => void;
  moveObjectKeyframeTime: (id: string, oldT: number, newT: number) => void;
  deleteObject: (id: string) => void;

  addLight: (type?: LightType) => void;
  updateLight: (id: string, patch: Partial<Omit<SceneLight, 'id'>>) => void;
  deleteLight: (id: string) => void;

  addOverlay: () => void;
  updateOverlay: (id: string, patch: Partial<Omit<SceneOverlay, 'id'>>) => void;
  deleteOverlay: (id: string) => void;

  addBeat: (t?: number) => void;
  updateBeat: (id: string, patch: Partial<Omit<BeatMarker, 'id'>>) => void;
  moveBeatTime: (id: string, newT: number) => void;
  deleteBeat: (id: string) => void;

  clearLastPatchResult: () => void;
}

function clampTime(t: number, duration: number): number {
  if (t < 0) return 0;
  if (t > duration) return duration;
  return Number(t.toFixed(3));
}

function pushPast(past: SceneGraph[], previous: SceneGraph): SceneGraph[] {
  const nextPast = [...past, previous];
  return nextPast.length > MAX_HISTORY ? nextPast.slice(nextPast.length - MAX_HISTORY) : nextPast;
}

function syncShotScene(
  shots: StoryboardShot[],
  activeShotId: string,
  nextScene: SceneGraph,
): StoryboardShot[] {
  return shots.map((shot) => (shot.id === activeShotId ? { ...shot, scene: nextScene } : shot));
}

function commitScene(
  state: SceneStoreState,
  nextScene: SceneGraph,
  extra?: Partial<SceneStoreState>,
): Partial<SceneStoreState> {
  return {
    scene: nextScene,
    shots: syncShotScene(state.shots, state.activeShotId, nextScene),
    past: pushPast(state.past, state.scene),
    future: [],
    currentTime: Math.min(state.currentTime, nextScene.meta.duration),
    ...extra,
  };
}

function makeUniqueId(prefix: string, existingIds: readonly string[]): string {
  const set = new Set(existingIds);
  let idx = existingIds.length + 1;
  while (set.has(`${prefix}_${idx}`)) {
    idx++;
  }
  return `${prefix}_${idx}`;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const initialProject = STORYBOARD_TEMPLATES[0];
const initialShots: StoryboardShot[] = initialProject.shots.map((shot) => ({
  id: shot.id,
  name: shot.name,
  scene: structuredClone(shot.scene),
}));
const initialShot = initialShots[0];

export const useSceneStore = create<SceneStoreState>((set, get) => ({
  scene: structuredClone(initialShot.scene),
  activeTemplateId: initialProject.id,
  projectId: initialProject.id,
  projectTitle: initialProject.title,
  styleBrief: initialProject.styleBrief,
  shots: initialShots,
  activeShotId: initialShot.id,
  currentTime: 0,
  isPlaying: false,
  loop: true,
  playbackScope: 'shot',
  showFramingGuides: true,
  selection: { kind: 'camera' },
  viewMode: 'director',
  transformMode: 'translate',
  isDraggingGizmo: false,
  activeRightTab: 'inspector',
  exportModalOpen: false,
  settingsModalOpen: false,
  aiSettings: {
    provider: 'demo',
    model: 'gpt-4o-mini',
    apiKey: '',
    reasoningEffort: 'low',
  },
  past: [],
  future: [],
  lastPatchResult: null,

  setCurrentTime: (t) =>
    set((state) => ({
      currentTime: Math.max(0, Math.min(state.scene.meta.duration, t)),
    })),

  togglePlay: () => set((state) => ({ isPlaying: !state.isPlaying })),

  setPlaying: (playing) => set({ isPlaying: playing }),

  toggleLoop: () => set((state) => ({ loop: !state.loop })),

  setPlaybackScope: (playbackScope) => set({ playbackScope }),

  toggleFramingGuides: () => set((state) => ({ showFramingGuides: !state.showFramingGuides })),

  setSelection: (selection) => set({ selection }),

  setViewMode: (viewMode) => set({ viewMode }),

  setTransformMode: (transformMode) => set({ transformMode }),

  setDraggingGizmo: (isDraggingGizmo) => set({ isDraggingGizmo }),

  setActiveRightTab: (activeRightTab) => set({ activeRightTab }),

  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),

  setSettingsModalOpen: (settingsModalOpen) => set({ settingsModalOpen }),

  setAiSettings: (partial) =>
    set((state) => ({
      aiSettings: { ...state.aiSettings, ...partial },
    })),

  jumpToBeat: (direction) => {
    const { scene, currentTime } = get();
    if (scene.beats.length === 0) return;
    const sorted = [...scene.beats].sort((a, b) => a.t - b.t);
    if (direction === 'next') {
      const next = sorted.find((b) => b.t > currentTime + 0.02) ?? sorted[0];
      set({ currentTime: clampTime(next.t, scene.meta.duration) });
    } else {
      const prev =
        [...sorted].reverse().find((b) => b.t < currentTime - 0.02) ?? sorted[sorted.length - 1];
      set({ currentTime: clampTime(prev.t, scene.meta.duration) });
    }
  },

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        scene: previous,
        shots: syncShotScene(state.shots, state.activeShotId, previous),
        past: state.past.slice(0, -1),
        future: [state.scene, ...state.future].slice(0, MAX_HISTORY),
        currentTime: Math.min(state.currentTime, previous.meta.duration),
      };
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        scene: next,
        shots: syncShotScene(state.shots, state.activeShotId, next),
        past: pushPast(state.past, state.scene),
        future: state.future.slice(1),
        currentTime: Math.min(state.currentTime, next.meta.duration),
      };
    }),

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0,

  loadStoryboard: (storyboardId) => {
    const sb = getStoryboardById(storyboardId);
    const clonedShots: StoryboardShot[] = sb.shots.map((shot) => ({
      id: shot.id,
      name: shot.name,
      scene: structuredClone(shot.scene),
    }));
    const firstShot = clonedShots[0];
    set({
      projectId: sb.id,
      projectTitle: sb.title,
      styleBrief: sb.styleBrief,
      shots: clonedShots,
      activeShotId: firstShot.id,
      activeTemplateId: sb.id,
      scene: structuredClone(firstShot.scene),
      currentTime: 0,
      isPlaying: false,
      selection: { kind: 'camera' },
      past: [],
      future: [],
      lastPatchResult: null,
    });
  },

  loadTemplate: (templateId) => {
    const matchedStoryboard = STORYBOARD_TEMPLATES.find((sb) => sb.id === templateId);
    if (matchedStoryboard) {
      get().loadStoryboard(matchedStoryboard.id);
      return;
    }

    const tpl = getTemplateById(templateId);
    const clonedScene = structuredClone(tpl.scene);
    const singleShot: StoryboardShot = {
      id: 'shot_1',
      name: tpl.name,
      scene: structuredClone(clonedScene),
    };
    set({
      projectId: tpl.id,
      projectTitle: tpl.name,
      styleBrief: tpl.tagline,
      shots: [singleShot],
      activeShotId: singleShot.id,
      activeTemplateId: tpl.id,
      scene: clonedScene,
      currentTime: 0,
      isPlaying: false,
      selection: { kind: 'camera' },
      past: [],
      future: [],
      lastPatchResult: null,
    });
  },

  resetTemplate: () => {
    get().loadTemplate(get().activeTemplateId);
  },

  updateProjectMeta: (partial) =>
    set((state) => ({
      projectTitle: partial.title !== undefined ? partial.title : state.projectTitle,
      styleBrief: partial.styleBrief !== undefined ? partial.styleBrief : state.styleBrief,
    })),

  selectShot: (shotId) => {
    const shot = get().shots.find((s) => s.id === shotId);
    if (!shot) return;
    set({
      activeShotId: shot.id,
      scene: structuredClone(shot.scene),
      currentTime: 0,
      isPlaying: false,
      selection: { kind: 'camera' },
      past: [],
      future: [],
      lastPatchResult: null,
    });
  },

  addShot: () =>
    set((state) => {
      const id = makeUniqueId(
        'shot',
        state.shots.map((s) => s.id),
      );
      const shotNum = state.shots.length + 1;
      const name = `Shot ${shotNum}`;
      const newScene: SceneGraph = {
        schemaVersion: '1.0',
        meta: {
          title: name,
          fps: state.scene.meta.fps,
          duration: 5,
          aspect: state.scene.meta.aspect,
          styleSpec: state.styleBrief || undefined,
          transition: 'fade',
        },
        locks: {
          camera: false,
          environment: false,
          lights: { all: false, ids: [] },
          objects: { all: false, ids: [] },
          overlays: { all: false, ids: [] },
        },
        environment: structuredClone(state.scene.environment),
        beats: [
          { id: 'beat_open', label: 'Establish', t: 0.5 },
          { id: 'beat_resolve', label: 'Resolve', t: 4.2 },
        ],
        camera: {
          fov: 38,
          pathMode: 'spline',
          keyframes: [
            { t: 0, pos: [0, 2.2, 7.2], target: [0, 1.1, 0], fov: 38, ease: 'easeInOut' },
            { t: 5, pos: [3.6, 2.4, 5.8], target: [0, 1.1, 0], fov: 38, ease: 'easeOut' },
          ],
        },
        lights: [
          {
            id: 'key',
            name: 'Warm Studio Key',
            type: 'directional',
            pos: [5, 8, 5],
            target: [0, 1.1, 0],
            color: '#fff1db',
            intensity: 2.5,
            castShadow: true,
            visible: true,
          },
          {
            id: 'rim',
            name: 'Cyan Rim Accent',
            type: 'point',
            pos: [-4, 4, -4],
            color: '#38bdf8',
            intensity: 4.0,
            castShadow: false,
            visible: true,
          },
          {
            id: 'fill',
            name: 'Studio Fill',
            type: 'hemisphere',
            pos: [0, 6, 0],
            color: '#cbd5e1',
            groundColor: '#1e1b4b',
            intensity: 0.85,
            castShadow: false,
            visible: true,
          },
        ],
        objects: [
          {
            id: 'subject_1',
            name: 'Subject Proxy',
            geometry: 'box',
            color: '#38bdf8',
            metalness: 0.5,
            roughness: 0.3,
            emissive: '#082f49',
            emissiveIntensity: 0.2,
            opacity: 1,
            castShadow: true,
            receiveShadow: true,
            visible: true,
            keyframes: [
              {
                t: 0,
                pos: [0, 1.1, 0],
                rot: [0, 0, 0],
                scale: [1.2, 1.8, 1.2],
                ease: 'easeInOut',
              },
            ],
          },
          {
            id: 'plinth_1',
            name: 'Stage Plinth',
            geometry: 'cylinder',
            color: '#1e293b',
            metalness: 0.4,
            roughness: 0.5,
            emissive: '#000000',
            emissiveIntensity: 0,
            opacity: 1,
            castShadow: true,
            receiveShadow: true,
            visible: true,
            keyframes: [
              {
                t: 0,
                pos: [0, 0.15, 0],
                rot: [0, 0, 0],
                scale: [2.4, 0.3, 2.4],
                ease: 'linear',
              },
            ],
          },
        ],
        overlays: [],
      };

      const newShot: StoryboardShot = { id, name, scene: newScene };
      return {
        shots: [...state.shots, newShot],
        activeShotId: id,
        scene: structuredClone(newScene),
        currentTime: 0,
        isPlaying: false,
        selection: { kind: 'camera' },
        past: [],
        future: [],
        lastPatchResult: null,
      };
    }),

  duplicateShot: (shotId) =>
    set((state) => {
      const idx = state.shots.findIndex((s) => s.id === shotId);
      if (idx < 0) return state;
      const source = state.shots[idx];
      const id = makeUniqueId(
        'shot',
        state.shots.map((s) => s.id),
      );
      const name = `${source.name} (Copy)`;
      const clonedScene = structuredClone(source.scene);
      clonedScene.meta.title = name;
      const clonedShot: StoryboardShot = { id, name, scene: clonedScene };
      const nextShots = [...state.shots];
      nextShots.splice(idx + 1, 0, clonedShot);

      return {
        shots: nextShots,
        activeShotId: id,
        scene: structuredClone(clonedScene),
        currentTime: 0,
        isPlaying: false,
        selection: { kind: 'camera' },
        past: [],
        future: [],
        lastPatchResult: null,
      };
    }),

  deleteShot: (shotId) =>
    set((state) => {
      if (state.shots.length <= 1) return state;
      const idx = state.shots.findIndex((s) => s.id === shotId);
      if (idx < 0) return state;

      const nextShots = state.shots.filter((s) => s.id !== shotId);
      if (shotId !== state.activeShotId) {
        return { shots: nextShots };
      }

      const fallback = nextShots[Math.min(idx, nextShots.length - 1)];
      return {
        shots: nextShots,
        activeShotId: fallback.id,
        scene: structuredClone(fallback.scene),
        currentTime: 0,
        isPlaying: false,
        selection: { kind: 'camera' },
        past: [],
        future: [],
        lastPatchResult: null,
      };
    }),

  moveShot: (shotId, dir) =>
    set((state) => {
      const idx = state.shots.findIndex((s) => s.id === shotId);
      const targetIdx = dir === 'left' ? idx - 1 : idx + 1;
      if (idx < 0 || targetIdx < 0 || targetIdx >= state.shots.length) return state;

      const nextShots = [...state.shots];
      const [moved] = nextShots.splice(idx, 1);
      nextShots.splice(targetIdx, 0, moved);
      return { shots: nextShots };
    }),

  renameShot: (shotId, name) =>
    set((state) => {
      const trimmed = name.trim();
      if (!trimmed) return state;
      const nextShots = state.shots.map((shot) =>
        shot.id === shotId ? { ...shot, name: trimmed } : shot,
      );
      return { shots: nextShots };
    }),

  advanceToNextShot: () => {
    const state = get();
    const idx = state.shots.findIndex((s) => s.id === state.activeShotId);
    const hasNext = idx >= 0 && idx + 1 < state.shots.length;
    if (hasNext) {
      const nextShot = state.shots[idx + 1];
      set({
        activeShotId: nextShot.id,
        scene: structuredClone(nextShot.scene),
        currentTime: 0,
        selection: { kind: 'camera' },
        past: [],
        future: [],
        lastPatchResult: null,
      });
      return true;
    }

    if (state.loop && state.shots.length > 0) {
      const firstShot = state.shots[0];
      set({
        activeShotId: firstShot.id,
        scene: structuredClone(firstShot.scene),
        currentTime: 0,
        selection: { kind: 'camera' },
        past: [],
        future: [],
        lastPatchResult: null,
      });
      return true;
    }

    set({ isPlaying: false });
    return false;
  },

  getProject: () => {
    const state = get();
    const matched = STORYBOARD_TEMPLATES.find((sb) => sb.id === state.projectId);
    return {
      schemaVersion: '1.0',
      id: state.projectId,
      title: state.projectTitle,
      tagline: matched?.tagline ?? '',
      styleBrief: state.styleBrief,
      shots: syncShotScene(state.shots, state.activeShotId, state.scene),
    };
  },

  toggleCameraLock: () =>
    set((state) => {
      const next = structuredClone(state.scene);
      next.locks.camera = !next.locks.camera;
      return commitScene(state, next);
    }),

  toggleEnvironmentLock: () =>
    set((state) => {
      const next = structuredClone(state.scene);
      next.locks.environment = !next.locks.environment;
      return commitScene(state, next);
    }),

  toggleTrackLock: (track) =>
    set((state) => {
      const next = structuredClone(state.scene);
      next.locks[track].all = !next.locks[track].all;
      return commitScene(state, next);
    }),

  toggleEntityLock: (track, id) =>
    set((state) => {
      const next = structuredClone(state.scene);
      const ids = next.locks[track].ids;
      const idx = ids.indexOf(id);
      if (idx >= 0) {
        ids.splice(idx, 1);
      } else {
        ids.push(id);
      }
      return commitScene(state, next);
    }),

  applyBuiltAssets: (shotId, original, assets) => {
    const state = get();
    const ids = Object.keys(assets);
    if (shotId !== state.activeShotId || original !== state.scene || !ids.length) return false;
    if (ids.some(id => !original.objects.some(o => o.id === id) ||
      isObjectLocked(original.locks, id) || !assets[id])) return false;
    const parsed = SceneGraphSchema.safeParse({
      ...original,
      objects: original.objects.map(o => ids.includes(o.id) ? { ...o, builtAsset: assets[o.id] } : o),
    });
    if (!parsed.success) return false;
    set(commitScene(state, parsed.data));
    return true;
  },

  applyScenePatch: (patch) => {
    const prevScene = get().scene;
    const result = validateAndApplyPatch(prevScene, patch);

    if (result.appliedOps.length > 0 && result.errors.length === 0) {
      set((state) => commitScene(state, result.nextScene, { lastPatchResult: result }));
    } else {
      set({ lastPatchResult: result });
    }

    return result;
  },

  replaceSceneFromJson: (rawJson) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid JSON syntax',
      };
    }

    const result = SceneGraphSchema.safeParse(parsed);
    if (!result.success) {
      return {
        ok: false,
        error: result.error.issues
          .map((issue) => `${issue.path.join('.') || 'scene'}: ${issue.message}`)
          .join('; '),
      };
    }

    set((state) => commitScene(state, result.data, { lastPatchResult: null }));
    return { ok: true };
  },

  updateMeta: (partial) => {
    get().applyScenePatch({
      summary: 'Update scene metadata',
      ops: [{ op: 'setMeta', value: partial }],
    });
  },

  updateEnvironment: (partial) => {
    get().applyScenePatch({
      summary: 'Update environment',
      ops: [{ op: 'setEnvironment', value: partial }],
    });
  },

  updateCameraTrack: (partial) => {
    get().applyScenePatch({
      summary: 'Update camera settings',
      ops: [{ op: 'setCamera', value: partial }],
    });
  },

  upsertCameraKeyframeAt: (t, partial) => {
    const { scene, applyScenePatch } = get();
    const clampedT = clampTime(t, scene.meta.duration);
    const existing = scene.camera.keyframes.find(
      (k) => Math.abs(k.t - clampedT) <= KEYFRAME_MATCH_EPSILON,
    );
    const evaluated = evaluateCameraAtTime(scene.camera, clampedT);

    applyScenePatch({
      summary: `Update camera keyframe @ ${clampedT.toFixed(2)}s`,
      ops: [
        {
          op: 'upsertCameraKeyframe',
          keyframe: {
            t: existing ? existing.t : clampedT,
            pos: partial?.pos ?? evaluated.pos,
            target: partial?.target ?? evaluated.target,
            fov: partial?.fov ?? existing?.fov ?? evaluated.fov,
            ease: partial?.ease ?? existing?.ease ?? 'easeInOut',
          },
        },
      ],
    });
  },

  deleteCameraKeyframeAt: (t) => {
    get().applyScenePatch({
      summary: `Delete camera keyframe @ ${t.toFixed(2)}s`,
      ops: [{ op: 'deleteCameraKeyframe', t }],
    });
  },

  moveCameraKeyframeTime: (oldT, newT) =>
    set((state) => {
      if (isCameraLocked(state.scene.locks)) return state;
      const keyframes = state.scene.camera.keyframes;
      let bestIdx = -1;
      let bestDiff = Infinity;
      for (let i = 0; i < keyframes.length; i++) {
        const diff = Math.abs(keyframes[i].t - oldT);
        if (diff <= KEYFRAME_MATCH_EPSILON && diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) return state;

      const clamped = clampTime(newT, state.scene.meta.duration);
      const next = structuredClone(state.scene);
      next.camera.keyframes[bestIdx].t = clamped;
      next.camera.keyframes.sort((a, b) => a.t - b.t);
      return commitScene(state, next);
    }),

  addObject: (geometry = 'box') => {
    const { scene, applyScenePatch } = get();
    const id = makeUniqueId(
      geometry,
      scene.objects.map((o) => o.id),
    );
    const newObj: SceneObject = {
      id,
      name: `${capitalize(geometry)} ${scene.objects.length + 1}`,
      geometry,
      color: '#60a5fa',
      metalness: 0.3,
      roughness: 0.4,
      emissive: '#000000',
      emissiveIntensity: 0,
      opacity: 1,
      castShadow: true,
      receiveShadow: true,
      visible: true,
      keyframes: [
        {
          t: 0,
          pos: [0, 1, 0],
          rot: [0, 0, 0],
          scale: [1, 1, 1],
          ease: 'easeInOut',
        },
      ],
    };

    const result = applyScenePatch({
      summary: `Add ${geometry} "${newObj.name}"`,
      ops: [{ op: 'upsertObject', object: newObj }],
    });

    if (result.appliedOps.length > 0 && result.errors.length === 0) {
      set({ selection: { kind: 'object', id } });
    }
  },

  updateObjectProps: (id, patch) => {
    get().applyScenePatch({
      summary: `Update object "${id}"`,
      ops: [{ op: 'updateObjectProps', id, value: patch }],
    });
  },

  upsertObjectKeyframeAt: (id, t, partial) => {
    const { scene, applyScenePatch } = get();
    const obj = scene.objects.find((o) => o.id === id);
    if (!obj) return;

    const clampedT = clampTime(t, scene.meta.duration);
    const existing = obj.keyframes.find(
      (k) => Math.abs(k.t - clampedT) <= KEYFRAME_MATCH_EPSILON,
    );
    const evaluated = evaluateObjectAtTime(obj, clampedT);

    applyScenePatch({
      summary: `Update "${obj.name}" keyframe @ ${clampedT.toFixed(2)}s`,
      ops: [
        {
          op: 'upsertObjectKeyframe',
          id,
          keyframe: {
            t: existing ? existing.t : clampedT,
            pos: partial?.pos ?? evaluated.pos,
            rot: partial?.rot ?? evaluated.rotDeg,
            scale: partial?.scale ?? evaluated.scale,
            ease: partial?.ease ?? existing?.ease ?? 'easeInOut',
          },
        },
      ],
    });
  },

  deleteObjectKeyframeAt: (id, t) => {
    get().applyScenePatch({
      summary: `Delete keyframe @ ${t.toFixed(2)}s`,
      ops: [{ op: 'deleteObjectKeyframe', id, t }],
    });
  },

  moveObjectKeyframeTime: (id, oldT, newT) =>
    set((state) => {
      if (isObjectLocked(state.scene.locks, id)) return state;
      const objIdx = state.scene.objects.findIndex((o) => o.id === id);
      if (objIdx < 0) return state;

      const keyframes = state.scene.objects[objIdx].keyframes;
      let bestIdx = -1;
      let bestDiff = Infinity;
      for (let i = 0; i < keyframes.length; i++) {
        const diff = Math.abs(keyframes[i].t - oldT);
        if (diff <= KEYFRAME_MATCH_EPSILON && diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) return state;

      const clamped = clampTime(newT, state.scene.meta.duration);
      const next = structuredClone(state.scene);
      next.objects[objIdx].keyframes[bestIdx].t = clamped;
      next.objects[objIdx].keyframes.sort((a, b) => a.t - b.t);
      return commitScene(state, next);
    }),

  deleteObject: (id) => {
    const { selection, applyScenePatch } = get();
    const result = applyScenePatch({
      summary: `Delete object "${id}"`,
      ops: [{ op: 'deleteObject', id }],
    });
    if (
      result.appliedOps.length > 0 &&
      result.errors.length === 0 &&
      selection?.kind === 'object' &&
      selection.id === id
    ) {
      set({ selection: null });
    }
  },

  addLight: (type = 'point') => {
    const { scene, applyScenePatch } = get();
    const id = makeUniqueId(
      'light',
      scene.lights.map((l) => l.id),
    );
    const newLight: SceneLight = {
      id,
      name: `${capitalize(type)} Light ${scene.lights.length + 1}`,
      type,
      pos: [2, 4, 2],
      target: type === 'directional' || type === 'spot' ? [0, 1, 0] : undefined,
      color: '#ffffff',
      groundColor: type === 'hemisphere' ? '#1e293b' : undefined,
      intensity: type === 'hemisphere' ? 0.8 : 3.0,
      castShadow: type !== 'hemisphere',
      angle: type === 'spot' ? 35 : undefined,
      penumbra: type === 'spot' ? 0.5 : undefined,
      visible: true,
    };

    const result = applyScenePatch({
      summary: `Add ${type} light "${newLight.name}"`,
      ops: [{ op: 'upsertLight', light: newLight }],
    });

    if (result.appliedOps.length > 0 && result.errors.length === 0) {
      set({ selection: { kind: 'light', id } });
    }
  },

  updateLight: (id, patch) => {
    const existing = get().scene.lights.find((l) => l.id === id);
    if (!existing) return;
    get().applyScenePatch({
      summary: `Update light "${existing.name}"`,
      ops: [{ op: 'upsertLight', light: { ...existing, ...patch } }],
    });
  },

  deleteLight: (id) => {
    const { selection, applyScenePatch } = get();
    const result = applyScenePatch({
      summary: `Delete light "${id}"`,
      ops: [{ op: 'deleteLight', id }],
    });
    if (
      result.appliedOps.length > 0 &&
      result.errors.length === 0 &&
      selection?.kind === 'light' &&
      selection.id === id
    ) {
      set({ selection: null });
    }
  },

  addOverlay: () => {
    const { scene, currentTime, applyScenePatch } = get();
    const id = makeUniqueId(
      'overlay',
      scene.overlays.map((o) => o.id),
    );
    const start = clampTime(currentTime, Math.max(0, scene.meta.duration - 0.5));
    const end = clampTime(start + 2.5, scene.meta.duration);

    const newOverlay: SceneOverlay = {
      id,
      text: 'NEW CALLOUT',
      subtitle: 'Scene annotation',
      start,
      end: Math.max(start + 0.5, end),
      position: 'bottom-left',
      variant: 'lower-third',
      color: '#ffffff',
      bgOpacity: 0.7,
      transition: 'slideUp',
    };

    const result = applyScenePatch({
      summary: `Add overlay "${id}"`,
      ops: [{ op: 'upsertOverlay', overlay: newOverlay }],
    });

    if (result.appliedOps.length > 0 && result.errors.length === 0) {
      set({ selection: { kind: 'overlay', id } });
    }
  },

  updateOverlay: (id, patch) => {
    const existing = get().scene.overlays.find((o) => o.id === id);
    if (!existing) return;
    get().applyScenePatch({
      summary: `Update overlay "${id}"`,
      ops: [{ op: 'upsertOverlay', overlay: { ...existing, ...patch } }],
    });
  },

  deleteOverlay: (id) => {
    const { selection, applyScenePatch } = get();
    const result = applyScenePatch({
      summary: `Delete overlay "${id}"`,
      ops: [{ op: 'deleteOverlay', id }],
    });
    if (
      result.appliedOps.length > 0 &&
      result.errors.length === 0 &&
      selection?.kind === 'overlay' &&
      selection.id === id
    ) {
      set({ selection: null });
    }
  },

  addBeat: (t) => {
    const { scene, currentTime, applyScenePatch } = get();
    const id = makeUniqueId(
      'beat',
      scene.beats.map((b) => b.id),
    );
    const beatTime = clampTime(t ?? currentTime, scene.meta.duration);
    const newBeat: BeatMarker = {
      id,
      label: `Beat ${scene.beats.length + 1}`,
      t: beatTime,
    };

    const result = applyScenePatch({
      summary: `Add beat "${newBeat.label}" @ ${beatTime.toFixed(2)}s`,
      ops: [{ op: 'upsertBeat', beat: newBeat }],
    });

    if (result.appliedOps.length > 0 && result.errors.length === 0) {
      set({ selection: { kind: 'beat', id } });
    }
  },

  updateBeat: (id, patch) => {
    const existing = get().scene.beats.find((b) => b.id === id);
    if (!existing) return;
    get().applyScenePatch({
      summary: `Update beat "${existing.label}"`,
      ops: [{ op: 'upsertBeat', beat: { ...existing, ...patch } }],
    });
  },

  moveBeatTime: (id, newT) =>
    set((state) => {
      const beatIdx = state.scene.beats.findIndex((b) => b.id === id);
      if (beatIdx < 0) return state;

      const clamped = clampTime(newT, state.scene.meta.duration);
      const next = structuredClone(state.scene);
      next.beats[beatIdx].t = clamped;
      next.beats.sort((a, b) => a.t - b.t);
      return commitScene(state, next);
    }),

  deleteBeat: (id) => {
    const { selection, applyScenePatch } = get();
    const result = applyScenePatch({
      summary: `Delete beat "${id}"`,
      ops: [{ op: 'deleteBeat', id }],
    });
    if (
      result.appliedOps.length > 0 &&
      result.errors.length === 0 &&
      selection?.kind === 'beat' &&
      selection.id === id
    ) {
      set({ selection: null });
    }
  },

  clearLastPatchResult: () => set({ lastPatchResult: null }),
}));
