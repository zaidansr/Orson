import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { localMediaRequest, sampleReferences } from '@/lib/create/media';
import { planFilm } from '@/lib/create/direct';
import { checkSetup, freeSpace } from '@/lib/create/setup';
import {
  acceptPlan,
  active,
  applyTimeline,
  findClip,
  folder,
  fromPlan,
  idSchema,
  load,
  recent,
  save,
  uid,
  validateExport,
} from '@/lib/create/project';
import {
  cancel,
  checkExportQueue,
  enqueue,
  invalidate,
  queueClip,
  retry,
  reuseExport,
  schedule,
  setDesign,
} from '@/lib/create/work';
import { productInfo } from '@/lib/create/render';
import { briefSchema, isCurrent, kept, usesPart, type Project } from '@/lib/create/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const fail = (error: string, status = 400) => Response.json({ error }, { status });
function publish(p: Project) {
  save(p);
  schedule(p);
  return Response.json(p);
}
export async function GET(req: Request) {
  if (!localMediaRequest(req)) return fail('Open Orson on localhost.', 403);
  const params = new URL(req.url).searchParams;
  if (params.has('setup')) return Response.json(await checkSetup());
  if (!params.has('id')) return Response.json(recent());
  try {
    const p = load(params.get('id')!);
    schedule(p);
    return Response.json(p);
  } catch {
    return fail('Project unavailable.', 404);
  }
}

export async function POST(req: Request) {
  if (!localMediaRequest(req, true)) return fail('Open Orson on localhost.', 403);
  if (!req.headers.get('content-type')?.startsWith('application/json')) return fail('Expected JSON.', 415);
  if (Number(req.headers.get('content-length')) > 1024 * 1024)
    return fail('Project instruction too large.', 413);
  try {
    const a = z.record(z.unknown()).parse(await req.json());
    const op = z.string().parse(a.op);
    if (op === 'create') {
      const brief = briefSchema.parse(a.brief);
      const plan = await planFilm(brief, await sampleReferences(brief.refs));
      if (plan.warning?.startsWith('Clarify:')) return fail(plan.warning.slice(8).trim(), 422);
      const p = fromPlan(plan);
      enqueue(p, { action: 'design', product: p.product }, 'Building product');
      return publish(p);
    }
    if (['export', 'render', 'remaining', 'revise', 'retry'].includes(op) && (await freeSpace()) < 64)
      return fail('Free some disk space before rendering.', 507);
    const p = load(idSchema.parse(a.project));
    const scene = () => findClip(p, z.string().parse(a.id));
    const has = (kind: string) => p.jobs.some((j) => j.kind === kind && active(j));
    switch (op) {
      case 'deleteProject': {
        if (p.jobs.some(active)) return fail('Cancel outstanding jobs before deleting.', 409);
        if (a.confirm !== p.id) return fail('Confirm deletion.');
        const trash = path.resolve('.orson', 'trash');
        fs.mkdirSync(trash, { recursive: true });
        fs.renameSync(folder(p.id), path.join(trash, p.id + '-' + uid()));
        return Response.json({ deleted: true });
      }
      case 'cancel':
        cancel(p, idSchema.parse(a.job));
        break;
      case 'retry':
        retry(p, idSchema.parse(a.job));
        break;
      case 'draft':
        p.draft = briefSchema.extend({ prompt: z.string().max(16000) }).parse(a.brief);
        break;
      case 'plan': {
        if (has('plan') || has('asset') || p.pending) return fail('Wait for the current plan or product.');
        p.draft = briefSchema.parse(a.brief);
        enqueue(p, { action: 'replan', brief: p.draft }, 'Planning changes');
        break;
      }
      case 'rejectPlan':
        p.pending = undefined;
        break;
      case 'acceptPlan': {
        if (has('asset')) return fail('Wait for the current product.');
        const previous = p.asset;
        const previousStamps = new Map(p.scenes.map((c) => [c.id, c.stamp]));
        const rebuild = acceptPlan(p, a.preserve !== false);
        invalidate(p);
        if (rebuild || !p.asset)
          enqueue(p, { action: 'design', product: p.product, previous }, 'Building product');
        else
          for (const c of p.scenes)
            if (!c.still && !c.locked && previousStamps.get(c.id) !== c.stamp && !isCurrent(c))
              queueClip(p, c);
        break;
      }
      case 'design':
      case 'restoreDesign': {
        if (has('asset') || has('revise') || p.scenes.some((c) => c.locked || c.candidate))
          return fail('Resolve pending takes and unlock protected scenes first.');
        if (op === 'restoreDesign') {
          const d = p.designHistory.find((d) => d.asset === a.key);
          if (!d) return fail('Unknown design.');
          setDesign(p, d.product, d.asset, productInfo(p.id, d.asset));
        } else
          enqueue(
            p,
            {
              action: 'design',
              product: z.string().trim().min(1).max(8000).parse(a.product),
              previous: p.asset,
            },
            'Building product',
          );
        break;
      }
      case 'render':
      case 'remaining': {
        const quality = z.enum(['still', 'draft', '720', '1080']).parse(a.quality ?? 'draft');
        const targets =
          op === 'render'
            ? [scene()]
            : p.scenes.filter((c) => !c.candidate && !isCurrent(c) && !(c.locked && c.current));
        for (const c of targets) {
          if (!c.prompt.trim()) return fail('Write a direction for ' + c.name + '.');
          queueClip(p, c, quality, a.regenerate === true);
        }
        break;
      }
      case 'revise': {
        const c = scene();
        const part = z.string().parse(a.part);
        if (
          !p.asset ||
          !isCurrent(c) ||
          !kept(c)?.parts.some((x) => x.id === part) ||
          !usesPart(c, part) ||
          c.locked ||
          c.candidate ||
          has('asset')
        )
          return fail('Select an unlocked part on the current design.');
        const targets = (a.all === true ? p.scenes : [c])
          .filter(
            (s) =>
              s.id === c.id ||
              (usesPart(s, part) &&
                !s.locked &&
                !s.candidate &&
                s.prompt.trim() &&
                (a.replace === true || !Object.hasOwn(s.overrides, part))),
          )
          .map((s) => ({ id: s.id, stamp: s.stamp }));
        enqueue(
          p,
          { action: 'revise', part, request: z.string().trim().min(1).max(700).parse(a.request), targets },
          'Revising finish',
        );
        break;
      }
      case 'export': {
        const mode = z.enum(['latest', 'kept']).parse(a.mode ?? 'latest');
        const quality = z.enum(['720', '1080']).parse(a.quality ?? '720');
        checkExportQueue(p);
        validateExport(p, mode);
        if (reuseExport(p, quality, mode)) break;
        const snapshot = structuredClone(p);
        snapshot.jobs = [];
        enqueue(p, { action: 'export', snapshot, quality, mode }, 'Preparing export');
        break;
      }
      default: {
        applyTimeline(p, a);
        invalidate(p);
        if (op === 'format') for (const c of p.scenes) if (p.asset && c.prompt.trim()) queueClip(p, c);
      }
    }
    return publish(p);
  } catch (e) {
    if (e instanceof z.ZodError)
      return fail('Check ' + e.issues[0].path.join(' ') + ' · ' + e.issues[0].message);
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT')
      return fail('A saved file is missing. Reopen the project or rebuild the product.', 404);
    return fail(e instanceof Error ? e.message.slice(0, 300) : 'Request failed.');
  }
}
