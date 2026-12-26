import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useSceneStore } from '../src/store/useSceneStore';
import { generateBlenderScript } from '../src/lib/export/blenderExporter';

test('Builder commits once to the original shot, preserving animation and export', () => {
  const state = useSceneStore.getState();
  const { scene, activeShotId, applyBuiltAssets } = state;
  const obj = scene.objects[0];
  const part = { shape: 'cylinder', position: [0,0,0], rotation: [90,0,0],
    scale: [0.5,0.3,0.5], color: '#333333', roughness: 0.4, metalness: 0.9 };
  const assets = { [obj.id]: { parts: [part] } };
  assert.equal(applyBuiltAssets('wrong', scene, assets), false);
  assert.equal(applyBuiltAssets(activeShotId, scene, { [obj.id]: { parts: [] } }), false);
  assert.equal(applyBuiltAssets(activeShotId, scene, assets), true);
  assert.equal(applyBuiltAssets(activeShotId, scene, assets), false);
  const built = useSceneStore.getState();
  assert.deepEqual(built.scene.objects[0].keyframes, obj.keyframes);
  assert.match(generateBlenderScript(built.getProject()), /piece.parent = obj_/);
  built.updateObjectProps(obj.id, { builtAsset: undefined });
  assert.equal(useSceneStore.getState().scene.objects[0].builtAsset, undefined);
  built.undo();
  assert.deepEqual(useSceneStore.getState().scene.objects[0].builtAsset, assets[obj.id]);
  built.undo();
  assert.deepEqual(useSceneStore.getState().scene, scene);
});
