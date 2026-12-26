'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  Film,
  Loader2,
  Sparkles,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { generateBlenderScript } from '@/lib/export/blenderExporter';
import {
  generateAgentSpecMarkdown,
  generateStoryboardJson,
} from '@/lib/export/specExporter';
import { recordStoryboardWebM } from '@/lib/export/webmRecorder';
import { useSceneStore } from '@/store/useSceneStore';

type ExportTab = 'webm' | 'spec' | 'blender';
type ResolutionPreset = '1280x720' | '854x480';

const BLENDER_CLI = 'blender --background --python orson_storyboard.py --render-anim';

function triggerDownload(content: string | Blob, filename: string, mimeType: string) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportModal() {
  const exportModalOpen = useSceneStore((s) => s.exportModalOpen);
  const setExportModalOpen = useSceneStore((s) => s.setExportModalOpen);
  const getProject = useSceneStore((s) => s.getProject);
  const projectTitle = useSceneStore((s) => s.projectTitle);
  const shots = useSceneStore((s) => s.shots);
  const activeShotId = useSceneStore((s) => s.activeShotId);
  const scene = useSceneStore((s) => s.scene);

  const [activeTab, setActiveTab] = useState<ExportTab>('webm');
  const [scope, setScope] = useState<'shot' | 'sequence'>('sequence');
  const [resolution, setResolution] = useState<ResolutionPreset>('1280x720');
  const [fps, setFps] = useState<24 | 30>(24);

  const [recording, setRecording] = useState(false);
  const [progress, setProgress] = useState<{
    percent: number;
    shotName: string;
    frame: number;
    totalFrames: number;
  } | null>(null);
  const [webmError, setWebmError] = useState<string | null>(null);

  const [copiedSpec, setCopiedSpec] = useState(false);
  const [copiedCli, setCopiedCli] = useState(false);

  useEffect(() => {
    if (!exportModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !recording) {
        setExportModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportModalOpen, recording, setExportModalOpen]);

  const projectSnapshot = useMemo(() => {
    if (!exportModalOpen) return null;
    return getProject();
    // Recompute when modal opens or project/shots/scene change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportModalOpen, projectTitle, shots, activeShotId, scene, getProject]);

  const agentSpecMd = useMemo(
    () => (projectSnapshot ? generateAgentSpecMarkdown(projectSnapshot) : ''),
    [projectSnapshot],
  );

  const storyboardJson = useMemo(
    () => (projectSnapshot ? generateStoryboardJson(projectSnapshot) : ''),
    [projectSnapshot],
  );

  const blenderScript = useMemo(
    () => (projectSnapshot ? generateBlenderScript(projectSnapshot) : ''),
    [projectSnapshot],
  );

  if (!exportModalOpen) return null;

  const handleRenderWebm = async () => {
    setRecording(true);
    setWebmError(null);
    setProgress({ percent: 0, shotName: 'Initializing...', frame: 0, totalFrames: 1 });

    const [width, height] = resolution === '1280x720' ? [1280, 720] : [854, 480];

    try {
      const blob = await recordStoryboardWebM({
        scope,
        fps,
        width,
        height,
        onProgress: (info) => setProgress(info),
        getState: () => {
          const state = useSceneStore.getState();
          return {
            project: state.getProject(),
            activeShotId: state.activeShotId,
            currentTime: state.currentTime,
            viewMode: state.viewMode,
            isPlaying: state.isPlaying,
          };
        },
        setViewMode: (m) => useSceneStore.getState().setViewMode(m),
        setPlaying: (p) => useSceneStore.getState().setPlaying(p),
        selectShot: (id) => useSceneStore.getState().selectShot(id),
        setCurrentTime: (t) => useSceneStore.getState().setCurrentTime(t),
      });

      const slug =
        projectTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'orson-animatic';
      triggerDownload(blob, `${slug}.webm`, 'video/webm');
    } catch (err) {
      setWebmError(err instanceof Error ? err.message : 'Failed to render WebM animatic.');
    } finally {
      setRecording(false);
    }
  };

  const handleCopy = async (text: string, which: 'spec' | 'cli') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'spec') {
        setCopiedSpec(true);
        setTimeout(() => setCopiedSpec(false), 1500);
      } else {
        setCopiedCli(true);
        setTimeout(() => setCopiedCli(false), 1500);
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-none"
      onClick={() => {
        if (!recording) setExportModalOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export Orson Production Pack"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] bg-[#0e0e14] border border-zinc-800 rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-800 bg-[#0b0b10] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-cyan-500/20 to-emerald-500/20 border border-cyan-500/35 flex items-center justify-center">
              <Download className="h-3.5 w-3.5 text-cyan-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Export Orson Production Pack
              </h2>
              <p className="text-[11px] text-zinc-400">
                {projectTitle} · {shots.length} shot{shots.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={recording}
            onClick={() => setExportModalOpen(false)}
            aria-label="Close export modal"
            className="h-7 w-7 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-100 flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 border-b border-zinc-800 bg-[#0d0d13] flex items-center gap-1">
          <TabButton
            active={activeTab === 'webm'}
            onClick={() => setActiveTab('webm')}
            icon={<Film className="h-3.5 w-3.5 text-cyan-400" />}
            label="Animatic .webm"
          />
          <TabButton
            active={activeTab === 'spec'}
            onClick={() => setActiveTab('spec')}
            icon={<Code2 className="h-3.5 w-3.5 text-emerald-400" />}
            label="Codex / Astra Spec"
          />
          <TabButton
            active={activeTab === 'blender'}
            onClick={() => setActiveTab('blender')}
            icon={<FileCode2 className="h-3.5 w-3.5 text-amber-400" />}
            label="Blender EEVEE .py"
          />
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          {activeTab === 'webm' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-3 py-2.5 text-xs text-cyan-100/90 flex items-start gap-2">
                <Sparkles className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
                <span>
                  2D motion titles, lower-thirds, and callouts are composited deterministically
                  over the WebGL stage frame-by-frame with <strong>zero AI tokens</strong>.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Scope */}
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Scope
                  </div>
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                      <input
                        type="radio"
                        name="webm-scope"
                        checked={scope === 'shot'}
                        disabled={recording}
                        onChange={() => setScope('shot')}
                        className="accent-cyan-400"
                      />
                      <span>Current Shot</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                      <input
                        type="radio"
                        name="webm-scope"
                        checked={scope === 'sequence'}
                        disabled={recording}
                        onChange={() => setScope('sequence')}
                        className="accent-cyan-400"
                      />
                      <span>Full Sequence ({shots.length})</span>
                    </label>
                  </div>
                </div>

                {/* Resolution */}
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Resolution
                  </div>
                  <div className="space-y-1.5">
                    {(['1280x720', '854x480'] as const).map((preset) => (
                      <label
                        key={preset}
                        className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer"
                      >
                        <input
                          type="radio"
                          name="webm-res"
                          checked={resolution === preset}
                          disabled={recording}
                          onChange={() => setResolution(preset)}
                          className="accent-cyan-400"
                        />
                        <span className="font-mono">
                          {preset === '1280x720' ? '1280×720 (720p)' : '854×480 (480p)'}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* FPS */}
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    Frame Rate
                  </div>
                  <div className="space-y-1.5">
                    {([24, 30] as const).map((rate) => (
                      <label
                        key={rate}
                        className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer"
                      >
                        <input
                          type="radio"
                          name="webm-fps"
                          checked={fps === rate}
                          disabled={recording}
                          onChange={() => setFps(rate)}
                          className="accent-cyan-400"
                        />
                        <span className="font-mono">{rate} fps</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {progress && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-200 font-medium truncate">
                      {progress.shotName}
                    </span>
                    <span className="font-mono text-cyan-300 shrink-0">
                      Frame {progress.frame} / {progress.totalFrames} ({progress.percent}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-zinc-950 border border-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-150"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {webmError && (
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-start gap-2">
                  <XCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{webmError}</span>
                </div>
              )}

              <button
                type="button"
                disabled={recording}
                onClick={() => void handleRenderWebm()}
                className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-cyan-500/25 to-emerald-500/25 hover:from-cyan-500/35 hover:to-emerald-500/35 border border-cyan-500/45 text-xs font-semibold text-zinc-100 flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {recording ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />
                    <span>Rendering Animatic...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4 text-cyan-300" />
                    <span>Render & Download .webm</span>
                  </>
                )}
              </button>
            </div>
          )}

          {activeTab === 'spec' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-mono font-medium text-emerald-300">
                    0 AI tokens
                  </span>
                  <span className="text-xs text-zinc-400">
                    Deterministic build brief for Codex / GPT-6.3 Astra / GPT-Ada
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => void handleCopy(agentSpecMd, 'spec')}
                    className="h-7 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedSpec ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        <span className="text-emerald-300">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Spec</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(agentSpecMd, 'AGENT_SPEC.md', 'text/markdown;charset=utf-8')
                    }
                    className="h-7 px-2.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-[11px] font-medium text-emerald-100 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-300" />
                    <span>Download AGENT_SPEC.md</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        storyboardJson,
                        'storyboard.json',
                        'application/json;charset=utf-8',
                      )
                    }
                    className="h-7 px-2.5 rounded-md bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/45 text-[11px] font-medium text-cyan-100 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileJson className="h-3.5 w-3.5 text-cyan-300" />
                    <span>Download storyboard.json</span>
                  </button>
                </div>
              </div>

              <pre className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-[11px] leading-relaxed font-mono text-zinc-300 max-h-[48vh] overflow-auto select-text whitespace-pre-wrap">
                {agentSpecMd}
              </pre>
            </div>
          )}

          {activeTab === 'blender' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Terminal className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <code className="text-[11px] font-mono text-zinc-200 truncate select-text">
                    {BLENDER_CLI}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(BLENDER_CLI, 'cli')}
                  className="h-6 px-2 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[10px] font-medium text-zinc-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedCli ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span className="text-emerald-300">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy CLI</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-400">
                  Self-contained Blender 4.x EEVEE Python script (coordinates converted Y-up → Z-up)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    triggerDownload(
                      blenderScript,
                      'orson_storyboard.py',
                      'text/x-python;charset=utf-8',
                    )
                  }
                  className="h-7 px-3 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-[11px] font-medium text-amber-100 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-amber-300" />
                  <span>Download orson_storyboard.py</span>
                </button>
              </div>

              <pre className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-[11px] leading-relaxed font-mono text-zinc-300 max-h-[44vh] overflow-auto select-text">
                {blenderScript}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative px-3 py-2.5 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
        active ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
      }`}
    >
      {icon}
      <span>{label}</span>
      {active && (
        <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-cyan-400" />
      )}
    </button>
  );
}

export default ExportModal;
