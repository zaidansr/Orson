import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { GET as fileGET } from '../src/app/api/create/file/route';
import { GET as createGET, POST as createPOST } from '../src/app/api/create/route';
import { AssetSchema, type Asset } from '../src/lib/create/asset';
import {
  addTake,
  assetFile,
  atomic,
  direction,
  folder,
  fromPlan,
  hash,
  load,
  projects,
  read,
  recent,
  refresh,
  save,
  takeFolder,
  uid,
} from '../src/lib/create/project';
import { productInfo } from '../src/lib/create/render';
import { isCurrent, kept, type Clip, type Plan, type Project, type Take } from '../src/lib/create/types';
import { cancel, enqueue, invalidate, retry, reuseExport, setDesign } from '../src/lib/create/work';

const origin = 'http://localhost:3000';

function makePlan(title = 'Arc Headphones'): Plan {
  return {
    title,
    product: 'Graphite over-ear headphones with stitched cushion',
    aspect: '16:9',
    seconds: 15,
    refs: [],
    prompt: 'Make a 15-second commercial for ARC over-ear headphones.',
    scenes: [
      { name: 'Texture', prompt: 'Glide along the stitched cushion.', frames: 96 },
      { name: 'Mechanism', prompt: 'Follow the hinge folding inward.', frames: 120 },
      { name: 'Reveal', prompt: 'Pull back to the complete headset.', frames: 144 },
    ],
  };
}

function makeTakeRecord(p: Project, c: Clip, quality: Take['quality'] = '720', label = c.name): Take {
  return {
    key: hash(c.id, c.stamp, c.motion, quality, label),
    asset: p.asset!,
    baseAsset: p.asset,
    frames: c.frames,
    aspect: p.aspect,
    quality,
    stamp: c.stamp,
    title: label,
    parts: [
      { id: 'cushion', name: 'Cushion', color: '#2b2b2b', metalness: 0.1, roughness: 0.7 },
      { id: 'hinge', name: 'Hinge', color: '#555555', metalness: 0.85, roughness: 0.25 },
    ],
    input: structuredClone(direction(c)),
    created: 1_700_000_000_000,
  };
}

const sampleAsset: Asset = AssetSchema.parse({
  parts: [
    {
      id: 'cushion',
      name: 'Cushion',
      color: '#2b2b2b',
      metalness: 0.1,
      roughness: 0.7,
      pivot: [0, 0, 0],
      shapes: [{ geometry: { kind: 'box', size: [1, 1, 0.5] } }],
    },
    {
      id: 'hinge',
      name: 'Hinge',
      color: '#555555',
      metalness: 0.85,
      roughness: 0.25,
      parentId: 'cushion',
      pivot: [0, 0, 0.5],
      shapes: [{ geometry: { kind: 'cylinder', radius: 0.15, depth: 0.4 } }],
    },
  ],
});

async function withIsolatedWorkspace(fn: (tempRoot: string, realRoot: string) => Promise<void> | void) {
  const realCwd = process.cwd();
  const realOrson = path.join(realCwd, '.orson', 'projects');
  const beforeRealIds = fs.existsSync(realOrson) ? fs.readdirSync(realOrson).sort() : null;
  const temp = await mkdtemp(path.join(os.tmpdir(), 'orson-persist-'));
  process.chdir(temp);
  try {
    assert.equal(projects(), path.join(temp, '.orson', 'projects'));
    await fn(temp, realCwd);
  } finally {
    process.chdir(realCwd);
    await rm(temp, { recursive: true, force: true });
    const afterRealIds = fs.existsSync(realOrson) ? fs.readdirSync(realOrson).sort() : null;
    assert.deepEqual(afterRealIds, beforeRealIds);
  }
}

const toJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function postJson(body: Record<string, unknown>, from = origin) {
  const payload = JSON.stringify(body);
  return createPOST(
    new Request(origin + '/api/create', {
      method: 'POST',
      headers: {
        origin: from,
        host: new URL(from).host,
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(payload)),
      },
      body: payload,
    }),
  );
}

