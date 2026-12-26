import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEase,
  degToRadVec3,
  evaluateCameraAtTime,
  evaluateObjectAtTime,
  evaluateOverlayAtTime,
  evaluateSceneAtTime,
  lerpAngleDeg,
  radToDegVec3,
  sampleCameraPath,
} from '../src/lib/scene/interpolate';
import type { CameraTrack, SceneObject, SceneOverlay, Vec3 } from '../src/lib/scene/schema';
import { getTemplateById } from '../src/lib/scene/templates';

function assertAlmostEqual(actual: number, expected: number, eps = 1e-6, message?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    message ?? `Expected ${actual} to be within ${eps} of ${expected}`,
  );
}

describe('Scene interpolation helpers', () => {
  it('computes applyEase across all easing modes including clamping and midpoints', () => {
    assert.equal(applyEase(-0.5, 'linear'), 0);
    assert.equal(applyEase(1.5, 'linear'), 1);
    assert.equal(applyEase(0.5, 'linear'), 0.5);

    assert.equal(applyEase(0, 'easeIn'), 0);
    assert.equal(applyEase(0.5, 'easeIn'), 0.125);
    assert.equal(applyEase(1, 'easeIn'), 1);

    assert.equal(applyEase(0, 'easeOut'), 0);
    assert.equal(applyEase(0.5, 'easeOut'), 0.875);
    assert.equal(applyEase(1, 'easeOut'), 1);

    assert.equal(applyEase(0, 'easeInOut'), 0);
    assert.equal(applyEase(0.5, 'easeInOut'), 0.5);
    assert.ok(applyEase(0.25, 'easeInOut') < 0.25);
    assert.ok(applyEase(0.75, 'easeInOut') > 0.75);
    assert.equal(applyEase(1, 'easeInOut'), 1);

    assert.equal(applyEase(-0.2, 'hold'), 0);
    assert.equal(applyEase(0.5, 'hold'), 0);
    assert.equal(applyEase(0.999, 'hold'), 0);
    assert.equal(applyEase(1, 'hold'), 1);
    assert.equal(applyEase(1.5, 'hold'), 1);
  });

  it('interpolates shortest angular path in degrees and round-trips deg/rad vectors', () => {
    assert.equal(lerpAngleDeg(350, 10, 0), 350);
    assert.equal(lerpAngleDeg(350, 10, 0.5), 360);
    assert.equal(lerpAngleDeg(350, 10, 1), 370);

    assert.equal(lerpAngleDeg(-170, 170, 0), -170);
    assert.equal(lerpAngleDeg(-170, 170, 0.5), -180);
    assert.equal(lerpAngleDeg(-170, 170, 1), -190);

    const deg: Vec3 = [45, -135, 90];
    const rad = degToRadVec3(deg);
    assertAlmostEqual(rad[0], Math.PI / 4);
    assertAlmostEqual(rad[1], (-3 * Math.PI) / 4);
    assertAlmostEqual(rad[2], Math.PI / 2);

    const roundTripped = radToDegVec3(rad);
    assert.equal(roundTripped.length, 3);
    assertAlmostEqual(roundTripped[0], deg[0]);
    assertAlmostEqual(roundTripped[1], deg[1]);
    assertAlmostEqual(roundTripped[2], deg[2]);
  });

  it('evaluates camera clamping, spline vs linear curved orbit, and per-keyframe fov', () => {
    const orbitKeyframes: CameraTrack['keyframes'] = [
      { t: 1, pos: [0, 0, 5], target: [0, 0, 0], fov: 50, ease: 'linear' },
      { t: 2, pos: [5, 0, 0], target: [0, 1, 0], ease: 'linear' },
      { t: 3, pos: [0, 0, -5], target: [0, 2, 0], fov: 30, ease: 'linear' },
      { t: 4, pos: [-5, 0, 0], target: [0, 1, 0], ease: 'linear' },
    ];

    const splineTrack: CameraTrack = {
      fov: 40,
      pathMode: 'spline',
      keyframes: orbitKeyframes,
    };
    const linearTrack: CameraTrack = {
      fov: 40,
      pathMode: 'linear',
      keyframes: orbitKeyframes,
    };

    // Clamping before first keyframe and after last keyframe
    const before = evaluateCameraAtTime(splineTrack, 0);
    assert.deepEqual(before.pos, [0, 0, 5]);
    assert.equal(before.fov, 50);

    const after = evaluateCameraAtTime(splineTrack, 10);
    assert.deepEqual(after.pos, [-5, 0, 0]);
    assert.equal(after.fov, 40);

    // Per-keyframe fov vs track default fov (40)
    const fovMidFirstSeg = evaluateCameraAtTime(linearTrack, 1.5);
    assertAlmostEqual(fovMidFirstSeg.fov, 45);
    const fovMidSecondSeg = evaluateCameraAtTime(linearTrack, 2.5);
    assertAlmostEqual(fovMidSecondSeg.fov, 35);

    // Middle segment t=2.5: linear chord cuts inward vs spline curving outward
    const linearMid = evaluateCameraAtTime(linearTrack, 2.5);
    const splineMid = evaluateCameraAtTime(splineTrack, 2.5);

    assert.deepEqual(linearMid.pos, [2.5, 0, -2.5]);
    const linearRadius = Math.hypot(linearMid.pos[0], linearMid.pos[2]);
    const splineRadius = Math.hypot(splineMid.pos[0], splineMid.pos[2]);
    assert.notDeepEqual(splineMid.pos, linearMid.pos);
    assert.ok(
      splineRadius > linearRadius,
      `Expected spline radius (${splineRadius}) > linear chord radius (${linearRadius})`,
    );

    // sampleCameraPath returns requested step count + 1 and curves outward vs linear
    const linearSamples = sampleCameraPath(linearTrack, 6);
    const splineSamples = sampleCameraPath(splineTrack, 6);
    assert.equal(linearSamples.length, 7);
    assert.equal(splineSamples.length, 7);
    assert.deepEqual(linearSamples[3], [2.5, 0, -2.5]);
    const splineSampleRadius = Math.hypot(splineSamples[3][0], splineSamples[3][2]);
    assert.ok(splineSampleRadius > Math.hypot(linearSamples[3][0], linearSamples[3][2]));
  });

  it('evaluates object keyframes out of chronological order with exact pos, rotDeg, rotRad, scale', () => {
    const obj: SceneObject = {
      id: 'spinner',
      name: 'Spinner',
      geometry: 'box',
      color: '#ffffff',
      metalness: 0.2,
      roughness: 0.4,
      emissive: '#000000',
      emissiveIntensity: 0,
      opacity: 1,
      castShadow: true,
      receiveShadow: true,
      visible: true,
      keyframes: [
        { t: 4, pos: [4, 2, 0], rot: [0, 10, 0], scale: [3, 3, 3], ease: 'linear' },
        { t: 0, pos: [0, 0, 0], rot: [0, 350, 0], scale: [1, 1, 1], ease: 'linear' },
      ],
    };

    const atStart = evaluateObjectAtTime(obj, -1);
    assert.deepEqual(atStart.pos, [0, 0, 0]);
    assert.deepEqual(atStart.rotDeg, [0, 350, 0]);
    assert.deepEqual(atStart.scale, [1, 1, 1]);

    const atMid = evaluateObjectAtTime(obj, 2);
    assert.deepEqual(atMid.pos, [2, 1, 0]);
    assertAlmostEqual(atMid.rotDeg[1], 360);
    assertAlmostEqual(atMid.rotRad[1], 2 * Math.PI);
    assert.deepEqual(atMid.scale, [2, 2, 2]);

    const atEnd = evaluateObjectAtTime(obj, 8);
    assert.deepEqual(atEnd.pos, [4, 2, 0]);
    assert.deepEqual(atEnd.rotDeg, [0, 10, 0]);
    assert.deepEqual(atEnd.scale, [3, 3, 3]);
  });

  it('evaluates overlay visibility, fade-in/out ramps, plateau, and slideUp translateY', () => {
    const slideOverlay: SceneOverlay = {
      id: 'ov_slide',
      text: 'Title',
      start: 1.0,
      end: 3.0,
      position: 'bottom-left',
      variant: 'lower-third',
      color: '#ffffff',
      bgOpacity: 0.7,
      transition: 'slideUp',
    };

    const before = evaluateOverlayAtTime(slideOverlay, 0.5);
    assert.equal(before.visible, false);
    assert.equal(before.opacity, 0);

    const fadeIn = evaluateOverlayAtTime(slideOverlay, 1.1);
    assert.equal(fadeIn.visible, true);
    assert.ok(fadeIn.opacity > 0 && fadeIn.opacity < 1);
    assert.ok(fadeIn.translateY > 0);

    const mid = evaluateOverlayAtTime(slideOverlay, 2.0);
    assert.equal(mid.visible, true);
    assert.equal(mid.opacity, 1);
    assert.equal(mid.translateY, 0);

    const fadeOut = evaluateOverlayAtTime(slideOverlay, 2.9);
    assert.equal(fadeOut.visible, true);
    assert.ok(fadeOut.opacity > 0 && fadeOut.opacity < 1);
    assert.ok(fadeOut.translateY > 0);

    const after = evaluateOverlayAtTime(slideOverlay, 3.5);
    assert.equal(after.visible, false);
    assert.equal(after.opacity, 0);
  });

  it('evaluates complete scene state at time with finite camera values, all objects, and active overlays only', () => {
    const scene = getTemplateById('cinematic-orbit').scene;

    const evalAt1 = evaluateSceneAtTime(scene, 1.0);
    assert.equal(evalAt1.t, 1.0);
    for (const n of [...evalAt1.camera.pos, ...evalAt1.camera.target, evalAt1.camera.fov]) {
      assert.ok(Number.isFinite(n), 'Expected finite camera values');
    }
    assert.equal(Object.keys(evalAt1.objects).length, scene.objects.length);
    for (const obj of scene.objects) {
      assert.ok(evalAt1.objects[obj.id], `Missing evaluated object ${obj.id}`);
    }
    assert.deepEqual(
      evalAt1.activeOverlays.map((ov) => ov.overlay.id),
      ['title_main'],
    );

    const evalAt4 = evaluateSceneAtTime(scene, 4.0);
    assert.deepEqual(
      evalAt4.activeOverlays.map((ov) => ov.overlay.id),
      ['title_outro'],
    );
  });
});
