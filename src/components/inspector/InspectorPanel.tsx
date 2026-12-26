'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  Flag,
  Globe,
  Layers,
  Lightbulb,
  Lock,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
  XCircle,
} from 'lucide-react';
import { AgentsPanel } from '@/components/agents/AgentsPanel';
import { evaluateCameraAtTime, evaluateObjectAtTime } from '@/lib/scene/interpolate';
import { DEMO_LOCK_GUARD_PATCH } from '@/lib/scene/patchEngine';
import {
  EaseType,
  GeometryType,
  LightType,
  OverlayPosition,
  OverlayTransition,
  OverlayVariant,
  Vec3,
  isCameraLocked,
  isEnvironmentLocked,
  isLightLocked,
  isObjectLocked,
  isOverlayLocked,
} from '@/lib/scene/schema';
import { useSceneStore } from '@/store/useSceneStore';

const GEOMETRY_OPTIONS: GeometryType[] = [
  'box',
  'sphere',
  'cylinder',
  'cone',
  'torus',
  'plane',
  'capsule',
];

const LIGHT_TYPE_OPTIONS: LightType[] = ['directional', 'point', 'spot', 'hemisphere'];

const EASE_OPTIONS: EaseType[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'];

const OVERLAY_POSITION_OPTIONS: OverlayPosition[] = [
  'top-left',
  'top-center',
  'top-right',
  'center',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

const OVERLAY_VARIANT_OPTIONS: OverlayVariant[] = ['title', 'lower-third', 'callout'];

const OVERLAY_TRANSITION_OPTIONS: OverlayTransition[] = ['fade', 'slideUp', 'none'];

const ASPECT_OPTIONS: Array<'16:9' | '9:16' | '1:1'> = ['16:9', '9:16', '1:1'];

const KEYFRAME_MATCH_EPSILON = 0.05;

function formatNum(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  return String(Number(val.toFixed(decimals)));
}

function findActiveKeyframeEase<T extends { t: number; ease?: EaseType }>(
  keyframes: readonly T[],
  t: number,
): EaseType {
  if (keyframes.length === 0) return 'easeInOut';
  const sorted = [...keyframes].sort((a, b) => a.t - b.t);
  const exact = sorted.find((k) => Math.abs(k.t - t) <= KEYFRAME_MATCH_EPSILON);
  if (exact?.ease) return exact.ease;
  let active = sorted[0];
  for (const kf of sorted) {
    if (kf.t <= t) active = kf;
    else break;
  }
  return active.ease ?? 'easeInOut';
}

interface LockBannerProps {
  locked: boolean;
  label: string;
  onToggle: () => void;
}

function LockBanner({ locked, label, onToggle }: LockBannerProps) {
  return (
    <div
      className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${
        locked
          ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
          : 'bg-emerald-500/5 border-zinc-800 text-zinc-300'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {locked ? (
          <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
        ) : (
          <Unlock className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
        )}
        <div className="min-w-0">
          <div className="text-[11px] font-medium truncate">
            {locked ? 'Layer/Entity Locked — edits blocked' : `${label} Unlocked`}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onToggle}
        className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
          locked
            ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/40 text-amber-100'
            : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-700 text-zinc-300'
        }`}
      >
        {locked ? 'Unlock' : 'Lock'}
      </button>
    </div>
  );
}

interface CompactNumberInputProps {
  value: number;
  onCommit: (next: number) => void;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

function CompactNumberInput({
  value,
  onCommit,
  step = 0.1,
  min,
  max,
  disabled = false,
  ariaLabel,
  className = '',
}: CompactNumberInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => formatNum(value));

  useEffect(() => {
    if (!focused) {
      setDraft(formatNum(value));
    }
  }, [value, focused]);

  const clampValue = (num: number): number => {
    let next = num;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    return next;
  };

  const handleCommit = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || raw.trim() === '') {
      setDraft(formatNum(value));
      return;
    }
    const clamped = clampValue(parsed);
    onCommit(clamped);
    setDraft(formatNum(clamped));
  };

  return (
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      aria-label={ariaLabel}
      value={focused ? draft : formatNum(value)}
      onFocus={(e) => {
        setFocused(true);
        setDraft(formatNum(value));
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = Number(raw);
        if (raw.trim() !== '' && Number.isFinite(parsed) && !raw.endsWith('.')) {
          onCommit(clampValue(parsed));
        }
      }}
      onBlur={() => {
        setFocused(false);
        handleCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(formatNum(value));
          setFocused(false);
          e.currentTarget.blur();
        }
      }}
      className={`w-full bg-zinc-900/90 border border-zinc-800 focus:border-cyan-500/60 rounded px-1.5 py-1 text-[11px] font-mono text-zinc-200 outline-none disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
    />
  );
}

interface CommitTextInputProps {
  value: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
  allowEmpty?: boolean;
  className?: string;
}

function CommitTextInput({
  value,
  onCommit,
  disabled = false,
  placeholder,
  allowEmpty = false,
  className = '',
}: CommitTextInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    if (!focused) {
      setDraft(value);
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (!allowEmpty && !trimmed) {
      setDraft(value);
      return;
    }
    const next = allowEmpty ? raw : trimmed;
    if (next !== value) {
      onCommit(next);
    }
  };

  return (
    <input
      type="text"
      disabled={disabled}
      placeholder={placeholder}
      value={focused ? draft : value}
      onFocus={() => {
        setFocused(true);
        setDraft(value);
      }}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (allowEmpty || next.trim().length > 0) {
          onCommit(next);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(value);
          setFocused(false);
          e.currentTarget.blur();
        }
      }}
      className={`w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1 text-xs text-zinc-200 outline-none disabled:cursor-not-allowed ${className}`}
    />
  );
}

interface Vec3InputProps {
  label: string;
  value: Vec3;
  onChange: (next: Vec3) => void;
  step?: number;
  disabled?: boolean;
}

