export interface ChapterMeta {
  index: number;
  title: string;
  path: string;
  estPages: number;
  startPage: number;
}

export interface BookRecord {
  bookId: string;
  title: string;
  author: string;
  coverDataUrl: string;
  isDemo?: boolean;
  demoKey?: number;
  seriesId: string | null;
  volumeNumber: number | null;
  totalChapters: number;
  totalVirtualPages: number;
  chapters: ChapterMeta[];
  currentChapterIndex: number;
  currentSpreadIndex?: number;
  scrollRatio: number;
  scrollTop: number;
  highestAnalyzedChapter: number;
  status: 'unread' | 'reading' | 'finished';
  shelfIds: string[];
  lastReadAt: number;
  sizeBytes: number;
  storageBackend?: 'opfs' | 'idb' | 'demo';
}

export interface SeriesRecord {
  id: string;
  name: string;
  createdAt: number;
}

export interface ShelfRecord {
  id: string;
  name: string;
  order: number;
}

export interface CharacterTraits {
  gender: 'M' | 'F' | 'U';
  age: 'child' | 'young' | 'adult' | 'elder';
}

export interface CharacterRecord {
  characterId: string;
  bookId: string;
  canonicalName: string;
  aliases: string[];
  traits: CharacterTraits;
  voiceDescription?: string; // Short vocal/personality cue (e.g. "29yo calm, warm, slightly weary baritone")
  voiceId: string;       // Browser Web Speech voiceURI or Edge neural voice
  geminiVoice: string;   // Gemini Native TTS voice name
  phononVoice: string;   // Phonon 31M voice name
  kokoroVoice: string;   // Kokoro-82M voice ID
  pitch: number;
  speed: number;
  isUserLocked: boolean;
  lastSeenChapter: number;
  lineCount: number;
}

export interface VoiceRecommendation {
  geminiVoice: string;
  kokoroVoice: string;
  phononVoice: string;
  browserVoiceUri: string;
  browserVoiceName: string;
  pitch: number;
  speed: number;
  inferredGender: 'M' | 'F' | 'U';
  inferredAge: 'child' | 'young' | 'adult' | 'elder';
  matchScore: number; // 0-100
  reason: string;
  source: 'gemini' | 'groq' | 'openrouter' | 'local';
}

export interface CastPresetCharacter {
  key: string; // Stable short key referenced by compact speaker maps (e.g., "seo_eun_hyun")
  canonicalName: string;
  aliases: string[];
  traits: CharacterTraits;
  voiceDescription: string;
  geminiVoice: string;
  kokoroVoice: string;
  phononVoice: string;
  pitch: number;
  speed: number;
  lineCount: number;
  lastSeenChapter: number;
}

export interface CastPreset {
  presetId: string;
  titleMatch: string; // Normalized lowercase substring/title match
  authorMatch: string;
  expectedChapters?: number;
  narrator?: {
    geminiVoice: string;
    kokoroVoice: string;
    phononVoice: string;
  };
  characters: CastPresetCharacter[];
  compactScriptsUrl?: string; // Optional zero-text speaker-tag index URL under /presets/
}

export interface TextSegment {
  segmentId: string;
  blockIndex: number;
  speakIndex: number | null;
  text: string;
  isDialogue: boolean;
  speakerId: string; // 'N' | 'SYS' | 'U_M' | 'U_F' | characterId
  mode: 'd' | 't' | 'w' | 'y';
}

export interface ChapterScriptRecord {
  id: string; // `${bookId}::${chapterIndex}`
  bookId: string;
  chapterIndex: number;
  segments: TextSegment[];
  analyzedAt?: number;
  provider?: string;
}

export interface AudioTimestamp {
  segmentIndex: number;
  segmentId: string;
  startMs: number;
  endMs: number;
}

export interface AudioCacheIndexRecord {
  id: string; // `${bookId}::${chapterIndex}`
  bookId: string;
  chapterIndex: number;
  engine: TtsEngineId;
  opfsFileName: string;
  sizeBytes: number;
  durationMs: number;
  timestamps: AudioTimestamp[];
  pinned?: boolean; // Pinned offline downloads are never auto-evicted
  createdAt: number;
}

