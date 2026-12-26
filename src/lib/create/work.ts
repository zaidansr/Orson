import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { assemble } from './assemble';
import { changeFinish, planFilm } from './direct';
import { sampleReferences } from './media';
import { buildProduct, hasMovie, makeTake } from './render';
import {
  active,
  addTake,
  atomic,
  findClip,
  folder,
  hash,
  load,
  read,
  refresh,
  rememberTake,
  save,
  takeFolder,
  temporaryLock,
  uid,
  type Work,
  type Progress,
} from './project';
import { matchingTake, kept, type Clip, type Job, type Project, type Quality, type Take } from './types';

type Pending = { project: string; job: string; priority: number };
type Scheduler = { queue: Pending[]; current?: Pending & { abort: AbortController } };
const globalQueue = globalThis as typeof globalThis & { orsonQueue?: Scheduler };
const scheduler = (globalQueue.orsonQueue ??= { queue: [] });
const workFile = (id: string, job: string) => path.join(folder(id), 'jobs', job + '.json');
const pending = (id: string, job: string) =>
  scheduler.current?.job === job || scheduler.queue.some((e) => e.job === job && e.project === id);
const valid = (id: string, job: string) => load(id).jobs.find((j) => j.id === job && active(j));
const priority = (job: Job) =>
  job.kind === 'asset' ? 0 : job.quality === 'still' ? 3 : job.kind === 'export' ? 2 : 1;
const cutKey = (keys: string[]) => hash('cut-2', keys);
export function reuseExport(p: Project, quality: Quality, mode: 'latest' | 'kept') {
  const keys = p.scenes.map((c) => matchingTake(c, quality, mode)?.key);
  if (!keys.every((k): k is string => !!k)) return false;
  const key = cutKey(keys);
  const film = p.films.find((f) => f.key === key);
  const file = path.join(folder(p.id), 'exports', key + '.mp4');
  if (!film || !fs.existsSync(file) || fs.statSync(file).size === 0) return false;
  p.films = [film, ...p.films.filter((f) => f.key !== key)];
  return true;
}

