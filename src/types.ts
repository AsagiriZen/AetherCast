export interface ChapterMeta {
  index: number;
  title: string;
  path: string;
  estPages: number;
  startPage: number;
  wordCount?: number;
}

export interface BookRecord {
  bookId: string;
  title: string;
  author: string;
  coverDataUrl: string;
  isDemo?: boolean;
  demoKey?: number;
  seriesId: string | null;
  sectionId?: string | null;
  volumeNumber: number | null;
  queuedAt?: number | null;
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
  addedAt?: number;
  sizeBytes: number;
  storageBackend?: 'opfs' | 'idb' | 'demo';
  povMode?: 'auto' | 'first' | 'third';
  narratorMergedCharId?: string | null; // null/'' = separate narrator; charId = merge narrator into character
}

export interface SeriesSection {
  id: string;
  name: string;
  order: number;
}

export interface SeriesRecord {
  id: string;
  name: string;
  createdAt: number;
  sections?: SeriesSection[];
  sharedCast?: boolean;
}

export interface ShelfRecord {
  id: string;
  name: string;
  order: number;
  seriesIds?: string[];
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
  actingProfile?: string;    // Persistent acting/emotion cue appended to Gemini speechMetadata.style (0 extra API calls)
  voiceId: string;       // Browser Web Speech voiceURI or Edge neural voice
  geminiVoice: string;   // Gemini Native TTS voice name
  phononVoice: string;   // Phonon 31M voice name
  kokoroVoice: string;   // Kokoro-82M voice ID
  kokoroVoiceBlend?: string; // Optional secondary Kokoro voice blend e.g. "am_fenrir:0.35"
  pitch: number;
  depth?: number; // -8..+4 semitones deep/beast shift + low-shelf bass boost
  speed: number;
  isUserLocked: boolean;
  firstSeenChapter?: number;
  lastSeenChapter: number;
  lineCount: number;
  userNote?: string;
  volumeDb?: number; // -6..+6 dB trim per character
  pan?: number;      // -0.6..+0.6 subtle stereo placement
}

