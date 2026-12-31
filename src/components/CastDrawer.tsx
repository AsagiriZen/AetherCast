import { useEffect, memo, useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  EyeOff,
  FileJson,
  GitMerge,
  HardDriveDownload,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Users,
  Wand2,
  X
} from 'lucide-react';
import type {
  AiSettings,
  AudioCacheIndexRecord,
  BookRecord,
  CastPreset,
  CharacterRecord,
  GlossaryEntry,
  ModelEntry,
  PendingMerge,
  TextSegment,
  VoiceRecommendation,
  VoiceSettings
} from '../types';
import {
  GEMINI_VOICE_POOL,
  KOKORO_DEFAULT_VOICES,
  PHONON_DEFAULT_VOICES
} from '../audio/audioUtils';
import { recommendVoicesWithAi } from '../ai/voiceRecommender';
import { KNOWN_GEMINI_TTS_PRESETS } from '../ai/geminiModels';
import { extractAndMergeBundlesFromZip, generateFullBookAnalysisPrompt, mergeMultipleBundles, detectAndParseUploadedJson, type AetherBookBundle } from '../utils/aiBundle';
import { exportBookAudiobookZip } from '../utils/audiobookExport';
import { compressStringToGzipBlob, decompressBackupFile } from '../db';

const ACTING_CHIPS = [
  'dry sarcasm',
  'calm tired veteran',
  'haughty noble',
  'fierce resolve',
  'gentle warmth'
];

const QUICK_ARCHETYPES = [
  '25 yr old deep calm male',
  'Cold arrogant noble lady',
  'Old gravelly elder master',
  'Bright cheerful young girl',
  'Smooth sly smiling schemer',
  'Booming fierce warrior'
];

