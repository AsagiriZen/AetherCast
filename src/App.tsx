import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Upload, WifiOff } from 'lucide-react';
import type {
  AiSettings,
  AppSettings,
  AudioCacheIndexRecord,
  BookmarkRecord,
  BookRecord,
  ChapterBlock,
  CharacterRecord,
  DisplaySettings,
  HighlightRecord,
  ModelEntry,
  PendingMerge,
  SeriesRecord,
  ShelfRecord,
  TextSegment,
  VoiceSettings,
  WorkerModelStatus
} from './types';
import {
  db,
  deleteBookCompletely,
  exportJsonBackupData,
  importJsonBackupData,
  listBookAudioCache,
  loadChapterAudioFromOpfs,
  saveEpubBinary
} from './db';
import { createDemoSeed, generateCoverSvg } from './data/demoBooks';
import {
  disposeFoliateHandle,
  getRawChapterSource,
  parseChapterToRichBlocks,
  parseEpubWithFoliate,
  registerFoliateHandle
} from './epub/epubEngine';
import { discoverGeminiModels } from './ai/geminiModels';
import {
  buildCompactLlmInput,
  buildSlidingCast,
  callLlmWithFailover,
  reconcileLlmOutput,
  runLocalHeuristicAttribution,
  splitMegaChapterSegments
} from './ai/attribution';
import { autoAssignVoices, rankBrowserVoices } from './audio/audioUtils';
import { FullCastAudioEngine } from './audio/ttsEngine';
import LibraryView from './components/LibraryView';
import ReaderView from './components/ReaderView';
import SettingsView from './components/SettingsView';
import ShortcutsModal from './components/ShortcutsModal';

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
  fontFamily: 'original'
};

