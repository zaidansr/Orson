import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_LOCK_GUARD_PATCH, validateAndApplyPatch } from '../src/lib/scene/patchEngine';
import type { SceneGraph, SceneLight, SceneObject, SceneOverlay } from '../src/lib/scene/schema';
import { getTemplateById } from '../src/lib/scene/templates';

function cloneOrbitScene(): SceneGraph {
  return structuredClone(getTemplateById('cinematic-orbit').scene);
}

describe('PatchEngine Lock Guard and validation', () => {
  it('never mutates the input SceneGraph', () => {
    const input = cloneOrbitScene();
    const snapshot = structuredClone(input);

    const result = validateAndApplyPatch(input, DEMO_LOCK_GUARD_PATCH);
    assert.deepEqual(input, snapshot);
    assert.notEqual(result.nextScene, input);
  });

  it('applies DEMO_LOCK_GUARD_PATCH on cinematic-orbit while blocking hero_monolith and key light', () => {
    const input = cloneOrbitScene();
    const result = validateAndApplyPatch(input, DEMO_LOCK_GUARD_PATCH);

    assert.equal(result.errors.length, 0);
    assert.ok(result.appliedOps.length >= 2);
    assert.equal(result.blockedOps.length, 2);

    const blockedTargets = result.blockedOps.map((b) => b.target).sort();
    assert.deepEqual(blockedTargets, ['hero_monolith', 'key']);

    const inputHero = input.objects.find((o) => o.id === 'hero_monolith');
    const nextHero = result.nextScene.objects.find((o) => o.id === 'hero_monolith');
    assert.deepEqual(nextHero, inputHero);

    const inputKey = input.lights.find((l) => l.id === 'key');
    const nextKey = result.nextScene.lights.find((l) => l.id === 'key');
    assert.deepEqual(nextKey, inputKey);

    assert.equal(result.nextScene.camera.keyframes.length, 4);
    assert.ok(result.nextScene.beats.some((b) => b.id === 'beat_hero_hold'));
  });

  it('blocks all camera ops when camera lock is enabled', () => {
    const scene = cloneOrbitScene();
    scene.locks.camera = true;

    const result = validateAndApplyPatch(scene, {
      summary: 'Locked camera ops',
      ops: [
        { op: 'setCamera', value: { fov: 55, pathMode: 'linear' } },
        {
          op: 'upsertCameraKeyframe',
          keyframe: { t: 1, pos: [1, 2, 3], target: [0, 0, 0], ease: 'linear' },
        },
        { op: 'deleteCameraKeyframe', t: 2 },
        {
          op: 'replaceCameraKeyframes',
          keyframes: [{ t: 0, pos: [0, 1, 2], target: [0, 0, 0], ease: 'linear' }],
        },
      ],
    });

    assert.equal(result.appliedOps.length, 0);
    assert.equal(result.blockedOps.length, 4);
    assert.deepEqual(result.nextScene.camera, scene.camera);
  });

  it('blocks setEnvironment when environment lock is enabled', () => {
    const scene = cloneOrbitScene();
    scene.locks.environment = true;

    const result = validateAndApplyPatch(scene, {
      summary: 'Locked environment op',
      ops: [{ op: 'setEnvironment', value: { background: '#ffffff', gridVisible: false } }],
    });

    assert.equal(result.appliedOps.length, 0);
    assert.equal(result.blockedOps.length, 1);
    assert.deepEqual(result.nextScene.environment, scene.environment);
  });

  it('enforces light locks for both all: true and entity IDs while allowing unlocked IDs', () => {
    const allLocked = cloneOrbitScene();
    allLocked.locks.lights = { all: true, ids: [] };

    const extraLight: SceneLight = {
      id: 'accent',
      name: 'Accent',
      type: 'point',
      pos: [1, 2, 3],
      color: '#ffffff',
      intensity: 2,
      castShadow: false,
      visible: true,
    };

    const allRes = validateAndApplyPatch(allLocked, {
      summary: 'All lights locked',
      ops: [
        { op: 'upsertLight', light: extraLight },
        { op: 'deleteLight', id: 'rim' },
      ],
    });
    assert.equal(allRes.appliedOps.length, 0);
    assert.equal(allRes.blockedOps.length, 2);

    const idLocked = cloneOrbitScene();
    idLocked.locks.lights = { all: false, ids: ['key'] };
    const idRes = validateAndApplyPatch(idLocked, {
      summary: 'Only key light locked',
      ops: [
        {
          op: 'upsertLight',
          light: { ...idLocked.lights[0], intensity: 9 },
        },
        { op: 'deleteLight', id: 'key' },
        { op: 'upsertLight', light: extraLight },
        { op: 'deleteLight', id: 'rim' },
      ],
    });

    assert.equal(idRes.blockedOps.length, 2);
    assert.equal(idRes.appliedOps.length, 2);
    assert.ok(idRes.nextScene.lights.some((l) => l.id === 'accent'));
    assert.equal(
      idRes.nextScene.lights.some((l) => l.id === 'rim'),
      false,
    );
    assert.equal(
      idRes.nextScene.lights.find((l) => l.id === 'key')?.intensity,
      idLocked.lights.find((l) => l.id === 'key')?.intensity,
    );
  });

  it('enforces object locks for all: true and entity IDs across all object ops while allowing unlocked IDs', () => {
    const newObj: SceneObject = {
      id: 'new_orb',
      name: 'New Orb',
      geometry: 'sphere',
      color: '#38bdf8',
      metalness: 0.2,
      roughness: 0.4,
      emissive: '#000000',
      emissiveIntensity: 0,
      opacity: 1,
      castShadow: true,
      receiveShadow: true,
      visible: true,
      keyframes: [{ t: 0, pos: [0, 1, 0], rot: [0, 0, 0], scale: [1, 1, 1], ease: 'linear' }],
    };

    const allLocked = cloneOrbitScene();
    allLocked.locks.objects = { all: true, ids: [] };

    const allRes = validateAndApplyPatch(allLocked, {
      summary: 'All objects locked',
      ops: [
        { op: 'upsertObject', object: newObj },
        { op: 'updateObjectProps', id: 'pedestal', value: { color: '#ff0000' } },
        { op: 'deleteObject', id: 'pedestal' },
        {
          op: 'upsertObjectKeyframe',
          id: 'pedestal',
          keyframe: { t: 2, pos: [0, 1, 0], rot: [0, 0, 0], scale: [1, 1, 1], ease: 'linear' },
        },
        { op: 'deleteObjectKeyframe', id: 'hero_monolith', t: 6 },
      ],
    });
    assert.equal(allRes.appliedOps.length, 0);
    assert.equal(allRes.blockedOps.length, 5);
    assert.deepEqual(allRes.nextScene.objects, allLocked.objects);

    const idLocked = cloneOrbitScene();
    const lockedHero = structuredClone(idLocked.objects.find((o) => o.id === 'hero_monolith'))!;
    const idRes = validateAndApplyPatch(idLocked, {
      summary: 'hero_monolith locked, pedestal unlocked',
      ops: [
        { op: 'upsertObject', object: { ...lockedHero, color: '#00ff00' } },
        { op: 'updateObjectProps', id: 'hero_monolith', value: { opacity: 0.2 } },
        { op: 'deleteObject', id: 'hero_monolith' },
        {
          op: 'upsertObjectKeyframe',
          id: 'hero_monolith',
          keyframe: { t: 3, pos: [1, 1, 1], rot: [0, 0, 0], scale: [1, 1, 1], ease: 'linear' },
        },
        { op: 'deleteObjectKeyframe', id: 'hero_monolith', t: 6 },
        { op: 'updateObjectProps', id: 'pedestal', value: { color: '#abcdef' } },
        { op: 'upsertObject', object: newObj },
      ],
    });

    assert.equal(idRes.blockedOps.length, 5);
    assert.equal(idRes.appliedOps.length, 2);
    assert.equal(idRes.nextScene.objects.find((o) => o.id === 'pedestal')?.color, '#abcdef');
    assert.ok(idRes.nextScene.objects.some((o) => o.id === 'new_orb'));
    assert.deepEqual(
      idRes.nextScene.objects.find((o) => o.id === 'hero_monolith'),
      lockedHero,
    );
  });

  it('enforces overlay locks for all: true and entity IDs while allowing unlocked IDs', () => {
    const extraOverlay: SceneOverlay = {
      id: 'extra_ov',
      text: 'EXTRA',
      start: 1,
      end: 2,
      position: 'center',
      variant: 'callout',
      color: '#ffffff',
      bgOpacity: 0.6,
      transition: 'fade',
    };

    const allLocked = cloneOrbitScene();
    allLocked.locks.overlays = { all: true, ids: [] };

    const allRes = validateAndApplyPatch(allLocked, {
      summary: 'All overlays locked',
      ops: [
        { op: 'upsertOverlay', overlay: extraOverlay },
        { op: 'deleteOverlay', id: 'title_main' },
      ],
    });
    assert.equal(allRes.appliedOps.length, 0);
    assert.equal(allRes.blockedOps.length, 2);

    const idLocked = cloneOrbitScene();
    idLocked.locks.overlays = { all: false, ids: ['title_main'] };
    const idRes = validateAndApplyPatch(idLocked, {
      summary: 'Only title_main locked',
      ops: [
        {
          op: 'upsertOverlay',
          overlay: { ...idLocked.overlays[0], text: 'CHANGED' },
        },
        { op: 'deleteOverlay', id: 'title_main' },
        { op: 'upsertOverlay', overlay: extraOverlay },
        { op: 'deleteOverlay', id: 'title_outro' },
      ],
    });

    assert.equal(idRes.blockedOps.length, 2);
    assert.equal(idRes.appliedOps.length, 2);
    assert.equal(idRes.nextScene.overlays.find((o) => o.id === 'title_main')?.text, 'DOCTORSCENE');
    assert.ok(idRes.nextScene.overlays.some((o) => o.id === 'extra_ov'));
    assert.equal(
      idRes.nextScene.overlays.some((o) => o.id === 'title_outro'),
      false,
    );
  });

  it('handles keyframe epsilon replacement, time clamping, chronological sorting, and final-keyframe delete refusal', () => {
    const scene = cloneOrbitScene();

    // Upsert within <= 0.05s replaces existing t=2 camera keyframe instead of duplicating
    const replaceRes = validateAndApplyPatch(scene, {
      summary: 'Epsilon replace + clamp + sort',
      ops: [
        {
          op: 'upsertCameraKeyframe',
          keyframe: { t: 2.04, pos: [9, 9, 9], target: [0, 1, 0], ease: 'linear' },
        },
        {
          op: 'upsertCameraKeyframe',
          keyframe: { t: 99, pos: [1, 1, 1], target: [0, 0, 0], ease: 'linear' },
        },
        {
          op: 'upsertObjectKeyframe',
          id: 'pedestal',
          keyframe: { t: 12, pos: [0, 2, 0], rot: [0, 0, 0], scale: [1, 1, 1], ease: 'linear' },
        },
        {
          op: 'upsertObjectKeyframe',
          id: 'pedestal',
          keyframe: { t: 0.03, pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], ease: 'linear' },
        },
      ],
    });

    assert.equal(replaceRes.errors.length, 0);
    // Camera originally had [0, 2, 4, 6]; 2.04 replaces 2, and 99 clamps to 6 (replacing 6) => still 4 sorted
    assert.equal(replaceRes.nextScene.camera.keyframes.length, 4);
    assert.deepEqual(replaceRes.nextScene.camera.keyframes[1].pos, [9, 9, 9]);
    assert.equal(replaceRes.nextScene.camera.keyframes[3].t, 6);
    assert.deepEqual(replaceRes.nextScene.camera.keyframes[3].pos, [1, 1, 1]);

    // Pedestal originally had [0]; 12 clamps to 6, 0.03 replaces 0 => 2 keyframes sorted [0.03, 6]
    const pedestal = replaceRes.nextScene.objects.find((o) => o.id === 'pedestal')!;
    assert.equal(pedestal.keyframes.length, 2);
    assert.deepEqual(
      pedestal.keyframes.map((k) => k.t),
      [0.03, 6],
    );

    // Refusal with error when deleting final remaining camera or object keyframe
    const singleCamScene = cloneOrbitScene();
    singleCamScene.camera.keyframes = [singleCamScene.camera.keyframes[0]];

    const refuseRes = validateAndApplyPatch(singleCamScene, {
      summary: 'Refuse deleting final keyframes',
      ops: [
        { op: 'deleteCameraKeyframe', t: 0 },
        { op: 'deleteObjectKeyframe', id: 'pedestal', t: 0 },
      ],
    });

    assert.equal(refuseRes.appliedOps.length, 0);
    assert.equal(refuseRes.errors.length, 2);
    assert.equal(refuseRes.nextScene.camera.keyframes.length, 1);
    assert.equal(
      refuseRes.nextScene.objects.find((o) => o.id === 'pedestal')?.keyframes.length,
      1,
    );
  });
});
