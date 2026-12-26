import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SceneGraphSchema,
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
  type SceneLocks,
} from '../src/lib/scene/schema';
import { SCENE_TEMPLATES, getTemplateById } from '../src/lib/scene/templates';

function assertUniqueIds(ids: readonly string[], label: string): void {
  const unique = new Set(ids);
  assert.equal(unique.size, ids.length, `Expected unique ${label} IDs`);
}

describe('Scene templates and schema validation', () => {
  it('validates all 3 scene templates against SceneGraphSchema with unique IDs and valid timing', () => {
    const templateIds = SCENE_TEMPLATES.map((tpl) => tpl.id);
    assert.deepEqual(templateIds, ['cinematic-orbit', 'concept-explainer', 'product-reveal']);

    for (const tpl of SCENE_TEMPLATES) {
      const parsed = SceneGraphSchema.parse(tpl.scene);

      assert.ok(parsed.meta.fps > 0, `${tpl.id}: fps must be positive`);
      assert.ok(parsed.meta.duration > 0, `${tpl.id}: duration must be positive`);

      assertUniqueIds(
        parsed.objects.map((o) => o.id),
        `${tpl.id} object`,
      );
      assertUniqueIds(
        parsed.lights.map((l) => l.id),
        `${tpl.id} light`,
      );
      assertUniqueIds(
        parsed.overlays.map((ov) => ov.id),
        `${tpl.id} overlay`,
      );
      assertUniqueIds(
        parsed.beats.map((b) => b.id),
        `${tpl.id} beat`,
      );

      for (const beat of parsed.beats) {
        assert.ok(
          beat.t >= 0 && beat.t <= parsed.meta.duration,
          `${tpl.id}: beat "${beat.id}" timestamp ${beat.t} out of [0, ${parsed.meta.duration}]`,
        );
      }
    }
  });

  it('configures expected default lock presets on cinematic-orbit', () => {
    const orbit = getTemplateById('cinematic-orbit').scene;

    assert.equal(isCameraLocked(orbit.locks), false);
    assert.equal(isEnvironmentLocked(orbit.locks), false);
    assert.equal(orbit.locks.lights.all, true);
    assert.equal(isLightLocked(orbit.locks, 'key'), true);
    assert.equal(isLightLocked(orbit.locks, 'rim'), true);
    assert.equal(isObjectLocked(orbit.locks, 'hero_monolith'), true);
    assert.equal(isObjectLocked(orbit.locks, 'pedestal'), false);
    assert.equal(isOverlayLocked(orbit.locks, 'title_main'), false);
  });

  it('returns matching template in getTemplateById and falls back cleanly for unknown IDs', () => {
    assert.equal(getTemplateById('concept-explainer').id, 'concept-explainer');
    assert.equal(getTemplateById('product-reveal').id, 'product-reveal');
    assert.equal(getTemplateById('does-not-exist').id, SCENE_TEMPLATES[0].id);
  });

  it('rejects invalid scene graphs via SceneGraphSchema.safeParse', () => {
    const base = structuredClone(SCENE_TEMPLATES[0].scene);

    const emptyCamKf = structuredClone(base);
    emptyCamKf.camera.keyframes = [];
    assert.equal(SceneGraphSchema.safeParse(emptyCamKf).success, false);

    const outOfRangeFovLow = structuredClone(base);
    outOfRangeFovLow.camera.fov = 5;
    assert.equal(SceneGraphSchema.safeParse(outOfRangeFovLow).success, false);

    const outOfRangeFovHigh = structuredClone(base);
    outOfRangeFovHigh.camera.fov = 150;
    assert.equal(SceneGraphSchema.safeParse(outOfRangeFovHigh).success, false);

    const negativeDuration = structuredClone(base);
    negativeDuration.meta.duration = -2;
    assert.equal(SceneGraphSchema.safeParse(negativeDuration).success, false);

    const unknownGeometry = structuredClone(base) as unknown as {
      objects: Array<{ geometry: string }>;
    };
    unknownGeometry.objects[0].geometry = 'dodecahedron';
    assert.equal(SceneGraphSchema.safeParse(unknownGeometry).success, false);
  });

  it('evaluates all 5 lock helper predicates for all: true and per-ID membership', () => {
    const perIdLocks: SceneLocks = {
      camera: false,
      environment: true,
      lights: { all: false, ids: ['key'] },
      objects: { all: false, ids: ['hero_monolith'] },
      overlays: { all: false, ids: ['title_main'] },
    };

    assert.equal(isCameraLocked(perIdLocks), false);
    assert.equal(isEnvironmentLocked(perIdLocks), true);
    assert.equal(isLightLocked(perIdLocks, 'key'), true);
    assert.equal(isLightLocked(perIdLocks, 'rim'), false);
    assert.equal(isObjectLocked(perIdLocks, 'hero_monolith'), true);
    assert.equal(isObjectLocked(perIdLocks, 'pedestal'), false);
    assert.equal(isOverlayLocked(perIdLocks, 'title_main'), true);
    assert.equal(isOverlayLocked(perIdLocks, 'title_outro'), false);

    const allTrueLocks: SceneLocks = {
      camera: true,
      environment: false,
      lights: { all: true, ids: [] },
      objects: { all: true, ids: [] },
      overlays: { all: true, ids: [] },
    };

    assert.equal(isCameraLocked(allTrueLocks), true);
    assert.equal(isEnvironmentLocked(allTrueLocks), false);
    assert.equal(isLightLocked(allTrueLocks, 'any_light'), true);
    assert.equal(isObjectLocked(allTrueLocks, 'any_object'), true);
    assert.equal(isOverlayLocked(allTrueLocks, 'any_overlay'), true);
  });
});
