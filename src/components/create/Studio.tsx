'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Aperture,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleStop,
  Download,
  History,
  LoaderCircle,
  Play,
  RefreshCcw,
  X,
} from 'lucide-react';
import { Timeline } from './Timeline';
import { Monitor } from './Monitor';
import { References } from './Brief';
import {
  isCurrent,
  kept,
  matchingTake,
  mediaUrl,
  totalFrames,
  usesPart,
  type Aspect,
  type BriefInput,
  type Clip,
  type Project,
  type Reference,
} from '@/lib/create/types';

type Action = (a: Record<string, unknown>) => Promise<Project | undefined>;
type Panel = 'brief' | 'history' | 'product' | 'export' | 'jobs';
type Props = { p: Project; action: Action; error: string; setError: (s: string) => void; home: () => void };
const active = (j: Project['jobs'][number]) => j.status === 'running' || j.status === 'waiting';
const duration = (f: number) => +(f / 24).toFixed(2) + 's';
const date = (value: number) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
// A short-lived write-ahead copy covers a reload during the autosave debounce.
const draftKey = (project: string, field: string) => 'orson.draft.' + project + '.' + field;
function cacheDraft(key: string, text: string) {
  try {
    sessionStorage.setItem(key, text);
  } catch {}
}
function readDraft(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function clearDraft(key: string, text?: string) {
  try {
    if (text === undefined || readDraft(key) === text) sessionStorage.removeItem(key);
  } catch {}
}
const names = {
  brief: 'Master prompt',
  history: 'Scene history',
  product: 'Product design',
  export: 'Export film',
  jobs: 'Render queue',
};

function PanelContent({
  panel,
  p,
  c,
  action,
  close,
}: {
  panel: Panel;
  p: Project;
  c: Clip;
  action: Action;
  close: () => void;
}) {
  const masterKey = draftKey(p.id, 'master');
  const [input, setInput] = useState<BriefInput>(() => {
    try {
      const cached = readDraft(masterKey);
      if (cached) return JSON.parse(cached);
    } catch {}
    return (
      p.draft ??
      (p.controls ? { ...p.brief, seconds: p.controls.seconds, aspect: p.controls.aspect } : p.brief)
    );
  });
  const [product, setProduct] = useState(c.design ?? p.product);
  const [localDesign, setLocalDesign] = useState(!!c.design);
  const [preserve, setPreserve] = useState(true);
  const [quality, setQuality] = useState<'720' | '1080'>('720');
  const [mode, setMode] = useState<'latest' | 'kept'>('latest');
  const [uploading, setUploading] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const pendingBrief = useRef<BriefInput | undefined>(undefined);
  const work = p.jobs.filter(active);
  const dirty = p.scenes.filter((s) => s.current && !isCurrent(s));
  const unresolved = p.scenes.filter((s) => s.candidate);
  const remaining = p.scenes.filter((s) => !matchingTake(s, quality, mode));
  const frames =
    mode === 'latest'
      ? totalFrames(p.scenes)
      : p.scenes.reduce((n, s) => n + (kept(s)?.frames ?? s.frames), 0);
  function saveBrief() {
    clearTimeout(timer.current);
    const brief = pendingBrief.current;
    if (!brief) return;
    pendingBrief.current = undefined;
    const local = JSON.stringify(brief);
    void action({ op: 'draft', brief }).then((result) => {
      if (result) clearDraft(masterKey, local);
    });
  }
  useEffect(() => {
    if (panel !== 'brief') return;
    window.addEventListener('pagehide', saveBrief);
    return () => {
      window.removeEventListener('pagehide', saveBrief);
      saveBrief();
    };
  }, [panel]);
  function editBrief(brief: BriefInput) {
    setInput(brief);
    clearTimeout(timer.current);
    pendingBrief.current = brief;
    cacheDraft(masterKey, JSON.stringify(brief));
    timer.current = window.setTimeout(saveBrief, 550);
  }
  async function apply(a: Record<string, unknown>) {
    clearTimeout(timer.current);
    const submitted = pendingBrief.current;
    if (await action(a)) {
      if (a.op === 'plan' || a.op === 'acceptPlan') {
        if (pendingBrief.current !== submitted) return;
        pendingBrief.current = undefined;
        clearDraft(masterKey);
      }
      close();
    } else if (pendingBrief.current) saveBrief();
  }
  if (panel === 'jobs')
    return (
      <>
        {!p.jobs.length && <p>All jobs complete.</p>}
        {p.jobs.map((j) => (
          <div key={j.id} className="job-row">
            <div>
              <strong>{j.label}</strong>
              <p>{j.error || j.status}</p>
              {j.status === 'running' && <progress max="1" value={j.progress} />}
            </div>
            {!active(j) && <button onClick={() => void action({ op: 'retry', job: j.id })}>Retry</button>}
            <button
              title={active(j) ? 'Cancel' : 'Dismiss'}
              onClick={() => void action({ op: 'cancel', job: j.id })}
            >
              {active(j) ? <CircleStop size={17} /> : <X size={17} />}
            </button>
          </div>
        ))}
      </>
    );
  if (panel === 'history')
    return (
      <>
        <p>{c.name}</p>
        {!c.takes.length && <p>No saved takes yet.</p>}
        {[...c.takes].reverse().map((t, i) => (
          <div key={t.key} className="job-row">
            <img alt="" width={75} src={mediaUrl(p.id, t.key, 'still')} />
            <div>
              <strong>
                V{c.takes.length - i} · {t.title}
              </strong>
              <p>
                {date(t.created)} · {duration(t.frames)} · {t.quality}
              </p>
            </div>
            {c.current === t.key && isCurrent(c) ? (
              <Check size={16} />
            ) : (
              <button
                disabled={c.locked || !!c.candidate}
                onClick={() => void apply({ op: 'restore', id: c.id, key: t.key })}
              >
                Restore
              </button>
            )}
            <a href={mediaUrl(p.id, t.key, 'video')} download={c.name + '.mp4'} aria-label="Download take">
              <Download size={15} />
            </a>
          </div>
        ))}
      </>
    );
  if (panel === 'product')
    return (
      <>
        <select
          aria-label="Design scope"
          value={localDesign ? 'scene' : 'shared'}
          onChange={(e) => {
            const local = e.target.value === 'scene';
            setLocalDesign(local);
            setProduct(local ? (c.design ?? p.product) : p.product);
          }}
        >
          <option value="shared">Shared product</option>
          <option value="scene">Only {c.name}</option>
        </select>
        <textarea
          aria-label="Product description"
          value={product}
          onChange={(e) => setProduct(e.target.value)}
          rows={9}
        />
        {localDesign ? (
          <>
            <p>Only {c.name} will change. Render to see the new design.</p>
            <button
              className="main-action"
              disabled={!product.trim() || c.locked || !!c.candidate}
              onClick={() => void apply({ op: 'edit', id: c.id, design: product })}
            >
              Use in this scene
            </button>
            {c.design && (
              <button onClick={() => void apply({ op: 'edit', id: c.id, design: '' })}>
                Use shared product
              </button>
            )}
          </>
        ) : (
          <>
            <details>
              <summary>Affects {p.scenes.length} scenes</summary>
              <p>{p.scenes.map((s) => s.name).join(', ')}</p>
            </details>
            {p.scenes.some((s) => s.candidate || s.locked) && (
              <p>Review pending takes and unlock protected scenes to change the shared design.</p>
            )}
            <button
              className="main-action"
              disabled={
                !product.trim() ||
                work.some((j) => j.kind === 'asset') ||
                p.scenes.some((s) => s.candidate || s.locked)
              }
              onClick={() => void apply({ op: 'design', product })}
            >
              Rebuild product
            </button>
            {p.designHistory
              .slice()
              .reverse()
              .map((d, i) => (
                <div key={d.asset} className="job-row">
                  <div>
                    <strong>Design {p.designHistory.length - i}</strong>
                    <p>{d.product.slice(0, 100)}</p>
                  </div>
                  {d.asset === p.asset ? (
                    <Check size={16} />
                  ) : (
                    <button onClick={() => void apply({ op: 'restoreDesign', key: d.asset })}>Restore</button>
                  )}
                </div>
              ))}
          </>
        )}
      </>
    );
  if (panel === 'brief') {
    if (p.pending) {
      const plan = p.pending;
      if (plan.warning?.startsWith('Clarify:'))
        return (
          <>
            <p>{plan.warning.slice(8).trim()}</p>
            <button className="main-action" onClick={() => void action({ op: 'rejectPlan' })}>
              Edit brief
            </button>
          </>
        );
      const removed = p.scenes.filter((s) => !plan.scenes.some((t) => t.id === s.id));
      return (
        <>
          <p>
            {plan.title} · {plan.aspect} · {plan.seconds}s
          </p>
          {plan.product !== p.product && <p>Shared product changes across the timeline.</p>}
          {plan.warning && <p>{plan.warning}</p>}
          {plan.scenes.map((s, i) => {
            const old = p.scenes.find((x) => x.id === s.id);
            const status = !old
              ? 'New'
              : old.locked || (old.manual && preserve)
                ? 'Preserved'
                : old.prompt === s.prompt && old.frames === s.frames
                  ? 'Unchanged'
                  : 'Updated';
            return (
              <details key={i}>
                <summary>
                  {status} · {s.name} · {duration(s.frames)}
                </summary>
                <p>{s.prompt}</p>
              </details>
            );
          })}
          {removed.map((s) => (
            <p key={s.id}>
              {s.locked || (s.manual && preserve) ? 'Preserve' : 'Remove'} · {s.name}
            </p>
          ))}
          <label>
            <input type="checkbox" checked={preserve} onChange={(e) => setPreserve(e.target.checked)} /> Keep
            manual edits
          </label>
          <div className="cluster">
            <button onClick={() => void action({ op: 'rejectPlan' })}>Cancel</button>
            <button className="main-action" onClick={() => void apply({ op: 'acceptPlan', preserve })}>
              Apply changes
            </button>
          </div>
        </>
      );
    }
    return (
      <>
        <textarea
          aria-label="Master prompt"
          rows={6}
          value={input.prompt}
          onChange={(e) => editBrief({ ...input, prompt: e.target.value })}
        />
        <div className="cluster">
          <label>
            Seconds{' '}
            <input
              type="number"
              min={1}
              max={3600}
              placeholder={String(p.brief.seconds ?? 'Auto')}
              value={input.seconds ?? ''}
              onChange={(e) => editBrief({ ...input, seconds: +e.target.value || undefined })}
            />
          </label>
          <select
            aria-label="Format"
            value={input.aspect ?? ''}
            onChange={(e) => editBrief({ ...input, aspect: (e.target.value as Aspect) || undefined })}
          >
            <option value="">Auto</option>
            {['16:9', '9:16', '1:1'].map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </div>
        <References
          value={input.refs}
          onChange={(refs) => editBrief({ ...input, refs })}
          onBusy={setUploading}
        />
        <p>Codex receives the brief, images and sampled video frames.</p>
        <button
          className="main-action"
          disabled={
            uploading || !input.prompt.trim() || work.some((j) => j.kind === 'plan' || j.kind === 'asset')
          }
          onClick={() => void apply({ op: 'plan', brief: input })}
        >
          Update timeline
        </button>
      </>
    );
  }
  const rendering = work.find((j) => j.kind === 'export');
  return (
    <>
      <div className="cluster">
        <strong>
          {p.scenes.length} scenes · {duration(frames)} · {p.aspect}
        </strong>
        <select
          aria-label="Export resolution"
          value={quality}
          onChange={(e) => setQuality(e.target.value as '720' | '1080')}
        >
          <option value="720">720p</option>
          <option value="1080">1080p</option>
        </select>
      </div>
      <p>MP4 · 24 fps · Silent</p>
      {frames > 24 * 60 && (
        <p>
          {frames.toLocaleString()} frames. Allow extra time and about{' '}
          {Math.ceil((frames * (quality === '1080' ? 0.85 : 0.45)) / 1024)} GB of working space.
        </p>
      )}
      {dirty.length > 0 && (
        <label>
          {dirty.length} changed scenes{' '}
          <select value={mode} onChange={(e) => setMode(e.target.value as 'latest' | 'kept')}>
            <option value="latest">Render new directions</option>
            <option value="kept">Use kept takes</option>
          </select>
        </label>
      )}
      {remaining.length > 0 && (
        <details open>
          <summary>To render · {remaining.length}</summary>
          <p>{remaining.map((s) => s.name).join(', ')}</p>
        </details>
      )}
      {unresolved.length > 0 && <p>Review first · {unresolved.map((s) => s.name).join(', ')}</p>}
      {rendering ? (
        <div className="job-row">
          <div>
            {rendering.label}
            <progress max="1" value={rendering.progress} />
          </div>
          <button onClick={() => void action({ op: 'cancel', job: rendering.id })}>Cancel</button>
        </div>
      ) : (
        <button
          className="main-action"
          disabled={
            !p.asset ||
            !!unresolved.length ||
            work.some(
              (j) =>
                j.kind === 'revise' || j.kind === 'asset' || (j.kind === 'render' && j.quality !== 'still'),
            )
          }
          onClick={() => void action({ op: 'export', quality, mode })}
        >
          {remaining.length ? 'Render missing & export' : 'Export MP4'}
        </button>
      )}
      {p.films.map((f) => (
        <a
          key={f.key}
          className="job-row"
          href={mediaUrl(p.id, f.key, 'export')}
          download={f.title + '-' + f.quality + '.mp4'}
        >
          <div>
            <strong>
              {f.title} · {f.quality}p{f.aspect ? ' · ' + f.aspect : ''}
            </strong>
            <p>
              {date(f.created)} · {duration(f.frames)}
            </p>
          </div>
          <Download size={17} />
          Download
        </a>
      ))}
      <details>
        <summary>Saved locally</summary>
        <p>
          .orson/projects/{p.id}/exports/{p.films[0]?.key && p.films[0].key + '.mp4'}
        </p>
      </details>
    </>
  );
}

export function Studio({ p, action, error, setError, home }: Props) {
  const [selected, setSelected] = useState(p.selected ?? p.scenes[0].id);
  const [frame, setFrame] = useState(0);
  const [seekVersion, setSeekVersion] = useState(0);
  const [panel, setPanel] = useState<Panel>();
  const [part, setPart] = useState('');
  const [request, setRequest] = useState('');
  const [all, setAll] = useState(false);
  const [replace, setReplace] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const pending: Record<string, string> = {};
    for (const scene of p.scenes) {
      const key = draftKey(p.id, scene.id),
        local = readDraft(key);
      if (local !== null && !scene.locked && !scene.candidate && scene.prompt !== local)
        pending[scene.id] = local;
      else if (local !== null && scene.prompt === local) clearDraft(key);
    }
    return pending;
  });
  const pending = useRef<{ id: string; prompt: string } | undefined>(undefined);
  const timeout = useRef<number | undefined>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const c = p.scenes.find((s) => s.id === selected) ?? p.scenes[0];
  const prompt = drafts[c.id] ?? c.prompt;
  const current = kept(c);
  const candidate = c.candidate;
  const stale = current && (!isCurrent(c) || prompt !== c.prompt);
  const jobs = p.jobs.filter(active);
  const running = jobs.find((j) => j.status === 'running') ?? jobs[0];
  const failed = p.jobs.find((j) => j.status === 'failed');
  const building = jobs.some((j) => j.kind === 'asset');
  const busy = jobs.some((j) => j.kind === 'revise' || (j.scene === c.id && j.quality !== 'still'));
  const canRevise = !!current && !building && !c.locked && !stale && !busy && !candidate;
  const affected = p.scenes.filter(
    (s) =>
      s.id === c.id ||
      (usesPart(s, part) &&
        !s.locked &&
        !s.candidate &&
        s.prompt.trim() &&
        (replace || !Object.hasOwn(s.overrides, part))),
  );
  const conflicts = p.scenes.filter(
    (s) =>
      s.id !== c.id && !s.locked && !s.candidate && usesPart(s, part) && Object.hasOwn(s.overrides, part),
  );
  function saveScene(edit: { id: string; prompt: string }) {
    return action({ op: 'edit', ...edit }).then((result) => {
      if (result) clearDraft(draftKey(p.id, edit.id), edit.prompt);
      if (result)
        setDrafts((old) => {
          if (old[edit.id] !== edit.prompt) return old;
          const next = { ...old };
          delete next[edit.id];
          return next;
        });
    });
  }
  function flush() {
    clearTimeout(timeout.current);
    const edit = pending.current;
    pending.current = undefined;
    if (edit) void saveScene(edit);
  }
  function send(a: Record<string, unknown>) {
    flush();
    setError('');
    return action(a);
  }
  function edit(value: string) {
    cacheDraft(draftKey(p.id, c.id), value);
    setDrafts((old) => ({ ...old, [c.id]: value }));
    pending.current = { id: c.id, prompt: value };
    clearTimeout(timeout.current);
    timeout.current = window.setTimeout(flush, 500);
  }
  function seek(id: string, f: number) {
    if (id !== c.id) {
      flush();
      setPart('');
      setRequest('');
      setError('');
    }
    setSelected(id);
    setFrame(f);
  }
  function scrub(id: string, f: number) {
    setSeekVersion((v) => v + 1);
    seek(id, f);
  }
  function choose(id: string) {
    setPart(id);
    setRequest('');
    setAll(false);
    setReplace(false);
  }
  useEffect(() => {
    if (panel) {
      setSeekVersion((v) => v + 1);
      dialog.current?.showModal();
    } else dialog.current?.close();
  }, [panel]);
  useEffect(() => {
    if (p.pending) setPanel('brief');
  }, [!!p.pending]);
  const recovered = useRef(false);
  useEffect(() => {
    if (!recovered.current) {
      recovered.current = true;
      for (const [id, prompt] of Object.entries(drafts)) void saveScene({ id, prompt });
    }
    const save = () => flush();
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timeout.current);
      window.removeEventListener('pagehide', save);
    };
  }, []);
  useEffect(() => {
    if (!canRevise) setPart('');
  }, [canRevise, c.id]);
  const note = candidate?.note ?? (isCurrent(c) ? current?.note : (c.still?.note ?? current?.note));
  return (
    <main className="studio">
      <header className="studio-head">
        <button
          onClick={() => {
            flush();
            home();
          }}
          title="Projects"
          aria-label="Projects"
        >
          <ChevronLeft size={15} />
          <Aperture size={21} />
          <strong>Orson</strong>
        </button>
        <button
          className="project-title"
          aria-label={p.title + ' · Master prompt'}
          onClick={() => setPanel('brief')}
          title="Master prompt"
        >
          <span>{p.title}</span>
          <ChevronDown size={13} />
        </button>
        <div className="fill" />
        {(running || p.jobs.length > 0) && (
          <button
            onClick={() => setPanel('jobs')}
            className="activity"
            title="Render queue"
            aria-label="Render queue"
          >
            {running && <LoaderCircle size={14} className="animate-spin" />}
            <span>{running?.label ?? (failed ? 'Retry needed' : 'Queue')}</span>
            {running && running.progress > 0 && Math.round(running.progress * 100) + '%'}
          </button>
        )}
        <button title="Product design" className="product-link" onClick={() => setPanel('product')}>
          Product
        </button>

        <button
          className="main-action"
          onClick={() => {
            flush();
            setPanel('export');
          }}
        >
          Export <ArrowUpRight size={15} />
        </button>
      </header>
      {error && !panel && (
        <button className="problem" onClick={() => setError('')}>
          {error}
          <X size={14} />
        </button>
      )}
      {failed && !error && (
        <button className="problem" onClick={() => setPanel('jobs')}>
          {failed.error} · Review
        </button>
      )}
      <div className="workbench">
        <Monitor
          p={p}
          c={c}
          frame={frame}
          seekVersion={seekVersion}
          onSeek={seek}
          part={part}
          select={choose}
          busy={
            busy ||
            building ||
            prompt !== c.prompt ||
            jobs.some((j) => j.scene === c.id && j.quality === 'still' && !current)
          }
          error={setError}
        />
        <aside className="direction">
          <div className="cluster">
            <small>
              SCENE {String(p.scenes.indexOf(c) + 1).padStart(2, '0')} / {p.scenes.length}
            </small>
            <button title="Scene history" aria-label="Scene history" onClick={() => setPanel('history')}>
              <History size={16} />
            </button>
          </div>
          <input
            key={c.id + c.name}
            className="scene-name"
            aria-label="Scene name"
            defaultValue={c.name}
            disabled={c.locked || !!candidate}
            maxLength={90}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name && name !== c.name) void send({ op: 'rename', id: c.id, name });
              else e.target.value = c.name;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') e.currentTarget.value = c.name;
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
            }}
          />
          {candidate ? (
            <>
              <p>{candidate.title === c.name ? candidate.input.prompt : candidate.title}</p>
              <div className="cluster">
                <button onClick={() => void send({ op: 'discard', id: c.id })}>Discard</button>
                <button className="main-action" onClick={() => void send({ op: 'keep', id: c.id })}>
                  <Check size={15} />
                  Keep
                </button>
              </div>
            </>
          ) : (
            <>
              {canRevise && (
                <select aria-label="Edit a part" value={part} onChange={(e) => choose(e.target.value)}>
                  <option value="">Click a part or choose here</option>
                  {current.parts
                    .filter((item) => !current.hidden?.includes(item.id))
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              )}
              {part && canRevise ? (
                <>
                  <textarea
                    aria-label="Material change"
                    autoFocus
                    rows={4}
                    value={request}
                    onChange={(e) => setRequest(e.target.value)}
                    placeholder="Describe a new finish…"
                  />
                  <select
                    aria-label="Apply to"
                    value={all ? 'all' : 'scene'}
                    onChange={(e) => setAll(e.target.value === 'all')}
                  >
                    <option value="scene">This scene</option>
                    <option value="all">All appearances</option>
                  </select>
                  {all && (
                    <>
                      <p>{affected.map((s) => s.name).join(', ')}</p>
                      {conflicts.length > 0 && (
                        <label>
                          <input
                            type="checkbox"
                            checked={replace}
                            onChange={(e) => setReplace(e.target.checked)}
                          />{' '}
                          Replace local edits in {conflicts.map((s) => s.name).join(', ')}
                        </label>
                      )}
                      {affected.length !== p.scenes.length && (
                        <p>
                          Skipped ·{' '}
                          {p.scenes
                            .filter((s) => !affected.includes(s))
                            .map(
                              (s) =>
                                s.name +
                                (s.locked
                                  ? ' (protected)'
                                  : s.candidate
                                    ? ' (in review)'
                                    : !usesPart(s, part)
                                      ? ' (absent)'
                                      : ' (local edit)'),
                            )
                            .join(', ')}
                        </p>
                      )}
                    </>
                  )}
                  <div className="cluster">
                    <button onClick={() => choose('')}>Cancel</button>
                    <button
                      disabled={!request.trim()}
                      className="main-action"
                      onClick={() => void send({ op: 'revise', id: c.id, part, request, all, replace })}
                    >
                      Render change
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <textarea
                    className="scene-copy"
                    rows={8}
                    aria-label="Scene prompt"
                    placeholder="Describe this shot…"
                    disabled={c.locked}
                    value={prompt}
                    onChange={(e) => edit(e.target.value)}
                    onBlur={flush}
                  />
                  <References
                    key={c.id}
                    value={c.refs}
                    disabled={c.locked}
                    onBusy={setUploading}
                    onChange={(refs: Reference[]) => void send({ op: 'edit', id: c.id, refs })}
                  />
                  {c.design && <button onClick={() => setPanel('product')}>Scene design</button>}
                  {stale && <p>New direction · previous take preserved</p>}
                  {c.locked && <p>Protected scene</p>}
                  <div className="fill" />
                  <button
                    className="main-action"
                    disabled={
                      !prompt.trim() ||
                      busy ||
                      uploading ||
                      (!p.asset && !building) ||
                      (c.locked && !!current)
                    }
                    onClick={() =>
                      void send({ op: 'render', id: c.id, quality: 'draft', regenerate: !!current && !stale })
                    }
                  >
                    <Play size={14} />
                    {busy
                      ? jobs.find((j) => j.scene === c.id)?.status === 'running'
                        ? 'Rendering…'
                        : 'Queued'
                      : building
                        ? 'Queue scene'
                        : current
                          ? 'Render new take'
                          : 'Render scene'}
                  </button>
                  <div className="cluster subtle-actions">
                    <button
                      disabled={
                        busy ||
                        building ||
                        !p.asset ||
                        !prompt.trim() ||
                        c.locked ||
                        jobs.some((j) => j.scene === c.id)
                      }
                      onClick={() =>
                        void send({ op: 'render', id: c.id, quality: 'still', regenerate: true })
                      }
                    >
                      <RefreshCcw size={13} />
                      Preview
                    </button>
                    <button
                      disabled={building || !p.asset || !p.scenes.some((s) => !s.candidate && !isCurrent(s))}
                      onClick={() => void send({ op: 'remaining' })}
                    >
                      Render remaining
                    </button>
                  </div>
                </>
              )}
            </>
          )}
          {(note || p.warning) && (
            <details>
              <summary>Review notes</summary>
              {note && <p>{note}</p>}
              {p.warning && <p>{p.warning}</p>}
            </details>
          )}
        </aside>
      </div>
      <Timeline
        project={p}
        selected={c.id}
        frame={frame}
        onSeek={scrub}
        onEdit={(a) => {
          void send(a).then((next) => {
            if (next?.selected && ['add', 'duplicate', 'delete', 'split'].includes(String(a.op)))
              scrub(next.selected, 0);
          });
        }}
      />
      <dialog
        className="studio-modal"
        ref={dialog}
        onCancel={() => setPanel(undefined)}
        onClick={(e) => {
          if (e.target === dialog.current) setPanel(undefined);
        }}
      >
        {panel && (
          <article>
            <div className="cluster">
              <h2>{names[panel]}</h2>
              <button title="Close" onClick={() => setPanel(undefined)}>
                <X size={17} />
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
            <PanelContent
              key={panel}
              panel={panel}
              p={p}
              c={c}
              action={send}
              close={() => setPanel(undefined)}
            />
          </article>
        )}
      </dialog>
    </main>
  );
}
