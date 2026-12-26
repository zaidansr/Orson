import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assemble, verifyCuts, verifyFilm } from '../src/lib/create/assemble';

const suffix = process.platform === 'win32' ? '.exe' : '';
const ffmpeg = path.resolve('node_modules', 'ffmpeg-static', 'ffmpeg' + suffix);

test('assembles every frame in order and preserves the output on failure or cancellation', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'orson-assemble-'));
  const signal = new AbortController().signal;
  try {
    const clips = [
      { file: path.join(temp, "first clip's.mp4"), frames: 3 },
      { file: path.join(temp, 'second clip.mp4'), frames: 5 },
      { file: path.join(temp, 'last clip.mp4'), frames: 1 },
    ];
    const output = path.join(temp, 'film.mp4');
    for (const [index, clip] of clips.entries()) {
      execFileSync(ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `nullsrc=s=32x32:r=24,geq=lum='${24 + index * 64}+N*8':cb=128:cr=128`,
        '-frames:v',
        String(clip.frames),
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-output_ts_offset',
        String(index + 1),
        clip.file,
      ]);
    }

    await assemble(clips, output, signal);
    await verifyFilm(output, 9, signal, [32, 32]);
    await assert.rejects(verifyFilm(output, 9, signal, [64, 32]), /dimensions/);
    await assert.rejects(verifyCuts([clips[1], clips[0], clips[2]], output, signal), /differs/);
    const raw = execFileSync(ffmpeg, [
      '-v',
      'error',
      '-i',
      output,
      '-map',
      '0:v:0',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'yuv420p',
      '-f',
      'rawvideo',
      'pipe:1',
    ]);
    const frameSize = (32 * 32 * 3) / 2;
    assert.equal(raw.length, 9 * frameSize);
    for (const [index, expected] of [24, 32, 40, 88, 96, 104, 112, 120, 152].entries()) {
      assert.ok(Math.abs(raw[index * frameSize] - expected) <= 2, `Unexpected frame at ${index}`);
    }

    const single = path.join(temp, 'single.mp4');
    await assemble([clips[2]], single, signal);
    await verifyFilm(single, 1, signal);

    const original = await readFile(output);
    await assert.rejects(verifyFilm(output, 8, signal), /Expected 8 decoded frames/);
    await assert.rejects(assemble([{ ...clips[0], frames: 4 }], output, signal), /Expected 4 decoded frames/);
    const controller = new AbortController();
    const pending = assemble(clips, output, controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await assert.rejects(assemble([clips[2]], temp, signal));
    assert.deepEqual(await readFile(output), original);
    assert.deepEqual((await readdir(temp)).sort(), [
      'film.mp4',
      "first clip's.mp4",
      'last clip.mp4',
      'second clip.mp4',
      'single.mp4',
    ]);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
