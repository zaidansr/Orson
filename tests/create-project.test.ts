import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  acceptPlan,
  addTake,
  applyTimeline,
  direction,
  fromPlan,
  hash,
  refresh,
  validateExport,
} from '../src/lib/create/project';
import {
  distribute,
  isCurrent,
  kept,
  matchingTake,
  totalFrames,
  usesPart,
  type Clip,
  type Plan,
  type Project,
  type Take,
} from '../src/lib/create/types';

function film() {
  const plan: Plan = {
    prompt: 'A folding travel kettle',
    product: 'Silicone body, brass lid',
    title: 'Fold',
    aspect: '16:9',
    refs: [],
    seconds: 15,
    scenes: [96, 120, 144].map((frames, i) => ({ frames, prompt: 'Move ' + i, name: 'Scene ' + i })),
  };
  const p = fromPlan(plan);
  p.asset = hash('first design');
  for (const c of p.scenes) refresh(p, c);
  return p;
}
function take(p: Project, c: Clip): Take {
  return {
    asset: p.asset!,
    key: hash(c.stamp, c.motion),
    title: c.name,
    stamp: c.stamp,
    quality: 'draft',
    frames: c.frames,
    aspect: p.aspect,
    parts: [{ id: 'lid', name: 'Lid', color: '#ffc131', metalness: 0.4, roughness: 0.3 }],
    created: 1,
    input: structuredClone(direction(c)),
  };
}
function edit(p: Project, c: Clip, op: string, args: Record<string, unknown> = {}) {
  applyTimeline(p, { op, id: c.id, ...args });
}

test('changing a middle prompt preserves the other shots and its last good take', () => {
  const p = film(),
    [left, middle, right] = p.scenes;
  const untouched = structuredClone([left, right]);
  middle.motion = hash('pan');
  addTake(middle, take(p, middle));
  const first = kept(middle)!;
  edit(p, middle, 'edit', { prompt: 'Slow overhead orbit' });
  assert.equal(isCurrent(middle), false);
  assert.equal(kept(middle), first);
  assert.equal(middle.motion, undefined);
  middle.motion = hash('orbit');
  middle.candidate = take(p, middle);
  assert.throws(() => validateExport(p, 'latest'), /discard/);
  assert.throws(() => edit(p, middle, 'duration', { frames: 180 }), /discard/);
  edit(p, middle, 'discard');
  assert.equal(kept(middle), first);
  middle.candidate = take(p, middle);
  edit(p, middle, 'keep');
  assert.ok(isCurrent(middle));
  assert.equal(middle.takes.length, 2);
  edit(p, middle, 'restore', { key: first.key });
  assert.equal(middle.motion, hash('pan'));
  assert.equal(middle.prompt, 'Move 1');
  assert.deepEqual([left, right], untouched);
  validateExport(p, 'kept');
});

test('scene-specific design and part changes survive history without changing the shared product', () => {
  const p = film(),
    [c, other] = p.scenes;
  const shared = p.asset,
    original = take(p, c);
  addTake(c, original);
  edit(p, c, 'edit', { design: 'A taller kettle with a steel lid' });
  assert.equal(isCurrent(c), false);
  c.overrides = { lid: { color: '#888888', metalness: 1, roughness: 0.2 } };
  refresh(p, c);
  c.candidate = { ...take(p, c), baseAsset: shared, asset: hash('tall') };
  edit(p, c, 'keep');
  assert.equal(c.design, 'A taller kettle with a steel lid');
  assert.equal(other.design, undefined);
  assert.equal(p.asset, shared);
  assert.equal(usesPart(c, 'lid'), true);
  assert.equal(usesPart(c, 'button'), false);
  edit(p, c, 'restore', { key: original.key });
  assert.equal(c.design, undefined);
  assert.deepEqual(c.overrides, {});
  assert.ok(isCurrent(c));
});

test('a cut preserves every source sample with no duplicated boundary or drift', () => {
  for (const at of [1, 32, 95]) {
    const p = film(),
      first = p.scenes[0];
    first.motion = hash('pan');
    edit(p, first, 'split', { frame: at });
    const clips = p.scenes.slice(0, 2);
    const samples = clips.flatMap((c) =>
      Array.from(
        { length: c.frames },
        (_, i) => c.range[0] + (i * (c.range[1] - c.range[0])) / Math.max(1, c.frames - 1),
      ),
    );
    assert.equal(samples.length, 96);
    samples.forEach((f, i) => assert.ok(Math.abs(f - i / 95) < 1e-9));
    assert.equal(totalFrames(p.scenes), 360);
    assert.ok(clips.every((c) => c.motion === hash('pan')));
  }
});

