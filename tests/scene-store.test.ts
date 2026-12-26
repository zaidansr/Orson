import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_LOCK_GUARD_PATCH } from '../src/lib/scene/patchEngine';
import { useSceneStore } from '../src/store/useSceneStore';

describe('useSceneStore behavioral state transitions', () => {
  beforeEach(() => {
    useSceneStore.getState().loadTemplate('cinematic-orbit');
  });

  it('guards locked object and light mutations until unlocked, then pushes undo history', () => {
    const store = useSceneStore.getState();
    const initialHeroColor = store.scene.objects.find((o) => o.id === 'hero_monolith')?.color;
    const initialKeyIntensity = store.scene.lights.find((l) => l.id === 'key')?.intensity;

    store.updateObjectProps('hero_monolith', { color: '#22c55e' });
    store.updateLight('key', { intensity: 9.5 });

    let state = useSceneStore.getState();
    assert.equal(
      state.scene.objects.find((o) => o.id === 'hero_monolith')?.color,
      initialHeroColor,
    );
    assert.equal(state.scene.lights.find((l) => l.id === 'key')?.intensity, initialKeyIntensity);
    assert.equal(state.canUndo(), false);

    // Unlock hero_monolith and lights track, then mutate
    state.toggleEntityLock('objects', 'hero_monolith');
    state.toggleTrackLock('lights');
    useSceneStore.getState().updateObjectProps('hero_monolith', { color: '#22c55e' });
    useSceneStore.getState().updateLight('key', { intensity: 9.5 });

    state = useSceneStore.getState();
    assert.equal(state.scene.objects.find((o) => o.id === 'hero_monolith')?.color, '#22c55e');
    assert.equal(state.scene.lights.find((l) => l.id === 'key')?.intensity, 9.5);
    assert.equal(state.canUndo(), true);
    assert.equal(state.past.length, 4);
  });

  it('supports undo, redo, and clears future stack on new edit', () => {
    const originalTitle = useSceneStore.getState().scene.meta.title;
    useSceneStore.getState().updateMeta({ title: 'Title V2' });
    useSceneStore.getState().updateMeta({ title: 'Title V3' });

    assert.equal(useSceneStore.getState().scene.meta.title, 'Title V3');
    assert.equal(useSceneStore.getState().canUndo(), true);
    assert.equal(useSceneStore.getState().canRedo(), false);

    useSceneStore.getState().undo();
    assert.equal(useSceneStore.getState().scene.meta.title, 'Title V2');
    assert.equal(useSceneStore.getState().canRedo(), true);

    useSceneStore.getState().undo();
    assert.equal(useSceneStore.getState().scene.meta.title, originalTitle);

    useSceneStore.getState().redo();
    assert.equal(useSceneStore.getState().scene.meta.title, 'Title V2');

    // New edit after undo should clear future
    useSceneStore.getState().updateMeta({ title: 'Title Branch' });
    assert.equal(useSceneStore.getState().scene.meta.title, 'Title Branch');
    assert.equal(useSceneStore.getState().canRedo(), false);
    assert.equal(useSceneStore.getState().future.length, 0);
  });

  it('applies DEMO_LOCK_GUARD_PATCH with appliedOps + blockedOps and cleanly reverts on undo', () => {
    const initialSnapshot = structuredClone(useSceneStore.getState().scene);
    const result = useSceneStore.getState().applyScenePatch(DEMO_LOCK_GUARD_PATCH);

    const afterPatch = useSceneStore.getState();
    assert.ok(afterPatch.lastPatchResult !== null);
    assert.ok(result.appliedOps.length >= 2);
    assert.equal(result.blockedOps.length, 2);
    assert.equal(afterPatch.lastPatchResult?.appliedOps.length, result.appliedOps.length);
    assert.equal(afterPatch.lastPatchResult?.blockedOps.length, 2);
    assert.ok(afterPatch.scene.beats.some((b) => b.id === 'beat_hero_hold'));

    afterPatch.undo();
    assert.deepEqual(useSceneStore.getState().scene, initialSnapshot);
  });

  it('advances and wraps across beats via jumpToBeat next and prev', () => {
    // cinematic-orbit beats: 0.5, 2.8, 5.2
    const store = useSceneStore.getState();
    assert.equal(store.currentTime, 0);

    store.jumpToBeat('next');
    assert.equal(useSceneStore.getState().currentTime, 0.5);

    useSceneStore.getState().jumpToBeat('next');
    assert.equal(useSceneStore.getState().currentTime, 2.8);

    useSceneStore.getState().jumpToBeat('next');
    assert.equal(useSceneStore.getState().currentTime, 5.2);

    // Wrap forward to first beat
    useSceneStore.getState().jumpToBeat('next');
    assert.equal(useSceneStore.getState().currentTime, 0.5);

    // Wrap backward to last beat
    useSceneStore.getState().jumpToBeat('prev');
    assert.equal(useSceneStore.getState().currentTime, 5.2);

    useSceneStore.getState().jumpToBeat('prev');
    assert.equal(useSceneStore.getState().currentTime, 2.8);
  });

  it('switches active template and clears history on loadTemplate', () => {
    useSceneStore.getState().updateMeta({ title: 'Edited Title' });
    useSceneStore.getState().undo();
    assert.equal(useSceneStore.getState().canRedo(), true);

    useSceneStore.getState().loadTemplate('product-reveal');
    const state = useSceneStore.getState();
    assert.equal(state.activeTemplateId, 'product-reveal');
    assert.equal(state.scene.meta.title, 'Product Reveal: Aura Speaker');
    assert.equal(state.past.length, 0);
    assert.equal(state.future.length, 0);
    assert.equal(state.canUndo(), false);
    assert.equal(state.canRedo(), false);
    assert.equal(state.lastPatchResult, null);
  });
});
