import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCriticSystemPrompt,
  buildDirectorSystemPrompt,
  estimateTokens,
  serializeSceneForAgent,
} from '../src/lib/agents/prompts';
import { runDemoCritic, runDemoDirector } from '../src/lib/agents/demoAgents';
import { validateAndApplyPatch } from '../src/lib/scene/patchEngine';
import { buildCodexExecArgs } from '../src/lib/agents/codexCli';
import { extractJsonObject } from '../src/lib/agents/providers';
import {
  AgentProviderIdSchema,
  CriticResponseSchema,
  ReasoningEffortSchema,
  ScenePatchSchema,
  StoryboardProjectSchema,
  isLightLocked,
  isObjectLocked,
  type SceneGraph,
} from '../src/lib/scene/schema';
import { STORYBOARD_TEMPLATES, getStoryboardById } from '../src/lib/scene/templates';

function clonePitchShot(shotIndex: number): SceneGraph {
  const reel = getStoryboardById('orson-pitch-reel');
  return structuredClone(reel.shots[shotIndex].scene);
}

describe('Storyboard templates, prompt serialization, and Demo Agents', () => {
  it('validates all 3 STORYBOARD_TEMPLATES against StoryboardProjectSchema and verifies orson-pitch-reel specs and locks', () => {
    const ids = STORYBOARD_TEMPLATES.map((tpl) => tpl.id);
    assert.deepEqual(ids, ['orson-pitch-reel', 'rally-previz', 'orbital-explainer']);

    for (const tpl of STORYBOARD_TEMPLATES) {
      const parsed = StoryboardProjectSchema.parse(tpl);
      assert.ok(parsed.shots.length >= 2, `${tpl.id} must have at least 2 shots`);
      for (const shot of parsed.shots) {
        assert.ok(shot.scene.meta.duration > 0);
        assert.ok(shot.scene.meta.fps > 0);
      }
    }

    const pitchReel = getStoryboardById('orson-pitch-reel');
    assert.equal(pitchReel.shots.length, 3);
    assert.deepEqual(
      pitchReel.shots.map((s) => s.id),
      ['shot_hook', 'shot_lock', 'shot_export'],
    );

    for (const shot of pitchReel.shots) {
      assert.ok((shot.scene.meta.shotGoal ?? '').length > 0, `${shot.id} missing shotGoal`);
      assert.ok((shot.scene.meta.styleSpec ?? '').length > 0, `${shot.id} missing styleSpec`);
      assert.ok(
        shot.scene.objects.some((obj) => Boolean(obj.assetSpec && obj.assetSpec.length > 0)),
        `${shot.id} must include assetSpec metadata`,
      );
    }

    const shot2 = pitchReel.shots[1].scene;
    assert.equal(shot2.locks.lights.all, true);
    assert.ok(shot2.locks.objects.ids.includes('hero_monolith'));
    assert.equal(isObjectLocked(shot2.locks, 'hero_monolith'), true);
    assert.equal(isLightLocked(shot2.locks, 'key'), true);
  });

  it('serializeSceneForAgent compacts JSON, rounds floats to <= 2 decimals, and estimateTokens returns positive integers', () => {
    const scene = clonePitchShot(1);
    scene.camera.keyframes[0].pos = [1.23456789, 2.98765432, -3.4567891];
    scene.objects[0].keyframes[0].rot = [12.3456, 45.6789, -0.0049];
    scene.lights[0].intensity = 2.67891;

    const compact = serializeSceneForAgent(scene);
    const pretty = JSON.stringify(scene, null, 2);

    assert.ok(compact.length < pretty.length);
    assert.equal(/\.\d{3,}/.test(compact), false, 'All floats must be rounded to <= 2 decimals');

    const parsed = JSON.parse(compact) as {
      camera: { keyframes: Array<{ pos: [number, number, number] }> };
      objects: Array<{ keyframes: Array<{ rot: [number, number, number] }> }>;
      lights: Array<{ intensity: number }>;
    };

    assert.deepEqual(parsed.camera.keyframes[0].pos, [1.23, 2.99, -3.46]);
    assert.deepEqual(parsed.objects[0].keyframes[0].rot, [12.35, 45.68, 0]);
    assert.equal(parsed.lights[0].intensity, 2.68);

    const minTokens = estimateTokens('');
    const compactTokens = estimateTokens(compact);
    const prettyTokens = estimateTokens(pretty);

    assert.equal(Number.isInteger(minTokens), true);
    assert.equal(minTokens, 1);
    assert.equal(Number.isInteger(compactTokens), true);
    assert.ok(compactTokens > 0);
    assert.ok(compactTokens < prettyTokens);

    assert.ok(buildDirectorSystemPrompt().includes('ScenePatchOp'));
    assert.ok(buildCriticSystemPrompt().includes('VisualDiagnostic'));
  });

  it('runDemoDirector produces valid ScenePatch payloads and obeys lock guards on shot_lock', () => {
    const prompts = [
      'orbit 180 degrees',
      'pull wider',
      'brighter lighting',
      'recolor hero monolith green',
    ];

    for (const prompt of prompts) {
      const scene = clonePitchShot(1);
      const res = runDemoDirector(scene, prompt);
      const validated = ScenePatchSchema.parse(res.patch);
      assert.ok(validated.ops.length > 0, `Prompt "${prompt}" must emit ops`);
      assert.ok(res.agentNote.length > 0);
    }

    // Orbit applies cleanly on unlocked camera of shot_lock
    const orbitScene = clonePitchShot(1);
    const orbitDir = runDemoDirector(orbitScene, 'orbit 180 degrees');
    const orbitApplied = validateAndApplyPatch(orbitScene, orbitDir.patch);
    assert.equal(orbitApplied.errors.length, 0);
    assert.equal(orbitApplied.blockedOps.length, 0);
    assert.ok(orbitApplied.appliedOps.length >= 2);
    assert.equal(orbitApplied.nextScene.camera.pathMode, 'spline');
    assert.equal(orbitApplied.nextScene.camera.keyframes.length, 4);

    // Pull wider applies cleanly on unlocked camera
    const wideScene = clonePitchShot(1);
    const wideDir = runDemoDirector(wideScene, 'pull wider');
    const wideApplied = validateAndApplyPatch(wideScene, wideDir.patch);
    assert.equal(wideApplied.blockedOps.length, 0);
    assert.equal(wideApplied.nextScene.camera.fov, 48);

    // "brighter lighting" produces a valid patch and preserves locked lights & hero_monolith
    const lightPromptScene = clonePitchShot(1);
    const lightPromptDir = runDemoDirector(lightPromptScene, 'brighter lighting');
    const lightPromptApplied = validateAndApplyPatch(lightPromptScene, lightPromptDir.patch);
    assert.equal(lightPromptApplied.errors.length, 0);
    assert.deepEqual(lightPromptApplied.nextScene.lights, lightPromptScene.lights);

    // "warm key light" emits upsertLight which is physically blocked by lights.all on shot_lock
    const warmLightScene = clonePitchShot(1);
    const warmLightDir = runDemoDirector(warmLightScene, 'warm key light');
    const warmLightApplied = validateAndApplyPatch(warmLightScene, warmLightDir.patch);
    assert.ok(warmLightApplied.blockedOps.length >= 1);
    assert.deepEqual(warmLightApplied.nextScene.lights, warmLightScene.lights);

    // Recolor hero monolith is blocked because hero_monolith is locked on shot_lock
    const recolorScene = clonePitchShot(1);
    const recolorDir = runDemoDirector(recolorScene, 'recolor hero monolith green');
    const recolorApplied = validateAndApplyPatch(recolorScene, recolorDir.patch);
    assert.ok(recolorApplied.blockedOps.some((b) => b.target === 'hero_monolith'));
    const heroBefore = recolorScene.objects.find((o) => o.id === 'hero_monolith');
    const heroAfter = recolorApplied.nextScene.objects.find((o) => o.id === 'hero_monolith');
    assert.deepEqual(heroAfter, heroBefore);

    // Combined prompt: locked hero_monolith is blocked while unlocked camera orbit + beat hold apply
    const comboScene = clonePitchShot(1);
    const comboDir = runDemoDirector(
      comboScene,
      'orbit 180 degrees with slower hold and recolor hero monolith green',
    );
    const comboApplied = validateAndApplyPatch(comboScene, comboDir.patch);
    assert.ok(comboApplied.blockedOps.some((b) => b.target === 'hero_monolith'));
    assert.ok(
      comboApplied.appliedOps.some((a) => a.target === 'camera' || a.target === 'beat-hold'),
    );
    assert.ok(comboApplied.nextScene.beats.some((b) => b.id === 'beat-hold'));
  });

  it('runDemoCritic reacts to scene quality, reports accurate lock fixability, and feeds targeted fixes back into runDemoDirector', () => {
    const wellLitScene = clonePitchShot(1);
    const goodCritique = CriticResponseSchema.parse(
      runDemoCritic(wellLitScene, 'shot_lock', 3),
    );

    // Build a broken dark linear-path shot with camera < 3.0 units and missing assetSpec
    const brokenLocked = clonePitchShot(1);
    brokenLocked.camera.pathMode = 'linear';
    brokenLocked.camera.keyframes = [
      { t: 0, pos: [0, 1.3, 2.1], target: [0, 1.3, 0], fov: 38, ease: 'linear' },
      { t: 2.5, pos: [1.8, 1.3, 1.2], target: [0, 1.3, 0], fov: 38, ease: 'linear' },
      { t: 5.5, pos: [0, 1.3, -2.2], target: [0, 1.3, 0], fov: 38, ease: 'linear' },
    ];
    for (const light of brokenLocked.lights) {
      light.intensity = 0.05;
    }
    for (const obj of brokenLocked.objects) {
      delete obj.assetSpec;
    }

    const brokenCritiqueLocked = CriticResponseSchema.parse(
      runDemoCritic(brokenLocked, 'shot_broken', 3),
    );

    assert.ok(
      goodCritique.overallScore > brokenCritiqueLocked.overallScore,
      `Expected well-lit spline shot (${goodCritique.overallScore}) to outscore broken shot (${brokenCritiqueLocked.overallScore})`,
    );

    const categories = new Set(brokenCritiqueLocked.diagnostics.map((d) => d.category));
    assert.ok(categories.has('framing'));
    assert.ok(categories.has('composition'));
    assert.ok(categories.has('lighting'));
    assert.ok(categories.has('continuity'));

    const lockedLightDiag = brokenCritiqueLocked.diagnostics.find(
      (d) => d.category === 'lighting',
    );
    assert.ok(lockedLightDiag, 'Expected lighting diagnostic on dark shot');
    assert.equal(lockedLightDiag.canFixRespectingLocks, false);

    // Unlock lights and re-run critic
    const brokenUnlocked = structuredClone(brokenLocked);
    brokenUnlocked.locks.lights.all = false;
    const brokenCritiqueUnlocked = CriticResponseSchema.parse(
      runDemoCritic(brokenUnlocked, 'shot_broken', 3),
    );
    const unlockedLightDiag = brokenCritiqueUnlocked.diagnostics.find(
      (d) => d.category === 'lighting',
    );
    assert.ok(unlockedLightDiag, 'Expected lighting diagnostic on unlocked dark shot');
    assert.equal(unlockedLightDiag.canFixRespectingLocks, true);

    // Feed VisualDiagnostic back into runDemoDirector for targeted fix
    const lightFix = runDemoDirector(
      brokenUnlocked,
      unlockedLightDiag.fixInstruction,
      unlockedLightDiag,
    );
    const parsedLightFix = ScenePatchSchema.parse(lightFix.patch);
    assert.ok(parsedLightFix.ops.length > 0);
    const appliedLightFix = validateAndApplyPatch(brokenUnlocked, parsedLightFix);
    assert.equal(appliedLightFix.blockedOps.length, 0);
    const totalIntensityBefore = brokenUnlocked.lights.reduce((s, l) => s + l.intensity, 0);
    const totalIntensityAfter = appliedLightFix.nextScene.lights.reduce(
      (s, l) => s + l.intensity,
      0,
    );
    assert.ok(totalIntensityAfter > totalIntensityBefore);

    // Also feed framing diagnostic back into runDemoDirector
    const framingDiag = brokenCritiqueUnlocked.diagnostics.find(
      (d) => d.category === 'framing',
    );
    assert.ok(framingDiag, 'Expected framing diagnostic when camera < 3.0 units');
    const framingFix = runDemoDirector(brokenUnlocked, framingDiag.fixInstruction, framingDiag);
    const parsedFramingFix = ScenePatchSchema.parse(framingFix.patch);
    const appliedFramingFix = validateAndApplyPatch(brokenUnlocked, parsedFramingFix);
    assert.equal(appliedFramingFix.nextScene.camera.pathMode, 'spline');
  });

  it('validates codex provider schemas and buildCodexExecArgs locked-down flags', () => {
    assert.equal(AgentProviderIdSchema.parse('codex'), 'codex');
    assert.equal(ReasoningEffortSchema.parse('low'), 'low');

    const args = buildCodexExecArgs({
      model: 'gpt-6.3-astra',
      effort: 'low',
      outputFile: '/tmp/out.json',
      cwd: '/tmp/empty-cwd',
      imagePaths: ['/tmp/frame-1.png', '/tmp/frame-2.jpg'],
    });

    assert.equal(args[0], 'exec');
    assert.equal(args[args.length - 1], '-');

    const expectedPairs: Array<[string, string | null]> = [
      ['--ephemeral', null],
      ['--skip-git-repo-check', null],
      ['--sandbox', 'read-only'],
      ['--web-search', 'disabled'],
      ['--no-read-memories', null],
      ['--no-subagents', null],
      ['--color', 'never'],
      ['--effort', 'low'],
      ['--model', 'gpt-6.3-astra'],
      ['-C', '/tmp/empty-cwd'],
      ['-o', '/tmp/out.json'],
    ];

    for (const [flag, val] of expectedPairs) {
      const idx = args.indexOf(flag);
      assert.ok(idx !== -1, `Expected flag ${flag} in buildCodexExecArgs`);
      if (val !== null) {
        assert.equal(args[idx + 1], val, `Expected ${flag} value to be ${val}`);
      }
    }

    const firstImgIdx = args.indexOf('-i');
    assert.ok(firstImgIdx !== -1);
    assert.equal(args[firstImgIdx + 1], '/tmp/frame-1.png');
    const secondImgIdx = args.indexOf('-i', firstImgIdx + 1);
    assert.ok(secondImgIdx !== -1);
    assert.equal(args[secondImgIdx + 1], '/tmp/frame-2.jpg');
  });

  it('extractJsonObject parses raw JSON objects, markdown-fenced json blocks, and rejects empty strings', () => {
    const raw = extractJsonObject('{"summary":"Orbit camera","ops":[]}');
    assert.deepEqual(raw, { summary: 'Orbit camera', ops: [] });

    const fenced = extractJsonObject('```json\n{\n  "overallScore": 88,\n  "diagnostics": []\n}\n```');
    assert.deepEqual(fenced, { overallScore: 88, diagnostics: [] });

    assert.throws(() => extractJsonObject(''), /empty/i);
    assert.throws(() => extractJsonObject('   \n  '), /empty/i);
  });
});
