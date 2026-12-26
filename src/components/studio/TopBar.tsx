'use client';

import { useEffect, useState } from 'react';
import {
  Clapperboard,
  Download,
  Redo2,
  RotateCcw,
  Settings,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { STORYBOARD_TEMPLATES } from '@/lib/scene/templates';
import { useSceneStore } from '@/store/useSceneStore';

export function TopBar() {
  const projectTitle = useSceneStore((s) => s.projectTitle);
  const activeTemplateId = useSceneStore((s) => s.activeTemplateId);
  const pastCount = useSceneStore((s) => s.past.length);
  const futureCount = useSceneStore((s) => s.future.length);
  const activeRightTab = useSceneStore((s) => s.activeRightTab);
  const aiSettings = useSceneStore((s) => s.aiSettings);

  const updateProjectMeta = useSceneStore((s) => s.updateProjectMeta);
  const loadStoryboard = useSceneStore((s) => s.loadStoryboard);
  const resetTemplate = useSceneStore((s) => s.resetTemplate);
  const undo = useSceneStore((s) => s.undo);
  const redo = useSceneStore((s) => s.redo);
  const setActiveRightTab = useSceneStore((s) => s.setActiveRightTab);
  const setSettingsModalOpen = useSceneStore((s) => s.setSettingsModalOpen);
  const setExportModalOpen = useSceneStore((s) => s.setExportModalOpen);

  const [draftTitle, setDraftTitle] = useState(projectTitle);

  useEffect(() => {
    setDraftTitle(projectTitle);
  }, [projectTitle]);

  const commitTitle = () => {
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      setDraftTitle(projectTitle);
      return;
    }
    if (trimmed !== projectTitle) {
      updateProjectMeta({ title: trimmed });
    } else if (draftTitle !== projectTitle) {
      setDraftTitle(projectTitle);
    }
  };

  const isAgentsActive = activeRightTab === 'agents';
  const isDemo = aiSettings.provider === 'demo';
  const isCodex = aiSettings.provider === 'codex';
  const agentsTooltip = isCodex
    ? `AI Agents · Codex Plus (${aiSettings.model})`
    : 'Open AI Agents Console';

  return (
    <header className="h-12 shrink-0 bg-[#0d0d12] border-b border-zinc-800 px-3 flex items-center justify-between gap-3 select-none">
      {/* Left: Orson brand mark + Inline editable project title */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-cyan-500/25 to-emerald-500/25 border border-cyan-500/40 flex items-center justify-center shadow-inner shadow-cyan-500/10">
            <Clapperboard className="h-4 w-4 text-cyan-400" />
          </div>
          <span className="text-sm font-bold tracking-tight text-zinc-100">Orson</span>
          <span className="px-1.5 py-0.5 text-[10px] font-mono font-medium rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/25">
            STORYBOARD IR
          </span>
        </div>

        <div className="h-4 w-px bg-zinc-800 shrink-0" />

        <input
          type="text"
          value={draftTitle}
          aria-label="Project title"
          onChange={(e) => setDraftTitle(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setDraftTitle(projectTitle);
              e.currentTarget.blur();
            }
          }}
          className="min-w-[140px] max-w-[260px] bg-transparent hover:bg-zinc-900/70 focus:bg-zinc-900 border border-transparent hover:border-zinc-700/80 focus:border-cyan-500/60 rounded-md px-2 py-1 text-xs font-medium text-zinc-200 outline-none transition-colors truncate"
          placeholder="Untitled Storyboard"
        />
      </div>

      {/* Center: Storyboard switcher + Reset */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="text-[11px] font-medium text-zinc-500 hidden md:inline">
          Storyboard
        </span>
        <select
          aria-label="Storyboard template"
          value={activeTemplateId}
          onChange={(e) => loadStoryboard(e.target.value)}
          className="h-7 bg-zinc-900/90 hover:bg-zinc-800/90 border border-zinc-700/80 focus:border-cyan-500/60 rounded-md px-2.5 text-xs text-zinc-200 outline-none cursor-pointer transition-colors"
        >
          {STORYBOARD_TEMPLATES.map((sb) => (
            <option key={sb.id} value={sb.id} className="bg-zinc-900 text-zinc-200">
              {sb.title}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={resetTemplate}
          title="Reset current storyboard to defaults"
          className="h-7 px-2 rounded-md border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 hover:border-zinc-700 text-zinc-400 hover:text-zinc-200 flex items-center gap-1 text-xs transition-colors cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Reset</span>
        </button>
      </div>

      {/* Right: Undo/Redo + AI Agents + Settings + Export */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={undo}
            disabled={pastCount === 0}
            title={`Undo (${pastCount}) · Ctrl+Z`}
            className="h-7 w-7 rounded-md border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 hover:border-zinc-700 text-zinc-300 disabled:text-zinc-600 disabled:hover:bg-zinc-900/70 disabled:hover:border-zinc-800 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={futureCount === 0}
            title={`Redo (${futureCount}) · Ctrl+Y`}
            className="h-7 w-7 rounded-md border border-zinc-800 bg-zinc-900/70 hover:bg-zinc-800 hover:border-zinc-700 text-zinc-300 disabled:text-zinc-600 disabled:hover:bg-zinc-900/70 disabled:hover:border-zinc-800 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="h-4 w-px bg-zinc-800" />

        <button
          type="button"
          onClick={() => setActiveRightTab('agents')}
          title={agentsTooltip}
          className={`h-7 px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
            isAgentsActive
              ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-100'
              : 'bg-zinc-900/80 hover:bg-zinc-800 border-zinc-700/80 text-zinc-200'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isDemo
                ? 'bg-emerald-400'
                : isCodex
                  ? 'bg-gradient-to-r from-violet-400 to-cyan-400'
                  : 'bg-cyan-400'
            }`}
          />
          <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
          <span className="hidden sm:inline">AI Agents</span>
        </button>

        <button
          type="button"
          onClick={() => setSettingsModalOpen(true)}
          title="AI Provider Settings"
          aria-label="AI Provider Settings"
          className="h-7 w-7 rounded-md border border-zinc-800 bg-zinc-900/80 hover:bg-zinc-800 hover:border-zinc-700 text-zinc-300 hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setExportModalOpen(true)}
          className="h-7 px-2.5 rounded-md bg-gradient-to-r from-cyan-500/25 to-emerald-500/25 hover:from-cyan-500/35 hover:to-emerald-500/35 border border-cyan-500/45 text-xs font-semibold text-cyan-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Download className="h-3.5 w-3.5 text-emerald-300" />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
}

export default TopBar;
