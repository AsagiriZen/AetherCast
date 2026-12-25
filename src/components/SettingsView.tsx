import { useEffect, useState } from 'react';
import {
  ArrowLeft, Cpu, Database, Download, HardDrive, Keyboard, Palette, Play, RefreshCw, Trash2, Upload
} from 'lucide-react';
import type { AppSurfaceMeta, AppThemeMeta } from '../themes';
import ThemePicker from './ThemePicker';
import SfxLibraryPanel from './SfxLibraryPanel';
import { playSfxPreview, type SfxKind } from '../audio/sfxEngine';
import type {
  AiSettings,
  AmbientSoundscapeId,
  AppSettings,
  CustomFontRecord,
  DisplaySettings,
  ModelEntry,
  ReaderFlow,
  VoiceSettings,
  WorkerModelStatus
} from '../types';
import { clearAllAudioCache, getStorageStats, type BackupScope } from '../db';
import { AMBIENT_OPTIONS } from '../audio/ambientEngine';
import { KNOWN_GEMINI_TTS_PRESETS } from '../ai/geminiModels';
import {
  GEMINI_VOICE_POOL,
  KOKORO_DEFAULT_VOICES,
  PHONON_DEFAULT_VOICES
} from '../audio/audioUtils';
import {
  GEMINI_USAGE_EVENT,
  getEstimatedDailyCap,
  getGeminiTtsUsage,
  parseGeminiKeyList,
  resetGeminiTtsUsage,
  type GeminiTtsDailyUsage
} from '../audio/geminiUsage';

