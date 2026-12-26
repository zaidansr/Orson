import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fovToFocalLengthMm,
  generateBlenderScript,
  toBlenderPos,
} from '../src/lib/export/blenderExporter';
import {
  generateAgentSpecMarkdown,
  generateStoryboardJson,
} from '../src/lib/export/specExporter';
import { StoryboardProjectSchema } from '../src/lib/scene/schema';
import { getStoryboardById } from '../src/lib/scene/templates';

describe('Deterministic Blender, Agent Spec Markdown, and JSON Exporters', () => {
  it('toBlenderPos maps Three.js Y-up (x, y, z) to Blender Z-up (x, -z, y)', () => {
    assert.deepEqual(toBlenderPos([1, 2, 3]), [1, -3, 2]);
    assert.deepEqual(toBlenderPos([-2.5, 4, -7]), [-2.5, 7, 4]);
    const origin = toBlenderPos([0, 0, 0]);
    assert.deepEqual(origin, [0, 0, 0]);
    assert.equal(Object.is(origin[1], -0), false);
  });

  it('fovToFocalLengthMm produces realistic focal lengths with narrower FOV yielding longer focal length', () => {
    const f24 = fovToFocalLengthMm(24);
    const f38 = fovToFocalLengthMm(38);
    const f60 = fovToFocalLengthMm(60);

    assert.ok(f24 > f38 && f38 > f60, `Expected ${f24} > ${f38} > ${f60}`);
    assert.ok(f24 >= 45 && f24 <= 50, `24 deg vertical FOV ~47.6mm, got ${f24}`);
    assert.ok(f38 >= 28 && f38 <= 31, `38 deg vertical FOV ~29.4mm, got ${f38}`);
    assert.ok(f60 >= 16 && f60 <= 19, `60 deg vertical FOV ~17.5mm, got ${f60}`);
  });

  it('generateBlenderScript produces valid headless EEVEE script with collections, TRACK_TO, markers, specs, locks, and accurate frame ranges', () => {
    const pitchReel = getStoryboardById('orson-pitch-reel');
    const script = generateBlenderScript(pitchReel);

    assert.ok(script.includes('import bpy'));
    assert.ok(script.includes("scene.render.engine = 'BLENDER_EEVEE_NEXT'"));
    assert.ok(script.includes("scene.render.engine = 'BLENDER_EEVEE'"));
    assert.ok(script.includes("constraints.new(type='TRACK_TO')"));
    assert.ok(script.includes('scene.timeline_markers.new('));
    assert.ok(script.includes('# ORSON ASSET SPEC:'));
    assert.ok(script.includes('# [LOCKED]'));

    const fps = pitchReel.shots[0].scene.meta.fps;
    let expectedTotalFrames = 0;
    let cursor = 1;

    pitchReel.shots.forEach((shot, idx) => {
      const count = Math.round(shot.scene.meta.duration * fps);
      const startFrame = cursor;
      const endFrame = startFrame + count - 1;
      cursor = endFrame + 1;
      expectedTotalFrames += count;

      assert.ok(
        script.includes(`Shot_${idx + 1}_`),
        `Missing per-shot collection for Shot ${idx + 1}`,
      );
      assert.ok(
        script.includes(`(frames ${startFrame}..${endFrame}, ${shot.scene.meta.duration}s)`),
        `Missing frame range ${startFrame}..${endFrame} for Shot ${idx + 1}`,
      );
      assert.ok(
        script.includes(`timeline_markers.new(name="Shot_${idx + 1}", frame=${startFrame})`),
        `Missing timeline marker for Shot ${idx + 1} at frame ${startFrame}`,
      );
    });

    assert.equal(expectedTotalFrames, 360);
    assert.ok(script.includes(`scene.frame_end = ${expectedTotalFrames}`));
  });

  it('generateAgentSpecMarkdown includes project title, all shots, lock constraints, beats, lens mm, and asset specs', () => {
    const pitchReel = getStoryboardById('orson-pitch-reel');
    const md = generateAgentSpecMarkdown(pitchReel);

    assert.ok(md.includes(`# Orson Agent Build Spec — ${pitchReel.title}`));

    for (const shot of pitchReel.shots) {
      assert.ok(md.includes(shot.name), `Missing shot name "${shot.name}"`);
      for (const beat of shot.scene.beats) {
        assert.ok(md.includes(`| ${beat.t} | ${beat.label} |`), `Missing beat ${beat.label}`);
      }
      for (const obj of shot.scene.objects) {
        if (obj.assetSpec) {
          assert.ok(md.includes(obj.assetSpec), `Missing assetSpec for ${obj.id}`);
        }
      }
    }

    assert.ok(md.includes('mm (36mm eq.)'));
    assert.ok(md.includes('`[DO NOT MODIFY]` All lights locked'));
    assert.ok(md.includes('Hero Monolith (`hero_monolith`)'));
    assert.ok(md.includes('| `hero_monolith` | Hero Monolith |'));
    assert.ok(md.includes('`[DO NOT MODIFY]`'));
  });

  it('generateStoryboardJson round-trips cleanly through StoryboardProjectSchema.parse', () => {
    const pitchReel = getStoryboardById('orson-pitch-reel');
    const json = generateStoryboardJson(pitchReel);
    const parsedRaw: unknown = JSON.parse(json);
    const roundTripped = StoryboardProjectSchema.parse(parsedRaw);

    assert.deepEqual(roundTripped, pitchReel);
    assert.equal(roundTripped.shots.length, 3);
  });
});