export function schedule(p: Project) {
  for (const j of p.jobs.filter(active)) {
    if (!pending(p.id, j.id)) scheduler.queue.push({ project: p.id, job: j.id, priority: priority(j) });
  }
  scheduler.queue.sort((a, b) => a.priority - b.priority);
  if (!scheduler.current) setImmediate(() => void pump());
}
export function enqueue(p: Project, w: Work, label: string) {
  const item: Job = {
    id: uid(),
    kind: w.action === 'design' ? 'asset' : w.action === 'replan' ? 'plan' : w.action,
    scene: w.action === 'render' ? w.scene : w.action === 'revise' ? w.targets[0].id : undefined,
    status: 'waiting',
    label,
    progress: 0,
    quality: 'quality' in w ? w.quality : undefined,
    stamp: w.action === 'render' ? w.stamp : undefined,
  };
  if (w.action === 'render') {
    const same = p.jobs.find(
      (j) => j.scene === item.scene && j.stamp === item.stamp && j.quality === item.quality && active(j),
    );
    if (same) return;
    p.jobs = p.jobs.filter(
      (j) => j.scene !== w.scene || active(j) || j.kind !== 'render' || j.quality !== w.quality,
    );
  }
  atomic(workFile(p.id, item.id), w);
  p.jobs.push(item);
}
function checkRender(p: Project, c: Clip, quality: Quality, regenerate = false) {
  if (!c.prompt.trim()) throw Error('Write a direction for ' + c.name + '.');
  if (c.candidate) throw Error('Resolve the pending comparison first.');
  if (c.locked && (regenerate || (quality !== 'still' && c.current)))
    throw Error('Unlock this scene before changing it.');
  if (!p.asset && !p.jobs.some((j) => j.kind === 'asset' && active(j)))
    throw Error('Build the product first.');
  if (
    quality !== 'still' &&
    p.jobs.some(
      (j) =>
        j.scene === c.id &&
        j.kind === 'render' &&
        j.quality !== 'still' &&
        j.quality !== quality &&
        active(j),
    )
  )
    throw Error('Wait for this scene to finish rendering.');
}
export function checkExportQueue(p: Project) {
  if (
    p.jobs.some(
      (j) =>
        active(j) &&
        (j.kind === 'export' ||
          j.kind === 'asset' ||
          j.kind === 'revise' ||
          (j.kind === 'render' && j.quality !== 'still')),
    )
  )
    throw Error('Wait for the current job to finish.');
}
export function queueClip(p: Project, c: Clip, quality: Quality = 'still', regenerate = false) {
  if (!c.prompt.trim()) return;
  checkRender(p, c, quality, regenerate);
  enqueue(
    p,
    { action: 'render', scene: c.id, stamp: c.stamp, quality, regenerate },
    quality === 'still' ? 'Preview ' + c.name : 'Render ' + c.name,
  );
}
export function cancel(p: Project, id: string) {
  const job = p.jobs.find((j) => j.id === id);
  if (!job) return;
  if (active(job)) {
    job.status = 'canceled';
    job.label = 'Canceled';
    scheduler.queue = scheduler.queue.filter((e) => e.job !== id);
    if (scheduler.current?.job === id) scheduler.current.abort.abort();
  } else {
    p.jobs = p.jobs.filter((j) => j.id !== id);
    const c = p.scenes.find((c) => c.id === job.scene);
    if (c && c.error === job.error) c.error = undefined;
  }
}
export function invalidate(p: Project) {
  for (const j of [...p.jobs])
    if (j.kind === 'render' && j.scene && j.stamp !== p.scenes.find((c) => c.id === j.scene)?.stamp) {
      cancel(p, j.id);
      p.jobs = p.jobs.filter((x) => x.id !== j.id);
    }
}
export function retry(p: Project, id: string) {
  const job = p.jobs.find((j) => j.id === id);
  if (!job || active(job)) return;
  if (!fs.existsSync(workFile(p.id, id))) throw Error('Retry from the scene instead.');
  const w = read<Work>(workFile(p.id, id));
  const has = (kind: Job['kind']) => p.jobs.some((j) => active(j) && j.kind === kind);
  switch (w.action) {
    case 'design':
      if (
        has('asset') ||
        has('revise') ||
        (p.asset ? p.asset !== w.previous : p.product !== w.product) ||
        p.scenes.some((s) => s.candidate || (w.previous && s.locked))
      )
        throw Error('The product changed or is busy. Start a new design revision.');
      break;
    case 'replan':
      if (has('plan') || has('asset') || p.pending) throw Error('Wait for the current plan or product.');
      if (p.draft && hash(p.draft) !== hash(w.brief))
        throw Error('The brief changed. Update the timeline again.');
      break;
    case 'render': {
      const target = findClip(p, w.scene);
      if (target.stamp !== w.stamp) throw Error('Scene changed. Render the updated scene.');
      checkRender(p, target, w.quality, w.regenerate);
      break;
    }
    case 'revise':
      if (!p.asset || has('asset') || has('revise')) throw Error('Wait for the current product or revision.');
      for (const target of w.targets) {
        const s = findClip(p, target.id);
        if (s.locked || s.candidate || s.stamp !== target.stamp)
          throw Error('Scene changed. Start a fresh edit.');
      }
      break;
    case 'export':
      checkExportQueue(p);
      break;
  }
  const c = p.scenes.find((c) => c.id === job.scene);
  if (c) c.error = undefined;
  job.status = 'waiting';
  job.label = 'Retrying';
  job.error = undefined;
  job.progress = 0;
}
function update(id: string, job: string, edit: (p: Project, j: Job) => void) {
  const p = load(id);
  const j = p.jobs.find((v) => v.id === job && active(v));
  if (!j) return;
  edit(p, j);
  save(p);
}
export function setDesign(p: Project, product: string, asset: string, parts: Project['parts']) {
  p.product = product;
  p.asset = asset;
  p.parts = parts;
  if (!p.designHistory.some((x) => x.asset === asset)) p.designHistory.push({ asset, product });
  const selected = p.scenes.find((c) => c.id === p.selected);
  for (const c of p.scenes) {
    c.motion = undefined;
    c.overrides = Object.fromEntries(
      Object.entries(c.overrides).filter(([id]) => parts.some((part) => part.id === id)),
    );
    refresh(p, c);
  }
  // Attach queued manual render requests to the newly built asset.
  for (const j of p.jobs)
    if (j.kind === 'render' && j.status === 'waiting' && j.scene) {
      const c = findClip(p, j.scene);
      const file = workFile(p.id, j.id);
      atomic(file, { ...read<Work>(file), stamp: c.stamp });
      j.stamp = c.stamp;
    }
  const needsPreview = (c: Clip) => !p.jobs.some((j) => j.scene === c.id && j.kind === 'render' && active(j));
  if (selected && needsPreview(selected)) queueClip(p, selected);
  for (const c of p.scenes) if (c !== selected && needsPreview(c)) queueClip(p, c);
}
async function execute(id: string, job: string, signal: AbortSignal, progress: Progress) {
  const p = load(id);
  const w = read<Work>(workFile(id, job));
  switch (w.action) {
    case 'design': {
      progress('Building product', 0);
      const result = await buildProduct(p, w.product, w.previous, signal);
      signal.throwIfAborted();
      update(id, job, (live) => {
        if (live.asset !== p.asset || live.scenes.some((c) => c.candidate || (w.previous && c.locked)))
          throw Error('Project changed while building. Retry the design.');
        setDesign(live, w.product, result.asset, result.parts);
      });
      break;
    }
    case 'replan': {
      progress('Updating timeline', 0);
      const plan = await planFilm(w.brief, await sampleReferences(w.brief.refs), p, signal);
      signal.throwIfAborted();
      update(id, job, (live) => {
        live.pending = plan;
      });
      break;
    }
    case 'render': {
      const c = findClip(p, w.scene);
      if (c.stamp !== w.stamp) return;
      checkRender(p, c, w.quality, w.regenerate);
      const t = await makeTake(p, c, w.quality, signal, progress, w.regenerate);
      signal.throwIfAborted();
      update(id, job, (live) => {
        const now = live.scenes.find((x) => x.id === c.id);
        if (!now || now.stamp !== w.stamp) return;
        if (w.quality === 'still') {
          now.still = t;
          if (!now.current || w.regenerate || !now.motion) now.motion = t.input.motion;
        } else if (now.candidate || (now.locked && now.current)) {
          rememberTake(now, t);
        } else {
          if (!now.current || now.current === t.key) {
            now.motion = t.input.motion;
            addTake(now, t);
          } else now.candidate = t;
        }
        now.error = undefined;
      });
      break;
    }
    case 'revise': {
      const first = findClip(p, w.targets[0].id);
      const part = (kept(first)?.parts ?? p.parts).find((x) => x.id === w.part);
      if (!part) throw Error('This part no longer exists.');
      progress('Matching finish', 0);
      const change =
        w.material ?? (await changeFinish({ ...part, ...first.overrides[w.part] }, w.request, signal));
      atomic(workFile(id, job), { ...w, material: change });
      const revisions: { target: { id: string; stamp: string }; t: Take }[] = [];
      for (const [i, target] of w.targets.entries()) {
        signal.throwIfAborted();
        const c = findClip(p, target.id);
        if (c.stamp !== target.stamp || c.locked || c.candidate)
          throw Error('Scene changed. Start a fresh edit.');
        c.overrides = { ...c.overrides, [w.part]: change };
        refresh(p, c);
        const t = await makeTake(p, c, 'draft', signal, (label, n) =>
          progress(c.name + ' · ' + label, (i + n) / w.targets.length),
        );
        t.title = part.name + ' · ' + w.request;
        revisions.push({ target, t });
      }
      update(id, job, (live) => {
        for (const { target, t } of revisions) {
          const c = findClip(live, target.id);
          if (c.stamp !== target.stamp || c.locked || c.candidate)
            throw Error('Timeline changed. Nothing was overwritten.');
          if (c.current !== t.key) c.candidate = t;
        }
      });
      break;
    }
    case 'export': {
      const snap = w.snapshot,
        originalAsset = snap.asset,
        clips: { file: string; frames: number }[] = [];
      const full: { id: string; t: Take }[] = [];
      for (const [i, c] of snap.scenes.entries()) {
        signal.throwIfAborted();
        const current = kept(c);
        const cached = matchingTake(c, w.quality, w.mode);
        if (w.mode === 'kept' && current) {
          Object.assign(c, { motion: undefined, design: undefined }, current.input);
          c.stamp = current.stamp;
          snap.asset = current.baseAsset ?? current.asset;
        } else snap.asset = originalAsset;
        const t =
          cached && hasMovie(id, cached.key)
            ? cached
            : await makeTake(snap, c, w.quality, signal, (label, n) =>
                progress(c.name + ' · ' + label, ((i + n) * 0.95) / snap.scenes.length),
              );
        clips.push({ file: path.join(takeFolder(id, t.key), 'clip.mp4'), frames: t.frames });
        full.push({ id: c.id, t });
      }
      const key = cutKey(full.map((x) => x.t.key));
      const out = path.join(folder(id), 'exports', key + '.mp4');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      progress('Assembling film', 0.96);
      if (!fs.existsSync(out) || !fs.statSync(out).size) await assemble(clips, out, signal);
      // Link the immutable export plan to the exact take files, even if the live edit changed.
      atomic(path.join(folder(id), 'exports', key + '.json'), {
        version: 1,
        job,
        aspect: snap.aspect,
        quality: w.quality,
        fps: 24,
        shots: full.map(({ id, t }) => ({
          id,
          key: t.key,
          frames: t.frames,
          motion: t.input.motion,
          asset: t.asset,
        })),
      });
      signal.throwIfAborted();
      update(id, job, (live) => {
        for (const { id: cid, t } of full) {
          const now = live.scenes.find((c) => c.id === cid);
          if (!now) continue;
          if (
            now.stamp === t.stamp &&
            !now.candidate &&
            now.current === findClip(snap, cid).current &&
            (!now.motion || now.motion === t.input.motion)
          ) {
            now.motion = t.input.motion;
            addTake(now, t);
          } else rememberTake(now, t);
        }
        live.films = [
          {
            key,
            frames: clips.reduce((n, c) => n + c.frames, 0),
            quality: w.quality,
            aspect: snap.aspect,
            title: snap.title,
            created: Date.now(),
          },
          ...live.films.filter((f) => f.key !== key),
        ];
      });
      break;
    }
  }
}

