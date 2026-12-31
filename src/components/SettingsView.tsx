import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Database,
  Download,
  FileJson,
  GitMerge,
  HardDrive,
  Keyboard,
  Palette,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Volume2
} from 'lucide-react';
import type { AppSurfaceMeta, AppThemeMeta } from '../themes';
import ThemePicker from './ThemePicker';
import SfxLibraryPanel from './SfxLibraryPanel';
import { playSfxPreview, type SfxKind } from '../audio/sfxEngine';
import type {
  AiSettings,
  AmbientSoundscapeId,
  AppSettings,
  BookRecord,
  CustomFontRecord,
  DisplaySettings,
  ModelEntry,
  ReaderFlow,
  ReadingStatsRecord,
  VoiceSettings,
  WorkerModelStatus
} from '../types';
import {
  detectAndParseUploadedJson,
  extractAndMergeBundlesFromZip,
  generateFullBookAnalysisPrompt,
  mergeMultipleBundles,
  type AetherBookBundle
} from '../utils/aiBundle';
import {
  clearAllAudioCache,
  compressStringToGzipBlob,
  decompressBackupFile,
  getStorageStats,
  type BackupScope
} from '../db';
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
import {
  formatMinutesCompact,
  getLocalDateKey,
  getTimeUntilLocalMidnight,
  loadDailyUsage
} from '../utils/dailyLimits';