test('persists projects atomically with incrementing versions, clean temp files, and sorted recent index', async () => {
  await withIsolatedWorkspace((temp) => {
    assert.deepEqual(recent(), []);

    const older = fromPlan(makePlan('First Film'));
    const newer = fromPlan(makePlan('Second Film'));
    assert.equal(older.version, 0);

    save(older);
    assert.equal(older.version, 1);
    const v1Time = older.updated;
    const loadedV1 = load(older.id);
    assert.deepEqual(loadedV1, toJson(older));

    // Ensure atomic write left no temporary sibling files behind.
    assert.deepEqual(fs.readdirSync(folder(older.id)), ['project.json']);

    save(newer);
    // Force deterministic distinct updated timestamps on disk to verify descending sort.
    const olderDisk = read<Project>(path.join(folder(older.id), 'project.json'));
    const newerDisk = read<Project>(path.join(folder(newer.id), 'project.json'));
    olderDisk.updated = v1Time - 5_000;
    newerDisk.updated = v1Time + 5_000;
    atomic(path.join(folder(older.id), 'project.json'), olderDisk);
    atomic(path.join(folder(newer.id), 'project.json'), newerDisk);

    // Stray non-ID folders and corrupted JSON projects are skipped without breaking recent().
    fs.mkdirSync(path.join(projects(), 'not-a-valid-id'), { recursive: true });
    const corruptId = uid();
    fs.mkdirSync(path.join(projects(), corruptId), { recursive: true });
    fs.writeFileSync(path.join(projects(), corruptId, 'project.json'), '{broken json');

    assert.deepEqual(
      recent().map((r) => ({ id: r.id, title: r.title })),
      [
        { id: newer.id, title: 'Second Film' },
        { id: older.id, title: 'First Film' },
      ],
    );

    // Subsequent save increments version and promotes older above newer in recent().
    const reloadedOlder = load(older.id);
    reloadedOlder.title = 'First Film Revised';
    save(reloadedOlder);
    assert.equal(reloadedOlder.version, 2);
    assert.ok(reloadedOlder.updated >= v1Time);

    // Pin timestamp strictly newer to avoid same-millisecond clock ties.
    const promoted = load(older.id);
    promoted.updated = newerDisk.updated + 1_000;
    atomic(path.join(folder(older.id), 'project.json'), promoted);

    const list = recent();
    assert.equal(list[0]?.id, older.id);
    assert.equal(list[0]?.title, 'First Film Revised');
    assert.equal(list[1]?.id, newer.id);

    // Path traversal / malformed IDs are rejected before touching disk.
    assert.throws(() => folder('../escape'));
    assert.throws(() => load('zzzz'));
    assert.throws(() => assetFile(older.id, '../bad'));
    assert.throws(() => takeFolder(older.id, 'short'));
    assert.ok(folder(older.id).startsWith(path.join(temp, '.orson', 'projects')));
  });
});

test('a failed replacement preserves the destination and removes the incomplete sibling', async () => {
  await withIsolatedWorkspace((root) => {
    const dest = path.join(root, 'protected');
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest, 'original'), 'preserved');
    assert.throws(() => atomic(dest, { version: 2 }));
    assert.deepEqual(fs.readdirSync(root), ['protected']);
    assert.equal(fs.readFileSync(path.join(dest, 'original'), 'utf8'), 'preserved');
  });
});

