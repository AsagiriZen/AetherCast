import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Upload, WifiOff } from 'lucide-react';
import type {
  AiSettings,
  AmbientSoundscapeId,
  AppSettings,
  AudioCacheIndexRecord,
  BookmarkRecord,
  BookRecord,
  ChapterBlock,
  CharacterRecord,
  CustomFontRecord,
  DisplaySettings,
  GeminiDiagInfo,
  GlossaryEntry,
  HighlightRecord,
  ModelEntry,
  PendingMerge,
  ReadingStatsRecord,
  SeriesRecord,
  SeriesSection,
  ShelfRecord,
  TextSegment,
  UndoSnapshot,
  VoiceSettings,
  WorkerModelStatus
} from './types';
import { applyAppThemeToDom, type AppSurfaceMeta, type AppThemeMeta } from './themes';
import {
  compressStringToGzipBlob,
  db,
  decompressBackupFile,
  deleteBookAudioBefore,
  deleteBookCompletely,
  deleteChapterAudio,
  exportJsonBackupData,
  importJsonBackupData,
  keepOnlyLastNBookAudio,
  listBookAudioCache,
  loadChapterAudioFromOpfs,
  saveEpubBinary,
  unpinFinishedChapterAudio,
  type BackupScope
} from './db';
import { createDemoSeed, generateCoverSvg } from './data/demoBooks';
import { usePwaInstall } from './hooks/usePwaInstall';
import {
  extractFolderSeriesAndSectionFromPath,
  inferSeriesNameFromPair,
  inferVolumeNumberFromText,
  normalizeBookTitle
} from './utils/seriesHelpers';
import { formatNavHash, parseNavHash } from './utils/navHash';
import type { DuplicateChoice } from './components/DuplicateEpubModal';
import {
  applyBundleScriptToSegments,
  buildCharacterRecordsFromBundle,
  buildGlossaryFromBundle,
  detectAndParseUploadedJson,
  deleteBookScriptBundle,
  extractAndMergeBundlesFromZip,
  loadBookScriptBundle,
  mergeStoredBundle,
  previewBundleDiff,
  saveBookScriptBundle,
  type AetherBookBundle,
  type BundleDiffSummary
} from './utils/aiBundle';
import { getBookProfile, saveBookProfile } from './utils/bookProfiles';
import { decryptApiKeysJson, encryptApiKeysJson, type EncryptedPayload } from './utils/cryptoBackup';
import { lazyWithRetry } from './utils/lazyRetry';
import {
  getLocalDateKey,
  loadDailyUsage,
  saveDailyUsage,
  type DailyUsageState
} from './utils/dailyLimits';
const ONBOARDING_STORAGE_KEY = 'aether_onboarding_seen_v1';
const ReaderView = lazyWithRetry(() => import('./components/ReaderView'));
const SettingsView = lazyWithRetry(() => import('./components/SettingsView'));
const ShortcutsModal = lazyWithRetry(() => import('./components/ShortcutsModal'));
const OnboardingModal = lazyWithRetry(() => import('./components/OnboardingModal'));
const BundleDiffModal = lazyWithRetry(() => import('./components/BundleDiffModal'));
const DuplicateEpubModal = lazyWithRetry(() => import('./components/DuplicateEpubModal'));
const PassphraseModal = lazyWithRetry(() => import('./components/PassphraseModal'));
const DailyLimitModal = lazyWithRetry(() => import('./components/DailyLimitModal'));
import {
  disposeFoliateHandle,
  getCachedParsedChapter,
  getRawChapterSource,
  loadAndParseChapter,
  parseChapterToRichBlocks,
  parseEpubWithFoliate,
  prefetchChapter,
  registerFoliateHandle,
  searchRawEpubChapters
} from './epub/epubEngine';
import { detectAmbientFromText, type ResolvedAmbient } from './audio/ambientEngine';
import { RTOC_DEFAULT_GLOSSARY } from './audio/glossary';
import { importCustomFontFile, loadAllCustomFonts } from './utils/customFonts';
import {
  applyCompactScriptToSegments,
  buildCharactersFromPreset,
  findMatchingCastPreset,
  loadPresetCompactScripts
} from './data/castPresets';
import { discoverGeminiModels } from './ai/geminiModels';
import {
  buildCompactLlmInput,
  buildSlidingCast,
  callLlmWithFailover,
  detectBookPov,
  reconcileLlmOutput,
  refineDialogueSpeakers,
  runLocalHeuristicAttribution,
  splitMegaChapterSegments
} from './ai/attribution';
import { autoAssignVoices, rankBrowserVoices } from './audio/audioUtils';
import { FullCastAudioEngine } from './audio/ttsEngine';
import LibraryView from './components/LibraryView';

const DEFAULT_DISPLAY: DisplaySettings = {
  flow: 'auto', // 'auto' (2-page Spread on laptop, Infinite Scroll on mobile) | 'paged' | 'scrolled'
  brightness: 100,
  theme: 'white', // Crisp literary white matching laptop spread screenshot
  customBg: '#1B2430',
  customText: '#E2E8F0',
  customAccent: '#F07178',
  textSizePct: 105,
  textAlign: 'original',
  marginPct: 6,
  lineSpacing: 1.8,
  fontFamily: 'original',
  bionicReading: false,
  ttsFocusDim: false
};

const DEFAULT_APP_SETTINGS: AppSettings = {
  appTheme: 'obsidian',
  tapToTurn: false,
  swipeToSwitchChapter: true,
  volumeKeysTurn: true,
  confirmWebLinks: true,
  disableDrawerSwipe: false,
  keepScreenAwake: false,
  keepAwakeDuringAutoScroll: true,
  openLastBookOnLaunch: false,
  showSeriesInDrawer: true,
  useBookWidePageIndicator: false,
  autoPageTurnWithTts: true
};

const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'local',
  apiKey: '',
  customModel: '',
  batchSize: 10,
  batchDelaySec: 5
};