const AXES: Array<{ label: string; colorClass: string; index: 0 | 1 | 2 }> = [
  { label: 'X', colorClass: 'text-rose-400', index: 0 },
  { label: 'Y', colorClass: 'text-emerald-400', index: 1 },
  { label: 'Z', colorClass: 'text-cyan-400', index: 2 },
];

function Vec3Input({
  label,
  value,
  onChange,
  step = 0.1,
  disabled = false,
}: Vec3InputProps) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-medium text-zinc-400">{label}</div>
      <div className="grid grid-cols-3 gap-1.5">
        {AXES.map((axis) => (
          <label key={axis.label} className="flex items-center gap-1 min-w-0">
            <span className={`text-[10px] font-mono font-semibold shrink-0 ${axis.colorClass}`}>
              {axis.label}
            </span>
            <CompactNumberInput
              value={value[axis.index]}
              step={step}
              disabled={disabled}
              ariaLabel={`${label} ${axis.label}`}
              onCommit={(num) => {
                const next: Vec3 = [...value];
                next[axis.index] = num;
                onChange(next);
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  unit?: string;
  onChange: (val: number) => void;
}

function SliderRow({
  label,
  value,
  min,
  max,
  step = 0.01,
  disabled = false,
  unit = '',
  onChange,
}: SliderRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-zinc-400">{label}</span>
        <span className="font-mono text-zinc-200">
          {formatNum(value, step >= 1 ? 0 : 2)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed"
      />
    </div>
  );
}

interface ColorRowProps {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (hex: string) => void;
}

function ColorRow({ label, value, disabled = false, onChange }: ColorRowProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] text-zinc-400">{label}</span>
      <label className="flex items-center gap-1.5 bg-zinc-900 border border-zinc-800 rounded px-1.5 py-0.5 cursor-pointer">
        <input
          type="color"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-4 w-5 bg-transparent border-0 p-0 cursor-pointer disabled:cursor-not-allowed"
        />
        <span className="text-[11px] font-mono text-zinc-300 uppercase">{value}</span>
      </label>
    </div>
  );
}

interface ToggleRowProps {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

function ToggleRow({ label, checked, disabled = false, onToggle }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] text-zinc-400">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={onToggle}
        className={`h-5 w-9 rounded-full p-0.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          checked ? 'bg-cyan-500/80' : 'bg-zinc-700'
        }`}
      >
        <div
          className={`h-4 w-4 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 pt-1">
      {children}
    </div>
  );
}

export function InspectorPanel() {
  const [copiedJson, setCopiedJson] = useState(false);

  const scene = useSceneStore((s) => s.scene);
  const shots = useSceneStore((s) => s.shots);
  const activeShotId = useSceneStore((s) => s.activeShotId);
  const activeRightTab = useSceneStore((s) => s.activeRightTab);
  const currentTime = useSceneStore((s) => s.currentTime);
  const selection = useSceneStore((s) => s.selection);
  const pastCount = useSceneStore((s) => s.past.length);
  const lastPatchResult = useSceneStore((s) => s.lastPatchResult);

  const setActiveRightTab = useSceneStore((s) => s.setActiveRightTab);
  const setCurrentTime = useSceneStore((s) => s.setCurrentTime);
  const setSelection = useSceneStore((s) => s.setSelection);
  const undo = useSceneStore((s) => s.undo);
  const renameShot = useSceneStore((s) => s.renameShot);
  const toggleCameraLock = useSceneStore((s) => s.toggleCameraLock);
  const toggleEnvironmentLock = useSceneStore((s) => s.toggleEnvironmentLock);
  const toggleEntityLock = useSceneStore((s) => s.toggleEntityLock);
  const applyScenePatch = useSceneStore((s) => s.applyScenePatch);
  const replaceSceneFromJson = useSceneStore((s) => s.replaceSceneFromJson);
  const clearLastPatchResult = useSceneStore((s) => s.clearLastPatchResult);

  const updateMeta = useSceneStore((s) => s.updateMeta);
  const updateEnvironment = useSceneStore((s) => s.updateEnvironment);
  const updateCameraTrack = useSceneStore((s) => s.updateCameraTrack);
  const upsertCameraKeyframeAt = useSceneStore((s) => s.upsertCameraKeyframeAt);
  const deleteCameraKeyframeAt = useSceneStore((s) => s.deleteCameraKeyframeAt);

  const addObject = useSceneStore((s) => s.addObject);
  const updateObjectProps = useSceneStore((s) => s.updateObjectProps);
  const upsertObjectKeyframeAt = useSceneStore((s) => s.upsertObjectKeyframeAt);
  const deleteObjectKeyframeAt = useSceneStore((s) => s.deleteObjectKeyframeAt);
  const deleteObject = useSceneStore((s) => s.deleteObject);

  const addLight = useSceneStore((s) => s.addLight);
  const updateLight = useSceneStore((s) => s.updateLight);
  const deleteLight = useSceneStore((s) => s.deleteLight);

  const addOverlay = useSceneStore((s) => s.addOverlay);
  const updateOverlay = useSceneStore((s) => s.updateOverlay);
  const deleteOverlay = useSceneStore((s) => s.deleteOverlay);

  const addBeat = useSceneStore((s) => s.addBeat);
  const updateBeat = useSceneStore((s) => s.updateBeat);
  const deleteBeat = useSceneStore((s) => s.deleteBeat);

  const formattedJson = useMemo(() => JSON.stringify(scene, null, 2), [scene]);
  const [draftJson, setDraftJson] = useState(formattedJson);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const isJsonDirty = draftJson !== formattedJson;
  const blockedCount = lastPatchResult?.blockedOps.length ?? 0;

  useEffect(() => {
    setDraftJson(formattedJson);
    setJsonError(null);
  }, [formattedJson]);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(draftJson);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handleApplyJson = () => {
    const res = replaceSceneFromJson(draftJson);
    if (!res.ok) {
      setJsonError(res.error ?? 'Invalid SceneGraph JSON.');
      return;
    }
    setJsonError(null);
  };

  const handleResetJson = () => {
    setDraftJson(formattedJson);
    setJsonError(null);
  };

  const renderInspectorBody = () => {
    if (selection?.kind === 'object') {
      const obj = scene.objects.find((o) => o.id === selection.id);
      if (!obj) {
        return <EmptySelectionMessage label="Selected object no longer exists." />;
      }
      const locked = isObjectLocked(scene.locks, obj.id);
      const evaluated = evaluateObjectAtTime(obj, currentTime);
      const activeEase = findActiveKeyframeEase(obj.keyframes, currentTime);
      const sortedKeyframes = [...obj.keyframes].sort((a, b) => a.t - b.t);

      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Layers className="h-3.5 w-3.5 text-cyan-400" />
              <span>Object</span>
              <span className="text-[10px] font-mono text-zinc-500">#{obj.id}</span>
            </div>
            <button
              type="button"
              disabled={locked}
              onClick={() => updateObjectProps(obj.id, { visible: !obj.visible })}
              title={obj.visible ? 'Hide object' : 'Show object'}
              className="p-1 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {obj.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
          </div>

          <LockBanner
            locked={locked}
            label="Object"
            onToggle={() => toggleEntityLock('objects', obj.id)}
          />

          <div className={`space-y-3 ${locked ? 'opacity-50' : ''}`}>
            <SectionTitle>Identity & Geometry</SectionTitle>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">Name</span>
                <CommitTextInput
                  disabled={locked}
                  value={obj.name}
                  onCommit={(name) => updateObjectProps(obj.id, { name })}
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">Geometry</span>
                <select
                  disabled={locked}
                  value={obj.geometry}
                  onChange={(e) =>
                    updateObjectProps(obj.id, { geometry: e.target.value as GeometryType })
                  }
                  className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1 text-xs text-zinc-200 outline-none disabled:cursor-not-allowed"
                >
                  {GEOMETRY_OPTIONS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <ToggleRow
              label="Visible"
              checked={obj.visible}
              disabled={locked}
              onToggle={() => updateObjectProps(obj.id, { visible: !obj.visible })}
            />

            <SectionTitle>Material</SectionTitle>
            <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <ColorRow
                label="Base Color"
                value={obj.color}
                disabled={locked}
                onChange={(color) => updateObjectProps(obj.id, { color })}
              />
              <ColorRow
                label="Emissive"
                value={obj.emissive}
                disabled={locked}
                onChange={(emissive) => updateObjectProps(obj.id, { emissive })}
              />
              <SliderRow
                label="Metalness"
                value={obj.metalness}
                min={0}
                max={1}
                step={0.01}
                disabled={locked}
                onChange={(metalness) => updateObjectProps(obj.id, { metalness })}
              />
              <SliderRow
                label="Roughness"
                value={obj.roughness}
                min={0}
                max={1}
                step={0.01}
                disabled={locked}
                onChange={(roughness) => updateObjectProps(obj.id, { roughness })}
              />
              <SliderRow
                label="Emissive Intensity"
                value={obj.emissiveIntensity}
                min={0}
                max={10}
                step={0.1}
                disabled={locked}
                onChange={(emissiveIntensity) =>
                  updateObjectProps(obj.id, { emissiveIntensity })
                }
              />
              <SliderRow
                label="Opacity"
                value={obj.opacity}
                min={0}
                max={1}
                step={0.01}
                disabled={locked}
                onChange={(opacity) => updateObjectProps(obj.id, { opacity })}
              />
            </div>

            <SectionTitle>Transform @ {currentTime.toFixed(2)}s</SectionTitle>
            <div className="space-y-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <Vec3Input
                label="Position"
                value={evaluated.pos}
                step={0.1}
                disabled={locked}
                onChange={(pos) => upsertObjectKeyframeAt(obj.id, currentTime, { pos })}
              />
              <Vec3Input
                label="Rotation (deg)"
                value={evaluated.rotDeg}
                step={1}
                disabled={locked}
                onChange={(rot) => upsertObjectKeyframeAt(obj.id, currentTime, { rot })}
              />
              <Vec3Input
                label="Scale"
                value={evaluated.scale}
                step={0.1}
                disabled={locked}
                onChange={(scale) => upsertObjectKeyframeAt(obj.id, currentTime, { scale })}
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <label className="flex items-center gap-2 flex-1">
                  <span className="text-[11px] text-zinc-400 shrink-0">Ease</span>
                  <select
                    disabled={locked}
                    value={activeEase}
                    onChange={(e) =>
                      upsertObjectKeyframeAt(obj.id, currentTime, {
                        ease: e.target.value as EaseType,
                      })
                    }
                    className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200 outline-none disabled:cursor-not-allowed"
                  >
                    {EASE_OPTIONS.map((ease) => (
                      <option key={ease} value={ease}>
                        {ease}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={locked}
                  onClick={() => upsertObjectKeyframeAt(obj.id, currentTime)}
                  className="px-2 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[11px] font-medium text-cyan-200 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
                >
                  + Keyframe @ t
                </button>
              </div>

              {sortedKeyframes.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {sortedKeyframes.map((kf) => (
                    <div
                      key={kf.t}
                      className="inline-flex items-center gap-1 rounded bg-zinc-950 border border-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-zinc-300"
                    >
                      <button
                        type="button"
                        onClick={() => setCurrentTime(kf.t)}
                        className="hover:text-cyan-300 cursor-pointer"
                        title={`Jump to ${kf.t.toFixed(2)}s`}
                      >
                        {kf.t.toFixed(2)}s
                      </button>
                      {sortedKeyframes.length > 1 && (
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => deleteObjectKeyframeAt(obj.id, kf.t)}
                          className="text-zinc-500 hover:text-rose-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          title="Delete keyframe"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <SectionTitle>Asset Spec</SectionTitle>
            {obj.builtAsset && (
              <button disabled={locked} className="text-xs text-cyan-400 disabled:opacity-40"
                onClick={() => updateObjectProps(obj.id, { builtAsset: undefined })}>
                Restore proxy ? {obj.builtAsset.parts.length} parts
              </button>
            )}
            <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Asset Spec</span>
                <textarea
                  rows={2}
                  disabled={locked}
                  value={obj.assetSpec ?? ''}
                  onChange={(e) => updateObjectProps(obj.id, { assetSpec: e.target.value })}
                  placeholder="Hero mesh, materials, or shader detail for production agents..."
                  className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1.5 text-xs text-zinc-200 outline-none resize-none disabled:cursor-not-allowed"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Motion Notes</span>
                <textarea
                  rows={2}
                  disabled={locked}
                  value={obj.motionNotes ?? ''}
                  onChange={(e) => updateObjectProps(obj.id, { motionNotes: e.target.value })}
                  placeholder="Secondary motion, physics, or animation notes..."
                  className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1.5 text-xs text-zinc-200 outline-none resize-none disabled:cursor-not-allowed"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={locked}
              onClick={() => deleteObject(obj.id)}
              className="w-full py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Object</span>
            </button>
          </div>
        </div>
      );
    }

    if (selection?.kind === 'light') {
      const light = scene.lights.find((l) => l.id === selection.id);
      if (!light) {
        return <EmptySelectionMessage label="Selected light no longer exists." />;
      }
      const locked = isLightLocked(scene.locks, light.id);

      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
              <span>Light</span>
              <span className="text-[10px] font-mono text-zinc-500">#{light.id}</span>
            </div>
          </div>

          <LockBanner
            locked={locked}
            label="Light"
            onToggle={() => toggleEntityLock('lights', light.id)}
          />

          <div className={`space-y-3 ${locked ? 'opacity-50' : ''}`}>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">Name</span>
                <CommitTextInput
                  disabled={locked}
                  value={light.name}
                  onCommit={(name) => updateLight(light.id, { name })}
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">Type</span>
                <select
                  disabled={locked}
                  value={light.type}
                  onChange={(e) =>
                    updateLight(light.id, { type: e.target.value as LightType })
                  }
                  className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1 text-xs text-zinc-200 outline-none disabled:cursor-not-allowed"
                >
                  {LIGHT_TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <ToggleRow
                label="Visible"
                checked={light.visible}
                disabled={locked}
                onToggle={() => updateLight(light.id, { visible: !light.visible })}
              />
              <ColorRow
                label="Color"
                value={light.color}
                disabled={locked}
                onChange={(color) => updateLight(light.id, { color })}
              />
              <SliderRow
                label="Intensity"
                value={light.intensity}
                min={0}
                max={20}
                step={0.1}
                disabled={locked}
                onChange={(intensity) => updateLight(light.id, { intensity })}
              />
              <Vec3Input
                label="Position"
                value={light.pos}
                step={0.2}
                disabled={locked}
                onChange={(pos) => updateLight(light.id, { pos })}
              />
              <ToggleRow
                label="Cast Shadow"
                checked={light.castShadow}
                disabled={locked}
                onToggle={() => updateLight(light.id, { castShadow: !light.castShadow })}
              />
            </div>

            <button
              type="button"
              disabled={locked}
              onClick={() => deleteLight(light.id)}
              className="w-full py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Light</span>
            </button>
          </div>
        </div>
      );
    }

    if (selection?.kind === 'camera') {
      const locked = isCameraLocked(scene.locks);
      const evaluated = evaluateCameraAtTime(scene.camera, currentTime);
      const activeEase = findActiveKeyframeEase(scene.camera.keyframes, currentTime);
      const sortedKeyframes = [...scene.camera.keyframes].sort((a, b) => a.t - b.t);

      return (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Camera className="h-3.5 w-3.5 text-cyan-400" />
            <span>Camera Track</span>
          </div>

          <LockBanner locked={locked} label="Camera" onToggle={toggleCameraLock} />

          <div className={`space-y-3 ${locked ? 'opacity-50' : ''}`}>
            <div className="space-y-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <SliderRow
                label="Field of View (FOV)"
                value={scene.camera.fov}
                min={15}
                max={120}
                step={1}
                unit="°"
                disabled={locked}
                onChange={(fov) => updateCameraTrack({ fov })}
              />

              <div className="space-y-1">
                <div className="text-[11px] text-zinc-400">Path Mode</div>
                <div className="grid grid-cols-2 gap-1 bg-zinc-950 p-0.5 rounded-md border border-zinc-800">
                  {(['spline', 'linear'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      disabled={locked}
                      onClick={() => updateCameraTrack({ pathMode: mode })}
                      className={`py-1 rounded text-[11px] font-medium capitalize transition-colors cursor-pointer disabled:cursor-not-allowed ${
                        scene.camera.pathMode === mode
                          ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                          : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <SectionTitle>Evaluated Pose @ {currentTime.toFixed(2)}s</SectionTitle>
            <div className="space-y-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <Vec3Input
                label="Position"
                value={evaluated.pos}
                step={0.1}
                disabled={locked}
                onChange={(pos) => upsertCameraKeyframeAt(currentTime, { pos })}
              />
              <Vec3Input
                label="Target"
                value={evaluated.target}
                step={0.1}
                disabled={locked}
                onChange={(target) => upsertCameraKeyframeAt(currentTime, { target })}
              />

              <div className="flex items-center justify-between gap-2 pt-1">
                <label className="flex items-center gap-2 flex-1">
                  <span className="text-[11px] text-zinc-400 shrink-0">Ease</span>
                  <select
                    disabled={locked}
                    value={activeEase}
                    onChange={(e) =>
                      upsertCameraKeyframeAt(currentTime, {
                        ease: e.target.value as EaseType,
                      })
                    }
                    className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200 outline-none disabled:cursor-not-allowed"
                  >
                    {EASE_OPTIONS.map((ease) => (
                      <option key={ease} value={ease}>
                        {ease}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={locked}
                  onClick={() => upsertCameraKeyframeAt(currentTime)}
                  className="px-2 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[11px] font-medium text-cyan-200 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
                >
                  + Keyframe @ t
                </button>
              </div>
            </div>

            <SectionTitle>Keyframes ({sortedKeyframes.length})</SectionTitle>
            <div className="flex flex-wrap gap-1.5">
              {sortedKeyframes.map((kf) => {
                const isNear = Math.abs(kf.t - currentTime) <= KEYFRAME_MATCH_EPSILON;
                return (
                  <div
                    key={kf.t}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-mono ${
                      isNear
                        ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setCurrentTime(kf.t)}
                      className="hover:text-cyan-300 cursor-pointer"
                      title={`Jump to ${kf.t.toFixed(2)}s`}
                    >
                      {kf.t.toFixed(2)}s
                    </button>
                    {sortedKeyframes.length > 1 && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => deleteCameraKeyframeAt(kf.t)}
                        className="text-zinc-500 hover:text-rose-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        title="Delete camera keyframe"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      );
    }

    if (selection?.kind === 'cameraTarget') {
      const locked = isCameraLocked(scene.locks);
      const evaluated = evaluateCameraAtTime(scene.camera, currentTime);
      const sortedKeyframes = [...scene.camera.keyframes].sort((a, b) => a.t - b.t);

      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Crosshair className="h-3.5 w-3.5 text-emerald-400" />
              <span>Camera Target</span>
            </div>
            <button
              type="button"
              onClick={() => setSelection({ kind: 'camera' })}
              className="px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] text-cyan-300 cursor-pointer"
            >
              View Camera Track
            </button>
          </div>

          <LockBanner locked={locked} label="Camera" onToggle={toggleCameraLock} />

          <div className={`space-y-3 ${locked ? 'opacity-50' : ''}`}>
            <SectionTitle>Target Pose @ {currentTime.toFixed(2)}s</SectionTitle>
            <div className="space-y-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <Vec3Input
                label="Target XYZ"
                value={evaluated.target}
                step={0.1}
                disabled={locked}
                onChange={(target) => upsertCameraKeyframeAt(currentTime, { target })}
              />

              <button
                type="button"
                disabled={locked}
                onClick={() => upsertCameraKeyframeAt(currentTime)}
                className="w-full py-1.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[11px] font-medium text-cyan-200 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                + Keyframe Target @ {currentTime.toFixed(2)}s
              </button>
            </div>

            <SectionTitle>Camera Keyframes ({sortedKeyframes.length})</SectionTitle>
            <div className="flex flex-wrap gap-1.5">
              {sortedKeyframes.map((kf) => (
                <button
                  key={kf.t}
                  type="button"
                  onClick={() => setCurrentTime(kf.t)}
                  className="rounded-md border border-zinc-800 bg-zinc-900 hover:border-cyan-500/40 px-2 py-0.5 text-[11px] font-mono text-zinc-300 hover:text-cyan-200 cursor-pointer"
                >
                  {kf.t.toFixed(2)}s
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (selection?.kind === 'environment') {
      const env = scene.environment;
      const locked = isEnvironmentLocked(scene.locks);

      return (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Globe className="h-3.5 w-3.5 text-emerald-400" />
            <span>Environment</span>
          </div>

          <LockBanner
            locked={locked}
            label="Environment"
            onToggle={toggleEnvironmentLock}
          />

          <div className={`space-y-3 ${locked ? 'opacity-50' : ''}`}>
            <SectionTitle>Backdrop & Ambient</SectionTitle>
            <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <ColorRow
                label="Background"
                value={env.background}
                disabled={locked}
                onChange={(background) => updateEnvironment({ background })}
              />
              <ColorRow
                label="Ambient Color"
                value={env.ambientColor}
                disabled={locked}
                onChange={(ambientColor) => updateEnvironment({ ambientColor })}
              />
              <SliderRow
                label="Ambient Intensity"
                value={env.ambientIntensity}
                min={0}
                max={5}
                step={0.05}
                disabled={locked}
                onChange={(ambientIntensity) => updateEnvironment({ ambientIntensity })}
              />
              <ToggleRow
                label="Grid Visible"
                checked={env.gridVisible}
                disabled={locked}
                onToggle={() => updateEnvironment({ gridVisible: !env.gridVisible })}
              />
            </div>

            <SectionTitle>Floor</SectionTitle>
            <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <ToggleRow
                label="Floor Enabled"
                checked={env.floor.enabled}
                disabled={locked}
                onToggle={() =>
                  updateEnvironment({ floor: { enabled: !env.floor.enabled } })
                }
              />
              <ColorRow
                label="Floor Color"
                value={env.floor.color}
                disabled={locked}
                onChange={(color) => updateEnvironment({ floor: { color } })}
              />
              <SliderRow
                label="Floor Roughness"
                value={env.floor.roughness}
                min={0}
                max={1}
                step={0.01}
                disabled={locked}
                onChange={(roughness) => updateEnvironment({ floor: { roughness } })}
              />
            </div>

            <SectionTitle>Fog</SectionTitle>
            <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <ToggleRow
                label="Fog Enabled"
                checked={env.fog.enabled}
                disabled={locked}
                onToggle={() =>
                  updateEnvironment({ fog: { enabled: !env.fog.enabled } })
                }
              />
              <ColorRow
                label="Fog Color"
                value={env.fog.color}
                disabled={locked}
                onChange={(color) => updateEnvironment({ fog: { color } })}
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Near</span>
                  <CompactNumberInput
                    value={env.fog.near}
                    min={0}
                    step={0.5}
                    disabled={locked}
                    onCommit={(near) => updateEnvironment({ fog: { near } })}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Far</span>
                  <CompactNumberInput
                    value={env.fog.far}
                    min={1}
                    step={0.5}
                    disabled={locked}
                    onCommit={(far) => updateEnvironment({ fog: { far } })}
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (selection?.kind === 'overlay') {
      const overlay = scene.overlays.find((o) => o.id === selection.id);
      if (!overlay) {
        return <EmptySelectionMessage label="Selected overlay no longer exists." />;
      }
      const locked = isOverlayLocked(scene.locks, overlay.id);

      return (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Type className="h-3.5 w-3.5 text-violet-400" />
            <span>Overlay</span>
            <span className="text-[10px] font-mono text-zinc-500">#{overlay.id}</span>
          </div>

          <LockBanner
            locked={locked}
            label="Overlay"
            onToggle={() => toggleEntityLock('overlays', overlay.id)}
          />

          <div className={`space-y-3 ${locked ? 'opacity-50' : ''}`}>
            <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Text</span>
                <input
                  type="text"
                  disabled={locked}
                  value={overlay.text}
                  onChange={(e) => updateOverlay(overlay.id, { text: e.target.value })}
                  className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1 text-xs text-zinc-200 outline-none disabled:cursor-not-allowed"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Subtitle</span>
                <input
                  type="text"
                  disabled={locked}
                  value={overlay.subtitle ?? ''}
                  onChange={(e) => updateOverlay(overlay.id, { subtitle: e.target.value })}
                  placeholder="Optional subtitle"
                  className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1 text-xs text-zinc-200 outline-none disabled:cursor-not-allowed"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Start (s)</span>
                  <CompactNumberInput
                    value={overlay.start}
                    min={0}
                    max={scene.meta.duration}
                    step={0.1}
                    disabled={locked}
                    onCommit={(start) => updateOverlay(overlay.id, { start })}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">End (s)</span>
                  <CompactNumberInput
                    value={overlay.end}
                    min={0}
                    max={scene.meta.duration}
                    step={0.1}
                    disabled={locked}
                    onCommit={(end) => updateOverlay(overlay.id, { end })}
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Position</span>
                  <select
                    disabled={locked}
                    value={overlay.position}
                    onChange={(e) =>
                      updateOverlay(overlay.id, {
                        position: e.target.value as OverlayPosition,
                      })
                    }
                    className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200 outline-none disabled:cursor-not-allowed"
                  >
                    {OVERLAY_POSITION_OPTIONS.map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Variant</span>
                  <select
                    disabled={locked}
                    value={overlay.variant}
                    onChange={(e) =>
                      updateOverlay(overlay.id, {
                        variant: e.target.value as OverlayVariant,
                      })
                    }
                    className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200 outline-none disabled:cursor-not-allowed"
                  >
                    {OVERLAY_VARIANT_OPTIONS.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <ColorRow
                label="Text Color"
                value={overlay.color}
                disabled={locked}
                onChange={(color) => updateOverlay(overlay.id, { color })}
              />

              <SliderRow
                label="Background Opacity"
                value={overlay.bgOpacity}
                min={0}
                max={1}
                step={0.05}
                disabled={locked}
                onChange={(bgOpacity) => updateOverlay(overlay.id, { bgOpacity })}
              />

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Transition</span>
                <select
                  disabled={locked}
                  value={overlay.transition}
                  onChange={(e) =>
                    updateOverlay(overlay.id, {
                      transition: e.target.value as OverlayTransition,
                    })
                  }
                  className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200 outline-none disabled:cursor-not-allowed"
                >
                  {OVERLAY_TRANSITION_OPTIONS.map((tr) => (
                    <option key={tr} value={tr}>
                      {tr}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <button
              type="button"
              disabled={locked}
              onClick={() => deleteOverlay(overlay.id)}
              className="w-full py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Overlay</span>
            </button>
          </div>
        </div>
      );
    }

    if (selection?.kind === 'beat') {
      const beat = scene.beats.find((b) => b.id === selection.id);
      if (!beat) {
        return <EmptySelectionMessage label="Selected beat marker no longer exists." />;
      }

      return (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Flag className="h-3.5 w-3.5 text-emerald-400" />
            <span>Beat Marker</span>
            <span className="text-[10px] font-mono text-zinc-500">#{beat.id}</span>
          </div>

          <div className="space-y-2.5 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Label</span>
              <CommitTextInput
                value={beat.label}
                onCommit={(label) => updateBeat(beat.id, { label })}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Time (t)</span>
              <CompactNumberInput
                value={beat.t}
                min={0}
                max={scene.meta.duration}
                step={0.1}
                onCommit={(t) => updateBeat(beat.id, { t })}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Notes</span>
              <textarea
                rows={3}
                value={beat.notes ?? ''}
                onChange={(e) => updateBeat(beat.id, { notes: e.target.value })}
                placeholder="Director notes for this story beat..."
                className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1.5 text-xs text-zinc-200 outline-none resize-none"
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => deleteBeat(beat.id)}
            className="w-full py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete Beat</span>
          </button>
        </div>
      );
    }

    // Scene Overview (selection === null)
    const activeShot = shots.find((s) => s.id === activeShotId);

    return (
      <div className="space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
          <Film className="h-3.5 w-3.5 text-cyan-400" />
          <span>Scene Overview</span>
        </div>

        <SectionTitle>Scene Meta</SectionTitle>
        <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
          {activeShot && (
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Active Shot Name</span>
              <CommitTextInput
                value={activeShot.name}
                onCommit={(name) => renameShot(activeShot.id, name)}
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Scene Title</span>
            <CommitTextInput
              value={scene.meta.title}
              onCommit={(title) => updateMeta({ title })}
            />
          </label>

          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">Duration (s)</span>
              <CompactNumberInput
                value={scene.meta.duration}
                min={1}
                max={60}
                step={0.5}
                onCommit={(duration) => updateMeta({ duration })}
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">FPS</span>
              <CompactNumberInput
                value={scene.meta.fps}
                min={12}
                max={60}
                step={1}
                onCommit={(fps) => updateMeta({ fps: Math.round(fps) })}
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">Aspect</span>
              <select
                value={scene.meta.aspect}
                onChange={(e) =>
                  updateMeta({ aspect: e.target.value as '16:9' | '9:16' | '1:1' })
                }
                className="w-full bg-zinc-900 border border-zinc-800 rounded px-1.5 py-1 text-[11px] text-zinc-200 outline-none"
              >
                {ASPECT_OPTIONS.map((aspect) => (
                  <option key={aspect} value={aspect}>
                    {aspect}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <SectionTitle>Shot Spec (Codex / Astra / Ada)</SectionTitle>
        <div className="space-y-2 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5">
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Shot Goal</span>
            <textarea
              rows={2}
              value={scene.meta.shotGoal ?? ''}
              onChange={(e) => updateMeta({ shotGoal: e.target.value })}
              placeholder="Narrative purpose and camera payoff for this shot..."
              className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1.5 text-xs text-zinc-200 outline-none resize-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Style Spec</span>
            <textarea
              rows={2}
              value={scene.meta.styleSpec ?? ''}
              onChange={(e) => updateMeta({ styleSpec: e.target.value })}
              placeholder="Lighting mood, lens character, shader references..."
              className="w-full bg-zinc-900 border border-zinc-800 focus:border-cyan-500/60 rounded px-2 py-1.5 text-xs text-zinc-200 outline-none resize-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">Audio / VO Cue</span>
              <CommitTextInput
                allowEmpty
                value={scene.meta.audioCue ?? ''}
                placeholder="SFX / VO cue"
                onCommit={(audioCue) => updateMeta({ audioCue })}
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-zinc-400">Transition</span>
              <select
                value={scene.meta.transition ?? 'cut'}
                onChange={(e) =>
                  updateMeta({ transition: e.target.value as 'cut' | 'fade' })
                }
                className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200 outline-none"
              >
                <option value="cut">cut</option>
                <option value="fade">fade</option>
              </select>
            </label>
          </div>
        </div>

        <SectionTitle>Live Lock Summary</SectionTitle>
        <div className="space-y-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/80 p-2.5 text-[11px]">
          <LockSummaryRow
            label="Camera"
            locked={scene.locks.camera}
            detail={scene.locks.camera ? 'Locked' : 'Unlocked'}
            onSelect={() => setSelection({ kind: 'camera' })}
          />
          <LockSummaryRow
            label="Environment"
            locked={scene.locks.environment}
            detail={scene.locks.environment ? 'Locked' : 'Unlocked'}
            onSelect={() => setSelection({ kind: 'environment' })}
          />
          <LockSummaryRow
            label="Lights"
            locked={scene.locks.lights.all || scene.locks.lights.ids.length > 0}
            detail={
              scene.locks.lights.all
                ? 'All locked'
                : scene.locks.lights.ids.length > 0
                  ? `${scene.locks.lights.ids.length} locked (${scene.locks.lights.ids.join(', ')})`
                  : 'All unlocked'
            }
          />
          <LockSummaryRow
            label="Objects"
            locked={scene.locks.objects.all || scene.locks.objects.ids.length > 0}
            detail={
              scene.locks.objects.all
                ? 'All locked'
                : scene.locks.objects.ids.length > 0
                  ? `${scene.locks.objects.ids.length} locked (${scene.locks.objects.ids.join(', ')})`
                  : 'All unlocked'
            }
          />
          <LockSummaryRow
            label="Overlays"
            locked={scene.locks.overlays.all || scene.locks.overlays.ids.length > 0}
            detail={
              scene.locks.overlays.all
                ? 'All locked'
                : scene.locks.overlays.ids.length > 0
                  ? `${scene.locks.overlays.ids.length} locked (${scene.locks.overlays.ids.join(', ')})`
                  : 'All unlocked'
            }
          />
        </div>
      </div>
    );
  };

  return (
    <aside className="w-[336px] shrink-0 bg-[#101015] border-l border-zinc-800 flex flex-col overflow-hidden select-none">
      {/* Top Tabs */}
      <div className="h-10 shrink-0 border-b border-zinc-800 px-2 flex items-center gap-1 bg-[#0d0d12]">
        <button
          type="button"
          onClick={() => setActiveRightTab('inspector')}
          className={`relative h-full px-3 text-xs font-medium transition-colors cursor-pointer ${
            activeRightTab === 'inspector'
              ? 'text-zinc-100'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Inspector
          {activeRightTab === 'inspector' && (
            <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-cyan-400" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveRightTab('agents')}
          className={`relative h-full px-3 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
            activeRightTab === 'agents'
              ? 'text-zinc-100'
              : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Sparkles className="h-3 w-3 text-cyan-400" />
          <span>AI Agents</span>
          {activeRightTab === 'agents' && (
            <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-cyan-400" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveRightTab('ir')}
          className={`relative h-full px-3 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
            activeRightTab === 'ir' ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <span>Scene IR</span>
          {(blockedCount > 0 || isJsonDirty) && (
            <span
              title={isJsonDirty ? 'Unsaved JSON edits' : `${blockedCount} blocked patch ops`}
              className={`h-1.5 w-1.5 rounded-full ${isJsonDirty ? 'bg-cyan-400' : 'bg-amber-400'}`}
            />
          )}
          {activeRightTab === 'ir' && (
            <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-cyan-400" />
          )}
        </button>
      </div>

      {activeRightTab === 'inspector' ? (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Quick-add bar */}
          <div className="shrink-0 px-3 py-2 border-b border-zinc-800/80 flex items-center gap-1.5 flex-wrap bg-zinc-950/40">
            <QuickAddPill label="Object" onClick={() => addObject()} />
            <QuickAddPill label="Light" onClick={() => addLight()} />
            <QuickAddPill label="Overlay" onClick={() => addOverlay()} />
            <QuickAddPill label="Beat" onClick={() => addBeat()} />
          </div>

          {/* Scrollable editor */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3">{renderInspectorBody()}</div>
        </div>
      ) : activeRightTab === 'agents' ? (
        <AgentsPanel />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {/* Lock Guard Live Test Card */}
          <div className="rounded-lg border border-cyan-500/30 bg-gradient-to-b from-cyan-500/10 to-zinc-900/60 p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-200">
              <ShieldAlert className="h-4 w-4 text-cyan-400 shrink-0" />
              <span>Lock Guard Live Test</span>
            </div>
            <p className="text-[11px] leading-relaxed text-zinc-300">
              Runs a demo patch that orbits the camera while attempting to recolor{' '}
              <code className="font-mono text-cyan-300">hero_monolith</code> and boost{' '}
              <code className="font-mono text-cyan-300">key</code> light intensity.
            </p>
            <button
              type="button"
              onClick={() => applyScenePatch(DEMO_LOCK_GUARD_PATCH)}
              className="w-full py-1.5 px-3 rounded-md bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/45 text-xs font-medium text-cyan-100 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-cyan-300" />
              <span>Test Lock Guard Patch</span>
            </button>
          </div>

          {/* Patch Result Summary Card */}
          {lastPatchResult && (
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-medium text-zinc-200 leading-snug">
                  {lastPatchResult.summary}
                </div>
                <button
                  type="button"
                  onClick={clearLastPatchResult}
                  className="text-zinc-500 hover:text-zinc-300 cursor-pointer shrink-0"
                  title="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {lastPatchResult.appliedOps.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Applied Ops ({lastPatchResult.appliedOps.length})</span>
                  </div>
                  <ul className="space-y-0.5 pl-4 text-[11px] text-emerald-200/90 list-disc">
                    {lastPatchResult.appliedOps.map((rec, idx) => (
                      <li key={idx}>{rec.label}</li>
                    ))}
                  </ul>
                </div>
              )}

              {lastPatchResult.blockedOps.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Blocked by Lock ({lastPatchResult.blockedOps.length})</span>
                  </div>
                  <ul className="space-y-1 text-[11px] text-amber-200/90">
                    {lastPatchResult.blockedOps.map((rec, idx) => (
                      <li
                        key={idx}
                        className="rounded bg-amber-500/10 border border-amber-500/25 px-2 py-1"
                      >
                        <div className="font-mono text-[10px] text-amber-300">
                          {rec.target ?? 'target'}
                        </div>
                        <div className="text-[11px]">{rec.reason ?? rec.label}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {lastPatchResult.errors.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-rose-400">
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Errors ({lastPatchResult.errors.length})</span>
                  </div>
                  <ul className="space-y-0.5 pl-4 text-[11px] text-rose-300 list-disc">
                    {lastPatchResult.errors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={pastCount === 0 || lastPatchResult.appliedOps.length === 0}
                  onClick={undo}
                  className="flex-1 py-1 px-2 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-medium text-zinc-200 flex items-center justify-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Undo2 className="h-3 w-3" />
                  <span>Undo Patch</span>
                </button>
                <button
                  type="button"
                  onClick={clearLastPatchResult}
                  className="py-1 px-2.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Live-Editable Scene IR JSON Editor */}
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/90 overflow-hidden flex flex-col">
            <div className="px-2.5 py-1.5 border-b border-zinc-800 flex items-center justify-between gap-2 bg-zinc-900/60">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] font-mono text-zinc-400 truncate">
                  SceneGraph IR v{scene.schemaVersion}
                </span>
                {isJsonDirty && (
                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-[9px] font-mono text-cyan-300 shrink-0">
                    modified
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={!isJsonDirty && !jsonError}
                  onClick={handleResetJson}
                  title="Reset draft JSON to current scene"
                  className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[10px] text-zinc-300 flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[10px] text-zinc-200 flex items-center gap-1 transition-colors cursor-pointer"
                >
                  {copiedJson ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span className="text-emerald-300">Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy JSON</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <textarea
              value={draftJson}
              onChange={(e) => {
                setDraftJson(e.target.value);
                if (jsonError) setJsonError(null);
              }}
              spellCheck={false}
              aria-label="Live SceneGraph JSON editor"
              className="w-full h-[360px] p-2.5 bg-transparent text-[10px] leading-relaxed font-mono text-zinc-200 outline-none resize-y select-text"
            />

            {jsonError && (
              <div className="px-2.5 py-2 border-t border-rose-500/35 bg-rose-500/10 text-[11px] text-rose-200 flex items-start gap-1.5">
                <XCircle className="h-3.5 w-3.5 text-rose-400 shrink-0 mt-0.5" />
                <span className="break-words leading-snug">{jsonError}</span>
              </div>
            )}

            <div className="px-2.5 py-2 border-t border-zinc-800 bg-zinc-900/50 flex items-center justify-between gap-2">
              <span className="text-[10px] text-zinc-500">
                Validated via Zod before commit
              </span>
              <button
                type="button"
                disabled={!isJsonDirty}
                onClick={handleApplyJson}
                className="px-3 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/45 text-[11px] font-medium text-cyan-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                Apply JSON
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

function QuickAddPill({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="px-2 py-1 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-cyan-500/40 text-[11px] font-medium text-zinc-300 hover:text-cyan-200 inline-flex items-center gap-1 transition-colors cursor-pointer"
    >
      <Plus className="h-3 w-3 text-cyan-400" />
      <span>{label}</span>
    </button>
  );
}

function LockSummaryRow({
  label,
  locked,
  detail,
  onSelect,
}: {
  label: string;
  locked: boolean;
  detail: string;
  onSelect?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-0.5">
      <div className="flex items-center gap-1.5">
        {locked ? (
          <Lock className="h-3 w-3 text-amber-400 shrink-0" />
        ) : (
          <Unlock className="h-3 w-3 text-emerald-400 shrink-0" />
        )}
        {onSelect ? (
          <button
            type="button"
            onClick={onSelect}
            className="text-zinc-200 hover:text-cyan-300 font-medium cursor-pointer"
          >
            {label}
          </button>
        ) : (
          <span className="text-zinc-200 font-medium">{label}</span>
        )}
      </div>
      <span
        className={`truncate text-right ${
          locked ? 'text-amber-300' : 'text-zinc-400'
        }`}
        title={detail}
      >
        {detail}
      </span>
    </div>
  );
}

function EmptySelectionMessage({ label }: { label: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3 text-xs text-zinc-400">
      {label}
    </div>
  );
}

export default InspectorPanel;