test('retries reject stale renders, protected revisions and overlapping exports before scheduling work', async () => {
  await withIsolatedWorkspace(() => {
    const p = fromPlan(makePlan());
    p.asset = hash('headset');
    const c = p.scenes[0];
    refresh(p, c);
    addTake(c, makeTakeRecord(p, c));
    enqueue(p, { action: 'render', scene: c.id, stamp: c.stamp, quality: 'draft' }, 'Render');
    const render = p.jobs[0];
    cancel(p, render.id);
    c.candidate = makeTakeRecord(p, c, 'draft');
    assert.throws(() => retry(p, render.id), /comparison/);
    c.candidate = undefined;
    c.locked = true;
    assert.throws(() => retry(p, render.id), /Unlock/);
    c.locked = false;
    c.frames++;
    refresh(p, c);
    assert.throws(() => retry(p, render.id), /Scene changed/);
    assert.equal(render.status, 'canceled');
    c.frames--;
    refresh(p, c);
    enqueue(
      p,
      { action: 'revise', targets: [{ id: c.id, stamp: c.stamp }], part: 'hinge', request: 'brass' },
      'Revise',
    );
    const revision = p.jobs[1];
    cancel(p, revision.id);
    c.locked = true;
    assert.throws(() => retry(p, revision.id), /Scene changed/);
    c.locked = false;
    enqueue(p, { action: 'export', mode: 'kept', quality: '1080', snapshot: structuredClone(p) }, 'Export');
    const cut = p.jobs[2];
    cancel(p, cut.id);
    retry(p, revision.id);
    assert.throws(() => retry(p, cut.id), /Wait/);
    assert.equal(cut.status, 'canceled');
    cancel(p, revision.id);
    retry(p, cut.id);
    assert.equal(cut.status, 'waiting');
  });
});

test('a blank master draft persists without erasing the accepted brief or triggering generation', async () => {
  await withIsolatedWorkspace(async () => {
    const p = fromPlan(makePlan());
    save(p);
    const brief = { ...p.brief, prompt: '' };
    const draft = await postJson({ op: 'draft', project: p.id, brief });
    assert.equal(draft.status, 200);
    assert.equal(load(p.id).draft?.prompt, '');
    assert.equal((await postJson({ op: 'plan', project: p.id, brief })).status, 400);
    assert.deepEqual(load(p.id).brief, toJson(p.brief));
    assert.deepEqual(load(p.id).jobs, []);
  });
});

