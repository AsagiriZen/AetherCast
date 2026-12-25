import { memo, useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle, BookOpen, Check, Download, EyeOff, GitMerge, HardDriveDownload,
  Lock, Play, Plus, RefreshCw, Search, Sparkles, Trash2, Undo2, Unlock, Upload, Users, Wand2, X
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
  detectedPov?: 'first' | 'third';
  onUpdateBookPov?: (pov: 'auto' | 'first' | 'third') => void;
  onUpdateNarratorMerge?: (charId: string | null) => void;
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
  const [aiOpen, setAiOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<VoiceRecommendation[]>([]);

  const runSuggest = async (customPrompt?: string) => {
    const q = (customPrompt ?? prompt).trim() || c.voiceDescription || `${c.traits?.age || 'adult'} ${c.traits?.gender === 'F' ? 'female' : 'male'}`;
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

  return (
    <div className="p-3 rounded-xl bg-[#2B2B2B] text-xs space-y-2 border border-white/5 contain-content">
      <div className="flex justify-between items-start gap-2">
        <div className="min-w-0 flex-1">
          <span className="font-semibold text-sm truncate block">
            {c.canonicalName}{' '}
            <span className="text-[11px] text-white/45 font-normal">
              ({c.traits?.gender || 'U'} · {c.traits?.age || 'adult'} · {c.lineCount || 0})
            </span>
          </span>
          {c.aliases && c.aliases.length > 0 && (
            <span className="text-[10px] text-white/45 truncate block">
              aka {c.aliases.slice(0, 3).join(', ')}
            </span>
          )}
          {c.voiceDescription && (
            <p className="text-[10px] text-[#93C5FD]/85 line-clamp-2 mt-0.5 leading-snug">
              {c.voiceDescription}
            </p>
          )}
          {onJumpToChapter && (c.firstSeenChapter !== undefined || (c.lastSeenChapter || 0) > 0) && (
            <div className="flex flex-wrap gap-1 mt-1">
              {c.firstSeenChapter !== undefined && (
                <button
                  onClick={() => onJumpToChapter(c.firstSeenChapter!)}
                  className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[9px] text-white/65"
                >
                  First: Ch. {c.firstSeenChapter + 1}
                </button>
              )}
              {(c.lastSeenChapter || 0) > 0 && (
                <button
                  onClick={() => onJumpToChapter(c.lastSeenChapter)}
                  className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[9px] text-white/65"
                >
                  Last: Ch. {c.lastSeenChapter + 1}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-0.5 flex-shrink-0">
          <button
            onClick={() =>
              onPreviewVoice(`Hello, I am ${c.canonicalName}. Let us see what fate has prepared for us.`, {
                voiceId: c.voiceId,
                geminiVoice: c.geminiVoice,
                phononVoice: c.phononVoice,
                kokoroVoice: c.kokoroVoice,
                pitch: c.pitch,
                speed: c.speed
              })
            }
            aria-label={`Preview voice for ${c.canonicalName}`}
            title="Test current voice"
            className="p-1.5 rounded-lg hover:bg-white/10 text-white/60 hover:text-white active:scale-95"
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
            className={`p-1.5 rounded-lg hover:bg-white/10 active:scale-95 ${
              aiOpen ? 'text-[#F07178] bg-[#F07178]/15' : 'text-amber-300/80'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onUpdateCharacter(c.characterId, { isUserLocked: !c.isUserLocked })}
            aria-label={c.isUserLocked ? 'Unlock character voice' : 'Lock character voice'}
            title={c.isUserLocked ? 'Locked (protected from auto-overwrite)' : 'Click to lock voice'}
            className={`p-1.5 rounded-lg hover:bg-white/10 active:scale-95 ${
              c.isUserLocked ? 'text-[#F07178]' : 'text-white/40'
            }`}
          >
            {c.isUserLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Inline AI Voice Prompt Box */}
      {aiOpen && (
        <div className="p-2.5 rounded-lg bg-[#202020] border border-[#F07178]/30 space-y-2">
          <div className="flex gap-1.5">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') runSuggest();
              }}
              placeholder="e.g. 25 yr old deep calm stoic..."
              aria-label={`Describe voice for ${c.canonicalName}`}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#2B2B2B] border border-white/10 text-[11px] outline-none focus:border-[#F07178]"
            />
            <button
              onClick={() => runSuggest()}
              disabled={loading}
              className="px-2.5 py-1.5 rounded-lg bg-[#F07178] hover:bg-[#e56068] disabled:opacity-50 text-white font-medium text-[11px] flex items-center gap-1 whitespace-nowrap"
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
                className="px-2 py-0.5 rounded-full bg-white/5 hover:bg-white/10 text-[10px] text-white/70"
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
                  className="p-2 rounded-lg bg-[#2B2B2B] border border-white/5 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-semibold text-[11px] truncate text-[#93C5FD]">
                      #{i + 1} {getEngineVoiceLabel(rec, engine)}
                      <span className="ml-1 text-[9px] text-white/45 font-mono">
                        {rec.matchScore}% · p{rec.pitch} · {rec.speed}x
                      </span>
                    </span>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        onClick={() =>
                          onPreviewVoice(`I am ${c.canonicalName}. That path belongs to me alone.`, {
                            voiceId: rec.browserVoiceUri,
                            geminiVoice: rec.geminiVoice,
                            phononVoice: rec.phononVoice,
                            kokoroVoice: rec.kokoroVoice,
                            pitch: rec.pitch,
                            speed: rec.speed
                          })
                        }
                        className="p-1 rounded bg-white/10 hover:bg-white/15"
                        aria-label="Preview suggested voice"
                      >
                        <Play className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => applySuggestion(rec)}
                        className="px-2 py-0.5 rounded bg-[#F07178] hover:bg-[#e56068] text-white text-[10px] font-medium flex items-center gap-0.5"
                      >
                        <Check className="w-2.5 h-2.5" /> Apply
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-white/60 leading-snug">{rec.reason}</p>
                  <p className="text-[9px] text-white/40 font-mono truncate">
                    G:{rec.geminiVoice} · K:{rec.kokoroVoice} · P:{rec.phononVoice} · {rec.source}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {engine === 'gemini_tts' && (
        <select
          aria-label={`Gemini voice for ${c.canonicalName}`}
          value={c.geminiVoice || 'Puck'}
          onChange={(e) => onUpdateCharacter(c.characterId, { geminiVoice: e.target.value, isUserLocked: true })}
          className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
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
          onChange={(e) => onUpdateCharacter(c.characterId, { phononVoice: e.target.value, isUserLocked: true })}
          className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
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
          onChange={(e) => onUpdateCharacter(c.characterId, { kokoroVoice: e.target.value, isUserLocked: true })}
          className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
        >
          {KOKORO_DEFAULT_VOICES.map((k) => (
            <option key={k.id} value={k.id}>
              {k.id} ({k.tone})
            </option>
          ))}
        </select>
      )}

      {engine === 'orpheus' && (
        <p className="text-[10px] text-white/50 px-2 py-1.5 rounded bg-[#212121] border border-white/10">
          Auto-mapped across 6 Groq Orpheus voices (troy, austin, daniel / autumn, diana, hannah) by gender &amp; name.
        </p>
      )}

      {(engine === 'webspeech' || engine === 'edge') && (
        <select
          aria-label={`Voice for ${c.canonicalName}`}
          value={c.voiceId || ''}
          onChange={(e) => onUpdateCharacter(c.characterId, { voiceId: e.target.value, isUserLocked: true })}
          className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
        >
          <option value="">Default Voice</option>
          {availableVoices.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI}>
              {v.name}
            </option>
          ))}
        </select>
      )}

      <div className="grid grid-cols-2 gap-3 pt-1 text-[10px] text-white/65">
        <label className="min-w-0 space-y-1 block">
          <div className="flex items-center justify-between">
            <span>Speed</span>
            <span className="font-mono text-white/85">{(c.speed || 1).toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min="0.7"
            max="1.5"
            step="0.05"
            value={c.speed || 1.0}
            onChange={(e) => onUpdateCharacter(c.characterId, { speed: Number(e.target.value) })}
            className="w-full min-w-0 block accent-[#F07178]"
          />
        </label>
        <label className="min-w-0 space-y-1 block">
          <div className="flex items-center justify-between">
            <span>Pitch</span>
            <span className="font-mono text-white/85">{(c.pitch || 1).toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0.7"
            max="1.4"
            step="0.05"
            value={c.pitch || 1.0}
            onChange={(e) => onUpdateCharacter(c.characterId, { pitch: Number(e.target.value) })}
            className="w-full min-w-0 block accent-[#F07178]"
          />
        </label>
      </div>
      <div className="flex items-center gap-2 pt-0.5 text-[10px] text-white/65">
        <label className="flex-1 min-w-0 space-y-1 block">
          <div className="flex items-center justify-between">
            <span>Voice Depth (bass / beast)</span>
            <span className="font-mono text-white/85">
              {(c.depth || 0) > 0 ? `+${c.depth}` : (c.depth || 0)} st
            </span>
          </div>
          <input
            type="range"
            aria-label={`Voice depth for ${c.canonicalName}`}
            min="-8"
            max="4"
            step="1"
            value={c.depth || 0}
            onChange={(e) => onUpdateCharacter(c.characterId, { depth: Number(e.target.value), isUserLocked: true })}
            className="w-full min-w-0 block accent-[#F07178]"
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
          className={`px-2 py-1 rounded text-[10px] font-medium shrink-0 mt-3 border transition ${
            (c.depth || 0) <= -4
              ? 'bg-[#F07178] text-white border-transparent'
              : 'bg-white/5 border-white/10 text-white/75 hover:bg-white/10'
          }`}
        >
          {(c.depth || 0) <= -4 ? 'Beast ON' : 'Beast'}
        </button>
      </div>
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
  detectedPov = 'third',
  onUpdateBookPov,
  onUpdateNarratorMerge
}: CastDrawerProps) {
  const [drawerTab, setDrawerTab] = useState<'cast' | 'qa' | 'glossary'>('cast');
  const [glossPattern, setGlossPattern] = useState('');
  const [glossReplace, setGlossReplace] = useState('');
  const [glossRegex, setGlossRegex] = useState(false);
  const [mergeFromId, setMergeFromId] = useState('');
  const [mergeToId, setMergeToId] = useState('');
  const [dlCount, setDlCount] = useState(25);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'lines' | 'name' | 'recent' | 'locked'>('lines');
  const [visibleLimit, setVisibleLimit] = useState(40);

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
            const preset = PHONON_DEFAULT_VOICES.find((p) => p.id.toLowerCase() === id.toLowerCase());
            return preset || { id, gender: 'U' as const, tone: 'Catalog' };
          })
        : PHONON_DEFAULT_VOICES,
    [phononVoices]
  );

  const filteredChars = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = characters;
    if (voiceSettings.spoilerSafeCast) {
      list = list.filter((c) => c.firstSeenChapter === undefined || c.firstSeenChapter <= chapterIndex);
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
    else if (sortBy === 'recent') sorted.sort((a, b) => (b.lastSeenChapter || 0) - (a.lastSeenChapter || 0));
    else if (sortBy === 'locked') sorted.sort((a, b) => Number(b.isUserLocked) - Number(a.isUserLocked) || (b.lineCount || 0) - (a.lineCount || 0));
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
    [aiSettings, availableVoices, characters, finderPrompt, finderTargetId, geminiTextPool, phononVoices, setGeminiTextPool]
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
          ((audioDownloadStatus.current - 1 +
            (audioDownloadStatus.chunkTotal > 0
              ? audioDownloadStatus.chunkDone / audioDownloadStatus.chunkTotal
              : 0)) /
            audioDownloadStatus.total) *
            100
        )
      : 0;

  const visibleChars = filteredChars.slice(0, visibleLimit);
  const remainingChapters = Math.max(0, activeBook.totalChapters - 1 - (activeBook.highestAnalyzedChapter ?? -1));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Cast and Batch Queue"
      data-no-swipe="true"
    >
      <div className="fixed inset-0 bg-black/55" onClick={onClose} />
      <aside className="relative z-10 w-[400px] max-w-[94vw] h-[100dvh] bg-[#212121] text-[#ECECEC] px-3.5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col shadow-2xl will-change-transform">
        <div className="flex items-center justify-between mb-3 flex-shrink-0">
          <span className="font-semibold flex items-center gap-2 text-sm sm:text-base">
            <Users className="w-5 h-5 text-[#F07178]" />
            Cast &amp; Voice Studio
          </span>
          <div className="flex items-center gap-1">
            {undoCount > 0 && onUndoLastEdit && (
              <button
                onClick={onUndoLastEdit}
                title={`Undo last edit (${undoCount})`}
                className="px-2 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 text-[11px] flex items-center gap-1"
              >
                <Undo2 className="w-3.5 h-3.5" />
                {undoCount}
              </button>
            )}
            <button
              onClick={() => setFinderOpen((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition active:scale-95 ${
                finderOpen
                  ? 'bg-[#F07178] text-white'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25'
              }`}
              title="Describe a character voice in a prompt"
            >
              <Wand2 className="w-3.5 h-3.5" /> AI Voice
            </button>
            <button
              onClick={onClose}
              aria-label="Close cast drawer"
              className="p-2 rounded-full hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Studio Tabs: Cast / Dialogue QA Review / Pronunciation Glossary */}
        <div className="grid grid-cols-3 gap-1 mb-2.5 p-1 rounded-xl bg-[#2B2B2B] text-xs flex-shrink-0">
          {[
            { id: 'cast' as const, label: `Cast (${filteredChars.length})` },
            { id: 'qa' as const, label: 'QA Review' },
            { id: 'glossary' as const, label: `Glossary (${glossary.length})` }
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setDrawerTab(t.id)}
              className={`py-1.5 rounded-lg font-medium transition ${
                drawerTab === t.id ? 'bg-[#F07178] text-white' : 'text-white/65 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain space-y-2.5 pr-1">
          {drawerTab === 'qa' && (
            <div className="space-y-2 pb-4 text-xs">
              <div className="p-2.5 rounded-xl bg-[#2B2B2B] border border-white/10 flex items-center justify-between gap-2">
                <span className="text-white/75">Ch. {chapterIndex + 1} Dialogue Script</span>
                {onReanalyzeChapterWithAi && (
                  <button
                    onClick={onReanalyzeChapterWithAi}
                    className="px-2.5 py-1 rounded-lg bg-[#F07178] hover:bg-[#e56068] text-white text-[10px] font-medium flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" /> AI Re-tag Ch. {chapterIndex + 1}
                  </button>
                )}
              </div>
              {(() => {
                const dlg = chapterSegments.filter((s) => s.isDialogue && s.speakerId !== 'SYS' && s.mode !== 't');
                let streak = 1;
                return dlg.map((seg, idx) => {
                  if (idx > 0 && dlg[idx - 1].speakerId === seg.speakerId) streak++;
                  else streak = 1;
                  const anomaly = seg.speakerId === 'N' || streak >= 6;
                  return (
                    <div
                      key={seg.segmentId}
                      className={`p-2.5 rounded-lg bg-[#2B2B2B] border space-y-1.5 ${
                        anomaly ? 'border-amber-500/50' : 'border-white/5'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <select
                          aria-label={`Speaker for line ${idx + 1}`}
                          value={seg.speakerId}
                          onChange={(e) => onReassignSpeaker?.(seg.segmentId, e.target.value)}
                          className="max-w-[180px] px-2 py-1 rounded bg-[#212121] border border-white/10 text-[11px] font-semibold outline-none"
                        >
                          <option value="N">Narrator (N)</option>
                          {characters.map((ch) => (
                            <option key={ch.characterId} value={ch.characterId}>{ch.canonicalName}</option>
                          ))}
                        </select>
                        {anomaly && (
                          <span className="text-[10px] text-amber-300 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            {seg.speakerId === 'N' ? 'Unattributed' : `${streak}× streak`}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-white/80 line-clamp-2">{seg.text}</p>
                    </div>
                  );
                });
              })()}
            </div>
          )}

          {drawerTab === 'glossary' && (
            <div className="space-y-2.5 pb-4 text-xs">
              <div className="p-3 rounded-xl bg-[#2B2B2B] border border-white/10 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#93C5FD]" /> Pronunciation Dictionary
                  </span>
                  {onSeedGlossary && (
                    <button
                      onClick={onSeedGlossary}
                      className="px-2 py-1 rounded bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 text-[10px]"
                    >
                      Load Defaults
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-white/55">
                  Replaces terms strictly before TTS synthesis (book text stays untouched).
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={glossPattern}
                    onChange={(e) => setGlossPattern(e.target.value)}
                    placeholder="Word (e.g. Qi)"
                    className="px-2 py-1.5 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
                  />
                  <input
                    value={glossReplace}
                    onChange={(e) => setGlossReplace(e.target.value)}
                    placeholder="Say as (e.g. Chee)"
                    className="px-2 py-1.5 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[10px] text-white/70 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={glossRegex}
                      onChange={(e) => setGlossRegex(e.target.checked)}
                      className="accent-[#F07178]"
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
                    className="px-3 py-1 rounded bg-[#F07178] hover:bg-[#e56068] text-white font-medium text-[11px] flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                </div>
              </div>
              {glossary.map((g) => (
                <div key={g.id} className="px-3 py-2 rounded-lg bg-[#2B2B2B] flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={g.enabled}
                      onChange={(e) => onSaveGlossaryEntry?.({ ...g, enabled: e.target.checked })}
                      className="accent-[#F07178]"
                    />
                    <span className="truncate font-mono text-[11px]">
                      {g.pattern} → <strong className="text-[#93C5FD]">{g.replacement}</strong>
                    </span>
                  </label>
                  <button
                    onClick={() => onDeleteGlossaryEntry?.(g.id)}
                    aria-label={`Remove ${g.pattern}`}
                    className="p-1 text-white/45 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {drawerTab === 'cast' && (<>
          {/* POV Auto-Detection & Merge Narrator into Character (cuts Gemini calls ~2x on 1st-person books!) */}
          {(onUpdateBookPov || onUpdateNarratorMerge) && (
            <div className="p-3 rounded-xl bg-[#2B2B2B] border border-white/10 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[#93C5FD]" /> POV &amp; Narrator
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-[10px] font-mono text-[#93C5FD]">
                  Detected: {detectedPov === 'first' ? '1st Person' : '3rd Person'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-white/50">POV Mode</span>
                  <select
                    aria-label="Book POV mode"
                    value={activeBook.povMode || 'auto'}
                    onChange={(e) => onUpdateBookPov?.(e.target.value as 'auto' | 'first' | 'third')}
                    className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
                  >
                    <option value="auto">Auto ({detectedPov === 'first' ? '1st' : '3rd'})</option>
                    <option value="first">1st Person (MC = Narrator)</option>
                    <option value="third">3rd Person (Separate)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-white/50">Narrator Voice</span>
                  <select
                    aria-label="Merge narrator with character"
                    value={activeBook.narratorMergedCharId || ''}
                    onChange={(e) => onUpdateNarratorMerge?.(e.target.value || null)}
                    className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 text-[11px] outline-none"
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
              <p className="text-[10px] text-white/50 leading-snug">
                Merging Narrator with the protagonist in 1st-person books combines both into 1 Gemini speaker slot (~50% fewer calls).
              </p>
            </div>
          )}

          {/* Prompt-Based AI Voice Finder */}
          {finderOpen && (
            <div className="p-3 rounded-xl bg-gradient-to-br from-[#2E2528] to-[#26262C] border border-[#F07178]/35 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5 text-[#F7A3A8]">
                  <Sparkles className="w-3.5 h-3.5" /> AI Voice Finder (Prompt)
                </span>
                <span className="text-[9px] text-white/50 font-mono">
                  {aiSettings.provider !== 'local' && aiSettings.apiKey ? aiSettings.provider : 'Smart local match'}
                </span>
              </div>
              <p className="text-[11px] text-white/65 leading-snug">
                Describe how the character should sound (age, pitch, tone, accent) and get the top 3 matching voices.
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
                className="w-full px-2.5 py-2 rounded-lg bg-[#1E1E1E] border border-white/10 text-xs outline-none focus:border-[#F07178] resize-none"
              />
              <div className="flex flex-wrap gap-1">
                {QUICK_ARCHETYPES.map((chip) => (
                  <button
                    key={chip}
                    onClick={() => runFinder(chip)}
                    className="px-2 py-0.5 rounded-full bg-white/8 hover:bg-white/15 text-[10px] text-white/75"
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
                  className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-[#1E1E1E] border border-white/10 text-[11px] outline-none"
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
                  className="px-3 py-1.5 rounded-lg bg-[#F07178] hover:bg-[#e56068] disabled:opacity-40 text-white font-medium text-[11px] whitespace-nowrap"
                >
                  {finderLoading ? 'Matching...' : 'Find Voices'}
                </button>
              </div>
              {finderResults.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {finderResults.map((rec, i) => (
                    <div key={`${rec.geminiVoice}_${i}`} className="p-2.5 rounded-lg bg-[#1E1E1E] border border-white/10 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#93C5FD] truncate">
                          #{i + 1} {getEngineVoiceLabel(rec, voiceSettings.engine)}{' '}
                          <span className="text-[10px] text-white/45 font-mono">
                            ({rec.matchScore}% match · p{rec.pitch} · {rec.speed}x)
                          </span>
                        </span>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button
                            onClick={() =>
                              onPreviewVoice('Time bends around those who refuse to break.', {
                                voiceId: rec.browserVoiceUri,
                                geminiVoice: rec.geminiVoice,
                                phononVoice: rec.phononVoice,
                                kokoroVoice: rec.kokoroVoice,
                                pitch: rec.pitch,
                                speed: rec.speed
                              })
                            }
                            aria-label="Preview suggestion"
                            className="p-1.5 rounded bg-white/10 hover:bg-white/15"
                          >
                            <Play className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => applyFinderResult(rec)}
                            className="px-2 py-1 rounded bg-[#F07178] hover:bg-[#e56068] text-white text-[10px] font-medium"
                          >
                            Apply
                          </button>
                        </div>
                      </div>
                      <p className="text-[10px] text-white/65">{rec.reason}</p>
                      <p className="text-[9px] text-white/40 font-mono">
                        Gemini: {rec.geminiVoice} · Kokoro: {rec.kokoroVoice} · Phonon: {rec.phononVoice}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Quick Gemini TTS Model Switcher (lock to 3.x / skip legacy 2.5) */}
          {voiceSettings.engine === 'gemini_tts' && (
            <div className="p-2.5 rounded-xl bg-[#2B2B2B] border border-white/10 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#93C5FD]">Gemini TTS Model</span>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-[10px] text-white/75 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!voiceSettings.geminiTtsLockModel}
                      onChange={(e) =>
                        setVoiceSettings((v) => ({ ...v, geminiTtsLockModel: e.target.checked }))
                      }
                      className="accent-[#F07178] w-3.5 h-3.5"
                    />
                    Lock
                  </label>
                  <button
                    onClick={onScanGeminiModels}
                    disabled={scanningModels}
                    className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/15 disabled:opacity-50 text-[10px]"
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
                    value={custom ? voiceSettings.geminiTtsModel : voiceSettings.geminiTtsModel || ''}
                    onChange={(e) =>
                      setVoiceSettings((v) => ({ ...v, geminiTtsModel: e.target.value }))
                    }
                    className="w-full px-2 py-1.5 rounded-lg bg-[#212121] border border-white/10 text-[11px] font-mono outline-none"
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

          {/* Built-in Cast Preset Banner (e.g., A Regressor's Tale of Cultivation) */}
          {matchingPreset && onApplyPreset && (
            <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-xs flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-emerald-300 truncate">
                  Curated Cast Available ({matchingPreset.characters.length} chars)
                </p>
                <p className="text-[10px] text-white/65 truncate">
                  Canon-matched voices across all {matchingPreset.expectedChapters || activeBook.totalChapters} ch.
                </p>
              </div>
              <button
                onClick={onApplyPreset}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-[11px] flex-shrink-0"
              >
                Re-apply
              </button>
            </div>
          )}

          {/* Rolling Batch Status Card */}
          <div className="p-3 rounded-xl bg-[#303030] text-xs space-y-2 border border-white/5">
            <div className="flex justify-between items-center gap-2">
              <span className="font-semibold">{aiSettings.batchSize || 10}-Chapter Rolling Batch</span>
              <span className="px-2 py-0.5 rounded bg-[#F07178]/20 text-[#F07178] font-mono text-[10px] truncate max-w-[150px]">
                {activeModelId || (aiSettings.provider === 'local' ? 'Local Heuristics' : aiSettings.provider)}
              </span>
            </div>
            <p className="text-white/70">
              {batchStatus.running
                ? batchStatus.message
                : `Analyzed up to Ch. ${(activeBook.highestAnalyzedChapter ?? -1) + 1} / ${activeBook.totalChapters}`}
            </p>
            {batchStatus.running && batchStatus.total > 0 && (
              <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                <div
                  className="h-full bg-[#F07178] transition-all"
                  style={{ width: `${Math.round((batchStatus.current / batchStatus.total) * 100)}%` }}
                />
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {!batchStatus.running ? (
                <>
                  <button
                    onClick={() =>
                      onRunBatch((activeBook.highestAnalyzedChapter ?? -1) + 1, aiSettings.batchSize || 10, false)
                    }
                    disabled={remainingChapters <= 0}
                    className="px-3 py-1.5 rounded-lg bg-[#F07178] hover:bg-[#e56068] disabled:opacity-40 text-white font-medium"
                  >
                    Next {aiSettings.batchSize || 10} Ch.
                  </button>
                  {remainingChapters > 0 && (
                    <button
                      onClick={() =>
                        onRunBatch((activeBook.highestAnalyzedChapter ?? -1) + 1, remainingChapters, false)
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 font-medium"
                    >
                      All ({remainingChapters})
                    </button>
                  )}
                  <button
                    onClick={() => onRunBatch(chapterIndex, 1, true)}
                    className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1"
                    title="Re-analyze current chapter"
                  >
                    <RefreshCw className="w-3 h-3" /> Ch. {chapterIndex + 1}
                  </button>
                  {onReanalyzeChapterWithAi && (
                    <button
                      onClick={onReanalyzeChapterWithAi}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-500/30 hover:bg-amber-500/30 flex items-center gap-1"
                      title="Force AI re-attribution on this chapter (overrides preset)"
                    >
                      <Sparkles className="w-3 h-3" /> AI Override
                    </button>
                  )}
                </>
              ) : (
                <button
                  onClick={onPauseBatch}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-medium"
                >
                  Pause
                </button>
              )}
            </div>
          </div>

          {/* Offline Audio Downloader */}
          <div className="p-3 rounded-xl bg-[#2B2B2B] text-xs space-y-2 border border-white/10">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1.5">
                <HardDriveDownload className="w-3.5 h-3.5 text-[#5C9CE6]" />
                Offline Audio Download
              </span>
              <span className="text-[10px] text-white/55 font-mono">
                {pinnedEntries.length} saved · {pinnedMb} MB
              </span>
            </div>

            {audioDownloadStatus.running ? (
              <div className="space-y-1.5">
                <p className="text-white/80 text-[11px]">{audioDownloadStatus.message}</p>
                <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                  <div
                    className="h-full bg-[#5C9CE6] transition-all"
                    style={{ width: `${Math.max(4, Math.min(100, chPct))}%` }}
                  />
                </div>
                <button
                  onClick={onCancelAudioDownload}
                  className="px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-medium"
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
                  className="bg-[#212121] border border-white/10 px-2 py-1.5 rounded-lg outline-none"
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
                  className="px-3 py-1.5 rounded-lg bg-[#5C9CE6] hover:bg-[#4b8bd5] text-white font-medium"
                >
                  Save Offline
                </button>
                {curCached && (
                  <button
                    onClick={() => onExportChapterWav(chapterIndex)}
                    title="Export current chapter WAV to device"
                    className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" /> .wav
                  </button>
                )}
              </div>
            )}
            {voiceSettings.engine === 'webspeech' && (
              <p className="text-[10px] text-amber-300/85">
                Tip: Switch to Phonon 31M, Kokoro-82M, or Gemini TTS in Settings for realistic neural voices.
              </p>
            )}
            {onCleanupAudio && audioCacheEntries.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
                <button
                  onClick={() => onCleanupAudio('keep5')}
                  className="px-2 py-1 rounded bg-white/10 hover:bg-white/15 text-[10px]"
                >
                  Keep last 5
                </button>
                <button
                  onClick={() => onCleanupAudio('unpin_finished')}
                  className="px-2 py-1 rounded bg-white/10 hover:bg-white/15 text-[10px]"
                >
                  Unpin finished
                </button>
                <button
                  onClick={() => onCleanupAudio('clear_before')}
                  className="px-2 py-1 rounded bg-white/10 hover:bg-rose-500/20 text-[10px]"
                >
                  Clear before Ch.{chapterIndex + 1}
                </button>
              </div>
            )}
          </div>

          {/* Shareable Cast Preset Export / Import & Spoiler-Safe Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
            <button
              onClick={() => setVoiceSettings((v) => ({ ...v, spoilerSafeCast: !v.spoilerSafeCast }))}
              className={`px-2 py-1 rounded-lg border flex items-center gap-1 ${
                voiceSettings.spoilerSafeCast
                  ? 'bg-[#5C9CE6]/20 border-[#5C9CE6]/50 text-[#93C5FD]'
                  : 'bg-[#2B2B2B] border-white/10 text-white/65'
              }`}
            >
              <EyeOff className="w-3 h-3" />
              Spoiler-safe {voiceSettings.spoilerSafeCast ? 'ON' : 'OFF'}
            </button>
            <div className="flex items-center gap-1">
              {onExportPreset && (
                <button
                  onClick={onExportPreset}
                  className="px-2 py-1 rounded-lg bg-[#2B2B2B] border border-white/10 hover:bg-white/10 flex items-center gap-1"
                >
                  <Download className="w-3 h-3" /> Share Cast
                </button>
              )}
              {onImportPreset && (
                <label className="px-2 py-1 rounded-lg bg-[#2B2B2B] border border-white/10 hover:bg-white/10 flex items-center gap-1 cursor-pointer">
                  <Upload className="w-3 h-3" /> Import
                  <input
                    type="file"
                    accept=".json,.gz"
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

          {/* Safe Merge Gating Banners */}
          {pendingMerges.map((m) => (
            <div
              key={`${m.fromId}_${m.toId}`}
              className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs"
            >
              <p className="font-semibold text-amber-300 flex items-center gap-1.5">
                <GitMerge className="w-3.5 h-3.5" />
                Possible Same Character: Merge?
              </p>
              <p className="mt-1 text-white/85">
                Merge <strong>"{m.fromName}"</strong> → <strong>"{m.toName}"</strong>
              </p>
              {m.reason && <p className="text-[11px] text-amber-200/75 mt-0.5">{m.reason}</p>}
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => onMergeCharacters(m.fromId, m.toId)}
                  className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium"
                >
                  Approve Merge
                </button>
                <button
                  onClick={() => onDismissMerge(m)}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}

          {/* Cast Search & Sort Toolbar */}
          {characters.length > 0 && (
            <div className="flex items-center gap-1.5 sticky top-0 z-10 py-1 bg-[#212121]">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
                <input
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setVisibleLimit(40);
                  }}
                  placeholder={`Search ${characters.length} characters...`}
                  aria-label="Search characters"
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#2B2B2B] border border-white/10 text-xs outline-none focus:border-[#F07178]"
                />
              </div>
              <select
                aria-label="Sort characters"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="px-2 py-1.5 rounded-lg bg-[#2B2B2B] border border-white/10 text-[11px] outline-none"
              >
                <option value="lines">Lines</option>
                <option value="name">A–Z</option>
                <option value="recent">Recent</option>
                <option value="locked">Locked</option>
              </select>
            </div>
          )}

          {/* Editable Narrator Voice Card (always accessible regardless of analyzed cast!) */}
          <div className="p-3 rounded-xl bg-[#2B2B2B] text-xs space-y-2 border border-[#5C9CE6]/25">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-sm text-[#93C5FD] flex items-center gap-1.5">
                  Narrator <span className="text-[10px] text-white/45 font-normal">(3rd-person prose)</span>
                </span>
                <p className="text-[10px] text-white/50 truncate">
                  Active engine: {voiceSettings.engine}
                </p>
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
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white/80 active:scale-95"
              >
                <Play className="w-3.5 h-3.5" />
              </button>
            </div>
            {voiceSettings.engine === 'gemini_tts' && (
              <select
                aria-label="Narrator Gemini voice"
                value={voiceSettings.narratorGeminiVoice || 'Charon'}
                onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorGeminiVoice: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#212121] border border-white/10 text-xs outline-none"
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
                onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorKokoroVoice: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#212121] border border-white/10 text-xs outline-none"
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
                onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorPhononVoice: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#212121] border border-white/10 text-xs outline-none"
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
                onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorOrpheusVoice: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#212121] border border-white/10 text-xs outline-none"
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
                onChange={(e) => setVoiceSettings((v) => ({ ...v, narratorVoiceId: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#212121] border border-white/10 text-xs outline-none"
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

          {/* Character Roster (progressive rendering + memoized cards) */}
          <div className="space-y-2 pb-2">
            {characters.length === 0 && (
              <p className="text-xs text-white/50 text-center py-8">
                Characters appear automatically as chapters are analyzed.
              </p>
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
                onJumpToChapter={onJumpToChapter ? (idx) => { onJumpToChapter(idx); onClose(); } : undefined}
              />
            ))}
            {filteredChars.length > visibleLimit && (
              <button
                onClick={() => setVisibleLimit((n) => n + 40)}
                className="w-full py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium"
              >
                Show more ({filteredChars.length - visibleLimit} remaining)
              </button>
            )}
          </div>
          </>)}
        </div>

        {/* Manual Character Merge Bar */}
        {characters.length >= 2 && (
          <div className="pt-2.5 mt-2 border-t border-white/10 text-xs flex gap-1.5 flex-shrink-0">
            <select
              aria-label="Merge from character"
              value={mergeFromId}
              onChange={(e) => setMergeFromId(e.target.value)}
              className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#303030] outline-none"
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
              className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#303030] outline-none"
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
              className="px-3 py-1.5 rounded bg-[#F07178] hover:bg-[#e56068] text-white font-medium"
            >
              Merge
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
