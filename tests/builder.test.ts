import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleBuilderPost } from '../src/lib/agents/builder';
import { getStoryboardById } from '../src/lib/scene/templates';
import type { BuiltAsset, SceneGraph } from '../src/lib/scene/schema';

const origin = 'http://localhost:3000';
const asset: BuiltAsset = { parts: [{
  shape: 'box', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 0.5, 0.5],
  color: '#abcdef', metalness: 0.2, roughness: 0.5,
}] };

function fixture(): SceneGraph {
  const scene = structuredClone(getStoryboardById('orson-pitch-reel').shots[0].scene);
  const base = scene.objects[0];
  scene.objects = [
    { ...base, id: 'plain', assetSpec: undefined },
    { ...base, id: 'specified', assetSpec: 'Brushed steel dial' },
    { ...base, id: 'locked' },
    { ...base, id: 'built', builtAsset: asset },
  ];
  scene.locks.objects = { all: false, ids: ['locked'] };
  return scene;
}

function request(scene: SceneGraph, requestOrigin: string | null = origin, host = 'localhost:3000'): Request {
  const headers = new Headers({ 'content-type': 'application/json', host });
  if (requestOrigin !== null) headers.set('origin', requestOrigin);
  return new Request(`${origin}/api/agents/builder`, {
    method: 'POST', headers, body: JSON.stringify({ scene, model: 'gpt-test', reasoningEffort: 'medium' }),
  });
}

test('Builder sends compact, eligible targets with asset specs first', async () => {
  const response = await handleBuilderPost(request(fixture()), async (args) => {
    const { objects } = JSON.parse(args.userText);
    assert.deepEqual(objects.map(({ id }: { id: string }) => id), ['specified', 'plain']);
    assert.equal(objects[0].assetSpec, 'Brushed steel dial');
    assert.equal(objects[0].keyframes, undefined);
    assert.equal(args.model, 'gpt-test');
    assert.equal(args.effort, 'medium');
    return { assets: { specified: asset } };
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { assets: { specified: asset } });
});

test('Builder skips Codex for blocked origins and globally locked objects', async () => {
  const scene = fixture();
  const unexpected = async () => assert.fail('Codex must not run');
  for (const input of [request(scene, null), request(scene, 'http://localhost:3001'), request(scene, origin, 'example.com')]) {
    assert.equal((await handleBuilderPost(input, unexpected)).status, 403);
  }
  scene.locks.objects.all = true;
  const response = await handleBuilderPost(request(scene), unexpected);
  assert.deepEqual(await response.json(), { assets: {} });
});

test('Builder rejects unexpected IDs, invalid parts, and rotated parts outside the cube', async () => {
  const rotated = structuredClone(asset);
  rotated.parts[0].rotation = [0, 0, 30];
  for (const assets of [
    { missing: asset }, { built: asset }, { locked: asset },
    { specified: { parts: Array(41).fill(asset.parts[0]) } },
    { specified: rotated },
  ]) {
    const response = await handleBuilderPost(request(fixture()), async () => ({ assets }));
    assert.equal(response.status, 502);
  }
});
