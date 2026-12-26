'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';
import InspectorPanel from '@/components/inspector/InspectorPanel';
import ExportModal from '@/components/studio/ExportModal';
import ProviderSettingsModal from '@/components/studio/ProviderSettingsModal';
import StoryboardStrip from '@/components/studio/StoryboardStrip';
import TopBar from '@/components/studio/TopBar';
import TimelinePanel from '@/components/timeline/TimelinePanel';
import { useSceneStore } from '@/store/useSceneStore';

function ViewportSkeleton() {
  return (
    <div className="absolute inset-0 bg-[#09090d] flex flex-col items-center justify-center gap-3 text-zinc-400 select-none">
      <div className="h-10 w-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center">
        <Loader2 className="h-5 w-5 text-cyan-400 animate-spin" />
      </div>
      <div className="text-xs font-medium tracking-wide text-zinc-400">
        Initializing 3D Stage...
      </div>
    </div>
  );
}

const StageCanvas = dynamic(() => import('@/components/viewport/StageCanvas'), {
  ssr: false,
  loading: () => <ViewportSkeleton />,
});

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable;
}

export function StudioWorkspace() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;

      const state = useSceneStore.getState();
      if (state.exportModalOpen || state.settingsModalOpen) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.code === 'Space' && !mod && !e.altKey) {
        e.preventDefault();
        state.togglePlay();
        return;
      }

      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        state.undo();
        return;
      }

      if ((mod && key === 'y') || (mod && key === 'z' && e.shiftKey)) {
        e.preventDefault();
        state.redo();
        return;
      }

      if (mod || e.altKey) return;

      if (key === 'w') {
        state.setTransformMode('translate');
      } else if (key === 'e') {
        state.setTransformMode('rotate');
      } else if (key === 'r') {
        state.setTransformMode('scale');
      } else if (key === 'v') {
        state.setViewMode(state.viewMode === 'director' ? 'stage' : 'director');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-zinc-950 text-zinc-100">
      <TopBar />
      <StoryboardStrip />

      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 relative">
          <StageCanvas />
        </div>
        <InspectorPanel />
      </div>

      <div className="h-[248px] shrink-0">
        <TimelinePanel />
      </div>

      <ExportModal />
      <ProviderSettingsModal />
    </div>
  );
}

export default StudioWorkspace;