export interface VoiceRecommendation {
  geminiVoice: string;
  kokoroVoice: string;
  phononVoice: string;
  browserVoiceUri: string;
  browserVoiceName: string;
  pitch: number;
  depth?: number; // -8..+4 semitones deep/beast shift + low-shelf bass boost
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
  actingProfile?: string;
  geminiVoice: string;
  kokoroVoice: string;
  phononVoice: string;
  pitch: number;
  depth?: number; // -8..+4 semitones deep/beast shift + low-shelf bass boost
  speed: number;
  lineCount: number;
  firstSeenChapter?: number;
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

export type AmbientSoundscapeId =
  | 'auto'
  | 'none'
  | 'rain'
  | 'storm'
  | 'snow'
  | 'wind'
  | 'fire'
  | 'cave'
  | 'forest'
  | 'river'
  | 'night'
  | 'battle'
  | 'temple'
  | 'crowd'
  | 'sandstorm'
  | 'library'
  | 'cafe'
  | 'medieval_city'
  | 'tavern'
  | 'dungeon';

export interface ChapterScriptRecord {
  id: string; // `${bookId}::${chapterIndex}`
  bookId: string;
  chapterIndex: number;
  segments: TextSegment[];
  environment?: Exclude<AmbientSoundscapeId, 'auto'>;
  analyzedAt?: number;
  provider?: string;
}

export interface GlossaryEntry {
  id: string;
  bookId: string;
  pattern: string;
  replacement: string;
  isRegex?: boolean;
  enabled: boolean;
}

export interface CustomFontRecord {
  id: string;
  family: string;
  format: string;
  data: ArrayBuffer;
  sizeBytes: number;
  createdAt: number;
}

export interface ReadingStatsRecord {
  bookId: string;
  totalReadingMs: number;
  totalWordsRead: number;
  streakDays: number;
  lastReadDate: string;
  dailyWords: Record<string, number>;
}

export interface GeminiDiagInfo {
  mode: string; // '2-spk' | 'split' | '1-spk' | 'hybrid' | 'idle'
  modelId: string;
  status: string;
  lastError: string;
  callsThisSession: number;
  lastChars: number;
  timestamp: number;
}

export interface UndoSnapshot {
  label: string;
  chapterIndex?: number;
  segments?: TextSegment[];
  characters?: CharacterRecord[];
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
  fxVersion?: number; // 2 = acoustic FX baked via OfflineAudioContext with isolated thoughts/boxes/deities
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
export type AppThemeId = 'obsidian' | 'midnight' | 'catppuccin' | 'nord' | 'forest' | 'sepia' | 'paper' | 'oled';
export type AppSurfaceMode = 'light' | 'warm' | 'soft' | 'dark' | 'oled';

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
  bionicReading?: boolean;
  ttsFocusDim?: boolean;
  dialogueHighlight?: boolean;
  showChapterMiniMap?: boolean;
}

export interface AppSettings {
  appTheme?: AppThemeId;
  appSurfaceMode?: AppSurfaceMode;
  appAccentColor?: string;
  tapToTurn: boolean;
  swipeToSwitchChapter: boolean;
  volumeKeysTurn: boolean;
  confirmWebLinks: boolean;
  disableDrawerSwipe: boolean;
  keepScreenAwake: boolean;
  keepAwakeDuringAutoScroll?: boolean;
  openLastBookOnLaunch: boolean;
  showSeriesInDrawer: boolean;
  useBookWidePageIndicator: boolean;
  autoPageTurnWithTts: boolean;
  dailyGoalMinutes?: number;
  dailyGoalChapters?: number;
  dailyReadLimitMin?: number;
  dailyAudioLimitMin?: number;
  autoAdvanceVolume?: boolean;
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
  sfxVolume?: number;   // Independent SFX volume multiplier (0..1.5, default 1.0)
  chapterStingers?: boolean; // Subtle chime when switching chapters during playback
  midChapterAmbient?: boolean; // Smoothly crossfade ambient scene mid-chapter
  sceneBreakPauseMs?: number; // Extra pause on scene breaks for local non-Gemini engines (ms)
  rememberPerBook?: boolean; // Save/restore audio & reading profile per book
  kwangStyle?: 'metal_hit' | 'anvil' | 'boom' | 'gong' | 'clash';
  boxFxStyle?: 'telepathy' | 'ethereal' | 'crystalline' | 'radio' | 'hall' | 'off';
  geminiQuotaMode?: 'balanced' | 'ultra_saver' | 'full_fx';
  geminiMultiSpeakerMode?: 'auto' | 'per_speaker' | 'multi_only';
  geminiHybridMode?: boolean;          // Route 3rd-person narration to local Phonon/Kokoro, dialogue to Gemini!
  geminiOverflowToLocal?: boolean;     // Voice 3rd+ speakers inside a 2-speaker Gemini scene via local Phonon/Kokoro (0 extra calls!)
  geminiHybridLocalEngine?: 'phonon' | 'kokoro';
  geminiCustomRpdLimit?: number;       // User's exact RPD from AI Studio (0 = auto estimate)
  geminiMaxChunkChars?: number;        // Default 4200 chars/call to stretch free quotas
  geminiSkipSfxSplit?: boolean;        // Default true so SFX never splits one Gemini call into 2-3
  geminiDisableSplitFallback?: boolean; // Guard free tier: never burst 12 single-speaker calls on 1 chunk
  modeFxEnabled?: boolean;             // Acoustic FX for thoughts/telepathy/boxed/ancient/beast lines
  modeFxIntensity?: number;            // 0.2..2.0 multiplier for echo/reverb/whisper FX (default 1.0 = 100%)
  ambientEnabled?: boolean;            // Toggle ambient soundscape layer
  ambientMode?: AmbientSoundscapeId;   // 'auto' detects from chapter/scene context
  ambientVolume?: number;              // 0..0.5
  ambientAutoMix?: boolean;            // Automatically pick primary + secondary ambient bed from scene text
  ambientLayer2Mode?: AmbientSoundscapeId; // Optional manual Layer 2 ambient bed ('none' = off)
  ambientLayer2Volume?: number;        // 0..0.5
  masterEqPreset?: 'flat' | 'warm_night' | 'crisp_speech' | 'vocal_boost';
  autoCacheOnWifi?: boolean;           // Auto-prefetch next N chapters locally when on Wi-Fi
  autoCacheCount?: number;             // Default 3
  spoilerSafeCast?: boolean;           // Hide characters first appearing after current chapter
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