interface SettingsViewProps {
  onBack: () => void;
  initialTab?: string;
  onTabChange?: (tab: string) => void;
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
  onAuditionFx?: (
    fxKind: 'none' | 'thought' | 'telepathy' | 'ethereal' | 'crystalline' | 'radio' | 'hall' | 'narration_intimate' | 'dialogue_projected'
  ) => void;
  onExportBackup: (scope?: BackupScope, gzip?: boolean, scopedBookId?: string, keyPassphrase?: string, includeEpubs?: boolean) => void;
  onImportBackup: (file: File) => void;
  onImportBundleText?: (rawText: string) => void;
  activeBook?: BookRecord | null;
  readingStats?: ReadingStatsRecord | null;
  customFonts?: CustomFontRecord[];
  onImportFont?: (file: File) => void;
  onDeleteFont?: (id: string) => void;
  onAudioCacheChanged?: () => void;
  isOnline?: boolean;
  onShowToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

type SettingsTabId = 'appearance' | 'voice' | 'sound' | 'ai' | 'storage';

const TABS: Array<{ id: SettingsTabId; label: string; desc: string; icon: typeof Palette }> = [
  { id: 'appearance', label: 'Appearance', desc: 'Themes, layout & fonts', icon: Palette },
  { id: 'voice', label: 'Voice & TTS', desc: 'Engine, narrator & quota', icon: Cpu },
  { id: 'sound', label: 'Sound & FX', desc: 'SFX, reverb & ambient', icon: Volume2 },
  { id: 'ai', label: 'AI Casting', desc: 'Attribution & API keys', icon: Sparkles },
  { id: 'storage', label: 'Storage & App', desc: 'Cache, backups & controls', icon: HardDrive }
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function SectionHeading({
  title,
  subtitle,
  action
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold tracking-tight text-[var(--text)]">{title}</h2>
        {subtitle && <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

const INPUT_CLS =
  'w-full px-3 py-2 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-xs outline-none focus:border-[var(--accent)] transition';
const SUBCARD_CLS = 'p-3.5 rounded-xl bg-[var(--surface-2)]/70 border border-[var(--border)]';

export default function SettingsView({
  onBack,
  initialTab,
  onTabChange,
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
  onAuditionFx,
  onExportBackup,
  onImportBackup,
  onImportBundleText,
  activeBook,
  readingStats,
  customFonts = [],
  onImportFont,
  onDeleteFont,
  onAudioCacheChanged,
  isOnline = true,
  onShowToast
}: SettingsViewProps) {
  const validTabs: SettingsTabId[] = ['appearance', 'voice', 'sound', 'ai', 'storage'];
  const [activeTab, setActiveTabState] = useState<SettingsTabId>(
    initialTab && validTabs.includes(initialTab as SettingsTabId) ? (initialTab as SettingsTabId) : 'appearance'
  );
  const setActiveTab = (tab: SettingsTabId) => {
    setActiveTabState(tab);
    onTabChange?.(tab);
  };
  useEffect(() => {
    if (initialTab && validTabs.includes(initialTab as SettingsTabId) && initialTab !== activeTab) {
      setActiveTabState(initialTab as SettingsTabId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);
  const [geminiAdvOpen, setGeminiAdvOpen] = useState(false);
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getStorageStats>> | null>(null);
  const [ttsUsage, setTtsUsage] = useState<GeminiTtsDailyUsage>(() => getGeminiTtsUsage());
  const [backupScope, setBackupScope] = useState<BackupScope>('all');
  const [backupGzip, setBackupGzip] = useState(true);
  const [backupIncludeEpubs, setBackupIncludeEpubs] = useState(true);
  const [pasteJsonOpen, setPasteJsonOpen] = useState(false);
  const [pasteJsonDraft, setPasteJsonDraft] = useState('');
  const [promptCopied, setPromptCopied] = useState(false);
  const [includeEncKeys, setIncludeEncKeys] = useState(false);
  const [keyPassphrase, setKeyPassphrase] = useState('');
  const [mergedPreview, setMergedPreview] = useState<{ bundle: AetherBookBundle; fileCount: number } | null>(null);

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
      if (e.key === 'Escape') {
        onBack();
        return;
      }
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return;
      if (e.key === '1') setActiveTab('appearance');
      else if (e.key === '2') setActiveTab('voice');
      else if (e.key === '3') setActiveTab('sound');
      else if (e.key === '4') setActiveTab('ai');
      else if (e.key === '5') setActiveTab('storage');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const geminiAdvSummary = [
    voiceSettings.geminiQuotaMode === 'ultra_saver'
      ? 'Smart Splice Max'
      : voiceSettings.geminiQuotaMode === 'full_fx'
        ? 'Full Split'
        : 'Smart Splice',
    voiceSettings.geminiMultiSpeakerMode === 'per_speaker'
      ? 'Per-Speaker'
      : voiceSettings.geminiMultiSpeakerMode === 'multi_only'
        ? 'Multi-Only'
        : 'Auto 2-Spk',
    voiceSettings.geminiHybridMode ? 'Hybrid ON' : null,
    voiceSettings.geminiOverflowToLocal !== false ? '3rd-Spk Local' : null
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] text-[var(--text)] overflow-x-hidden">
      {/* Sleek Sticky Header */}
      <header className="sticky top-0 z-30 min-h-[3.75rem] pt-[env(safe-area-inset-top)] px-3 sm:px-6 ar-header flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={onBack}
            aria-label="Back"
            className="p-2 rounded-xl hover:bg-[var(--chip-hover)] transition shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-semibold tracking-tight leading-none truncate">
              Settings
            </h1>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
              isOnline
                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
            }`}
          >
            {isOnline ? 'Online' : 'Offline'}
          </span>
        </div>
        <button
          onClick={onOpenShortcuts}
          className="px-3 py-1.5 rounded-xl ar-pill text-xs font-medium flex items-center gap-1.5 shrink-0"
        >
          <Keyboard className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Shortcuts (?)</span>
        </button>
      </header>

      <div className="max-w-5xl mx-auto px-3 sm:px-6 py-5 sm:py-7 pb-24">
        {/* Mobile Horizontal Tab Bar */}
        <nav
          aria-label="Settings sections"
          className="md:hidden flex items-center gap-1.5 overflow-x-auto pb-3 mb-4 border-b border-[var(--border)] -mx-3 px-3"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition border ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-transparent shadow-sm'
                    : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:text-[var(--text)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </nav>

        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* Desktop Sticky Sidebar */}
          <aside className="hidden md:block w-56 shrink-0 sticky top-[5rem] space-y-1">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`w-full px-3 py-2 rounded-lg text-left flex items-center gap-2.5 transition border ${
                    active
                      ? 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--text)]'
                      : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--chip-bg)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[var(--text)]' : 'text-[var(--text-dim)]'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium truncate">{t.label}</p>
                    <p className="text-[10px] text-[var(--text-dim)] truncate">{t.desc}</p>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Active Tab Content */}
          <main className="flex-1 min-w-0 w-full space-y-5 text-sm">
            {/* ==================== TAB 1: APPEARANCE ==================== */}
            {activeTab === 'appearance' && (
              <>
                <section className="p-5 rounded-2xl ar-surface space-y-4">
                  <SectionHeading
                    title="Appearance & Themes"
                    subtitle="Mix any Surface Mode (Light, Warm, Soft, Dark, OLED) with any Accent Color or custom hex, or tap a quick preset."
                  />
                  <ThemePicker
                    value={appSettings.appTheme || 'obsidian'}
                    surfaceMode={appSettings.appSurfaceMode}
                    accentColor={appSettings.appAccentColor}
                    onChange={(t) => onSelectAppTheme(t)}
                    onSelectSurface={(s) => onSelectSurface(s)}
                    onSelectAccent={(hex) => onSelectAccent(hex)}
                  />
                </section>

                <section className="p-5 rounded-2xl ar-surface space-y-4">
                  <SectionHeading
                    title="Reader Layout Mode"
                    subtitle="Choose the two-page book spread or continuous vertical scroll. Press L while reading to toggle."
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: 'auto', title: 'Auto', sub: 'Spread on desktop' },
                        { id: 'paged', title: 'Book Spread', sub: '2-page paginated' },
                        { id: 'scrolled', title: 'Infinite Scroll', sub: 'Vertical continuous' }
                      ] as Array<{ id: ReaderFlow; title: string; sub: string }>
                    ).map((opt) => {
                      const active = displaySettings.flow === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDisplaySettings((d) => ({ ...d, flow: opt.id }))}
                          className={`p-3.5 rounded-xl border text-left transition ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]'
                              : 'border-[var(--border)] bg-[var(--surface-2)]/60 text-[var(--text-muted)] hover:bg-[var(--chip-hover)]'
                          }`}
                        >
                          <p className="font-semibold text-xs">{opt.title}</p>
                          <p className="text-[11px] text-[var(--text-dim)] mt-0.5">{opt.sub}</p>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="p-5 rounded-2xl ar-surface space-y-3">
                  <SectionHeading
                    title="Custom Fonts"
                    subtitle="Stored locally in IndexedDB (Literata, Bookerly, OpenDyslexic...)"
                  />
                  <label className="w-full p-3.5 rounded-xl bg-[var(--surface-2)]/60 hover:bg-[var(--chip-hover)] border border-dashed border-[var(--border-strong)] flex items-center justify-between gap-3 cursor-pointer transition">
                    <div>
                      <p className="font-medium text-xs">Import Font (.woff2 / .ttf / .otf)</p>
                      <p className="text-[11px] text-[var(--text-dim)] mt-0.5">
                        Available immediately inside the Reader typography drawer
                      </p>
                    </div>
                    <Upload className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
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
                        <div
                          key={fn.id}
                          className="px-3.5 py-2.5 rounded-xl bg-[var(--surface-2)]/60 border border-[var(--border)] flex items-center justify-between text-xs"
                        >
                          <span className="truncate" style={{ fontFamily: fn.family }}>
                            {fn.family}{' '}
                            <span className="text-[10px] text-[var(--text-dim)]">
                              ({formatBytes(fn.sizeBytes)})
                            </span>
                          </span>
                          <button
                            onClick={() => onDeleteFont?.(fn.id)}
                            aria-label={`Delete font ${fn.family}`}
                            className="p-1 text-[var(--text-muted)] hover:text-rose-400 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}

            {/* ==================== TAB 2: VOICE & TTS ==================== */}
            {activeTab === 'voice' && (
              <>
                <section className="p-5 rounded-2xl ar-surface space-y-4">
                  <SectionHeading
                    title="Full-Cast Voice Engine"
                    subtitle="Select your primary synthesis engine for dialogue and narration."
                  />
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[var(--text-muted)]">Active Voice Engine</span>
                    <select
                      value={voiceSettings.engine}
                      onChange={(e) =>
                        setVoiceSettings((v) => ({ ...v, engine: e.target.value as VoiceSettings['engine'] }))
                      }
                      className={`${INPUT_CLS} text-sm py-2.5`}
                    >
                      <option value="gemini_tts">1. Gemini Flash Native AI TTS (Most Realistic • 30 Voices)</option>
                      <option value="phonon">2. Phonon 31M (Local, ~64 MB, Zero-Latency 24 kHz)</option>
                      <option value="kokoro">3. Kokoro-82M (Local Neural Web Worker, ~86 MB)</option>
                      <option value="edge">4. Custom Edge TTS Proxy (300+ Voices)</option>
                      <option value="orpheus">5. Groq Orpheus TTS (Expressive BYOK • 6 Voices)</option>
                      <option value="webspeech">6. Enhanced Browser Web Speech API (Instant Fallback)</option>
                    </select>
                  </label>

                  {/* Gemini TTS Config */}
                  {voiceSettings.engine === 'gemini_tts' && (
                    <div className="space-y-3 pt-1">
                      <div className={`${SUBCARD_CLS} space-y-3 text-xs`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--text)]">Gemini TTS Model</span>
                          <button
                            onClick={onScanGeminiModels}
                            disabled={scanningModels}
                            className="px-2.5 py-1 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] border border-[var(--border)] disabled:opacity-50 flex items-center gap-1 text-[11px]"
                          >
                            <RefreshCw className={`w-3 h-3 ${scanningModels ? 'animate-spin' : ''}`} />
                            {scanningModels ? 'Scanning...' : 'Scan Models'}
                          </button>
                        </div>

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
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition ${
                                  active
                                    ? 'bg-[var(--accent)] border-transparent text-[var(--accent-ink)]'
                                    : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--chip-hover)]'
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
                            merged.set(
                              m.id,
                              `${m.id}${m.retiringNote ? ` (${m.retiringNote})` : m.tierLabel ? ` · ${m.tierLabel}` : ''}`
                            );
                          }
                          for (const p of KNOWN_GEMINI_TTS_PRESETS) {
                            if (!merged.has(p.id)) {
                              merged.set(p.id, `${p.id} — ${p.label.replace(/^Gemini [\d.]+ /, '')}`);
                            }
                          }
                          const options = Array.from(merged.entries());
                          const isCustom =
                            !!voiceSettings.geminiTtsModel && !merged.has(voiceSettings.geminiTtsModel);
                          return (
                            <div className="grid sm:grid-cols-2 gap-2">
                              <select
                                aria-label="Preferred Gemini TTS model"
                                value={isCustom ? '__custom__' : voiceSettings.geminiTtsModel || ''}
                                onChange={(e) => {
                                  if (e.target.value === '__custom__') return;
                                  setVoiceSettings((v) => ({ ...v, geminiTtsModel: e.target.value }));
                                }}
                                className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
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
                                placeholder="Or custom model ID..."
                                aria-label="Custom Gemini TTS model ID"
                                className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
                              />
                            </div>
                          );
                        })()}

                        <div className="grid sm:grid-cols-2 gap-2">
                          <label className="px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] flex items-center justify-between gap-2 cursor-pointer">
                            <span>Lock selected model</span>
                            <input
                              type="checkbox"
                              checked={!!voiceSettings.geminiTtsLockModel}
                              onChange={(e) =>
                                setVoiceSettings((v) => ({ ...v, geminiTtsLockModel: e.target.checked }))
                              }
                              className="accent-[var(--accent)] w-4 h-4"
                            />
                          </label>
                          <label className="px-3 py-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] flex items-center justify-between gap-2 cursor-pointer">
                            <span>Allow legacy 2.5 fallback</span>
                            <input
                              type="checkbox"
                              checked={!!voiceSettings.geminiTtsAllow25Fallback}
                              onChange={(e) =>
                                setVoiceSettings((v) => ({ ...v, geminiTtsAllow25Fallback: e.target.checked }))
                              }
                              className="accent-[var(--accent)] w-4 h-4"
                            />
                          </label>
                        </div>
                      </div>

                      {/* Shared Gemini API Key Pool (synced directly with AI Casting tab!) */}
                      <div className={`${SUBCARD_CLS} space-y-2.5 text-xs`}>
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-semibold text-[var(--text)]">
                            Shared Gemini API Keys
                          </span>
                          <span className="font-mono text-[10px] text-emerald-400">
                            {parseGeminiKeyList(aiSettings.apiKey, aiSettings.backupApiKeys).length} stored · synced with AI Casting
                          </span>
                        </div>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-[var(--text-muted)]">Primary API Key</span>
                          <input
                            type="password"
                            value={aiSettings.apiKey}
                            onChange={(e) => setAiSettings((s) => ({ ...s, apiKey: e.target.value }))}
                            placeholder="Paste Google AI Studio key (AIza...)..."
                            className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-[var(--text-muted)]">Backup Keys (one per line — auto-rotates on 429 &amp; timeout)</span>
                          <textarea
                            rows={2}
                            value={aiSettings.backupApiKeys || ''}
                            onChange={(e) => setAiSettings((s) => ({ ...s, backupApiKeys: e.target.value }))}
                            placeholder={'AIza... (Key #2)\nAIza... (Key #3)'}
                            autoComplete="off"
                            spellCheck={false}
                            className={`${INPUT_CLS} font-mono bg-[var(--surface)] resize-y`}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={onScanGeminiModels}
                          disabled={scanningModels}
                          className="px-3 py-1.5 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] border border-[var(--border)] text-[11px] font-medium disabled:opacity-50"
                        >
                          {scanningModels ? 'Scanning Models…' : 'Scan Available Gemini Models'}
                        </button>
                      </div>

                      {/* Daily Gemini TTS Usage Meter */}
                      {(() => {
                        const activeId = voiceSettings.geminiTtsModel || 'gemini-3.8-flash-lite-tts';
                        const keyCount = Math.max(
                          1,
                          parseGeminiKeyList(aiSettings.apiKey, aiSettings.backupApiKeys).length
                        );
                        const activeModelUsage = ttsUsage.byModel[activeId];
                        const failedCount = ttsUsage.failed || 0;
                        const totalAttempts = ttsUsage.requests + failedCount + ttsUsage.rateLimits;
                        const estCap = getEstimatedDailyCap(
                          activeId,
                          keyCount,
                          voiceSettings.geminiCustomRpdLimit || 0
                        );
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
                          <div className={`${SUBCARD_CLS} space-y-2 text-xs`}>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="font-semibold text-[var(--text)]">
                                Daily Usage ({ttsUsage.dateKey} PT · {keyCount} {keyCount === 1 ? 'key' : 'keys'})
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => setTtsUsage(getGeminiTtsUsage())}
                                  className="px-2 py-0.5 rounded-md bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] border border-[var(--border)] text-[10px]"
                                >
                                  Refresh
                                </button>
                                <button
                                  onClick={() => {
                                    setTtsUsage(resetGeminiTtsUsage());
                                    onShowToast('Reset local daily Gemini TTS counter.', 'info');
                                  }}
                                  className="px-2 py-0.5 rounded-md bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] border border-[var(--border)] text-[10px]"
                                >
                                  Reset
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)] gap-2 flex-wrap">
                              <span>
                                {ttsUsage.requests} ok
                                {failedCount > 0 ? ` · ${failedCount} err/retry` : ''}
                                {ttsUsage.rateLimits > 0 ? ` · ${ttsUsage.rateLimits}× 429` : ''}
                                {` (${totalAttempts} HTTP)`}
                              </span>
                              <span>
                                {anyExactTokens ? '' : '~'}
                                {ttsUsage.estTokens.toLocaleString()} tok
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-[var(--surface-3)] overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-400'
                                }`}
                                style={{ width: `${Math.max(2, pct)}%` }}
                              />
                            </div>
                            <p className="text-[10px] text-[var(--text-dim)] leading-snug">
                              Est. cap {voiceSettings.geminiCustomRpdLimit ? '' : '~'}
                              {estCap}/day ({remaining} left if separate projects). Resets midnight Pacific Time. Tracks TTS only (excludes AI attribution &amp; other apps).
                            </p>
                            {modelEntries.length > 0 && (
                              <div className="text-[10px] font-mono text-[var(--text-muted)] space-y-0.5 pt-1.5 border-t border-[var(--border)]">
                                {modelEntries.map(([mId, m]) => (
                                  <div key={mId} className="flex justify-between gap-2">
                                    <span className="truncate">{mId}</span>
                                    <span className="shrink-0">
                                      {m.requests} ok{m.failed ? ` · ${m.failed} err` : ''}
                                      {m.rateLimits ? ` · ${m.rateLimits}×429` : ''}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                            {keyEntries.length > 0 && (
                              <div className="text-[10px] font-mono text-[var(--text-dim)] flex flex-wrap gap-x-3 gap-y-0.5 pt-1 border-t border-[var(--border)]">
                                {keyEntries.map(([fp, k], i) => (
                                  <span key={fp}>
                                    K{i + 1}(…{k.last4}): {k.requests} ok{k.failed ? `/${k.failed} err` : ''}
                                    {k.rateLimits ? `/${k.rateLimits}×429` : ''}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Collapsible Advanced Gemini Quota & Splicing Controls */}
                      <div className="rounded-xl bg-[var(--surface-2)]/70 border border-[var(--border)] overflow-hidden text-xs">
                        <button
                          type="button"
                          onClick={() => setGeminiAdvOpen((v) => !v)}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-[var(--chip-bg)] transition text-left"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                            <span className="font-semibold text-[var(--text)]">Quota &amp; Smart Splice Options</span>
                            <span className="text-[10px] text-[var(--text-dim)] truncate hidden sm:inline">
                              {geminiAdvSummary}
                            </span>
                          </div>
                          {geminiAdvOpen ? (
                            <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          )}
                        </button>

                        {geminiAdvOpen && (
                          <div className="p-3.5 border-t border-[var(--border)] space-y-3 bg-[var(--surface)]/40">
                            <p className="text-[10px] text-[var(--text-dim)] leading-snug">
                              Google enforces free-tier TTS caps <strong>per Google Cloud project</strong> (~10–20 RPD on unbilled projects — separate keys in the same project share one pool).
                            </p>

                            <div className="grid sm:grid-cols-2 gap-2.5">
                              <label className="space-y-1">
                                <span className="text-[11px] font-medium text-[var(--text-muted)]">Multi-Speaker Strategy</span>
                                <select
                                  aria-label="Gemini multi-speaker strategy"
                                  value={voiceSettings.geminiMultiSpeakerMode || 'auto'}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({
                                      ...v,
                                      geminiMultiSpeakerMode: e.target.value as VoiceSettings['geminiMultiSpeakerMode']
                                    }))
                                  }
                                  className={`${INPUT_CLS} bg-[var(--surface)]`}
                                >
                                  <option value="auto">Auto (2-speaker batching + fallback)</option>
                                  <option value="per_speaker">Per-Speaker Calls (splits every speaker/box — most RPD!)</option>
                                  <option value="multi_only">Multi-Only (Max quota saver, no burst split)</option>
                                </select>
                              </label>

                              <label className="space-y-1">
                                <span className="text-[11px] font-medium text-[var(--text-muted)]">Gemini Call Budget</span>
                                <select
                                  aria-label="Gemini call budget mode"
                                  value={voiceSettings.geminiQuotaMode || 'balanced'}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({
                                      ...v,
                                      geminiQuotaMode: e.target.value as 'balanced' | 'ultra_saver' | 'full_fx'
                                    }))
                                  }
                                  className={`${INPUT_CLS} bg-[var(--surface)]`}
                                >
                                  <option value="ultra_saver">Smart Splice Max (100% SFX + FX, max packing)</option>
                                  <option value="balanced">Smart Splice (100% SFX + FX, recommended)</option>
                                  <option value="full_fx">Full Split (per-line Gemini style, most calls)</option>
                                </select>
                              </label>
                            </div>

                            <div className="rounded-xl bg-[var(--surface)] border border-[var(--border)] divide-y divide-[var(--border)]">
                              <label className="px-3 py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                                <span>Hybrid Mode (Gemini dialogue + local narration, saves ~65%)</span>
                                <input
                                  type="checkbox"
                                  checked={!!voiceSettings.geminiHybridMode}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({ ...v, geminiHybridMode: e.target.checked }))
                                  }
                                  className="accent-[var(--accent)] w-4 h-4 shrink-0"
                                />
                              </label>
                              <label className="px-3 py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                                <span>3rd+ speaker local overflow (short interjections voiced locally, 0 extra calls)</span>
                                <input
                                  type="checkbox"
                                  checked={voiceSettings.geminiOverflowToLocal !== false}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({ ...v, geminiOverflowToLocal: e.target.checked }))
                                  }
                                  className="accent-[var(--accent)] w-4 h-4 shrink-0"
                                />
                              </label>
                              <label className="px-3 py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                                <span>Don&apos;t split Gemini chunks on SFX (saves API calls, reads SFX aloud)</span>
                                <input
                                  type="checkbox"
                                  checked={!!voiceSettings.geminiSkipSfxSplit}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({ ...v, geminiSkipSfxSplit: e.target.checked }))
                                  }
                                  className="accent-[var(--accent)] w-4 h-4 shrink-0"
                                />
                              </label>
                              <label className="px-3 py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                                <span>Guard free tier (block split burst fallback)</span>
                                <input
                                  type="checkbox"
                                  checked={!!voiceSettings.geminiDisableSplitFallback}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({ ...v, geminiDisableSplitFallback: e.target.checked }))
                                  }
                                  className="accent-[var(--accent)] w-4 h-4 shrink-0"
                                />
                              </label>
                            </div>

                            {(voiceSettings.geminiHybridMode || voiceSettings.geminiOverflowToLocal !== false) && (
                              <label className="flex items-center justify-between gap-2 px-1">
                                <span className="text-[var(--text-muted)]">Local engine (narration / 3rd speaker)</span>
                                <select
                                  aria-label="Hybrid local narration engine"
                                  value={voiceSettings.geminiHybridLocalEngine || 'phonon'}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({
                                      ...v,
                                      geminiHybridLocalEngine: e.target.value as 'phonon' | 'kokoro'
                                    }))
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs outline-none"
                                >
                                  <option value="phonon">Phonon 31M</option>
                                  <option value="kokoro">Kokoro-82M</option>
                                </select>
                              </label>
                            )}

                            <div className="grid grid-cols-2 gap-2.5">
                              <label className="space-y-1">
                                <span className="text-[10px] text-[var(--text-dim)]">Real RPD / project (0=auto)</span>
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
                                  className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="text-[10px] text-[var(--text-dim)]">Max chars / call</span>
                                <input
                                  type="number"
                                  min={1200}
                                  max={4800}
                                  step={200}
                                  value={voiceSettings.geminiMaxChunkChars || 4200}
                                  onChange={(e) =>
                                    setVoiceSettings((v) => ({
                                      ...v,
                                      geminiMaxChunkChars: Math.max(
                                        1200,
                                        Math.min(4800, Number(e.target.value) || 4200)
                                      )
                                    }))
                                  }
                                  className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
                                />
                              </label>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Phonon 31M / Kokoro Config */}
                  {(voiceSettings.engine === 'phonon' || voiceSettings.engine === 'kokoro') && (() => {
                    const localEng = voiceSettings.engine as 'phonon' | 'kokoro';
                    const st = workerStatuses?.[localEng] || workerStatus;
                    const isCached = !!cachedLocalModels?.[localEng];
                    const isLoading = st.state === 'loading';
                    const isReady = st.state === 'ready';
                    return (
                      <div className={`${SUBCARD_CLS} space-y-2.5 text-xs`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">
                            {localEng === 'phonon'
                              ? 'Gradium Phonon 31M (Apache 2.0)'
                              : 'Kokoro-82M ONNX (Web Worker)'}
                          </span>
                          <button
                            onClick={() => onPreloadLocalModel(localEng)}
                            disabled={isLoading}
                            className={`px-3 py-1.5 rounded-lg disabled:opacity-60 font-medium transition ${
                              isReady
                                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:opacity-90'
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
                        <p className="text-[var(--text-muted)] leading-relaxed">
                          {localEng === 'phonon'
                            ? 'Runs 100% locally in a browser worker (~64 MB cached in Cache API). Loads all 26 English character voices on demand (~250 KB each).'
                            : 'Runs locally via onnxruntime WASM q8 inside a dedicated Web Worker (~86 MB cached, 28 English voices). Automatically falls back to Browser TTS if unavailable.'}
                        </p>
                        {isCached && st.state === 'idle' && (
                          <p className="text-emerald-400 text-[11px]">
                            Previously downloaded — tap &ldquo;Load from Cache&rdquo; to warm it up instantly.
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
                                    : 'text-amber-400'
                              }
                            >
                              {st.message}
                            </p>
                            {isLoading && (
                              <div className="w-full h-1.5 rounded-full bg-[var(--surface-3)] overflow-hidden">
                                <div
                                  className="h-full bg-[var(--accent)] transition-all"
                                  style={{ width: `${Math.max(4, st.progress ?? 12)}%` }}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Groq Orpheus Config */}
                  {voiceSettings.engine === 'orpheus' && (
                    <div className={`${SUBCARD_CLS} space-y-2.5 text-xs`}>
                      <span className="font-semibold block">
                        Groq Orpheus TTS (<code>canopylabs/orpheus-v1-english</code>)
                      </span>
                      <input
                        type="password"
                        value={voiceSettings.groqTtsApiKey || ''}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, groqTtsApiKey: e.target.value }))}
                        placeholder="Groq API key (gsk_...) — leave blank if Groq is your AI key"
                        aria-label="Groq Orpheus TTS API key"
                        className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
                      />
                      <label className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-muted)]">Narrator voice</span>
                        <select
                          aria-label="Narrator Orpheus voice"
                          value={voiceSettings.narratorOrpheusVoice || 'troy'}
                          onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorOrpheusVoice: e.target.value }))}
                          className="bg-[var(--surface)] border border-[var(--border)] px-2.5 py-1.5 rounded-lg text-xs outline-none"
                        >
                          {['troy', 'austin', 'daniel', 'autumn', 'diana', 'hannah'].map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p className="text-[10px] text-[var(--text-dim)]">
                        Accept model terms once in <code>console.groq.com</code>. Supports inline tags (<code>[whisper]</code>, <code>[dramatic]</code>). Free tier: ~10 RPM / 100 RPD, 200-char limit/request.
                      </p>
                    </div>
                  )}

                  {/* Edge TTS Proxy Config */}
                  {voiceSettings.engine === 'edge' && (
                    <input
                      value={voiceSettings.edgeProxyUrl}
                      onChange={(e) => setVoiceSettings((v) => ({ ...v, edgeProxyUrl: e.target.value }))}
                      placeholder="https://your-worker.workers.dev/tts"
                      className={INPUT_CLS}
                    />
                  )}
                </section>

                <section className="p-5 rounded-2xl ar-surface space-y-3">
                  <SectionHeading
                    title="Narrator Voice"
                    subtitle="Default voice used for 3rd-person narration on each engine."
                  />
                  <div className="grid sm:grid-cols-3 gap-2.5 text-xs">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-muted)]">Gemini</span>
                      <select
                        aria-label="Narrator Gemini voice"
                        value={voiceSettings.narratorGeminiVoice || 'Charon'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, narratorGeminiVoice: e.target.value }))
                        }
                        className={INPUT_CLS}
                      >
                        {GEMINI_VOICE_POOL.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.id} ({g.gender})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-muted)]">Kokoro</span>
                      <select
                        aria-label="Narrator Kokoro voice"
                        value={voiceSettings.narratorKokoroVoice || 'am_michael'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, narratorKokoroVoice: e.target.value }))
                        }
                        className={INPUT_CLS}
                      >
                        {KOKORO_DEFAULT_VOICES.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.id} ({k.gender})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-muted)]">Phonon</span>
                      <select
                        aria-label="Narrator Phonon voice"
                        value={voiceSettings.narratorPhononVoice || 'Hugh'}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, narratorPhononVoice: e.target.value }))
                        }
                        className={INPUT_CLS}
                      >
                        {PHONON_DEFAULT_VOICES.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.id} ({p.gender})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </section>

                <section className="p-5 rounded-2xl ar-surface space-y-3">
                  <SectionHeading
                    title="Playback & Buffering"
                    subtitle="Control chunking, turn pacing, and automatic offline prefetching."
                  />
                  <div className="rounded-xl bg-[var(--surface-2)]/60 border border-[var(--border)] divide-y divide-[var(--border)] text-xs">
                    <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <span>Auto-cache next {voiceSettings.autoCacheCount || 3} ch. on Wi-Fi (local only)</span>
                      <input
                        type="checkbox"
                        checked={!!voiceSettings.autoCacheOnWifi}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, autoCacheOnWifi: e.target.checked }))
                        }
                        className="accent-[var(--accent)] w-4 h-4"
                      />
                    </label>
                    <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <span>Auto page turn with audio</span>
                      <input
                        type="checkbox"
                        checked={voiceSettings.autoPageTurn}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, autoPageTurn: e.target.checked }))}
                        className="accent-[var(--accent)] w-4 h-4"
                      />
                    </label>
                    <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <span>Merge same-speaker lines</span>
                      <input
                        type="checkbox"
                        checked={voiceSettings.mergeSameSpeaker}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, mergeSameSpeaker: e.target.checked }))
                        }
                        className="accent-[var(--accent)] w-4 h-4"
                      />
                    </label>
                    <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                      <span>Lookahead buffer</span>
                      <select
                        value={voiceSettings.prefetchCount}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, prefetchCount: Number(e.target.value) }))
                        }
                        className="bg-[var(--surface)] border border-[var(--border)] px-2.5 py-1 rounded-lg outline-none"
                      >
                        <option value={2}>2 segments</option>
                        <option value={3}>3 segments</option>
                        <option value={4}>4 segments</option>
                      </select>
                    </div>
                    <div className="px-3.5 py-3 flex items-center justify-between gap-3">
                      <span>Turn gap</span>
                      <select
                        value={voiceSettings.gapMs}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, gapMs: Number(e.target.value) }))}
                        className="bg-[var(--surface)] border border-[var(--border)] px-2.5 py-1 rounded-lg outline-none"
                      >
                        <option value={40}>40 ms (tight)</option>
                        <option value={80}>80 ms (natural)</option>
                        <option value={140}>140 ms (relaxed)</option>
                        <option value={220}>220 ms (slow)</option>
                      </select>
                    </div>
                  </div>
                </section>
              </>
            )}

            {/* ==================== TAB 3: SOUND & FX ==================== */}
            {activeTab === 'sound' && (
              <>
                <section className="p-5 rounded-2xl ar-surface space-y-4">
                  <SectionHeading
                    title="Sound Effects & Acoustic FX"
                    subtitle="Applies live and bakes into newly cached offline WAVs (delete an old WAV to re-bake)."
                  />

                  <div className="rounded-xl bg-[var(--surface-2)]/60 border border-[var(--border)] divide-y divide-[var(--border)] text-xs">
                    <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <span>Real CC0 sound effects (cough, clash, rumble...)</span>
                      <input
                        type="checkbox"
                        checked={voiceSettings.sfxEnabled !== false}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, sfxEnabled: e.target.checked }))}
                        className="accent-[var(--accent)] w-4 h-4"
                      />
                    </label>
                    <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <span>Acoustic FX (thought / spirit-comm / deity)</span>
                      <input
                        type="checkbox"
                        checked={voiceSettings.modeFxEnabled !== false}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, modeFxEnabled: e.target.checked }))}
                        className="accent-[var(--accent)] w-4 h-4"
                      />
                    </label>
                    <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <span>Chapter transition stinger chime (soft G4+D5)</span>
                      <input
                        type="checkbox"
                        checked={!!voiceSettings.chapterStingers}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, chapterStingers: e.target.checked }))}
                        className="accent-[var(--accent)] w-4 h-4"
                      />
                    </label>
                    <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <span>Mid-chapter ambient crossfades</span>
                      <input
                        type="checkbox"
                        checked={voiceSettings.midChapterAmbient !== false}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, midChapterAmbient: e.target.checked }))}
                        className="accent-[var(--accent)] w-4 h-4"
                      />
                    </label>
                  </div>

                  {/* Independent SFX Volume & Dramatic Scene-Break Pause (#3 & #8) */}
                  <div className={`${SUBCARD_CLS} space-y-3 text-xs`}>
                    <label className="flex items-center gap-3">
                      <span className="shrink-0 text-[var(--text-muted)] w-32">SFX Volume</span>
                      <input
                        type="range"
                        aria-label="Sound effects master volume"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={voiceSettings.sfxVolume ?? 1.0}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, sfxVolume: Number(e.target.value) }))}
                        className="flex-1 accent-[var(--accent)]"
                      />
                      <span className="w-11 text-right font-mono font-medium">
                        {Math.round((voiceSettings.sfxVolume ?? 1.0) * 100)}%
                      </span>
                    </label>
                    <label className="flex items-center gap-3">
                      <span className="shrink-0 text-[var(--text-muted)] w-32">Scene Break Pause</span>
                      <input
                        type="range"
                        aria-label="Dramatic pause after scene breaks for local engines"
                        min={0}
                        max={1200}
                        step={100}
                        value={voiceSettings.sceneBreakPauseMs ?? 420}
                        onChange={(e) => setVoiceSettings((v) => ({ ...v, sceneBreakPauseMs: Number(e.target.value) }))}
                        className="flex-1 accent-[var(--accent)]"
                      />
                      <span className="w-11 text-right font-mono font-medium">
                        {voiceSettings.sceneBreakPauseMs ?? 420}ms
                      </span>
                    </label>
                    <p className="text-[10px] text-[var(--text-dim)]">
                      Scene break pause applies to local engines (Phonon / Kokoro / Web Speech) on <code>***</code> / <code>---</code> breaks; Gemini TTS paces emotion natively.
                    </p>
                  </div>

                  {/* Interactive FX Audition Strip (#3 — 0 API calls) */}
                  {onAuditionFx && (
                    <div className={`${SUBCARD_CLS} space-y-2 text-xs`}>
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--text)]">Interactive FX Audition</span>
                        <span className="text-[10px] text-[var(--text-dim)]">0 API calls · local preview</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { id: 'none', label: 'Dry' },
                            { id: 'thought', label: 'Thought' },
                            { id: 'telepathy', label: 'Telepathy' },
                            { id: 'ethereal', label: 'Ethereal' },
                            { id: 'crystalline', label: 'Crystalline' },
                            { id: 'radio', label: 'Radio' },
                            { id: 'hall', label: 'Hall' },
                            { id: 'narration_intimate', label: '1st-POV Narr.' },
                            { id: 'dialogue_projected', label: '1st-POV Dial.' }
                          ] as const
                        ).map((fx) => (
                          <button
                            key={fx.id}
                            type="button"
                            onClick={() => onAuditionFx(fx.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] text-[11px] flex items-center gap-1 transition"
                          >
                            <Play className="w-2.5 h-2.5 fill-current" /> {fx.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {voiceSettings.modeFxEnabled !== false && (
                    <div className={`${SUBCARD_CLS} space-y-3 text-xs`}>
                      <label className="flex items-center gap-3">
                        <span className="shrink-0 text-[var(--text-muted)]">FX Intensity</span>
                        <input
                          type="range"
                          aria-label="Acoustic FX intensity"
                          min={0.2}
                          max={2.0}
                          step={0.1}
                          value={voiceSettings.modeFxIntensity ?? 1.0}
                          onChange={(e) =>
                            setVoiceSettings((v) => ({ ...v, modeFxIntensity: Number(e.target.value) }))
                          }
                          className="flex-1 accent-[var(--accent)]"
                        />
                        <span className="w-10 text-right font-mono font-medium">
                          {Math.round((voiceSettings.modeFxIntensity ?? 1.0) * 100)}%
                        </span>
                      </label>

                      <div className="grid sm:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[11px] text-[var(--text-muted)]">Box / Spirit-Comm FX</span>
                          <select
                            aria-label="Box and spirit communication effect"
                            value={voiceSettings.boxFxStyle || 'telepathy'}
                            onChange={(e) =>
                              setVoiceSettings((v) => ({
                                ...v,
                                boxFxStyle: e.target.value as NonNullable<VoiceSettings['boxFxStyle']>
                              }))
                            }
                            className={`${INPUT_CLS} bg-[var(--surface)]`}
                          >
                            <option value="telepathy">Telepathy (crisp close voice)</option>
                            <option value="ethereal">Ethereal (airy shimmer)</option>
                            <option value="crystalline">Crystalline (spirit-stone ring)</option>
                            <option value="radio">Radio / System (bandpass)</option>
                            <option value="hall">Hall Reverb (cathedral)</option>
                            <option value="off">Off (plain dry voice)</option>
                          </select>
                        </label>

                        <div className="space-y-1">
                          <span className="text-[11px] text-[var(--text-muted)] block">Kwang / Impact SFX</span>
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
                              className={`${INPUT_CLS} bg-[var(--surface)]`}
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
                                const mapped: SfxKind = style === 'clash' ? 'sword_clash' : style;
                                playSfxPreview(mapped, style === 'clash' ? 2 : 1);
                              }}
                              title="Play selected Kwang sound"
                              aria-label="Play selected Kwang sound"
                              className="p-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] shrink-0"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                <section className="p-5 rounded-2xl ar-surface space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <SectionHeading
                      title="Ambient Scene Soundscapes"
                      subtitle="Free subtle background bed with auto speech ducking & vocal EQ carve."
                    />
                    <input
                      type="checkbox"
                      aria-label="Enable ambient soundscapes"
                      checked={!!voiceSettings.ambientEnabled}
                      onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientEnabled: e.target.checked }))}
                      className="accent-[var(--accent)] w-4 h-4 shrink-0"
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3 text-xs pt-1">
                    <select
                      aria-label="Ambient soundscape mode"
                      value={voiceSettings.ambientMode || 'auto'}
                      onChange={(e) =>
                        setVoiceSettings((v) => ({
                          ...v,
                          ambientMode: e.target.value as AmbientSoundscapeId
                        }))
                      }
                      className={INPUT_CLS}
                    >
                      {AMBIENT_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
                      <span className="text-[11px] text-[var(--text-muted)] shrink-0">Vol</span>
                      <input
                        type="range"
                        min={0.02}
                        max={0.45}
                        step={0.02}
                        value={voiceSettings.ambientVolume ?? 0.34}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, ambientVolume: Number(e.target.value) }))
                        }
                        className="flex-1 accent-[var(--accent)]"
                      />
                      <span className="font-mono text-[11px] w-8 text-right">
                        {Math.round((voiceSettings.ambientVolume ?? 0.34) * 100)}%
                      </span>
                    </label>
                  </div>

                  {/* Auto-Detect Ambient Mix + Manual Layer 2 Bed */}
                  <div className="pt-2 border-t border-[var(--border)] space-y-2.5 text-xs">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <div>
                        <p className="font-medium">Auto-detect ambient mix (2 layers)</p>
                        <p className="text-[10px] text-[var(--text-dim)]">
                          Automatically blends primary + secondary scene beds (e.g. storm + wind, tavern + fire)
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={!!voiceSettings.ambientAutoMix}
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, ambientAutoMix: e.target.checked }))
                        }
                        className="accent-[var(--accent)] w-4 h-4 shrink-0"
                      />
                    </label>
                    {!voiceSettings.ambientAutoMix && (
                      <div className="grid sm:grid-cols-2 gap-3">
                        <select
                          aria-label="Layer 2 ambient bed"
                          value={voiceSettings.ambientLayer2Mode || 'none'}
                          onChange={(e) =>
                            setVoiceSettings((v) => ({
                              ...v,
                              ambientLayer2Mode: e.target.value as AmbientSoundscapeId
                            }))
                          }
                          className={INPUT_CLS}
                        >
                          <option value="none">Layer 2: Off</option>
                          {AMBIENT_OPTIONS.filter((o) => o.id !== 'auto' && o.id !== 'none').map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              Layer 2: {opt.label}
                            </option>
                          ))}
                        </select>
                        <label className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--surface-2)] border border-[var(--border)]">
                          <span className="text-[11px] text-[var(--text-muted)] shrink-0">L2</span>
                          <input
                            type="range"
                            min={0.02}
                            max={0.40}
                            step={0.02}
                            value={voiceSettings.ambientLayer2Volume ?? 0.16}
                            onChange={(e) =>
                              setVoiceSettings((v) => ({ ...v, ambientLayer2Volume: Number(e.target.value) }))
                            }
                            className="flex-1 accent-[var(--accent)]"
                          />
                          <span className="font-mono text-[11px] w-8 text-right">
                            {Math.round((voiceSettings.ambientLayer2Volume ?? 0.16) * 100)}%
                          </span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Master Voice EQ Preset */}
                  <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-medium">Master Voice EQ Preset</p>
                      <p className="text-[10px] text-[var(--text-dim)]">Subtle tone shaping on the persistent AudioContext bus</p>
                    </div>
                    <select
                      aria-label="Master Voice EQ Preset"
                      value={voiceSettings.masterEqPreset || 'flat'}
                      onChange={(e) =>
                        setVoiceSettings((v) => ({
                          ...v,
                          masterEqPreset: e.target.value as VoiceSettings['masterEqPreset']
                        }))
                      }
                      className={`${INPUT_CLS} sm:w-44`}
                    >
                      <option value="flat">Flat (Default)</option>
                      <option value="warm_night">Warm Night</option>
                      <option value="crisp_speech">Crisp Speech</option>
                      <option value="vocal_boost">Vocal Boost</option>
                    </select>
                  </div>
                </section>

                <SfxLibraryPanel
                  kwangStyle={voiceSettings.kwangStyle || 'metal_hit'}
                  onSelectKwangStyle={(style) => setVoiceSettings((v) => ({ ...v, kwangStyle: style }))}
                />
              </>
            )}

            {/* ==================== TAB 4: AI CASTING ==================== */}
            {activeTab === 'ai' && (
              <>
              <section className="p-5 rounded-2xl ar-surface space-y-4">
                <SectionHeading
                  title="External AI Full-Book Script Builder"
                  subtitle="Copy one prompt, attach your EPUB in Gemini/ChatGPT/Claude, and import the returned .json bundle — zero API calls used."
                />
                <div className={`${SUBCARD_CLS} space-y-3 text-xs`}>
                  <div className="space-y-1">
                    <p className="font-semibold text-[var(--text)] flex items-center gap-1.5">
                      <FileJson className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      Full-EPUB Analysis Prompt (.json Bundle v1)
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                      Includes live catalogs for all 30 Gemini, 28 Kokoro &amp; 26 Phonon voices, 18 ambient scenes, SFX kinds, POV/narrator merge rules, age/personality depth tuning, and numbered multi-part <strong>.zip</strong> packaging for 1,000+ chapter novels.
                      {activeBook ? (
                        <span className="block mt-1 font-mono text-[10px]" style={{ color: 'var(--accent-2)' }}>
                          Pre-filled for: {activeBook.title} ({activeBook.totalChapters} ch.)
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const prompt = generateFullBookAnalysisPrompt(activeBook);
                        try {
                          await navigator.clipboard.writeText(prompt);
                          setPromptCopied(true);
                          setTimeout(() => setPromptCopied(false), 2200);
                          onShowToast('Copied full-EPUB AI analysis prompt to clipboard!', 'success');
                        } catch {
                          onShowToast('Clipboard blocked — try allowing clipboard access.', 'error');
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold flex items-center gap-2 hover:opacity-90 transition"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {promptCopied ? 'Copied Prompt!' : 'Copy Full-EPUB Prompt'}
                    </button>
                    <label className="px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] text-xs font-medium flex items-center gap-1.5 cursor-pointer transition">
                      <Upload className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                      Upload .json / .zip
                      <input
                        type="file"
                        accept=".json,.gz,.zip"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onImportBackup(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {onImportBundleText && (
                      <button
                        type="button"
                        onClick={() => setPasteJsonOpen((v) => !v)}
                        className="px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] text-xs font-medium transition"
                      >
                        {pasteJsonOpen ? 'Hide Paste Box' : 'Paste JSON'}
                      </button>
                    )}
                  </div>
                  {pasteJsonOpen && onImportBundleText && (
                    <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                      <textarea
                        rows={5}
                        value={pasteJsonDraft}
                        onChange={(e) => setPasteJsonDraft(e.target.value)}
                        placeholder='Paste the JSON bundle returned by Gemini/ChatGPT/Claude here (markdown ```json fences are auto-stripped)...'
                        spellCheck={false}
                        className={`${INPUT_CLS} font-mono text-[11px] bg-[var(--surface)] resize-y`}
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPasteJsonDraft('');
                            setPasteJsonOpen(false);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[11px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={!pasteJsonDraft.trim()}
                          onClick={() => {
                            onImportBundleText(pasteJsonDraft);
                            setPasteJsonDraft('');
                            setPasteJsonOpen(false);
                          }}
                          className="px-3.5 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-semibold disabled:opacity-40"
                        >
                          Import Bundle
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Bundle Merger Utility (#12 — Merger only) */}
              <section className="p-5 rounded-2xl ar-surface space-y-3 text-xs">
                <SectionHeading
                  title="Bundle Merger (Combine part*.json)"
                  subtitle="Merge multiple partial outputs from Gemini/ChatGPT/Claude into a single clean bundle."
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3.5 py-2 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] hover:bg-[var(--chip-hover)] font-medium inline-flex items-center gap-1.5 cursor-pointer transition">
                    <GitMerge className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    Select Multiple .json / .gz / .zip Files
                    <input
                      type="file"
                      multiple
                      accept=".json,.gz,.zip"
                      className="hidden"
                      onChange={async (e) => {
                        const files = Array.from(e.target.files || []);
                        e.target.value = '';
                        if (files.length === 0) return;
                        if (files.length === 1 && !files[0].name.toLowerCase().endsWith('.zip')) {
                          onShowToast('Pick 2 or more bundle part files (or 1 .zip archive) to merge.', 'info');
                          return;
                        }
                        try {
                          const list: AetherBookBundle[] = [];
                          for (const f of files) {
                            if (f.name.toLowerCase().endsWith('.zip')) {
                              const z = await extractAndMergeBundlesFromZip(f);
                              list.push(z.bundle);
                              continue;
                            }
                            const txt = await decompressBackupFile(f);
                            const p = detectAndParseUploadedJson(txt);
                            if (p.kind === 'bundle') list.push(p.bundle);
                          }
                          if (!list.length) {
                            onShowToast('No valid bundle files found.', 'error');
                            return;
                          }
                          const merged = mergeMultipleBundles(list);
                          setMergedPreview({ bundle: merged, fileCount: list.length });
                          onShowToast(`Combined ${list.length} file(s) — ready to export or apply.`, 'success');
                        } catch {
                          onShowToast('Could not parse one or more selected files.', 'error');
                        }
                      }}
                    />
                  </label>
                </div>
                {mergedPreview && (
                  <div className={`${SUBCARD_CLS} flex flex-wrap items-center justify-between gap-2`}>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Merged <strong>{mergedPreview.fileCount}</strong> files ·{' '}
                      <strong>{mergedPreview.bundle.characters?.length || 0}</strong> chars ·{' '}
                      <strong>{Object.keys(mergedPreview.bundle.chapters || {}).length}</strong> ch. ·{' '}
                      <strong>{Object.keys(mergedPreview.bundle.chapterEmotions || {}).length}</strong> emotion ch.
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const jsonStr = JSON.stringify(mergedPreview.bundle, null, 2);
                          const blob = await compressStringToGzipBlob(jsonStr);
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          const ext = typeof CompressionStream === 'function' ? 'json.gz' : 'json';
                          a.download = `${(mergedPreview.bundle.title || 'merged_bundle').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 36)}.${ext}`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] font-medium inline-flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> Download .gz
                      </button>
                      {onImportBundleText && (
                        <button
                          type="button"
                          onClick={() => {
                            onImportBundleText(JSON.stringify(mergedPreview.bundle));
                            setMergedPreview(null);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                        >
                          Apply to Book
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>

              <section className="p-5 rounded-2xl ar-surface space-y-4">
                <SectionHeading
                  title="AI Speaker Attribution & Flash Failover"
                  subtitle="API keys stay strictly inside your browser's localStorage."
                />

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[var(--text-muted)]">Provider</span>
                  <select
                    value={aiSettings.provider}
                    onChange={(e) =>
                      setAiSettings((s) => ({ ...s, provider: e.target.value as AiSettings['provider'] }))
                    }
                    className={`${INPUT_CLS} text-sm py-2.5`}
                  >
                    <option value="local">Local Heuristics (Zero Setup, 100% Free)</option>
                    <option value="gemini">Google AI Studio (Gemini Flash-First + Auto-Failover)</option>
                    <option value="groq">Groq (Free Tier Auto-Failover)</option>
                    <option value="openrouter">OpenRouter (:free Auto-Failover)</option>
                  </select>
                </label>

                {aiSettings.provider !== 'local' && (
                  <div className={`${SUBCARD_CLS} space-y-3 text-xs`}>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--text-muted)]">Primary API Key</span>
                      <input
                        type="password"
                        value={aiSettings.apiKey}
                        onChange={(e) => setAiSettings((s) => ({ ...s, apiKey: e.target.value }))}
                        placeholder="Paste free API key..."
                        className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
                      />
                    </label>

                    {aiSettings.provider === 'gemini' && (
                      <label className="block space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                          <span>Backup Gemini API Keys (one per line — auto-rotates on 429)</span>
                          <span className="font-mono text-[10px] text-emerald-400">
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
                          className={`${INPUT_CLS} font-mono bg-[var(--surface)] resize-y`}
                        />
                        <p className="text-[10px] text-[var(--text-dim)]">
                          Each key&apos;s daily exhaustion is tracked separately and resets automatically each day.
                        </p>
                      </label>
                    )}

                    {aiSettings.provider === 'gemini' ? (
                      <div className="space-y-2.5">
                        <button
                          onClick={onScanGeminiModels}
                          disabled={scanningModels}
                          className="px-4 py-2 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold flex items-center gap-2 disabled:opacity-50 hover:opacity-90 transition"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${scanningModels ? 'animate-spin' : ''}`} />
                          {scanningModels ? 'Scanning Models...' : 'Scan & Rank Available Gemini Models'}
                        </button>

                        {geminiTextPool.length > 0 && (
                          <div>
                            <p className="text-[11px] text-[var(--text-muted)] mb-1">
                              Text Attribution Priority (Flash-Lite → Flash → Pro):
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {geminiTextPool.slice(0, 8).map((m, i) => (
                                <span
                                  key={m.id}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono ${
                                    m.status === 'active'
                                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                                      : m.status === 'cooldown'
                                        ? 'bg-amber-500/20 text-amber-400'
                                        : m.status === 'unavailable'
                                          ? 'bg-rose-500/20 text-rose-400 line-through'
                                          : 'bg-[var(--chip-bg)] text-[var(--text-muted)]'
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
                            <p className="text-[11px] text-[var(--text-muted)] mb-1">
                              Gemini TTS Priority (Flash-Lite TTS → Flash TTS):
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {geminiTtsPool.map((m, i) => (
                                <span
                                  key={m.id}
                                  title={m.retiringNote}
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono ${
                                    m.retiringNote
                                      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                      : 'bg-[var(--accent-soft)] text-[var(--text)] border border-[var(--accent)]/30'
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
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--text-muted)]">Preferred Model (optional)</span>
                        <input
                          value={aiSettings.customModel}
                          onChange={(e) => setAiSettings((s) => ({ ...s, customModel: e.target.value }))}
                          placeholder={
                            aiSettings.provider === 'groq'
                              ? 'llama-3.1-8b-instant'
                              : 'google/gemma-3-27b-it:free'
                          }
                          className={`${INPUT_CLS} font-mono bg-[var(--surface)]`}
                        />
                      </label>
                    )}
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3 text-xs">
                  <div className={`${SUBCARD_CLS} space-y-2.5`}>
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[var(--text)]">LLM Batch Size</span>
                      <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                        {aiSettings.batchSize || 10} ch.
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[10, 15, 25].map((n) => (
                        <button
                          key={n}
                          onClick={() => setAiSettings((s) => ({ ...s, batchSize: n }))}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition border ${
                            (aiSettings.batchSize || 10) === n
                              ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-transparent'
                              : 'bg-[var(--surface)] text-[var(--text-muted)] border-[var(--border)] hover:bg-[var(--chip-hover)]'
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
                        className="w-16 px-2 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[11px] font-mono outline-none"
                      />
                    </div>
                  </div>
                  <div className={`${SUBCARD_CLS} space-y-2`}>
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[var(--text)]">API Call Pacing</span>
                      <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                        {aiSettings.batchDelaySec || 5}s / ch.
                      </span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={15}
                      step={1}
                      aria-label="Delay between LLM calls in seconds"
                      value={aiSettings.batchDelaySec || 5}
                      onChange={(e) => setAiSettings((s) => ({ ...s, batchDelaySec: Number(e.target.value) }))}
                      className="w-full accent-[var(--accent)]"
                    />
                    <p className="text-[10px] text-[var(--text-dim)]">
                      Progress saves after every chapter so HTTP 429 pauses cleanly without losing work.
                    </p>
                  </div>
                </div>
              </section>
              </>
            )}

            {/* ==================== TAB 5: STORAGE & APP ==================== */}
            {activeTab === 'storage' && (
              <>
                {/* Reading & Audio Insights Card (#17) */}
                {(() => {
                  const totalMin = Math.round((readingStats?.totalReadingMs || 0) / 60000);
                  const wordsRead = readingStats?.totalWordsRead || 0;
                  const chLeft = activeBook
                    ? Math.max(0, activeBook.totalChapters - 1 - (activeBook.currentChapterIndex || 0))
                    : 0;
                  const daysTracked = Math.max(1, Object.keys(readingStats?.dailyWords || {}).length);
                  const avgWordsPerDay = Math.max(500, Math.round(wordsRead / daysTracked));
                  const estFinishDays = chLeft > 0 ? Math.max(1, Math.ceil((chLeft * 2200) / avgWordsPerDay)) : 0;
                  const estFinishDate =
                    estFinishDays > 0
                      ? new Date(Date.now() + estFinishDays * 86400000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                      : '—';
                  const quotaPct = stats?.quotaBytes
                    ? Math.min(100, Math.round(((stats.usageBytes || 0) / stats.quotaBytes) * 100))
                    : 0;
                  return (
                    <section className="p-5 rounded-2xl ar-surface space-y-3.5 text-xs">
                      <SectionHeading
                        title="Reading & Audio Insights"
                        subtitle={activeBook ? `Active book: ${activeBook.title}` : 'Local reading pace & storage overview.'}
                      />
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {[
                          { label: 'Streak', val: `${readingStats?.streakDays || 0}d` },
                          { label: 'Time Read', val: `${totalMin} min` },
                          { label: 'Words Read', val: wordsRead.toLocaleString() },
                          { label: 'Est. Finish', val: activeBook ? (chLeft === 0 ? 'Done' : estFinishDate) : '—' }
                        ].map((it) => (
                          <div key={it.label} className={SUBCARD_CLS}>
                            <p className="text-[10px] text-[var(--text-dim)]">{it.label}</p>
                            <p className="text-sm font-semibold mt-0.5 font-mono">{it.val}</p>
                          </div>
                        ))}
                      </div>
                      {stats?.quotaBytes ? (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[10px] text-[var(--text-dim)] font-mono">
                            <span>Audio + EPUB Storage ({formatBytes(stats.usageBytes || 0)})</span>
                            <span>{quotaPct}% of {formatBytes(stats.quotaBytes)}</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-[var(--surface-3)] overflow-hidden">
                            <div
                              className="h-full bg-[var(--accent)] transition-all"
                              style={{ width: `${Math.max(2, quotaPct)}%` }}
                            />
                          </div>
                        </div>
                      ) : null}

                      {/* Daily Reading Goal & Time Limits (local timezone midnight reset!) */}
                      {(() => {
                        const todayKey = getLocalDateKey();
                        const todayWords = readingStats?.dailyWords?.[todayKey] || 0;
                        const todayMin = Math.round(todayWords / 220);
                        const goalMin = appSettings.dailyGoalMinutes ?? 30;
                        const goalPct = goalMin > 0 ? Math.min(100, Math.round((todayMin / goalMin) * 100)) : 0;
                        const todayCh = Math.round((todayWords / 2200) * 10) / 10;
                        const goalCh = appSettings.dailyGoalChapters ?? 0;
                        const chPct = goalCh > 0 ? Math.min(100, Math.round((todayCh / goalCh) * 100)) : 0;
                        const sessionMin = Math.round((typeof performance !== 'undefined' ? performance.now() : 0) / 60000);
                        const dailyUsage = loadDailyUsage();
                        const readLimit = appSettings.dailyReadLimitMin ?? 0;
                        const audioLimit = appSettings.dailyAudioLimitMin ?? 0;
                        return (
                          <div className="pt-2.5 border-t border-[var(--border)] space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium text-xs">Daily Reading Goal</span>
                              <span className="text-[10px] font-mono text-[var(--text-dim)]">
                                Session: {sessionMin} min
                              </span>
                            </div>
                            <div className="grid sm:grid-cols-2 gap-2.5">
                              <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/60 px-2.5 py-1.5">
                                <span className="text-[11px] text-[var(--text-muted)]">Minutes / day</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={480}
                                  step={5}
                                  aria-label="Daily reading goal in minutes"
                                  value={goalMin}
                                  onChange={(e) =>
                                    setAppSettings((s) => ({
                                      ...s,
                                      dailyGoalMinutes: Math.max(0, Math.min(480, Number(e.target.value) || 0))
                                    }))
                                  }
                                  className="w-16 rounded-md bg-[var(--surface)] border border-[var(--border)] px-2 py-0.5 text-[11px] font-mono outline-none text-right"
                                />
                              </label>
                              <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/60 px-2.5 py-1.5">
                                <span className="text-[11px] text-[var(--text-muted)]">Chapters / day</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={50}
                                  step={1}
                                  aria-label="Daily reading goal in chapters"
                                  value={goalCh}
                                  onChange={(e) =>
                                    setAppSettings((s) => ({
                                      ...s,
                                      dailyGoalChapters: Math.max(0, Math.min(50, Number(e.target.value) || 0))
                                    }))
                                  }
                                  className="w-16 rounded-md bg-[var(--surface)] border border-[var(--border)] px-2 py-0.5 text-[11px] font-mono outline-none text-right"
                                />
                              </label>
                            </div>
                            {goalMin > 0 && (
                              <div className="space-y-1">
                                <div className="flex justify-between text-[10px] text-[var(--text-dim)] font-mono">
                                  <span>Time today: ~{todayMin} / {goalMin} min</span>
                                  <span>{goalPct}%</span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-[var(--surface-3)] overflow-hidden">
                                  <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${goalPct}%` }} />
                                </div>
                              </div>
                            )}
                            {goalCh > 0 && (
                              <div className="space-y-1">
                                <div className="flex justify-between text-[10px] text-[var(--text-dim)] font-mono">
                                  <span>Chapters today: ~{todayCh} / {goalCh} ch</span>
                                  <span>{chPct}%</span>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-[var(--surface-3)] overflow-hidden">
                                  <div className="h-full bg-[var(--accent-2)] transition-all" style={{ width: `${chPct}%` }} />
                                </div>
                              </div>
                            )}

                            {/* Hard Daily Time Limits (Reading + Audiobook — resets local midnight) */}
                            <div className="pt-2.5 border-t border-[var(--border)] space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-xs">Daily Time Limits (Hard Lock)</span>
                                <span className="text-[10px] font-mono text-[var(--text-dim)]">
                                  Resets in {getTimeUntilLocalMidnight()} (local)
                                </span>
                              </div>
                              <p className="text-[10px] text-[var(--text-dim)] leading-relaxed">
                                Set <code className="font-mono">0</code> for unlimited. When reached, reading locks books/series until local midnight; audiobook limit pauses TTS playback separately.
                              </p>
                              <div className="grid sm:grid-cols-2 gap-2.5">
                                <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/60 px-2.5 py-1.5">
                                  <span className="text-[11px] text-[var(--text-muted)]">Reading limit (min)</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={720}
                                    step={5}
                                    aria-label="Daily reading time limit in minutes"
                                    value={readLimit}
                                    onChange={(e) =>
                                      setAppSettings((s) => ({
                                        ...s,
                                        dailyReadLimitMin: Math.max(0, Math.min(720, Number(e.target.value) || 0))
                                      }))
                                    }
                                    className="w-16 rounded-md bg-[var(--surface)] border border-[var(--border)] px-2 py-0.5 text-[11px] font-mono outline-none text-right"
                                  />
                                </label>
                                <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/60 px-2.5 py-1.5">
                                  <span className="text-[11px] text-[var(--text-muted)]">Audiobook limit (min)</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={720}
                                    step={5}
                                    aria-label="Daily audiobook listening limit in minutes"
                                    value={audioLimit}
                                    onChange={(e) =>
                                      setAppSettings((s) => ({
                                        ...s,
                                        dailyAudioLimitMin: Math.max(0, Math.min(720, Number(e.target.value) || 0))
                                      }))
                                    }
                                    className="w-16 rounded-md bg-[var(--surface)] border border-[var(--border)] px-2 py-0.5 text-[11px] font-mono outline-none text-right"
                                  />
                                </label>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-[var(--text-dim)]">
                                <span>
                                  Read today: <strong className="text-[var(--text)]">{formatMinutesCompact(dailyUsage.readMs)}</strong>
                                  {readLimit > 0 ? ` / ${readLimit}m` : ''}
                                </span>
                                <span>
                                  Audio today: <strong className="text-[var(--text)]">{formatMinutesCompact(dailyUsage.audioMs)}</strong>
                                  {audioLimit > 0 ? ` / ${audioLimit}m` : ''}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </section>
                  );
                })()}

                <section className="p-5 rounded-2xl ar-surface space-y-3.5 text-xs">
                  <SectionHeading
                    title="Storage Manager"
                    subtitle="Local-first IndexedDB + Origin Private File System (OPFS)."
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { label: 'Books', val: stats?.booksCount ?? '—' },
                      { label: 'Characters', val: stats?.charactersCount ?? '—' },
                      { label: 'EPUB Binaries', val: formatBytes(stats?.epubBytes ?? 0) },
                      { label: 'Cached Audio', val: formatBytes(stats?.audioBytes ?? 0) }
                    ].map((s) => (
                      <div key={s.label} className={SUBCARD_CLS}>
                        <p className="text-[var(--text-dim)] text-[10px]">{s.label}</p>
                        <p className="text-sm font-semibold mt-0.5">{s.val}</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-muted)] pt-1">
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
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] border border-[var(--border)]"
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
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--chip-bg)] hover:bg-rose-500/20 hover:text-rose-400 border border-[var(--border)] flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Clear All
                      </button>
                    </div>
                  </div>
                </section>

                <section className="p-5 rounded-2xl ar-surface space-y-3 text-xs">
                  <SectionHeading
                    title="Backups & Selective Sync"
                    subtitle="Export or restore your library metadata, voices, glossary, and notes."
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <select
                      aria-label="Backup scope"
                      value={backupScope}
                      onChange={(e) => setBackupScope(e.target.value as BackupScope)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] outline-none"
                    >
                      <option value="all">Full Backup (all data)</option>
                      <option value="cast">Cast &amp; Voices only</option>
                      <option value="glossary">Pronunciation Glossary only</option>
                      <option value="notes">Highlights &amp; Bookmarks only</option>
                    </select>
                    {backupScope === 'all' ? (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={backupIncludeEpubs}
                          onChange={(e) => setBackupIncludeEpubs(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>Include EPUBs (.zip · Shelf/Series folders)</span>
                      </label>
                    ) : (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={backupGzip}
                          onChange={(e) => setBackupGzip(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>Compress (.json.gz)</span>
                      </label>
                    )}
                  </div>
                  <div className="rounded-xl bg-[var(--surface-2)]/60 border border-[var(--border)] p-3 space-y-2">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="text-[11px] text-[var(--text-muted)]">
                        Include encrypted API keys in backup <span className="text-[var(--text-dim)]">(optional · AES-GCM-256)</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={includeEncKeys}
                        onChange={(e) => setIncludeEncKeys(e.target.checked)}
                        className="accent-[var(--accent)] w-4 h-4 shrink-0"
                      />
                    </label>
                    {includeEncKeys && (
                      <input
                        type="password"
                        value={keyPassphrase}
                        onChange={(e) => setKeyPassphrase(e.target.value)}
                        placeholder="Enter passphrase to encrypt API keys..."
                        aria-label="Encryption passphrase for API keys"
                        className={`${INPUT_CLS} bg-[var(--surface)]`}
                      />
                    )}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <button
                      onClick={() => {
                        if (includeEncKeys && !keyPassphrase.trim()) {
                          onShowToast('Enter a passphrase or turn off encrypted API keys.', 'error');
                          return;
                        }
                        onExportBackup(
                          backupScope,
                          backupGzip,
                          undefined,
                          includeEncKeys ? keyPassphrase.trim() : undefined,
                          backupScope === 'all' ? backupIncludeEpubs : false
                        );
                      }}
                      className="p-3.5 rounded-xl bg-[var(--surface-2)]/70 hover:bg-[var(--chip-hover)] border border-[var(--border)] flex items-center justify-between text-left transition"
                    >
                      <div>
                        <p className="font-medium">Export {backupScope === 'all' ? 'Full' : backupScope} Backup</p>
                        <p className="text-[10px] text-[var(--text-dim)] mt-0.5">
                          {backupScope === 'all' && backupIncludeEpubs
                            ? `Organized .zip with EPUBs${stats?.epubBytes ? ` (~${(stats.epubBytes / 1048576).toFixed(1)} MB)` : ''}`
                            : backupGzip
                              ? 'Gzip-compressed via CompressionStream'
                              : 'Plain JSON format'}
                        </p>
                      </div>
                      <Download className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                    </button>
                    <label className="p-3.5 rounded-xl bg-[var(--surface-2)]/70 hover:bg-[var(--chip-hover)] border border-[var(--border)] flex items-center justify-between cursor-pointer transition">
                      <div>
                        <p className="font-medium">Import Backup (.zip / .json / .json.gz)</p>
                        <p className="text-[10px] text-[var(--text-dim)] mt-0.5">
                          Restores EPUBs, Series, Shelves, cast, script bundles &amp; edited chapters
                        </p>
                      </div>
                      <Upload className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <input
                        type="file"
                        accept=".zip,.json,.gz"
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
                      { key: 'keepScreenAwake' as const, label: 'Keep screen awake always (incl. audio reading)' },
                      { key: 'openLastBookOnLaunch' as const, label: 'Open last book on launch' }
                    ]
                  },
                  {
                    title: 'Advanced',
                    items: [
                      { key: 'showSeriesInDrawer' as const, label: 'Show series & categories in drawer' },
                      { key: 'useBookWidePageIndicator' as const, label: 'Show entire-book progress bar (off = current chapter)' }
                    ]
                  }
                ].map((grp) => (
                  <section key={grp.title} className="p-5 rounded-2xl ar-surface space-y-3 text-xs">
                    <SectionHeading title={grp.title} />
                    <div className="rounded-xl bg-[var(--surface-2)]/60 border border-[var(--border)] divide-y divide-[var(--border)]">
                      {grp.title === 'Accessibility' && (
                        <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                          <span>Keep screen awake while auto-scrolling</span>
                          <input
                            type="checkbox"
                            checked={appSettings.keepAwakeDuringAutoScroll !== false}
                            onChange={(e) =>
                              setAppSettings((s) => ({ ...s, keepAwakeDuringAutoScroll: e.target.checked }))
                            }
                            className="accent-[var(--accent)] w-4 h-4 shrink-0"
                          />
                        </label>
                      )}
                      {grp.title === 'Advanced' && (
                        <>
                          <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                            <span>Show chapter progress mini-map dots on scrubber</span>
                            <input
                              type="checkbox"
                              checked={displaySettings.showChapterMiniMap !== false}
                              onChange={(e) =>
                                setDisplaySettings((d) => ({ ...d, showChapterMiniMap: e.target.checked }))
                              }
                              className="accent-[var(--accent)] w-4 h-4 shrink-0"
                            />
                          </label>
                          <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                            <span>Dual-color dialogue highlight (silent reading mode)</span>
                            <input
                              type="checkbox"
                              checked={!!displaySettings.dialogueHighlight}
                              onChange={(e) =>
                                setDisplaySettings((d) => ({ ...d, dialogueHighlight: e.target.checked }))
                              }
                              className="accent-[var(--accent)] w-4 h-4 shrink-0"
                            />
                          </label>
                          <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                            <span>Show next-volume prompt at end of series volume</span>
                            <input
                              type="checkbox"
                              checked={appSettings.autoAdvanceVolume !== false}
                              onChange={(e) =>
                                setAppSettings((s) => ({ ...s, autoAdvanceVolume: e.target.checked }))
                              }
                              className="accent-[var(--accent)] w-4 h-4 shrink-0"
                            />
                          </label>
                          <label className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer">
                            <span>Remember audio &amp; font settings per book</span>
                            <input
                              type="checkbox"
                              checked={voiceSettings.rememberPerBook !== false}
                              onChange={(e) =>
                                setVoiceSettings((v) => ({ ...v, rememberPerBook: e.target.checked }))
                              }
                              className="accent-[var(--accent)] w-4 h-4 shrink-0"
                            />
                          </label>
                        </>
                      )}
                      {grp.items.map((it) => (
                        <label
                          key={it.key}
                          className="px-3.5 py-3 flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <span>{it.label}</span>
                          <input
                            type="checkbox"
                            checked={!!appSettings[it.key]}
                            onChange={(e) =>
                              setAppSettings((s) => ({ ...s, [it.key]: e.target.checked }))
                            }
                            className="accent-[var(--accent)] w-4 h-4 shrink-0"
                          />
                        </label>
                      ))}
                    </div>
                  </section>
                ))}
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
