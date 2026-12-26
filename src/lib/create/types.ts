import { z } from 'zod';

export const aspectSchema = z.enum(['16:9', '9:16', '1:1']);
export type Aspect = z.infer<typeof aspectSchema>;
export const refSchema = z
  .object({
    id: z.string().regex(/^[a-f0-9]{32}$/),
    name: z.string().min(1).max(512),
    kind: z.enum(['image', 'video']),
    roles: z.array(z.enum(['product', 'style', 'motion'])).max(3),
    duration: z.number().positive().optional(),
    start: z.number().nonnegative().optional(),
    end: z.number().positive().optional(),
  })
  .refine((r) => r.end === undefined || (r.end > (r.start ?? 0) && r.end <= (r.duration ?? Infinity) + 0.05));
export type Reference = z.infer<typeof refSchema>;
export const briefSchema = z.object({
  prompt: z.string().trim().min(1).max(16000),
  seconds: z.number().min(0.5).max(3600).optional(),
  aspect: aspectSchema.optional(),
  refs: z.array(refSchema).max(64),
});
export type BriefInput = z.infer<typeof briefSchema>;
export type Material = { color: string; metalness: number; roughness: number };
export type Part = Material & { id: string; name: string };
export type Quality = 'still' | 'draft' | '720' | '1080';
export type Take = {
  key: string;
  frames: number;
  aspect: Aspect;
  quality: Quality;
  stamp: string;
  title: string;
  note?: string;
  parts: Part[];
  hidden?: string[];
  input: Direction;
  asset: string;
  baseAsset?: string;
  created: number;
};
export type Direction = {
  prompt: string;
  frames: number;
  refs: Reference[];
  overrides: Record<string, Material>;
  // Local range in the source motion. Cutting a shot keeps both halves continuous.
  range: [number, number];
  motion?: string;
  design?: string;
};
export type Clip = Direction & {
  id: string;
  name: string;
  locked: boolean;
  manual: boolean;
  stamp: string;
  still?: Take;
  takes: Take[];
  current?: string;
  candidate?: Take;
  error?: string;
};
export type Plan = {
  title: string;
  product: string;
  aspect: Aspect;
  seconds: number;
  controls?: Pick<BriefInput, 'seconds' | 'aspect'>;
  refs: Reference[];
  prompt: string;
  warning?: string;
  scenes: { id?: string; name: string; prompt: string; frames: number }[];
};
export type Job = {
  id: string;
  kind: 'asset' | 'render' | 'export' | 'revise' | 'plan';
  scene?: string;
  label: string;
  status: 'waiting' | 'running' | 'failed' | 'canceled';
  progress: number;
  error?: string;
  quality?: Quality;
  stamp?: string;
};
export type Film = {
  key: string;
  quality: Quality;
  aspect?: Aspect;
  frames: number;
  created: number;
  title: string;
};
export type Project = {
  id: string;
  title: string;
  updated: number;
  version: number;
  brief: BriefInput;
  controls?: Plan['controls'];
  product: string;
  aspect: Aspect;
  parts: Part[];
  asset?: string;
  scenes: Clip[];
  jobs: Job[];
  films: Film[];
  warning?: string;
  pending?: Plan;
  draft?: BriefInput;
  selected?: string;
  designHistory: { asset: string; product: string }[];
};
export const fps = 24;
export const totalFrames = (scenes: { frames: number }[]) => scenes.reduce((n, s) => n + s.frames, 0);
export const kept = (clip: Clip) => clip.takes.find((t) => t.key === clip.current);
export function isCurrent(clip: Clip) {
  const take = kept(clip);
  return !!take && take.stamp === clip.stamp && (!clip.motion || clip.motion === take.input.motion);
}
export function matchingTake(clip: Clip, quality: Quality, mode: 'latest' | 'kept') {
  const current = kept(clip);
  if (!current || (mode === 'latest' && !isCurrent(clip))) return;
  if (current.quality === quality) return current;
  // Versions at a different resolution are interchangeable only for the same motion.
  return clip.takes.find(
    (t) =>
      t.quality === quality &&
      t.stamp === current.stamp &&
      t.asset === current.asset &&
      !!t.input.motion &&
      t.input.motion === current.input.motion,
  );
}
export function usesPart(clip: Clip, part: string) {
  const t = isCurrent(clip) ? kept(clip) : clip.still;
  return !t || (!t.hidden?.includes(part) && t.parts.some((p) => p.id === part));
}
export function mediaUrl(
  project: string,
  key: string,
  kind: 'still' | 'video' | 'mask' | 'export',
  frame = 0,
) {
  return '/api/create/file?project=' + project + '&key=' + key + '&kind=' + kind + '&frame=' + frame;
}
export function distribute(frames: number[], target: number) {
  const sum = frames.reduce((a, b) => a + b, 0);
  if (target < frames.length || !sum) throw Error('Allow at least one frame per scene.');
  let used = 0,
    weight = 0;
  return frames.map((n, i) => {
    weight += n;
    const next = Math.max(
      used + 1,
      Math.min(target - (frames.length - i - 1), Math.round((weight / sum) * target)),
    );
    const count = next - used;
    used = next;
    return count;
  });
}