const DEFAULT_APP_SETTINGS: AppSettings = {
  tapToTurn: false,
  swipeToSwitchChapter: true,
  volumeKeysTurn: true,
  confirmWebLinks: true,
  disableDrawerSwipe: false,
  keepScreenAwake: false,
  openLastBookOnLaunch: false,
  showSeriesInDrawer: true,
  useBookWidePageIndicator: true,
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
  engine: 'webspeech', // User can pick gemini_tts, phonon, kokoro, edge, webspeech
  edgeProxyUrl: '',
  narratorVoiceId: '',
  narratorGeminiVoice: 'Charon',
  narratorPhononVoice: 'Hugh',
  narratorKokoroVoice: 'am_michael',
  globalRate: 1.0,
  autoPageTurn: true,
  prefetchCount: 3,
  mergeSameSpeaker: true,
  gapMs: 80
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
  const [view, setView] = useState<'library' | 'reader' | 'settings'>('library');
  const [previousView, setPreviousView] = useState<'library' | 'reader'>('library');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'info' | 'success' | 'error' } | null>(null);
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
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() =>
    readStored('aether_voice_v3', DEFAULT_VOICE_SETTINGS)
  );

  // Gemini Live Model Discovery & Failover State
  const [geminiTextPool, setGeminiTextPool] = useState<ModelEntry[]>([]);
  const [geminiTtsPool, setGeminiTtsPool] = useState<ModelEntry[]>([]);
  const [activeModelId, setActiveModelId] = useState('');
  const [activeTtsModel, setActiveTtsModel] = useState('');
  const [scanningModels, setScanningModels] = useState(false);

  // TTS & Worker Status
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [workerStatus, setWorkerStatus] = useState<WorkerModelStatus>({ engine: null, state: 'idle' });
  const [phononVoices, setPhononVoices] = useState<string[]>([]);
  const [ttsActive, setTtsActive] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsBuffering, setTtsBuffering] = useState(false);
  const [activeSegmentIdx, setActiveSegmentIdx] = useState(0);

  // Batch Queue & Offline Audio Download Status
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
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

  const blobUrlCacheRef = useRef<Map<string, string>>(new Map());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const ttsEngineRef = useRef<FullCastAudioEngine | null>(null);
  const activeBookRef = useRef<BookRecord | null>(null);
  const chapterIndexRef = useRef(0);

  activeBookRef.current = activeBook;
  chapterIndexRef.current = chapterIndex;

  const showToast = useCallback((msg: string, type: 'info' | 'success' | 'error' = 'info') => {
    setToast({ msg, type });
    window.setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3200);
  }, []);

  // Persist Preferences
  useEffect(() => { localStorage.setItem('aether_display_v3', JSON.stringify(displaySettings)); }, [displaySettings]);
  useEffect(() => { localStorage.setItem('aether_app_settings_v3', JSON.stringify(appSettings)); }, [appSettings]);
  useEffect(() => { localStorage.setItem('aether_ai_v3', JSON.stringify(aiSettings)); }, [aiSettings]);
  useEffect(() => { localStorage.setItem('aether_voice_v3', JSON.stringify(voiceSettings)); }, [voiceSettings]);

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

  // Global '?' Keyboard Shortcuts guide toggle
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return;
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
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
          const ch = chapterIndexRef.current;
          if (b && ch < b.totalChapters - 1) {
            pendingAutoPlayOnChapterRef.current = true;
            setChapterIndex(ch + 1);
            setActiveSegmentIdx(0);
          } else {
            setTtsPlaying(false);
            setTtsActive(false);
            showToast('Finished reading book aloud.', 'success');
          }
        },
        onPlayingChange: (p) => setTtsPlaying(p),
        onBufferingChange: (buf) => setTtsBuffering(buf),
        onModelStatus: (st) => {
          setWorkerStatus(st);
          if (st.engine === 'phonon' && st.voices && st.voices.length > 0) {
            setPhononVoices(st.voices);
          }
        },
        onToast: showToast,
        onActiveTtsModel: (id) => setActiveTtsModel(id)
      },
      {
        voiceSettings,
        aiSettings,
        geminiTtsPool,
        availableVoices,
        characters
      }
    );
    ttsEngineRef.current = engine;
    return () => {
      engine.destroy();
      ttsEngineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync latest settings/cast into running audio engine
  useEffect(() => {
    ttsEngineRef.current?.updateConfig({
      voiceSettings,
      aiSettings,
      geminiTtsPool,
      availableVoices,
      characters
    });
  }, [voiceSettings, aiSettings, geminiTtsPool, availableVoices, characters]);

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

        if (appSettings.openLastBookOnLaunch && sorted[0]) {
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
  const handleImportFiles = async (fileList: FileList | null) => {
    const files = Array.from(fileList || []).filter((f) => f.name.toLowerCase().endsWith('.epub'));
    if (files.length === 0) {
      showToast('Please select valid .epub files.', 'error');
      return;
    }

    for (const file of files) {
      try {
        showToast(`Importing "${file.name}"...`);
        const bookId = `epub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const { meta, handle } = await parseEpubWithFoliate(bookId, file);
        registerFoliateHandle(bookId, handle);
        const saved = await saveEpubBinary(bookId, file);

        let seriesId: string | null = null;
        if (meta.seriesName) {
          let existing = seriesList.find((s) => s.name.toLowerCase() === meta.seriesName.toLowerCase());
          if (!existing) {
            existing = {
              id: `series_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: meta.seriesName,
              createdAt: Date.now()
            };
            await db.series.put(existing);
            setSeriesList((prev) => [...prev, existing!]);
          }
          seriesId = existing.id;
        }

        const newBook: BookRecord = {
          bookId,
          title: meta.title,
          author: meta.author,
          coverDataUrl: meta.coverDataUrl || generateCoverSvg(meta.title, meta.author),
          isDemo: false,
          seriesId,
          volumeNumber: meta.seriesIndex || null,
          totalChapters: meta.chapters.length,
          totalVirtualPages: meta.totalVirtualPages,
          chapters: meta.chapters,
          currentChapterIndex: 0,
          currentSpreadIndex: 0,
          scrollRatio: 0,
          scrollTop: 0,
          highestAnalyzedChapter: -1,
          status: 'unread',
          shelfIds: [],
          lastReadAt: Date.now(),
          sizeBytes: file.size,
          storageBackend: saved.storage
        };
        await db.books.put(newBook);
        setBooks((prev) => [newBook, ...prev]);
        showToast(`Imported "${meta.title}" (${meta.chapters.length} ch. · ${saved.storage.toUpperCase()})`, 'success');
      } catch (err: any) {
        showToast(`Import failed: ${err?.message || 'Invalid EPUB'}`, 'error');
      }
    }
  };

  // Rolling 10-Chapter Speaker Attribution Engine (1 ch/call, 4.5s pacing, mega-chapter splitting)
  const analyzeSingleChapter = useCallback(
    async (book: BookRecord, chIdx: number, currentChars: CharacterRecord[]) => {
      const { html, chapterPath, loadBlobFn } = await getRawChapterSource(book, chIdx);
      // Do NOT cache images during background attribution!
      const { segments: baseSegs } = await parseChapterToRichBlocks(
        html,
        chapterPath,
        loadBlobFn,
        blobUrlCacheRef.current,
        false
      );
      const hasDialogue = baseSegs.some((s) => s.isDialogue && s.speakerId !== 'SYS');

      let finalSegs = baseSegs;
      let updatedChars = currentChars;
      let newMerges: PendingMerge[] = [];
      let providerUsed = 'local';

      if (hasDialogue && aiSettings.provider !== 'local' && aiSettings.apiKey) {
        try {
          const chunks = splitMegaChapterSegments(baseSegs, 4500);
          let prevCtx: string[] = [];
          if (chIdx > 0) {
            const prevScript = await db.chapterScripts.get(`${book.bookId}::${chIdx - 1}`);
            if (prevScript?.segments) prevCtx = prevScript.segments.slice(-3).map((s) => s.text);
          }

          const outSegs: TextSegment[] = [];
          for (let partIdx = 0; partIdx < chunks.length; partIdx++) {
            const chunk = chunks[partIdx];
            const slidingCast = buildSlidingCast(updatedChars, chIdx, 40);
            const partLabel = chunks.length > 1 ? `Part ${partIdx + 1}/${chunks.length}` : undefined;
            const prompt = buildCompactLlmInput(chunk, prevCtx, slidingCast, chIdx, partLabel);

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
            prevCtx = chunk.slice(-3).map((s) => s.text);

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
        }
      } else {
        const r = runLocalHeuristicAttribution(book.bookId, baseSegs, currentChars, chIdx);
        finalSegs = r.segments;
        updatedChars = r.characters;
        newMerges = r.pendingMerges;
      }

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
        segments: finalSegs,
        analyzedAt: Date.now(),
        provider: providerUsed
      });
      await db.characters.bulkPut(voiced);
      return { segments: finalSegs, characters: voiced, pendingMerges: newMerges };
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

      for (let i = startCh; i <= endCh; i++) {
        if (batchAbortRef.current) break;
        const existing = !force ? await db.chapterScripts.get(`${book.bookId}::${i}`) : null;
        if (!existing) {
          setBatchStatus({
            running: true,
            current: i - startCh + 1,
            total: endCh - startCh + 1,
            message: `Tagging Ch. ${i + 1} / ${endCh + 1}...`
          });
          const res = await analyzeSingleChapter(book, i, workingChars);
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
            if (i === chapterIndexRef.current) setChapterSegments(res.segments);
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
        showToast('Switch to Phonon 31M, Kokoro-82M, Gemini TTS, or Edge Proxy in Settings to save offline audio.', 'error');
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
      let workingChars = await db.characters.where('bookId').equals(book.bookId).toArray();

      for (let i = startCh; i <= endCh; i++) {
        if (controller.signal.aborted) break;
        const step = i - startCh + 1;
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
        showToast(`Saved ${savedCount} chapter(s) for offline listening!`, 'success');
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

  // Open Book
  const openBook = async (book: BookRecord) => {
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
    setActiveSegmentIdx(0);
    setPendingMerges([]);
    setView('reader');

    const [chars, bms, hls, audioList] = await Promise.all([
      db.characters.where('bookId').equals(book.bookId).toArray(),
      db.bookmarks.where('bookId').equals(book.bookId).toArray(),
      db.highlights.where('bookId').equals(book.bookId).toArray(),
      listBookAudioCache(book.bookId)
    ]);
    setCharacters(chars);
    setBookmarks(bms);
    setHighlights(hls);
    setAudioCacheEntries(audioList);
  };

  // Load Active Chapter lazily via foliate-js + Trigger rolling 10-chapter analysis around Ch. 7–8
  useEffect(() => {
    if (view !== 'reader' || !activeBook) return;
    let cancelled = false;

    async function load() {
      setChapterLoading(true);
      try {
        const { html, chapterPath, loadBlobFn } = await getRawChapterSource(activeBook!, chapterIndex);
        if (cancelled) return;
        const { blocks, segments } = await parseChapterToRichBlocks(
          html,
          chapterPath,
          loadBlobFn,
          blobUrlCacheRef.current,
          true
        );
        if (cancelled) return;
        setChapterBlocks(blocks);

        const saved = await db.chapterScripts.get(`${activeBook!.bookId}::${chapterIndex}`);
        const effectiveSegs = saved?.segments || segments;
        setChapterSegments(effectiveSegs);

        // Auto-continue TTS across chapters seamlessly (no setTimeout so background tabs don't stall)
        if (pendingAutoPlayOnChapterRef.current) {
          pendingAutoPlayOnChapterRef.current = false;
          setActiveSegmentIdx(0);
          setTtsActive(true);
          ttsEngineRef.current?.start(activeBook!.bookId, chapterIndex, effectiveSegs, 0);
        }

        const highest = activeBook!.highestAnalyzedChapter ?? -1;
        const bSize = Math.max(1, Math.min(100, aiSettings.batchSize || 10));
        const leadThreshold = Math.min(4, Math.max(2, Math.floor(bSize * 0.3)));
        if (highest < 0) runBatchAnalysis(activeBook!, chapterIndex, bSize);
        else if (chapterIndex >= highest - leadThreshold && highest < activeBook!.totalChapters - 1) {
          runBatchAnalysis(activeBook!, highest + 1, bSize);
        }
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

  // Save Reading Position (both scrollRatio and spreadIndex)
  const handleSavePosition = useCallback(
    async (chIdx: number, scrollTop: number, scrollHeight: number, clientHeight: number, spreadIdx?: number) => {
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
      await db.books.put(updated);
      setActiveBook(updated);
      setBooks((prev) => prev.map((b) => (b.bookId === updated.bookId ? updated : b)));
    },
    []
  );

  // TTS Controls + Media Session API
  const handleStartTts = useCallback(
    (fromIdx = 0) => {
      if (!activeBook || !chapterSegments.length) return;
      setTtsActive(true);
      setActiveSegmentIdx(fromIdx);
      ttsEngineRef.current?.start(activeBook.bookId, chapterIndex, chapterSegments, fromIdx);
    },
    [activeBook, chapterIndex, chapterSegments]
  );

  const handleStopTts = useCallback((closePanel = false) => {
    pendingAutoPlayOnChapterRef.current = false;
    ttsEngineRef.current?.stop(closePanel);
    if (closePanel) setTtsActive(false);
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
  const handleUpdateCharacter = async (charId: string, patch: Partial<CharacterRecord>) => {
    const t = characters.find((c) => c.characterId === charId);
    if (!t) return;
    const u = { ...t, ...patch };
    await db.characters.put(u);
    setCharacters((prev) => prev.map((c) => (c.characterId === charId ? u : c)));
  };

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
    const nextSegs = chapterSegments.map((s) =>
      s.segmentId === segmentId ? { ...s, speakerId: newSpeakerId } : s
    );
    setChapterSegments(nextSegs);
    await db.chapterScripts.put({
      id: `${activeBook.bookId}::${chapterIndex}`,
      bookId: activeBook.bookId,
      chapterIndex,
      segments: nextSegs
    });
    showToast('Speaker updated.', 'success');
  };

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
    const s: SeriesRecord = { id: `series_${Date.now()}`, name, createdAt: Date.now() };
    await db.series.put(s);
    setSeriesList((prev) => [...prev, s]);
    showToast(`Series "${name}" created.`, 'success');
  };

  const handleDeleteSeries = async (id: string) => {
    await db.series.delete(id);
    setSeriesList((prev) => prev.filter((x) => x.id !== id));
    const affected = books.filter((b) => b.seriesId === id);
    for (const b of affected) {
      const updated = { ...b, seriesId: null };
      await db.books.put(updated);
    }
    setBooks((prev) => prev.map((b) => (b.seriesId === id ? { ...b, seriesId: null } : b)));
  };

  const handleAssignBookToSeries = async (
    book: BookRecord,
    seriesId: string | null,
    volNum: number | null
  ) => {
    const updated = { ...book, seriesId, volumeNumber: volNum };
    await db.books.put(updated);
    setBooks((prev) => prev.map((b) => (b.bookId === book.bookId ? updated : b)));
    showToast('Series assignment updated.', 'success');
  };

  const handleCreateShelf = async (name: string) => {
    const s: ShelfRecord = { id: `shelf_${Date.now()}`, name, order: shelves.length };
    await db.shelves.put(s);
    setShelves((prev) => [...prev, s]);
    showToast(`Shelf "${name}" created.`, 'success');
  };

  const handleDeleteBooks = async (bookIds: string[]) => {
    for (const id of bookIds) {
      disposeFoliateHandle(id);
      await deleteBookCompletely(id);
    }
    setBooks((prev) => prev.filter((b) => !bookIds.includes(b.bookId)));
    showToast(`Deleted ${bookIds.length} book(s).`);
  };

  const handleExportBackup = async () => {
    const json = await exportJsonBackupData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aetherread-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('JSON backup exported.', 'success');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const { restored } = await importJsonBackupData(await file.text());
      setSeriesList(await db.series.toArray());
      setShelves(await db.shelves.orderBy('order').toArray());
      const nextBooks = await db.books.toArray();
      setBooks(nextBooks.sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0)));
      showToast(`Backup restored (${restored} records).`, 'success');
    } catch {
      showToast('Invalid backup JSON file.', 'error');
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

  return (
    <div
      className="min-h-screen w-full bg-[#212121] text-[#ECECEC] font-sans"
      onDragOver={(e) => {
        e.preventDefault();
        if (view === 'library') setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        if (view === 'library') handleImportFiles(e.dataTransfer.files);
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
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[90] px-4 py-2 rounded-full bg-[#323232] text-white shadow-xl border border-white/10 text-xs font-medium flex items-center gap-2 pointer-events-none">
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-[#F07178]" />
          ) : (
            <Check className="w-4 h-4 text-emerald-400" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {view === 'library' && (
        <LibraryView
          books={books}
          seriesList={seriesList}
          shelves={shelves}
          appSettings={appSettings}
          loading={!libraryReady}
          onOpenBook={openBook}
          onImportClick={() => fileInputRef.current?.click()}
          onOpenSettings={() => {
            setPreviousView('library');
            setView('settings');
          }}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onCreateSeries={handleCreateSeries}
          onDeleteSeries={handleDeleteSeries}
          onAssignBookToSeries={handleAssignBookToSeries}
          onCreateShelf={handleCreateShelf}
          onDeleteBooks={handleDeleteBooks}
        />
      )}

      {view === 'reader' && activeBook && (
        <ReaderView
          activeBook={activeBook}
          chapterIndex={chapterIndex}
          setChapterIndex={(val) => {
            if (ttsPlaying) {
              pendingAutoPlayOnChapterRef.current = true;
              ttsEngineRef.current?.stop(false, true);
            }
            setChapterIndex(val);
          }}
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
          workerStatus={workerStatus}
          batchStatus={batchStatus}
          audioCacheEntries={audioCacheEntries}
          audioDownloadStatus={audioDownloadStatus}
          ttsActive={ttsActive}
          ttsPlaying={ttsPlaying}
          ttsBuffering={ttsBuffering}
          activeSegmentIdx={activeSegmentIdx}
          getSpeakerInfo={getSpeakerInfo}
          onStartTts={handleStartTts}
          onStopTts={handleStopTts}
          onBackToLibrary={() => {
            handleStopTts(true);
            setView('library');
          }}
          onOpenSettings={() => {
            setPreviousView('reader');
            setView('settings');
          }}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onSavePosition={handleSavePosition}
          onRunBatch={(start, count, force) => runBatchAnalysis(activeBook, start, count, force)}
          onPauseBatch={() => {
            batchAbortRef.current = true;
          }}
          onDownloadAudioBatch={handleDownloadAudioBatch}
          onCancelAudioDownload={handleCancelAudioDownload}
          onExportChapterWav={handleExportChapterWav}
          onUpdateCharacter={handleUpdateCharacter}
          onMergeCharacters={handleMergeCharacters}
          onDismissMerge={(m) =>
            setPendingMerges((p) => p.filter((x) => !(x.fromId === m.fromId && x.toId === m.toId)))
          }
          onReassignSpeaker={handleReassignSpeaker}
          onAddHighlight={handleAddHighlight}
          onDeleteHighlight={handleDeleteHighlight}
          onAddBookmark={handleAddBookmark}
          onDeleteBookmark={handleDeleteBookmark}
          onSearchInBook={handleSearchInBook}
          onShowToast={showToast}
        />
      )}

      {view === 'settings' && (
        <SettingsView
          onBack={() => setView(previousView)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          aiSettings={aiSettings}
          setAiSettings={setAiSettings}
          voiceSettings={voiceSettings}
          setVoiceSettings={setVoiceSettings}
          displaySettings={displaySettings}
          setDisplaySettings={setDisplaySettings}
          appSettings={appSettings}
          setAppSettings={setAppSettings}
          geminiTextPool={geminiTextPool}
          geminiTtsPool={geminiTtsPool}
          scanningModels={scanningModels}
          onScanGeminiModels={scanGeminiModels}
          workerStatus={workerStatus}
          onPreloadLocalModel={(engine) => ttsEngineRef.current?.preloadLocalModel(engine)}
          onExportBackup={handleExportBackup}
          onImportBackup={handleImportBackup}
          onAudioCacheChanged={() => refreshAudioCacheEntries()}
          isOnline={isOnline}
          onShowToast={showToast}
        />
      )}

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} context={view} />
    </div>
  );
}
