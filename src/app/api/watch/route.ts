import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const root = path.resolve('production');
const dir = path.join(root, 'cache', 'takes');
const file = (id: string) => path.join(dir, id + '.mp4');
const materials = z.record(z.enum(['dial','hands','indices','case','strap','print']), z.object({
  color: z.string().length(7).regex(/^#[a-f0-9]{6}$/i),
  metalness: z.number().min(0).max(1),
  roughness: z.number().min(0).max(1),
}).strict());
let busy = false;

export async function POST(req: Request) {
  const url = new URL(req.url);
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) ||
    req.headers.get('origin') !== url.origin || req.headers.get('host') !== url.host)
    return new Response('Local requests only', { status: 403 });
  const input = materials.safeParse(await req.json().catch(() => null));
  if (!input.success || !Object.keys(input.data).length) return new Response('Invalid material', { status: 400 });
  const json = JSON.stringify(input.data);
  const id = createHash('sha256').update('watch-v2'+json).digest('hex');
  const result = () => Response.json({ url: '/api/watch?id='+id });
  if (await stat(file(id)).catch(() => null)) return result();
  if (busy) return new Response('Another take is rendering. Try again shortly.', { status: 409 });
  busy = true;
  try {
    await mkdir(dir, { recursive: true });
    const temp = file(id+'-pending');
    const bin = process.env.BLENDER_BIN || path.join(root,'cache','blender-4.3.2-windows-x64','blender.exe');
    await new Promise<void>((resolve,reject) => {
      const child = spawn(bin,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
        '-P',path.join(root,'revision.py'),'--',temp,json],{windowsHide:true,stdio:'ignore',timeout:900000});
      child.on('error',reject);
      child.on('close',code => code===0 ? resolve() : reject(new Error('Blender exit '+code)));
    });
    await rename(temp,file(id));
    return result();
  } catch (err) {
    console.error(err);
    return new Response('Render failed. Check local Blender and retry.', {status: 500});
  } finally { busy = false; }
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^[a-f0-9]{64}$/.test(id)) return new Response(null,{status:404});
  const bytes = await readFile(file(id)).catch(()=>null);
  if (!bytes) return new Response(null,{status:404});
  const headers = new Headers({'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private, immutable, max-age=31536000'});
  const range = req.headers.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
  const start = Number(range?.[1] || 0);
  const end = Math.min(Number(range?.[2] || bytes.length-1),bytes.length-1);
  if (start>end) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+bytes.length}});
  if (range) headers.set('Content-Range','bytes '+start+'-'+end+'/'+bytes.length);
  headers.set('Content-Length',String(end-start+1));
  return new Response(new Uint8Array(bytes.subarray(start,end+1)),{status:range?206:200,headers});
}
