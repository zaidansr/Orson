import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Reference } from './types';

const exec = promisify(execFile);
const formats = {
  jpg: ['image/jpeg', 'jpeg_pipe'],
  png: ['image/png', 'png_pipe'],
  webp: ['image/webp', 'webp_pipe'],
  mp4: ['video/mp4', 'mov'],
  mov: ['video/quicktime', 'mov'],
  webm: ['video/webm', 'matroska'],
} as const;
type Extension = keyof typeof formats;
export const maxUpload = 64 * 1024 * 1024;
export const maxRequest = maxUpload + 64 * 1024;
const root = () => path.join(process.cwd(), '.orson', 'refs');
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export class MediaError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function localMediaRequest(request: Request, requireOrigin = false) {
  const url = new URL(request.url);
  const host = request.headers.get('host');
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    localHosts.has(url.hostname) &&
    (!host || host.toLowerCase() === url.host) &&
    (!site || site === 'same-origin' || site === 'none') &&
    (origin === url.origin || (!requireOrigin && origin === null))
  );
}

function identify(bytes: Buffer): Extension {
  const tag = (start: number, end: number) => bytes.toString('ascii', start, end);
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP') return 'webp';
  if (tag(4, 8) === 'ftyp' && bytes.length >= 16) return tag(8, 12) === 'qt  ' ? 'mov' : 'mp4';
  if (['moov', 'mdat', 'wide', 'free'].includes(tag(4, 8))) return 'mov';
  if (
    bytes.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')) &&
    bytes.subarray(4, 256).includes(Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]))
  )
    return 'webm';
  throw new MediaError('Choose a JPEG, PNG, WebP, MP4, MOV or WebM file.', 415);
}

function binary(tool: 'ffmpeg' | 'ffprobe') {
  const suffix = process.platform === 'win32' ? '.exe' : '';
  return tool === 'ffmpeg'
    ? path.join(process.cwd(), 'node_modules', 'ffmpeg-static', tool + suffix)
    : path.join(
        process.cwd(),
        'node_modules',
        'ffprobe-static',
        'bin',
        process.platform,
        process.arch,
        tool + suffix,
      );
}

async function run(tool: 'ffmpeg' | 'ffprobe', args: string[]) {
  try {
    return await exec(binary(tool), args, {
      encoding: 'buffer',
      windowsHide: true,
      timeout: 20_000,
      maxBuffer: 2 * 1024 * 1024,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new MediaError('Install the local FFmpeg and FFprobe binaries to import media.', 503);
    }
    throw new MediaError('The media could not be decoded within the import limits.', 422);
  }
}

function input(file: string, extension: Extension) {
  return ['-protocol_whitelist', 'file', '-f', formats[extension][1], '-threads', '1', '-i', file];
}

async function probe(file: string, extension: Extension) {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    ...input(file, extension),
    '-select_streams',
    'V:0',
    '-show_entries',
    'stream=width,height,duration:format=duration',
    '-of',
    'json',
  ]);
  const { streams, format } = JSON.parse(stdout.toString());
  const stream = streams?.[0];
  if (!(stream?.width > 0 && stream?.height > 0 && stream.width * stream.height <= 36_000_000)) {
    throw new MediaError('The file needs a decodable picture of at most 36 megapixels.', 422);
  }
  if (formats[extension][0].startsWith('image/')) return undefined;
  const duration = Number(stream.duration ?? format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600) {
    throw new MediaError('Videos must have a readable duration of up to 10 minutes.', 422);
  }
  return duration;
}

const scale = "scale=w='min(768,iw)':h='min(768,ih)':force_original_aspect_ratio=decrease,setsar=1";

async function frame(file: string, extension: Extension, time = 0, end?: number) {
  const { stdout, stderr } = await run('ffmpeg', [
    '-nostdin',
    '-v',
    'info',
    '-xerror',
    '-filter_threads',
    '1',
    '-ss',
    String(time),
    ...(end === undefined ? [] : ['-t', String(end - time)]),
    ...input(file, extension),
    '-map',
    '0:V:0',
    '-frames:v',
    '1',
    '-vf',
    'showinfo,' + scale,
    '-an',
    '-threads',
    '1',
    '-c:v',
    'mjpeg',
    '-q:v',
    '5',
    '-f',
    'image2pipe',
    'pipe:1',
  ]);
  if (!stdout.length) throw new MediaError('No picture could be decoded at the selected time.', 422);
  const offset = Number(/pts_time:([\d.e+-]+)/.exec(stderr.toString())?.[1]);
  return { bytes: stdout, time: time + (Number.isFinite(offset) ? Math.max(0, offset) : 0) };
}

