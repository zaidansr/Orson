import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AssetSchema, generateAsset, type Asset } from './asset';
import { directShot, reviewFrames, type Shot } from './direct';
import { sampleReferences } from './media';
import { verifyFilm } from './assemble';
import { assetFile, atomic, direction, folder, hash, read, takeFolder, uid, type Progress } from './project';
import type { Clip, Part, Project, Quality, Reference, Take } from './types';

const rigVersion = 'film-3';
export const blender = () =>
  process.env.BLENDER_BIN || path.resolve('production/cache/blender-4.3.2-windows-x64/blender.exe');
const parts = (a: Asset): Part[] =>
  a.parts.map(({ id, name, color, metalness, roughness }) => ({ id, name, color, metalness, roughness }));
export const productInfo = (id: string, asset: string) =>
  parts(AssetSchema.parse(read(assetFile(id, asset))));
export async function buildProduct(
  p: Project,
  design: string,
  previous: string | undefined,
  signal: AbortSignal,
) {
  const refs = p.brief.refs.filter((r) => !r.roles.length || r.roles.includes('product'));
  const key = hash('design-1', design, refs, previous);
  const file = assetFile(p.id, key);
  if (fs.existsSync(file)) return { asset: key, parts: productInfo(p.id, key) };
  const images = await sampleReferences(refs);
  signal.throwIfAborted();
  const a = await generateAsset(
    design,
    images,
    previous ? read(assetFile(p.id, previous)) : undefined,
    signal,
  );
  signal.throwIfAborted();
  atomic(file, a);
  return { asset: key, parts: parts(a) };
}

function runBlender(job: string, signal: AbortSignal, frames: number, progress: Progress) {
  signal.throwIfAborted();
  if (!fs.existsSync(blender()))
    throw Error('Blender is missing. Set BLENDER_BIN to the Blender executable.');
  return new Promise<void>((resolve, reject) => {
    const child = spawn(
      blender(),
      [
        '-b',
        '--factory-startup',
        '--disable-autoexec',
        '--python-exit-code',
        '1',
        '-P',
        path.resolve('production/film.py'),
        '--',
        job,
      ],
      {
        shell: false,
        windowsHide: true,
        timeout: Math.min(2147483647, Math.max(600000, frames * 30000)),
        signal,
      },
    );
    let masks = false,
      tail = '',
      failure: Error | undefined,
      previous = -1;
    const collect = (buf: Buffer) => {
      if (failure || signal.aborted) return;
      const data = buf.toString();
      tail = (tail + data).slice(-2400);
      if (data.includes('ORSON MASKS')) masks = true;
      for (const m of data.matchAll(/Fra:(\d+)/g)) {
        const frame = Number(m[1]);
        if (frame === previous || frames < 2) continue;
        previous = frame;
        try {
          progress(
            (masks ? 'Mapping' : 'Rendering') + ' · ' + frame + ' / ' + frames,
            (masks ? 0.85 : 0) + ((masks ? 0.15 : 0.85) * frame) / frames,
          );
        } catch (error) {
          failure = error instanceof Error ? error : new Error('Could not save render progress.');
          child.kill();
          return;
        }
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', (e) => {
      failure = e;
    });
    child.once('close', (code) => {
      if (signal.aborted) return reject(signal.reason);
      if (failure) return reject(failure);
      if (code !== 0) {
        console.error(tail);
        return reject(new Error('Blender could not render this shot. Check the model and retry.'));
      }
      resolve();
    });
  });
}
const imageFiles = ['first', 'poster', 'end'];
type Proof = { version: number; blocked: string[]; frames: [string, number][] };
const proofInfo = (dir: string) => read<Proof>(path.join(dir, 'proof.json'));
const sampleStills = (dir: string) =>
  proofInfo(dir).frames.map(([label, n]) => ({
    label: label + ' · frame ' + n,
    dataUrl: 'data:image/png;base64,' + fs.readFileSync(path.join(dir, label + '.png')).toString('base64'),
  }));
