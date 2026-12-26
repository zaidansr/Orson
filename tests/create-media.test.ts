import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GET } from '../src/app/api/create/media/route';
import { POST } from '../src/app/api/create/upload/route';
import { sampleReferences } from '../src/lib/create/media';
import type { Reference } from '../src/lib/create/types';

const origin = 'http://localhost:3000';
const upload = (bytes: Buffer, name: string, from = origin) => {
  const body = new FormData();
  body.set('file', new Blob([new Uint8Array(bytes)], { type: 'text/plain' }), name);
  return POST(
    new Request(origin + '/api/create/upload', { method: 'POST', headers: { origin: from }, body }),
  );
};

test('validates uploads and serves originals, video ranges and cached samples', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'orson-media-'));
  const refs = path.join(process.cwd(), '.orson', 'refs');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const ffmpeg = path.resolve('node_modules', 'ffmpeg-static', 'ffmpeg' + suffix);
  const ids: string[] = [];
  const save = async (bytes: Buffer, name: string): Promise<Reference> => {
    const response = await upload(bytes, name);
    const result = await response.json();
    assert.equal(response.status, 201, JSON.stringify(result));
    assert.match(result.id, /^[a-f0-9]{32}$/);
    ids.push(result.id);
    return result;
  };
  const media = (id: string, headers?: HeadersInit, poster = false) =>
    GET(
      new Request(origin + '/api/create/media?id=' + encodeURIComponent(id) + (poster ? '&poster=1' : ''), {
        headers,
      }),
    );

  try {
    const junk = Buffer.from('<script>alert(1)</script>');
    assert.equal((await upload(junk, 'photo.png', 'http://example.org')).status, 403);
    assert.equal((await upload(junk, 'photo.png')).status, 415);
    assert.equal((await upload(Buffer.from('89504e470d0a1a0a', 'hex'), 'broken.png')).status, 422);
    assert.equal((await media('../secret')).status, 400);

    const png = path.join(temp, 'photo.png');
    execFileSync(ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=red:s=32x32',
      '-frames:v',
      '1',
      '-threads',
      '1',
      png,
    ]);
    const photo = await readFile(png);
    const image = await save(photo, 'photo.txt');
    assert.equal(image.kind, 'image');
    assert.deepEqual(image.roles, []);
    const original = await media(image.id);
    assert.equal(original.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), photo);
    assert.equal((await media(image.id, { 'sec-fetch-site': 'cross-site' })).status, 403);

    const mp4 = path.join(temp, 'video.mp4');
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=48x48:d=3', '-threads', '1', mp4]);
    const videoBytes = await readFile(mp4);
    const video = await save(videoBytes, 'video.mp4');
    assert.equal(video.kind, 'video');
    assert.equal(video.duration, 3);
    const range = await media(video.id, { range: 'bytes=4-11' });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 4-11/${videoBytes.length}`);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), videoBytes.subarray(4, 12));
    const suffixRange = await media(video.id, { range: 'bytes=-8' });
    assert.deepEqual(Buffer.from(await suffixRange.arrayBuffer()), videoBytes.subarray(-8));
    const invalid = await media(video.id, { range: 'bytes=999999-' });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get('content-range'), `bytes */${videoBytes.length}`);
    const poster = await media(video.id, undefined, true);
    assert.equal(poster.headers.get('content-type'), 'image/jpeg');
    assert.ok((await poster.arrayBuffer()).byteLength > 0);

    const selected: Reference = { ...video, roles: ['motion'], start: 1, end: 2 };
    const samples = await sampleReferences([selected]);
    assert.ok(samples.length >= 3);
    assert.ok(new Set(samples.map(({ dataUrl }) => dataUrl)).size > 1);
    for (const sample of samples) {
      assert.ok(sample.label.includes(video.id) && sample.label.includes('motion'));
      const time = Number(/ at ([\d.]+)s$/.exec(sample.label)?.[1]);
      assert.ok(time >= 1 && time < 2);
      assert.ok(sample.dataUrl.startsWith('data:image/jpeg;base64,'));
    }
    assert.deepEqual(await sampleReferences([selected]), samples);
    assert.ok((await readdir(refs)).some((name) => name.startsWith(video.id + '.mp4.sample-')));
  } finally {
    const entries = await readdir(refs).catch(() => []);
    await Promise.all(
      entries
        .filter((entry) => ids.some((id) => entry.startsWith(id + '.')))
        .map((entry) => rm(path.join(refs, entry), { force: true })),
    );
    await rm(temp, { recursive: true, force: true });
  }
});
