import { execFile } from 'node:child_process';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import path from 'node:path';

function run(tool: 'ffmpeg' | 'ffprobe', args: string[], signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const executable =
    tool === 'ffmpeg'
      ? path.resolve('node_modules', 'ffmpeg-static', 'ffmpeg' + suffix)
      : path.resolve(
          'node_modules',
          'ffprobe-static',
          'bin',
          process.platform,
          process.arch,
          'ffprobe' + suffix,
        );

  return new Promise((resolve, reject) => {
    let result: string;
    let failure: Error | undefined;
    // Wait for close so cancellation releases file handles before cleanup.
    const child = execFile(executable, args, { signal, windowsHide: true }, (error, stdout, stderr) => {
      result = stdout;
      failure = stderr.trim() ? new Error(stderr.trim()) : (error ?? undefined);
    });
    child.once('close', () => {
      if (signal.aborted) reject(signal.reason);
      else if (failure) reject(failure);
      else resolve(result);
    });
  });
}

export async function verifyFilm(
  file: string,
  frames: number,
  signal: AbortSignal,
  dimensions?: [number, number],
): Promise<void> {
  if (!Number.isSafeInteger(frames) || frames <= 0) throw new Error('Expected a positive frame count.');
  const stdout = await run(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-f',
      'mov',
      '-select_streams',
      'V:0',
      '-count_frames',
      '-show_entries',
      'stream=codec_name,avg_frame_rate,r_frame_rate,nb_read_frames,width,height',
      '-of',
      'json',
      path.resolve(file),
    ],
    signal,
  );
  const { streams } = JSON.parse(stdout);
  const stream = streams?.[0];
  if (stream?.codec_name !== 'h264' || stream.avg_frame_rate !== '24/1' || stream.r_frame_rate !== '24/1') {
    throw new Error('Expected H.264 video at 24 fps.');
  }
  if (dimensions && (stream.width !== dimensions[0] || stream.height !== dimensions[1])) {
    throw new Error('Unexpected video dimensions. Render this shot at the selected resolution.');
  }
  if (Number(stream.nb_read_frames) !== frames) {
    throw new Error(`Expected ${frames} decoded frames, found ${stream.nb_read_frames ?? 0}.`);
  }
}

// Compare both sides of each real cut after decoding. This catches a shifted
// boundary even if the encoder produced the right total number of frames.
function fingerprints(file: string, indices: number[], signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted();
  const exe = path.resolve(
    'node_modules',
    'ffmpeg-static',
    process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
  );
  const filter = indices.map((i) => 'eq(n,' + i + ')').join('+');
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-i',
        path.resolve(file),
        '-an',
        '-vf',
        "select='" + filter + "',scale=32:18,format=gray",
        '-fps_mode',
        'passthrough',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { encoding: 'buffer', windowsHide: true, signal, maxBuffer: 2 * 1024 * 1024 },
      (err, bytes) => {
        if (signal.aborted) reject(signal.reason);
        else if (err || bytes.length !== indices.length * 32 * 18)
          reject(new Error('Could not verify the exported cuts.'));
        else resolve(bytes);
      },
    );
  });
}

export async function verifyCuts(
  clips: { file: string; frames: number }[],
  file: string,
  signal: AbortSignal,
) {
  const indices: number[] = [],
    expected: Buffer[] = [];
  let offset = 0;
  for (const clip of clips) {
    const edges = clip.frames === 1 ? [0] : [0, clip.frames - 1];
    expected.push(await fingerprints(clip.file, edges, signal));
    indices.push(...edges.map((i) => i + offset));
    offset += clip.frames;
  }
  const actual = await fingerprints(file, indices, signal);
  const source = Buffer.concat(expected);
  const stride = 32 * 18;
  for (let i = 0; i < indices.length; i++) {
    let sum = 0;
    for (let j = i * stride; j < (i + 1) * stride; j++) sum += Math.abs(actual[j] - source[j]);
    if (sum / stride > 5)
      throw Error('Export differs from the source at frame ' + indices[i] + '. Retry export.');
  }
}

export async function assemble(
  clips: { file: string; frames: number }[],
  output: string,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (!clips.length) throw new Error('At least one clip is required.');
  for (const clip of clips) await verifyFilm(clip.file, clip.frames, signal);

  const destination = path.resolve(output);
  const temp = await mkdtemp(path.join(path.dirname(destination), '.assemble-'));
  const pending = path.join(temp, 'film.mp4');
  try {
    const inputs = clips.flatMap(({ file }) => [
      '-protocol_whitelist',
      'file',
      '-f',
      'mov',
      '-i',
      path.resolve(file),
    ]);
    const segments = clips.map((_, index) => `[${index}:V:0]settb=1/24,setpts=N[v${index}]`);
    const labels = clips.map((_, index) => `[v${index}]`).join('');
    // Assign every decoded frame one tick on the final 24 fps timeline.
    const graph = [...segments, `${labels}concat=n=${clips.length}:v=1:a=0,settb=1/24,setpts=N[film]`].join(
      ';',
    );
    await run(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        ...inputs,
        '-filter_complex',
        graph,
        '-map',
        '[film]',
        '-an',
        '-c:v',
        'libx264',
        '-crf',
        '16',
        '-pix_fmt',
        'yuv420p',
        '-fps_mode',
        'passthrough',
        '-enc_time_base',
        '1:24',
        '-movflags',
        '+faststart',
        pending,
      ],
      signal,
    );
    await verifyFilm(
      pending,
      clips.reduce((total, clip) => total + clip.frames, 0),
      signal,
    );
    await verifyCuts(clips, pending, signal);
    signal.throwIfAborted();
    await rename(pending, destination);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
