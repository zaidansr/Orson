import { localMediaRequest, maxRequest, MediaError, storeReference } from '@/lib/create/media';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!localMediaRequest(request, true)) {
    return Response.json({ error: 'Upload requires a same-origin localhost request.' }, { status: 403 });
  }
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data\s*;/i.test(contentType) || !request.body) {
    return Response.json({ error: 'Send a multipart form with a file field.' }, { status: 400 });
  }
  try {
    if (Number(request.headers.get('content-length')) > maxRequest) {
      throw new MediaError('Choose a file of up to 64 MiB.', 413);
    }
    let size = 0;
    let oversized = false;
    const body = request.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          size += chunk.byteLength;
          if (size > maxRequest) {
            oversized = true;
            controller.error(new Error('Upload limit reached'));
          } else {
            controller.enqueue(chunk);
          }
        },
      }),
    );
    const form = await new Response(body, { headers: { 'content-type': contentType } })
      .formData()
      .catch(() => {
        throw oversized
          ? new MediaError('Choose a file of up to 64 MiB.', 413)
          : new MediaError('Could not read the multipart form.', 400);
      });
    const files = form.getAll('file');
    if (files.length !== 1 || typeof files[0] === 'string') {
      throw new MediaError('Send one file in the file field.', 400);
    }
    return Response.json(await storeReference(files[0]), { status: 201 });
  } catch (error) {
    const status = error instanceof MediaError ? error.status : 500;
    const message = error instanceof MediaError ? error.message : 'Could not save the reference locally.';
    return Response.json({ error: message }, { status });
  }
}