test('round-trips immutable accepted takes alongside autosaved drafts, candidates, and protected scenes across reloads', async () => {
  await withIsolatedWorkspace(async () => {
    const p = fromPlan(makePlan('Immutable Studio'));
    const assetA = hash('asset-v1');
    p.asset = assetA;
    p.parts = sampleAsset.parts.map(({ id, name, color, metalness, roughness }) => ({
      id,
      name,
      color,
      metalness,
      roughness,
    }));
    atomic(assetFile(p.id, assetA), sampleAsset);
    for (const c of p.scenes) refresh(p, c);

    const [first, middle, third] = p.scenes;
    first.motion = hash('glide-1');
    middle.motion = hash('fold-1');
    third.motion = hash('reveal-1');

    const acceptedFirst = makeTakeRecord(p, first, '720', 'Accepted Texture');
    const acceptedSnapshot = toJson(acceptedFirst);
    const acceptedMiddle = makeTakeRecord(p, middle, '720', 'Accepted Hinge');
    const middleSnapshot = toJson(acceptedMiddle);
    addTake(first, acceptedFirst);
    addTake(middle, acceptedMiddle);

    // Write real take media and mask files on disk for the accepted take and verify file route serving.
    const firstDir = takeFolder(p.id, acceptedFirst.key);
    const mapKey = hash('map-first');
    fs.mkdirSync(firstDir, { recursive: true });
    fs.writeFileSync(path.join(firstDir, 'poster.png'), Buffer.from('PNG_POSTER_BYTES'));
    fs.writeFileSync(path.join(firstDir, 'clip.mp4'), Buffer.from('MP4_ACCEPTED_CLIP_BYTES'));
    atomic(path.join(firstDir, 'complete.json'), { map: mapKey, frames: first.frames });
    const mapDir = path.join(folder(p.id), 'maps', mapKey);
    fs.mkdirSync(mapDir, { recursive: true });
    fs.writeFileSync(path.join(mapDir, '000001.png'), Buffer.from('MASK_FRAME_0'));

    // Protect first scene, edit middle scene + attach unaccepted candidate, save project-level draft & pending plan.
    first.locked = true;
    middle.prompt = 'Overhead macro view of the folding hinge.';
    middle.manual = true;
    middle.motion = hash('fold-overhead');
    middle.overrides = { hinge: { color: '#111111', metalness: 0.9, roughness: 0.2 } };
    refresh(p, middle);
    const candidateMiddle = makeTakeRecord(p, middle, 'draft', 'Overhead Candidate');
    middle.candidate = candidateMiddle;

    p.draft = {
      prompt: 'Unsaved master brief draft with warmer lighting',
      seconds: 18,
      aspect: '16:9',
      refs: [],
    };
    p.pending = {
      ...makePlan('Proposed Revision'),
      prompt: p.draft.prompt,
      scenes: [
        { id: first.id, name: 'Replaced Locked?', prompt: 'Should not overwrite locked', frames: 60 },
        { id: middle.id, name: 'Middle Replanned', prompt: 'Replanned middle', frames: 120 },
      ],
    };

    save(p);

    // Simulate app restart by loading fresh state from disk.
    const reloaded = load(p.id);
    assert.deepEqual(reloaded.draft, p.draft);
    assert.deepEqual(reloaded.pending, toJson(p.pending));

    const [reFirst, reMiddle] = reloaded.scenes;
    assert.equal(reFirst.locked, true);
    assert.equal(isCurrent(reFirst), true);
    assert.deepEqual(kept(reFirst), acceptedSnapshot);

    // Accepted take on middle remains playable and immutable while draft prompt + candidate coexist.
    assert.equal(isCurrent(reMiddle), false);
    assert.deepEqual(kept(reMiddle), middleSnapshot);
    assert.equal(reMiddle.candidate?.key, candidateMiddle.key);
    assert.equal(reMiddle.prompt, 'Overhead macro view of the folding hinge.');
    assert.notEqual(kept(reMiddle)?.input.prompt, reMiddle.prompt);

    // Protected scene and unresolved candidate block destructive API mutations on disk.
    assert.equal(
      (await postJson({ op: 'edit', project: p.id, id: first.id, prompt: 'Mutate locked' })).status,
      400,
    );
    assert.equal((await postJson({ op: 'acceptPlan', project: p.id })).status, 400);
    assert.equal((await postJson({ op: 'restoreDesign', project: p.id, key: assetA })).status, 400);
    assert.equal((await postJson({ op: 'duration', project: p.id, id: middle.id, frames: 90 })).status, 400);

    // Verify on-disk project was not mutated by rejected operations.
    const afterBlocked = load(p.id);
    assert.equal(afterBlocked.version, reloaded.version);
    assert.deepEqual(kept(afterBlocked.scenes[0]), acceptedSnapshot);
    assert.deepEqual(kept(afterBlocked.scenes[1]), middleSnapshot);

    // Discarding candidate via API persists cleanly while preserving the accepted take and draft brief.
    const discardRes = await postJson({ op: 'discard', project: p.id, id: middle.id });
    assert.equal(discardRes.status, 200);
    const afterDiscard = load(p.id);
    assert.equal(afterDiscard.scenes[1].candidate, undefined);
    assert.deepEqual(kept(afterDiscard.scenes[1]), middleSnapshot);
    assert.deepEqual(afterDiscard.draft, p.draft);

    // Re-attach candidate on disk and Keep it via API: candidate becomes active take, history retains prior accepted take immutably.
    afterDiscard.scenes[1].candidate = candidateMiddle;
    save(afterDiscard);
    const keepRes = await postJson({ op: 'keep', project: p.id, id: middle.id });
    assert.equal(keepRes.status, 200);
    const afterKeep = load(p.id);
    assert.equal(afterKeep.scenes[1].candidate, undefined);
    assert.equal(afterKeep.scenes[1].current, candidateMiddle.key);
    assert.equal(afterKeep.scenes[1].takes.length, 2);
    assert.deepEqual(afterKeep.scenes[1].takes[0], middleSnapshot);
    assert.equal(isCurrent(afterKeep.scenes[1]), true);

    // Disk-backed media serving via /api/create/file honors localhost, byte ranges, and mask frame bounds.
    const crossSite = fileGET(
      new Request(`${origin}/api/create/file?project=${p.id}&key=${acceptedFirst.key}&kind=video`, {
        headers: { 'sec-fetch-site': 'cross-site' },
      }),
    );
    assert.equal(crossSite.status, 403);

    const videoRange = fileGET(
      new Request(`${origin}/api/create/file?project=${p.id}&key=${acceptedFirst.key}&kind=video`, {
        headers: { range: 'bytes=4-11' },
      }),
    );
    assert.equal(videoRange.status, 206);
    assert.equal(Buffer.from(await videoRange.arrayBuffer()).toString(), 'ACCEPTED');

    const maskOk = fileGET(
      new Request(`${origin}/api/create/file?project=${p.id}&key=${acceptedFirst.key}&kind=mask&frame=0`),
    );
    assert.equal(maskOk.status, 200);
    assert.equal(Buffer.from(await maskOk.arrayBuffer()).toString(), 'MASK_FRAME_0');

    const maskOut = fileGET(
      new Request(
        `${origin}/api/create/file?project=${p.id}&key=${acceptedFirst.key}&kind=mask&frame=${first.frames}`,
      ),
    );
    assert.equal(maskOut.status, 404);
  });
});