interface CastDrawerProps {
  open: boolean;
  onClose: () => void;
  activeBook: BookRecord;
  chapterIndex: number;
  characters: CharacterRecord[];
  pendingMerges: PendingMerge[];
  aiSettings: AiSettings;
  voiceSettings: VoiceSettings;
  setVoiceSettings: (updater: (v: VoiceSettings) => VoiceSettings) => void;
  activeModelId: string;
  availableVoices: SpeechSynthesisVoice[];
  phononVoices: string[];
  geminiTextPool: ModelEntry[];
  setGeminiTextPool: (updater: ModelEntry[] | ((prev: ModelEntry[]) => ModelEntry[])) => void;
  geminiTtsPool: ModelEntry[];
  scanningModels: boolean;
  onScanGeminiModels: () => void;
  batchStatus: { running: boolean; current: number; total: number; message: string };
  audioCacheEntries: AudioCacheIndexRecord[];
  audioDownloadStatus: {
    running: boolean;
    current: number;
    total: number;
    chunkDone: number;
    chunkTotal: number;
    message: string;
  };
  matchingPreset?: CastPreset | null;
  onApplyPreset?: () => void;
  onPreviewVoice: (
    text: string,
    override: {
      voiceId?: string;
      geminiVoice?: string;
      phononVoice?: string;
      kokoroVoice?: string;
      pitch?: number;
      depth?: number;
      speed?: number;
    }
  ) => void;
  onRunBatch: (startCh: number, count: number, force?: boolean) => void;
  onPauseBatch: () => void;
  onDownloadAudioBatch: (startCh: number, count: number) => void;
  onCancelAudioDownload: () => void;
  onExportChapterWav: (chapterIdx: number) => void;
  onUpdateCharacter: (charId: string, patch: Partial<CharacterRecord>) => void;
  onMergeCharacters: (fromId: string, toId: string) => void;
  onDismissMerge: (m: PendingMerge) => void;
  chapterSegments?: TextSegment[];
  onReassignSpeaker?: (segmentId: string, newSpeakerId: string) => void;
  onJumpToChapter?: (chapterIdx: number) => void;
  undoCount?: number;
  onUndoLastEdit?: () => void;
  onReanalyzeChapterWithAi?: () => void;
  glossary?: GlossaryEntry[];
  onSaveGlossaryEntry?: (entry: Omit<GlossaryEntry, 'id' | 'bookId'> & { id?: string }) => void;
  onDeleteGlossaryEntry?: (id: string) => void;
  onSeedGlossary?: () => void;
  onCleanupAudio?: (action: 'keep5' | 'unpin_finished' | 'clear_before') => void;
  onExportPreset?: () => void;
  onImportPreset?: (file: File) => void;
  onImportBundleText?: (rawText: string) => void;
  detectedPov?: 'first' | 'third';
  onUpdateBookPov?: (pov: 'auto' | 'first' | 'third') => void;
  onUpdateNarratorMerge?: (charId: string | null) => void;
  seriesSharedCast?: boolean;
  onToggleSeriesSharedCast?: (enabled: boolean) => void;
  onShowToast?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface CharacterCardProps {
  c: CharacterRecord;
  engine: VoiceSettings['engine'];
  availableVoices: SpeechSynthesisVoice[];
  phononList: Array<{ id: string; gender: 'M' | 'F' | 'U'; tone?: string }>;
  onUpdateCharacter: (charId: string, patch: Partial<CharacterRecord>) => void;
  onPreviewVoice: CastDrawerProps['onPreviewVoice'];
  aiSettings: AiSettings;
  allCharacters: CharacterRecord[];
  phononVoices: string[];
  geminiTextPool: ModelEntry[];
  setGeminiTextPool: CastDrawerProps['setGeminiTextPool'];
  onJumpToChapter?: (chapterIdx: number) => void;
}

function getEngineVoiceLabel(rec: VoiceRecommendation, engine: VoiceSettings['engine']): string {
  if (engine === 'gemini_tts') return rec.geminiVoice;
  if (engine === 'kokoro') return rec.kokoroVoice;
  if (engine === 'phonon') return rec.phononVoice;
  if (engine === 'orpheus') return 'Auto (6 Groq voices)';
  return rec.browserVoiceName || 'Default';
}

function getInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function avatarClasses(_gender?: 'M' | 'F' | 'U'): string {
  return 'bg-[var(--surface-2)] text-[var(--text-muted)] border-[var(--border)]';
}

function genderDotColor(gender?: 'M' | 'F' | 'U'): string {
  if (gender === 'F') return 'bg-rose-400/80';
  if (gender === 'M') return 'bg-sky-400/80';
  return 'bg-[var(--text-dim)]';
}

const INPUT_CLS =
  'w-full px-2.5 py-1.5 rounded-xl bg-[var(--bg)] border border-[var(--border)] text-[var(--text)] text-[11px] outline-none focus:border-[var(--accent)] transition';

const CharacterCard = memo(function CharacterCard({
  c,
  engine,
  availableVoices,
  phononList,
  onUpdateCharacter,
  onPreviewVoice,
  aiSettings,
  allCharacters,
  phononVoices,
  geminiTextPool,
  setGeminiTextPool,
  onJumpToChapter
}: CharacterCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<VoiceRecommendation[]>([]);

  const runSuggest = async (customPrompt?: string) => {
    const q =
      (customPrompt ?? prompt).trim() ||
      c.voiceDescription ||
      `${c.traits?.age || 'adult'} ${c.traits?.gender === 'F' ? 'female' : 'male'}`;
    if (customPrompt) setPrompt(customPrompt);
    setLoading(true);
    try {
      const res = await recommendVoicesWithAi(q, {
        aiSettings,
        character: c,
        availableVoices,
        phononVoices,
        existingCharacters: allCharacters,
        geminiTextPool,
        setGeminiTextPool
      });
      setSuggestions(res);
    } finally {
      setLoading(false);
    }
  };

  const applySuggestion = (rec: VoiceRecommendation) => {
    onUpdateCharacter(c.characterId, {
      geminiVoice: rec.geminiVoice,
      kokoroVoice: rec.kokoroVoice,
      phononVoice: rec.phononVoice,
      voiceId: rec.browserVoiceUri || c.voiceId,
      pitch: rec.pitch,
      speed: rec.speed,
      voiceDescription: prompt.trim() || c.voiceDescription,
      isUserLocked: true
    });
    setAiOpen(false);
  };

  const isTuned =
    Math.abs((c.speed || 1) - 1) > 0.01 ||
    Math.abs((c.pitch || 1) - 1) > 0.01 ||
    (c.depth || 0) !== 0;

  return (
    <div className="p-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-strong)] transition text-xs space-y-2.5 contain-content">
      {/* Compact Identity Row */}
      <div className="flex items-center gap-2.5">
        <div
          className={`relative w-8 h-8 rounded-lg border text-[10px] font-semibold flex items-center justify-center shrink-0 ${avatarClasses(
            c.traits?.gender
          )}`}
        >
          {getInitials(c.canonicalName)}
          <span
            className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[var(--surface)] ${genderDotColor(
              c.traits?.gender
            )}`}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-semibold text-[13px] truncate text-[var(--text)]">
              {c.canonicalName}
            </span>
            {c.isUserLocked && (
              <Lock className="w-2.5 h-2.5 shrink-0" style={{ color: 'var(--accent)' }} />
            )}
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-dim)]">
            <span>{c.traits?.gender || 'U'}</span>
            <span>·</span>
            <span className="capitalize">{c.traits?.age || 'adult'}</span>
            <span>·</span>
            <span className="font-mono">{c.lineCount || 0} lines</span>
            {isTuned && (
              <>
                <span>·</span>
                <span className="font-mono" style={{ color: 'var(--accent-2)' }}>
                  tuned
                </span>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={() =>
              onPreviewVoice(
                `Hello, I am ${c.canonicalName}. Let us see what fate has prepared for us.`,
                {
                  voiceId: c.voiceId,
                  geminiVoice: c.geminiVoice,
                  phononVoice: c.phononVoice,
                  kokoroVoice: c.kokoroVoice,
                  pitch: c.pitch,
                  depth: c.depth,
                  speed: c.speed
                }
              )
            }
            aria-label={`Preview voice for ${c.canonicalName}`}
            title="Test current voice"
            className="p-1.5 rounded-lg hover:bg-[var(--chip-hover)] text-[var(--text-muted)] hover:text-[var(--text)] active:scale-95 transition"
          >
            <Play className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setAiOpen((o) => !o);
              if (!aiOpen && !prompt && c.voiceDescription) {
                setPrompt(c.voiceDescription);
              }
            }}
            aria-label={`AI voice suggestion for ${c.canonicalName}`}
            title="Describe voice with AI"
            className={`p-1.5 rounded-lg transition active:scale-95 ${
              aiOpen
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-amber-400/80 hover:bg-[var(--chip-hover)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onUpdateCharacter(c.characterId, { isUserLocked: !c.isUserLocked })}
            aria-label={c.isUserLocked ? 'Unlock character voice' : 'Lock character voice'}
            title={c.isUserLocked ? 'Locked (protected from auto-overwrite)' : 'Click to lock voice'}
            className={`p-1.5 rounded-lg hover:bg-[var(--chip-hover)] transition active:scale-95 ${
              c.isUserLocked ? 'text-[var(--accent)]' : 'text-[var(--text-dim)]'
            }`}
          >
            {c.isUserLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setExpanded((e) => !e)}
            aria-label={`Tune voice controls for ${c.canonicalName}`}
            aria-expanded={expanded}
            title="Speed, pitch, depth & metadata"
            className={`p-1.5 rounded-lg transition ${
              expanded
                ? 'bg-[var(--chip-hover)] text-[var(--text)]'
                : 'text-[var(--text-dim)] hover:bg-[var(--chip-hover)] hover:text-[var(--text)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Voice Selector */}
      {engine === 'gemini_tts' && (
        <select
          aria-label={`Gemini voice for ${c.canonicalName}`}
          value={c.geminiVoice || 'Puck'}
          onChange={(e) =>
            onUpdateCharacter(c.characterId, { geminiVoice: e.target.value, isUserLocked: true })
          }
          className={INPUT_CLS}
        >
          {GEMINI_VOICE_POOL.map((g) => (
            <option key={g.id} value={g.id}>
              {g.id} ({g.gender} · {g.tone})
            </option>
          ))}
        </select>
      )}

      {engine === 'phonon' && (
        <select
          aria-label={`Phonon 31M voice for ${c.canonicalName}`}
          value={c.phononVoice || 'Harper'}
          onChange={(e) =>
            onUpdateCharacter(c.characterId, { phononVoice: e.target.value, isUserLocked: true })
          }
          className={INPUT_CLS}
        >
          {phononList.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id} {p.tone ? `(${p.tone})` : ''}
            </option>
          ))}
        </select>
      )}

      {engine === 'kokoro' && (
        <select
          aria-label={`Kokoro voice for ${c.canonicalName}`}
          value={c.kokoroVoice || 'af_heart'}
          onChange={(e) =>
            onUpdateCharacter(c.characterId, { kokoroVoice: e.target.value, isUserLocked: true })
          }
          className={INPUT_CLS}
        >
          {KOKORO_DEFAULT_VOICES.map((k) => (
            <option key={k.id} value={k.id}>
              {k.id} ({k.tone})
            </option>
          ))}
        </select>
      )}

      {engine === 'orpheus' && (
        <p className="text-[10px] text-[var(--text-dim)] px-2.5 py-1.5 rounded-xl bg-[var(--bg)] border border-[var(--border)]">
          Auto-mapped across 6 Groq Orpheus voices by gender &amp; name.
        </p>
      )}

      {(engine === 'webspeech' || engine === 'edge') && (
        <select
          aria-label={`Voice for ${c.canonicalName}`}
          value={c.voiceId || ''}
          onChange={(e) =>
            onUpdateCharacter(c.characterId, { voiceId: e.target.value, isUserLocked: true })
          }
          className={INPUT_CLS}
        >
          <option value="">Default Voice</option>
          {availableVoices.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI}>
              {v.name}
            </option>
          ))}
        </select>
      )}

      {/* Inline AI Voice Prompt Box */}
      {aiOpen && (
        <div className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--accent)]/35 space-y-2">
          <div className="flex gap-1.5">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') runSuggest();
              }}
              placeholder="e.g. 25 yr old deep calm stoic..."
              aria-label={`Describe voice for ${c.canonicalName}`}
              className={`flex-1 min-w-0 ${INPUT_CLS}`}
            />
            <button
              onClick={() => runSuggest()}
              disabled={loading}
              className="px-2.5 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-50 font-semibold text-[11px] flex items-center gap-1 whitespace-nowrap"
            >
              <Wand2 className="w-3 h-3" />
              {loading ? '...' : 'Suggest'}
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {QUICK_ARCHETYPES.slice(0, 4).map((chip) => (
              <button
                key={chip}
                onClick={() => runSuggest(chip)}
                className="px-2 py-0.5 rounded-full bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[10px] text-[var(--text-muted)]"
              >
                {chip}
              </button>
            ))}
          </div>
          {suggestions.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {suggestions.map((rec, i) => (
                <div
                  key={`${rec.geminiVoice}_${rec.kokoroVoice}_${i}`}
                  className="p-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-semibold text-[11px] truncate" style={{ color: 'var(--accent-2)' }}>
                      #{i + 1} {getEngineVoiceLabel(rec, engine)}
                      <span className="ml-1 text-[9px] text-[var(--text-dim)] font-mono">
                        {rec.matchScore}% · p{rec.pitch} · {rec.speed}x
                      </span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() =>
                          onPreviewVoice(`I am ${c.canonicalName}. That path belongs to me alone.`, {
                            voiceId: rec.browserVoiceUri,
                            geminiVoice: rec.geminiVoice,
                            phononVoice: rec.phononVoice,
                            kokoroVoice: rec.kokoroVoice,
                            pitch: rec.pitch,
                            depth: rec.depth,
                            speed: rec.speed
                          })
                        }
                        className="p-1 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)]"
                        aria-label="Preview suggested voice"
                      >
                        <Play className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => applySuggestion(rec)}
                        className="px-2 py-0.5 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-[10px] font-semibold flex items-center gap-0.5"
                      >
                        <Check className="w-2.5 h-2.5" /> Apply
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-[var(--text-muted)] leading-snug">{rec.reason}</p>
                  <p className="text-[9px] text-[var(--text-dim)] font-mono truncate">
                    G:{rec.geminiVoice} · K:{rec.kokoroVoice} · P:{rec.phononVoice} · {rec.source}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Expandable Tuning & Metadata Drawer */}
      {expanded && (
        <div className="pt-2.5 border-t border-[var(--border)] space-y-2.5">
          {c.aliases && c.aliases.length > 0 && (
            <p className="text-[10px] text-[var(--text-dim)]">
              <span className="font-medium text-[var(--text-muted)]">Aliases:</span>{' '}
              {c.aliases.slice(0, 6).join(', ')}
            </p>
          )}
          {c.voiceDescription && (
            <p className="text-[10px] leading-snug" style={{ color: 'var(--accent-2)' }}>
              {c.voiceDescription}
            </p>
          )}
          {onJumpToChapter && (c.firstSeenChapter !== undefined || (c.lastSeenChapter || 0) > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {c.firstSeenChapter !== undefined && (
                <button
                  onClick={() => onJumpToChapter(c.firstSeenChapter!)}
                  className="px-2 py-0.5 rounded-full bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[10px] text-[var(--text-muted)]"
                >
                  First: Ch. {c.firstSeenChapter + 1}
                </button>
              )}
              {(c.lastSeenChapter || 0) > 0 && (
                <button
                  onClick={() => onJumpToChapter(c.lastSeenChapter)}
                  className="px-2 py-0.5 rounded-full bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[10px] text-[var(--text-muted)]"
                >
                  Last: Ch. {c.lastSeenChapter + 1}
                </button>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 text-[10px] text-[var(--text-muted)]">
            <label className="min-w-0 space-y-1 block">
              <div className="flex items-center justify-between">
                <span>Speed</span>
                <span className="font-mono text-[var(--text)]">{(c.speed || 1).toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min="0.7"
                max="1.5"
                step="0.05"
                value={c.speed || 1.0}
                onChange={(e) =>
                  onUpdateCharacter(c.characterId, { speed: Number(e.target.value) })
                }
                className="w-full min-w-0 block accent-[var(--accent)]"
              />
            </label>
            <label className="min-w-0 space-y-1 block">
              <div className="flex items-center justify-between">
                <span>Pitch</span>
                <span className="font-mono text-[var(--text)]">{(c.pitch || 1).toFixed(2)}</span>
              </div>
              <input
                type="range"
                min="0.7"
                max="1.4"
                step="0.05"
                value={c.pitch || 1.0}
                onChange={(e) =>
                  onUpdateCharacter(c.characterId, { pitch: Number(e.target.value) })
                }
                className="w-full min-w-0 block accent-[var(--accent)]"
              />
            </label>
          </div>
          <div className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
            <label className="flex-1 min-w-0 space-y-1 block">
              <div className="flex items-center justify-between">
                <span>Voice Depth (bass / beast)</span>
                <span className="font-mono text-[var(--text)]">
                  {(c.depth || 0) > 0 ? `+${c.depth}` : c.depth || 0} st
                </span>
              </div>
              <input
                type="range"
                aria-label={`Voice depth for ${c.canonicalName}`}
                min="-8"
                max="4"
                step="1"
                value={c.depth || 0}
                onChange={(e) =>
                  onUpdateCharacter(c.characterId, {
                    depth: Number(e.target.value),
                    isUserLocked: true
                  })
                }
                className="w-full min-w-0 block accent-[var(--accent)]"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                onUpdateCharacter(c.characterId, {
                  depth: (c.depth || 0) <= -4 ? 0 : -5,
                  pitch: (c.depth || 0) <= -4 ? 1.0 : 0.85,
                  speed: (c.depth || 0) <= -4 ? 1.0 : 0.92,
                  isUserLocked: true
                })
              }
              title="Toggle deep monstrous beast voice preset (-5 st + bass boost)"
              className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold shrink-0 mt-3 border transition ${
                (c.depth || 0) <= -4
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-transparent'
                  : 'bg-[var(--chip-bg)] border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--chip-hover)]'
              }`}
            >
              {(c.depth || 0) <= -4 ? 'Beast ON' : 'Beast'}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[10px] text-[var(--text-muted)] pt-1">
            <label className="space-y-1 block">
              <div className="flex items-center justify-between">
                <span>Volume Trim</span>
                <span className="font-mono text-[var(--text)]">
                  {(c.volumeDb || 0) > 0 ? `+${c.volumeDb}` : c.volumeDb || 0} dB
                </span>
              </div>
              <input
                type="range"
                aria-label={`Volume trim for ${c.canonicalName}`}
                min="-6"
                max="6"
                step="0.5"
                value={c.volumeDb || 0}
                onChange={(e) =>
                  onUpdateCharacter(c.characterId, {
                    volumeDb: Number(e.target.value),
                    isUserLocked: true
                  })
                }
                className="w-full min-w-0 block accent-[var(--accent)]"
              />
            </label>
            <label className="space-y-1 block">
              <div className="flex items-center justify-between">
                <span>Stereo Pan</span>
                <span className="font-mono text-[var(--text)]">
                  {Math.abs(c.pan || 0) < 0.05
                    ? 'Center'
                    : (c.pan || 0) < 0
                      ? `L ${Math.round(Math.abs(c.pan || 0) * 100)}`
                      : `R ${Math.round((c.pan || 0) * 100)}`}
                </span>
              </div>
              <input
                type="range"
                aria-label={`Stereo pan for ${c.canonicalName}`}
                min="-0.6"
                max="0.6"
                step="0.1"
                value={c.pan || 0}
                onChange={(e) =>
                  onUpdateCharacter(c.characterId, {
                    pan: Number(e.target.value),
                    isUserLocked: true
                  })
                }
                className="w-full min-w-0 block accent-[var(--accent)]"
              />
            </label>
          </div>

          {/* Acting / Emotion Profile (#1 — 0 extra API calls) */}
          <div className="space-y-1.5 pt-1 border-t border-[var(--border)]">
            <label className="block space-y-1 text-[10px] text-[var(--text-muted)]">
              <span>Acting / Emotion Profile (Gemini style cue)</span>
              <input
                value={c.actingProfile || ''}
                onChange={(e) =>
                  onUpdateCharacter(c.characterId, {
                    actingProfile: e.target.value,
                    isUserLocked: true
                  })
                }
                placeholder="e.g. calm, weary resolve"
                className={INPUT_CLS}
              />
            </label>
            <div className="flex flex-wrap gap-1">
              {ACTING_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() =>
                    onUpdateCharacter(c.characterId, {
                      actingProfile: chip,
                      isUserLocked: true
                    })
                  }
                  className={`px-2 py-0.5 rounded-full text-[9px] border transition ${
                    c.actingProfile === chip
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-transparent'
                      : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {/* Local Kokoro Voice Blending (#5) */}
          {engine === 'kokoro' && (() => {
            const raw = (c.kokoroVoiceBlend || '').trim();
            const [blendVoice = '', weightStr = '0.35'] = raw.includes(':') ? raw.split(':') : ['', '0.35'];
            const weight = Math.max(0, Math.min(0.9, Number(weightStr) || 0.35));
            return (
              <div className="space-y-1.5 pt-1 border-t border-[var(--border)] text-[10px] text-[var(--text-muted)]">
                <div className="flex items-center justify-between">
                  <span>Kokoro Voice Blend (local style mix)</span>
                  <span className="font-mono text-[var(--text)]">
                    {blendVoice ? `${Math.round(weight * 100)}%` : 'Off'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 items-center">
                  <select
                    aria-label={`Blend voice for ${c.canonicalName}`}
                    value={blendVoice}
                    onChange={(e) => {
                      const v = e.target.value;
                      onUpdateCharacter(c.characterId, {
                        kokoroVoiceBlend: v ? `${v}:${weight.toFixed(2)}` : undefined,
                        isUserLocked: true
                      });
                    }}
                    className={INPUT_CLS}
                  >
                    <option value="">No blend</option>
                    {KOKORO_DEFAULT_VOICES.filter((k) => k.id !== c.kokoroVoice).map((k) => (
                      <option key={k.id} value={k.id}>
                        + {k.id}
                      </option>
                    ))}
                  </select>
                  <input
                    type="range"
                    min="0.1"
                    max="0.9"
                    step="0.05"
                    disabled={!blendVoice}
                    value={weight}
                    onChange={(e) => {
                      if (!blendVoice) return;
                      onUpdateCharacter(c.characterId, {
                        kokoroVoiceBlend: `${blendVoice}:${Number(e.target.value).toFixed(2)}`,
                        isUserLocked: true
                      });
                    }}
                    className="w-full accent-[var(--accent)] disabled:opacity-35"
                  />
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
});

export default function CastDrawer({
  open,
  onClose,
  activeBook,
  chapterIndex,
  characters,
  pendingMerges,
  aiSettings,
  voiceSettings,
  setVoiceSettings,
  activeModelId,
  availableVoices,
  phononVoices,
  geminiTextPool,
  setGeminiTextPool,
  geminiTtsPool,
  scanningModels,
  onScanGeminiModels,
  batchStatus,
  audioCacheEntries,
  audioDownloadStatus,
  matchingPreset,
  onApplyPreset,
  onPreviewVoice,
  onRunBatch,
  onPauseBatch,
  onDownloadAudioBatch,
  onCancelAudioDownload,
  onExportChapterWav,
  onUpdateCharacter,
  onMergeCharacters,
  onDismissMerge,
  chapterSegments = [],
  onReassignSpeaker,
  onJumpToChapter,
  undoCount = 0,
  onUndoLastEdit,
  onReanalyzeChapterWithAi,
  glossary = [],
  onSaveGlossaryEntry,
  onDeleteGlossaryEntry,
  onSeedGlossary,
  onCleanupAudio,
  onExportPreset,
  onImportPreset,
  onImportBundleText,
  detectedPov = 'third',
  onUpdateBookPov,
  onUpdateNarratorMerge,
  seriesSharedCast = false,
  onToggleSeriesSharedCast,
  onShowToast
}: CastDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<'cast' | 'script' | 'qa' | 'glossary'>('cast');
  const [glossPattern, setGlossPattern] = useState('');
  const [glossReplace, setGlossReplace] = useState('');
  const [glossRegex, setGlossRegex] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeFromId, setMergeFromId] = useState('');
  const [mergeToId, setMergeToId] = useState('');
  const [dlCount, setDlCount] = useState(25);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'lines' | 'name' | 'recent' | 'locked'>('lines');
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [promptCopied, setPromptCopied] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteDraft, setPasteDraft] = useState('');
  const [exportingZip, setExportingZip] = useState(false);

  // Keyboard 1–4 tab switching when CastDrawer is open (#14)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return;
      if (e.key === '1') setDrawerTab('cast');
      else if (e.key === '2') setDrawerTab('script');
      else if (e.key === '3') setDrawerTab('qa');
      else if (e.key === '4') setDrawerTab('glossary');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Top-level AI Voice Finder state
  const [finderOpen, setFinderOpen] = useState(false);
  const [finderPrompt, setFinderPrompt] = useState('');
  const [finderTargetId, setFinderTargetId] = useState('N');
  const [finderLoading, setFinderLoading] = useState(false);
  const [finderResults, setFinderResults] = useState<VoiceRecommendation[]>([]);

  const phononList = useMemo(
    () =>
      phononVoices.length > 0
        ? phononVoices.map((id) => {
            const preset = PHONON_DEFAULT_VOICES.find(
              (p) => p.id.toLowerCase() === id.toLowerCase()
            );
            return preset || { id, gender: 'U' as const, tone: 'Catalog' };
          })
        : PHONON_DEFAULT_VOICES,
    [phononVoices]
  );

  const filteredChars = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = characters;
    if (voiceSettings.spoilerSafeCast) {
      list = list.filter(
        (c) => c.firstSeenChapter === undefined || c.firstSeenChapter <= chapterIndex
      );
    }
    if (q) {
      list = list.filter(
        (c) =>
          c.canonicalName.toLowerCase().includes(q) ||
          (c.aliases || []).some((a) => a.toLowerCase().includes(q)) ||
          (c.voiceDescription || '').toLowerCase().includes(q)
      );
    }
    const sorted = [...list];
    if (sortBy === 'name') sorted.sort((a, b) => a.canonicalName.localeCompare(b.canonicalName));
    else if (sortBy === 'recent')
      sorted.sort((a, b) => (b.lastSeenChapter || 0) - (a.lastSeenChapter || 0));
    else if (sortBy === 'locked')
      sorted.sort(
        (a, b) =>
          Number(b.isUserLocked) - Number(a.isUserLocked) || (b.lineCount || 0) - (a.lineCount || 0)
      );
    else sorted.sort((a, b) => (b.lineCount || 0) - (a.lineCount || 0));
    return sorted;
  }, [characters, searchQuery, sortBy, voiceSettings.spoilerSafeCast, chapterIndex]);

  const runFinder = useCallback(
    async (custom?: string) => {
      const q = (custom ?? finderPrompt).trim();
      if (!q) return;
      if (custom) setFinderPrompt(custom);
      setFinderLoading(true);
      try {
        const targetChar =
          finderTargetId !== 'N' && finderTargetId !== 'SYS'
            ? characters.find((c) => c.characterId === finderTargetId)
            : undefined;
        const res = await recommendVoicesWithAi(q, {
          aiSettings,
          character: targetChar,
          availableVoices,
          phononVoices,
          existingCharacters: characters,
          geminiTextPool,
          setGeminiTextPool
        });
        setFinderResults(res);
      } finally {
        setFinderLoading(false);
      }
    },
    [
      aiSettings,
      availableVoices,
      characters,
      finderPrompt,
      finderTargetId,
      geminiTextPool,
      phononVoices,
      setGeminiTextPool
    ]
  );

  const applyFinderResult = (rec: VoiceRecommendation) => {
    if (finderTargetId === 'N') {
      setVoiceSettings((v) => ({
        ...v,
        narratorGeminiVoice: rec.geminiVoice,
        narratorKokoroVoice: rec.kokoroVoice,
        narratorPhononVoice: rec.phononVoice,
        narratorVoiceId: rec.browserVoiceUri || v.narratorVoiceId
      }));
    } else if (finderTargetId !== 'SYS') {
      onUpdateCharacter(finderTargetId, {
        geminiVoice: rec.geminiVoice,
        kokoroVoice: rec.kokoroVoice,
        phononVoice: rec.phononVoice,
        voiceId: rec.browserVoiceUri || undefined,
        pitch: rec.pitch,
        speed: rec.speed,
        voiceDescription: finderPrompt.trim(),
        isUserLocked: true
      });
    }
  };

  if (!open) return null;

  const pinnedEntries = audioCacheEntries.filter((e) => e.pinned);
  const pinnedMb = (
    pinnedEntries.reduce((s, e) => s + (e.sizeBytes || 0), 0) /
    (1024 * 1024)
  ).toFixed(1);
  const curCached = audioCacheEntries.find((e) => e.chapterIndex === chapterIndex);
  const chPct =
    audioDownloadStatus.total > 0
      ? Math.round(
          ((audioDownloadStatus.current -
            1 +
            (audioDownloadStatus.chunkTotal > 0
              ? audioDownloadStatus.chunkDone / audioDownloadStatus.chunkTotal
              : 0)) /
            audioDownloadStatus.total) *
            100
        )
      : 0;

  const visibleChars = filteredChars.slice(0, visibleLimit);
  const remainingChapters = Math.max(
    0,
    activeBook.totalChapters - 1 - (activeBook.highestAnalyzedChapter ?? -1)
  );
  const qaDialogue = chapterSegments.filter(
    (s) => s.isDialogue && s.speakerId !== 'SYS' && s.mode !== 't'
  );
  const qaUnattributed = qaDialogue.filter((s) => s.speakerId === 'N').length;

  const handleCopyPrompt = async () => {
    const prompt = generateFullBookAnalysisPrompt(activeBook);
    try {
      await navigator.clipboard.writeText(prompt);
      setPromptCopied(true);
      setTimeout(() => setPromptCopied(false), 2200);
      onShowToast?.('Copied full-EPUB AI analysis prompt!', 'success');
    } catch {
      onShowToast?.('Clipboard blocked — allow clipboard access to copy.', 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Cast and Batch Queue"
      data-no-swipe="true"
    >
      <div className="fixed inset-0 bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <aside className="relative z-10 w-[400px] max-w-[95vw] h-[100dvh] bg-[var(--bg)] text-[var(--text)] border-l border-[var(--border)] px-3.5 pt-[max(0.9rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col will-change-transform">
        {/* Clean Header */}
        <div className="flex items-center justify-between pb-3 mb-2.5 border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-semibold text-sm leading-tight truncate">Cast &amp; Voices</h2>
              <p className="text-[10px] text-[var(--text-dim)] truncate">
                {characters.length} chars · Ch. {chapterIndex + 1}/{activeBook.totalChapters}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {undoCount > 0 && onUndoLastEdit && (
              <button
                onClick={onUndoLastEdit}
                title={`Undo last edit (${undoCount})`}
                className="px-2 py-1.5 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 text-[11px] flex items-center gap-1"
              >
                <Undo2 className="w-3.5 h-3.5" />
                {undoCount}
              </button>
            )}
            <button
              onClick={() => {
                setDrawerTab('script');
                setFinderOpen((v) => !v);
              }}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-medium flex items-center gap-1 transition active:scale-95 border ${
                finderOpen && drawerTab === 'script'
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-transparent'
                  : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--chip-hover)]'
              }`}
              title="Describe a character voice in a prompt"
            >
              <Wand2 className="w-3.5 h-3.5" /> AI Voice
            </button>
            <button
              onClick={onClose}
              aria-label="Close cast drawer"
              className="p-1.5 rounded-xl hover:bg-[var(--chip-hover)] text-[var(--text-muted)]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 4 Focused Segmented Tabs */}
        <div className="grid grid-cols-4 gap-1 mb-3 p-1 rounded-2xl bg-[var(--surface)] border border-[var(--border)] text-[11px] shrink-0">
          {[
            { id: 'cast' as const, label: `Cast` },
            { id: 'script' as const, label: `Script` },
            { id: 'qa' as const, label: `QA` },
            { id: 'glossary' as const, label: `Glossary` }
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setDrawerTab(t.id)}
              className={`py-1.5 rounded-xl font-medium transition ${
                drawerTab === t.id
                  ? 'bg-[var(--accent)] text-[var(--accent-ink)] shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {t.label}
              {t.id === 'qa' && qaUnattributed > 0 ? (
                <span className="ml-1 text-[9px] font-mono opacity-80">({qaUnattributed})</span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain space-y-2.5 pr-0.5">
          {/* ==================== TAB 1: CAST ==================== */}
          {drawerTab === 'cast' && (
            <>
              {/* Built-in Cast Preset Banner */}
              {matchingPreset && onApplyPreset && (
                <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-emerald-400 truncate">
                      Curated Cast ({matchingPreset.characters.length} chars)
                    </p>
                    <p className="text-[10px] text-[var(--text-muted)] truncate">
                      Canon voices across {matchingPreset.expectedChapters || activeBook.totalChapters} ch.
                    </p>
                  </div>
                  <button
                    onClick={onApplyPreset}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] shrink-0"
                  >
                    {characters.length === 0 ? 'Apply Preset' : 'Re-apply'}
                  </button>
                </div>
              )}

              {/* Safe Merge Gating Banners */}
              {pendingMerges.map((m) => (
                <div
                  key={`${m.fromId}_${m.toId}`}
                  className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs"
                >
                  <p className="font-semibold text-amber-400 flex items-center gap-1.5">
                    <GitMerge className="w-3.5 h-3.5" />
                    Possible Same Character
                  </p>
                  <p className="mt-1 text-[var(--text)]">
                    Merge <strong>&ldquo;{m.fromName}&rdquo;</strong> → <strong>&ldquo;{m.toName}&rdquo;</strong>
                  </p>
                  {m.reason && <p className="text-[10px] text-[var(--text-muted)] mt-0.5">{m.reason}</p>}
                  <div className="mt-2 flex gap-2">
                    <button
                      onClick={() => onMergeCharacters(m.fromId, m.toId)}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-[11px]"
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => onDismissMerge(m)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[11px]"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}

              {/* Sticky Search, Sort & Quick Actions */}
              <div className="sticky top-0 z-10 py-1 bg-[var(--bg)] space-y-1.5">
                {characters.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-dim)] pointer-events-none" />
                      <input
                        value={searchQuery}
                        onChange={(e) => {
                          setSearchQuery(e.target.value);
                          setVisibleLimit(40);
                        }}
                        placeholder={`Search ${characters.length} characters...`}
                        aria-label="Search characters"
                        className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                    <select
                      aria-label="Sort characters"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                      className="px-2.5 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-[11px] outline-none"
                    >
                      <option value="lines">Lines</option>
                      <option value="name">A–Z</option>
                      <option value="recent">Recent</option>
                      <option value="locked">Locked</option>
                    </select>
                  </div>
                )}
                <div className="flex items-center justify-between gap-1.5 text-[10px]">
                  <button
                    onClick={() =>
                      setVoiceSettings((v) => ({ ...v, spoilerSafeCast: !v.spoilerSafeCast }))
                    }
                    className={`px-2 py-1 rounded-lg border flex items-center gap-1 transition ${
                      voiceSettings.spoilerSafeCast
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]'
                        : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)]'
                    }`}
                  >
                    <EyeOff className="w-3 h-3" />
                    Spoiler-safe {voiceSettings.spoilerSafeCast ? 'ON' : 'OFF'}
                  </button>
                  <div className="flex items-center gap-1">
                    {onExportPreset && (
                      <button
                        onClick={onExportPreset}
                        className="px-2 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> Share
                      </button>
                    )}
                    {onImportPreset && (
                      <label className="px-2 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] flex items-center gap-1 cursor-pointer">
                        <Upload className="w-3 h-3" /> Import
                        <input
                          type="file"
                          accept=".json,.gz,.zip"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) onImportPreset(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* Editable Narrator Voice Card */}
              <div className="p-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)] text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)] flex items-center justify-center shrink-0 text-[10px] font-semibold">
                      N
                    </div>
                    <div className="min-w-0">
                      <span className="font-semibold text-[13px] block leading-tight">Narrator</span>
                      <p className="text-[10px] text-[var(--text-dim)] truncate">
                        3rd-person prose · {voiceSettings.engine}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() =>
                      onPreviewVoice('The wind swept across the silent valley as the story began.', {
                        voiceId: voiceSettings.narratorVoiceId,
                        geminiVoice: voiceSettings.narratorGeminiVoice || 'Charon',
                        phononVoice: voiceSettings.narratorPhononVoice || 'Hugh',
                        kokoroVoice: voiceSettings.narratorKokoroVoice || 'am_michael',
                        pitch: 1.0,
                        speed: 1.0
                      })
                    }
                    aria-label="Preview Narrator voice"
                    title="Preview Narrator voice"
                    className="p-1.5 rounded-lg hover:bg-[var(--chip-hover)] text-[var(--text-muted)] active:scale-95"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                </div>
                {voiceSettings.engine === 'gemini_tts' && (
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
                        {g.id} — {g.tone} ({g.gender})
                      </option>
                    ))}
                  </select>
                )}
                {voiceSettings.engine === 'kokoro' && (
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
                        {k.id} — {k.tone} ({k.gender})
                      </option>
                    ))}
                  </select>
                )}
                {voiceSettings.engine === 'phonon' && (
                  <select
                    aria-label="Narrator Phonon voice"
                    value={voiceSettings.narratorPhononVoice || 'Hugh'}
                    onChange={(e) =>
                      setVoiceSettings((v) => ({ ...v, narratorPhononVoice: e.target.value }))
                    }
                    className={INPUT_CLS}
                  >
                    {phononList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.id} — {p.tone || p.gender}
                      </option>
                    ))}
                  </select>
                )}
                {voiceSettings.engine === 'orpheus' && (
                  <select
                    aria-label="Narrator Orpheus voice"
                    value={voiceSettings.narratorOrpheusVoice || 'troy'}
                    onChange={(e) =>
                      setVoiceSettings((v) => ({ ...v, narratorOrpheusVoice: e.target.value }))
                    }
                    className={INPUT_CLS}
                  >
                    {['troy', 'austin', 'daniel', 'autumn', 'diana', 'hannah'].map((name) => (
                      <option key={name} value={name}>
                        {name} ({['autumn', 'diana', 'hannah'].includes(name) ? 'F' : 'M'})
                      </option>
                    ))}
                  </select>
                )}
                {(voiceSettings.engine === 'webspeech' || voiceSettings.engine === 'edge') && (
                  <select
                    aria-label="Narrator browser voice"
                    value={voiceSettings.narratorVoiceId || ''}
                    onChange={(e) =>
                      setVoiceSettings((v) => ({ ...v, narratorVoiceId: e.target.value }))
                    }
                    className={INPUT_CLS}
                  >
                    <option value="">Default System Voice</option>
                    {availableVoices.map((av) => (
                      <option key={av.voiceURI} value={av.voiceURI}>
                        {av.name} ({av.lang})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Character Roster */}
              <div className="space-y-2 pb-2">
                {characters.length === 0 && (
                  <div className="py-10 px-4 rounded-2xl bg-[var(--surface)] border border-dashed border-[var(--border)] text-center space-y-2">
                    <p className="text-xs font-medium text-[var(--text)]">No characters cast yet</p>
                    <p className="text-[11px] text-[var(--text-dim)]">
                      Run a rolling batch or upload an AI script bundle from the <strong>Script</strong> tab.
                    </p>
                    <button
                      onClick={() => setDrawerTab('script')}
                      className="mt-1 px-3 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-semibold"
                    >
                      Open Script Tools
                    </button>
                  </div>
                )}
                {characters.length > 0 && filteredChars.length === 0 && (
                  <div className="py-8 px-4 rounded-2xl bg-[var(--surface)] border border-dashed border-[var(--border)] text-center space-y-2">
                    <p className="text-xs font-medium text-[var(--text)]">
                      {searchQuery.trim()
                        ? `No matches for “${searchQuery.trim()}”`
                        : `${characters.length} character${characters.length === 1 ? '' : 's'} hidden by Spoiler-safe mode`}
                    </p>
                    <p className="text-[11px] text-[var(--text-dim)]">
                      {searchQuery.trim()
                        ? 'Try another name or alias, or turn off Spoiler-safe mode.'
                        : `You are on Ch. ${chapterIndex + 1}. Characters unlock as you reach their first scene — or show the full cast now.`}
                    </p>
                    {voiceSettings.spoilerSafeCast && (
                      <button
                        onClick={() => setVoiceSettings((v) => ({ ...v, spoilerSafeCast: false }))}
                        className="mt-1 px-3 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-semibold"
                      >
                        Show Full Cast ({characters.length})
                      </button>
                    )}
                  </div>
                )}
                {visibleChars.map((c) => (
                  <CharacterCard
                    key={c.characterId}
                    c={c}
                    engine={voiceSettings.engine}
                    availableVoices={availableVoices}
                    phononList={phononList}
                    onUpdateCharacter={onUpdateCharacter}
                    onPreviewVoice={onPreviewVoice}
                    aiSettings={aiSettings}
                    allCharacters={characters}
                    phononVoices={phononVoices}
                    geminiTextPool={geminiTextPool}
                    setGeminiTextPool={setGeminiTextPool}
                    onJumpToChapter={
                      onJumpToChapter
                        ? (idx) => {
                            onJumpToChapter(idx);
                            onClose();
                          }
                        : undefined
                    }
                  />
                ))}
                {filteredChars.length > visibleLimit && (
                  <button
                    onClick={() => setVisibleLimit((n) => n + 40)}
                    className="w-full py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--chip-hover)] text-xs font-medium"
                  >
                    Show more ({filteredChars.length - visibleLimit} remaining)
                  </button>
                )}
              </div>
            </>
          )}

          {/* ==================== TAB 2: SCRIPT & TOOLS ==================== */}
          {drawerTab === 'script' && (
            <div className="space-y-3 pb-4 text-xs">
              {/* External AI Full-EPUB Prompt + Bundle Import */}
              <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold flex items-center gap-1.5">
                      <FileJson className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                      External AI Full-Book Bundle
                    </p>
                    <p className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">
                      Copy a prompt for Gemini/ChatGPT/Claude to analyze the entire EPUB into one{' '}
                      <code className="font-mono">.json</code> cast + chapter script + ambient bundle.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] font-semibold text-[11px] flex items-center gap-1.5 hover:opacity-90 transition"
                  >
                    <Copy className="w-3 h-3" />
                    {promptCopied ? 'Copied!' : 'Copy Full-EPUB Prompt'}
                  </button>
                  {onImportPreset && (
                    <label className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] hover:bg-[var(--chip-hover)] text-[11px] font-medium flex items-center gap-1 cursor-pointer">
                      <Upload className="w-3 h-3" /> Upload .json / .zip
                      <input
                        type="file"
                        accept=".json,.gz,.zip"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onImportPreset(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                  {onImportBundleText && (
                    <button
                      type="button"
                      onClick={() => setPasteOpen((v) => !v)}
                      className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] hover:bg-[var(--chip-hover)] text-[11px] font-medium"
                    >
                      {pasteOpen ? 'Close Paste' : 'Paste JSON'}
                    </button>
                  )}
                  <label
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] hover:bg-[var(--chip-hover)] text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                    title="Select multiple part*.json chatbot files or a .zip archive to merge into one bundle"
                  >
                    <GitMerge className="w-3 h-3" /> Merge Parts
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
                          onShowToast?.('Select 2 or more .json/.gz bundle parts (or 1 .zip) to merge.', 'info');
                          return;
                        }
                        try {
                          const parsedBundles: AetherBookBundle[] = [];
                          for (const f of files) {
                            if (f.name.toLowerCase().endsWith('.zip')) {
                              const z = await extractAndMergeBundlesFromZip(f);
                              parsedBundles.push(z.bundle);
                              continue;
                            }
                            const txt = await decompressBackupFile(f);
                            const p = detectAndParseUploadedJson(txt);
                            if (p.kind === 'bundle') parsedBundles.push(p.bundle);
                          }
                          if (!parsedBundles.length) {
                            onShowToast?.('No valid bundle files found.', 'error');
                            return;
                          }
                          const merged = mergeMultipleBundles(parsedBundles);
                          const jsonStr = JSON.stringify(merged, null, 2);
                          const blob = await compressStringToGzipBlob(jsonStr);
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          const ext = typeof CompressionStream === 'function' ? 'json.gz' : 'json';
                          a.download = `${(activeBook.title || 'bundle').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32)}_merged.${ext}`;
                          a.click();
                          URL.revokeObjectURL(url);
                          onShowToast?.(
                            `Merged ${parsedBundles.length} part(s): ${merged.characters?.length || 0} chars, ${Object.keys(merged.chapters || {}).length} ch.`,
                            'success'
                          );
                        } catch {
                          onShowToast?.('Failed to merge selected bundle files.', 'error');
                        }
                      }}
                    />
                  </label>
                </div>
                {pasteOpen && onImportBundleText && (
                  <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
                    <textarea
                      rows={4}
                      value={pasteDraft}
                      onChange={(e) => setPasteDraft(e.target.value)}
                      placeholder="Paste returned JSON bundle here..."
                      spellCheck={false}
                      className={`${INPUT_CLS} font-mono resize-y`}
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setPasteDraft('');
                          setPasteOpen(false);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[var(--chip-bg)] text-[10px]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!pasteDraft.trim()}
                        onClick={() => {
                          onImportBundleText(pasteDraft);
                          setPasteDraft('');
                          setPasteOpen(false);
                        }}
                        className="px-3 py-1 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-[10px] font-semibold disabled:opacity-40"
                      >
                        Import
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Prompt-Based AI Voice Finder */}
              {finderOpen && (
                <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--accent)]/40 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--accent)' }}>
                      <Sparkles className="w-3.5 h-3.5" /> AI Voice Finder
                    </span>
                    <span className="text-[9px] text-[var(--text-dim)] font-mono">
                      {aiSettings.provider !== 'local' && aiSettings.apiKey
                        ? aiSettings.provider
                        : 'Smart local match'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                    Describe how the character should sound (age, pitch, tone, accent) to get the top 3 matches.
                  </p>
                  <textarea
                    rows={2}
                    value={finderPrompt}
                    onChange={(e) => setFinderPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        runFinder();
                      }
                    }}
                    placeholder="e.g. 25 yr old deep, calm, slightly weary swordsman..."
                    className={`${INPUT_CLS} resize-none`}
                  />
                  <div className="flex flex-wrap gap-1">
                    {QUICK_ARCHETYPES.map((chip) => (
                      <button
                        key={chip}
                        onClick={() => runFinder(chip)}
                        className="px-2 py-0.5 rounded-full bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[10px] text-[var(--text-muted)]"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Apply suggested voice to"
                      value={finderTargetId}
                      onChange={(e) => setFinderTargetId(e.target.value)}
                      className={`flex-1 min-w-0 ${INPUT_CLS}`}
                    >
                      <option value="N">Apply to: Narrator</option>
                      {characters.slice(0, 60).map((c) => (
                        <option key={c.characterId} value={c.characterId}>
                          Apply to: {c.canonicalName}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => runFinder()}
                      disabled={finderLoading || !finderPrompt.trim()}
                      className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-40 font-semibold text-[11px] whitespace-nowrap"
                    >
                      {finderLoading ? 'Matching...' : 'Find Voices'}
                    </button>
                  </div>
                  {finderResults.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {finderResults.map((rec, i) => (
                        <div
                          key={`${rec.geminiVoice}_${i}`}
                          className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold truncate" style={{ color: 'var(--accent-2)' }}>
                              #{i + 1} {getEngineVoiceLabel(rec, voiceSettings.engine)}{' '}
                              <span className="text-[10px] text-[var(--text-dim)] font-mono">
                                ({rec.matchScore}% · p{rec.pitch} · {rec.speed}x)
                              </span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() =>
                                  onPreviewVoice('Time bends around those who refuse to break.', {
                                    voiceId: rec.browserVoiceUri,
                                    geminiVoice: rec.geminiVoice,
                                    phononVoice: rec.phononVoice,
                                    kokoroVoice: rec.kokoroVoice,
                                    pitch: rec.pitch,
                                    depth: rec.depth,
                                    speed: rec.speed
                                  })
                                }
                                aria-label="Preview suggestion"
                                className="p-1.5 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)]"
                              >
                                <Play className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => applyFinderResult(rec)}
                                className="px-2 py-1 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-[10px] font-semibold"
                              >
                                Apply
                              </button>
                            </div>
                          </div>
                          <p className="text-[10px] text-[var(--text-muted)]">{rec.reason}</p>
                          <p className="text-[9px] text-[var(--text-dim)] font-mono">
                            Gemini: {rec.geminiVoice} · Kokoro: {rec.kokoroVoice} · Phonon:{' '}
                            {rec.phononVoice}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* POV Auto-Detection & Merge Narrator */}
              {(onUpdateBookPov || onUpdateNarratorMerge) && (
                <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5" style={{ color: 'var(--accent-2)' }} />
                      POV &amp; Narrator
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[var(--chip-bg)] border border-[var(--border)] text-[10px] font-mono">
                      {detectedPov === 'first' ? '1st Person' : '3rd Person'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[10px] text-[var(--text-dim)]">POV Mode</span>
                      <select
                        aria-label="Book POV mode"
                        value={activeBook.povMode || 'auto'}
                        onChange={(e) =>
                          onUpdateBookPov?.(e.target.value as 'auto' | 'first' | 'third')
                        }
                        className={INPUT_CLS}
                      >
                        <option value="auto">Auto ({detectedPov === 'first' ? '1st' : '3rd'})</option>
                        <option value="first">1st Person (MC = Narrator)</option>
                        <option value="third">3rd Person (Separate)</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] text-[var(--text-dim)]">Narrator Voice</span>
                      <select
                        aria-label="Merge narrator with character"
                        value={activeBook.narratorMergedCharId || ''}
                        onChange={(e) => onUpdateNarratorMerge?.(e.target.value || null)}
                        className={INPUT_CLS}
                      >
                        <option value="">Separate Narrator</option>
                        {characters.slice(0, 60).map((ch) => (
                          <option key={ch.characterId} value={ch.characterId}>
                            Merge → {ch.canonicalName}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="text-[10px] text-[var(--text-dim)] leading-snug">
                    Merging Narrator with the protagonist in 1st-person books combines both into 1 Gemini slot (~50% fewer calls).
                  </p>
                  {activeBook.seriesId && onToggleSeriesSharedCast && (
                    <label className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-[11px] cursor-pointer">
                      <span className="text-[var(--text-muted)]">
                        Share cast pool across series <span className="text-[10px] text-[var(--text-dim)]">(keeps returning voices; new chars added freely)</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={!!seriesSharedCast}
                        onChange={(e) => onToggleSeriesSharedCast(e.target.checked)}
                        className="accent-[var(--accent)] w-4 h-4 shrink-0"
                      />
                    </label>
                  )}
                </div>
              )}

              {/* Quick Gemini TTS Model Switcher */}
              {voiceSettings.engine === 'gemini_tts' && (
                <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold" style={{ color: 'var(--accent-2)' }}>
                      Gemini TTS Model
                    </span>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1 text-[10px] text-[var(--text-muted)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!voiceSettings.geminiTtsLockModel}
                          onChange={(e) =>
                            setVoiceSettings((v) => ({
                              ...v,
                              geminiTtsLockModel: e.target.checked
                            }))
                          }
                          className="accent-[var(--accent)] w-3.5 h-3.5"
                        />
                        Lock
                      </label>
                      <button
                        onClick={onScanGeminiModels}
                        disabled={scanningModels}
                        className="px-2 py-0.5 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] disabled:opacity-50 text-[10px]"
                      >
                        {scanningModels ? '...' : 'Scan'}
                      </button>
                    </div>
                  </div>
                  {(() => {
                    const ids = new Set<string>();
                    for (const m of geminiTtsPool) ids.add(m.id);
                    for (const p of KNOWN_GEMINI_TTS_PRESETS) ids.add(p.id);
                    const custom =
                      !!voiceSettings.geminiTtsModel && !ids.has(voiceSettings.geminiTtsModel);
                    return (
                      <select
                        aria-label="Gemini TTS model"
                        value={
                          custom ? voiceSettings.geminiTtsModel : voiceSettings.geminiTtsModel || ''
                        }
                        onChange={(e) =>
                          setVoiceSettings((v) => ({ ...v, geminiTtsModel: e.target.value }))
                        }
                        className={`${INPUT_CLS} font-mono`}
                      >
                        <option value="">Auto (3.x only, no 2.5)</option>
                        {Array.from(ids).map((id) => (
                          <option key={id} value={id}>
                            {id}
                            {id.includes('2.5') ? ' (legacy)' : ''}
                          </option>
                        ))}
                        {custom && (
                          <option value={voiceSettings.geminiTtsModel}>
                            {voiceSettings.geminiTtsModel} (custom)
                          </option>
                        )}
                      </select>
                    );
                  })()}
                </div>
              )}

              {/* Rolling Batch Analysis Card */}
              <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-2">
                <div className="flex justify-between items-center gap-2">
                  <span className="font-semibold">
                    {aiSettings.batchSize || 10}-Chapter Rolling Batch
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-full font-mono text-[10px] truncate max-w-[145px]"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    {activeModelId ||
                      (aiSettings.provider === 'local' ? 'Local Heuristics' : aiSettings.provider)}
                  </span>
                </div>
                <p className="text-[var(--text-muted)] text-[11px]">
                  {batchStatus.running
                    ? batchStatus.message
                    : `Analyzed up to Ch. ${(activeBook.highestAnalyzedChapter ?? -1) + 1} / ${activeBook.totalChapters}`}
                </p>
                {batchStatus.running && batchStatus.total > 0 && (
                  <div className="w-full h-1.5 rounded-full bg-[var(--chip-bg)] overflow-hidden">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${Math.round((batchStatus.current / batchStatus.total) * 100)}%`,
                        backgroundColor: 'var(--accent)'
                      }}
                    />
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {!batchStatus.running ? (
                    <>
                      <button
                        onClick={() =>
                          onRunBatch(
                            (activeBook.highestAnalyzedChapter ?? -1) + 1,
                            aiSettings.batchSize || 10,
                            false
                          )
                        }
                        disabled={remainingChapters <= 0}
                        className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-40 font-semibold"
                      >
                        Next {aiSettings.batchSize || 10} Ch.
                      </button>
                      {remainingChapters > 0 && (
                        <button
                          onClick={() =>
                            onRunBatch(
                              (activeBook.highestAnalyzedChapter ?? -1) + 1,
                              remainingChapters,
                              false
                            )
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] font-medium"
                        >
                          All ({remainingChapters})
                        </button>
                      )}
                      <button
                        onClick={() => onRunBatch(chapterIndex, 1, true)}
                        className="px-2.5 py-1.5 rounded-xl bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] flex items-center gap-1"
                        title="Re-analyze current chapter"
                      >
                        <RefreshCw className="w-3 h-3" /> Ch. {chapterIndex + 1}
                      </button>
                      {onReanalyzeChapterWithAi && (
                        <button
                          onClick={onReanalyzeChapterWithAi}
                          className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 flex items-center gap-1"
                          title="Force AI re-attribution on this chapter (overrides preset)"
                        >
                          <Sparkles className="w-3 h-3" /> AI Override
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      onClick={onPauseBatch}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-semibold"
                    >
                      Pause
                    </button>
                  )}
                </div>
              </div>

              {/* Offline Audio Downloader */}
              <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <HardDriveDownload className="w-3.5 h-3.5" style={{ color: 'var(--accent-2)' }} />
                    Offline Audio Download
                  </span>
                  <span className="text-[10px] text-[var(--text-dim)] font-mono">
                    {pinnedEntries.length} saved · {pinnedMb} MB
                  </span>
                </div>

                {audioDownloadStatus.running ? (
                  <div className="space-y-1.5">
                    <p className="text-[var(--text-muted)] text-[11px]">
                      {audioDownloadStatus.message}
                    </p>
                    <div className="w-full h-1.5 rounded-full bg-[var(--chip-bg)] overflow-hidden">
                      <div
                        className="h-full transition-all"
                        style={{
                          width: `${Math.max(4, Math.min(100, chPct))}%`,
                          backgroundColor: 'var(--accent-2)'
                        }}
                      />
                    </div>
                    <button
                      onClick={onCancelAudioDownload}
                      className="px-2.5 py-1 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold"
                    >
                      Cancel Download
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Chapters to download"
                      value={dlCount}
                      onChange={(e) => setDlCount(Number(e.target.value))}
                      className="bg-[var(--bg)] border border-[var(--border)] px-2.5 py-1.5 rounded-xl outline-none"
                    >
                      <option value={1}>This ch. (1)</option>
                      <option value={5}>Next 5 ch.</option>
                      <option value={10}>Next 10 ch.</option>
                      <option value={25}>Next 25 ch.</option>
                      <option value={50}>Next 50 ch.</option>
                      <option value={100}>Fill Quota (up to 100 ch.)</option>
                    </select>
                    <button
                      onClick={() => onDownloadAudioBatch(chapterIndex, dlCount)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                    >
                      Save Offline
                    </button>
                    {curCached && (
                      <button
                        onClick={() => onExportChapterWav(chapterIndex)}
                        title="Export current chapter WAV to device"
                        className="px-2.5 py-1.5 rounded-xl bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> .wav
                      </button>
                    )}
                    {audioCacheEntries.length > 0 && (
                      <button
                        disabled={exportingZip}
                        onClick={async () => {
                          setExportingZip(true);
                          try {
                            const res = await exportBookAudiobookZip(activeBook);
                            if (res.count > 0) {
                              onShowToast?.(`Exported ${res.count} chapter WAV(s) + manifest.json.`, 'success');
                            } else {
                              onShowToast?.('No cached chapter audio found to export.', 'info');
                            }
                          } catch {
                            onShowToast?.('Audiobook ZIP export failed.', 'error');
                          } finally {
                            setExportingZip(false);
                          }
                        }}
                        title="Export all cached chapter WAVs as a single .zip audiobook"
                        className="px-2.5 py-1.5 rounded-xl bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] disabled:opacity-50 flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> {exportingZip ? 'Zipping...' : `All (${audioCacheEntries.length}) .zip`}
                      </button>
                    )}
                  </div>
                )}
                {voiceSettings.engine === 'webspeech' && (
                  <p className="text-[10px] text-amber-400">
                    Tip: Switch to Phonon 31M, Kokoro-82M, or Gemini TTS in Settings for neural voices.
                  </p>
                )}
                {onCleanupAudio && audioCacheEntries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--border)]">
                    <button
                      onClick={() => onCleanupAudio('keep5')}
                      className="px-2 py-1 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[10px]"
                    >
                      Keep last 5
                    </button>
                    <button
                      onClick={() => onCleanupAudio('unpin_finished')}
                      className="px-2 py-1 rounded-lg bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[10px]"
                    >
                      Unpin finished
                    </button>
                    <button
                      onClick={() => onCleanupAudio('clear_before')}
                      className="px-2 py-1 rounded-lg bg-[var(--chip-bg)] hover:bg-rose-500/20 hover:text-rose-400 text-[10px]"
                    >
                      Clear before Ch.{chapterIndex + 1}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 3: QA REVIEW ==================== */}
          {drawerTab === 'qa' && (
            <div className="space-y-2.5 pb-4 text-xs">
              <div className="p-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)] flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">Ch. {chapterIndex + 1} Dialogue Script</p>
                  <p className="text-[10px] text-[var(--text-dim)] mt-0.5">
                    {qaDialogue.length} lines ·{' '}
                    <span className={qaUnattributed > 0 ? 'text-amber-400 font-medium' : 'text-emerald-400'}>
                      {qaUnattributed} unattributed
                    </span>
                  </p>
                </div>
                {onReanalyzeChapterWithAi && (
                  <button
                    onClick={onReanalyzeChapterWithAi}
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] text-[10px] font-semibold flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" /> AI Re-tag Ch. {chapterIndex + 1}
                  </button>
                )}
              </div>
              {(() => {
                let streak = 1;
                return qaDialogue.map((seg, idx) => {
                  if (idx > 0 && qaDialogue[idx - 1].speakerId === seg.speakerId) streak++;
                  else streak = 1;
                  const anomaly = seg.speakerId === 'N' || streak >= 6;
                  return (
                    <div
                      key={seg.segmentId}
                      className={`p-2.5 rounded-2xl bg-[var(--surface)] border space-y-1.5 ${
                        anomaly ? 'border-amber-500/45' : 'border-[var(--border)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <select
                          aria-label={`Speaker for line ${idx + 1}`}
                          value={seg.speakerId}
                          onChange={(e) => onReassignSpeaker?.(seg.segmentId, e.target.value)}
                          className="max-w-[190px] px-2 py-1 rounded-lg bg-[var(--bg)] border border-[var(--border)] text-[11px] font-semibold outline-none"
                        >
                          <option value="N">Narrator (N)</option>
                          {characters.map((ch) => (
                            <option key={ch.characterId} value={ch.characterId}>
                              {ch.canonicalName}
                            </option>
                          ))}
                        </select>
                        {anomaly && (
                          <span className="text-[10px] text-amber-400 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            {seg.speakerId === 'N' ? 'Unattributed' : `${streak}× streak`}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] line-clamp-2">{seg.text}</p>
                    </div>
                  );
                });
              })()}
            </div>
          )}

          {/* ==================== TAB 4: GLOSSARY ==================== */}
          {drawerTab === 'glossary' && (
            <div className="space-y-2.5 pb-4 text-xs">
              <div className="p-3.5 rounded-2xl bg-[var(--surface)] border border-[var(--border)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" style={{ color: 'var(--accent-2)' }} />
                    Pronunciation Dictionary
                  </span>
                  {onSeedGlossary && (
                    <button
                      onClick={onSeedGlossary}
                      className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-medium"
                    >
                      Load Defaults
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-[var(--text-dim)]">
                  Replaces terms strictly before TTS synthesis (book text stays untouched).
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={glossPattern}
                    onChange={(e) => setGlossPattern(e.target.value)}
                    placeholder="Word (e.g. Qi)"
                    className={INPUT_CLS}
                  />
                  <input
                    value={glossReplace}
                    onChange={(e) => setGlossReplace(e.target.value)}
                    placeholder="Say as (e.g. Chee)"
                    className={INPUT_CLS}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={glossRegex}
                      onChange={(e) => setGlossRegex(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    Regex
                  </label>
                  <button
                    onClick={() => {
                      if (!glossPattern.trim()) return;
                      onSaveGlossaryEntry?.({
                        pattern: glossPattern.trim(),
                        replacement: glossReplace,
                        isRegex: glossRegex,
                        enabled: true
                      });
                      setGlossPattern('');
                      setGlossReplace('');
                    }}
                    className="px-3 py-1 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] font-semibold text-[11px] flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                </div>
              </div>
              {glossary.map((g) => (
                <div
                  key={g.id}
                  className="px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] flex items-center justify-between gap-2"
                >
                  <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={g.enabled}
                      onChange={(e) => onSaveGlossaryEntry?.({ ...g, enabled: e.target.checked })}
                      className="accent-[var(--accent)]"
                    />
                    <span className="truncate font-mono text-[11px]">
                      {g.pattern} → <strong style={{ color: 'var(--accent-2)' }}>{g.replacement}</strong>
                    </span>
                  </label>
                  <button
                    onClick={() => onDeleteGlossaryEntry?.(g.id)}
                    aria-label={`Remove ${g.pattern}`}
                    className="p-1 text-[var(--text-dim)] hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Manual Character Merge Footer */}
        {characters.length >= 2 && (
          <div className="pt-2 mt-2 border-t border-[var(--border)] text-xs shrink-0 space-y-2">
            <button
              type="button"
              onClick={() => setMergeOpen((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] px-1"
            >
              <span className="flex items-center gap-1.5 font-medium">
                <GitMerge className="w-3.5 h-3.5" /> Manual Merge Characters
              </span>
              {mergeOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            </button>
            {mergeOpen && (
              <div className="flex gap-1.5">
                <select
                  aria-label="Merge from character"
                  value={mergeFromId}
                  onChange={(e) => setMergeFromId(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] outline-none"
                >
                  <option value="">From...</option>
                  {filteredChars.map((c) => (
                    <option key={c.characterId} value={c.characterId}>
                      {c.canonicalName}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Merge into character"
                  value={mergeToId}
                  onChange={(e) => setMergeToId(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--border)] outline-none"
                >
                  <option value="">Into...</option>
                  {filteredChars.map((c) => (
                    <option key={c.characterId} value={c.characterId}>
                      {c.canonicalName}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => {
                    if (mergeFromId && mergeToId && mergeFromId !== mergeToId) {
                      onMergeCharacters(mergeFromId, mergeToId);
                      setMergeFromId('');
                      setMergeToId('');
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] font-semibold"
                >
                  Merge
                </button>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
