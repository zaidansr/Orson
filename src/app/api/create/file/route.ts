import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { localMediaRequest, byteRange } from '@/lib/create/media';
import { folder, keySchema, read, takeFolder } from '@/lib/create/project';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(request: Request) {
  if (!localMediaRequest(request)) return new Response(null, { status: 403 });
  try {
    const q = new URL(request.url).searchParams;
    const id = q.get('project')!,
      key = keySchema.parse(q.get('key'));
    const kind = q.get('kind');
    const dir = takeFolder(id, key);
    let file: string;
    if (kind === 'export') file = path.join(folder(id), 'exports', key + '.mp4');
    else if (kind === 'still') file = path.join(dir, 'poster.png');
    else if (kind === 'video') file = path.join(dir, 'clip.mp4');
    else if (kind === 'mask') {
      const { map, frames } = read<{ map: string; frames: number }>(path.join(dir, 'complete.json'));
      const frame = Number(q.get('frame'));
      if (!Number.isSafeInteger(frame) || frame < 0 || frame >= frames) throw Error();
      file = path.join(folder(id), 'maps', keySchema.parse(map), String(frame + 1).padStart(6, '0') + '.png');
    } else throw Error();
    const size = fs.statSync(file).size;
    const headers = new Headers({
      'Content-Type': file.endsWith('png') ? 'image/png' : 'video/mp4',
      'Cache-Control': 'private,max-age=3600',
      'Accept-Ranges': 'bytes',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    if (kind === 'export') headers.set('Content-Disposition', 'attachment');
    const requested = request.headers.get('range');
    const range = requested ? byteRange(requested, size) : null;
    if (requested && !range)
      return new Response(null, { status: 416, headers: { 'content-range': 'bytes */' + size } });
    if (range) headers.set('content-range', 'bytes ' + range.start + '-' + range.end + '/' + size);
    headers.set('content-length', String(range ? range.end - range.start + 1 : size));
    return new Response(
      Readable.toWeb(fs.createReadStream(file, range ?? {})) as ReadableStream<Uint8Array>,
      { status: range ? 206 : 200, headers },
    );
  } catch {
    return new Response(null, { status: 404 });
  }
}
