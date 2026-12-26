'use client';
import { useEffect, useRef, useState } from 'react';
import { Brief } from '@/components/create/Brief';
import { Studio } from '@/components/create/Studio';
import type { BriefInput, Project } from '@/lib/create/types';
import './create.css';

const api = '/api/create';
async function request<T>(endpoint: string, action?: Record<string, unknown>): Promise<T> {
  const body = action ? JSON.stringify(action) : undefined;
  const keepalive = !!body && body.length < 16000 && (action?.op === 'edit' || action?.op === 'draft');
  const response = await fetch(
    api + endpoint,
    action
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive }
      : { cache: 'no-store' },
  );
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) throw Error(value?.error || 'Could not reach the local studio.');
  return value;
}
type Recent = { id: string; title: string; updated: number };
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed.');
export default function Home() {
  const [list, setList] = useState<Recent[]>([]);
  const [p, setP] = useState<Project>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState('');
  const activeId = useRef('');
  const queue = useRef(Promise.resolve());
  function show(next: Project) {
    if (activeId.current === next.id)
      setP((old) => (!old || old.id !== next.id || old.version < next.version ? next : old));
  }
  function open(id: string) {
    activeId.current = id;
    setError('');
    window.history.replaceState(null, '', id ? '/?project=' + encodeURIComponent(id) : '/');
    if (!id) {
      setP(undefined);
      void request<Recent[]>('')
        .then(setList)
        .catch((e) => setError(message(e)));
    } else
      void request<Project>('?id=' + encodeURIComponent(id))
        .then(show)
        .catch((e) => {
          open('');
          setError(message(e));
        });
  }
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('project');
    open(id || '');
    void request<{
      cli: boolean;
      codex: boolean;
      blender: boolean;
      device?: string;
      ffmpeg: boolean;
      freeMB: number;
    }>('?setup=1')
      .then((check) => {
        const issues = [
          !check.cli ? 'Install Codex or set CODEX_BIN' : !check.codex && 'Sign in with codex login',
          !check.blender
            ? 'Set BLENDER_BIN to your Blender executable'
            : check.device === 'CPU' && 'Rendering on CPU will take longer',
          !check.ffmpeg && 'Install FFmpeg dependencies',
          check.freeMB < 512 && 'Check disk space and project folder permissions',
        ].filter(Boolean);
        setSetup(issues.join(' · '));
      })
      .catch(() => setSetup('Local setup check failed.'));
  }, []);
  const pending = p?.jobs.some((j) => j.status === 'running' || j.status === 'waiting');
  useEffect(() => {
    if (!p) return;
    const id = p.id;
    let stopped = false,
      timer: number;
    const poll = async () => {
      try {
        const next = await request<Project>('?id=' + id);
        if (!stopped) {
          show(next);
          setError((old) => (old.startsWith('Connection interrupted') ? '' : old));
        }
      } catch {
        if (!stopped) setError('Connection interrupted. Retrying…');
      } finally {
        if (!stopped) timer = window.setTimeout(poll, pending ? 1400 : 9000);
      }
    };
    const resume = () => {
      if (document.visibilityState === 'visible') {
        window.clearTimeout(timer);
        void poll();
      }
    };
    document.addEventListener('visibilitychange', resume);
    timer = window.setTimeout(poll, pending ? 700 : 9000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [p?.id, pending]);
  async function create(brief: BriefInput) {
    setError('');
    setBusy(true);
    try {
      const next = await request<Project>('', { op: 'create', brief });
      activeId.current = next.id;
      window.history.replaceState(null, '', '/?project=' + next.id);
      try {
        localStorage.removeItem('orson.new');
      } catch {}
      setP(next);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function action(a: Record<string, unknown>) {
    const project = p!.id;
    const run = queue.current
      .then(() => request<Project>('', { ...a, project }))
      .then((next) => {
        show(next);
        return next;
      });
    queue.current = run.then(
      () => {},
      (e) => setError(message(e)),
    );
    return run.catch(() => undefined);
  }
  return p ? (
    <Studio key={p.id} p={p} home={() => open('')} action={action} error={error} setError={setError} />
  ) : (
    <Brief
      recent={list}
      busy={busy}
      error={error || setup}
      onPlan={create}
      onOpen={open}
      onDelete={async (id) => {
        try {
          await request('', { op: 'deleteProject', project: id, confirm: id });
          open('');
        } catch (e) {
          setError(message(e));
        }
      }}
    />
  );
}
