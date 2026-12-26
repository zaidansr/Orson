import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { byteRange, findReference, localMediaRequest, MediaError, referencePoster } from '@/lib/create/media';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!localMediaRequest(request)) {
    return Response.json({ error: 'Media requires a same-origin localhost request.' }, { status: 403 });
  }
  try {
    const params = new URL(request.url).searchParams;
    const media = await findReference(params.get('id') ?? '');
    const headers = new Headers({
      'cache-control': 'private, no-store',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
    });
    if (params.get('poster') === '1') {
      const poster = await referencePoster(media);
      headers.set('content-type', 'image/jpeg');
      headers.set('content-length', String(poster.length));
      return new Response(new Uint8Array(poster), { headers });
    }
    headers.set('content-type', media.mime);
    headers.set('accept-ranges', 'bytes');
    const requested = request.headers.get('range');
    const range = requested ? byteRange(requested, media.size) : null;
    if (requested && !range) {
      headers.set('content-range', `bytes */${media.size}`);
      return new Response(null, { status: 416, headers });
    }
    if (range) headers.set('content-range', `bytes ${range.start}-${range.end}/${media.size}`);
    headers.set('content-length', String(range ? range.end - range.start + 1 : media.size));
    const body = Readable.toWeb(
      createReadStream(media.file, range ?? undefined),
    ) as ReadableStream<Uint8Array>;
    return new Response(body, { status: range ? 206 : 200, headers });
  } catch (error) {
    const status = error instanceof MediaError ? error.status : 500;
    const message = error instanceof MediaError ? error.message : 'Could not read the saved reference.';
    return Response.json({ error: message }, { status });
  }
}