export interface BookmarkRecord {
  id: string;
  bookId: string;
  chapterIndex: number;
  spreadIndex?: number;
  chapterTitle: string;
  virtualPage: number;
  createdAt: number;
}

export interface HighlightRecord {
  id: string;
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  text: string;
  color: string;
  note: string;
  createdAt: number;
}

export interface FootnoteItem {
  label: string;
  text: string;
}

export type InlineRun =
  | { kind: 'text'; text: string; italic?: boolean; bold?: boolean }
  | { kind: 'footnote'; label: string; text: string };

export interface ChapterBlock {
  blockIndex: number;
  type: 'paragraph' | 'heading' | 'blockquote' | 'image' | 'hr';
  text?: string;
  html?: string;
  level?: number;
  src?: string;
  alt?: string;
  footnotes?: FootnoteItem[];
  inlineRuns?: InlineRun[];
}

export interface PendingMerge {
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  reason?: string;
}

export type ReaderFlow = 'auto' | 'paged' | 'scrolled';
export type ReaderTheme = 'white' | 'darkgrey' | 'black' | 'sepia' | 'custom';

export interface DisplaySettings {
  flow: ReaderFlow;
  brightness: number;
  theme: ReaderTheme;
  customBg: string;
  customText: string;
  customAccent: string;
  textSizePct: number;
  textAlign: 'original' | 'left' | 'justify';
  marginPct: number;
  lineSpacing: number;
  fontFamily: string;
}

export interface AppSettings {
  tapToTurn: boolean;
  swipeToSwitchChapter: boolean;
  volumeKeysTurn: boolean;
  confirmWebLinks: boolean;
  disableDrawerSwipe: boolean;
  keepScreenAwake: boolean;
  openLastBookOnLaunch: boolean;
  showSeriesInDrawer: boolean;
  useBookWidePageIndicator: boolean;
  autoPageTurnWithTts: boolean;
}

export type AiProviderId = 'local' | 'gemini' | 'groq' | 'openrouter';

export interface AiSettings {
  provider: AiProviderId;
  apiKey: string;
  backupApiKeys?: string; // Optional extra API keys (one per line / comma-separated) rotated automatically on HTTP 429
  customModel: string;
  batchSize: number;     // Rolling LLM batch size (default 10; 1–100)
  batchDelaySec: number; // Delay between LLM API calls (default 5s; 4–15s)
}

export type TtsEngineId = 'gemini_tts' | 'phonon' | 'kokoro' | 'edge' | 'orpheus' | 'webspeech';

export interface VoiceSettings {
  engine: TtsEngineId;
  edgeProxyUrl: string;
  groqTtsApiKey?: string;          // Separate BYOK key for Groq Orpheus TTS (falls back to aiSettings.apiKey if provider === 'groq')
  narratorOrpheusVoice?: string;   // One of: troy, austin, daniel, autumn, diana, hannah
  narratorVoiceId: string;
  narratorGeminiVoice: string;
  narratorPhononVoice: string;
  narratorKokoroVoice: string;
  geminiTtsModel: string;          // '' = Auto (3.x best), or explicit model ID e.g. 'gemini-3.8-flash-tts'
  geminiTtsLockModel: boolean;     // When true, never fail over to a different Gemini TTS model
  geminiTtsAllow25Fallback: boolean; // Default false: prevent silent downgrade to retiring 2.5 TTS
  globalRate: number;
  autoPageTurn: boolean;
  prefetchCount: number;
  mergeSameSpeaker: boolean;
  gapMs: number;
  sfxEnabled?: boolean; // Optional procedural Web Audio sound effects (cough, crunch, snap, knock, thunder, etc.)
}

export interface ModelEntry {
  id: string;
  displayName: string;
  status: 'ready' | 'active' | 'cooldown' | 'unavailable';
  cooldownUntil: number;
  tierLabel?: string;
  isThinking?: boolean;
  retiringNote?: string;
}

export interface WorkerModelStatus {
  engine: 'phonon' | 'kokoro' | null;
  state: 'idle' | 'loading' | 'ready' | 'error';
  progress?: number;
  message?: string;
  voices?: string[];
  backend?: string;
}
