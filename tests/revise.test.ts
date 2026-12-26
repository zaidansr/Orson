import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POST } from '../src/app/api/revise/route';
import { handleRevisePost } from '../src/lib/agents/revise';

const local = 'http://localhost:3000';
const dial = { color: '#111111', metalness: 0.2, roughness: 0.4 };
const strap = { color: '#222222', metalness: 0, roughness: 1 };
const base = { dial, strap };

function request(body: unknown, origin = local, target = local, host = new URL(target).host) {
  return new Request(target + '/api/revise', {
    method: 'POST',
    headers: { origin, host, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('POST applies a literal color and preserves other material values', async () => {
  const response = await POST(request({ part: 'dial', prompt: '#Ab123C', base }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    materials: { dial: { ...dial, color: '#ab123c' }, strap },
  });
});

test('POST can add a material missing from the partial base', async () => {
  const response = await POST(request({ part: 'print', prompt: '#fefefe', base: {} }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    materials: { print: { color: '#fefefe', metalness: 0, roughness: 0.5 } },
  });
});

test('revision sends Astra only the selected material and merges its validated result', async () => {
  const update = { color: '#333333', metalness: 1, roughness: 0 };
  let calls = 0;
  const response = await handleRevisePost(request({ part: 'dial', prompt: 'Polished gray', base }), async (args) => {
    calls++;
    assert.equal(args.model, 'gpt-6.3-astra');
    assert.equal(args.effort, 'low');
    assert.deepEqual(JSON.parse(args.userText), { part: 'dial', current: dial, prompt: 'Polished gray' });
    return update;
  });
  assert.equal(calls, 1);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { materials: { dial: update, strap } });
});

test('POST rejects remote origins, remote targets, and mismatched host headers', async () => {
  const body = { part: 'dial', prompt: '#000000', base };
  for (const incoming of [
    request(body, 'https://example.com'),
    request(body, local, local, 'example.com'),
    request(body, 'https://example.com', 'https://example.com'),
    request(body, 'null'),
  ]) {
    assert.equal((await POST(incoming)).status, 403);
  }
});

test('POST rejects unknown parts, blank prompts, and invalid base material values', async () => {
  for (const body of [
    { part: 'bezel', prompt: '#000000', base },
    { part: 'dial', prompt: ' ', base },
    { part: 'dial', prompt: '#000000', base: { bezel: dial } },
    { part: 'dial', prompt: '#000000', base: { dial: { ...dial, metalness: -0.1 } } },
  ]) {
    assert.equal((await POST(request(body))).status, 400);
  }
});

test('revision rejects malformed, out-of-bounds, and extra model fields', async () => {
  for (const output of [
    { ...dial, roughness: 1.01 },
    { ...dial, color: '#fff' },
    { ...dial, strap },
  ]) {
    const response = await handleRevisePost(request({ part: 'dial', prompt: 'Polish', base }), async () => output);
    assert.equal(response.status, 502);
  }
});