test('reorder reuses takes, fit preserves locks, and explicit timing is frame-exact', () => {
  const p = film(),
    [c, other] = p.scenes;
  addTake(c, take(p, c));
  edit(p, c, 'lock');
  const before = structuredClone(c);
  edit(p, c, 'move', { to: 2 });
  assert.equal(p.scenes[2], c);
  edit(p, other, 'duration', { frames: 72 });
  edit(p, other, 'fit', { frames: 360 });
  assert.equal(totalFrames(p.scenes), 360);
  assert.deepEqual(c, before);
  assert.throws(() => edit(p, c, 'delete'), /Unlock/);
  assert.throws(() => edit(p, c, 'edit', { prompt: 'Erase' }), /Unlock/);
  assert.throws(() => edit(p, c, 'format', { aspect: '9:16' }), /Unlock/);
  assert.deepEqual(distribute([1, 1, 1], 5), [2, 1, 2]);
  assert.throws(() => distribute([2, 2], 1));
  edit(p, other, 'duplicate');
  assert.notEqual(p.scenes[0].id, p.scenes[1].id);
  edit(p, p.scenes[1], 'delete');
  assert.equal(totalFrames(p.scenes), 360);
});

test('master revisions retain protected shots and allow manual edits to be kept', () => {
  const p = film(),
    [manual, locked, replace] = p.scenes;
  edit(p, manual, 'edit', { prompt: 'Hand directed' });
  edit(p, locked, 'lock');
  p.pending = {
    prompt: 'A new ending',
    product: p.product,
    title: 'Cut 2',
    aspect: p.aspect,
    refs: [],
    seconds: 15,
    scenes: [
      { id: manual.id, name: 'Intro', prompt: 'New opening', frames: 24 },
      { id: replace.id, name: 'End', prompt: 'Pull back', frames: 144 },
    ],
  };
  assert.equal(acceptPlan(p, true), false);
  assert.equal(p.scenes[0].prompt, 'Hand directed');
  assert.equal(p.scenes[1], locked);
  assert.equal(p.scenes[2].prompt, 'Pull back');
  assert.equal(p.pending, undefined);
  assert.equal(p.asset, hash('first design'));
  p.pending = {
    prompt: 'All new',
    product: 'New product',
    title: 'Cut 3',
    aspect: p.aspect,
    refs: [],
    seconds: 3,
    scenes: [{ name: 'Switch', prompt: 'Go', frames: 72 }],
  };
  assert.throws(() => acceptPlan(p, false), /Unlock/);
  edit(p, locked, 'lock');
  assert.equal(acceptPlan(p, false), true);
  assert.equal(p.asset, undefined);
  assert.equal(p.scenes.length, 1);
  assert.throws(() => validateExport(p, 'latest'), /product/);
});

test('export cache matches the exact kept version, resolution and motion', () => {
  const p = film(),
    c = p.scenes[0];
  c.motion = hash('slow orbit');
  const full = { ...take(p, c), quality: '720' as const };
  addTake(c, full);
  addTake(c, { ...full, key: hash('same direction larger'), quality: '1080' });
  assert.equal(matchingTake(c, '720', 'latest')?.key, full.key);
  c.motion = hash('new direction');
  assert.equal(matchingTake(c, '720', 'latest'), undefined);
  assert.equal(matchingTake(c, '720', 'kept')?.key, full.key);
  addTake(c, { ...take(p, c), quality: '1080' });
  assert.equal(matchingTake(c, '720', 'kept'), undefined);
});

test('renaming does not invalidate footage, and a new prompt after a split gets a full motion', () => {
  const p = film(),
    first = p.scenes[0];
  first.motion = hash('macro');
  addTake(first, take(p, first));
  edit(p, first, 'rename', { name: 'A new name' });
  assert.equal(first.name, 'A new name');
  assert.ok(isCurrent(first));
  edit(p, first, 'split', { frame: 12 });
  const other = p.scenes[1];
  assert.equal(other.motion, first.motion);
  edit(p, other, 'edit', { prompt: 'Independent direction' });
  assert.deepEqual(other.range, [0, 1]);
  assert.equal(other.motion, undefined);
  assert.equal(first.motion, hash('macro'));
});

test('held and incomplete versions cannot slip into an export', () => {
  const p = film(),
    c = p.scenes[0];
  addTake(c, take(p, c));
  edit(p, c, 'edit', { prompt: '' });
  assert.throws(() => validateExport(p, 'latest'), /direction/);
  validateExport(p, 'kept');
  edit(p, c, 'format', { aspect: '1:1' });
  assert.throws(() => validateExport(p, 'kept'), /aspect/);
  edit(p, c, 'edit', { prompt: 'A new shot' });
  validateExport(p, 'latest');
  edit(p, c, 'duration', { frames: 86400 });
  assert.throws(() => validateExport(p, 'latest'), /hour/);
});