interface SettingsViewProps {
  onBack: () => void;
  onOpenShortcuts: () => void;
  aiSettings: AiSettings;
  setAiSettings: (updater: (s: AiSettings) => AiSettings) => void;
  voiceSettings: VoiceSettings;
  setVoiceSettings: (updater: (v: VoiceSettings) => VoiceSettings) => void;
  displaySettings: DisplaySettings;
  setDisplaySettings: (updater: (d: DisplaySettings) => DisplaySettings) => void;
  appSettings: AppSettings;
  setAppSettings: (updater: (s: AppSettings) => AppSettings) => void;
  onSelectAppTheme: (theme: AppThemeMeta) => void;
  onSelectSurface: (surface: AppSurfaceMeta) => void;
  onSelectAccent: (hex: string) => void;
  geminiTextPool: ModelEntry[];
  geminiTtsPool: ModelEntry[];
  scanningModels: boolean;
  onScanGeminiModels: () => void;
  workerStatus: WorkerModelStatus;
  workerStatuses: Record<'phonon' | 'kokoro', WorkerModelStatus>;
  cachedLocalModels: { phonon: boolean; kokoro: boolean };
  onPreloadLocalModel: (engine: 'phonon' | 'kokoro') => void;
  onExportBackup: (scope?: BackupScope, gzip?: boolean) => void;
  onImportBackup: (file: File) => void;
  customFonts?: CustomFontRecord[];
  onImportFont?: (file: File) => void;
  onDeleteFont?: (id: string) => void;
  onAudioCacheChanged?: () => void;
  isOnline?: boolean;
  onShowToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function SettingsView({
  onBack,
  onOpenShortcuts,
  aiSettings,
  setAiSettings,
  voiceSettings,
  setVoiceSettings,
  displaySettings,
  setDisplaySettings,
  appSettings,
  setAppSettings,
  onSelectAppTheme,
  onSelectSurface,
  onSelectAccent,
  geminiTextPool,
  geminiTtsPool,
  scanningModels,
  onScanGeminiModels,
  workerStatus,
  workerStatuses,
  cachedLocalModels,
  onPreloadLocalModel,
  onExportBackup,
  onImportBackup,
  customFonts = [],
  onImportFont,
  onDeleteFont,
  onAudioCacheChanged,
  isOnline = true,
  onShowToast
}: SettingsViewProps) {
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getStorageStats>> | null>(null);
  const [ttsUsage, setTtsUsage] = useState<GeminiTtsDailyUsage>(() => getGeminiTtsUsage());
  const [backupScope, setBackupScope] = useState<BackupScope>('all');
  const [backupGzip, setBackupGzip] = useState(true);

  const refreshStats = () => {
    getStorageStats().then(setStats).catch(() => {});
    setTtsUsage(getGeminiTtsUsage());
  };

  useEffect(() => {
    refreshStats();
    const onUsageUpdate = (e: Event) => {
      const detail = (e as CustomEvent<GeminiTtsDailyUsage>).detail;
      setTtsUsage(detail || getGeminiTtsUsage());
    };
    window.addEventListener(GEMINI_USAGE_EVENT, onUsageUpdate);
    return () => window.removeEventListener(GEMINI_USAGE_EVENT, onUsageUpdate);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)] overflow-x-hidden">
      <header className="sticky top-0 z-30 min-h-[3.75rem] pt-[env(safe-area-inset-top)] px-3 sm:px-6 ar-header flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button onClick={onBack} aria-label="Back" className="p-2 rounded-xl hover:bg-[var(--chip-hover)] transition">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-base sm:text-lg font-semibold tracking-tight">Settings</h1>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
              isOnline
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
            }`}
          >
            {isOnline ? 'Online' : 'Offline Mode'}
          </span>
        </div>
        <button
          onClick={onOpenShortcuts}
          className="px-3 py-1.5 rounded-xl ar-pill text-xs font-medium flex items-center gap-1.5"
        >
          <Keyboard className="w-3.5 h-3.5" /> Shortcuts (?)
        </button>
      </header>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-24 text-sm">
        {/* Appearance & App Themes Gallery */}
        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider mb-3 flex items-center gap-1.5" style={{ color: 'var(--accent)' }}>
            <Palette className="w-3.5 h-3.5" /> Appearance &amp; Themes
          </h2>
          <div className="p-4 sm:p-5 rounded-2xl ar-surface space-y-3">
            <p className="text-xs text-[var(--text-muted)]">
              Mix any <strong>Surface Mode</strong> (Light, Warm, Soft, Dark, OLED) with any <strong>Accent Color</strong> (or custom hex), or tap a quick preset.
            </p>
            <ThemePicker
              value={appSettings.appTheme || 'obsidian'}
              surfaceMode={appSettings.appSurfaceMode}
              accentColor={appSettings.appAccentColor}
              onChange={(t) => onSelectAppTheme(t)}
              onSelectSurface={(s) => onSelectSurface(s)}
              onSelectAccent={(hex) => onSelectAccent(hex)}
            />
          </div>
        </section>

        {/* Reader Layout Mode */}
        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--accent)' }}>
            Reader Layout Mode
          </h2>
          <div className="p-4 sm:p-5 rounded-2xl ar-surface space-y-3">
            <p className="text-xs text-white/60 mb-2">
              Choose the clean two-page laptop book spread or the continuous infinite scroll canvas. You can also press <kbd className="px-1 py-0.5 rounded bg-black/40 font-mono">L</kbd> while reading.
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'auto', title: 'Auto', sub: 'Spread on desktop' },
                  { id: 'paged', title: 'Book Spread', sub: '2-page paginated' },
                  { id: 'scrolled', title: 'Infinite Scroll', sub: 'Vertical continuous' }
                ] as Array<{ id: ReaderFlow; title: string; sub: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => setDisplaySettings((d) => ({ ...d, flow: opt.id }))}
                  className={`p-3 rounded-xl border text-left transition ${
                    displaySettings.flow === opt.id
                      ? 'border-[#F07178] bg-[#F07178]/15 text-white'
                      : 'border-white/10 bg-[#212121] text-white/75 hover:bg-white/5'
                  }`}
                >
                  <p className="font-semibold text-xs">{opt.title}</p>
                  <p className="text-[10px] text-white/50 mt-0.5">{opt.sub}</p>
                </button>
              ))}
            </div>

            {/* Ambient Background Soundscapes */}
            <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-white/85">Ambient Scene Soundscapes (Free)</span>
                <input
                  type="checkbox"
                  aria-label="Enable ambient soundscapes"
                  checked={!!voiceSettings.ambientEnabled}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientEnabled: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  aria-label="Ambient soundscape mode"
                  value={voiceSettings.ambientMode || 'auto'}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientMode: e.target.value as AmbientSoundscapeId }))}
                  className="px-2.5 py-1.5 rounded bg-[#2B2B2B] border border-white/10 text-xs outline-none"
                >
                  {AMBIENT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-white/55">Vol</span>
                  <input
                    type="range"
                    min={0.02}
                    max={0.45}
                    step={0.02}
                    value={voiceSettings.ambientVolume ?? 0.34}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientVolume: Number(e.target.value) }))}
                    className="flex-1 accent-[#F07178]"
                  />
                  <span className="font-mono text-[10px] w-7">{Math.round((voiceSettings.ambientVolume ?? 0.34) * 100)}%</span>
                </label>
              </div>
            </div>

            {/* Interactive SFX Library & Sound Tester */}
            <SfxLibraryPanel
              kwangStyle={voiceSettings.kwangStyle || 'metal_hit'}
              onSelectKwangStyle={(style) => setVoiceSettings((v) => ({ ...v, kwangStyle: style }))}
            />
          </div>
        </section>

        {/* Full-Cast Voice Engine (TTS) */}
        <section>
          <h2 className="text-xs font-semibold text-[#F07178] uppercase tracking-wider mb-3 flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5" /> Full-Cast Voice Engine (TTS)
          </h2>
          <div className="p-4 rounded-xl bg-[#2B2B2B] space-y-3.5">
            <label className="block">
              <span className="text-xs text-white/60">Active Voice Engine</span>
              <select
                value={voiceSettings.engine}
                onChange={(e) => setVoiceSettings((v) => ({ ...v, engine: e.target.value as VoiceSettings['engine'] }))}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#212121] border border-white/10 text-sm outline-none"
              >
                <option value="gemini_tts">1. Gemini Flash Native AI TTS (Most Realistic • 30 Voices)</option>
                <option value="phonon">2. Phonon 31M (Local, ~64 MB, Zero-Latency 24 kHz)</option>
                <option value="kokoro">3. Kokoro-82M (Local Neural Web Worker, ~86 MB)</option>
                <option value="edge">4. Custom Edge TTS Proxy (300+ Voices)</option>
                <option value="orpheus">5. Groq Orpheus TTS (Expressive BYOK • 6 Voices)</option>
                <option value="webspeech">6. Enhanced Browser Web Speech API (Instant Fallback)</option>
              </select>
            </label>

            {/* Gemini TTS Model Selector, Quick Hard-Lock Buttons & Legacy 2.5 Control */}
            {voiceSettings.engine === 'gemini_tts' && (
              <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#93C5FD]">Gemini TTS Model (Hard Lock)</span>
                  <button
                    onClick={onScanGeminiModels}
                    disabled={scanningModels}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 flex items-center gap-1 text-[11px]"
                  >
                    <RefreshCw className={`w-3 h-3 ${scanningModels ? 'animate-spin' : ''}`} />
                    {scanningModels ? 'Scanning...' : 'Scan Models'}
                  </button>
                </div>

                {/* 1-click quick locks */}
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: 'Auto (3.x)', model: '', lock: false },
                    { label: 'Lock 3.8 Lite', model: 'gemini-3.8-flash-lite-tts', lock: true },
                    { label: 'Lock 3.8 Flash', model: 'gemini-3.8-flash-tts', lock: true }
                  ].map((preset) => {
                    const active =
                      (voiceSettings.geminiTtsModel || '') === preset.model &&
                      !!voiceSettings.geminiTtsLockModel === preset.lock;
                    return (
                      <button
                        key={preset.label}
                        onClick={() =>
                          setVoiceSettings((v) => ({
                            ...v,
                            geminiTtsModel: preset.model,
                            geminiTtsLockModel: preset.lock,
                            geminiTtsAllow25Fallback: false
                          }))
                        }
                        className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                          active
                            ? 'bg-[#F07178] border-[#F07178] text-white'
                            : 'bg-[#2B2B2B] border-white/10 text-white/75 hover:bg-white/10'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {(() => {
                  const merged = new Map<string, string>();
                  for (const m of geminiTtsPool) {
                    merged.set(m.id, `${m.id}${m.retiringNote ? ` (${m.retiringNote})` : m.tierLabel ? ` · ${m.tierLabel}` : ''}`);
                  }
                  for (const p of KNOWN_GEMINI_TTS_PRESETS) {
                    if (!merged.has(p.id)) merged.set(p.id, `${p.id} — ${p.label.replace(/^Gemini [\d.]+ /, '')}`);
                  }
                  const options = Array.from(merged.entries());
                  const isCustom =
                    !!voiceSettings.geminiTtsModel &&
                    !merged.has(voiceSettings.geminiTtsModel);
                  return (
                    <>
                      <select
                        aria-label="Preferred Gemini TTS model"
                        value={isCustom ? '__custom__' : voiceSettings.geminiTtsModel || ''}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') return;
                          setVoiceSettings((v) => ({ ...v, geminiTtsModel: e.target.value }));
                        }}
                        className="w-full px-2.5 py-2 rounded-lg bg-[#2B2B2B] border border-white/10 text-xs outline-none font-mono"
                      >
                        <option value="">Auto (Best 3.x Flash-Lite → Flash, skips 2.5)</option>
                        {options.map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                        {isCustom && (
                          <option value="__custom__">Custom: {voiceSettings.geminiTtsModel}</option>
                        )}
                      </select>

                      <input
                        value={voiceSettings.geminiTtsModel || ''}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, geminiTtsModel: e.target.value.trim() }))
                        }
                        placeholder="Or type exact model ID (e.g. gemini-3.8-flash-tts or gemini-3.5-flash-tts)"
                        aria-label="Custom Gemini TTS model ID"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#2B2B2B] border border-white/10 text-[11px] font-mono outline-none focus:border-[#F07178]"
                      />
                    </>
                  );
                })()}

                <div className="grid sm:grid-cols-2 gap-2 pt-0.5">
                  <label className="p-2 rounded-lg bg-[#2B2B2B] flex items-center justify-between gap-2 cursor-pointer">
                    <span>Lock selected model</span>
                    <input
                      type="checkbox"
                      checked={!!voiceSettings.geminiTtsLockModel}
                      onChange={(e) =>
                        setVoiceSettings((v) => ({ ...v, geminiTtsLockModel: e.target.checked }))
                      }
                      className="accent-[#F07178] w-4 h-4"
                    />
                  </label>
                  <label className="p-2 rounded-lg bg-[#2B2B2B] flex items-center justify-between gap-2 cursor-pointer">
                    <span>Allow legacy 2.5 fallback</span>
                    <input
                      type="checkbox"
                      checked={!!voiceSettings.geminiTtsAllow25Fallback}
                      onChange={(e) =>
                        setVoiceSettings((v) => ({ ...v, geminiTtsAllow25Fallback: e.target.checked }))
                      }
                      className="accent-[#F07178] w-4 h-4"
                    />
                  </label>
                </div>
                <p className="text-[10px] text-white/50 leading-snug">
                  <strong>Quota Tip:</strong> Google enforces free-tier TTS caps <strong>per Google Cloud project</strong> (typically ~10–20 RPD on unbilled projects — separate keys in the same project share one pool). Enable <strong>Hybrid Mode</strong> or set your real RPD limit below.
                </p>

                {/* Gemini Multi-Speaker Mode & Free-Tier Quota Guards */}
                <div className="p-2.5 rounded-lg bg-[#2B2B2B] border border-white/10 space-y-2 text-[11px]">
                  <label className="block space-y-1">
                    <span className="font-medium text-white/85">Multi-Speaker Strategy</span>
                    <select
                      aria-label="Gemini multi-speaker strategy"
                      value={voiceSettings.geminiMultiSpeakerMode || 'auto'}
                      onChange={(e) =>
                        setVoiceSettings((v) => ({
                          ...v,
                          geminiMultiSpeakerMode: e.target.value as VoiceSettings['geminiMultiSpeakerMode']
                        }))
                      }
                      className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
                    >
                      <option value="auto">Auto (2-speaker batching + fallback)</option>
                      <option value="per_speaker">Per-Speaker Calls (splits every speaker/box — most RPD!)</option>
                      <option value="multi_only">Multi-Only (Max quota saver, no burst split)</option>
                    </select>
                  </label>

                  <div className="grid grid-cols-1 gap-2">
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-white/75">Gemini Call Budget</span>
                      <select
                        aria-label="Gemini call budget mode"
                        value={voiceSettings.geminiQuotaMode || 'balanced'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({
                            ...v,
                            geminiQuotaMode: e.target.value as 'balanced' | 'ultra_saver' | 'full_fx'
                          }))
                        }
                        className="px-2 py-1 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
                      >
                        <option value="ultra_saver">Smart Splice Max (100% SFX + FX, max packing)</option>
                        <option value="balanced">Smart Splice (100% SFX + FX, recommended)</option>
                        <option value="full_fx">Full Split (per-line Gemini style, most calls)</option>
                      </select>
                    </label>
                  </div>

                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span>Hybrid Mode (Gemini dialogue + local narration, saves ~65%)</span>
                    <input
                      type="checkbox"
                      checked={!!voiceSettings.geminiHybridMode}
                      onChange={(e) => setVoiceSettings((v) => ({ ...v, geminiHybridMode: e.target.checked }))}
                      className="accent-[#F07178] w-4 h-4"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span>3rd+ speaker local overflow (voice extra speakers locally, 0 extra calls)</span>
                    <input
                      type="checkbox"
                      checked={voiceSettings.geminiOverflowToLocal !== false}
                      onChange={(e) => setVoiceSettings((v) => ({ ...v, geminiOverflowToLocal: e.target.checked }))}
                      className="accent-[#F07178] w-4 h-4"
                    />
                  </label>

                  {(voiceSettings.geminiHybridMode || voiceSettings.geminiOverflowToLocal !== false) && (
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-white/70">Local engine (narration / 3rd speaker)</span>
                      <select
                        aria-label="Hybrid local narration engine"
                        value={voiceSettings.geminiHybridLocalEngine || 'phonon'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({
                            ...v,
                            geminiHybridLocalEngine: e.target.value as 'phonon' | 'kokoro'
                          }))
                        }
                        className="px-2 py-1 rounded bg-[#212121] border border-white/10 text-[11px]"
                      >
                        <option value="phonon">Phonon 31M</option>
                        <option value="kokoro">Kokoro-82M</option>
                      </select>
                    </label>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-white/55">Real RPD / project (0=auto)</span>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        value={voiceSettings.geminiCustomRpdLimit || 0}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({
                            ...v,
                            geminiCustomRpdLimit: Math.max(0, Number(e.target.value) || 0)
                          }))
                        }
                        className="w-full px-2 py-1 rounded bg-[#212121] border border-white/10 font-mono text-[11px] outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-white/55">Max chars / call</span>
                      <input
                        type="number"
                        min={1200}
                        max={4800}
                        step={200}
                        value={voiceSettings.geminiMaxChunkChars || 4200}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({
                            ...v,
                            geminiMaxChunkChars: Math.max(1200, Math.min(4800, Number(e.target.value) || 4200))
                          }))
                        }
                        className="w-full px-2 py-1 rounded bg-[#212121] border border-white/10 font-mono text-[11px] outline-none"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-2">
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-white/75">Gemini Call Budget</span>
                      <select
                        aria-label="Gemini call budget mode"
                        value={voiceSettings.geminiQuotaMode || 'balanced'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({
                            ...v,
                            geminiQuotaMode: e.target.value as 'balanced' | 'ultra_saver' | 'full_fx'
                          }))
                        }
                        className="px-2 py-1 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
                      >
                        <option value="ultra_saver">Smart Splice Max (100% SFX + FX, max packing)</option>
                        <option value="balanced">Smart Splice (100% SFX + FX, recommended)</option>
                        <option value="full_fx">Full Split (per-line Gemini style, most calls)</option>
                      </select>
                    </label>
                  </div>

                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span>Don&apos;t split Gemini chunks on SFX (saves API calls, reads SFX aloud)</span>
                    <input
                      type="checkbox"
                      checked={!!voiceSettings.geminiSkipSfxSplit}
                      onChange={(e) => setVoiceSettings((v) => ({ ...v, geminiSkipSfxSplit: e.target.checked }))}
                      className="accent-[#F07178] w-4 h-4"
                    />
                  </label>
                  <div className="grid grid-cols-1 gap-2">
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-white/75">Gemini Call Budget</span>
                      <select
                        aria-label="Gemini call budget mode"
                        value={voiceSettings.geminiQuotaMode || 'balanced'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({
                            ...v,
                            geminiQuotaMode: e.target.value as 'balanced' | 'ultra_saver' | 'full_fx'
                          }))
                        }
                        className="px-2 py-1 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
                      >
                        <option value="ultra_saver">Smart Splice Max (100% SFX + FX, max packing)</option>
                        <option value="balanced">Smart Splice (100% SFX + FX, recommended)</option>
                        <option value="full_fx">Full Split (per-line Gemini style, most calls)</option>
                      </select>
                    </label>
                  </div>

                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span>Guard free tier (block split burst fallback)</span>
                    <input
                      type="checkbox"
                      checked={!!voiceSettings.geminiDisableSplitFallback}
                      onChange={(e) => setVoiceSettings((v) => ({ ...v, geminiDisableSplitFallback: e.target.checked }))}
                      className="accent-[#F07178] w-4 h-4"
                    />
                  </label>
                </div>

                {/* Daily Gemini TTS Quota / Token Meter (PT reset + exact HTTP attempts + per-model/key breakdown) */}
                {(() => {
                  const activeId = voiceSettings.geminiTtsModel || 'gemini-3.8-flash-lite-tts';
                  const keyCount = Math.max(1, parseGeminiKeyList(aiSettings.apiKey, aiSettings.backupApiKeys).length);
                  const activeModelUsage = ttsUsage.byModel[activeId];
                  const failedCount = ttsUsage.failed || 0;
                  const totalAttempts = ttsUsage.requests + failedCount + ttsUsage.rateLimits;
                  const estCap = getEstimatedDailyCap(activeId, keyCount, voiceSettings.geminiCustomRpdLimit || 0);
                  const trackedForCap =
                    voiceSettings.geminiTtsModel && activeModelUsage
                      ? activeModelUsage.requests + (activeModelUsage.failed || 0)
                      : ttsUsage.requests + failedCount;
                  const remaining = Math.max(0, estCap - trackedForCap);
                  const pct = Math.min(100, Math.round((trackedForCap / Math.max(1, estCap)) * 100));
                  const modelEntries = Object.entries(ttsUsage.byModel);
                  const keyEntries = Object.entries(ttsUsage.byKey || {});
                  const anyExactTokens = modelEntries.some(([, m]) => !!m.exactTokens);
                  return (
                    <div className="p-2.5 rounded-lg bg-[#2B2B2B] border border-white/10 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-white/85">
                          Gemini TTS Usage ({ttsUsage.dateKey} PT · {keyCount} {keyCount === 1 ? 'key' : 'keys'})
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => setTtsUsage(getGeminiTtsUsage())}
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/15 text-[10px]"
                          >
                            Refresh
                          </button>
                          <button
                            onClick={() => {
                              setTtsUsage(resetGeminiTtsUsage());
                              onShowToast('Reset local daily Gemini TTS counter.', 'info');
                            }}
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/15 text-[10px]"
                          >
                            Reset
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-white/75 font-mono gap-2 flex-wrap">
                        <span>
                          {ttsUsage.requests} ok
                          {failedCount > 0 ? ` · ${failedCount} err/retry` : ''}
                          {ttsUsage.rateLimits > 0 ? ` · ${ttsUsage.rateLimits}× 429` : ''}
                          {` (${totalAttempts} HTTP)`}
                        </span>
                        <span>
                          {anyExactTokens ? '' : '~'}{ttsUsage.estTokens.toLocaleString()} tok
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                        <div
                          className={`h-full transition-all ${pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-400'}`}
                          style={{ width: `${Math.max(2, pct)}%` }}
                        />
                      </div>
                      <p className="text-[10px] text-white/50">
                        Est. cap {voiceSettings.geminiCustomRpdLimit ? '' : '~'}{estCap}/day ({remaining} left if separate projects). Resets midnight Pacific Time. Tracks TTS only (excludes AI attribution &amp; other apps).
                      </p>
                      {modelEntries.length > 0 && (
                        <div className="text-[10px] font-mono text-white/60 space-y-0.5 pt-0.5 border-t border-white/5">
                          {modelEntries.map(([mId, m]) => (
                            <div key={mId} className="flex justify-between gap-2">
                              <span className="truncate">{mId}</span>
                              <span className="shrink-0">
                                {m.requests} ok{m.failed ? ` · ${m.failed} err` : ''}{m.rateLimits ? ` · ${m.rateLimits}×429` : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {keyEntries.length > 0 && (
                        <div className="text-[10px] font-mono text-white/55 flex flex-wrap gap-x-2.5 gap-y-0.5 pt-0.5 border-t border-white/5">
                          {keyEntries.map(([fp, k], i) => (
                            <span key={fp}>
                              K{i + 1}(…{k.last4}): {k.requests} ok{k.failed ? `/${k.failed} err` : ''}{k.rateLimits ? `/${k.rateLimits}×429` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Phonon 31M / Kokoro Preload & Status (per-engine independent state + cache detection!) */}
            {(voiceSettings.engine === 'phonon' || voiceSettings.engine === 'kokoro') && (() => {
              const localEng = voiceSettings.engine as 'phonon' | 'kokoro';
              const st = workerStatuses?.[localEng] || workerStatus;
              const isCached = !!cachedLocalModels?.[localEng];
              const isLoading = st.state === 'loading';
              const isReady = st.state === 'ready';
              return (
                <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {localEng === 'phonon'
                        ? 'Gradium Phonon 31M (Apache 2.0)'
                        : 'Kokoro-82M ONNX (Web Worker)'}
                    </span>
                    <button
                      onClick={() => onPreloadLocalModel(localEng)}
                      disabled={isLoading}
                      className={`px-3 py-1 rounded-lg disabled:opacity-60 text-white font-medium transition ${
                        isReady
                          ? 'bg-emerald-600 hover:bg-emerald-500'
                          : 'bg-[#F07178] hover:bg-[#e56068]'
                      }`}
                    >
                      {isReady
                        ? 'Loaded ✓'
                        : isLoading
                          ? 'Loading...'
                          : isCached
                            ? 'Load from Cache'
                            : 'Download & Pre-warm'}
                    </button>
                  </div>
                  <p className="text-white/60 leading-relaxed">
                    {localEng === 'phonon'
                      ? 'Runs 100% locally in a browser worker (~64 MB cached in Cache API). Loads all 26 English character voices on demand (~250 KB each, cached after first use).'
                      : 'Runs locally via onnxruntime WASM q8 inside a dedicated Web Worker (~86 MB cached, 28 English voices). Automatically falls back to Browser TTS if unavailable.'}
                  </p>
                  {isCached && st.state === 'idle' && (
                    <p className="text-emerald-300/85 text-[11px]">
                      Previously downloaded — tap &ldquo;Load from Cache&rdquo; to warm it up instantly for this session.
                    </p>
                  )}
                  {st.message && (
                    <div className="space-y-1.5 pt-1">
                      <p
                        className={
                          st.state === 'error'
                            ? 'text-rose-400'
                            : st.state === 'ready'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                        }
                      >
                        {st.message}
                      </p>
                      {isLoading && (
                        <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-[#F07178] transition-all"
                            style={{ width: `${Math.max(4, st.progress ?? 12)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {voiceSettings.engine === 'orpheus' && (
              <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2 text-xs">
                <span className="font-medium text-[#93C5FD] block">
                  Groq Orpheus TTS (<code>canopylabs/orpheus-v1-english</code>)
                </span>
                <input
                  type="password"
                  value={voiceSettings.groqTtsApiKey || ''}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, groqTtsApiKey: e.target.value }))}
                  placeholder="Groq API key (gsk_...) — leave blank if Groq is your AI key below"
                  aria-label="Groq Orpheus TTS API key"
                  className="w-full px-3 py-2 rounded-lg bg-[#2B2B2B] border border-white/10 text-xs font-mono outline-none focus:border-[#F07178]"
                />
                <label className="flex items-center justify-between gap-2">
                  <span className="text-white/70">Narrator voice</span>
                  <select
                    aria-label="Narrator Orpheus voice"
                    value={voiceSettings.narratorOrpheusVoice || 'troy'}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorOrpheusVoice: e.target.value }))}
                    className="bg-[#2B2B2B] border border-white/10 px-2 py-1 rounded text-xs outline-none"
                  >
                    {['troy', 'austin', 'daniel', 'autumn', 'diana', 'hannah'].map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>
                <p className="text-[10px] text-white/50">
                  Accept model terms once in <code>console.groq.com</code> (otherwise Groq returns HTTP 400). Expressive English voices with inline tags (<code>[whisper]</code>, <code>[dramatic]</code>). Free tier: ~10 RPM / 100 RPD, 200-char limit per request.
                </p>
              </div>
            )}

            {voiceSettings.engine === 'edge' && (
              <input
                value={voiceSettings.edgeProxyUrl}
                onChange={(e) => setVoiceSettings((v) => ({ ...v, edgeProxyUrl: e.target.value }))}
                placeholder="https://your-worker.workers.dev/tts"
                className="w-full px-3 py-2 rounded-lg bg-[#212121] border border-white/10 text-sm outline-none"
              />
            )}

            {/* Narrator Voice Picker */}
            <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2 text-xs">
              <span className="font-medium text-white/85 block">Narrator Voice (3rd-person prose)</span>
              <div className="grid sm:grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-white/50">Gemini</span>
                  <select
                    aria-label="Narrator Gemini voice"
                    value={voiceSettings.narratorGeminiVoice || 'Charon'}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorGeminiVoice: e.target.value }))}
                    className="w-full px-2 py-1.5 rounded bg-[#2B2B2B] border border-white/10 text-[11px] outline-none"
                  >
                    {GEMINI_VOICE_POOL.map((g) => (
                      <option key={g.id} value={g.id}>{g.id} ({g.gender})</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-white/50">Kokoro</span>
                  <select
                    aria-label="Narrator Kokoro voice"
                    value={voiceSettings.narratorKokoroVoice || 'am_michael'}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorKokoroVoice: e.target.value }))}
                    className="w-full px-2 py-1.5 rounded bg-[#2B2B2B] border border-white/10 text-[11px] outline-none"
                  >
                    {KOKORO_DEFAULT_VOICES.map((k) => (
                      <option key={k.id} value={k.id}>{k.id} ({k.gender})</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-white/50">Phonon</span>
                  <select
                    aria-label="Narrator Phonon voice"
                    value={voiceSettings.narratorPhononVoice || 'Hugh'}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorPhononVoice: e.target.value }))}
                    className="w-full px-2 py-1.5 rounded bg-[#2B2B2B] border border-white/10 text-[11px] outline-none"
                  >
                    {PHONON_DEFAULT_VOICES.map((p) => (
                      <option key={p.id} value={p.id}>{p.id} ({p.gender})</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {/* Lookahead Buffering & Smooth Voice Switch Controls */}
            <div className="grid sm:grid-cols-2 gap-3 pt-1 text-xs">
              <label className="p-2.5 rounded-lg bg-[#212121] flex items-center justify-between cursor-pointer">
                <span>Real CC0 sound effects (cough, clash, rumble...)</span>
                <input
                  type="checkbox"
                  checked={voiceSettings.sfxEnabled !== false}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, sfxEnabled: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </label>
              <div className="p-2.5 rounded-lg bg-[#212121] space-y-2">
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Acoustic FX (thought / spirit-comm / deity)</span>
                  <input
                    type="checkbox"
                    checked={voiceSettings.modeFxEnabled !== false}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, modeFxEnabled: e.target.checked }))}
                    className="accent-[#F07178] w-4 h-4"
                  />
                </label>
                {voiceSettings.modeFxEnabled !== false && (
                  <>
                    <label className="flex items-center gap-2 text-[11px] text-white/65">
                      <span className="shrink-0">FX Intensity</span>
                      <input
                        type="range"
                        aria-label="Acoustic FX intensity"
                        min={0.2}
                        max={2.0}
                        step={0.1}
                        value={voiceSettings.modeFxIntensity ?? 1.0}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, modeFxIntensity: Number(e.target.value) }))}
                        className="flex-1 accent-[#F07178]"
                      />
                      <span className="w-10 text-right font-mono text-white/80">
                        {Math.round((voiceSettings.modeFxIntensity ?? 1.0) * 100)}%
                      </span>
                    </label>
                    <label className="flex items-center justify-between gap-2 text-[11px] text-white/70">
                      <span>Box / Spirit-Comm FX</span>
                      <select
                        aria-label="Box and spirit communication effect"
                        value={voiceSettings.boxFxStyle || 'telepathy'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({
                            ...v,
                            boxFxStyle: e.target.value as NonNullable<VoiceSettings['boxFxStyle']>
                          }))
                        }
                        className="px-2 py-1 rounded bg-[#2B2B2B] border border-white/10 text-[11px] outline-none"
                      >
                        <option value="telepathy">Telepathy (crisp close voice)</option>
                        <option value="ethereal">Ethereal (airy shimmer)</option>
                        <option value="crystalline">Crystalline (spirit-stone ring)</option>
                        <option value="radio">Radio / System (bandpass)</option>
                        <option value="hall">Hall Reverb (cathedral)</option>
                        <option value="off">Off (plain dry voice)</option>
                      </select>
                    </label>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-white/70">
                      <span>Kwang / Impact SFX</span>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Kwang SFX style"
                          value={voiceSettings.kwangStyle || 'metal_hit'}
                          onChange={(e) =>
                            setVoiceSettings((v) => ({
                              ...v,
                              kwangStyle: e.target.value as NonNullable<VoiceSettings['kwangStyle']>
                            }))
                          }
                          className="px-2 py-1 rounded bg-[#2B2B2B] border border-white/10 text-[11px] outline-none"
                        >
                          <option value="metal_hit">Metal Hit (heavy clang)</option>
                          <option value="anvil">Anvil / Blade Strike</option>
                          <option value="clash">Sword Clash</option>
                          <option value="gong">War Gong</option>
                          <option value="boom">Deep Boom</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            const style = voiceSettings.kwangStyle || 'metal_hit';
                            const mapped: SfxKind =
                              style === 'clash' ? 'sword_clash' : style;
                            playSfxPreview(mapped, style === 'clash' ? 2 : 1);
                          }}
                          title="Play selected Kwang sound"
                          aria-label="Play selected Kwang sound"
                          className="p-1.5 rounded bg-[#2B2B2B] border border-white/10 hover:bg-white/10 text-white"
                        >
                          <Play className="w-3 h-3 fill-current" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
                <p className="text-[10px] text-white/45 leading-snug">
                  Applies live and bakes into newly cached/downloaded offline WAV files (delete an old WAV to re-bake).
                </p>
              </div>
              <label className="p-2.5 rounded-lg bg-[#212121] flex items-center justify-between cursor-pointer">
                <span>Auto-cache next {voiceSettings.autoCacheCount || 3} ch. on Wi-Fi (local only)</span>
                <input
                  type="checkbox"
                  checked={!!voiceSettings.autoCacheOnWifi}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, autoCacheOnWifi: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </label>
              <label className="p-2.5 rounded-lg bg-[#212121] flex items-center justify-between cursor-pointer">
                <span>Auto page turn with audio</span>
                <input
                  type="checkbox"
                  checked={voiceSettings.autoPageTurn}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, autoPageTurn: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </label>
              <label className="p-2.5 rounded-lg bg-[#212121] flex items-center justify-between cursor-pointer">
                <span>Merge same-speaker lines</span>
                <input
                  type="checkbox"
                  checked={voiceSettings.mergeSameSpeaker}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, mergeSameSpeaker: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </label>
              <label className="p-2.5 rounded-lg bg-[#212121] flex items-center justify-between gap-2">
                <span>Lookahead buffer</span>
                <select
                  value={voiceSettings.prefetchCount}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, prefetchCount: Number(e.target.value) }))}
                  className="bg-[#303030] px-2 py-1 rounded outline-none"
                >
                  <option value={2}>2 segments</option>
                  <option value={3}>3 segments</option>
                  <option value={4}>4 segments</option>
                </select>
              </label>
              <label className="p-2.5 rounded-lg bg-[#212121] flex items-center justify-between gap-2">
                <span>Turn gap</span>
                <select
                  value={voiceSettings.gapMs}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, gapMs: Number(e.target.value) }))}
                  className="bg-[#303030] px-2 py-1 rounded outline-none"
                >
                  <option value={40}>40 ms (tight)</option>
                  <option value={80}>80 ms (natural)</option>
                  <option value={140}>140 ms (relaxed)</option>
                  <option value={220}>220 ms (slow)</option>
                </select>
              </label>
            </div>

            {/* Ambient Background Soundscapes */}
            <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-white/85">Ambient Scene Soundscapes (Free)</span>
                <input
                  type="checkbox"
                  aria-label="Enable ambient soundscapes"
                  checked={!!voiceSettings.ambientEnabled}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientEnabled: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  aria-label="Ambient soundscape mode"
                  value={voiceSettings.ambientMode || 'auto'}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientMode: e.target.value as AmbientSoundscapeId }))}
                  className="px-2.5 py-1.5 rounded bg-[#2B2B2B] border border-white/10 text-xs outline-none"
                >
                  {AMBIENT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-white/55">Vol</span>
                  <input
                    type="range"
                    min={0.02}
                    max={0.45}
                    step={0.02}
                    value={voiceSettings.ambientVolume ?? 0.34}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientVolume: Number(e.target.value) }))}
                    className="flex-1 accent-[#F07178]"
                  />
                  <span className="font-mono text-[10px] w-7">{Math.round((voiceSettings.ambientVolume ?? 0.34) * 100)}%</span>
                </label>
              </div>
            </div>

            {/* Interactive SFX Library & Sound Tester */}
            <SfxLibraryPanel
              kwangStyle={voiceSettings.kwangStyle || 'metal_hit'}
              onSelectKwangStyle={(style) => setVoiceSettings((v) => ({ ...v, kwangStyle: style }))}
            />
          </div>
        </section>

        {/* AI Speaker Attribution & Flash Priority */}
        <section>
          <h2 className="text-xs font-semibold text-[#F07178] uppercase tracking-wider mb-3">
            AI Speaker Attribution & Flash Failover
          </h2>
          <div className="p-4 rounded-xl bg-[#2B2B2B] space-y-3">
            <label className="block">
              <span className="text-xs text-white/60">Provider (Keys stay strictly in your browser)</span>
              <select
                value={aiSettings.provider}
                onChange={(e) =>
                  setAiSettings((s) => ({ ...s, provider: e.target.value as AiSettings['provider'] }))
                }
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#212121] border border-white/10 text-sm outline-none"
              >
                <option value="local">Local Heuristics (Zero Setup, 100% Free)</option>
                <option value="gemini">Google AI Studio (Gemini Flash-First + Auto-Failover)</option>
                <option value="groq">Groq (Free Tier Auto-Failover)</option>
                <option value="openrouter">OpenRouter (:free Auto-Failover)</option>
              </select>
            </label>

            {aiSettings.provider !== 'local' && (
              <>
                <label className="block">
                  <span className="text-xs text-white/60">Primary API Key</span>
                  <input
                    type="password"
                    value={aiSettings.apiKey}
                    onChange={(e) => setAiSettings((s) => ({ ...s, apiKey: e.target.value }))}
                    placeholder="Paste free API key..."
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-[#212121] border border-white/10 text-sm outline-none"
                  />
                </label>

                {aiSettings.provider === 'gemini' && (
                  <label className="block">
                    <div className="flex items-center justify-between text-xs text-white/60">
                      <span>Backup Gemini API Keys (one per line — auto-rotates on 429)</span>
                      <span className="font-mono text-[10px] text-emerald-300/90">
                        {parseGeminiKeyList(aiSettings.apiKey, aiSettings.backupApiKeys).length} active
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      value={aiSettings.backupApiKeys || ''}
                      onChange={(e) => setAiSettings((s) => ({ ...s, backupApiKeys: e.target.value }))}
                      placeholder={'AIza... (Key #2)\nAIza... (Key #3)'}
                      autoComplete="off"
                      spellCheck={false}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-[#212121] border border-white/10 text-xs font-mono outline-none focus:border-[#F07178] resize-y"
                    />
                    <p className="text-[10px] text-white/45 mt-1">
                      Stored strictly in this browser&apos;s localStorage. Each key&apos;s daily exhaustion is tracked separately and resets automatically each day.
                    </p>
                  </label>
                )}

                {aiSettings.provider === 'gemini' ? (
                  <div className="space-y-2.5">
                    <button
                      onClick={onScanGeminiModels}
                      disabled={scanningModels}
                      className="px-4 py-2 rounded-lg bg-[#F07178] hover:bg-[#e56068] text-white text-xs font-medium flex items-center gap-2 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${scanningModels ? 'animate-spin' : ''}`} />
                      {scanningModels ? 'Scanning Models...' : 'Scan & Rank Available Gemini Models'}
                    </button>

                    {geminiTextPool.length > 0 && (
                      <div>
                        <p className="text-[11px] text-white/50 mb-1">
                          Text Attribution Priority (Flash-Lite → Flash → Pro):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {geminiTextPool.slice(0, 8).map((m, i) => (
                            <span
                              key={m.id}
                              className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                                m.status === 'active'
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : m.status === 'cooldown'
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : m.status === 'unavailable'
                                      ? 'bg-rose-500/20 text-rose-300 line-through'
                                      : 'bg-white/10 text-white/85'
                              }`}
                            >
                              #{i + 1} {m.id}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {geminiTtsPool.length > 0 && (
                      <div>
                        <p className="text-[11px] text-white/50 mb-1">
                          Gemini TTS Priority (Flash-Lite TTS → Flash TTS):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {geminiTtsPool.map((m, i) => (
                            <span
                              key={m.id}
                              title={m.retiringNote}
                              className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                                m.retiringNote
                                  ? 'bg-amber-500/15 text-amber-200 border border-amber-500/30'
                                  : 'bg-[#5C9CE6]/15 text-[#93C5FD] border border-[#5C9CE6]/30'
                              }`}
                            >
                              #{i + 1} {m.id}
                              {m.retiringNote ? ` (${m.retiringNote})` : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <label className="block">
                    <span className="text-xs text-white/60">Preferred Model (optional)</span>
                    <input
                      value={aiSettings.customModel}
                      onChange={(e) => setAiSettings((s) => ({ ...s, customModel: e.target.value }))}
                      placeholder={
                        aiSettings.provider === 'groq'
                          ? 'llama-3.1-8b-instant'
                          : 'google/gemma-3-27b-it:free'
                      }
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-[#212121] border border-white/10 text-xs outline-none font-mono"
                    />
                  </label>
                )}
              </>
            )}
            {/* Rolling Batch Size & Rate-Limit Pacing */}
            <div className="grid sm:grid-cols-2 gap-3 pt-1 text-xs">
              <div className="p-3 rounded-lg bg-[#212121] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-white/75 font-medium">LLM Batch Size</span>
                  <span className="font-mono text-[#F07178]">{aiSettings.batchSize || 10} ch.</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {[10, 15, 25].map((n) => (
                    <button
                      key={n}
                      onClick={() => setAiSettings((s) => ({ ...s, batchSize: n }))}
                      className={`px-2 py-1 rounded text-[11px] transition ${
                        (aiSettings.batchSize || 10) === n
                          ? 'bg-[#F07178] text-white font-medium'
                          : 'bg-[#303030] text-white/75 hover:bg-white/10'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={100}
                    aria-label="Custom LLM batch size"
                    value={aiSettings.batchSize || 10}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(100, Number(e.target.value) || 10));
                      setAiSettings((s) => ({ ...s, batchSize: val }));
                    }}
                    className="w-16 px-2 py-1 rounded bg-[#303030] border border-white/10 text-[11px] font-mono outline-none"
                  />
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#212121] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-white/75 font-medium">API Call Pacing</span>
                  <span className="font-mono text-[#F07178]">{aiSettings.batchDelaySec || 5}s / ch.</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={15}
                  step={1}
                  aria-label="Delay between LLM calls in seconds"
                  value={aiSettings.batchDelaySec || 5}
                  onChange={(e) => setAiSettings((s) => ({ ...s, batchDelaySec: Number(e.target.value) }))}
                  className="w-full accent-[#F07178]"
                />
                <p className="text-[10px] text-white/45">
                  Progress saves after every chapter so HTTP 429 pauses cleanly without losing work.
                </p>
              </div>
            </div>

            {/* Ambient Background Soundscapes */}
            <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-white/85">Ambient Scene Soundscapes (Free)</span>
                <input
                  type="checkbox"
                  aria-label="Enable ambient soundscapes"
                  checked={!!voiceSettings.ambientEnabled}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientEnabled: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  aria-label="Ambient soundscape mode"
                  value={voiceSettings.ambientMode || 'auto'}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientMode: e.target.value as AmbientSoundscapeId }))}
                  className="px-2.5 py-1.5 rounded bg-[#2B2B2B] border border-white/10 text-xs outline-none"
                >
                  {AMBIENT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-white/55">Vol</span>
                  <input
                    type="range"
                    min={0.02}
                    max={0.45}
                    step={0.02}
                    value={voiceSettings.ambientVolume ?? 0.34}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientVolume: Number(e.target.value) }))}
                    className="flex-1 accent-[#F07178]"
                  />
                  <span className="font-mono text-[10px] w-7">{Math.round((voiceSettings.ambientVolume ?? 0.34) * 100)}%</span>
                </label>
              </div>
            </div>

            {/* Interactive SFX Library & Sound Tester */}
            <SfxLibraryPanel
              kwangStyle={voiceSettings.kwangStyle || 'metal_hit'}
              onSelectKwangStyle={(style) => setVoiceSettings((v) => ({ ...v, kwangStyle: style }))}
            />
          </div>
        </section>

        {/* Storage Manager (Dexie + OPFS) */}
        <section>
          <h2 className="text-xs font-semibold text-[#F07178] uppercase tracking-wider mb-3 flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5" /> Storage Manager (IndexedDB + OPFS)
          </h2>
          <div className="p-4 rounded-xl bg-[#2B2B2B] space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2.5 rounded-lg bg-[#212121]">
                <p className="text-white/50 text-[10px]">Books</p>
                <p className="text-sm font-semibold mt-0.5">{stats?.booksCount ?? '—'}</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#212121]">
                <p className="text-white/50 text-[10px]">Characters</p>
                <p className="text-sm font-semibold mt-0.5">{stats?.charactersCount ?? '—'}</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#212121]">
                <p className="text-white/50 text-[10px]">EPUB Binaries</p>
                <p className="text-sm font-semibold mt-0.5">{formatBytes(stats?.epubBytes ?? 0)}</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#212121]">
                <p className="text-white/50 text-[10px]">Cached Audio</p>
                <p className="text-sm font-semibold mt-0.5">{formatBytes(stats?.audioBytes ?? 0)}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-white/60">
              <span className="flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5" />
                OPFS: {stats?.opfsAvailable ? 'Active' : 'Fallback (IDB)'} · Pinned{' '}
                {stats?.pinnedAudioCount ?? 0} ({formatBytes(stats?.pinnedAudioBytes ?? 0)}) · Total{' '}
                {formatBytes(stats?.usageBytes ?? 0)}
                {stats?.quotaBytes ? ` / ${formatBytes(stats.quotaBytes)}` : ''}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    const n = await clearAllAudioCache(true);
                    refreshStats();
                    onAudioCacheChanged?.();
                    onShowToast(`Cleared ${n} temporary audio file(s) (kept pinned downloads).`, 'success');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1"
                >
                  Clear Temp
                </button>
                <button
                  onClick={async () => {
                    const n = await clearAllAudioCache(false);
                    refreshStats();
                    onAudioCacheChanged?.();
                    onShowToast(`Cleared ${n} cached chapter audio file(s).`, 'success');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-rose-500/20 hover:text-rose-300 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Clear All
                </button>
              </div>
            </div>

            {/* Ambient Background Soundscapes */}
            <div className="p-3 rounded-lg bg-[#212121] border border-white/10 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-white/85">Ambient Scene Soundscapes (Free)</span>
                <input
                  type="checkbox"
                  aria-label="Enable ambient soundscapes"
                  checked={!!voiceSettings.ambientEnabled}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientEnabled: e.target.checked }))}
                  className="accent-[#F07178] w-4 h-4"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  aria-label="Ambient soundscape mode"
                  value={voiceSettings.ambientMode || 'auto'}
                  onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientMode: e.target.value as AmbientSoundscapeId }))}
                  className="px-2.5 py-1.5 rounded bg-[#2B2B2B] border border-white/10 text-xs outline-none"
                >
                  {AMBIENT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2">
                  <span className="text-[10px] text-white/55">Vol</span>
                  <input
                    type="range"
                    min={0.02}
                    max={0.45}
                    step={0.02}
                    value={voiceSettings.ambientVolume ?? 0.34}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientVolume: Number(e.target.value) }))}
                    className="flex-1 accent-[#F07178]"
                  />
                  <span className="font-mono text-[10px] w-7">{Math.round((voiceSettings.ambientVolume ?? 0.34) * 100)}%</span>
                </label>
              </div>
            </div>

            {/* Interactive SFX Library & Sound Tester */}
            <SfxLibraryPanel
              kwangStyle={voiceSettings.kwangStyle || 'metal_hit'}
              onSelectKwangStyle={(style) => setVoiceSettings((v) => ({ ...v, kwangStyle: style }))}
            />
          </div>
        </section>

        {/* Custom Fonts (.woff2 / .ttf / .otf) */}
        <section>
          <h2 className="text-xs font-semibold text-[#F07178] uppercase tracking-wider mb-3">Custom Fonts</h2>
          <div className="p-4 rounded-xl bg-[#2B2B2B] space-y-2.5 text-xs">
            <label className="w-full p-3 rounded-lg bg-[#212121] hover:bg-white/5 border border-dashed border-white/15 flex items-center justify-between cursor-pointer">
              <div>
                <p className="font-medium">Import Font (.woff2 / .ttf / .otf)</p>
                <p className="text-[10px] text-white/50">Stored locally in IndexedDB (Literata, Bookerly, OpenDyslexic...)</p>
              </div>
              <Upload className="w-4 h-4 text-[#F07178]" />
              <input
                type="file"
                accept=".woff2,.woff,.ttf,.otf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && onImportFont) onImportFont(f);
                  e.target.value = '';
                }}
              />
            </label>
            {customFonts.length > 0 && (
              <div className="space-y-1.5">
                {customFonts.map((fn) => (
                  <div key={fn.id} className="px-3 py-2 rounded-lg bg-[#212121] flex items-center justify-between">
                    <span className="truncate" style={{ fontFamily: fn.family }}>
                      {fn.family} <span className="text-[10px] text-white/45">({formatBytes(fn.sizeBytes)})</span>
                    </span>
                    <button
                      onClick={() => onDeleteFont?.(fn.id)}
                      aria-label={`Delete font ${fn.family}`}
                      className="p-1 text-white/50 hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Backups (Selective & Compressed .json.gz) */}
        <section>
          <h2 className="text-xs font-semibold text-[#F07178] uppercase tracking-wider mb-3">Backups &amp; Selective Sync</h2>
          <div className="p-3 rounded-xl bg-[#2B2B2B] space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                aria-label="Backup scope"
                value={backupScope}
                onChange={(e) => setBackupScope(e.target.value as BackupScope)}
                className="px-2.5 py-1.5 rounded-lg bg-[#212121] border border-white/10 outline-none"
              >
                <option value="all">Full Backup (all data)</option>
                <option value="cast">Cast &amp; Voices only</option>
                <option value="glossary">Pronunciation Glossary only</option>
                <option value="notes">Highlights &amp; Bookmarks only</option>
              </select>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={backupGzip}
                  onChange={(e) => setBackupGzip(e.target.checked)}
                  className="accent-[#F07178]"
                />
                <span>Compress (.json.gz)</span>
              </label>
            </div>
            <button
              onClick={() => onExportBackup(backupScope, backupGzip)}
              className="w-full p-3 rounded-lg bg-[#212121] hover:bg-[#333] flex items-center justify-between"
            >
              <div className="text-left">
                <p className="font-medium">Export {backupScope === 'all' ? 'Full' : backupScope} Backup</p>
                <p className="text-[10px] text-white/55">
                  {backupGzip ? 'Gzip-compressed via CompressionStream' : 'Plain JSON format'}
                </p>
              </div>
              <Download className="w-4 h-4 text-[#F07178]" />
            </button>
            <label className="w-full p-3 rounded-lg bg-[#212121] hover:bg-[#333] flex items-center justify-between cursor-pointer">
              <div>
                <p className="font-medium">Import Backup (.json / .json.gz)</p>
                <p className="text-[10px] text-white/55">Validates integrity &amp; restores selected records</p>
              </div>
              <Upload className="w-4 h-4 text-[#F07178]" />
              <input
                type="file"
                accept=".json,.gz"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportBackup(f);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        </section>

        {/* Navigation, Accessibility & Advanced Toggles */}
        {[
          {
            title: 'Navigation',
            items: [
              { key: 'tapToTurn' as const, label: 'Tap left/right edges to turn pages' },
              { key: 'swipeToSwitchChapter' as const, label: 'Swipe left/right to switch chapters/pages' },
              { key: 'volumeKeysTurn' as const, label: 'Use arrow keys to turn pages / scroll' },
              { key: 'confirmWebLinks' as const, label: 'Confirm when opening web links' }
            ]
          },
          {
            title: 'Accessibility',
            items: [
              { key: 'disableDrawerSwipe' as const, label: 'Disable drawer swipe while reading' },
              { key: 'keepScreenAwake' as const, label: 'Keep screen awake (Wake Lock)' },
              { key: 'openLastBookOnLaunch' as const, label: 'Open last book on launch' }
            ]
          },
          {
            title: 'Advanced',
            items: [
              { key: 'showSeriesInDrawer' as const, label: 'Show series & categories in drawer' },
              { key: 'useBookWidePageIndicator' as const, label: 'Use book-wide page indicator' }
            ]
          }
        ].map((grp) => (
          <section key={grp.title}>
            <h2 className="text-xs font-semibold text-[#F07178] uppercase tracking-wider mb-3">
              {grp.title}
            </h2>
            <div className="rounded-xl bg-[#2B2B2B] divide-y divide-white/5">
              {grp.items.map((it) => (
                <label key={it.key} className="p-3.5 flex items-center justify-between cursor-pointer">
                  <span>{it.label}</span>
                  <input
                    type="checkbox"
                    checked={!!appSettings[it.key]}
                    onChange={(e) => setAppSettings((s) => ({ ...s, [it.key]: e.target.checked }))}
                    className="accent-[#F07178] w-4 h-4"
                  />
                </label>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
