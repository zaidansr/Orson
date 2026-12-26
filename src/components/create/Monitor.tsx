'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Film, Pause, Play } from 'lucide-react';
import { isCurrent, kept, mediaUrl, totalFrames, type Clip, type Project } from '@/lib/create/types';

const clamp = (x: number, n: number) => Math.min(Math.max(0, x), Math.max(0, n - 1));
export function clock(frame: number) {
  return [Math.floor(frame / 1440), Math.floor(frame / 24) % 60, frame % 24]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}
type Props = {
  p: Project;
  c: Clip;
  frame: number;
  seekVersion: number;
  onSeek: (id: string, f: number) => void;
  part: string;
  select: (id: string) => void;
  busy: boolean;
  error: (msg: string) => void;
};

export function Monitor({ p, c, frame, seekVersion, onSeek, part, select, busy, error }: Props) {
  const a = useRef<HTMLVideoElement>(null),
    b = useRef<HTMLVideoElement>(null);
  const highlight = useRef<HTMLCanvasElement>(null);
  const [split, setSplit] = useState(50);
  const [playing, setPlaying] = useState(false);
  const [sequence, setSequence] = useState(true);
  const [maskError, setMaskError] = useState(false);
  const current = kept(c),
    candidate = c.candidate;
  const [dismissedStill, setDismissedStill] = useState('');
  const showStill = !!current && !candidate && !isCurrent(c) && !!c.still && c.still.key !== dismissedStill;
  const primary = showStill ? undefined : (current ?? candidate);
  const comparison = current ? candidate : undefined;
  const n = primary?.frames ?? c.frames;
  const aspect = primary?.aspect ?? p.aspect;
  const count = candidate ? Math.max(n, candidate.frames) : c.frames;
  // Retiming changes the timeline immediately. Comparisons use each take's
  // native speed, so a longer tail remains available after the other side ends.
  const [start, end] = primary?.input.range ?? [0, 1];
  const trim =
    primary &&
    !candidate &&
    end > start &&
    c.motion === primary.input.motion &&
    c.range[0] >= start &&
    c.range[1] <= end;
  const sample = (t: number) => Math.round(((t - start) / (end - start)) * (n - 1));
  const first = trim ? sample(c.range[0]) : 0;
  const rate = candidate ? 1 : (trim ? sample(c.range[1]) - first + 1 : n) / count;
  const index = p.scenes.indexOf(c);
  const sequenceMode = sequence && !candidate;
  const offset = sequenceMode ? totalFrames(p.scenes.slice(0, index)) : 0;
  const length = sequenceMode ? totalFrames(p.scenes) : count;
  const image = c.still ?? primary;
  const src = primary ? mediaUrl(p.id, primary.key, 'video') : undefined;
  const canPick =
    !!current &&
    (current.baseAsset ?? current.asset) === p.asset &&
    isCurrent(c) &&
    !candidate &&
    !c.locked &&
    !busy;
  const session = useRef(0);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const [lastKey, setLastKey] = useState('');
  function seekTo(f: number) {
    setPlaying(false);
    const target = clamp(f, length);
    if (!sequenceMode) {
      onSeek(c.id, target);
      return;
    }
    let start = 0;
    for (const clip of p.scenes) {
      if (target < start + clip.frames) {
        onSeek(clip.id, target - start);
        return;
      }
      start += clip.frames;
    }
  }
  useEffect(() => {
    setPlaying(false);
  }, [seekVersion]);
  useEffect(() => {
    if (frameRef.current >= count) onSeek(c.id, count - 1);
  }, [count, c.id]);
  function toggle() {
    if (!playing && offset + frame >= length - 1) onSeek(sequenceMode ? p.scenes[0].id : c.id, 0);
    setPlaying((v) => !v);
  }
  function position(el: HTMLVideoElement | null, f: number, force: boolean) {
    if (!el || !el.readyState) return;
    const sample = el === a.current ? first + (f + 0.08) * rate : f + 0.08;
    const t = Math.min(sample / 24, Math.max(0, el.duration - 0.02));
    if (Math.abs(el.currentTime - t) > (force ? 0.001 : 0.04)) el.currentTime = t;
  }
  useEffect(() => {
    setMaskError(false);
    setLastKey('');
    session.current++;
    if (candidate) setPlaying(false);
  }, [c.id, primary?.key, candidate?.key]);
  useEffect(() => {
    if (!playing) {
      a.current?.pause();
      b.current?.pause();
      position(a.current, frame, true);
      position(b.current, frame, true);
    }
  }, [playing, frame, c.id, src, comparison?.key, first, rate]);
  useEffect(() => {
    if (!playing) return;
    const main = a.current,
      other = b.current;
    const from = frameRef.current;
    const stepThrough = rate < 0.25 || rate > 4;
    let started: number | undefined;
    let raf = 0,
      alive = true;
    for (const el of [main, other]) {
      if (!el) continue;
      position(el, from, true);
      if (stepThrough || (el === main ? candidate && from >= n : from >= comparison!.frames)) continue;
      el.playbackRate = el === main ? rate : 1;
      void el.play().catch((e) => {
        if (alive && e.name !== 'AbortError') {
          setPlaying(false);
          error('Playback unavailable. Try rendering this scene again.');
        }
      });
    }
    const tick = () => {
      if ((main && main.readyState < 2) || (other && other.readyState < 2)) {
        raf = requestAnimationFrame(tick);
        return;
      }
      started ??= performance.now();
      let f = Math.floor(((performance.now() - started) * 24) / 1000) + from;
      if (main && stepThrough) {
        position(main, f, true);
      } else if (main) {
        if (!main.ended && (!candidate || from < n)) {
          f = Math.max(from, Math.floor((main.currentTime * 24 - first) / rate));
          if (other && !other.ended && f < comparison!.frames) position(other, f, false);
        } else if (other && !other.ended) f = Math.max(from, Math.floor(other.currentTime * 24));
        else f = count;
      }
      if (f >= count) {
        if (sequenceMode && p.scenes[index + 1]) onSeek(p.scenes[index + 1].id, 0);
        else {
          onSeek(c.id, count - 1);
          setPlaying(false);
        }
        return;
      }
      if (f !== frameRef.current) onSeek(c.id, f);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      main?.pause();
      other?.pause();
    };
  }, [playing, c.id, src, comparison?.key, sequenceMode, count, index, p.scenes.length, first, rate]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        (e.target instanceof HTMLElement &&
          e.target.closest('textarea,input,select,button,[contenteditable],dialog'))
      )
        return;
      if (document.querySelector('dialog[open]')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        toggle();
      }
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        e.preventDefault();
        seekTo(offset + frame + (e.code === 'ArrowLeft' ? -1 : 1));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  async function maskAt(f: number) {
    if (!current) return;
    const image = new Image();
    image.src = mediaUrl(p.id, current.key, 'mask', clamp(f, n));
    await image.decode();
    const buffer = document.createElement('canvas');
    buffer.width = image.width;
    buffer.height = image.height;
    const ctx = buffer.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return { buffer, ctx };
  }
  async function pick(e: React.MouseEvent) {
    setPlaying(false);
    if (!canPick || !current || maskError) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const token = ++session.current;
    const f = clamp(Math.floor((a.current?.currentTime ?? frame / 24) * 24), n);
    onSeek(c.id, f);
    try {
      const mask = await maskAt(f);
      if (!mask || token !== session.current) return;
      const x = Math.floor(((e.clientX - rect.left) * mask.buffer.width) / rect.width);
      const y = Math.floor(((e.clientY - rect.top) * mask.buffer.height) / rect.height);
      const id = mask.ctx.getImageData(x, y, 1, 1).data[0];
      select(current.parts[id - 1]?.id ?? '');
    } catch {
      setMaskError(true);
      error('Part map missing. Choose a part by name.');
    }
  }
  useEffect(() => {
    const canvas = highlight.current;
    const partIndex = current?.parts.findIndex((x) => x.id === part) ?? -1;
    if (!canvas || playing || partIndex < 0 || !canPick) return;
    let alive = true;
    const key = c.id + ':' + frame + ':' + part;
    maskAt(frame)
      .then((mask) => {
        if (!alive || !mask) return;
        canvas.width = mask.buffer.width;
        canvas.height = mask.buffer.height;
        const pixels = mask.ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = pixels.data;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] !== partIndex + 1) {
            data[i + 3] = 0;
            continue;
          }
          const edge = data[i + 4] !== data[i] || data[i + canvas.width * 4] !== data[i];
          data[i] = 160;
          data[i + 1] = 255;
          data[i + 2] = 208;
          data[i + 3] = edge ? 240 : 55;
        }
        canvas.getContext('2d')!.putImageData(pixels, 0, 0);
        setLastKey(key);
      })
      .catch(() => setMaskError(true));
    return () => {
      alive = false;
    };
  }, [part, playing, frame, c.id, current?.key, canPick]);
  const ratio = aspect === '9:16' ? 9 / 16 : aspect === '1:1' ? 1 : 16 / 9;
  return (
    <div className="monitor">
      <div className="stage-space">
        <div
          className="film-frame"
          style={{ aspectRatio: ratio, width: 'min(100cqw, ' + ratio * 100 + 'cqh)' }}
        >
          {primary ? (
            <video
              key={src}
              ref={a}
              src={src}
              muted
              playsInline
              preload="auto"
              onClick={pick}
              className={canPick ? 'pickable' : ''}
              onLoadedMetadata={() => position(a.current, frameRef.current, true)}
              onError={() => error('Video unavailable. Render the scene again.')}
            />
          ) : image ? (
            <img alt={c.name} src={mediaUrl(p.id, image.key, 'still')} />
          ) : (
            <div className="empty-screen">
              <span>{String(index + 1).padStart(2, '0')}</span>
              <strong>{c.name}</strong>
              <small>
                {!c.prompt.trim() ? 'Add a scene prompt' : busy ? 'Preparing preview…' : 'No preview yet'}
              </small>
            </div>
          )}
          {showStill && (
            <button className="back-to-take" onClick={() => setDismissedStill(c.still!.key)}>
              View previous take
            </button>
          )}
          {primary && (
            <canvas
              className="part-highlight"
              ref={highlight}
              hidden={playing || !canPick || lastKey !== c.id + ':' + frame + ':' + part}
            />
          )}
          {comparison && (
            <>
              <video
                ref={b}
                key={comparison.key}
                src={mediaUrl(p.id, comparison.key, 'video')}
                muted
                playsInline
                onLoadedMetadata={() => position(b.current, frameRef.current, true)}
                style={{ clipPath: 'inset(0 0 0 ' + split + '%)' }}
              />
              <span className="chip before">Before</span>
              <span className="chip after">After</span>
              <div className="divider" style={{ left: split + '%' }} />
              <input
                className="wipe"
                aria-label="Compare"
                type="range"
                value={split}
                onChange={(e) => setSplit(+e.target.value)}
              />
            </>
          )}
          {!comparison && image && (
            <span className="chip before">
              {!primary
                ? 'Storyboard'
                : candidate
                  ? 'Revision'
                  : !isCurrent(c)
                    ? 'Previous take'
                    : primary.quality === 'draft'
                      ? 'Draft'
                      : primary.quality + 'p'}
            </span>
          )}
        </div>
      </div>
      <div className="transport">
        <button title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
          {playing ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
        </button>
        <button className="frame-step" title="Previous frame" onClick={() => seekTo(offset + frame - 1)}>
          <ChevronLeft size={15} />
        </button>
        <button className="frame-step" title="Next frame" onClick={() => seekTo(offset + frame + 1)}>
          <ChevronRight size={15} />
        </button>
        <output>{clock(offset + frame)}</output>
        <input
          aria-label="Playhead"
          type="range"
          min="0"
          max={length - 1}
          step="1"
          value={clamp(offset + frame, length)}
          onChange={(e) => seekTo(+e.target.value)}
        />
        <output>{clock(length)}</output>
        {!candidate && (
          <button title="Toggle scene or sequence" onClick={() => setSequence(!sequence)}>
            <Film size={14} />
            {sequence ? 'Film' : 'Scene'}
          </button>
        )}
        {current && (
          <a title="Download scene" href={mediaUrl(p.id, current.key, 'video')} download={c.name + '.mp4'}>
            <Download size={16} />
          </a>
        )}
      </div>
    </div>
  );
}