test('persists job files, design history restoration, cached export reuse, and safe trash deletion without scheduling renders', async () => {
  await withIsolatedWorkspace(async (temp) => {
    const p = fromPlan(makePlan('Lifecycle Film'));
    const assetV1 = hash('design-v1');
    const assetV2 = hash('design-v2');
    atomic(assetFile(p.id, assetV1), sampleAsset);
    const updatedAsset: Asset = AssetSchema.parse({
      parts: [sampleAsset.parts[0]],
    });
    atomic(assetFile(p.id, assetV2), updatedAsset);

    // Reference file stored outside the project directory must survive project deletion.
    const refDir = path.join(temp, '.orson', 'refs');
    const refId = hash('original-reference');
    const refPath = path.join(refDir, refId + '.png');
    fs.mkdirSync(refDir, { recursive: true });
    fs.writeFileSync(refPath, Buffer.from('ORIGINAL_REFERENCE'));
    p.brief.refs = [{ id: refId, name: 'headset.png', kind: 'image', roles: ['product'] }];

    // setDesign records designHistory, prunes removed part overrides, and queues preview work files on disk.
    p.scenes[0].overrides = {
      cushion: { color: '#333333', metalness: 0.2, roughness: 0.6 },
      hinge: { color: '#777777', metalness: 0.9, roughness: 0.2 },
    };
    setDesign(p, 'Headphones V1', assetV1, [
      { id: 'cushion', name: 'Cushion', color: '#2b2b2b', metalness: 0.1, roughness: 0.7 },
      { id: 'hinge', name: 'Hinge', color: '#555555', metalness: 0.85, roughness: 0.25 },
    ]);
    assert.equal(p.jobs.length, 3);
    for (const j of p.jobs) {
      assert.ok(fs.existsSync(path.join(folder(p.id), 'jobs', j.id + '.json')));
    }

    // Upgrading to V2 removes 'hinge' override and updates queued waiting job stamps on disk.
    setDesign(p, 'Headphones V2', assetV2, [
      { id: 'cushion', name: 'Cushion', color: '#2b2b2b', metalness: 0.1, roughness: 0.7 },
    ]);
    assert.equal(p.designHistory.length, 2);
    assert.deepEqual(Object.keys(p.scenes[0].overrides), ['cushion']);
    for (const j of p.jobs) {
      const work = read<{ stamp: string; scene: string }>(path.join(folder(p.id), 'jobs', j.id + '.json'));
      const clip = p.scenes.find((c) => c.id === work.scene)!;
      assert.equal(work.stamp, clip.stamp);
    }

    // Cancel, fail, retry, and invalidate jobs cleanly against disk work files without invoking pump().
    const targetJob = p.jobs[0];
    cancel(p, targetJob.id);
    assert.equal(targetJob.status, 'canceled');
    retry(p, targetJob.id);
    assert.equal(targetJob.status, 'waiting');

    p.scenes[0].prompt = 'Changed prompt invalidates stale render job';
    refresh(p, p.scenes[0]);
    invalidate(p);
    assert.equal(
      p.jobs.some((j) => j.id === targetJob.id),
      false,
    );

    // Clear remaining jobs so no background scheduler work runs when testing HTTP endpoints.
    for (const j of [...p.jobs]) {
      cancel(p, j.id);
      cancel(p, j.id);
    }
    assert.equal(p.jobs.length, 0);

    // Populate current 720p takes and an existing assembled export file on disk; verify reuseExport.
    const keys: string[] = [];
    for (const c of p.scenes) {
      c.motion = hash('motion', c.id);
      const t = makeTakeRecord(p, c, '720');
      addTake(c, t);
      keys.push(t.key);
    }
    const exportKey = hash('cut-2', keys);
    const exportFile = path.join(folder(p.id), 'exports', exportKey + '.mp4');
    fs.mkdirSync(path.dirname(exportFile), { recursive: true });
    fs.writeFileSync(exportFile, Buffer.from('ASSEMBLED_MP4'));
    const olderFilm = {
      key: hash('older-film'),
      quality: '720' as const,
      aspect: p.aspect,
      frames: 360,
      created: 10,
      title: 'Older',
    };
    const matchingFilm = {
      key: exportKey,
      quality: '720' as const,
      aspect: p.aspect,
      frames: 360,
      created: 20,
      title: p.title,
    };
    p.films = [olderFilm, matchingFilm];
    assert.equal(reuseExport(p, '720', 'latest'), true);
    assert.equal(p.films[0].key, exportKey);
    save(p);

    // Restoring an earlier design from disk reloads its parts from assets/<key>.json; clear auto-queued still previews before HTTP calls.
    const restoredPartsRes = productInfo(p.id, assetV1);
    assert.equal(restoredPartsRes.length, 2);
    setDesign(p, 'Headphones V1', assetV1, restoredPartsRes);
    assert.equal(p.asset, assetV1);
    assert.equal(p.parts.length, 2);
    for (const j of [...p.jobs]) {
      cancel(p, j.id);
      cancel(p, j.id);
    }
    save(p);

    // GET /api/create lists recent projects and loads a saved project with no active jobs.
    const listRes = await createGET(new Request(origin + '/api/create'));
    assert.equal(listRes.status, 200);
    assert.deepEqual(await listRes.json(), [{ id: p.id, title: p.title, updated: p.updated }]);

    const loadRes = await createGET(new Request(origin + '/api/create?id=' + p.id));
    assert.equal(loadRes.status, 200);
    assert.equal(((await loadRes.json()) as Project).version, p.version);

    // deleteProject enforces active-job guard and confirmation ID, moves project to trash, and preserves original refs.
    const guarded = load(p.id);
    enqueue(
      guarded,
      { action: 'render', scene: guarded.scenes[0].id, quality: 'draft', stamp: guarded.scenes[0].stamp },
      'Render',
    );
    save(guarded);
    assert.equal((await postJson({ op: 'deleteProject', project: p.id, confirm: p.id })).status, 409);

    guarded.jobs = [];
    save(guarded);
    assert.equal((await postJson({ op: 'deleteProject', project: p.id, confirm: 'wrong' })).status, 400);
    assert.ok(fs.existsSync(folder(p.id)));

    const delRes = await postJson({ op: 'deleteProject', project: p.id, confirm: p.id });
    assert.equal(delRes.status, 200);
    assert.equal(fs.existsSync(folder(p.id)), false);
    assert.deepEqual(recent(), []);
    const trashed = fs.readdirSync(path.join(temp, '.orson', 'trash'));
    assert.equal(trashed.length, 1);
    assert.ok(trashed[0].startsWith(p.id + '-'));
    assert.equal(fs.readFileSync(refPath, 'utf8'), 'ORIGINAL_REFERENCE');
  });
});