export async function storeReference(file: File): Promise<Reference> {
  if (!file.size || file.size > maxUpload) {
    throw new MediaError('Choose a nonempty file of up to 64 MiB.', file.size ? 413 : 422);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const extension = identify(bytes);
  const id = randomBytes(16).toString('hex');
  const original = path.join(root(), id + '.' + extension);
  const pending = original + '.pending';
  await mkdir(root(), { recursive: true });
  await writeFile(pending, bytes, { flag: 'wx' });
  try {
    const duration = await probe(pending, extension);
    await frame(pending, extension);
    await rename(pending, original);
    return {
      id,
      name: file.name.split(/[\\/]/).pop()?.slice(0, 255) || id,
      kind: duration === undefined ? 'image' : 'video',
      roles: [],
      ...(duration === undefined ? {} : { duration, start: 0, end: duration }),
    };
  } finally {
    await rm(pending, { force: true });
  }
}

export async function findReference(id: string) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new MediaError('Invalid reference ID.', 400);
  const entries = await readdir(root(), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const entry = entries.find(
    (entry) =>
      entry.isFile() && entry.name.startsWith(id + '.') && Object.hasOwn(formats, entry.name.slice(33)),
  );
  if (!entry) throw new MediaError('Reference not found.', 404);
  const extension = entry.name.slice(33) as Extension;
  const file = path.join(root(), entry.name);
  return { file, extension, mime: formats[extension][0], size: (await stat(file)).size };
}

export function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start < size && start <= end ? { start, end } : null;
}

async function cachedBytes(cache: string, generate: () => Promise<Buffer>) {
  try {
    return await readFile(cache);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const bytes = await generate();
  const pending = cache + '.' + randomBytes(8).toString('hex') + '.pending';
  try {
    await writeFile(pending, bytes, { flag: 'wx' });
    await rename(pending, cache);
  } finally {
    await rm(pending, { force: true });
  }
  return bytes;
}

type StoredMedia = Awaited<ReturnType<typeof findReference>>;

async function cachedFrame(media: StoredMedia, time: number, end?: number) {
  const key = end === undefined ? String(time) : time + '-' + end;
  const cache = media.file + '.sample-v2-' + key + '.bin';
  const stored = await cachedBytes(cache, async () => {
    const sample = await frame(media.file, media.extension, time, end);
    const timestamp = Buffer.alloc(8);
    timestamp.writeDoubleLE(sample.time);
    return Buffer.concat([timestamp, sample.bytes]);
  });
  return { time: stored.readDoubleLE(), bytes: stored.subarray(8) };
}

export async function referencePoster(media: StoredMedia) {
  return (await cachedFrame(media, 0)).bytes;
}

async function detectTimes(media: StoredMedia, start: number, end: number) {
  // A bounded, downscaled scan finds hard cuts. Uniform samples cover motion and the rest of long ranges.
  const times = [0, 0.25, 0.5, 0.75, 0.9].map((fraction) => start + (end - start) * fraction);
  if (end - start < 1) return times.slice(0, 3);
  const { stderr } = await run('ffmpeg', [
    '-nostdin',
    '-v',
    'info',
    '-filter_threads',
    '1',
    '-ss',
    String(start),
    '-t',
    String(Math.min(end - start, 30)),
    ...input(media.file, media.extension),
    '-map',
    '0:V:0',
    '-an',
    '-vf',
    "fps=4,scale=192:-2,select='gt(scene,0.35)',showinfo",
    '-f',
    'null',
    '-',
  ]);
  const cuts = [...stderr.toString().matchAll(/pts_time:([\d.]+)/g)]
    .map((match) => start + Number(match[1]))
    .filter((time) => time < end && times.every((sample) => Math.abs(sample - time) >= 0.15));
  return [...times, ...cuts.slice(0, 2)].sort((a, b) => a - b);
}

async function sampleTimes(media: StoredMedia, start: number, end: number): Promise<number[]> {
  const cache = media.file + '.cuts-v1-' + start + '-' + end + '.json';
  const stored = await cachedBytes(cache, async () =>
    Buffer.from(JSON.stringify(await detectTimes(media, start, end))),
  );
  return JSON.parse(stored.toString());
}

export async function sampleReferences(
  refs: Reference[],
): Promise<Array<{ dataUrl: string; label: string }>> {
  const result: Array<{ dataUrl: string; label: string }> = [];
  for (const ref of refs) {
    const media = await findReference(ref.id);
    const label = `${ref.name} [${ref.id}] (roles: ${ref.roles.join(', ') || 'unspecified'})`;
    if (media.mime.startsWith('image/')) {
      const bytes = await referencePoster(media);
      result.push({ dataUrl: 'data:image/jpeg;base64,' + bytes.toString('base64'), label });
      continue;
    }
    const duration = await probe(media.file, media.extension);
    if (duration === undefined) continue;
    const start = ref.start ?? 0;
    const end = Math.min(ref.end ?? duration, duration);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= end) {
      throw new MediaError('Select a valid video range.', 422);
    }
    const times = await sampleTimes(media, start, end);
    const before = result.length;
    const seen = new Set<number>();
    for (const time of times) {
      try {
        const sample = await cachedFrame(media, time, end);
        if (sample.time >= end || seen.has(sample.time)) continue;
        seen.add(sample.time);
        result.push({
          dataUrl: 'data:image/jpeg;base64,' + sample.bytes.toString('base64'),
          label: `${label} at ${sample.time.toFixed(3)}s`,
        });
      } catch (error) {
        // A sparse clip may have no frame after the requested seek.
        if (!(error instanceof MediaError && error.status === 422)) throw error;
      }
    }
    if (result.length === before)
      throw new MediaError('No picture could be decoded in the selected video range.', 422);
  }
  return result;
}