async function pump() {
  if (scheduler.current) return;
  const item = scheduler.queue.shift();
  if (!item) return;
  const { project: id, job } = item;
  const abort = new AbortController();
  scheduler.current = { ...item, abort };
  let reload = true;
  try {
    if (!fs.existsSync(path.join(folder(id), 'project.json')) || !valid(id, job)) return;
    update(id, job, (_, j) => {
      j.status = 'running';
      j.progress = 0;
    });
    let last = 0;
    await execute(id, job, abort.signal, (label, value) => {
      if (Date.now() - last < 400 && value !== 0) return;
      last = Date.now();
      try {
        update(id, job, (_, j) => {
          j.label = label;
          j.progress = value;
        });
      } catch (error) {
        // The next progress tick can replace a skipped update. Final saves still fail loudly.
        if (!temporaryLock(error)) throw error;
      }
    });
    update(id, job, (p) => {
      p.jobs = p.jobs.filter((x) => x.id !== job);
    });
  } catch (e) {
    if (!abort.signal.aborted && fs.existsSync(folder(id))) {
      try {
        update(id, job, (p, j) => {
          j.status = 'failed';
          j.error =
            e instanceof z.ZodError
              ? 'The generated structure was incomplete. Retry with a simpler description.'
              : e instanceof Error
                ? e.message.slice(0, 320)
                : 'Job failed. Retry.';
          const c = p.scenes.find((c) => c.id === j.scene);
          if (c) c.error = j.error;
        });
      } catch (storageError) {
        // Do not spin on a full disk or a locked project. Reopening retries the saved job.
        reload = false;
        console.error('Unable to save job status', storageError);
      }
    }
  } finally {
    scheduler.current = undefined;
    try {
      if (reload && fs.existsSync(path.join(folder(id), 'project.json'))) schedule(load(id));
    } catch (error) {
      console.error('Unable to reload render queue', error);
    }
    if (scheduler.queue.length) setImmediate(() => void pump());
  }
}