const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  engine: 'webspeech', // User can pick gemini_tts, phonon, kokoro, orpheus, edge, webspeech
  edgeProxyUrl: '',
  narratorVoiceId: '',
  narratorGeminiVoice: 'Charon',
  narratorPhononVoice: 'Hugh',
  narratorKokoroVoice: 'am_michael',
  narratorOrpheusVoice: 'troy',
  geminiTtsModel: '',
  geminiTtsLockModel: false,
  geminiTtsAllow25Fallback: false,
  globalRate: 1.0,
  autoPageTurn: true,
  prefetchCount: 3,
  mergeSameSpeaker: true,
  gapMs: 80,
  sfxEnabled: true,
  kwangStyle: 'metal_hit',
  boxFxStyle: 'telepathy',
  geminiQuotaMode: 'balanced',
  geminiMultiSpeakerMode: 'auto',
  geminiHybridMode: false,
  geminiOverflowToLocal: true,
  geminiHybridLocalEngine: 'phonon',
  geminiCustomRpdLimit: 0,
  geminiMaxChunkChars: 2200,
  geminiSkipSfxSplit: false,
  geminiDisableSplitFallback: true,
  modeFxEnabled: true,
  modeFxIntensity: 1.0,
  ambientEnabled: false,
  ambientMode: 'auto',
  ambientVolume: 0.34,
  sfxVolume: 1.0,
  chapterStingers: false,
  midChapterAmbient: true,
  sceneBreakPauseMs: 420,
  rememberPerBook: true,
  autoCacheOnWifi: false,
  autoCacheCount: 3,
  spoilerSafeCast: false
};

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const initialRouteRef = useRef(parseNavHash(typeof window !== 'undefined' ? window.location.hash : ''));
  const poppingRef = useRef(false);
  const [view, setView] = useState<'library' | 'reader' | 'settings'>(
    initialRouteRef.current.view === 'reader' ? 'library' : initialRouteRef.current.view
  );
  const [previousView, setPreviousView] = useState<'library' | 'reader'>('library');
  const [activeShelfId, setActiveShelfId] = useState<string | null>(initialRouteRef.current.shelfId);
  const [activeSeriesId, setActiveSeriesId] = useState<string | null>(initialRouteRef.current.seriesId);
  const [settingsTab, setSettingsTab] = useState<string>(initialRouteRef.current.settingsTab || 'appearance');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    try {
      return !localStorage.getItem(ONBOARDING_STORAGE_KEY);
    } catch {
      return false;
    }
  });
  const [pendingBundleImport, setPendingBundleImport] = useState<{
    bundle: AetherBookBundle;
    targetBook: BookRecord;
    diff: BundleDiffSummary;
  } | null>(null);
  const [toast, setToast] = useState<{
    msg: string;
    type: 'info' | 'success' | 'error';
    action?: { label: string; onClick: () => void };
  } | null>(null);
  const [dupPrompt, setDupPrompt] = useState<{
    incomingTitle: string;
    incomingChapters: number;
    existingBook: BookRecord;
    remainingCount: number;
    resolve: (choice: DuplicateChoice) => void;
  } | null>(null);
  const [passphrasePrompt, setPassphrasePrompt] = useState<{
    resolve: (pass: string | null) => void;
  } | null>(null);
  const [dailyUsage, setDailyUsage] = useState<DailyUsageState>(() => loadDailyUsage());
  const [limitModalKind, setLimitModalKind] = useState<'read' | 'audio' | null>(null);
  const [allReadingStats, setAllReadingStats] = useState<ReadingStatsRecord[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Library State
  const [books, setBooks] = useState<BookRecord[]>([]);
  const [seriesList, setSeriesList] = useState<SeriesRecord[]>([]);
  const [shelves, setShelves] = useState<ShelfRecord[]>([]);
  const [libraryReady, setLibraryReady] = useState(false);

  // Active Book & Chapter State
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapterBlocks, setChapterBlocks] = useState<ChapterBlock[]>([]);
  const [chapterSegments, setChapterSegments] = useState<TextSegment[]>([]);
  const [chapterLoading, setChapterLoading] = useState(false);
  const [characters, setCharacters] = useState<CharacterRecord[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [highlights, setHighlights] = useState<HighlightRecord[]>([]);
  const [pendingMerges, setPendingMerges] = useState<PendingMerge[]>([]);
  const [glossary, setGlossary] = useState<GlossaryEntry[]>([]);
  const [customFonts, setCustomFonts] = useState<CustomFontRecord[]>([]);
  const [readingStats, setReadingStats] = useState<ReadingStatsRecord | null>(null);
  const [chapterEnvironment, setChapterEnvironment] = useState<ResolvedAmbient>('none');
  const [detectedPov, setDetectedPov] = useState<'first' | 'third'>('third');
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [sleepTimer, setSleepTimer] = useState<number | 'chapter' | null>(null);
  const [geminiDiag, setGeminiDiag] = useState<GeminiDiagInfo>({
    mode: 'idle',
    modelId: '',
    status: 'idle',
    lastError: '',
    callsThisSession: 0,
    lastChars: 0,
    timestamp: 0
  });
  const autoCachingRef = useRef(false);
  const failedAutoCacheRef = useRef<Set<string>>(new Set());

  // Preferences
  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(() =>
    readStored('aether_display_v3', DEFAULT_DISPLAY)
  );
  const [appSettings, setAppSettings] = useState<AppSettings>(() =>
    readStored('aether_app_settings_v3', DEFAULT_APP_SETTINGS)
  );
  const [aiSettings, setAiSettings] = useState<AiSettings>(() =>
    readStored('aether_ai_v3', DEFAULT_AI_SETTINGS)
  );
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => {
    const loaded = readStored('aether_voice_v3', DEFAULT_VOICE_SETTINGS);
    try {
      if (!localStorage.getItem('aether_sfx_split_fix_v1')) {
        loaded.geminiSkipSfxSplit = false;
        localStorage.setItem('aether_sfx_split_fix_v1', '1');
      }
    } catch {
      // Ignore
    }
    return loaded;
  });

  // Gemini Live Model Discovery & Failover State (persisted so scanned 3.x models survive reloads!)
  const [geminiTextPool, setGeminiTextPool] = useState<ModelEntry[]>(() => {
    try {
      const raw = localStorage.getItem('aether_gemini_text_pool_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [geminiTtsPool, setGeminiTtsPool] = useState<ModelEntry[]>(() => {
    try {
      const raw = localStorage.getItem('aether_gemini_tts_pool_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [activeModelId, setActiveModelId] = useState('');
  const [activeTtsModel, setActiveTtsModel] = useState('');
  const [scanningModels, setScanningModels] = useState(false);

  // TTS & Worker Status (tracked PER ENGINE so loading Kokoro never wipes Phonon's Ready state!)
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [workerStatuses, setWorkerStatuses] = useState<Record<'phonon' | 'kokoro', WorkerModelStatus>>({
    phonon: { engine: 'phonon', state: 'idle' },
    kokoro: { engine: 'kokoro', state: 'idle' }
  });
  const [cachedLocalModels, setCachedLocalModels] = useState<{ phonon: boolean; kokoro: boolean }>(() =>
    readStored('aether_cached_models_v1', { phonon: false, kokoro: false })
  );
  const workerStatus: WorkerModelStatus =
    voiceSettings.engine === 'phonon'
      ? workerStatuses.phonon
      : voiceSettings.engine === 'kokoro'
        ? workerStatuses.kokoro
        : { engine: null, state: 'idle' };
  const [phononVoices, setPhononVoices] = useState<string[]>([]);
  const [ttsActive, setTtsActive] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsBuffering, setTtsBuffering] = useState(false);
  const [activeSegmentIdx, setActiveSegmentIdx] = useState(0);
  const [narrationChapterIndex, setNarrationChapterIndex] = useState(0);
  const [narrationSegments, setNarrationSegments] = useState<TextSegment[]>([]);
  const [jumpNarrationSignal, setJumpNarrationSignal] = useState(0);
  const narrationChapterIndexRef = useRef(0);
  narrationChapterIndexRef.current = narrationChapterIndex;

  // Batch Queue & Offline Audio Download Status
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const { canInstall: canInstallPwa, promptInstall: promptPwaInstall } = usePwaInstall();
  const [audioCacheEntries, setAudioCacheEntries] = useState<AudioCacheIndexRecord[]>([]);
  const [audioDownloadStatus, setAudioDownloadStatus] = useState({
    running: false,
    current: 0,
    total: 0,
    chunkDone: 0,
    chunkTotal: 0,
    message: ''
  });
  const audioDownloadAbortRef = useRef<AbortController | null>(null);
  const [batchStatus, setBatchStatus] = useState({ running: false, current: 0, total: 0, message: 'Idle' });
  const batchAbortRef = useRef(false);
  const batchRunningRef = useRef(false);
  const pendingAutoPlayOnChapterRef = useRef(false);
  const prefetchedChapterRef = useRef<{
    bookId: string;
    chapterIndex: number;
    segments: TextSegment[];
    environment: ResolvedAmbient;
    emotions?: Record<string, string>;
  } | null>(null);

  const blobUrlCacheRef = useRef<Map<string, string>>(new Map());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const ttsEngineRef = useRef<FullCastAudioEngine | null>(null);
  const activeBookRef = useRef<BookRecord | null>(null);
  const chapterIndexRef = useRef(0);
  const pendingSaveBookRef = useRef<BookRecord | null>(null);
  const savePositionTimerRef = useRef<number | null>(null);

  activeBookRef.current = activeBook;
  chapterIndexRef.current = chapterIndex;

  // Flush any deferred reading position write to IndexedDB using lightweight partial update()
  // (writes ~120 bytes instead of re-serializing 888 ChapterMeta entries / ~90 KB on every page turn!)
  const flushPendingPositionSave = useCallback(async () => {
    if (savePositionTimerRef.current !== null) {
      clearTimeout(savePositionTimerRef.current);
      savePositionTimerRef.current = null;
    }
    const pending = pendingSaveBookRef.current;
    if (!pending) return;
    pendingSaveBookRef.current = null;
    try {
      await db.books.update(pending.bookId, {
        currentChapterIndex: pending.currentChapterIndex,
        currentSpreadIndex: pending.currentSpreadIndex,
        scrollTop: pending.scrollTop,
        scrollRatio: pending.scrollRatio,
        status: pending.status,
        lastReadAt: pending.lastReadAt
      });
    } catch {
      // Ignore transient IDB errors
    }
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushPendingPositionSave();
    };
    window.addEventListener('pagehide', flushPendingPositionSave);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flushPendingPositionSave);
      document.removeEventListener('visibilitychange', onHide);
      flushPendingPositionSave();
    };
  }, [flushPendingPositionSave]);

  const showToast = useCallback(
    (
      msg: string,
      type: 'info' | 'success' | 'error' = 'info',
      action?: { label: string; onClick: () => void }
    ) => {
      setToast({ msg, type, action });
      const ms = action ? 5500 : 3200;
      window.setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), ms);
    },
    []
  );

  // Unified URL Hash Routing for Back/Forward (ArrowLeft/ArrowRight) + full reload persistence
  useEffect(() => {
    const nextHash = formatNavHash({
      view,
      bookId: view === 'reader' ? activeBook?.bookId || null : null,
      shelfId: view === 'library' ? activeShelfId : null,
      seriesId: view === 'library' ? activeSeriesId : null,
      settingsTab: view === 'settings' ? settingsTab : null
    });
    if (poppingRef.current) {
      poppingRef.current = false;
      return;
    }
    if (window.location.hash !== nextHash) {
      // Avoid overwriting an initial #reader/<id> hash while init() is still loading the book!
      if (initialRouteRef.current.view === 'reader' && initialRouteRef.current.bookId && !libraryReady) {
        return;
      }
      window.history.pushState({ view, shelfId: activeShelfId, seriesId: activeSeriesId, settingsTab }, '', nextHash);
    }
  }, [view, activeBook?.bookId, activeShelfId, activeSeriesId, settingsTab, libraryReady]);

  useEffect(() => {
    const onPop = () => {
      const route = parseNavHash(window.location.hash);
      poppingRef.current = true;
      if (route.view === 'settings') {
        if (route.settingsTab) setSettingsTab(route.settingsTab);
        setView('settings');
      } else if (route.view === 'reader' && route.bookId) {
        if (activeBookRef.current?.bookId === route.bookId) {
          setView('reader');
        } else {
          const found = books.find((b) => b.bookId === route.bookId);
          if (found) openBook(found);
          else setView('library');
        }
      } else {
        setActiveShelfId(route.shelfId);
        setActiveSeriesId(route.seriesId);
        setView('library');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [books]);

  // Global Back (ArrowLeft) / Forward (ArrowRight) navigation when NOT reading
  useEffect(() => {
    if (view === 'reader') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (shortcutsOpen || onboardingOpen || !!pendingBundleImport || !!dupPrompt || !!passphrasePrompt) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;

      e.preventDefault();
      if (e.key === 'ArrowLeft') window.history.back();
      else window.history.forward();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, shortcutsOpen, onboardingOpen, pendingBundleImport, dupPrompt, passphrasePrompt]);

  // Persist Preferences & Discovered Model Pools
  useEffect(() => { localStorage.setItem('aether_display_v3', JSON.stringify(displaySettings)); }, [displaySettings]);
  useEffect(() => {
    localStorage.setItem('aether_app_settings_v3', JSON.stringify(appSettings));
    applyAppThemeToDom(appSettings.appTheme, appSettings.appSurfaceMode, appSettings.appAccentColor);
  }, [appSettings]);
  useEffect(() => { localStorage.setItem('aether_ai_v3', JSON.stringify(aiSettings)); }, [aiSettings]);
  useEffect(() => { localStorage.setItem('aether_voice_v3', JSON.stringify(voiceSettings)); }, [voiceSettings]);
  useEffect(() => { localStorage.setItem('aether_cached_models_v1', JSON.stringify(cachedLocalModels)); }, [cachedLocalModels]);
  useEffect(() => {
    if (geminiTextPool.length) localStorage.setItem('aether_gemini_text_pool_v1', JSON.stringify(geminiTextPool));
  }, [geminiTextPool]);
  useEffect(() => {
    if (geminiTtsPool.length) localStorage.setItem('aether_gemini_tts_pool_v1', JSON.stringify(geminiTtsPool));
  }, [geminiTtsPool]);

  // Track browser online / offline state for PWA UX
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      showToast('Back online.', 'success');
    };
    const onOffline = () => {
      setIsOnline(false);
      showToast('Offline mode active — local EPUBs & cached voices still work.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [showToast]);

  // Global '?' Keyboard Shortcuts & 'O' Quick Start Guide toggle
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return;
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        setOnboardingOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Load Browser OS Voices
  useEffect(() => {
    const loadVoices = () => {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        const list = window.speechSynthesis.getVoices();
        if (list.length > 0) setAvailableVoices(rankBrowserVoices(list));
      }
    };
    loadVoices();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }, []);

  // Create single persistent FullCastAudioEngine instance
  useEffect(() => {
    const engine = new FullCastAudioEngine(
      {
        onSegmentChange: (segIdx) => setActiveSegmentIdx(segIdx),
        onChapterComplete: () => {
          const b = activeBookRef.current;
          const ch = narrationChapterIndexRef.current;
          if (b && ch < b.totalChapters - 1) {
            const nextCh = ch + 1;
            const pref = prefetchedChapterRef.current;
            setNarrationChapterIndex(nextCh);
            if (chapterIndexRef.current === ch) {
              setChapterIndex(nextCh);
            }
            setActiveSegmentIdx(0);
            if (pref && pref.bookId === b.bookId && pref.chapterIndex === nextCh && pref.segments.length > 0) {
              // Instant handoff: start pre-synthesized next chapter immediately without waiting for React/EPUB!
              pendingAutoPlayOnChapterRef.current = false;
              setNarrationSegments(pref.segments);
              setTtsActive(true);
              engine.setChapterEnvironment(pref.environment);
              engine.setChapterEmotions(pref.emotions);
              engine.start(b.bookId, nextCh, pref.segments, 0);
            } else {
              engine.playChapterStinger();
              pendingAutoPlayOnChapterRef.current = true;
            }
          } else {
            setTtsPlaying(false);
            setTtsActive(false);
            showToast('Finished reading book aloud.', 'success');
          }
        },
        onPrepareNextChapter: (bookId, curCh) => {
          const b = activeBookRef.current;
          if (!b || b.bookId !== bookId || curCh >= b.totalChapters - 1) return;
          const nextCh = curCh + 1;
          if (prefetchedChapterRef.current?.bookId === bookId && prefetchedChapterRef.current.chapterIndex === nextCh) {
            return;
          }
          (async () => {
            try {
              const saved = await db.chapterScripts.get(`${bookId}::${nextCh}`);
              let segs: TextSegment[] = saved?.segments || [];
              let env: ResolvedAmbient = (saved?.environment as ResolvedAmbient) || 'none';
              let emotions: Record<string, string> | undefined;
              if (!segs.length) {
                const parsed = await loadAndParseChapter(b, nextCh, blobUrlCacheRef.current, true);
                segs = parsed.segments;
                const preset = findMatchingCastPreset(b);
                if (preset) {
                  const payload = await loadPresetCompactScripts(preset, false);
                  if (payload?.chapters?.[String(nextCh)] || payload?.narration?.[String(nextCh)]) {
                    segs = applyCompactScriptToSegments(
                      segs,
                      payload.chapters?.[String(nextCh)],
                      payload.keys,
                      preset.presetId,
                      payload.narration?.[String(nextCh)]
                    );
                    env = (payload.environments?.[String(nextCh)] as ResolvedAmbient) || env;
                    emotions = payload.emotions?.[String(nextCh)];
                  }
                }
              }
              if (segs.length > 0 && activeBookRef.current?.bookId === bookId) {
                prefetchedChapterRef.current = { bookId, chapterIndex: nextCh, segments: segs, environment: env, emotions };
                engine.prefetchChapterStart(bookId, nextCh, segs);
              }
            } catch {
              // Silent background prefetch fallback
            }
          })();
        },
        onPlayingChange: (p) => setTtsPlaying(p),
        onBufferingChange: (buf) => setTtsBuffering(buf),
        onModelStatus: (st) => {
          if (st.engine === 'phonon' || st.engine === 'kokoro') {
            setWorkerStatuses((prev) => ({ ...prev, [st.engine!]: st }));
            if (st.state === 'ready') {
              setCachedLocalModels((prev) => (prev[st.engine!] ? prev : { ...prev, [st.engine!]: true }));
            }
          }
          if (st.engine === 'phonon' && st.voices && st.voices.length > 0) {
            setPhononVoices(st.voices);
          }
        },
        onToast: showToast,
        onActiveTtsModel: (id) => setActiveTtsModel(id),
        onGeminiDiag: (info) => setGeminiDiag(info),
        onSleepTimerEnd: () => {
          setSleepTimer(null);
          showToast('Sleep timer ended — playback faded out.', 'info');
        }
      },
      {
        voiceSettings,
        aiSettings,
        geminiTtsPool,
        availableVoices,
        characters,
        glossary
      }
    );
    ttsEngineRef.current = engine;
    return () => {
      engine.destroy();
      ttsEngineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync latest settings/cast/glossary into running audio engine
  useEffect(() => {
    ttsEngineRef.current?.updateConfig({
      voiceSettings,
      aiSettings,
      geminiTtsPool,
      availableVoices,
      characters,
      glossary
    });
  }, [voiceSettings, aiSettings, geminiTtsPool, availableVoices, characters, glossary]);

  useEffect(() => {
    ttsEngineRef.current?.setChapterEnvironment(chapterEnvironment);
  }, [chapterEnvironment]);

  // Per-book settings profile auto-save (#20)
  useEffect(() => {
    if (view !== 'reader' || !activeBook || voiceSettings.rememberPerBook === false) return;
    const t = window.setTimeout(() => {
      saveBookProfile(activeBook.bookId, voiceSettings, displaySettings);
    }, 600);
    return () => clearTimeout(t);
  }, [
    view,
    activeBook,
    voiceSettings.engine,
    voiceSettings.globalRate,
    voiceSettings.gapMs,
    voiceSettings.sfxVolume,
    voiceSettings.ambientEnabled,
    voiceSettings.ambientMode,
    voiceSettings.ambientVolume,
    voiceSettings.rememberPerBook,
    displaySettings.fontFamily,
    displaySettings.textSizePct,
    displaySettings.lineSpacing
  ]);

  // Load user-imported custom fonts lazily after first paint so FCP/LCP stay instant
  useEffect(() => {
    const win = window as Window & { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (id: number) => void };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => {
        loadAllCustomFonts().then(setCustomFonts).catch(() => {});
      });
      return () => win.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(() => {
      loadAllCustomFonts().then(setCustomFonts).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, []);

  // Reading stats & daily streak tracker (lightweight, ticks every 20s only while reader is visible)
  useEffect(() => {
    if (view !== 'reader' || !activeBook) return;
    const bookId = activeBook.bookId;
    const chapterWords = chapterSegments.reduce(
      (sum, s) => sum + (s.text ? s.text.split(/\s+/).filter(Boolean).length : 0),
      0
    );
    const todayStr = getLocalDateKey();
    const iv = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      setReadingStats((prev) => {
        const base: ReadingStatsRecord = prev && prev.bookId === bookId
          ? prev
          : {
              bookId,
              totalReadingMs: 0,
              totalWordsRead: 0,
              streakDays: 1,
              lastReadDate: todayStr,
              dailyWords: {}
            };
        let streak = base.streakDays || 1;
        if (base.lastReadDate !== todayStr) {
          const prevDay = new Date(`${base.lastReadDate}T00:00:00Z`).getTime();
          const curDay = new Date(`${todayStr}T00:00:00Z`).getTime();
          const diffDays = Math.round((curDay - prevDay) / 86400000);
          streak = diffDays === 1 ? streak + 1 : 1;
        }
        const addWords = Math.min(85, Math.max(15, Math.round(chapterWords / Math.max(1, chapterWords / 75))));
        const next: ReadingStatsRecord = {
          ...base,
          totalReadingMs: base.totalReadingMs + 20000,
          totalWordsRead: base.totalWordsRead + addWords,
          streakDays: streak,
          lastReadDate: todayStr,
          dailyWords: {
            ...base.dailyWords,
            [todayStr]: (base.dailyWords[todayStr] || 0) + addWords
          }
        };
        db.readingStats.put(next).catch(() => {});
        setAllReadingStats((list) => {
          const idx = list.findIndex((x) => x.bookId === bookId);
          if (idx < 0) return [...list, next];
          const copy = [...list];
          copy[idx] = next;
          return copy;
        });
        return next;
      });
    }, 20000);
    return () => clearInterval(iv);
  }, [view, activeBook?.bookId, chapterSegments]);

  // Separate Daily Reading & Audiobook Time Limit Enforcement (resets local midnight!)
  useEffect(() => {
    const iv = window.setInterval(() => {
      const today = getLocalDateKey();
      const readingTick = view === 'reader' && !ttsPlaying && document.visibilityState === 'visible';
      const audioTick = ttsPlaying;

      setDailyUsage((prev) => {
        const base: DailyUsageState = prev.dateKey === today ? prev : { dateKey: today, readMs: 0, audioMs: 0 };
        if (!readingTick && !audioTick && prev.dateKey === today) return prev;
        const next: DailyUsageState = {
          dateKey: today,
          readMs: base.readMs + (readingTick ? 5000 : 0),
          audioMs: base.audioMs + (audioTick ? 5000 : 0)
        };
        saveDailyUsage(next);

        const readLimitMs = (appSettings.dailyReadLimitMin || 0) * 60000;
        const audioLimitMs = (appSettings.dailyAudioLimitMin || 0) * 60000;

        if (audioLimitMs > 0 && audioTick && next.audioMs >= audioLimitMs) {
          ttsEngineRef.current?.stop(false);
          setLimitModalKind('audio');
        } else if (readLimitMs > 0 && readingTick && next.readMs >= readLimitMs) {
          ttsEngineRef.current?.stop(true);
          setTtsActive(false);
          setTtsPlaying(false);
          setActiveSeriesId(null);
          setActiveShelfId(null);
          setView('library');
          setLimitModalKind('read');
        }
        return next;
      });
    }, 5000);
    return () => clearInterval(iv);
  }, [view, ttsPlaying, appSettings.dailyReadLimitMin, appSettings.dailyAudioLimitMin]);

  const clearBlobUrls = useCallback(() => {
    for (const url of blobUrlCacheRef.current.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }
    blobUrlCacheRef.current.clear();
  }, []);

  // Load Initial Library & Seed 2-Book Illustrated Demo Series
  useEffect(() => {
    async function init() {
      try {
        let loadedShelves = await db.shelves.orderBy('order').toArray();
        if (loadedShelves.length === 0) {
          loadedShelves = [
            { id: 'shelf_favorites', name: 'Favorites', order: 0 },
            { id: 'shelf_cultivation', name: 'Cultivation & LitRPG', order: 1 }
          ];
          await db.shelves.bulkPut(loadedShelves);
        }
        setShelves(loadedShelves);

        let loadedSeries = await db.series.toArray();
        let loadedBooks = await db.books.toArray();

        if (loadedBooks.length === 0) {
          const seed = createDemoSeed();
          await db.series.put(seed.series);
          await db.books.bulkPut(seed.books);
          loadedSeries = [seed.series];
          loadedBooks = seed.books;
        }

        setSeriesList(loadedSeries);
        const sorted = loadedBooks.sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0));
        setBooks(sorted);
        db.readingStats.toArray().then(setAllReadingStats).catch(() => {});

        const initRoute = initialRouteRef.current;
        if (initRoute.view === 'reader' && initRoute.bookId) {
          const match = sorted.find((b) => b.bookId === initRoute.bookId);
          if (match) {
            await openBook(match);
          } else {
            window.history.replaceState({}, '', '#library');
          }
        } else if (initRoute.view === 'library' && appSettings.openLastBookOnLaunch && !initRoute.seriesId && !initRoute.shelfId && sorted[0]) {
          openBook(sorted[0]);
        }
      } catch (err) {
        console.error('Initialization failed:', err);
      } finally {
        setLibraryReady(true);
      }
    }
    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Gemini Live Auto-Discovery & Flash Priority Ranking
  const scanGeminiModels = useCallback(async () => {
    if (!aiSettings.apiKey) {
      showToast('Enter a Google AI Studio Gemini API key first.', 'error');
      return;
    }
    setScanningModels(true);
    try {
      const { textModels, ttsModels } = await discoverGeminiModels(aiSettings.apiKey);
      setGeminiTextPool(textModels);
      setGeminiTtsPool(ttsModels);
      if (textModels[0]) setActiveModelId(textModels[0].id);
      if (ttsModels[0]) setActiveTtsModel(ttsModels[0].id);
      showToast(
        `Ranked ${textModels.length} text & ${ttsModels.length} TTS models (Flash-first).`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Model scan failed.', 'error');
    } finally {
      setScanningModels(false);
    }
  }, [aiSettings.apiKey, showToast]);

  // Import EPUBs via foliate-js + @zip.js/zip.js and store raw binaries in OPFS
  // Automatically creates an editable series per subfolder when uploading a folder!
  const handleImportFiles = async (
    fileList: FileList | File[] | null,
    explicitPaths?: Map<File, string>
  ) => {
    const files = Array.from(fileList || []).filter((f) => f.name.toLowerCase().endsWith('.epub'));
    if (files.length === 0) {
      showToast('No valid .epub files found.', 'error');
      return;
    }

    const getRelPath = (f: File): string =>
      explicitPaths?.get(f) || (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';

    // Detect if this import includes nested subfolders (e.g., WebNovels/Nano Machine/01.epub)
    const hasSubfolders = files.some((f) => {
      const p = getRelPath(f).replace(/\\/g, '/').replace(/^\/+/, '');
      return p.split('/').filter(Boolean).length >= 3;
    });

    // Sort files naturally by path + name so volume ordering stays clean
    files.sort((a, b) => (getRelPath(a) || a.name).localeCompare(getRelPath(b) || b.name, undefined, { numeric: true }));

    const existingSeriesMap = new Map<string, SeriesRecord>();
    for (const s of await db.series.toArray()) {
      existingSeriesMap.set(s.name.toLowerCase(), s);
    }
    const existingBooksList = await db.books.toArray();
    const askDuplicateChoice = (
      incomingTitle: string,
      incomingChapters: number,
      existingBook: BookRecord,
      remainingCount: number
    ): Promise<DuplicateChoice> =>
      new Promise((resolve) => {
        setDupPrompt({
          incomingTitle,
          incomingChapters,
          existingBook,
          remainingCount,
          resolve: (choice) => {
            setDupPrompt(null);
            resolve(choice);
          }
        });
      });

    let importedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const isBatch = files.length > 1;
    const newBooksBatch: BookRecord[] = [];
    const newSeriesBatch: SeriesRecord[] = [];
    const folderVolCounters = new Map<string, number>();

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        showToast(isBatch ? `Importing ${i + 1}/${files.length}: "${file.name}"...` : `Importing "${file.name}"...`);
        const tempId = `epub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const { meta, handle } = await parseEpubWithFoliate(tempId, file);

        // Duplicate EPUB detection (#19): matching normalized title + chapter count
        const normIn = normalizeBookTitle(meta.title);
        const dupMatch = existingBooksList.find(
          (eb) => normalizeBookTitle(eb.title) === normIn && Math.abs(eb.totalChapters - meta.chapters.length) <= 1
        );
        let bookId = tempId;
        if (dupMatch) {
          const choice = await askDuplicateChoice(meta.title, meta.chapters.length, dupMatch, Math.max(0, files.length - i - 1));
          if (choice === 'skip') {
            handle.zipReader?.close().catch(() => {});
            skippedCount++;
            continue;
          }
          if (choice === 'replace') {
            bookId = dupMatch.bookId;
            disposeFoliateHandle(bookId);
          }
        }

        registerFoliateHandle(bookId, handle);
        const saved = await saveEpubBinary(bookId, file);

        // Support 4-level folders ("WebNovels/MySeries/Season 1/vol1.epub") -> series + section!
        const { seriesName: folderSeriesName, sectionName: folderSectionName } =
          extractFolderSeriesAndSectionFromPath(getRelPath(file), hasSubfolders);
        const targetSeriesName = folderSeriesName || meta.seriesName || null;

        let seriesId: string | null = null;
        let sectionId: string | null = null;
        let volumeNumber: number | null = meta.seriesIndex || inferVolumeNumberFromText(file.name) || inferVolumeNumberFromText(meta.title);

        if (targetSeriesName) {
          const sKey = targetSeriesName.toLowerCase();
          let existing = existingSeriesMap.get(sKey);
          if (!existing) {
            existing = {
              id: `series_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: targetSeriesName,
              createdAt: Date.now(),
              sections: []
            };
            await db.series.put(existing);
            existingSeriesMap.set(sKey, existing);
            newSeriesBatch.push(existing);
          }
          seriesId = existing.id;
          if (folderSectionName) {
            const curSecs = existing.sections || [];
            let foundSec = curSecs.find((sc) => sc.name.toLowerCase() === folderSectionName.toLowerCase());
            if (!foundSec) {
              foundSec = {
                id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: folderSectionName,
                order: curSecs.length
              };
              existing = { ...existing, sections: [...curSecs, foundSec] };
              await db.series.put(existing);
              existingSeriesMap.set(sKey, existing);
              const idxNew = newSeriesBatch.findIndex((x) => x.id === existing!.id);
              if (idxNew >= 0) newSeriesBatch[idxNew] = existing;
              else setSeriesList((prev) => prev.map((x) => (x.id === existing!.id ? existing! : x)));
            }
            sectionId = foundSec.id;
          }
          if (!volumeNumber && folderSeriesName) {
            const nextSeq = (folderVolCounters.get(existing.id) || 0) + 1;
            folderVolCounters.set(existing.id, nextSeq);
            volumeNumber = nextSeq;
          } else if (volumeNumber && folderSeriesName) {
            folderVolCounters.set(existing.id, Math.max(folderVolCounters.get(existing.id) || 0, volumeNumber));
          }
        }

        const existingOld = bookId === dupMatch?.bookId ? dupMatch : null;
        const newBook: BookRecord = {
          bookId,
          title: meta.title,
          author: meta.author,
          coverDataUrl: meta.coverDataUrl || existingOld?.coverDataUrl || generateCoverSvg(meta.title, meta.author),
          isDemo: false,
          seriesId: seriesId ?? existingOld?.seriesId ?? null,
          sectionId: sectionId ?? existingOld?.sectionId ?? null,
          volumeNumber: volumeNumber ?? existingOld?.volumeNumber ?? null,
          totalChapters: meta.chapters.length,
          totalVirtualPages: meta.totalVirtualPages,
          chapters: meta.chapters,
          currentChapterIndex: existingOld?.currentChapterIndex || 0,
          currentSpreadIndex: existingOld?.currentSpreadIndex || 0,
          scrollRatio: existingOld?.scrollRatio || 0,
          scrollTop: existingOld?.scrollTop || 0,
          highestAnalyzedChapter: existingOld?.highestAnalyzedChapter ?? -1,
          status: existingOld?.status || 'unread',
          shelfIds: existingOld?.shelfIds || [],
          lastReadAt: Date.now() + i,
          addedAt: existingOld?.addedAt || Date.now() + i,
          sizeBytes: file.size,
          storageBackend: saved.storage
        };
        await db.books.put(newBook);
        if (!existingOld) existingBooksList.push(newBook);

        const matchedPreset = findMatchingCastPreset(newBook);
        if (matchedPreset) {
          const presetChars = buildCharactersFromPreset(matchedPreset, bookId);
          await db.characters.bulkPut(presetChars);
          newBook.highestAnalyzedChapter = Math.max(0, newBook.totalChapters - 1);
          await db.books.put(newBook);
          loadPresetCompactScripts(matchedPreset).catch(() => {});
          if (!isBatch) {
            showToast(
              `Imported "${meta.title}" + ${presetChars.length} unique canon-matched voices!`,
              'success'
            );
          }
        } else if (!isBatch) {
          showToast(
            `Imported "${meta.title}" (${meta.chapters.length} ch. · ${saved.storage.toUpperCase()}${targetSeriesName ? ` · Series: ${targetSeriesName}` : ''})`,
            'success'
          );
        }
        newBooksBatch.push(newBook);
        importedCount++;
      } catch (err: any) {
        failedCount++;
        if (!isBatch) {
          showToast(`Import failed: ${err?.message || 'Invalid EPUB'}`, 'error');
        }
      }
    }

    if (newSeriesBatch.length > 0) {
      setSeriesList((prev) => [...prev, ...newSeriesBatch]);
    }
    if (newBooksBatch.length > 0) {
      setBooks((prev) => [...newBooksBatch.reverse(), ...prev]);
    }
    if (isBatch) {
      const seriesNote = newSeriesBatch.length > 0 ? ` · ${newSeriesBatch.length} new series` : '';
      const skipNote = skippedCount > 0 ? ` · ${skippedCount} skipped` : '';
      showToast(
        failedCount > 0
          ? `Imported ${importedCount} EPUB(s)${seriesNote}${skipNote} (${failedCount} failed).`
          : `Imported ${importedCount} EPUB(s)${seriesNote}${skipNote}!`,
        importedCount > 0 ? 'success' : 'info'
      );
    }
  };

  const extractEpubFilesFromDataTransfer = async (
    dt: DataTransfer
  ): Promise<{ files: File[]; paths: Map<File, string> }> => {
    const collected: File[] = [];
    const paths = new Map<File, string>();
    const items = Array.from(dt.items || []);

    const walkEntry = async (entry: any, prefix = ''): Promise<void> => {
      if (!entry) return;
      if (entry.isFile) {
        await new Promise<void>((resolve) => {
          entry.file(
            (f: File) => {
              if (f.name.toLowerCase().endsWith('.epub')) {
                collected.push(f);
                if (prefix) paths.set(f, `${prefix}/${f.name}`);
              }
              resolve();
            },
            () => resolve()
          );
        });
      } else if (entry.isDirectory) {
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        const reader = entry.createReader();
        while (true) {
          const batch: any[] = await new Promise((resolve) => {
            reader.readEntries(
              (entries: any[]) => resolve(entries || []),
              () => resolve([])
            );
          });
          if (!batch.length) break;
          for (const child of batch) await walkEntry(child, nextPrefix);
        }
      }
    };

    const hasEntries = items.some((it) => typeof (it as any).webkitGetAsEntry === 'function');
    if (hasEntries) {
      for (const item of items) {
        const entry = (item as any).webkitGetAsEntry?.();
        if (entry) {
          await walkEntry(entry, '');
        } else {
          const f = item.getAsFile?.();
          if (f && f.name.toLowerCase().endsWith('.epub')) collected.push(f);
        }
      }
    } else {
      for (const f of Array.from(dt.files || [])) {
        if (f.name.toLowerCase().endsWith('.epub')) collected.push(f);
      }
    }
    return { files: collected, paths };
  };

  // Rolling 10-Chapter Speaker Attribution Engine (1 ch/call, 4.5s pacing, mega-chapter splitting)
  const analyzeSingleChapter = useCallback(
    async (book: BookRecord, chIdx: number, currentChars: CharacterRecord[]) => {
      const { html, chapterPath, loadBlobFn, italicClasses } = await getRawChapterSource(book, chIdx);
      // Do NOT cache images during background attribution!
      const { segments: baseSegs } = await parseChapterToRichBlocks(
        html,
        chapterPath,
        loadBlobFn,
        blobUrlCacheRef.current,
        false,
        italicClasses
      );
      const hasDialogue = baseSegs.some((s) => s.isDialogue && s.speakerId !== 'SYS');

      let finalSegs = baseSegs;
      let updatedChars = currentChars;
      let newMerges: PendingMerge[] = [];
      let providerUsed = 'local';
      let llmEnv: ResolvedAmbient | undefined = undefined;

      const extractTrailingSpeakerNames = (segs: TextSegment[], chars: CharacterRecord[]): string[] => {
        const names: string[] = [];
        for (let k = segs.length - 1; k >= 0 && names.length < 3; k--) {
          const spk = segs[k].speakerId;
          if (!spk || spk === 'N' || spk === 'SYS' || spk === 'U_M' || spk === 'U_F') continue;
          const ch = chars.find((c) => c.characterId === spk);
          if (ch && !names.includes(ch.canonicalName)) names.push(ch.canonicalName);
        }
        return names.reverse();
      };

      if (hasDialogue && aiSettings.provider !== 'local' && aiSettings.apiKey) {
        try {
          const chunks = splitMegaChapterSegments(baseSegs, 4500);
          let prevCtx: string[] = [];
          let activeSpeakers: string[] = [];
          if (chIdx > 0) {
            const prevScript = await db.chapterScripts.get(`${book.bookId}::${chIdx - 1}`);
            if (prevScript?.segments) {
              prevCtx = prevScript.segments.slice(-3).map((s) => s.text);
              activeSpeakers = extractTrailingSpeakerNames(prevScript.segments, updatedChars);
            }
          }

          const outSegs: TextSegment[] = [];
          for (let partIdx = 0; partIdx < chunks.length; partIdx++) {
            const chunk = chunks[partIdx];
            const slidingCast = buildSlidingCast(updatedChars, chIdx, 40);
            const partLabel = chunks.length > 1 ? `Part ${partIdx + 1}/${chunks.length}` : undefined;
            const prompt = buildCompactLlmInput(chunk, prevCtx, slidingCast, chIdx, partLabel, activeSpeakers);

            const { data: llmJson, modelUsed } = await callLlmWithFailover(aiSettings, prompt, {
              geminiTextPool,
              setGeminiTextPool,
              setGeminiTtsPool,
              setActiveModelId
            });
            providerUsed = modelUsed;

            const rec = reconcileLlmOutput(book.bookId, chIdx, chunk, slidingCast, updatedChars, llmJson);
            outSegs.push(...rec.segments);
            updatedChars = rec.characters;
            newMerges.push(...rec.pendingMerges);
            if (rec.environment !== undefined && (llmEnv === undefined || llmEnv === 'none')) {
              llmEnv = rec.environment;
            }
            prevCtx = chunk.slice(-3).map((s) => s.text);
            const nextSpeakers = extractTrailingSpeakerNames(rec.segments, updatedChars);
            if (nextSpeakers.length > 0) activeSpeakers = nextSpeakers;

            if (partIdx < chunks.length - 1) {
              await new Promise((r) => setTimeout(r, 4500));
            }
          }
          finalSegs = outSegs;
        } catch (err) {
          console.warn('LLM attribution failed, falling back to local JS heuristics:', err);
          const r = runLocalHeuristicAttribution(book.bookId, baseSegs, currentChars, chIdx);
          finalSegs = r.segments;
          updatedChars = r.characters;
          newMerges = r.pendingMerges;
          providerUsed = 'local-fallback';
          llmEnv = undefined;
        }
      } else {
        const r = runLocalHeuristicAttribution(book.bookId, baseSegs, currentChars, chIdx);
        finalSegs = r.segments;
        updatedChars = r.characters;
        newMerges = r.pendingMerges;
      }

      const refinedSegs = refineDialogueSpeakers(finalSegs, updatedChars);
      const detectedEnv: ResolvedAmbient =
        llmEnv !== undefined
          ? llmEnv
          : detectAmbientFromText(refinedSegs.map((s) => s.text).join(' '));
      const voiced = autoAssignVoices(
        updatedChars.map((c) => ({ ...c, bookId: book.bookId })),
        availableVoices,
        voiceSettings.narratorVoiceId,
        phononVoices
      );
      await db.chapterScripts.put({
        id: `${book.bookId}::${chIdx}`,
        bookId: book.bookId,
        chapterIndex: chIdx,
        segments: refinedSegs,
        environment: detectedEnv,
        analyzedAt: Date.now(),
        provider: providerUsed
      });
      await db.characters.bulkPut(voiced);
      return { segments: refinedSegs, characters: voiced, pendingMerges: newMerges, environment: detectedEnv };
    },
    [aiSettings, availableVoices, geminiTextPool, phononVoices, voiceSettings.narratorVoiceId]
  );

  const runBatchAnalysis = useCallback(
    async (book: BookRecord, startCh: number, count = 10, force = false) => {
      if (!book || batchRunningRef.current) return;
      const endCh = Math.min(book.totalChapters - 1, startCh + count - 1);
      if (startCh > endCh) return;

      batchRunningRef.current = true;
      batchAbortRef.current = false;
      setBatchStatus({
        running: true,
        current: 0,
        total: endCh - startCh + 1,
        message: `Analyzing Ch. ${startCh + 1}–${endCh + 1}...`
      });

      let workingChars = await db.characters.where('bookId').equals(book.bookId).toArray();
      let highest = book.highestAnalyzedChapter ?? -1;
      const importedBundle = await loadBookScriptBundle(book.bookId);

      for (let i = startCh; i <= endCh; i++) {
        if (batchAbortRef.current) break;
        const existing = !force ? await db.chapterScripts.get(`${book.bookId}::${i}`) : null;
        const coveredByBundle =
          !force &&
          !!importedBundle &&
          (!!importedBundle.chapters?.[String(i)]?.length || !!importedBundle.narration?.[String(i)]?.length);
        if (!existing && !coveredByBundle) {
          // Re-read characters right before analyzing so a concurrent bundle import/edit is never clobbered
          workingChars = await db.characters.where('bookId').equals(book.bookId).toArray();
          if (batchAbortRef.current) break;
          setBatchStatus({
            running: true,
            current: i - startCh + 1,
            total: endCh - startCh + 1,
            message: `Tagging Ch. ${i + 1} / ${endCh + 1}...`
          });
          const res = await analyzeSingleChapter(book, i, workingChars);
          if (batchAbortRef.current) break;
          workingChars = res.characters;
          if (res.pendingMerges.length) {
            setPendingMerges((prev) => {
              const next = [...prev];
              for (const m of res.pendingMerges) {
                if (!next.some((x) => x.fromId === m.fromId && x.toId === m.toId)) next.push(m);
              }
              return next;
            });
          }
          if (activeBookRef.current?.bookId === book.bookId) {
            if (i === chapterIndexRef.current) {
              setChapterSegments(res.segments);
              setChapterEnvironment(res.environment);
            }
            setCharacters(workingChars);
          }
          // Polite pacing between API calls (user-configurable 4–15s, default 5s)
          const pacingMs = Math.max(4000, (aiSettings.batchDelaySec || 5) * 1000);
          if (aiSettings.provider !== 'local' && aiSettings.apiKey && i < endCh) {
            await new Promise((r) => setTimeout(r, pacingMs));
          }
        }
        if (i > highest) highest = i;
      }

      if (batchAbortRef.current) {
        batchRunningRef.current = false;
        setBatchStatus({ running: false, current: 0, total: 0, message: '' });
        return;
      }

      const latest = (await db.books.get(book.bookId)) || book;
      const updated = { ...latest, highestAnalyzedChapter: Math.max(latest.highestAnalyzedChapter ?? -1, highest) };
      await db.books.put(updated);
      setActiveBook((cur) => (cur?.bookId === book.bookId ? updated : cur));
      setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? updated : b)));
      batchRunningRef.current = false;
      setBatchStatus({ running: false, current: 0, total: 0, message: `Analyzed up to Ch. ${updated.highestAnalyzedChapter + 1}` });
    },
    [aiSettings.apiKey, aiSettings.batchDelaySec, aiSettings.provider, analyzeSingleChapter]
  );

  // Download / Pre-generate offline WAV audio for a batch of chapters (e.g., 1 / 5 / 10 / 25)
  const refreshAudioCacheEntries = useCallback(async (bookId?: string) => {
    const id = bookId || activeBookRef.current?.bookId;
    if (!id) {
      setAudioCacheEntries([]);
      return;
    }
    const list = await listBookAudioCache(id);
    setAudioCacheEntries(list);
  }, []);

  const handleDownloadAudioBatch = useCallback(
    async (startCh: number, count: number) => {
      const book = activeBookRef.current;
      const engine = ttsEngineRef.current;
      if (!book || !engine) return;
      if (voiceSettings.engine === 'webspeech') {
        showToast('Switch to Phonon 31M, Kokoro-82M, Gemini TTS, Orpheus, or Edge Proxy in Settings to save offline audio.', 'error');
        return;
      }
      if (audioDownloadStatus.running) return;

      const endCh = Math.min(book.totalChapters - 1, startCh + count - 1);
      const total = endCh - startCh + 1;
      if (total <= 0) return;

      const controller = new AbortController();
      audioDownloadAbortRef.current = controller;
      setAudioDownloadStatus({
        running: true,
        current: 1,
        total,
        chunkDone: 0,
        chunkTotal: 1,
        message: `Preparing Ch. ${startCh + 1}...`
      });

      let savedCount = 0;
      let skippedCount = 0;
      let workingChars = await db.characters.where('bookId').equals(book.bookId).toArray();
      const existingAudio = await listBookAudioCache(book.bookId);
      const cachedChSet = new Set(existingAudio.filter((e) => e.pinned).map((e) => e.chapterIndex));

      for (let i = startCh; i <= endCh; i++) {
        if (controller.signal.aborted) break;
        const step = i - startCh + 1;
        // Skip chapters already pinned offline so "Fill Quota" resumes seamlessly where yesterday stopped!
        if (cachedChSet.has(i)) {
          skippedCount++;
          continue;
        }
        setAudioDownloadStatus({
          running: true,
          current: step,
          total,
          chunkDone: 0,
          chunkTotal: 1,
          message: `Checking script for Ch. ${i + 1} (${step}/${total})...`
        });

        let script = await db.chapterScripts.get(`${book.bookId}::${i}`);
        if (!script) {
          const analyzed = await analyzeSingleChapter(book, i, workingChars);
          workingChars = analyzed.characters;
          script = {
            id: `${book.bookId}::${i}`,
            bookId: book.bookId,
            chapterIndex: i,
            segments: analyzed.segments
          };
          if (activeBookRef.current?.bookId === book.bookId) {
            setCharacters(workingChars);
            if (i === chapterIndexRef.current) setChapterSegments(analyzed.segments);
          }
        }

        if (controller.signal.aborted) break;

        const res = await engine.synthesizeAndCacheChapter(
          book.bookId,
          i,
          script.segments,
          (done, chunkTotal) => {
            setAudioDownloadStatus({
              running: true,
              current: step,
              total,
              chunkDone: done,
              chunkTotal,
              message: `Recording Ch. ${i + 1} (${step}/${total}) — part ${done}/${chunkTotal}`
            });
          },
          controller.signal
        );

        if (res.saved) {
          savedCount++;
          await refreshAudioCacheEntries(book.bookId);
        } else if (res.error !== 'Cancelled') {
          showToast(res.error || `Stopped on Ch. ${i + 1}`, 'error');
          break;
        }
      }

      audioDownloadAbortRef.current = null;
      setAudioDownloadStatus({ running: false, current: 0, total: 0, chunkDone: 0, chunkTotal: 0, message: '' });
      if (savedCount > 0) {
        showToast(
          `Saved ${savedCount} chapter(s) offline${skippedCount > 0 ? ` (skipped ${skippedCount} cached)` : ''}!`,
          'success'
        );
      } else if (skippedCount > 0 && !controller.signal.aborted) {
        showToast(`All ${skippedCount} selected chapter(s) are already saved offline.`, 'info');
      }
    },
    [analyzeSingleChapter, audioDownloadStatus.running, refreshAudioCacheEntries, showToast, voiceSettings.engine]
  );

  const handleCancelAudioDownload = useCallback(() => {
    audioDownloadAbortRef.current?.abort();
  }, []);

  const handleExportChapterWav = useCallback(
    async (chIdx: number) => {
      const book = activeBookRef.current;
      if (!book) return;
      const found = await loadChapterAudioFromOpfs(book.bookId, chIdx);
      if (!found) {
        showToast('Chapter audio is not cached yet.', 'error');
        return;
      }
      const url = URL.createObjectURL(found.blob);
      const a = document.createElement('a');
      a.href = url;
      const safeTitle = book.title.replace(/[^a-z0-9]+/gi, '_').slice(0, 40);
      a.download = `${safeTitle}_Ch${chIdx + 1}.wav`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported Ch. ${chIdx + 1} WAV.`, 'success');
    },
    [showToast]
  );

  // Open Book (auto-applies matching curated cast preset if cast is empty)
  const openBook = async (book: BookRecord) => {
    const readLimitMs = (appSettings.dailyReadLimitMin || 0) * 60000;
    const curDaily = loadDailyUsage();
    if (readLimitMs > 0 && curDaily.readMs >= readLimitMs) {
      setDailyUsage(curDaily);
      setLimitModalKind('read');
      return;
    }
    await flushPendingPositionSave();
    ttsEngineRef.current?.stop(true);
    setTtsActive(false);
    setTtsPlaying(false);
    pendingAutoPlayOnChapterRef.current = false;
    if (activeBook && activeBook.bookId !== book.bookId) {
      disposeFoliateHandle(activeBook.bookId);
    }
    clearBlobUrls();
    setActiveBook(book);
    setChapterIndex(book.currentChapterIndex || 0);
    setNarrationChapterIndex(book.currentChapterIndex || 0);
    setNarrationSegments([]);
    setActiveSegmentIdx(0);
    setPendingMerges([]);
    setView('reader');

    // Apply per-book saved profile if enabled (#20)
    if (voiceSettings.rememberPerBook !== false) {
      const prof = getBookProfile(book.bookId);
      if (prof) {
        setVoiceSettings((v) => ({
          ...v,
          engine: prof.engine ?? v.engine,
          globalRate: prof.globalRate ?? v.globalRate,
          gapMs: prof.gapMs ?? v.gapMs,
          sfxVolume: prof.sfxVolume ?? v.sfxVolume,
          ambientEnabled: prof.ambientEnabled ?? v.ambientEnabled,
          ambientMode: prof.ambientMode ?? v.ambientMode,
          ambientVolume: prof.ambientVolume ?? v.ambientVolume
        }));
        setDisplaySettings((d) => ({
          ...d,
          fontFamily: prof.fontFamily ?? d.fontFamily,
          textSizePct: prof.textSizePct ?? d.textSizePct,
          lineSpacing: prof.lineSpacing ?? d.lineSpacing
        }));
      }
    }

    let [chars, bms, hls, audioList, glossList, rStats] = await Promise.all([
      db.characters.where('bookId').equals(book.bookId).toArray(),
      db.bookmarks.where('bookId').equals(book.bookId).toArray(),
      db.highlights.where('bookId').equals(book.bookId).toArray(),
      listBookAudioCache(book.bookId),
      db.glossary.where('bookId').equals(book.bookId).toArray(),
      db.readingStats.get(book.bookId)
    ]);

    // Auto-sync Shared Series Cast when enabled on this book's series (never overwrites existing locked voices!)
    if (book.seriesId) {
      const ser = seriesList.find((s) => s.id === book.seriesId);
      if (ser?.sharedCast) {
        const siblingBooks = books.filter((b) => b.seriesId === book.seriesId && b.bookId !== book.bookId);
        const existingKeys = new Set(chars.map((c) => c.canonicalName.toLowerCase().trim()));
        const additions: CharacterRecord[] = [];
        for (const sb of siblingBooks) {
          const sbChars = await db.characters.where('bookId').equals(sb.bookId).toArray();
          for (const sc of sbChars) {
            const key = sc.canonicalName.toLowerCase().trim();
            if (!existingKeys.has(key)) {
              existingKeys.add(key);
              additions.push({
                ...sc,
                characterId: `${book.bookId}_shared_${sc.characterId.split('_').pop()}_${Math.random().toString(36).slice(2, 5)}`,
                bookId: book.bookId
              });
            }
          }
        }
        if (additions.length > 0) {
          await db.characters.bulkPut(additions);
          chars = [...chars, ...additions];
        }
      }
    }

    const preset = findMatchingCastPreset(book);
    if (preset && chars.length === 0) {
      chars = buildCharactersFromPreset(preset, book.bookId);
      await db.characters.bulkPut(chars);
      const updatedBook = { ...book, highestAnalyzedChapter: Math.max(book.highestAnalyzedChapter ?? -1, book.totalChapters - 1) };
      await db.books.put(updatedBook);
      activeBookRef.current = updatedBook;
      setActiveBook(updatedBook);
      setBooks((prev) => prev.map((b) => (b.bookId === updatedBook.bookId ? updatedBook : b)));
      showToast(`Applied ${chars.length} unique canon-matched voices for "${book.title}"!`, 'success');
    } else if (preset && chars.length > 0) {
      const existingBundle = await loadBookScriptBundle(book.bookId);
      const hasPresetChars = chars.some((c) => c.characterId.startsWith(`preset_${preset.presetId}_`));
      const hasLegacyBundleChars = chars.some((c) => c.characterId.startsWith('bundle_'));
      const isPrePresetCraUpgrade =
        preset.presetId.startsWith('cra') &&
        !hasPresetChars &&
        hasLegacyBundleChars &&
        (!existingBundle || (existingBundle.keys?.length || 0) < preset.characters.length);

      if (isPrePresetCraUpgrade) {
        const freshPresetChars = buildCharactersFromPreset(preset, book.bookId);
        const legacyIds = chars.filter((c) => c.characterId.startsWith('bundle_')).map((c) => c.characterId);
        const preserved = chars.filter((c) => !c.characterId.startsWith('bundle_'));
        if (legacyIds.length > 0) await db.characters.bulkDelete(legacyIds);
        await db.characters.bulkPut(freshPresetChars);
        await deleteBookScriptBundle(book.bookId);
        const existingScripts = await db.chapterScripts.where('bookId').equals(book.bookId).toArray();
        const staleScriptIds = existingScripts
          .filter((row) => row.provider !== 'user-edited' && row.provider !== 'llm-override')
          .map((row) => row.id);
        if (staleScriptIds.length > 0) await db.chapterScripts.bulkDelete(staleScriptIds);
        chars = [...preserved, ...freshPresetChars];
        const updatedBook = { ...book, highestAnalyzedChapter: Math.max(book.highestAnalyzedChapter ?? -1, book.totalChapters - 1) };
        await db.books.put(updatedBook);
        activeBookRef.current = updatedBook;
        setActiveBook(updatedBook);
        setBooks((prev) => prev.map((b) => (b.bookId === updatedBook.bookId ? updatedBook : b)));
        showToast(`Upgraded cast to ${freshPresetChars.length} unique canon-matched voices for "${book.title}"!`, 'success');
      } else {
        // Auto-merge newly added preset characters without duplicating by name or overwriting user voice tweaks!
        const freshPresetChars = buildCharactersFromPreset(preset, book.bookId);
        const existingById = new Map(chars.map((c) => [c.characterId, c]));
        const existingByName = new Map(chars.map((c) => [c.canonicalName.toLowerCase().trim(), c]));
        const toPut: CharacterRecord[] = [];
        const nextChars = chars.map((c) => ({ ...c }));
        for (const fp of freshPresetChars) {
          const ex = existingById.get(fp.characterId) || existingByName.get(fp.canonicalName.toLowerCase().trim());
          if (!ex) {
            toPut.push(fp);
            nextChars.push(fp);
          } else {
            const mergedAliases = Array.from(new Set([...(ex.aliases || []), ...(fp.aliases || [])]));
            const changedAlias = mergedAliases.length !== (ex.aliases || []).length;
            const changedFirst = ex.firstSeenChapter === undefined && fp.firstSeenChapter !== undefined;
            if (changedAlias || changedFirst) {
              const upd = { ...ex, aliases: mergedAliases, firstSeenChapter: fp.firstSeenChapter ?? ex.firstSeenChapter };
              toPut.push(upd);
              const idx = nextChars.findIndex((x) => x.characterId === ex.characterId);
              if (idx >= 0) nextChars[idx] = upd;
            }
          }
        }
        if (toPut.length > 0) {
          await db.characters.bulkPut(toPut);
          chars = nextChars;
        }
      }
    }
    if (preset) loadPresetCompactScripts(preset).catch(() => {});

    setCharacters(chars);
    setBookmarks(bms);
    setHighlights(hls);
    setAudioCacheEntries(audioList);
    setGlossary(glossList);
    setReadingStats(rStats || null);
    setUndoStack([]);
  };

  const handleApplyPreset = useCallback(async () => {
    const book = activeBookRef.current;
    if (!book) return;
    const preset = findMatchingCastPreset(book);
    if (!preset) return;
    const presetTag = preset.presetId.startsWith('cra') ? 'preset-cra-v1' : 'preset-rtoc-v8';
    const presetChars = buildCharactersFromPreset(preset, book.bookId);
    // Replace stale pre-preset characters, imported bundles & cached scripts so every chapter uses the curated voices/speakers
    await Promise.all([
      db.characters.where('bookId').equals(book.bookId).delete(),
      db.chapterScripts.where('bookId').equals(book.bookId).delete(),
      deleteBookScriptBundle(book.bookId)
    ]);
    await db.characters.bulkPut(presetChars);
    setCharacters(presetChars);

    // Immediately re-tag the currently open chapter from the fresh compact speaker-tag preset (bypass cache!)
    const curCh = chapterIndexRef.current;
    const payload = await loadPresetCompactScripts(preset, true);
    if (payload?.chapters?.[String(curCh)] || payload?.narration?.[String(curCh)]) {
      try {
        const { segments } = await loadAndParseChapter(book, curCh, blobUrlCacheRef.current, true);
        // Trust curated context-analyzed preset speaker tags verbatim (no regex override!)
        const retagged = applyCompactScriptToSegments(
          segments,
          payload.chapters?.[String(curCh)],
          payload.keys,
          preset.presetId,
          payload.narration?.[String(curCh)]
        );
        const env = (payload.environments?.[String(curCh)] || 'none') as ResolvedAmbient;
        await db.chapterScripts.put({
          id: `${book.bookId}::${curCh}`,
          bookId: book.bookId,
          chapterIndex: curCh,
          segments: retagged,
          environment: env,
          analyzedAt: Date.now(),
          provider: presetTag
        });
        ttsEngineRef.current?.clearChunkCache();
        ttsEngineRef.current?.setChapterEmotions(payload.emotions?.[String(curCh)]);
        setChapterEnvironment(env);
        setChapterSegments(retagged);
      } catch {
        // Chapter will still re-tag automatically on next open
      }
    }

    const updatedBook = { ...book, highestAnalyzedChapter: Math.max(book.highestAnalyzedChapter ?? -1, book.totalChapters - 1) };
    await db.books.put(updatedBook);
    activeBookRef.current = updatedBook;
    setActiveBook(updatedBook);
    setBooks((prev) => prev.map((b) => (b.bookId === updatedBook.bookId ? updatedBook : b)));
    if (preset.narrator) {
      setVoiceSettings((v) => ({
        ...v,
        narratorGeminiVoice: preset.narrator!.geminiVoice,
        narratorKokoroVoice: preset.narrator!.kokoroVoice,
        narratorPhononVoice: preset.narrator!.phononVoice
      }));
    }
    showToast(`Applied ${presetChars.length} unique voices & refreshed all chapter tags!`, 'success');
  }, [showToast]);

  const handlePreviewVoice = useCallback(
    (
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
    ) => {
      ttsEngineRef.current?.previewVoice(text, override);
    },
    []
  );

  // Load Active Chapter lazily via foliate-js (LRU cached + idle prefetch of adjacent chapters for zero stutter!)
  useEffect(() => {
    if (view !== 'reader' || !activeBook) return;
    let cancelled = false;
    const bookSnapshot = activeBook;

    async function load() {
      // Only flash spinner if the chapter isn't already warm in our LRU parsed cache
      const warm = getCachedParsedChapter(bookSnapshot.bookId, chapterIndex);
      if (!warm) setChapterLoading(true);
      try {
        const { blocks, segments } = await loadAndParseChapter(
          bookSnapshot,
          chapterIndex,
          blobUrlCacheRef.current,
          true
        );
        if (cancelled) return;
        setChapterBlocks(blocks);

        let effectiveSegs = segments;
        let detectedEnv: ResolvedAmbient = 'none';
        let activeEmotions: Record<string, string> | undefined = undefined;
        const saved = await db.chapterScripts.get(`${bookSnapshot.bookId}::${chapterIndex}`);
        const preset = findMatchingCastPreset(bookSnapshot);
        const presetTag = preset ? (preset.presetId.startsWith('cra') ? 'preset-cra-v1' : 'preset-rtoc-v8') : '';
        const importedBundle = await loadBookScriptBundle(bookSnapshot.bookId);
        let bookChars =
          characters.length > 0 && characters[0]?.bookId === bookSnapshot.bookId
            ? characters
            : await db.characters.where('bookId').equals(bookSnapshot.bookId).toArray();
        const hasPresetCharsForBook = !!preset && bookChars.some((c) => c.characterId.startsWith(`preset_${preset.presetId}_`));
        const isPrePresetCraUpgrade =
          !!preset &&
          preset.presetId.startsWith('cra') &&
          !hasPresetCharsForBook &&
          bookChars.some((c) => c.characterId.startsWith('bundle_')) &&
          (!importedBundle || (importedBundle.keys?.length || 0) < preset.characters.length);
        const effectiveBundle = isPrePresetCraUpgrade ? null : importedBundle;

        // Handle page reload directly inside ReaderView: upgrade legacy pre-preset CRA bundle cleanly with zero duplicates
        if (isPrePresetCraUpgrade && preset) {
          const allPresetChars = buildCharactersFromPreset(preset, bookSnapshot.bookId);
          const legacyIds = bookChars.filter((c) => c.characterId.startsWith('bundle_')).map((c) => c.characterId);
          const preserved = bookChars.filter((c) => !c.characterId.startsWith('bundle_'));
          if (legacyIds.length > 0) await db.characters.bulkDelete(legacyIds).catch(() => {});
          await db.characters.bulkPut(allPresetChars).catch(() => {});
          await deleteBookScriptBundle(bookSnapshot.bookId).catch(() => {});
          bookChars = [...preserved, ...allPresetChars];
          if (!cancelled) setCharacters(bookChars);
        } else if (preset && bookChars.length > 0) {
          // Auto-add any newly curated preset characters missing from existing books without touching user edits!
          const allPresetChars = buildCharactersFromPreset(preset, bookSnapshot.bookId);
          const existingIds = new Set(bookChars.map((c) => c.characterId));
          const existingNames = new Set(bookChars.map((c) => c.canonicalName.toLowerCase().trim()));
          const missing = allPresetChars.filter(
            (c) => !existingIds.has(c.characterId) && !existingNames.has(c.canonicalName.toLowerCase().trim())
          );
          if (missing.length > 0) {
            await db.characters.bulkPut(missing).catch(() => {});
            bookChars = [...bookChars, ...missing];
            if (!cancelled) setCharacters(bookChars);
          }
        }
        // Automatically upgrade old preset scripts (and legacy pre-preset CRA bundle chapters) to the latest curated preset.
        // Never overwrite manual edits ('user-edited'), explicit single-chapter AI runs ('llm-override'), or current user-imported bundles ('bundle-imported').
        const needsPresetUpgrade =
          !!preset &&
          saved?.provider !== 'user-edited' &&
          saved?.provider !== 'llm-override' &&
          (isPrePresetCraUpgrade ||
            (saved?.provider !== 'bundle-imported' &&
              (preset.presetId.startsWith('cra')
                ? !!saved && saved.provider !== presetTag
                : saved?.provider === 'preset-rtoc' ||
                  saved?.provider === 'preset-rtoc-v2' ||
                  saved?.provider === 'preset-rtoc-v3' ||
                  saved?.provider === 'preset-rtoc-v4' ||
                  saved?.provider === 'preset-rtoc-v5' ||
                  saved?.provider === 'preset-rtoc-v6' ||
                  saved?.provider === 'preset-rtoc-v7')));
        const hasBundleForChapter =
          !!effectiveBundle &&
          (!!effectiveBundle.chapters?.[String(chapterIndex)]?.length ||
            !!effectiveBundle.narration?.[String(chapterIndex)]?.length);
        const savedOverridesBundle =
          saved?.provider === 'bundle-imported' ||
          saved?.provider === 'user-edited' ||
          saved?.provider === 'llm-override';
        if (saved?.segments && !needsPresetUpgrade && (!presetTag || saved.provider !== presetTag) && (!hasBundleForChapter || savedOverridesBundle)) {
          effectiveSegs = saved.segments;
          detectedEnv = (saved.environment as ResolvedAmbient) || detectAmbientFromText(effectiveSegs.map((s) => s.text).join(' '));
        } else if (hasBundleForChapter && effectiveBundle && saved?.provider !== 'user-edited' && saved?.provider !== 'llm-override') {
          // Trust context-analyzed bundle speaker tags verbatim (no regex override!)
          effectiveSegs = applyBundleScriptToSegments(segments, effectiveBundle, chapterIndex, bookChars);
          activeEmotions = effectiveBundle.chapterEmotions?.[String(chapterIndex)];
          detectedEnv =
            (effectiveBundle.environments?.[String(chapterIndex)] as ResolvedAmbient) ||
            (saved?.environment as ResolvedAmbient) ||
            detectAmbientFromText(effectiveSegs.map((s) => s.text).join(' '));
          db.chapterScripts
            .put({
              id: `${bookSnapshot.bookId}::${chapterIndex}`,
              bookId: bookSnapshot.bookId,
              chapterIndex,
              segments: effectiveSegs,
              environment: detectedEnv,
              analyzedAt: Date.now(),
              provider: 'bundle-imported'
            })
            .catch(() => {});
        } else if (saved?.segments && !needsPresetUpgrade && (!presetTag || saved.provider !== presetTag)) {
          effectiveSegs = saved.segments;
          detectedEnv = (saved.environment as ResolvedAmbient) || detectAmbientFromText(effectiveSegs.map((s) => s.text).join(' '));
        } else if (preset) {
          const payload = await loadPresetCompactScripts(preset, needsPresetUpgrade);
          if (!cancelled && (payload?.chapters?.[String(chapterIndex)] || payload?.narration?.[String(chapterIndex)])) {
            // Trust curated context-analyzed preset speaker tags verbatim (no regex override!)
            effectiveSegs = applyCompactScriptToSegments(
              segments,
              payload.chapters?.[String(chapterIndex)],
              payload.keys,
              preset.presetId,
              payload.narration?.[String(chapterIndex)]
            );
            activeEmotions = payload.emotions?.[String(chapterIndex)];
            detectedEnv = (payload.environments?.[String(chapterIndex)] as ResolvedAmbient) || detectAmbientFromText(effectiveSegs.map((s) => s.text).join(' '));
            db.chapterScripts
              .put({
                id: `${bookSnapshot.bookId}::${chapterIndex}`,
                bookId: bookSnapshot.bookId,
                chapterIndex,
                segments: effectiveSegs,
                environment: detectedEnv,
                analyzedAt: Date.now(),
                provider: presetTag
              })
              .catch(() => {});
          } else if (saved?.segments) {
            effectiveSegs = saved.segments;
            detectedEnv = (saved.environment as ResolvedAmbient) || detectAmbientFromText(effectiveSegs.map((s) => s.text).join(' '));
          }
        } else if (saved?.segments) {
          effectiveSegs = saved.segments;
          detectedEnv = (saved.environment as ResolvedAmbient) || detectAmbientFromText(effectiveSegs.map((s) => s.text).join(' '));
        } else {
          detectedEnv = detectAmbientFromText(effectiveSegs.map((s) => s.text).join(' '));
        }
        if (cancelled) return;
        setChapterEnvironment(detectedEnv);
        setChapterSegments(effectiveSegs);
        if (!activeEmotions && effectiveBundle?.chapterEmotions?.[String(chapterIndex)]) {
          activeEmotions = effectiveBundle.chapterEmotions[String(chapterIndex)];
        }
        if (!activeEmotions && preset) {
          loadPresetCompactScripts(preset).then((p) => {
            if (!cancelled && p?.emotions?.[String(chapterIndex)]) {
              ttsEngineRef.current?.setChapterEmotions(p.emotions[String(chapterIndex)]);
            }
          }).catch(() => {});
        } else {
          ttsEngineRef.current?.setChapterEmotions(activeEmotions);
        }

        // Auto-detect 1st-person vs 3rd-person POV & sync narrator merge with protagonist
        const topProtag = [...bookChars].sort((a, b) => (b.lineCount || 0) - (a.lineCount || 0))[0];
        const pov = detectBookPov(effectiveSegs, topProtag?.canonicalName || '');
        setDetectedPov(pov);
        const effPovMode = bookSnapshot.povMode || 'auto';
        const autoMergedId =
          bookSnapshot.narratorMergedCharId !== undefined
            ? bookSnapshot.narratorMergedCharId
            : (effPovMode === 'first' || (effPovMode === 'auto' && pov === 'first')) && topProtag
              ? topProtag.characterId
              : null;
        ttsEngineRef.current?.setNarratorMerge(autoMergedId);

        // Auto-continue TTS across chapters seamlessly
        if (pendingAutoPlayOnChapterRef.current && chapterIndex === narrationChapterIndexRef.current) {
          pendingAutoPlayOnChapterRef.current = false;
          setActiveSegmentIdx(0);
          setNarrationSegments(effectiveSegs);
          setTtsActive(true);
          ttsEngineRef.current?.start(bookSnapshot.bookId, chapterIndex, effectiveSegs, 0);
        }

        const presetMatch = findMatchingCastPreset(bookSnapshot);
        if (!presetMatch && !importedBundle) {
          const highest = bookSnapshot.highestAnalyzedChapter ?? -1;
          const bSize = Math.max(1, Math.min(100, aiSettings.batchSize || 10));
          const leadThreshold = Math.min(4, Math.max(2, Math.floor(bSize * 0.3)));
          if (highest < 0) runBatchAnalysis(bookSnapshot, chapterIndex, bSize);
          else if (chapterIndex >= highest - leadThreshold && highest < bookSnapshot.totalChapters - 1) {
            runBatchAnalysis(bookSnapshot, highest + 1, bSize);
          }
        }

        // Prefetch next & previous chapters during browser idle time so switching feels instant!
        const scheduleIdle = (fn: () => void) => {
          const ric = (window as any).requestIdleCallback;
          if (typeof ric === 'function') return ric(fn, { timeout: 1200 });
          return window.setTimeout(fn, 250);
        };
        scheduleIdle(() => {
          if (cancelled) return;
          prefetchChapter(bookSnapshot, chapterIndex + 1, blobUrlCacheRef.current);
          prefetchChapter(bookSnapshot, chapterIndex - 1, blobUrlCacheRef.current);
        });
      } catch (err: any) {
        showToast(`Failed to load chapter: ${err?.message || 'error'}`, 'error');
      } finally {
        if (!cancelled) setChapterLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeBook?.bookId, chapterIndex]);

  // Save Reading Position WITHOUT triggering full App/ReaderView re-renders during scroll or page turns!
  const handleSavePosition = useCallback(
    (chIdx: number, scrollTop: number, scrollHeight: number, clientHeight: number, spreadIdx?: number) => {
      const book = activeBookRef.current;
      if (!book) return;
      const maxScroll = Math.max(1, scrollHeight - clientHeight);
      const ratio = Math.max(0, Math.min(1, scrollTop / maxScroll));
      const status: BookRecord['status'] =
        chIdx >= book.totalChapters - 1 && (ratio > 0.85 || (spreadIdx ?? 0) > 0) ? 'finished' : 'reading';
      const updated: BookRecord = {
        ...book,
        currentChapterIndex: chIdx,
        currentSpreadIndex: spreadIdx ?? book.currentSpreadIndex ?? 0,
        scrollTop,
        scrollRatio: spreadIdx !== undefined ? book.scrollRatio : ratio,
        status,
        lastReadAt: Date.now()
      };
      activeBookRef.current = updated;
      pendingSaveBookRef.current = updated;
      if (savePositionTimerRef.current !== null) clearTimeout(savePositionTimerRef.current);
      savePositionTimerRef.current = window.setTimeout(() => {
        flushPendingPositionSave();
      }, 900);
    },
    [flushPendingPositionSave]
  );

  // TTS Controls + Media Session API
  const handleStartTts = useCallback(
    (fromIdx = 0) => {
      if (!activeBook) return;
      const audioLimitMs = (appSettings.dailyAudioLimitMin || 0) * 60000;
      const curDaily = loadDailyUsage();
      if (audioLimitMs > 0 && curDaily.audioMs >= audioLimitMs) {
        setDailyUsage(curDaily);
        setLimitModalKind('audio');
        return;
      }
      // Resume narration chapter when paused on another browsed chapter with explicit -1 sentinel
      const useActive = fromIdx >= 0;
      const targetSegs = useActive ? chapterSegments : narrationSegments;
      const targetCh = useActive ? chapterIndex : narrationChapterIndex;
      if (!targetSegs.length) return;
      const startAt = useActive ? fromIdx : activeSegmentIdx;
      setTtsActive(true);
      // Instant resume if paused on the exact same chapter & line (0 API calls, exact same voice mood!)
      if (
        targetCh === narrationChapterIndex &&
        startAt === activeSegmentIdx &&
        ttsEngineRef.current?.isPaused() &&
        ttsEngineRef.current.resume()
      ) {
        return;
      }
      setActiveSegmentIdx(startAt);
      setNarrationChapterIndex(targetCh);
      setNarrationSegments(targetSegs);
      ttsEngineRef.current?.start(activeBook.bookId, targetCh, targetSegs, startAt);
    },
    [activeBook, appSettings.dailyAudioLimitMin, chapterIndex, chapterSegments, narrationChapterIndex, narrationSegments, activeSegmentIdx]
  );

  const handleStopTts = useCallback((closePanel = false) => {
    pendingAutoPlayOnChapterRef.current = false;
    if (closePanel) {
      ttsEngineRef.current?.stop(true);
      setTtsActive(false);
    } else {
      ttsEngineRef.current?.pause();
    }
  }, []);

  const handleJumpToNarration = useCallback(() => {
    if (chapterIndexRef.current !== narrationChapterIndexRef.current) {
      setChapterIndex(narrationChapterIndexRef.current);
    }
    setJumpNarrationSignal((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    if (!ttsActive || !activeBook) {
      try {
        navigator.mediaSession.playbackState = 'none';
      } catch {
        // Ignore
      }
      return;
    }
    try {
      navigator.mediaSession.playbackState = ttsPlaying ? 'playing' : 'paused';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: activeBook.chapters[chapterIndex]?.title || `Chapter ${chapterIndex + 1}`,
        artist: activeBook.author,
        album: activeBook.title
      });
      navigator.mediaSession.setActionHandler('play', () => handleStartTts(activeSegmentIdx));
      navigator.mediaSession.setActionHandler('pause', () => handleStopTts(false));
      navigator.mediaSession.setActionHandler('stop', () => handleStopTts(true));
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        if (chapterIndex > 0) {
          pendingAutoPlayOnChapterRef.current = ttsPlaying;
          setChapterIndex((c) => c - 1);
        }
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        if (chapterIndex < activeBook.totalChapters - 1) {
          pendingAutoPlayOnChapterRef.current = ttsPlaying;
          setChapterIndex((c) => c + 1);
        }
      });
    } catch {
      // Ignore unsupported MediaSession actions
    }
  }, [ttsActive, ttsPlaying, activeBook, chapterIndex, activeSegmentIdx, handleStartTts, handleStopTts]);

  // Cast, Merge, Highlights, Bookmarks & Library Mutations
  const handleUpdateCharacter = useCallback(async (charId: string, patch: Partial<CharacterRecord>) => {
    ttsEngineRef.current?.clearChunkCache();
    setCharacters((prev) => {
      const t = prev.find((c) => c.characterId === charId);
      if (!t) return prev;
      const u = { ...t, ...patch };
      db.characters.put(u).catch(() => {});
      return prev.map((c) => (c.characterId === charId ? u : c));
    });
  }, []);

  const handleMergeCharacters = async (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId || !activeBook) return;
    const f = characters.find((c) => c.characterId === fromId);
    const t = characters.find((c) => c.characterId === toId);
    if (!f || !t) return;
    const aliases = Array.from(new Set([...(t.aliases || []), f.canonicalName, ...(f.aliases || [])])).filter(
      (a) => a.toLowerCase() !== t.canonicalName.toLowerCase()
    );
    const uTarget: CharacterRecord = {
      ...t,
      aliases,
      lineCount: (t.lineCount || 0) + (f.lineCount || 0)
    };
    // Push reversible undo snapshot BEFORE mutating characters & scripts
    const curChSegs = chapterSegments;
    const prevChars = characters;
    setUndoStack((st) => [{ label: `Merge "${f.canonicalName}" → "${t.canonicalName}"`, chapterIndex, segments: curChSegs, characters: prevChars }, ...st].slice(0, 10));

    await db.characters.put(uTarget);
    await db.characters.delete(fromId);

    const allScripts = await db.chapterScripts.where('bookId').equals(activeBook.bookId).toArray();
    for (const sc of allScripts) {
      let changed = false;
      const nextSegs = sc.segments.map((s) =>
        s.speakerId === fromId ? ((changed = true), { ...s, speakerId: toId }) : s
      );
      if (changed) {
        await db.chapterScripts.put({ ...sc, segments: nextSegs });
        if (sc.chapterIndex === chapterIndex) setChapterSegments(nextSegs);
      }
    }
    setCharacters((prev) =>
      prev.filter((c) => c.characterId !== fromId).map((c) => (c.characterId === toId ? uTarget : c))
    );
    setPendingMerges((prev) => prev.filter((m) => !(m.fromId === fromId && m.toId === toId)));
    showToast(`Merged "${f.canonicalName}" into "${t.canonicalName}".`, 'success');
  };

  const handleReassignSpeaker = async (segmentId: string, newSpeakerId: string) => {
    if (!activeBook) return;
    setUndoStack((st) => [{ label: 'Speaker change', chapterIndex, segments: chapterSegments }, ...st].slice(0, 10));
    const nextSegs = chapterSegments.map((s) =>
      s.segmentId === segmentId ? { ...s, speakerId: newSpeakerId } : s
    );
    setChapterSegments(nextSegs);
    ttsEngineRef.current?.clearChunkCache();
    await db.chapterScripts.put({
      id: `${activeBook.bookId}::${chapterIndex}`,
      bookId: activeBook.bookId,
      chapterIndex,
      segments: nextSegs,
      environment: chapterEnvironment,
      analyzedAt: Date.now(),
      provider: 'user-edited'
    });
    showToast('Speaker updated (Undo available in Cast Drawer).', 'success');
  };

  const handleUndoLastEdit = useCallback(async () => {
    const book = activeBookRef.current;
    if (!book || undoStack.length === 0) return;
    const [top, ...rest] = undoStack;
    setUndoStack(rest);
    if (top.characters) {
      await db.characters.where('bookId').equals(book.bookId).delete();
      await db.characters.bulkPut(top.characters);
      setCharacters(top.characters);
    }
    if (top.segments && top.chapterIndex !== undefined) {
      await db.chapterScripts.put({
        id: `${book.bookId}::${top.chapterIndex}`,
        bookId: book.bookId,
        chapterIndex: top.chapterIndex,
        segments: top.segments,
        environment: chapterEnvironment,
        analyzedAt: Date.now(),
        provider: 'user-edited'
      });
      if (top.chapterIndex === chapterIndexRef.current) setChapterSegments(top.segments);
    }
    ttsEngineRef.current?.clearChunkCache();
    showToast(`Undid: ${top.label}`, 'info');
  }, [chapterEnvironment, showToast, undoStack]);

  // One-click AI re-analyze active chapter (even on preset books — saves as 'llm-override')
  const handleReanalyzeActiveChapterWithAi = useCallback(async () => {
    const book = activeBookRef.current;
    if (!book) return;
    if (aiSettings.provider === 'local' || !aiSettings.apiKey) {
      showToast('Configure a Gemini/Groq/OpenRouter key in Settings first.', 'error');
      return;
    }
    showToast(`Re-analyzing Ch. ${chapterIndex + 1} with ${aiSettings.provider}...`);
    try {
      const workingChars = await db.characters.where('bookId').equals(book.bookId).toArray();
      const res = await analyzeSingleChapter(book, chapterIndex, workingChars);
      const nextEnv = res.environment ?? chapterEnvironment;
      await db.chapterScripts.put({
        id: `${book.bookId}::${chapterIndex}`,
        bookId: book.bookId,
        chapterIndex,
        segments: res.segments,
        environment: nextEnv,
        analyzedAt: Date.now(),
        provider: 'llm-override'
      });
      setChapterEnvironment(nextEnv);
      setChapterSegments(res.segments);
      setCharacters(res.characters);
      ttsEngineRef.current?.clearChunkCache();
      showToast(
        `Ch. ${chapterIndex + 1} re-attributed with AI${nextEnv && nextEnv !== 'none' ? ` · env: ${nextEnv}` : ''} (saved as override).`,
        'success'
      );
    } catch (err: any) {
      showToast(`AI re-analysis failed: ${err?.message || 'error'}`, 'error');
    }
  }, [aiSettings.apiKey, aiSettings.provider, analyzeSingleChapter, chapterEnvironment, chapterIndex, showToast]);

  // Pronunciation Glossary CRUD
  const handleSaveGlossaryEntry = useCallback(async (entry: Omit<GlossaryEntry, 'id' | 'bookId'> & { id?: string }) => {
    const book = activeBookRef.current;
    if (!book || !entry.pattern.trim()) return;
    const full: GlossaryEntry = {
      id: entry.id || `gloss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookId: book.bookId,
      pattern: entry.pattern.trim(),
      replacement: entry.replacement,
      isRegex: !!entry.isRegex,
      enabled: entry.enabled
    };
    await db.glossary.put(full);
    setGlossary((prev) => {
      const idx = prev.findIndex((g) => g.id === full.id);
      return idx >= 0 ? prev.map((g, i) => (i === idx ? full : g)) : [...prev, full];
    });
    ttsEngineRef.current?.clearChunkCache();
  }, []);

  const handleDeleteGlossaryEntry = useCallback(async (id: string) => {
    await db.glossary.delete(id);
    setGlossary((prev) => prev.filter((g) => g.id !== id));
    ttsEngineRef.current?.clearChunkCache();
  }, []);

  const handleSeedGlossary = useCallback(async () => {
    const book = activeBookRef.current;
    if (!book) return;
    const existing = new Set(glossary.map((g) => g.pattern.toLowerCase()));
    const toAdd: GlossaryEntry[] = RTOC_DEFAULT_GLOSSARY
      .filter((g) => !existing.has(g.pattern.toLowerCase()))
      .map((g, i) => ({
        ...g,
        id: `gloss_seed_${Date.now()}_${i}`,
        bookId: book.bookId
      }));
    if (toAdd.length === 0) {
      showToast('Cultivation glossary entries already loaded.', 'info');
      return;
    }
    await db.glossary.bulkPut(toAdd);
    setGlossary((prev) => [...prev, ...toAdd]);
    showToast(`Added ${toAdd.length} cultivation pronunciation entries.`, 'success');
  }, [glossary, showToast]);

  // Custom Font Import / Delete
  const handleImportFont = useCallback(async (file: File) => {
    try {
      const rec = await importCustomFontFile(file);
      setCustomFonts((prev) => [...prev.filter((f) => f.id !== rec.id), rec]);
      setDisplaySettings((d) => ({ ...d, fontFamily: rec.family }));
      showToast(`Imported font "${rec.family}".`, 'success');
    } catch (err: any) {
      showToast(`Font import failed: ${err?.message || 'invalid file'}`, 'error');
    }
  }, [showToast]);

  const handleDeleteFont = useCallback(async (id: string) => {
    await db.customFonts.delete(id);
    setCustomFonts((prev) => prev.filter((f) => f.id !== id));
    showToast('Removed custom font.', 'info');
  }, [showToast]);

  // Sleep Timer & Live Speed
  const handleSetSleepTimer = useCallback((mode: number | 'chapter' | null) => {
    setSleepTimer(mode);
    ttsEngineRef.current?.setSleepTimer(mode);
    if (mode === null) showToast('Sleep timer cleared.');
    else if (mode === 'chapter') showToast('Audio will stop at the end of this chapter.');
    else showToast(`Sleep timer set for ${mode} min (5s fade-out).`);
  }, [showToast]);

  const handleLiveSpeedChange = useCallback((rate: number) => {
    const clamped = Math.max(0.5, Math.min(3.0, Number(rate.toFixed(2))));
    setVoiceSettings((v) => ({ ...v, globalRate: clamped }));
    ttsEngineRef.current?.setLiveGlobalRate(clamped);
  }, []);

  // Manual Ambient Soundscape override
  const handleAmbientChange = useCallback((mode: AmbientSoundscapeId, enabled: boolean, volume: number) => {
    setVoiceSettings((v) => ({ ...v, ambientMode: mode, ambientEnabled: enabled, ambientVolume: volume }));
  }, []);

  // OPFS Per-Book Cleanup
  const handleCleanupAudio = useCallback(async (action: 'keep5' | 'unpin_finished' | 'clear_before') => {
    const book = activeBookRef.current;
    if (!book) return;
    let n = 0;
    if (action === 'keep5') n = await keepOnlyLastNBookAudio(book.bookId, 5);
    else if (action === 'unpin_finished') n = await unpinFinishedChapterAudio(book.bookId, chapterIndexRef.current);
    else n = await deleteBookAudioBefore(book.bookId, chapterIndexRef.current);
    await refreshAudioCacheEntries(book.bookId);
    showToast(
      action === 'unpin_finished'
        ? `Unpinned ${n} finished chapter(s).`
        : `Cleaned ${n} cached audio file(s).`,
      'success'
    );
  }, [refreshAudioCacheEntries, showToast]);

  const handleDeleteSingleChapterAudio = useCallback(async (chIdx: number) => {
    const book = activeBookRef.current;
    if (!book) return;
    await deleteChapterAudio(book.bookId, chIdx);
    await refreshAudioCacheEntries(book.bookId);
    showToast(`Deleted cached WAV for Ch. ${chIdx + 1}.`, 'info');
  }, [refreshAudioCacheEntries, showToast]);

  // Background Auto-Cache Next N Chapters on Wi-Fi (STRICTLY local Phonon/Kokoro — never spends Gemini quota!)
  useEffect(() => {
    if (view !== 'reader' || !activeBook || !voiceSettings.autoCacheOnWifi || autoCachingRef.current) return;
    if (voiceSettings.engine === 'webspeech' || voiceSettings.engine === 'edge' || voiceSettings.engine === 'orpheus') return;
    const conn = (navigator as any).connection;
    const isWifi =
      !conn ||
      (!conn.saveData && (conn.type === 'wifi' || conn.type === 'ethernet' || (!conn.type && conn.effectiveType === '4g')));
    if (!isWifi) return;

    const count = Math.max(1, Math.min(5, voiceSettings.autoCacheCount || 3));
    const localEng = voiceSettings.engine === 'kokoro' ? 'kokoro' : 'phonon';
    const cachedSet = new Set(audioCacheEntries.map((e) => e.chapterIndex));
    const targetCh = Array.from({ length: count }, (_, k) => chapterIndex + 1 + k).find(
      (i) => i < activeBook.totalChapters && !cachedSet.has(i) && !failedAutoCacheRef.current.has(`${activeBook.bookId}::${i}`)
    );
    if (targetCh === undefined) return;

    autoCachingRef.current = true;
    (async () => {
      try {
        const script = await db.chapterScripts.get(`${activeBook.bookId}::${targetCh}`);
        let segs = script?.segments;
        if (!segs) {
          const parsed = await loadAndParseChapter(activeBook, targetCh, blobUrlCacheRef.current, false);
          segs = parsed.segments;
        }
        if (segs.length && ttsEngineRef.current) {
          const res = await ttsEngineRef.current.synthesizeAndCacheChapter(
            activeBook.bookId,
            targetCh,
            segs,
            undefined,
            undefined,
            { forceEngine: localEng, pinned: false }
          );
          if (!res.saved) {
            failedAutoCacheRef.current.add(`${activeBook.bookId}::${targetCh}`);
          } else {
            await refreshAudioCacheEntries(activeBook.bookId);
          }
        } else {
          failedAutoCacheRef.current.add(`${activeBook.bookId}::${targetCh}`);
        }
      } catch {
        failedAutoCacheRef.current.add(`${activeBook.bookId}::${targetCh}`);
      } finally {
        autoCachingRef.current = false;
      }
    })();
  }, [view, activeBook, chapterIndex, voiceSettings.autoCacheOnWifi, voiceSettings.autoCacheCount, voiceSettings.engine, audioCacheEntries, refreshAudioCacheEntries]);

  const handleAddHighlight = async (text: string, color: string, note: string) => {
    if (!activeBook || !text.trim()) return;
    const hl: HighlightRecord = {
      id: `hl_${Date.now()}`,
      bookId: activeBook.bookId,
      chapterIndex,
      chapterTitle: activeBook.chapters[chapterIndex]?.title || `Chapter ${chapterIndex + 1}`,
      text: text.trim(),
      color,
      note,
      createdAt: Date.now()
    };
    await db.highlights.put(hl);
    setHighlights((prev) => [hl, ...prev]);
    showToast('Highlight saved.', 'success');
  };

  const handleDeleteHighlight = async (id: string) => {
    await db.highlights.delete(id);
    setHighlights((prev) => prev.filter((x) => x.id !== id));
  };

  const handleAddBookmark = async (spreadIdx?: number) => {
    if (!activeBook) return;
    const ch = activeBook.chapters[chapterIndex];
    const bm: BookmarkRecord = {
      id: `bm_${Date.now()}`,
      bookId: activeBook.bookId,
      chapterIndex,
      spreadIndex: spreadIdx,
      chapterTitle: ch?.title || `Chapter ${chapterIndex + 1}`,
      virtualPage: ch?.startPage || chapterIndex + 1,
      createdAt: Date.now()
    };
    await db.bookmarks.put(bm);
    setBookmarks((prev) => [bm, ...prev]);
    showToast('Bookmark saved.', 'success');
  };

  const handleDeleteBookmark = async (id: string) => {
    await db.bookmarks.delete(id);
    setBookmarks((prev) => prev.filter((x) => x.id !== id));
  };

  const handleSearchInBook = async (query: string) => {
    if (!query.trim() || !activeBook) return [];
    const lower = query.toLowerCase();
    const results: Array<{ chapterIndex: number; text: string }> = [];
    const scripts = await db.chapterScripts.where('bookId').equals(activeBook.bookId).toArray();
    for (const sc of scripts) {
      for (const seg of sc.segments) {
        if (seg.text.toLowerCase().includes(lower)) {
          results.push({ chapterIndex: sc.chapterIndex, text: seg.text });
          if (results.length >= 40) return results;
        }
      }
    }
    return results;
  };

  const handleCreateSeries = async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const s: SeriesRecord = { id: `series_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, name: trimmed, createdAt: Date.now() };
    await db.series.put(s);
    setSeriesList((prev) => [...prev, s]);
    showToast(`Series "${trimmed}" created.`, 'success');
    return s;
  };

  const handleRenameSeries = async (id: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    await db.series.update(id, { name: trimmed });
    setSeriesList((prev) => prev.map((s) => (s.id === id ? { ...s, name: trimmed } : s)));
    showToast(`Renamed series to "${trimmed}".`, 'success');
  };

  const handleDeleteSeries = async (id: string) => {
    const target = seriesList.find((s) => s.id === id);
    const affected = books.filter((b) => b.seriesId === id).map((b) => ({ bookId: b.bookId, seriesId: b.seriesId, sectionId: b.sectionId ?? null }));
    await db.series.delete(id);
    setSeriesList((prev) => prev.filter((x) => x.id !== id));
    for (const a of affected) {
      await db.books.update(a.bookId, { seriesId: null, sectionId: null });
    }
    setBooks((prev) => prev.map((b) => (b.seriesId === id ? { ...b, seriesId: null, sectionId: null } : b)));
    showToast(
      target ? `Deleted series "${target.name}".` : 'Series deleted.',
      'info',
      target
        ? {
            label: 'Undo',
            onClick: async () => {
              await db.series.put(target);
              setSeriesList((prev) => (prev.some((x) => x.id === target.id) ? prev : [...prev, target]));
              for (const a of affected) {
                await db.books.update(a.bookId, { seriesId: a.seriesId, sectionId: a.sectionId });
              }
              setBooks((prev) =>
                prev.map((b) => {
                  const found = affected.find((x) => x.bookId === b.bookId);
                  return found ? { ...b, seriesId: found.seriesId, sectionId: found.sectionId } : b;
                })
              );
              showToast(`Restored series "${target.name}".`, 'success');
            }
          }
        : undefined
    );
  };

  const handleAssignBookToSeries = async (
    book: BookRecord,
    seriesId: string | null,
    volNum: number | null
  ) => {
    const prevSeriesId = book.seriesId;
    const prevSectionId = book.sectionId ?? null;
    const prevVol = book.volumeNumber;
    const nextSectionId = seriesId === book.seriesId ? (book.sectionId ?? null) : null;
    const updated = { ...book, seriesId, sectionId: nextSectionId, volumeNumber: volNum };
    await db.books.update(book.bookId, { seriesId, sectionId: nextSectionId, volumeNumber: volNum });
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? updated : b)));
    if (seriesId === null) {
      showToast(`Removed "${book.title}" from series.`, 'info', {
        label: 'Undo',
        onClick: async () => {
          await db.books.update(book.bookId, { seriesId: prevSeriesId, sectionId: prevSectionId, volumeNumber: prevVol });
          setBooks((prev) =>
            prev.map((b) =>
              b.bookId === book.bookId
                ? { ...b, seriesId: prevSeriesId, sectionId: prevSectionId, volumeNumber: prevVol }
                : b
            )
          );
        }
      });
    } else {
      const sName = seriesList.find((s) => s.id === seriesId)?.name;
      showToast(sName ? `Added "${book.title}" to "${sName}".` : 'Series assignment updated.', 'success');
    }
  };

  const handleAddSeriesSection = async (seriesId: string, name: string) => {
    const ser = seriesList.find((s) => s.id === seriesId);
    if (!ser) return;
    const sec: SeriesSection = {
      id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      order: (ser.sections || []).length
    };
    const nextSecs = [...(ser.sections || []), sec];
    await db.series.update(seriesId, { sections: nextSecs });
    setSeriesList((prev) => prev.map((s) => (s.id === seriesId ? { ...s, sections: nextSecs } : s)));
    showToast(`Added section "${sec.name}".`, 'success');
  };

  const handleRenameSeriesSection = async (seriesId: string, sectionId: string, name: string) => {
    const ser = seriesList.find((s) => s.id === seriesId);
    if (!ser) return;
    const nextSecs = (ser.sections || []).map((sc) => (sc.id === sectionId ? { ...sc, name: name.trim() } : sc));
    await db.series.update(seriesId, { sections: nextSecs });
    setSeriesList((prev) => prev.map((s) => (s.id === seriesId ? { ...s, sections: nextSecs } : s)));
  };

  const handleDeleteSeriesSection = async (seriesId: string, sectionId: string) => {
    const ser = seriesList.find((s) => s.id === seriesId);
    if (!ser) return;
    const nextSecs = (ser.sections || []).filter((sc) => sc.id !== sectionId);
    await db.series.update(seriesId, { sections: nextSecs });
    setSeriesList((prev) => prev.map((s) => (s.id === seriesId ? { ...s, sections: nextSecs } : s)));
    const affected = books.filter((b) => b.seriesId === seriesId && b.sectionId === sectionId);
    for (const b of affected) {
      await db.books.update(b.bookId, { sectionId: null });
    }
    setBooks((prev) => prev.map((b) => (b.seriesId === seriesId && b.sectionId === sectionId ? { ...b, sectionId: null } : b)));
    showToast('Section deleted (books moved to Unsectioned).', 'info');
  };

  const handleMoveBookToSection = async (book: BookRecord, sectionId: string | null) => {
    await db.books.update(book.bookId, { sectionId });
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? { ...b, sectionId } : b)));
    showToast(sectionId ? `Moved "${book.title}" to section.` : `Moved "${book.title}" to Unsectioned.`, 'info');
  };

  const handleReorderVolume = async (sourceBook: BookRecord, targetBook: BookRecord) => {
    if (!sourceBook.seriesId || sourceBook.seriesId !== targetBook.seriesId) return;
    const sameSeries = books
      .filter((b) => b.seriesId === sourceBook.seriesId)
      .sort((a, b) => (a.volumeNumber || 999) - (b.volumeNumber || 999));
    const fromIdx = sameSeries.findIndex((b) => b.bookId === sourceBook.bookId);
    const toIdx = sameSeries.findIndex((b) => b.bookId === targetBook.bookId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const nextOrder = [...sameSeries];
    const [moved] = nextOrder.splice(fromIdx, 1);
    nextOrder.splice(toIdx, 0, moved);
    const updates = new Map<string, number>();
    for (let i = 0; i < nextOrder.length; i++) {
      updates.set(nextOrder[i].bookId, i + 1);
      await db.books.update(nextOrder[i].bookId, { volumeNumber: i + 1 });
    }
    setBooks((prev) => prev.map((b) => (updates.has(b.bookId) ? { ...b, volumeNumber: updates.get(b.bookId)! } : b)));
    showToast('Volume order updated.', 'success');
  };

  const handleMergeSeries = async (fromId: string, toId: string, asSection: boolean) => {
    const fromSer = seriesList.find((s) => s.id === fromId);
    const toSer = seriesList.find((s) => s.id === toId);
    if (!fromSer || !toSer || fromId === toId) return;
    const prevAffected = books
      .filter((b) => b.seriesId === fromId)
      .map((b) => ({ bookId: b.bookId, seriesId: b.seriesId, sectionId: b.sectionId ?? null, volumeNumber: b.volumeNumber }));
    const prevToSecs = [...(toSer.sections || [])];
    let targetSecId: string | null = null;
    let nextToSecs = [...prevToSecs];
    if (asSection) {
      targetSecId = `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      nextToSecs = [...nextToSecs, { id: targetSecId, name: fromSer.name, order: nextToSecs.length }];
      await db.series.update(toId, { sections: nextToSecs });
    }
    const baseVol = books.filter((b) => b.seriesId === toId).length;
    for (let i = 0; i < prevAffected.length; i++) {
      await db.books.update(prevAffected[i].bookId, {
        seriesId: toId,
        sectionId: targetSecId,
        volumeNumber: baseVol + i + 1
      });
    }
    await db.series.delete(fromId);
    setSeriesList((prev) =>
      prev.filter((s) => s.id !== fromId).map((s) => (s.id === toId ? { ...s, sections: nextToSecs } : s))
    );
    setBooks((prev) =>
      prev.map((b) => {
        const idx = prevAffected.findIndex((x) => x.bookId === b.bookId);
        return idx >= 0 ? { ...b, seriesId: toId, sectionId: targetSecId, volumeNumber: baseVol + idx + 1 } : b;
      })
    );
    showToast(`Merged "${fromSer.name}" into "${toSer.name}".`, 'success', {
      label: 'Undo',
      onClick: async () => {
        await db.series.put(fromSer);
        await db.series.update(toId, { sections: prevToSecs });
        for (const a of prevAffected) {
          await db.books.update(a.bookId, { seriesId: a.seriesId, sectionId: a.sectionId, volumeNumber: a.volumeNumber });
        }
        setSeriesList((prev) => [
          ...prev.map((s) => (s.id === toId ? { ...s, sections: prevToSecs } : s)),
          fromSer
        ]);
        setBooks((prev) =>
          prev.map((b) => {
            const orig = prevAffected.find((x) => x.bookId === b.bookId);
            return orig ? { ...b, seriesId: orig.seriesId, sectionId: orig.sectionId, volumeNumber: orig.volumeNumber } : b;
          })
        );
        showToast(`Undid merge of "${fromSer.name}".`, 'info');
      }
    });
  };

  const handleAddSeriesToShelf = async (seriesId: string, shelfId: string) => {
    const sh = shelves.find((x) => x.id === shelfId);
    const ser = seriesList.find((x) => x.id === seriesId);
    if (!sh || !ser) return;
    const nextSeriesIds = Array.from(new Set([...(sh.seriesIds || []), seriesId]));
    await db.shelves.update(shelfId, { seriesIds: nextSeriesIds });
    setShelves((prev) => prev.map((x) => (x.id === shelfId ? { ...x, seriesIds: nextSeriesIds } : x)));
    const memberBooks = books.filter((b) => b.seriesId === seriesId);
    for (const b of memberBooks) {
      const nextIds = Array.from(new Set([...(b.shelfIds || []), shelfId]));
      await db.books.update(b.bookId, { shelfIds: nextIds });
    }
    setBooks((prev) =>
      prev.map((b) =>
        b.seriesId === seriesId ? { ...b, shelfIds: Array.from(new Set([...(b.shelfIds || []), shelfId])) } : b
      )
    );
    showToast(`Added series "${ser.name}" to "${sh.name}".`, 'success');
  };

  const handleRemoveSeriesFromShelf = async (seriesId: string, shelfId: string) => {
    const sh = shelves.find((x) => x.id === shelfId);
    const ser = seriesList.find((x) => x.id === seriesId);
    if (!sh || !ser) return;
    const nextSeriesIds = (sh.seriesIds || []).filter((id) => id !== seriesId);
    await db.shelves.update(shelfId, { seriesIds: nextSeriesIds });
    setShelves((prev) => prev.map((x) => (x.id === shelfId ? { ...x, seriesIds: nextSeriesIds } : x)));
    const memberBooks = books.filter((b) => b.seriesId === seriesId);
    for (const b of memberBooks) {
      const nextIds = (b.shelfIds || []).filter((id) => id !== shelfId);
      await db.books.update(b.bookId, { shelfIds: nextIds });
    }
    setBooks((prev) =>
      prev.map((b) =>
        b.seriesId === seriesId ? { ...b, shelfIds: (b.shelfIds || []).filter((id) => id !== shelfId) } : b
      )
    );
    showToast(`Removed series "${ser.name}" from "${sh.name}".`, 'info');
  };

  const handleUpdateBookMeta = async (
    book: BookRecord,
    patch: Partial<Pick<BookRecord, 'title' | 'author' | 'status' | 'coverDataUrl' | 'queuedAt'>>
  ) => {
    const cleanPatch = { ...patch };
    if (patch.coverDataUrl === '') {
      cleanPatch.coverDataUrl = generateCoverSvg(patch.title || book.title, patch.author || book.author);
    }
    await db.books.update(book.bookId, cleanPatch);
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? { ...b, ...cleanPatch } : b)));
    if (activeBookRef.current?.bookId === book.bookId) {
      const next = { ...activeBookRef.current, ...cleanPatch };
      activeBookRef.current = next;
      setActiveBook(next);
    }
    showToast('Book info saved.', 'success');
  };

  const handleToggleQueue = async (book: BookRecord, queued: boolean) => {
    const queuedAt = queued ? Date.now() : null;
    await db.books.update(book.bookId, { queuedAt });
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? { ...b, queuedAt } : b)));
    showToast(queued ? `Added "${book.title}" to Up Next.` : `Removed "${book.title}" from queue.`, 'info');
  };

  const handleToggleSeriesSharedCast = async (enabled: boolean) => {
    const book = activeBookRef.current;
    if (!book?.seriesId) return;
    await db.series.update(book.seriesId, { sharedCast: enabled });
    setSeriesList((prev) => prev.map((s) => (s.id === book.seriesId ? { ...s, sharedCast: enabled } : s)));
    if (enabled) {
      // Sync growing character pool across all volumes in this series (never overwrites existing locked voices!)
      const seriesBooks = books.filter((b) => b.seriesId === book.seriesId);
      const poolByNorm = new Map<string, CharacterRecord>();
      const curChars = await db.characters.where('bookId').equals(book.bookId).toArray();
      for (const c of curChars) poolByNorm.set(c.canonicalName.toLowerCase().trim(), c);
      for (const sb of seriesBooks) {
        if (sb.bookId === book.bookId) continue;
        const sbChars = await db.characters.where('bookId').equals(sb.bookId).toArray();
        for (const c of sbChars) {
          const key = c.canonicalName.toLowerCase().trim();
          if (!poolByNorm.has(key)) poolByNorm.set(key, c);
        }
      }
      const existingKeys = new Set(curChars.map((c) => c.canonicalName.toLowerCase().trim()));
      const additions: CharacterRecord[] = [];
      for (const [key, src] of poolByNorm.entries()) {
        if (!existingKeys.has(key)) {
          additions.push({
            ...src,
            characterId: `${book.bookId}_shared_${src.characterId.split('_').pop()}_${Math.random().toString(36).slice(2, 5)}`,
            bookId: book.bookId
          });
        }
      }
      if (additions.length > 0) {
        await db.characters.bulkPut(additions);
        setCharacters((prev) => [...prev, ...additions]);
      }
      showToast(
        additions.length > 0
          ? `Series cast sync ON (+${additions.length} returning character(s) added).`
          : 'Series cast sync ON (new characters will be shared across volumes).',
        'success'
      );
    } else {
      showToast('Series cast sync turned off.', 'info');
    }
  };

  const handleCreateSeriesFromBooks = async (sourceBook: BookRecord, targetBook: BookRecord): Promise<SeriesRecord | null> => {
    if (sourceBook.bookId === targetBook.bookId) return null;
    const autoName = inferSeriesNameFromPair(targetBook.title, sourceBook.title);
    const s: SeriesRecord = {
      id: `series_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: autoName,
      createdAt: Date.now()
    };
    await db.series.put(s);
    const volTarget = targetBook.volumeNumber ?? inferVolumeNumberFromText(targetBook.title) ?? 1;
    const volSource = sourceBook.volumeNumber ?? inferVolumeNumberFromText(sourceBook.title) ?? 2;
    await db.books.update(targetBook.bookId, { seriesId: s.id, volumeNumber: volTarget });
    await db.books.update(sourceBook.bookId, { seriesId: s.id, volumeNumber: volSource });
    setSeriesList((prev) => [...prev, s]);
    setBooks((prev) =>
      prev.map((b) => {
        if (b.bookId === targetBook.bookId) return { ...b, seriesId: s.id, volumeNumber: volTarget };
        if (b.bookId === sourceBook.bookId) return { ...b, seriesId: s.id, volumeNumber: volSource };
        return b;
      })
    );
    showToast(`Created series "${autoName}" (2 books).`, 'success');
    return s;
  };

  const handleCreateShelf = async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const s: ShelfRecord = { id: `shelf_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, name: trimmed, order: shelves.length };
    await db.shelves.put(s);
    setShelves((prev) => [...prev, s]);
    showToast(`Shelf "${trimmed}" created.`, 'success');
  };

  const handleRenameShelf = async (id: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    await db.shelves.update(id, { name: trimmed });
    setShelves((prev) => prev.map((sh) => (sh.id === id ? { ...sh, name: trimmed } : sh)));
    showToast(`Renamed shelf to "${trimmed}".`, 'success');
  };

  const handleDeleteShelf = async (id: string) => {
    const target = shelves.find((sh) => sh.id === id);
    const affected = books.filter((b) => (b.shelfIds || []).includes(id)).map((b) => ({ bookId: b.bookId, shelfIds: [...(b.shelfIds || [])] }));
    await db.shelves.delete(id);
    setShelves((prev) => prev.filter((sh) => sh.id !== id));
    for (const a of affected) {
      const nextIds = a.shelfIds.filter((sid) => sid !== id);
      await db.books.update(a.bookId, { shelfIds: nextIds });
    }
    setBooks((prev) =>
      prev.map((b) =>
        (b.shelfIds || []).includes(id)
          ? { ...b, shelfIds: (b.shelfIds || []).filter((sid) => sid !== id) }
          : b
      )
    );
    showToast(
      target ? `Deleted shelf "${target.name}".` : 'Shelf deleted.',
      'info',
      target
        ? {
            label: 'Undo',
            onClick: async () => {
              await db.shelves.put(target);
              setShelves((prev) => (prev.some((x) => x.id === target.id) ? prev : [...prev, target]));
              for (const a of affected) {
                await db.books.update(a.bookId, { shelfIds: a.shelfIds });
              }
              setBooks((prev) =>
                prev.map((b) => {
                  const found = affected.find((x) => x.bookId === b.bookId);
                  return found ? { ...b, shelfIds: found.shelfIds } : b;
                })
              );
              showToast(`Restored shelf "${target.name}".`, 'success');
            }
          }
        : undefined
    );
  };

  const handleToggleBookShelf = async (book: BookRecord, shelfId: string, add: boolean) => {
    const cur = book.shelfIds || [];
    const nextIds = add
      ? Array.from(new Set([...cur, shelfId]))
      : cur.filter((sid) => sid !== shelfId);
    await db.books.update(book.bookId, { shelfIds: nextIds });
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? { ...b, shelfIds: nextIds } : b)));
    const shName = shelves.find((s) => s.id === shelfId)?.name;
    if (shName) {
      showToast(
        add ? `Added "${book.title}" to "${shName}".` : `Removed "${book.title}" from "${shName}".`,
        add ? 'success' : 'info',
        !add
          ? {
              label: 'Undo',
              onClick: async () => {
                const restore = Array.from(new Set([...nextIds, shelfId]));
                await db.books.update(book.bookId, { shelfIds: restore });
                setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? { ...b, shelfIds: restore } : b)));
              }
            }
          : undefined
      );
    }
  };

  const handleDeleteBooks = async (bookIds: string[]) => {
    for (const id of bookIds) {
      disposeFoliateHandle(id);
      await deleteBookCompletely(id);
    }
    setBooks((prev) => prev.filter((b) => !bookIds.includes(b.bookId)));
    showToast(`Deleted ${bookIds.length} book(s).`);
  };

  const handleSearchRawEpub = useCallback(
    async (query: string, signal?: AbortSignal, onProgress?: (done: number, total: number) => void) => {
      if (!activeBook || !query.trim()) return [];
      return await searchRawEpubChapters(activeBook, query, { signal, onProgress, maxResults: 60 });
    },
    [activeBook]
  );

  const handleExportBackup = async (
    scope: BackupScope = 'all',
    gzip = false,
    scopedBookId?: string,
    keyPassphrase?: string,
    includeEpubs = false
  ) => {
    let encryptedApiKeys: EncryptedPayload | undefined;
    if (keyPassphrase && keyPassphrase.trim()) {
      try {
        const secretKeys: Record<string, string> = {};
        if (aiSettings.apiKey) secretKeys.apiKey = aiSettings.apiKey;
        if (aiSettings.backupApiKeys) secretKeys.backupApiKeys = aiSettings.backupApiKeys;
        if (voiceSettings.groqTtsApiKey) secretKeys.groqTtsApiKey = voiceSettings.groqTtsApiKey;
        if (Object.keys(secretKeys).length > 0) {
          encryptedApiKeys = await encryptApiKeysJson(secretKeys, keyPassphrase.trim());
        }
      } catch {
        showToast('Could not encrypt API keys — exported backup without keys.', 'error');
      }
    }

    if (scope === 'all' && includeEpubs) {
      showToast('Packing organized library ZIP backup (EPUBs + Series + Shelves)...', 'info');
      const { exportFullLibraryZipBackup } = await import('./utils/backupZip');
      const { blob, epubCount, scriptCount, customChapterCount } = await exportFullLibraryZipBackup({
        scope,
        scopedBookId,
        encryptedApiKeys
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aethercast-full-backup-${Date.now()}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(
        `Exported ZIP backup (${epubCount} EPUB(s)${scriptCount ? ` · ${scriptCount} script bundle(s)` : ''}${customChapterCount ? ` · ${customChapterCount} edited ch.` : ''}${encryptedApiKeys ? ' · encrypted keys' : ''}).`,
        'success'
      );
      return;
    }

    let json = await exportJsonBackupData(scope, scopedBookId);
    if (encryptedApiKeys) {
      const parsed = JSON.parse(json);
      parsed.encryptedApiKeys = encryptedApiKeys;
      json = JSON.stringify(parsed, null, 2);
    }
    const blob = gzip ? await compressStringToGzipBlob(json) : new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const ext = gzip && typeof CompressionStream === 'function' ? 'json.gz' : 'json';
    const prefix = scope === 'all' ? 'aethercast-backup' : `aethercast-${scope}`;
    a.download = `${prefix}-${Date.now()}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(
      `Exported ${scope} backup (${ext.toUpperCase()}${encryptedApiKeys ? ' + encrypted keys' : ''}).`,
      'success'
    );
  };

  const applyConfirmedBundleImport = useCallback(
    async (bundle: AetherBookBundle, targetBook: BookRecord) => {
      // Stop any in-flight rolling batch IMMEDIATELY so its stale workingChars cannot wipe imported characters!
      batchAbortRef.current = true;
      setBatchStatus({ running: false, current: 0, total: 0, message: '' });

      const existingChars = await db.characters.where('bookId').equals(targetBook.bookId).toArray();
      const { characters: mergedChars, keyToCharId, added: charsAdded, updated: charsUpdated } =
        buildCharacterRecordsFromBundle(bundle, targetBook.bookId, existingChars);

      if (mergedChars.length > 0) {
        await db.characters.bulkPut(mergedChars);
        if (activeBookRef.current?.bookId === targetBook.bookId) {
          setCharacters(mergedChars);
        }
      }

      const existingBundle = await loadBookScriptBundle(targetBook.bookId);
      const { merged: storedBundle, chaptersAdded, environmentsAdded } =
        mergeStoredBundle(existingBundle, bundle, targetBook.totalChapters);
      await saveBookScriptBundle(targetBook.bookId, storedBundle);

      // Clear any stale auto-batch/local chapterScripts covered by this bundle so the imported cast/scripts always take effect
      const existingChapterRows = await db.chapterScripts.where('bookId').equals(targetBook.bookId).toArray();
      const staleIds = existingChapterRows
        .filter((row) => {
          const chKey = String(row.chapterIndex);
          const inBundle = !!storedBundle.chapters?.[chKey]?.length || !!storedBundle.narration?.[chKey]?.length;
          return inBundle && row.provider !== 'user-edited' && row.provider !== 'llm-override';
        })
        .map((row) => row.id);
      if (staleIds.length > 0) {
        await db.chapterScripts.bulkDelete(staleIds);
      }

      const existingGloss = await db.glossary.where('bookId').equals(targetBook.bookId).toArray();
      const { entries: newGloss, added: glossAdded } = buildGlossaryFromBundle(bundle, targetBook.bookId, existingGloss);
      if (newGloss.length > 0) {
        await db.glossary.bulkPut(newGloss);
        if (activeBookRef.current?.bookId === targetBook.bookId) {
          setGlossary([...existingGloss, ...newGloss]);
        }
      }

      if (bundle.narrator || bundle.boxFxStyle || bundle.kwangStyle || typeof bundle.recommendedAmbientVolume === 'number') {
        setVoiceSettings((v) => ({
          ...v,
          narratorGeminiVoice: bundle.narrator?.geminiVoice || v.narratorGeminiVoice,
          narratorKokoroVoice: bundle.narrator?.kokoroVoice || v.narratorKokoroVoice,
          narratorPhononVoice: bundle.narrator?.phononVoice || v.narratorPhononVoice,
          narratorOrpheusVoice: bundle.narrator?.orpheusVoice || v.narratorOrpheusVoice,
          boxFxStyle: bundle.boxFxStyle || v.boxFxStyle,
          kwangStyle: bundle.kwangStyle || v.kwangStyle,
          ambientVolume:
            typeof bundle.recommendedAmbientVolume === 'number'
              ? Math.max(0.05, Math.min(0.5, bundle.recommendedAmbientVolume))
              : v.ambientVolume
        }));
      }

      const chKeys = Object.keys(storedBundle.chapters || {}).map((k) => Number(k)).filter((n) => !Number.isNaN(n));
      const maxCh = chKeys.length > 0 ? Math.max(...chKeys) : -1;
      const mergedCharId =
        bundle.narratorMergedCharKey === null
          ? null
          : bundle.narratorMergedCharKey
            ? keyToCharId.get(bundle.narratorMergedCharKey) || `bundle_${bundle.narratorMergedCharKey.toLowerCase()}`
            : targetBook.narratorMergedCharId;
      const updatedBook: BookRecord = {
        ...targetBook,
        povMode: bundle.povMode || targetBook.povMode,
        narratorMergedCharId: mergedCharId,
        highestAnalyzedChapter: Math.max(targetBook.highestAnalyzedChapter ?? -1, Math.min(maxCh, targetBook.totalChapters - 1))
      };
      await db.books.put(updatedBook);
      setBooks((prev) => prev.map((b) => (b.bookId === updatedBook.bookId ? updatedBook : b)));
      if (activeBookRef.current?.bookId === updatedBook.bookId) {
        activeBookRef.current = updatedBook;
        setActiveBook(updatedBook);
        ttsEngineRef.current?.setNarratorMerge(mergedCharId ?? null);

        const curCh = chapterIndexRef.current;
        if (storedBundle.chapterEmotions?.[String(curCh)]) {
          ttsEngineRef.current?.setChapterEmotions(storedBundle.chapterEmotions[String(curCh)]);
        }
        if (storedBundle.chapters?.[String(curCh)]?.length || storedBundle.narration?.[String(curCh)]?.length) {
          const { segments } = await loadAndParseChapter(updatedBook, curCh, blobUrlCacheRef.current, true);
          // Trust context-analyzed bundle speaker tags verbatim (no regex override!)
          const retagged = applyBundleScriptToSegments(segments, storedBundle, curCh, mergedChars);
          const nextEnv =
            (storedBundle.environments?.[String(curCh)] as ResolvedAmbient) || chapterEnvironment;
          await db.chapterScripts.put({
            id: `${updatedBook.bookId}::${curCh}`,
            bookId: updatedBook.bookId,
            chapterIndex: curCh,
            segments: retagged,
            environment: nextEnv,
            analyzedAt: Date.now(),
            provider: 'bundle-imported'
          });
          ttsEngineRef.current?.clearChunkCache();
          setChapterEnvironment(nextEnv);
          setChapterSegments(retagged);
        }
      }

      const parts = [
        `${charsAdded} new / ${charsUpdated} updated chars`,
        chaptersAdded > 0 ? `${chaptersAdded} ch. scripts` : null,
        environmentsAdded > 0 ? `${environmentsAdded} scenes` : null,
        glossAdded > 0 ? `${glossAdded} glossary` : null
      ].filter(Boolean);
      // Re-abort just in case and re-read authoritative DB characters so UI never loses them to a race
      batchAbortRef.current = true;
      if (activeBookRef.current?.bookId === targetBook.bookId) {
        const freshChars = await db.characters.where('bookId').equals(targetBook.bookId).toArray();
        if (freshChars.length > 0) setCharacters(freshChars);
      }
      const spoilerNote =
        voiceSettings.spoilerSafeCast &&
        activeBookRef.current?.bookId === targetBook.bookId &&
        mergedChars.length > 0 &&
        mergedChars.every((c) => c.firstSeenChapter !== undefined && c.firstSeenChapter > chapterIndexRef.current)
          ? ' — turn OFF Spoiler-safe to preview full cast on this page.'
          : '.';
      showToast(`Imported script bundle (${parts.join(' · ')})${spoilerNote}`, 'success');
    },
    [chapterEnvironment, showToast, voiceSettings.spoilerSafeCast]
  );

  const handleImportBundleText = async (rawText: string) => {
    try {
      const parsed = detectAndParseUploadedJson(rawText);
      if (parsed.kind === 'backup') {
        const { restored, checksumOk, scriptsRestored } = await importJsonBackupData(parsed.rawJson, activeBookRef.current?.bookId);
        // Optional encrypted API keys restore (#19)
        let keysRestored = false;
        try {
          const rawObj = JSON.parse(parsed.rawJson);
          if (rawObj?.encryptedApiKeys?.ct) {
            const pass = await new Promise<string | null>((resolve) => {
              setPassphrasePrompt({
                resolve: (val) => {
                  setPassphrasePrompt(null);
                  resolve(val);
                }
              });
            });
            if (pass) {
              const decrypted = await decryptApiKeysJson(rawObj.encryptedApiKeys as EncryptedPayload, pass);
              setAiSettings((s) => ({
                ...s,
                apiKey: decrypted.apiKey || s.apiKey,
                backupApiKeys: decrypted.backupApiKeys || s.backupApiKeys
              }));
              if (decrypted.groqTtsApiKey) {
                setVoiceSettings((v) => ({ ...v, groqTtsApiKey: decrypted.groqTtsApiKey }));
              }
              keysRestored = true;
            }
          }
        } catch {
          showToast('Incorrect passphrase — restored data without API keys.', 'error');
        }
        setSeriesList(await db.series.toArray());
        setShelves(await db.shelves.orderBy('order').toArray());
        const nextBooks = await db.books.toArray();
        setBooks(nextBooks.sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0)));
        if (activeBookRef.current) {
          const refreshed = await db.books.get(activeBookRef.current.bookId);
          if (refreshed) {
            activeBookRef.current = refreshed;
            setActiveBook(refreshed);
            ttsEngineRef.current?.setNarratorMerge(refreshed.narratorMergedCharId ?? null);
          }
          setCharacters(await db.characters.where('bookId').equals(activeBookRef.current.bookId).toArray());
          setGlossary(await db.glossary.where('bookId').equals(activeBookRef.current.bookId).toArray());
          ttsEngineRef.current?.clearChunkCache();
        }
        showToast(
          `Backup restored (${restored} records${scriptsRestored ? ` · ${scriptsRestored} script bundle(s)` : ''} · integrity ${checksumOk ? 'OK' : 'partial'}${keysRestored ? ' · keys restored' : ''}).`,
          'success'
        );
        return;
      }

      const bundle = parsed.bundle;
      let targetBook = activeBookRef.current;
      if (!targetBook && bundle.title) {
        const needle = bundle.title.toLowerCase().replace(/[’‘`]/g, "'").slice(0, 24);
        const allBooks = await db.books.toArray();
        targetBook = allBooks.find((b) => b.title.toLowerCase().replace(/[’‘`]/g, "'").includes(needle)) || null;
      }
      if (!targetBook) {
        showToast('Open the target book first so the cast & chapter scripts can be linked to it.', 'error');
        return;
      }

      // Show Bundle Import Preview & Diff Modal (#11) before applying!
      const existingChars = await db.characters.where('bookId').equals(targetBook.bookId).toArray();
      const diff = previewBundleDiff(bundle, targetBook, existingChars);
      setPendingBundleImport({ bundle, targetBook, diff });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid or corrupted JSON file.', 'error');
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      if (file.name.toLowerCase().endsWith('.zip')) {
        // First check if this is a full AetherCast library backup ZIP (contains backup.json + epubs/)
        const { importFullLibraryZipBackup } = await import('./utils/backupZip');
        const fullRestore = await importFullLibraryZipBackup(file, activeBookRef.current?.bookId);
        if (fullRestore) {
          let keysRestored = false;
          try {
            const rawObj = JSON.parse(fullRestore.rawJson);
            if (rawObj?.encryptedApiKeys?.ct) {
              const pass = await new Promise<string | null>((resolve) => {
                setPassphrasePrompt({
                  resolve: (val) => {
                    setPassphrasePrompt(null);
                    resolve(val);
                  }
                });
              });
              if (pass) {
                const decrypted = await decryptApiKeysJson(rawObj.encryptedApiKeys as EncryptedPayload, pass);
                setAiSettings((s) => ({
                  ...s,
                  apiKey: decrypted.apiKey || s.apiKey,
                  backupApiKeys: decrypted.backupApiKeys || s.backupApiKeys
                }));
                if (decrypted.groqTtsApiKey) {
                  setVoiceSettings((v) => ({ ...v, groqTtsApiKey: decrypted.groqTtsApiKey }));
                }
                keysRestored = true;
              }
            }
          } catch {
            showToast('Incorrect passphrase — restored library without API keys.', 'error');
          }
          setSeriesList(await db.series.toArray());
          setShelves(await db.shelves.orderBy('order').toArray());
          const nextBooks = await db.books.toArray();
          setBooks(nextBooks.sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0)));
          if (activeBookRef.current) {
            const refreshed = await db.books.get(activeBookRef.current.bookId);
            if (refreshed) {
              activeBookRef.current = refreshed;
              setActiveBook(refreshed);
              ttsEngineRef.current?.setNarratorMerge(refreshed.narratorMergedCharId ?? null);
            }
            setCharacters(await db.characters.where('bookId').equals(activeBookRef.current.bookId).toArray());
            setGlossary(await db.glossary.where('bookId').equals(activeBookRef.current.bookId).toArray());
            ttsEngineRef.current?.clearChunkCache();
          }
          showToast(
            `Library restored (${fullRestore.epubsRestored} EPUB(s) · ${fullRestore.restored} records${fullRestore.scriptsRestored ? ` · ${fullRestore.scriptsRestored} script bundle(s)` : ''}${fullRestore.customChaptersRestored ? ` · ${fullRestore.customChaptersRestored} edited ch.` : ''}${keysRestored ? ' · keys restored' : ''}).`,
            'success'
          );
          return;
        }

        // Otherwise fall back to AI-generated multi-part script bundle ZIP merge!
        showToast(`Scanning & merging parts in "${file.name}"...`, 'info');
        const { bundle, partCount, skippedFiles } = await extractAndMergeBundlesFromZip(file);
        const charCount = bundle.characters?.length || 0;
        const chCount = Object.keys(bundle.chapters || {}).length;
        const skipNote = skippedFiles.length > 0 ? ` · ${skippedFiles.length} skipped` : '';
        showToast(
          `Merged ${partCount} part(s) from ZIP (${charCount} chars · ${chCount} ch.${skipNote}) — review to import.`,
          'success'
        );
        await handleImportBundleText(JSON.stringify(bundle));
        return;
      }
      const rawText = await decompressBackupFile(file);
      await handleImportBundleText(rawText);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid or corrupted backup / bundle file.', 'error');
    }
  };

  const getSpeakerInfo = useCallback(
    (speakerId: string) => {
      if (ttsEngineRef.current) return ttsEngineRef.current.getSpeakerInfo(speakerId);
      return {
        name: speakerId === 'SYS' ? 'System' : 'Narrator',
        voiceId: '',
        geminiVoice: 'Charon',
        phononVoice: 'Hugh',
        kokoroVoice: 'am_michael',
        pitch: 1.0,
        speed: 1.0,
        badgeColor: speakerId === 'SYS' ? 'bg-indigo-600' : 'bg-slate-600'
      };
    },
    []
  );

  const handleReaderChapterChange = useCallback((val: number | ((prev: number) => number)) => {
    flushPendingPositionSave();
    setChapterIndex((prev) => {
      const next = typeof val === 'function' ? val(prev) : val;
      // Keep audio playing uninterrupted on narrationChapterIndex so user can browse other chapters freely!
      return next;
    });
  }, [flushPendingPositionSave]);

  const handleUpdateBookPov = useCallback(async (povMode: 'auto' | 'first' | 'third') => {
    const book = activeBookRef.current;
    if (!book) return;
    const topProtag = [...characters].sort((a, b) => (b.lineCount || 0) - (a.lineCount || 0))[0];
    const nextMerge =
      povMode === 'first' ? (book.narratorMergedCharId || topProtag?.characterId || null) :
      povMode === 'third' ? null :
      detectedPov === 'first' ? (topProtag?.characterId || null) : null;
    const updated: BookRecord = { ...book, povMode, narratorMergedCharId: nextMerge };
    await db.books.update(book.bookId, { povMode, narratorMergedCharId: nextMerge });
    activeBookRef.current = updated;
    setActiveBook(updated);
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? updated : b)));
    ttsEngineRef.current?.setNarratorMerge(nextMerge);
    ttsEngineRef.current?.clearChunkCache();
    showToast(`POV set to ${povMode === 'auto' ? `Auto (${detectedPov})` : povMode === 'first' ? '1st Person' : '3rd Person'}.`, 'info');
  }, [characters, detectedPov, showToast]);

  const handleUpdateNarratorMerge = useCallback(async (charId: string | null) => {
    const book = activeBookRef.current;
    if (!book) return;
    const updated: BookRecord = { ...book, narratorMergedCharId: charId };
    await db.books.update(book.bookId, { narratorMergedCharId: charId });
    activeBookRef.current = updated;
    setActiveBook(updated);
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? updated : b)));
    ttsEngineRef.current?.setNarratorMerge(charId);
    ttsEngineRef.current?.clearChunkCache();
    const targetName = charId ? characters.find((c) => c.characterId === charId)?.canonicalName : null;
    showToast(targetName ? `Narrator merged with ${targetName} (fewer Gemini calls!).` : 'Narrator restored to separate voice.', 'success');
  }, [characters, showToast]);

  const handleBackToLibrary = useCallback(async () => {
    handleStopTts(true);
    await flushPendingPositionSave();
    const latest = activeBookRef.current;
    if (latest) {
      setBooks((prev) =>
        prev
          .map((b) => (b.bookId === latest.bookId ? latest : b))
          .sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))
      );
    }
    setView('library');
  }, [handleStopTts, flushPendingPositionSave]);

  const handleOpenSettingsFromReader = useCallback(() => {
    flushPendingPositionSave();
    setPreviousView('reader');
    setView('settings');
  }, [flushPendingPositionSave]);

  const handleOpenShortcuts = useCallback(() => setShortcutsOpen(true), []);

  const handleRunBatchFromReader = useCallback(
    (start: number, count: number, force?: boolean) => {
      if (activeBookRef.current) runBatchAnalysis(activeBookRef.current, start, count, force);
    },
    [runBatchAnalysis]
  );

  const handlePauseBatch = useCallback(() => {
    batchAbortRef.current = true;
  }, []);

  const handleDismissMerge = useCallback((m: PendingMerge) => {
    setPendingMerges((p) => p.filter((x) => !(x.fromId === m.fromId && x.toId === m.toId)));
  }, []);

  const handleSelectAppTheme = useCallback((theme: AppThemeMeta) => {
    setAppSettings((s) => ({
      ...s,
      appTheme: theme.id,
      appSurfaceMode: undefined,
      appAccentColor: undefined
    }));
    setDisplaySettings((d) => {
      if (theme.readerTheme === 'custom') {
        return { ...d, theme: 'custom', customBg: theme.bg, customText: theme.text, customAccent: theme.accent };
      }
      return { ...d, theme: theme.readerTheme, customAccent: theme.accent };
    });
  }, []);

  const handleSelectSurface = useCallback((surface: AppSurfaceMeta) => {
    setAppSettings((s) => ({ ...s, appSurfaceMode: surface.id }));
    setDisplaySettings((d) => {
      if (surface.readerTheme === 'custom') {
        return { ...d, theme: 'custom', customBg: surface.bg, customText: surface.text };
      }
      return { ...d, theme: surface.readerTheme };
    });
  }, []);

  const handleSelectAccent = useCallback((hex: string) => {
    setAppSettings((s) => ({ ...s, appAccentColor: hex }));
    setDisplaySettings((d) => ({ ...d, customAccent: hex }));
  }, []);

  const activeMatchingPreset = activeBook ? findMatchingCastPreset(activeBook) : null;

  return (
    <div
      className="min-h-[100dvh] w-full bg-[var(--bg)] text-[var(--text)] font-sans overflow-x-hidden transition-colors duration-200"
      onDragOver={(e) => {
        // Ignore internal book drag-and-drop so we never show the file import overlay!
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        if (view === 'library') setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setIsDraggingFile(false);
        if (view === 'library') {
          extractEpubFilesFromDataTransfer(e.dataTransfer).then(({ files, paths }) => {
            handleImportFiles(files, paths);
          });
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".epub"
        multiple
        className="hidden"
        onChange={(e) => {
          handleImportFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        accept=".epub"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          handleImportFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {isDraggingFile && (
        <div className="fixed inset-0 z-50 bg-[#F07178]/20 backdrop-blur-sm border-4 border-dashed border-[#F07178] flex items-center justify-center pointer-events-none">
          <div className="bg-[#303030] px-8 py-6 rounded-2xl shadow-2xl text-center">
            <Upload className="w-10 h-10 mx-auto text-[#F07178] mb-2" />
            <p className="font-semibold">Drop DRM-free .epub files to import</p>
          </div>
        </div>
      )}

      {!isOnline && (
        <div className="fixed top-2 left-1/2 -translate-x-1/2 z-[85] px-3 py-1 rounded-full bg-amber-500/90 text-black shadow-lg text-[11px] font-semibold flex items-center gap-1.5 pointer-events-none">
          <WifiOff className="w-3.5 h-3.5" />
          <span>Offline — local books &amp; cached voices ready</span>
        </div>
      )}

      {toast && (
        <div
          className={`fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[90] max-w-[calc(100vw-24px)] px-4 py-2.5 rounded-full ar-surface-elevated text-[var(--text)] text-xs font-medium flex items-center gap-2.5 ${
            toast.action ? '' : 'pointer-events-none'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-[#F07178] flex-shrink-0" />
          ) : (
            <Check className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          )}
          <span className="truncate">{toast.msg}</span>
          {toast.action && (
            <button
              onClick={() => {
                const act = toast.action;
                setToast(null);
                act?.onClick();
              }}
              className="shrink-0 px-2.5 py-0.5 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] font-semibold text-[11px] hover:opacity-90"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}

      {view === 'library' && (
        <LibraryView
          books={books}
          seriesList={seriesList}
          shelves={shelves}
          appSettings={appSettings}
          onSelectAppTheme={handleSelectAppTheme}
          onSelectSurface={handleSelectSurface}
          onSelectAccent={handleSelectAccent}
          loading={!libraryReady}
          onOpenBook={openBook}
          onImportClick={() => fileInputRef.current?.click()}
          onImportFolderClick={() => folderInputRef.current?.click()}
          onOpenSettings={() => {
            setPreviousView('library');
            setView('settings');
          }}
          activeSeriesId={activeSeriesId}
          setActiveSeriesId={setActiveSeriesId}
          activeShelfId={activeShelfId}
          setActiveShelfId={setActiveShelfId}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onCreateSeries={handleCreateSeries}
          onRenameSeries={handleRenameSeries}
          onDeleteSeries={handleDeleteSeries}
          onAssignBookToSeries={handleAssignBookToSeries}
          onCreateSeriesFromBooks={handleCreateSeriesFromBooks}
          onCreateShelf={handleCreateShelf}
          onRenameShelf={handleRenameShelf}
          onDeleteShelf={handleDeleteShelf}
          onToggleBookShelf={handleToggleBookShelf}
          onDeleteBooks={handleDeleteBooks}
          onAddSeriesSection={handleAddSeriesSection}
          onRenameSeriesSection={handleRenameSeriesSection}
          onDeleteSeriesSection={handleDeleteSeriesSection}
          onMoveBookToSection={handleMoveBookToSection}
          onReorderVolume={handleReorderVolume}
          onMergeSeries={handleMergeSeries}
          onAddSeriesToShelf={handleAddSeriesToShelf}
          onRemoveSeriesFromShelf={handleRemoveSeriesFromShelf}
          onUpdateBookMeta={handleUpdateBookMeta}
          onToggleQueue={handleToggleQueue}
          allReadingStats={allReadingStats}
          dailyUsage={dailyUsage}
          readLimitReached={
            (appSettings.dailyReadLimitMin || 0) > 0 &&
            dailyUsage.dateKey === getLocalDateKey() &&
            dailyUsage.readMs >= (appSettings.dailyReadLimitMin || 0) * 60000
          }
          onReadLimitBlocked={() => setLimitModalKind('read')}
          canInstallApp={canInstallPwa}
          onInstallApp={async () => {
            const outcome = await promptPwaInstall();
            if (outcome === 'accepted') {
              showToast('AetherCast installed!', 'success');
            } else if (outcome === 'ios') {
              showToast('Tap Share → Add to Home Screen to install AetherCast.', 'info');
            }
          }}
        />
      )}

      {view === 'reader' && activeBook && (
        <Suspense fallback={<div className="min-h-[100dvh] flex items-center justify-center bg-[var(--bg)] text-xs text-[var(--text-dim)]">Loading reader…</div>}>
        <ReaderView
          activeBook={activeBook}
          chapterIndex={chapterIndex}
          setChapterIndex={handleReaderChapterChange}
          chapterBlocks={chapterBlocks}
          chapterSegments={chapterSegments}
          chapterLoading={chapterLoading}
          characters={characters}
          bookmarks={bookmarks}
          highlights={highlights}
          pendingMerges={pendingMerges}
          displaySettings={displaySettings}
          setDisplaySettings={setDisplaySettings}
          appSettings={appSettings}
          aiSettings={aiSettings}
          voiceSettings={voiceSettings}
          setVoiceSettings={setVoiceSettings}
          activeModelId={activeModelId}
          activeTtsModel={activeTtsModel}
          availableVoices={availableVoices}
          phononVoices={phononVoices}
          geminiTextPool={geminiTextPool}
          setGeminiTextPool={setGeminiTextPool}
          geminiTtsPool={geminiTtsPool}
          scanningModels={scanningModels}
          onScanGeminiModels={scanGeminiModels}
          workerStatus={workerStatus}
          matchingPreset={activeMatchingPreset}
          onApplyPreset={handleApplyPreset}
          onPreviewVoice={handlePreviewVoice}
          batchStatus={batchStatus}
          audioCacheEntries={audioCacheEntries}
          audioDownloadStatus={audioDownloadStatus}
          ttsActive={ttsActive}
          ttsPlaying={ttsPlaying}
          ttsBuffering={ttsBuffering}
          activeSegmentIdx={activeSegmentIdx}
          narrationChapterIndex={narrationChapterIndex}
          narrationSegments={narrationSegments}
          jumpNarrationSignal={jumpNarrationSignal}
          onJumpToNarration={handleJumpToNarration}
          onOpenGuide={() => setOnboardingOpen(true)}
          getSpeakerInfo={getSpeakerInfo}
          onStartTts={handleStartTts}
          onStopTts={handleStopTts}
          onBackToLibrary={handleBackToLibrary}
          onOpenSettings={handleOpenSettingsFromReader}
          onOpenShortcuts={handleOpenShortcuts}
          onSavePosition={handleSavePosition}
          onRunBatch={handleRunBatchFromReader}
          onPauseBatch={handlePauseBatch}
          onDownloadAudioBatch={handleDownloadAudioBatch}
          onCancelAudioDownload={handleCancelAudioDownload}
          onExportChapterWav={handleExportChapterWav}
          onUpdateCharacter={handleUpdateCharacter}
          onMergeCharacters={handleMergeCharacters}
          onDismissMerge={handleDismissMerge}
          onReassignSpeaker={handleReassignSpeaker}
          onAddHighlight={handleAddHighlight}
          onDeleteHighlight={handleDeleteHighlight}
          onAddBookmark={handleAddBookmark}
          onDeleteBookmark={handleDeleteBookmark}
          onSearchInBook={handleSearchInBook}
          onSearchRawEpub={handleSearchRawEpub}
          glossary={glossary}
          onSaveGlossaryEntry={handleSaveGlossaryEntry}
          onDeleteGlossaryEntry={handleDeleteGlossaryEntry}
          onSeedGlossary={handleSeedGlossary}
          customFonts={customFonts}
          readingStats={readingStats}
          chapterEnvironment={chapterEnvironment}
          onAmbientChange={handleAmbientChange}
          sleepTimer={sleepTimer}
          onSetSleepTimer={handleSetSleepTimer}
          onLiveSpeedChange={handleLiveSpeedChange}
          geminiDiag={geminiDiag}
          undoCount={undoStack.length}
          onUndoLastEdit={handleUndoLastEdit}
          onReanalyzeChapterWithAi={handleReanalyzeActiveChapterWithAi}
          onCleanupAudio={handleCleanupAudio}
          onDeleteChapterAudio={handleDeleteSingleChapterAudio}
          onExportPreset={() => handleExportBackup('cast', false, activeBook.bookId)}
          onImportPreset={handleImportBackup}
          onImportBundleText={handleImportBundleText}
          detectedPov={detectedPov}
          onUpdateBookPov={handleUpdateBookPov}
          onUpdateNarratorMerge={handleUpdateNarratorMerge}
          onRewind10={() => ttsEngineRef.current?.rewindSeconds(10)}
          onForward10={() => ttsEngineRef.current?.forwardSeconds(10)}
          nextSeriesVolume={
            activeBook.seriesId
              ? books
                  .filter((b) => b.seriesId === activeBook.seriesId && b.bookId !== activeBook.bookId)
                  .sort((a, b) => (a.volumeNumber || 999) - (b.volumeNumber || 999))
                  .find((b) => (b.volumeNumber || 999) > (activeBook.volumeNumber || 0)) || null
              : null
          }
          onOpenNextVolume={(nextBk) => openBook(nextBk)}
          seriesSharedCast={
            activeBook.seriesId ? !!seriesList.find((s) => s.id === activeBook.seriesId)?.sharedCast : false
          }
          onToggleSeriesSharedCast={handleToggleSeriesSharedCast}
          onShowToast={showToast}
        />
        </Suspense>
      )}

      {view === 'settings' && (
        <Suspense fallback={<div className="min-h-[100dvh] flex items-center justify-center bg-[var(--bg)] text-xs text-[var(--text-dim)]">Loading settings…</div>}>
        <SettingsView
          onBack={() => setView(previousView)}
          initialTab={settingsTab}
          onTabChange={setSettingsTab}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          aiSettings={aiSettings}
          setAiSettings={setAiSettings}
          voiceSettings={voiceSettings}
          setVoiceSettings={setVoiceSettings}
          displaySettings={displaySettings}
          setDisplaySettings={setDisplaySettings}
          appSettings={appSettings}
          setAppSettings={setAppSettings}
          onSelectAppTheme={handleSelectAppTheme}
          onSelectSurface={handleSelectSurface}
          onSelectAccent={handleSelectAccent}
          geminiTextPool={geminiTextPool}
          geminiTtsPool={geminiTtsPool}
          scanningModels={scanningModels}
          onScanGeminiModels={scanGeminiModels}
          workerStatus={workerStatus}
          workerStatuses={workerStatuses}
          cachedLocalModels={cachedLocalModels}
          onPreloadLocalModel={(engine) => ttsEngineRef.current?.preloadLocalModel(engine)}
          onAuditionFx={(fxKind) => ttsEngineRef.current?.auditionFxSample(fxKind)}
          onExportBackup={handleExportBackup}
          onImportBackup={handleImportBackup}
          onImportBundleText={handleImportBundleText}
          activeBook={activeBook}
          readingStats={readingStats}
          customFonts={customFonts}
          onImportFont={handleImportFont}
          onDeleteFont={handleDeleteFont}
          onAudioCacheChanged={() => refreshAudioCacheEntries()}
          isOnline={isOnline}
          onShowToast={showToast}
        />
        </Suspense>
      )}

      {shortcutsOpen && (
        <Suspense fallback={null}>
          <ShortcutsModal
            open={shortcutsOpen}
            onClose={() => setShortcutsOpen(false)}
            context={view}
            onOpenGuide={() => {
              setShortcutsOpen(false);
              setOnboardingOpen(true);
            }}
          />
        </Suspense>
      )}
      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingModal
            open={onboardingOpen}
            onClose={() => setOnboardingOpen(false)}
            onOpenShortcuts={() => setShortcutsOpen(true)}
          />
        </Suspense>
      )}
      {pendingBundleImport && (
        <Suspense fallback={null}>
          <BundleDiffModal
            open={!!pendingBundleImport}
            title={pendingBundleImport?.bundle.title || pendingBundleImport?.targetBook.title}
            diff={pendingBundleImport?.diff || null}
            onCancel={() => setPendingBundleImport(null)}
            onConfirm={async () => {
              const cur = pendingBundleImport;
              setPendingBundleImport(null);
              if (cur) await applyConfirmedBundleImport(cur.bundle, cur.targetBook);
            }}
          />
        </Suspense>
      )}
      {dupPrompt && (
        <Suspense fallback={null}>
          <DuplicateEpubModal
            open={!!dupPrompt}
            incomingTitle={dupPrompt?.incomingTitle || ''}
            incomingChapters={dupPrompt?.incomingChapters || 0}
            existingBook={dupPrompt?.existingBook || null}
            remainingCount={dupPrompt?.remainingCount || 0}
            onChoose={(choice) => dupPrompt?.resolve(choice)}
          />
        </Suspense>
      )}
      {passphrasePrompt && (
        <Suspense fallback={null}>
          <PassphraseModal
            open={!!passphrasePrompt}
            onSubmit={(val) => passphrasePrompt.resolve(val)}
          />
        </Suspense>
      )}
      {limitModalKind && (
        <Suspense fallback={null}>
          <DailyLimitModal
            kind={limitModalKind}
            limitMin={limitModalKind === 'audio' ? (appSettings.dailyAudioLimitMin || 0) : (appSettings.dailyReadLimitMin || 0)}
            onClose={() => setLimitModalKind(null)}
            onOpenSettings={() => {
              setLimitModalKind(null);
              setSettingsTab('storage');
              setPreviousView('library');
              setView('settings');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