const has = (filename: string) => fs.existsSync(filename) && fs.statSync(filename).size > 0;
export function hasMovie(id: string, key: string) {
  return has(path.join(takeFolder(id, key), 'clip.mp4'));
}
function visibleRefs(refs: Reference[]) {
  return refs.filter((r) => !r.roles.length || r.roles.some((role) => role !== 'product'));
}
function motionFile(id: string, key: string) {
  if (!/^[a-f0-9]{32}$/.test(key)) throw Error('Invalid motion.');
  return path.join(folder(id), 'motion', key + '.json');
}
export async function makeTake(
  p: Project,
  c: Clip,
  quality: Quality,
  signal: AbortSignal,
  progress: Progress,
  force = false,
): Promise<Take> {
  if (!p.asset) throw Error('Build the product first.');
  if (!c.prompt.trim()) throw Error('Write a scene prompt first.');
  const localRefs = c.refs.filter((r) => r.roles.includes('product'));
  const design = c.design || p.product;
  if (c.design || localRefs.length) progress('Preparing scene design', 0);
  const variant =
    c.design || localRefs.length
      ? await buildProduct({ ...p, brief: { ...p.brief, refs: localRefs } }, design, p.asset, signal)
      : undefined;
  const assetKey = variant?.asset ?? p.asset;
  const asset = AssetSchema.parse(read(assetFile(p.id, assetKey)));
  for (const part of asset.parts) {
    const edit = c.overrides[part.id];
    if (!edit) continue;
    const pattern = part.material?.pattern;
    if (pattern && part.color.toLowerCase() !== edit.color.toLowerCase()) {
      const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
      pattern.color =
        '#' +
        [1, 3, 5]
          .map((i) =>
            Math.min(
              255,
              Math.max(0, channel(edit.color, i) + channel(pattern.color, i) - channel(part.color, i)),
            )
              .toString(16)
              .padStart(2, '0'),
          )
          .join('');
    }
    Object.assign(part, edit);
  }
  const refs = [...visibleRefs(p.brief.refs), ...visibleRefs(c.refs)];
  const motion = force ? hash(uid()) : (c.motion ?? hash('motion2', assetKey, c.prompt, p.aspect, refs));
  const file = motionFile(p.id, motion);
  const approvedMotion = !!c.takes.find((t) => t.input.motion === motion);
  if (!has(file)) {
    progress('Directing scene', 0);
    const images = await sampleReferences(refs);
    signal.throwIfAborted();
    const shot = await directShot(design, asset, c.prompt, p.aspect, c.frames, images, signal);
    signal.throwIfAborted();
    atomic(file, shot);
  }
  c.motion = motion;
  const shot = read<Shot>(file);
  const input = direction(c);
  const shared = hash(rigVersion, assetKey, motion, c.frames, c.range, p.aspect);
  const stillKey = hash(shared, c.overrides, 'still');
  const stillDir = takeFolder(p.id, stillKey);
  const instructions = { asset, shot, aspect: p.aspect, frames: c.frames, range: c.range };
  const proof = async () => {
    fs.mkdirSync(stillDir, { recursive: true });
    const job = path.join(stillDir, 'input.json');
    atomic(job, { ...instructions, quality: 'still' });
    await runBlender(job, signal, 1, () => {});
    if (!imageFiles.every((f) => has(path.join(stillDir, f + '.png'))))
      throw Error('Incomplete composition preview.');
  };
  const reviewFile = path.join(stillDir, 'review.json');
  const framesBlocked = () => proofInfo(stillDir).blocked.length > 0;
  if (
    !has(path.join(stillDir, 'poster.png')) ||
    !has(reviewFile) ||
    !has(path.join(stillDir, 'proof.json')) ||
    proofInfo(stillDir).version !== 2
  ) {
    progress('Checking composition', 0.03);
    await proof();
    const wasBlocked = framesBlocked();
    if (wasBlocked && !shot.isolate && !approvedMotion) {
      progress('Clearing obstructed view', 0.05);
      shot.isolate = true;
      await proof();
      atomic(file, shot);
    }
    let note = '';
    const firstReview = path.join(folder(p.id), 'motion', shared + '.review.json');
    if (!has(firstReview) || wasBlocked) {
      try {
        const review = await reviewFrames(c.prompt, shot, sampleStills(stillDir), signal);
        signal.throwIfAborted();
        note = review.issue;
        if (
          note &&
          !approvedMotion &&
          !c.locked &&
          c.range[0] === 0 &&
          c.range[1] === 1 &&
          (review.widthMultiplier !== 1 || review.targetOffset.some(Boolean) || review.headlinePos)
        ) {
          if (review.headlinePos) shot.headlinePos = review.headlinePos;
          for (const k of shot.keys) {
            k.width = Math.min(20, Math.max(0.1, k.width * review.widthMultiplier));
            k.target = k.target.map(
              (v, i) => v + Math.max(-0.6, Math.min(0.6, review.targetOffset[i])),
            ) as typeof k.target;
          }
          progress('Refining framing', 0.07);
          await proof();
          atomic(file, shot);
          note = (await reviewFrames(c.prompt, shot, sampleStills(stillDir), signal)).issue;
        }
        atomic(firstReview, { note });
      } catch {
        signal.throwIfAborted();
        note = 'Automated review unavailable. Check framing before export.';
      }
    } else note = read<{ note: string }>(firstReview).note;
    if (framesBlocked()) note = 'A preview frame is black. Adjust the framing or lighting before rendering.';
    atomic(reviewFile, { note });
  }
  const { note } = read<{ note: string }>(reviewFile);
  const key = quality === 'still' ? stillKey : hash(shared, c.overrides, quality);
  const result: Take = {
    key,
    asset: assetKey,
    baseAsset: p.asset,
    hidden: shot.hidden,
    frames: c.frames,
    aspect: p.aspect,
    quality,
    stamp: c.stamp,
    title: c.name,
    note,
    parts: parts(asset),
    input,
    created: Date.now(),
  };
  if (quality === 'still') return result;
  if (framesBlocked()) throw Error(note);
  const dir = takeFolder(p.id, key);
  const marker = path.join(dir, 'complete.json');
  const masks = path.join(folder(p.id), 'maps', shared);
  const needMasks =
    !fs.existsSync(masks) || fs.readdirSync(masks).filter((f) => /^\d{6}\.png$/.test(f)).length !== c.frames;
  const existing = has(marker) && hasMovie(p.id, key);
  if (existing && !needMasks) return result;
  // Blender writes incrementally. A canceled render must never truncate a kept take.
  const staging = path.join(dir, 'rendering');
  fs.mkdirSync(staging, { recursive: true });
  const job = path.join(staging, 'input.json');
  atomic(job, { ...instructions, quality, masks: needMasks, masksOnly: existing });
  progress('Starting Blender', 0.1);
  await runBlender(job, signal, c.frames, (label, n) => progress(label, 0.1 + 0.88 * n));
  signal.throwIfAborted();
  const size = quality === 'draft' ? 360 : Number(quality),
    wide = Math.round((size * 16) / 9);
  await verifyFilm(
    path.join(existing ? dir : staging, 'clip.mp4'),
    c.frames,
    signal,
    p.aspect === '1:1' ? [size, size] : p.aspect === '9:16' ? [size, wide] : [wide, size],
  );
  if (needMasks) {
    const local = path.join(staging, 'masks');
    if (fs.readdirSync(local).filter((s) => s.endsWith('.png')).length !== c.frames)
      throw Error('Part mapping incomplete.');
    fs.mkdirSync(path.dirname(masks), { recursive: true });
    if (fs.existsSync(masks)) fs.renameSync(masks, masks + '.old-' + uid());
    fs.renameSync(local, masks);
  }
  signal.throwIfAborted();
  if (!existing) {
    fs.renameSync(path.join(staging, 'clip.mp4'), path.join(dir, 'clip.mp4'));
    fs.renameSync(job, path.join(dir, 'input.json'));
  }
  fs.copyFileSync(path.join(stillDir, 'poster.png'), path.join(dir, 'poster.png'));
  atomic(marker, { map: shared, frames: c.frames });
  return result;
}
