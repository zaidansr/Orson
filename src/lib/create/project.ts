import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  aspectSchema,
  briefSchema,
  distribute,
  kept,
  refSchema,
  type BriefInput,
  type Clip,
  type Direction,
  type Job,
  type Material,
  type Plan,
  type Project,
  type Quality,
  type Take,
} from './types';

export const uid = () => randomBytes(12).toString('hex');
export const hash = (...inputs: unknown[]) =>
  createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, 32);
export const idSchema = z.string().regex(/^[a-f0-9]{24}$/);
export const keySchema = z.string().regex(/^[a-f0-9]{32}$/);
export const projects = () => path.resolve('.orson', 'projects');
export const folder = (id: string) => path.join(projects(), idSchema.parse(id));
export const assetFile = (id: string, key: string) =>
  path.join(folder(id), 'assets', keySchema.parse(key) + '.json');
export const takeFolder = (id: string, key: string) => path.join(folder(id), 'takes', keySchema.parse(key));
export function temporaryLock(error: unknown) {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return process.platform === 'win32' && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES');
}
export function atomic(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + uid();
  try {
    fs.writeFileSync(tmp, JSON.stringify(value));
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmp, file);
        return;
      } catch (error) {
        // Windows readers can briefly deny replacement. Keep the read-modify-write
        // synchronous so another request can't write a newer revision in between.
        if (!temporaryLock(error) || attempt >= 6) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4 << attempt);
      }
    }
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
    throw error;
  }
}
export function read<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}
export function load(id: string) {
  return read<Project>(path.join(folder(id), 'project.json'));
}
export function save(p: Project) {
  p.updated = Date.now();
  p.version++;
  atomic(path.join(folder(p.id), 'project.json'), p);
}
export function recent() {
  if (!fs.existsSync(projects())) return [];
  return fs
    .readdirSync(projects())
    .filter((id) => idSchema.safeParse(id).success)
    .flatMap((id) => {
      try {
        const { title, updated } = load(id);
        return [{ title, id, updated }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.updated - a.updated);
}
export function direction(c: Direction): Direction {
  const { prompt, frames, refs, overrides, range, motion, design } = c;
  return { prompt, frames, refs, overrides, range, motion, design };
}
export function refresh(p: Project, c: Clip) {
  const stamp = hash(
    p.asset,
    p.aspect,
    p.brief.refs,
    c.prompt,
    c.frames,
    c.refs,
    c.overrides,
    c.range,
    ...(c.design ? [c.design] : []),
  );
  if (c.stamp !== stamp) {
    c.stamp = stamp;
    c.error = undefined;
    if (c.still?.stamp !== stamp) c.still = undefined;
  }
}
export function clip(name: string, prompt: string, frames: number): Clip {
  return {
    id: uid(),
    name,
    prompt,
    frames,
    locked: false,
    manual: false,
    refs: [],
    overrides: {},
    takes: [],
    stamp: '',
    range: [0, 1],
  };
}
export function fromPlan(plan: Plan): Project {
  const { prompt, seconds, aspect, refs, title, product, warning } = plan;
  const p: Project = {
    id: uid(),
    title,
    updated: Date.now(),
    version: 0,
    brief: { prompt, seconds, aspect, refs },
    controls: plan.controls,
    product,
    aspect,
    parts: [],
    warning,
    scenes: plan.scenes.map((s) => clip(s.name, s.prompt, s.frames)),
    jobs: [],
    films: [],
    designHistory: [],
  };
  for (const c of p.scenes) refresh(p, c);
  return p;
}
export function acceptPlan(p: Project, preserve: boolean) {
  const next = p.pending;
  if (!next) throw Error('No pending plan.');
  if (next.warning?.startsWith('Clarify:')) throw Error(next.warning.slice(8).trim());
  if (p.scenes.some((c) => c.candidate)) throw Error('Resolve your pending takes first.');
  const { title, product, prompt, refs, seconds, aspect, warning } = next;
  const rebuild =
    product !== p.product ||
    hash(refs.filter((r) => r.roles.includes('product'))) !==
      hash(p.brief.refs.filter((r) => r.roles.includes('product')));
  if ((rebuild || aspect !== p.aspect || hash(p.brief.refs) !== hash(refs)) && p.scenes.some((c) => c.locked))
    throw Error('Unlock protected scenes before changing the shared product or format.');
  const result = next.scenes.map((s) => {
    const existing = p.scenes.find((c) => c.id === s.id);
    if (!existing) return clip(s.name, s.prompt, s.frames);
    if (existing.locked || (preserve && existing.manual)) return existing;
    if (existing.prompt !== s.prompt) {
      existing.motion = undefined;
      existing.range = [0, 1];
    }
    return { ...existing, name: s.name, prompt: s.prompt, frames: s.frames };
  });
  p.scenes.forEach((c, i) => {
    if ((c.locked || (preserve && c.manual)) && !result.some((r) => r.id === c.id)) result.splice(i, 0, c);
  });
  const previousAspect = p.aspect,
    referencesChanged = hash(p.brief.refs) !== hash(refs);
  p.title = title;
  p.controls = next.controls;
  p.brief = { prompt, seconds, aspect, refs };
  p.product = product;
  p.warning = warning;
  p.aspect = aspect;
  p.scenes = result;
  p.pending = undefined;
  p.draft = undefined;
  if (rebuild) {
    p.asset = undefined;
    p.parts = [];
  }
  for (const c of result) {
    if (rebuild || aspect !== previousAspect || referencesChanged) c.motion = undefined;
    refresh(p, c);
  }
  return rebuild;
}
export function findClip(p: Project, id: string) {
  const c = p.scenes.find((s) => s.id === id);
  if (!c) throw Error('This scene is no longer in the timeline.');
  return c;
}
export function rememberTake(c: Clip, t: Take) {
  if (!c.takes.some((existing) => existing.key === t.key)) c.takes.push(t);
}
export function addTake(c: Clip, t: Take) {
  rememberTake(c, t);
  c.current = t.key;
  c.candidate = undefined;
  c.error = undefined;
}
export function restore(p: Project, c: Clip, t: Take) {
  if ((t.baseAsset ?? t.asset) !== p.asset || t.aspect !== p.aspect)
    throw Error('Restore the matching product and format first.');
  Object.assign(c, { motion: undefined, design: undefined }, structuredClone(t.input));
  if (c.still?.input.motion !== t.input.motion) c.still = undefined;
  c.manual = true;
  refresh(p, c);
  addTake(c, t);
}
export function applyTimeline(p: Project, raw: unknown) {
  const a = z
    .object({
      op: z.enum([
        'add',
        'duplicate',
        'delete',
        'move',
        'split',
        'duration',
        'lock',
        'fit',
        'edit',
        'rename',
        'restore',
        'keep',
        'discard',
        'format',
      ]),
      id: z.string().default(''),
      name: z.string().trim().min(1).max(90).optional(),
      prompt: z.string().max(8000).optional(),
      frames: z.number().int().positive().max(86400).optional(),
      to: z.number().int().nonnegative().optional(),
      frame: z.number().int().positive().optional(),
      refs: z.array(refSchema).max(64).optional(),
      design: z.string().trim().max(8000).optional(),
      key: keySchema.optional(),
      aspect: aspectSchema.optional(),
    })
    .parse(raw);
  if (a.op === 'format') {
    if (!a.aspect || p.scenes.some((c) => c.locked || c.candidate))
      throw Error('Unlock scenes and resolve pending takes before reframing.');
    p.aspect = a.aspect;
    p.brief.aspect = a.aspect;
    p.controls = { ...p.controls, aspect: a.aspect };
    for (const c of p.scenes) {
      c.motion = undefined;
      refresh(p, c);
    }
    return;
  }
  if (a.op === 'fit') {
    if (!a.frames) throw Error('Choose a target duration.');
    const editable = p.scenes.filter((c) => !c.locked && !c.candidate);
    const fixed = p.scenes.filter((c) => !editable.includes(c)).reduce((n, c) => n + c.frames, 0);
    const lengths = distribute(
      editable.map((c) => c.frames),
      a.frames - fixed,
    );
    editable.forEach((c, i) => {
      c.frames = lengths[i];
      c.manual = true;
      refresh(p, c);
    });
    return;
  }
  const c = a.id ? findClip(p, a.id) : p.scenes.at(-1)!;
  const i = p.scenes.indexOf(c);
  if (!c) throw Error('No scene selected.');
  if (a.op === 'move') {
    if (a.to === undefined || a.to >= p.scenes.length) throw Error('Invalid position.');
    p.scenes.splice(i, 1);
    p.scenes.splice(a.to, 0, c);
    return;
  }
  if (a.op === 'add' || a.op === 'duplicate') {
    const d =
      a.op === 'add'
        ? clip('New scene', '', 72)
        : { ...structuredClone(c), id: uid(), locked: false, candidate: undefined, name: c.name + ' copy' };
    d.manual = true;
    refresh(p, d);
    p.scenes.splice(i + 1, 0, d);
    p.selected = d.id;
    return;
  }
  if (a.op === 'discard') {
    c.candidate = undefined;
    return;
  }
  if (c.candidate && a.op !== 'keep') throw Error('Keep or discard the candidate first.');
  if (a.op === 'lock') {
    c.locked = !c.locked;
    return;
  }
  if (c.locked) throw Error('Unlock this scene first.');
  switch (a.op) {
    case 'keep':
      if (!c.candidate) throw Error('No candidate.');
      restore(p, c, c.candidate);
      return;
    case 'restore': {
      const take = c.takes.find((t) => t.key === a.key);
      if (!take) throw Error('No such take.');
      restore(p, c, take);
      return;
    }
    case 'rename':
      if (!a.name) throw Error('Give the scene a name.');
      c.name = a.name;
      c.manual = true;
      return;
    case 'delete':
      if (p.scenes.length === 1) throw Error('Keep at least one scene.');
      p.scenes.splice(i, 1);
      p.selected = p.scenes[Math.min(i, p.scenes.length - 1)].id;
      return;
    case 'duration':
      if (!a.frames) throw Error('Choose a duration.');
      c.frames = a.frames;
      break;
    case 'split': {
      if (!a.frame || a.frame >= c.frames) throw Error('Move the playhead inside the clip.');
      const d: Clip = {
        ...structuredClone(c),
        id: uid(),
        name: c.name + ' II',
        manual: true,
        current: undefined,
        takes: [],
        still: undefined,
      };
      // Blender samples both endpoints, so the right half begins one sample after the left.
      const step = (c.range[1] - c.range[0]) / (c.frames - 1);
      d.frames = c.frames - a.frame;
      d.range[0] = c.range[0] + step * a.frame;
      c.frames = a.frame;
      c.range[1] = c.range[0] + step * (a.frame - 1);
      refresh(p, d);
      p.scenes.splice(i + 1, 0, d);
      p.selected = d.id;
      break;
    }
    case 'edit':
      if (a.design !== undefined && a.design !== c.design) {
        c.design = a.design || undefined;
        c.motion = undefined;
      }
      if (a.prompt !== undefined && a.prompt !== c.prompt) {
        c.prompt = a.prompt;
        c.motion = undefined;
        c.range = [0, 1];
      }
      if (a.refs !== undefined && hash(a.refs) !== hash(c.refs)) {
        c.refs = a.refs;
        c.motion = undefined;
      }
      break;
  }
  c.manual = true;
  refresh(p, c);
}
export function validateExport(p: Project, mode: 'latest' | 'kept') {
  if (!p.asset) throw Error('Wait for the product to finish building.');
  if (p.scenes.reduce((n, c) => n + ((mode === 'kept' && kept(c)?.frames) || c.frames), 0) > 86400)
    throw Error('Export up to one hour per film.');
  if (p.scenes.some((c) => c.candidate)) throw Error('Keep or discard pending takes before exporting.');
  if (p.scenes.some((c) => !c.prompt.trim() && !(mode === 'kept' && kept(c))))
    throw Error('Give every scene a direction before export.');
  if (mode === 'kept' && p.scenes.some((c) => kept(c) && kept(c)?.aspect !== p.aspect))
    throw Error('Kept clips use a different aspect. Render the latest timeline.');
}
export type Work =
  | {
      action: 'design';
      product: string;
      previous?: string;
    }
  | { action: 'replan'; brief: BriefInput }
  | { action: 'render'; scene: string; quality: Quality; stamp: string; regenerate?: boolean }
  | {
      action: 'revise';
      targets: { id: string; stamp: string }[];
      part: string;
      request: string;
      material?: Material;
    }
  | { action: 'export'; quality: '720' | '1080'; snapshot: Project; mode: 'latest' | 'kept' };
export type Progress = (label: string, value: number) => void;
export const active = (j: Job) => ['running', 'waiting'].includes(j.status);
