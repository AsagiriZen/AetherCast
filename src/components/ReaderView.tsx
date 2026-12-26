import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter, AlignJustify, AlignLeft, ArrowLeft, Bookmark, Check,
  ChevronLeft, ChevronRight, CloudRain, Columns, Copy, Download, Folder,
  Headphones, Highlighter, Keyboard, List, LocateFixed, Maximize2, MessageSquarePlus,
  Minimize2, Moon, MoreHorizontal, Palette, Pause, PenLine, Play, Repeat, RotateCcw, RotateCw, ScrollText, Search, Settings,
  SkipBack, SkipForward, Sparkles, Square, Sun, Trash2, Type, UserPen, Volume2,
  X, ZoomIn, ZoomOut
} from 'lucide-react';
import type {
  AiSettings,
  AmbientSoundscapeId,
  AppSettings,
  AudioCacheIndexRecord,
  BookmarkRecord,
  BookRecord,
  CastPreset,
  ChapterBlock,
  ChapterMeta,
  CharacterRecord,
  CustomFontRecord,
  DisplaySettings,
  FootnoteItem,
  GeminiDiagInfo,
  GlossaryEntry,
  HighlightRecord,
  ModelEntry,
  PendingMerge,
  ReaderFlow,
  ReadingStatsRecord,
  TextSegment,
  VoiceSettings,
  WorkerModelStatus
} from '../types';
import { AMBIENT_OPTIONS, type ResolvedAmbient } from '../audio/ambientEngine';
import { memo } from 'react';
import { type SpeakerVoiceInfo } from '../audio/ttsEngine';
import { exportHighlightsToMarkdown } from '../utils/audiobookExport';
import CastDrawer from './CastDrawer';
import ListenFocusOverlay from './ListenFocusOverlay';

const SPEED_STEPS = [0.5, 0.75, 0.85, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0];

function stepPlaybackSpeed(cur: number, delta: 1 | -1): number {
  if (delta > 0) {
    return SPEED_STEPS.find((s) => s > cur + 0.01) ?? SPEED_STEPS[SPEED_STEPS.length - 1];
  }
  for (let i = SPEED_STEPS.length - 1; i >= 0; i--) {
    if (SPEED_STEPS[i] < cur - 0.01) return SPEED_STEPS[i];
  }
  return SPEED_STEPS[0];
}

function speedIndexOf(cur: number): number {
  let best = 0;
  let bestDist = Infinity;
  SPEED_STEPS.forEach((s, i) => {
    const d = Math.abs(s - cur);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

function formatSpeed(rate: number): string {
  return rate.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface InlineTermMatcher {
  regex: RegExp;
  lookup: Map<string, { kind: 'char'; char: CharacterRecord } | { kind: 'gloss'; gloss: GlossaryEntry }>;
}

interface ReaderViewProps {
  activeBook: BookRecord;
  chapterIndex: number;
  setChapterIndex: (idx: number | ((prev: number) => number)) => void;
  chapterBlocks: ChapterBlock[];
  chapterSegments: TextSegment[];
  chapterLoading: boolean;
  characters: CharacterRecord[];
  bookmarks: BookmarkRecord[];
  highlights: HighlightRecord[];
  pendingMerges: PendingMerge[];
  displaySettings: DisplaySettings;
  setDisplaySettings: (updater: (d: DisplaySettings) => DisplaySettings) => void;
  appSettings: AppSettings;
  aiSettings: AiSettings;
  voiceSettings: VoiceSettings;
  setVoiceSettings: (updater: (v: VoiceSettings) => VoiceSettings) => void;
  activeModelId: string;
  activeTtsModel: string;
  availableVoices: SpeechSynthesisVoice[];
  phononVoices: string[];
  geminiTextPool: ModelEntry[];
  setGeminiTextPool: (updater: ModelEntry[] | ((prev: ModelEntry[]) => ModelEntry[])) => void;
  geminiTtsPool: ModelEntry[];
  scanningModels: boolean;
  onScanGeminiModels: () => void;
  workerStatus: WorkerModelStatus;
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
  ttsActive: boolean;
  ttsPlaying: boolean;
  ttsBuffering: boolean;
  activeSegmentIdx: number;
  narrationChapterIndex?: number;
  narrationSegments?: TextSegment[];
  jumpNarrationSignal?: number;
  onJumpToNarration?: () => void;
  onOpenGuide?: () => void;
  getSpeakerInfo: (speakerId: string) => SpeakerVoiceInfo;
  onStartTts: (fromIdx: number) => void;
  onStopTts: (closePanel?: boolean) => void;
  onBackToLibrary: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onSavePosition: (chIdx: number, scrollTop: number, scrollHeight: number, clientHeight: number, spreadIdx?: number) => void;
  onRunBatch: (startCh: number, count: number, force?: boolean) => void;
  onPauseBatch: () => void;
  onDownloadAudioBatch: (startCh: number, count: number) => void;
  onCancelAudioDownload: () => void;
  onExportChapterWav: (chapterIdx: number) => void;
  onUpdateCharacter: (charId: string, patch: Partial<CharacterRecord>) => void;
  onMergeCharacters: (fromId: string, toId: string) => void;
  onDismissMerge: (m: PendingMerge) => void;
  onReassignSpeaker: (segmentId: string, newSpeakerId: string) => void;
  onAddHighlight: (text: string, color: string, note: string) => void;
  onDeleteHighlight: (id: string) => void;
  onAddBookmark: (spreadIdx?: number) => void;
  onDeleteBookmark: (id: string) => void;
  onSearchInBook: (query: string) => Promise<Array<{ chapterIndex: number; text: string }>>;
  onSearchRawEpub?: (
    query: string,
    signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void
  ) => Promise<Array<{ chapterIndex: number; text: string }>>;
  glossary?: GlossaryEntry[];
  onSaveGlossaryEntry?: (entry: Omit<GlossaryEntry, 'id' | 'bookId'> & { id?: string }) => void;
  onDeleteGlossaryEntry?: (id: string) => void;
  onSeedGlossary?: () => void;
  customFonts?: CustomFontRecord[];
  readingStats?: ReadingStatsRecord | null;
  chapterEnvironment?: ResolvedAmbient;
  onAmbientChange?: (mode: AmbientSoundscapeId, enabled: boolean, volume: number) => void;
  sleepTimer?: number | 'chapter' | null;
  onSetSleepTimer?: (mode: number | 'chapter' | null) => void;
  onRewind10?: () => void;
  onForward10?: () => void;
  loopA?: number | null;
  loopB?: number | null;
  onToggleLoop?: () => void;
  nextSeriesVolume?: BookRecord | null;
  onOpenNextVolume?: (book: BookRecord) => void;
  seriesSharedCast?: boolean;
  onToggleSeriesSharedCast?: (enabled: boolean) => void;
  onLiveSpeedChange?: (rate: number) => void;
  geminiDiag?: GeminiDiagInfo;
  undoCount?: number;
  onUndoLastEdit?: () => void;
  onReanalyzeChapterWithAi?: () => void;
  onCleanupAudio?: (action: 'keep5' | 'unpin_finished' | 'clear_before') => void;
  onDeleteChapterAudio?: (chIdx: number) => void;
  onExportPreset?: () => void;
  onImportPreset?: (file: File) => void;
  onImportBundleText?: (rawText: string) => void;
  detectedPov?: 'first' | 'third';
  onUpdateBookPov?: (pov: 'auto' | 'first' | 'third') => void;
  onUpdateNarratorMerge?: (charId: string | null) => void;
  onShowToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

// Bionic Reading formatter: subtly bolds leading anchor letters of each word
function renderBionicText(text: string) {
  const parts = text.split(/(\s+)/);
  return parts.map((p, i) => {
    if (!p || /^\s+$/.test(p) || p.length <= 2) return p;
    const cut = p.length <= 4 ? 2 : Math.ceil(p.length * 0.45);
    return (
      <span key={i}>
        <strong className="font-semibold">{p.slice(0, cut)}</strong>
        {p.slice(cut)}
      </span>
    );
  });
}

// Safely highlight saved excerpts, or annotate spoiler-safe character names & glossary terms
function renderTextWithHighlights(text: string, chapterHighlights: HighlightRecord[]) {
  if (!chapterHighlights.length || !text) return text;
  const lower = text.toLowerCase();
  const matches: Array<{ start: number; end: number; color: string }> = [];
  for (const hl of chapterHighlights) {
    const q = (hl.text || '').trim().toLowerCase();
    if (q.length < 3) continue;
    const pos = lower.indexOf(q);
    if (pos !== -1) {
      matches.push({ start: pos, end: pos + q.length, color: hl.color });
    }
  }
  if (!matches.length) return text;
  matches.sort((a, b) => a.start - b.start);

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  matches.forEach((m, i) => {
    if (m.start < cursor) return;
    if (m.start > cursor) nodes.push(text.slice(cursor, m.start));
    nodes.push(
      <mark key={i} style={{ backgroundColor: `${m.color}88`, color: 'inherit' }} className="rounded px-0.5">
        {text.slice(m.start, m.end)}
      </mark>
    );
    cursor = m.end;
  });
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function renderAnnotatedText(
  text: string,
  matcher: InlineTermMatcher | null,
  onTermClick: (info: { kind: 'char'; char: CharacterRecord } | { kind: 'gloss'; gloss: GlossaryEntry }, rect: DOMRect) => void
) {
  if (!matcher || !text) return text;
  const nodes: React.ReactNode[] = [];
  matcher.regex.lastIndex = 0;
  let last = 0;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = matcher.regex.exec(text)) !== null && count < 12) {
    if (m[0].length === 0) break;
    const entry = matcher.lookup.get(m[0].toLowerCase());
    if (!entry) continue;
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const matchedText = m[0];
    nodes.push(
      <button
        key={`${m.index}_${count}`}
        type="button"
        data-interactive="true"
        onClick={(e) => {
          if (window.getSelection()?.toString().trim()) return;
          e.stopPropagation();
          onTermClick(entry, e.currentTarget.getBoundingClientRect());
        }}
        className={`inline p-0 m-0 font-inherit text-inherit align-baseline cursor-pointer bg-transparent border-0 border-b border-dotted ${
          entry.kind === 'char'
            ? 'border-current/35 hover:border-current/80'
            : 'border-sky-400/45 hover:border-sky-400'
        }`}
        title={entry.kind === 'char' ? `Who is ${entry.char.canonicalName}?` : `Glossary: ${entry.gloss.pattern}`}
      >
        {matchedText}
      </button>
    );
    last = m.index + matchedText.length;
    count++;
  }
  if (nodes.length === 0) return text;
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

interface IndexedSegment extends TextSegment {
  flatIdx: number;
}

interface ChapterBlockViewProps {
  blk: ChapterBlock;
  segs: IndexedSegment[];
  chapterHighlights: HighlightRecord[];
  isSpreadMode: boolean;
  isLightTheme: boolean;
  ttsActive: boolean;
  activeSegmentIdx: number; // -1 unless this block contains the active segment!
  bionicReading?: boolean;
  ttsFocusDim?: boolean;
  dialogueHighlight?: boolean;
  spreadMaxImgHeight?: number;
  termMatcher: InlineTermMatcher | null;
  onTermClick: (info: { kind: 'char'; char: CharacterRecord } | { kind: 'gloss'; gloss: GlossaryEntry }, rect: DOMRect) => void;
  onImageLoad: () => void;
  onImageClick: (src: string, alt: string) => void;
  onSegmentClick: (seg: IndexedSegment, rect: DOMRect) => void;
  onSegmentDoubleClick: (seg: IndexedSegment) => void;
  onFootnoteClick: (fn: FootnoteItem) => void;
}

const ChapterBlockView = memo(function ChapterBlockView({
  blk,
  segs,
  chapterHighlights,
  isSpreadMode,
  isLightTheme,
  ttsActive,
  activeSegmentIdx,
  bionicReading,
  ttsFocusDim,
  dialogueHighlight,
  spreadMaxImgHeight,
  termMatcher,
  onTermClick,
  onImageLoad,
  onImageClick,
  onSegmentClick,
  onSegmentDoubleClick,
  onFootnoteClick
}: ChapterBlockViewProps) {
  if (blk.type === 'image') {
    return (
      <figure className="my-5 text-center" data-interactive="true">
        <img
          src={blk.src}
          alt={blk.alt}
          loading="lazy"
          decoding="async"
          onLoad={onImageLoad}
          onClick={() => onImageClick(blk.src || '', blk.alt || 'Illustration')}
          style={spreadMaxImgHeight ? { maxHeight: `${spreadMaxImgHeight}px` } : undefined}
          className="max-w-full max-h-[72vh] mx-auto rounded-md shadow-sm cursor-zoom-in object-contain"
        />
      </figure>
    );
  }
  if (blk.type === 'hr') {
    return <hr className="my-6 border-current opacity-20 w-1/3 mx-auto" />;
  }
  if (blk.type === 'heading') {
    return (
      <h2
        className="text-center font-semibold tracking-wide my-3"
        style={{ fontSize: blk.level === 1 || blk.level === 2 ? '1.22em' : '1.02em' }}
      >
        {blk.text}
      </h2>
    );
  }
  if (blk.type === 'blockquote') {
    return (
      <blockquote className="my-3 pl-4 border-l-2 border-current/30 italic opacity-90">
        {renderTextWithHighlights(blk.text || '', chapterHighlights)}
      </blockquote>
    );
  }

  const dimBlock = ttsActive && ttsFocusDim && activeSegmentIdx === -1;
  return (
    <p className={`${isSpreadMode ? 'mb-2 indent-6' : 'mb-3.5 indent-6 scroll-para-cv'} ${dimBlock ? 'opacity-40 transition-opacity duration-200' : 'transition-opacity duration-200'}`}>
      {segs.map((seg) => {
        const isCur = ttsActive && seg.flatIdx === activeSegmentIdx;
        const isBracketBox = seg.speakerId === 'SYS' || /^\[.+\]$/.test(seg.text);
        const isThought = seg.mode === 't';
        return (
          <span
            key={seg.segmentId}
            id={`seg_${seg.segmentId}`}
            data-interactive={ttsActive ? 'true' : undefined}
            onClick={
              ttsActive
                ? (e) => {
                    // Don't interrupt user text selection
                    if (window.getSelection()?.toString().trim()) return;
                    e.stopPropagation();
                    onSegmentClick(seg, e.currentTarget.getBoundingClientRect());
                  }
                : undefined
            }
            onDoubleClick={(e) => {
              e.stopPropagation();
              onSegmentDoubleClick(seg);
            }}
            className={`${
              isBracketBox
                ? isCur
                  ? isLightTheme
                    ? 'system-box block indent-0 my-2.5 p-2.5 rounded-lg font-mono text-[0.86em] border bg-[#5C9CE6]/30 border-[#5C9CE6]/70 ring-1 ring-[#5C9CE6]/40'
                    : 'system-box block indent-0 my-2.5 p-2.5 rounded-lg font-mono text-[0.86em] border bg-[#5C9CE6]/35 border-[#5C9CE6]/80 ring-1 ring-[#5C9CE6]/40'
                  : 'system-box block indent-0 my-2.5 p-2.5 rounded-lg font-mono text-[0.86em] bg-current/5 border border-current/20'
                : isCur
                  ? isLightTheme
                    ? 'bg-[#5C9CE6]/30 rounded-sm box-decoration-clone'
                    : 'bg-[#5C9CE6]/40 rounded-sm box-decoration-clone'
                  : dialogueHighlight && seg.isDialogue
                    ? 'border-l-2 border-[var(--accent)]/60 pl-1.5 bg-[var(--accent)]/[0.06] rounded-r-sm box-decoration-clone'
                    : ''
            } ${isThought ? 'italic' : ''} ${
              ttsActive ? 'cursor-pointer hover:bg-current/5' : ''
            }`}
          >
            {bionicReading && !isBracketBox && chapterHighlights.length === 0
              ? renderBionicText(seg.text)
              : chapterHighlights.length > 0
                ? renderTextWithHighlights(seg.text, chapterHighlights)
                : !isBracketBox
                  ? renderAnnotatedText(seg.text, termMatcher, onTermClick)
                  : seg.text}{' '}
          </span>
        );
      })}
      {blk.footnotes?.map((fn, i) => (
        <button
          key={i}
          data-interactive="true"
          aria-label={`Footnote ${fn.label}`}
          onClick={(e) => {
            e.stopPropagation();
            onFootnoteClick(fn);
          }}
          className="inline-block align-super text-[0.7em] font-bold text-[#4A78C2] hover:underline ml-0.5 px-0.5"
        >
          {fn.label}
        </button>
      ))}
    </p>
  );
});

interface ChapterContentProps {
  chapterBlocks: ChapterBlock[];
  segmentsByBlock: Map<number, IndexedSegment[]>;
  chapterHighlights: HighlightRecord[];
  isSpreadMode: boolean;
  isLightTheme: boolean;
  ttsActive: boolean;
  activeSegmentIdx: number;
  activeBlockIndex: number;
  bionicReading?: boolean;
  ttsFocusDim?: boolean;
  dialogueHighlight?: boolean;
  spreadMaxImgHeight?: number;
  termMatcher: InlineTermMatcher | null;
  onTermClick: (info: { kind: 'char'; char: CharacterRecord } | { kind: 'gloss'; gloss: GlossaryEntry }, rect: DOMRect) => void;
  chapterIndex: number;
  totalChapters: number;
  onPrevChapter: () => void;
  onNextChapter: () => void;
  onImageLoad: () => void;
  onImageClick: (src: string, alt: string) => void;
  onSegmentClick: (seg: IndexedSegment, rect: DOMRect) => void;
  onSegmentDoubleClick: (seg: IndexedSegment) => void;
  onFootnoteClick: (fn: FootnoteItem) => void;
}

const EMPTY_SEGS: IndexedSegment[] = [];

const ChapterContent = memo(function ChapterContent({
  chapterBlocks,
  segmentsByBlock,
  chapterHighlights,
  isSpreadMode,
  isLightTheme,
  ttsActive,
  activeSegmentIdx,
  activeBlockIndex,
  bionicReading,
  ttsFocusDim,
  dialogueHighlight,
  spreadMaxImgHeight,
  termMatcher,
  onTermClick,
  chapterIndex,
  totalChapters,
  onPrevChapter,
  onNextChapter,
  onImageLoad,
  onImageClick,
  onSegmentClick,
  onSegmentDoubleClick,
  onFootnoteClick
}: ChapterContentProps) {
  return (
    <>
      {chapterBlocks.map((blk) => (
        <ChapterBlockView
          key={blk.blockIndex}
          blk={blk}
          segs={segmentsByBlock.get(blk.blockIndex) || EMPTY_SEGS}
          chapterHighlights={chapterHighlights}
          isSpreadMode={isSpreadMode}
          isLightTheme={isLightTheme}
          ttsActive={ttsActive}
          activeSegmentIdx={ttsActive && blk.blockIndex === activeBlockIndex ? activeSegmentIdx : -1}
          bionicReading={bionicReading}
          ttsFocusDim={ttsFocusDim}
          dialogueHighlight={dialogueHighlight}
          spreadMaxImgHeight={spreadMaxImgHeight}
          termMatcher={termMatcher}
          onTermClick={onTermClick}
          onImageLoad={onImageLoad}
          onImageClick={onImageClick}
          onSegmentClick={onSegmentClick}
          onSegmentDoubleClick={onSegmentDoubleClick}
          onFootnoteClick={onFootnoteClick}
        />
      ))}

      {/* Chapter End Navigation */}
      <div
        className="chapter-end-nav mt-10 pt-5 border-t border-current/15 flex items-center justify-between gap-2"
        data-interactive="true"
      >
        <button
          disabled={chapterIndex === 0}
          onClick={onPrevChapter}
          className="px-4 py-2.5 rounded-lg border border-current/20 text-xs disabled:opacity-30 flex items-center gap-1 hover:bg-current/5 active:scale-95"
        >
          <ChevronLeft className="w-4 h-4" /> Prev Ch.
        </button>
        <button
          disabled={chapterIndex >= totalChapters - 1}
          onClick={onNextChapter}
          className="px-4 py-2.5 rounded-lg bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] text-xs disabled:opacity-30 flex items-center gap-1 hover:bg-[var(--chip-hover)] active:scale-95"
        >
          Next Ch. <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </>
  );
});

const TOC_ROW_HEIGHT = 48;

interface VirtualTocListProps {
  chapters: ChapterMeta[];
  activeChapterIndex: number;
  cachedChapterSet: Set<number>;
  onSelectChapter: (idx: number) => void;
  onDeleteChapterAudio?: (chIdx: number) => void;
}

const VirtualTocList = memo(function VirtualTocList({
  chapters,
  activeChapterIndex,
  cachedChapterSet,
  onSelectChapter,
  onDeleteChapterAudio
}: VirtualTocListProps) {
  const [query, setQuery] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(520);
  const containerRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chapters;
    return chapters.filter(
      (c) => c.title.toLowerCase().includes(q) || String(c.index + 1).includes(q)
    );
  }, [chapters, query]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setViewportH(el.clientHeight || 520);
    if (!query.trim()) {
      const pos = filtered.findIndex((c) => c.index === activeChapterIndex);
      if (pos >= 0) {
        const targetTop = Math.max(0, pos * TOC_ROW_HEIGHT - (el.clientHeight || 520) / 2 + TOC_ROW_HEIGHT / 2);
        el.scrollTop = targetTop;
        setScrollTop(targetTop);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalHeight = filtered.length * TOC_ROW_HEIGHT;
  const overscan = 6;
  const startIdx = Math.max(0, Math.floor(scrollTop / TOC_ROW_HEIGHT) - overscan);
  const endIdx = Math.min(filtered.length, Math.ceil((scrollTop + viewportH) / TOC_ROW_HEIGHT) + overscan);
  const slice = filtered.slice(startIdx, endIdx);

  return (
    <div className="flex flex-col h-full min-h-0">
      {chapters.length > 15 && (
        <div className="p-2 border-b border-white/10 flex-shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setScrollTop(0);
                if (containerRef.current) containerRef.current.scrollTop = 0;
              }}
              placeholder={`Jump to chapter (1–${chapters.length})...`}
              aria-label="Filter chapters"
              className="w-full pl-8 pr-2.5 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-xs outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>
      )}
      <div
        ref={containerRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto overscroll-contain relative p-1"
      >
        {filtered.length === 0 ? (
          <p className="text-xs text-white/50 text-center py-8">No matching chapters.</p>
        ) : (
          <div style={{ height: totalHeight, position: 'relative' }}>
            {slice.map((c, offset) => {
              const rowIndex = startIdx + offset;
              const isActive = c.index === activeChapterIndex;
              const isCached = cachedChapterSet.has(c.index);
              return (
                <div
                  key={c.index}
                  style={{
                    position: 'absolute',
                    top: rowIndex * TOC_ROW_HEIGHT,
                    left: 0,
                    right: 0,
                    height: TOC_ROW_HEIGHT
                  }}
                  className={`px-2 rounded-lg text-sm border-b border-white/5 flex items-center justify-between gap-1 ${
                    isActive
                      ? 'text-[#5C9CE6] font-semibold bg-[#5C9CE6]/10'
                      : 'text-white/85 hover:bg-white/5 active:bg-white/10'
                  }`}
                >
                  <button
                    onClick={() => onSelectChapter(c.index)}
                    className="flex-1 min-w-0 text-left truncate py-2 px-1.5"
                  >
                    <span className="truncate">{c.title}</span>
                  </button>
                  {isCached && (
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-mono">
                        WAV
                      </span>
                      {onDeleteChapterAudio && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteChapterAudio(c.index);
                          }}
                          aria-label={`Delete cached WAV for chapter ${c.index + 1}`}
                          className="p-1 text-white/40 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});

export default function ReaderView({
  activeBook,
  chapterIndex,
  setChapterIndex,
  chapterBlocks,
  chapterSegments,
  chapterLoading,
  characters,
  bookmarks,
  highlights,
  pendingMerges,
  displaySettings,
  setDisplaySettings,
  appSettings,
  aiSettings,
  voiceSettings,
  setVoiceSettings,
  activeModelId,
  activeTtsModel,
  availableVoices,
  phononVoices,
  geminiTextPool,
  setGeminiTextPool,
  geminiTtsPool,
  scanningModels,
  onScanGeminiModels,
  workerStatus,
  matchingPreset,
  onApplyPreset,
  onPreviewVoice,
  batchStatus,
  audioCacheEntries,
  audioDownloadStatus,
  ttsActive,
  ttsPlaying,
  ttsBuffering,
  activeSegmentIdx,
  narrationChapterIndex = chapterIndex,
  narrationSegments = [],
  jumpNarrationSignal = 0,
  onJumpToNarration,
  onOpenGuide,
  getSpeakerInfo,
  onStartTts,
  onStopTts,
  onBackToLibrary,
  onOpenSettings,
  onOpenShortcuts,
  onSavePosition,
  onRunBatch,
  onPauseBatch,
  onDownloadAudioBatch,
  onCancelAudioDownload,
  onExportChapterWav,
  onUpdateCharacter,
  onMergeCharacters,
  onDismissMerge,
  onReassignSpeaker,
  onAddHighlight,
  onDeleteHighlight,
  onAddBookmark,
  onDeleteBookmark,
  onSearchInBook,
  onSearchRawEpub,
  glossary = [],
  onSaveGlossaryEntry,
  onDeleteGlossaryEntry,
  onSeedGlossary,
  customFonts = [],
  readingStats,
  chapterEnvironment = 'none',
  onAmbientChange,
  sleepTimer = null,
  onSetSleepTimer,
  onRewind10,
  onForward10,
  loopA = null,
  loopB = null,
  onToggleLoop,
  nextSeriesVolume = null,
  onOpenNextVolume,
  seriesSharedCast = false,
  onToggleSeriesSharedCast,
  onLiveSpeedChange,
  geminiDiag,
  undoCount = 0,
  onUndoLastEdit,
  onReanalyzeChapterWithAi,
  onCleanupAudio,
  onDeleteChapterAudio,
  onExportPreset,
  onImportPreset,
  onImportBundleText,
  detectedPov = 'third',
  onUpdateBookPov,
  onUpdateNarratorMerge,
  onShowToast
}: ReaderViewProps) {
  const [diagOpen, setDiagOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [ambientOpen, setAmbientOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [fixSpeakerOpen, setFixSpeakerOpen] = useState(false);
  const [fixSpeakerFilter, setFixSpeakerFilter] = useState('');
  const [focusOverlayOpen, setFocusOverlayOpen] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [followNarration, setFollowNarration] = useState(true);
  const [termTooltip, setTermTooltip] = useState<{
    info: { kind: 'char'; char: CharacterRecord } | { kind: 'gloss'; gloss: GlossaryEntry };
    x: number;
    y: number;
  } | null>(null);
  const speedPillRef = useRef<HTMLButtonElement>(null);
  const speedPopoverRef = useRef<HTMLDivElement>(null);
  const programmaticScrollRef = useRef(false);
  const [rawSearchProgress, setRawSearchProgress] = useState<{ running: boolean; done: number; total: number }>({ running: false, done: 0, total: 0 });
  const rawSearchAbortRef = useRef<AbortController | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [aaOpen, setAaOpen] = useState(false);
  const [customThemeModalOpen, setCustomThemeModalOpen] = useState(false);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [navDrawerOpen, setNavDrawerOpen] = useState(false);
  const [navTab, setNavTab] = useState<'toc' | 'highlights' | 'bookmarks'>('toc');
  const [castDrawerOpen, setCastDrawerOpen] = useState(false);
  const [inBookSearchOpen, setInBookSearchOpen] = useState(false);
  const [inBookQuery, setInBookQuery] = useState('');
  const [inBookResults, setInBookResults] = useState<Array<{ chapterIndex: number; text: string }>>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [lightboxImg, setLightboxImg] = useState<{ src: string; alt: string; zoom: number } | null>(null);
  const [activeFootnote, setActiveFootnote] = useState<FootnoteItem | null>(null);
  const [selectionPopover, setSelectionPopover] = useState<{ text: string; x: number; y: number } | null>(null);
  const [addingNoteMode, setAddingNoteMode] = useState(false);
  const [highlightNoteDraft, setHighlightNoteDraft] = useState('');
  const [editingSegment, setEditingSegment] = useState<{ segment: IndexedSegment; x: number; y: number } | null>(null);
  const [speakerFilter, setSpeakerFilter] = useState('');
  const [scrubValue, setScrubValue] = useState<number | null>(null);
  const [chapterPct, setChapterPct] = useState<number>(0);
  const [snapSpreadTransition, setSnapSpreadTransition] = useState(false);

  // Viewport size for Auto flow & two-column spread calculation
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const isWideDesktop = viewportWidth >= 1024;
  const effectiveFlow: 'paged' | 'scrolled' =
    displaySettings.flow === 'auto' ? (isWideDesktop ? 'paged' : 'scrolled') : displaySettings.flow;
  const isSpreadMode = effectiveFlow === 'paged';
  const columnCount = isSpreadMode && isWideDesktop ? 2 : 1;

  // Paginated spread measurement state
  const spreadViewportRef = useRef<HTMLDivElement>(null);
  const spreadFrameRef = useRef<HTMLDivElement>(null);
  const spreadArticleRef = useRef<HTMLElement>(null);
  const [spreadMetrics, setSpreadMetrics] = useState({
    frameWidth: 960,
    columnWidth: 440,
    columnGap: 80,
    stepWidth: 1040,
    height: 600
  });
  const [currentSpread, setCurrentSpread] = useState(0);
  const currentSpreadRef = useRef(0);
  currentSpreadRef.current = currentSpread;
  const [totalSpreads, setTotalSpreads] = useState(1);
  const pendingJumpToEndRef = useRef(false);

  // Scroll mode ref & auto-scroll state
  const readerScrollRef = useRef<HTMLElement>(null);
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState(3);
  const autoScrollAccumRef = useRef(0);
  const lastFrameTimeRef = useRef(0);
  const idleTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<any>(null);
  const scrollSaveTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const prevSwipeKeyRef = useRef<string>('');
  const [swipeHint, setSwipeHint] = useState<{ dir: 'next' | 'prev'; label: string } | null>(null);
  const resizeRafRef = useRef<number | null>(null);

  useEffect(() => {
    let raf: number | null = null;
    const onResize = () => {
      if (raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        setViewportWidth((prev) => (prev === window.innerWidth ? prev : window.innerWidth));
      });
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (scrollSaveTimerRef.current !== null) clearTimeout(scrollSaveTimerRef.current);
      if (idleTimerRef.current !== null) clearTimeout(idleTimerRef.current);
      if (resizeRafRef.current !== null) cancelAnimationFrame(resizeRafRef.current);
    };
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Measure Paginated Spread viewport & compute exact pixel-aligned column widths
  const recomputeSpreadLayout = useCallback(() => {
    if (!isSpreadMode || !spreadViewportRef.current) return;
    const rect = spreadViewportRef.current.getBoundingClientRect();
    const availW = Math.max(280, Math.floor(rect.width));
    const availH = Math.max(240, Math.floor(rect.height));

    const sideMargin = isWideDesktop
      ? Math.max(56, Math.min(130, Math.round(availW * (displaySettings.marginPct / 100) + 40)))
      : Math.max(20, Math.round(availW * (displaySettings.marginPct / 100)));
    const maxContentW = isWideDesktop ? Math.min(1260, availW - sideMargin * 2) : availW - sideMargin * 2;
    const columnGap = columnCount === 2 ? (availW >= 1440 ? 96 : 68) : 32;
    const colW =
      columnCount === 2
        ? Math.max(220, Math.floor((maxContentW - columnGap) / 2))
        : Math.max(240, maxContentW);
    const frameWidth = columnCount === 2 ? colW * 2 + columnGap : colW;
    const stepWidth = frameWidth + columnGap;

    setSpreadMetrics((prev) =>
      prev.frameWidth === frameWidth &&
      prev.columnWidth === colW &&
      prev.columnGap === columnGap &&
      prev.stepWidth === stepWidth &&
      prev.height === availH
        ? prev
        : { frameWidth, columnWidth: colW, columnGap, stepWidth, height: availH }
    );
  }, [isSpreadMode, isWideDesktop, columnCount, displaySettings.marginPct]);

  useLayoutEffect(() => {
    recomputeSpreadLayout();
    if (!isSpreadMode || !spreadViewportRef.current) return;
    const ro = new ResizeObserver(() => {
      if (resizeRafRef.current !== null) return;
      resizeRafRef.current = requestAnimationFrame(() => {
        resizeRafRef.current = null;
        recomputeSpreadLayout();
      });
    });
    ro.observe(spreadViewportRef.current);
    return () => {
      ro.disconnect();
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
    };
  }, [isSpreadMode, recomputeSpreadLayout]);

  // Measure totalSpreads whenever content/metrics change
  const recomputeTotalSpreads = useCallback(() => {
    if (!isSpreadMode || !spreadArticleRef.current || chapterLoading) return;
    const sw = spreadArticleRef.current.scrollWidth;
    const pages = Math.max(1, Math.ceil((sw - 4) / spreadMetrics.stepWidth));
    setTotalSpreads(pages);
    if (pendingJumpToEndRef.current) {
      pendingJumpToEndRef.current = false;
      setCurrentSpread(Math.max(0, pages - 1));
    } else {
      setCurrentSpread((cur) => Math.max(0, Math.min(cur, pages - 1)));
    }
  }, [isSpreadMode, spreadMetrics.stepWidth, chapterLoading]);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      recomputeTotalSpreads();
      // Re-measure shortly after for late font/SVG layout settling
      setTimeout(recomputeTotalSpreads, 120);
    });
    return () => cancelAnimationFrame(id);
  }, [recomputeTotalSpreads, chapterBlocks, displaySettings.textSizePct, displaySettings.lineSpacing, displaySettings.fontFamily, displaySettings.textAlign]);

  // Reset or restore spread index without animated slide sweep across pages
  useEffect(() => {
    if (!isSpreadMode) return;
    setSnapSpreadTransition(true);
    if (!pendingJumpToEndRef.current) {
      if (activeBook.currentChapterIndex === chapterIndex && (activeBook.currentSpreadIndex || 0) > 0) {
        setCurrentSpread(activeBook.currentSpreadIndex || 0);
      } else {
        setCurrentSpread(0);
      }
    }
    const raf = requestAnimationFrame(() => setSnapSpreadTransition(false));
    return () => cancelAnimationFrame(raf);
  }, [chapterIndex, activeBook.bookId, isSpreadMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Save spread position whenever user turns pages
  useEffect(() => {
    if (!isSpreadMode || chapterLoading) return;
    const ratio = totalSpreads > 1 ? currentSpread / (totalSpreads - 1) : 0;
    clearTimeout(scrollSaveTimerRef.current ?? undefined);
    scrollSaveTimerRef.current = window.setTimeout(() => {
      onSavePosition(chapterIndex, 0, 100, Math.round(100 - ratio * 100), currentSpread);
    }, 350);
  }, [currentSpread, totalSpreads, isSpreadMode, chapterIndex, chapterLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pause follow-along whenever user switches away from narration chapter; resume on explicit Jump
  useEffect(() => {
    if (ttsActive && chapterIndex !== narrationChapterIndex) {
      setFollowNarration(false);
    }
  }, [chapterIndex, narrationChapterIndex, ttsActive]);

  useEffect(() => {
    if (jumpNarrationSignal > 0) {
      setFollowNarration(true);
    }
  }, [jumpNarrationSignal]);

  // Attach non-passive mouse-wheel listener on speed pill & popover so scrolling adjusts 0.5x–3.0x smoothly
  const rateRef = useRef(voiceSettings.globalRate || 1.0);
  rateRef.current = voiceSettings.globalRate || 1.0;
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const next = stepPlaybackSpeed(rateRef.current, e.deltaY < 0 ? 1 : -1);
      if (onLiveSpeedChange) onLiveSpeedChange(next);
      else setVoiceSettings((v) => ({ ...v, globalRate: next }));
    };
    const pill = speedPillRef.current;
    const pop = speedPopoverRef.current;
    pill?.addEventListener('wheel', onWheel, { passive: false });
    pop?.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      pill?.removeEventListener('wheel', onWheel);
      pop?.removeEventListener('wheel', onWheel);
    };
  }, [ttsActive, speedOpen, onLiveSpeedChange, setVoiceSettings]);

  // AUTO PAGE TURN / FOLLOW-ALONG (ONLY when followNarration is ON and viewing narrationChapterIndex!)
  useEffect(() => {
    if (!ttsActive || !voiceSettings.autoPageTurn || !followNarration || chapterIndex !== narrationChapterIndex) return;
    const seg = chapterSegments[activeSegmentIdx];
    if (!seg) return;
    const el = document.getElementById(`seg_${seg.segmentId}`);
    if (!el) return;

    if (isSpreadMode && spreadArticleRef.current && spreadFrameRef.current) {
      const frameRect = spreadFrameRef.current.getBoundingClientRect();
      const firstBox = el.getClientRects()[0] || el.getBoundingClientRect();
      const matrix = window.getComputedStyle(spreadArticleRef.current).transform;
      let tx = -currentSpreadRef.current * spreadMetrics.stepWidth;
      if (matrix && matrix !== 'none') {
        try {
          tx = new DOMMatrixReadOnly(matrix).m41;
        } catch {
          // Fallback to currentSpreadRef offset
        }
      }
      const untransformedX = firstBox.left - frameRect.left - tx;
      const targetSpread = Math.max(
        0,
        Math.min(totalSpreads - 1, Math.floor(Math.max(0, untransformedX) / spreadMetrics.stepWidth))
      );
      if (targetSpread !== currentSpreadRef.current) {
        setCurrentSpread(targetSpread);
      }
    } else if (!isSpreadMode) {
      programmaticScrollRef.current = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => { programmaticScrollRef.current = false; }, 600);
    }
  }, [activeSegmentIdx, ttsActive, voiceSettings.autoPageTurn, followNarration, chapterIndex, narrationChapterIndex, jumpNarrationSignal, chapterSegments, isSpreadMode, spreadMetrics.stepWidth, totalSpreads]);

  // Turn page / chapter helpers — any manual page turn automatically disables Follow Mode
  const goNextPageOrChapter = useCallback(() => {
    if (ttsActive) setFollowNarration(false);
    if (isSpreadMode) {
      if (currentSpread < totalSpreads - 1) {
        setCurrentSpread((s) => s + 1);
      } else if (chapterIndex < activeBook.totalChapters - 1) {
        pendingJumpToEndRef.current = false;
        setChapterIndex((c) => c + 1);
      } else {
        onShowToast('End of book reached.');
      }
    } else {
      if (chapterIndex < activeBook.totalChapters - 1) {
        setChapterIndex((c) => c + 1);
      }
    }
  }, [ttsActive, isSpreadMode, currentSpread, totalSpreads, chapterIndex, activeBook.totalChapters, setChapterIndex, onShowToast]);

  const goPrevPageOrChapter = useCallback(() => {
    if (ttsActive) setFollowNarration(false);
    if (isSpreadMode) {
      if (currentSpread > 0) {
        setCurrentSpread((s) => s - 1);
      } else if (chapterIndex > 0) {
        pendingJumpToEndRef.current = true;
        setChapterIndex((c) => c - 1);
      } else {
        onShowToast('Already at start of book.');
      }
    } else {
      if (chapterIndex > 0) {
        setChapterIndex((c) => c - 1);
      }
    }
  }, [ttsActive, isSpreadMode, currentSpread, chapterIndex, setChapterIndex, onShowToast]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  // Wake Lock & smooth rAF Auto-Scroll (for Infinite Scroll mode)
  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      // Ignore
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    try {
      if (navigator.wakeLock && !wakeLockRef.current) {
        const sentinel = await navigator.wakeLock.request('screen');
        sentinel.addEventListener?.('release', () => {
          if (wakeLockRef.current === sentinel) wakeLockRef.current = null;
        });
        wakeLockRef.current = sentinel;
      }
    } catch {
      // Ignore
    }
  }, []);

  const shouldHoldWakeLock =
    !!appSettings.keepScreenAwake ||
    (autoScrollActive && !autoScrollPaused && !isSpreadMode && appSettings.keepAwakeDuringAutoScroll !== false);

  useEffect(() => {
    if (shouldHoldWakeLock) requestWakeLock();
    else releaseWakeLock();
  }, [shouldHoldWakeLock, requestWakeLock, releaseWakeLock]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && shouldHoldWakeLock) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      releaseWakeLock();
    };
  }, [shouldHoldWakeLock, requestWakeLock, releaseWakeLock]);

  useEffect(() => {
    if (!autoScrollActive || autoScrollPaused || isSpreadMode) return;
    lastFrameTimeRef.current = performance.now();
    let rafId: number;
    const tick = (now: number) => {
      const dt = Math.min((now - lastFrameTimeRef.current) / 1000, 0.1);
      lastFrameTimeRef.current = now;
      const el = readerScrollRef.current;
      if (el) {
        autoScrollAccumRef.current += (10 + autoScrollSpeed * 15) * dt;
        const step = Math.floor(autoScrollAccumRef.current);
        if (step >= 1) {
          el.scrollTop += step;
          autoScrollAccumRef.current -= step;
        }
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
          if (chapterIndex < activeBook.totalChapters - 1) setChapterIndex((c) => c + 1);
          else setAutoScrollActive(false);
          return;
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [autoScrollActive, autoScrollPaused, autoScrollSpeed, isSpreadMode, chapterIndex, activeBook.totalChapters, setChapterIndex]);

  const handleManualScrollOverride = () => {
    if (ttsActive && !programmaticScrollRef.current) {
      setFollowNarration(false);
    }
    if (!autoScrollActive) return;
    setAutoScrollPaused(true);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => setAutoScrollPaused(false), 2000);
  };

  // Restore scroll position on Infinite Scroll chapter open
  useEffect(() => {
    if (isSpreadMode || chapterLoading) return;
    requestAnimationFrame(() => {
      const el = readerScrollRef.current;
      if (!el) return;
      if (activeBook.currentChapterIndex === chapterIndex && activeBook.scrollRatio > 0) {
        el.scrollTop = Math.round(activeBook.scrollRatio * Math.max(0, el.scrollHeight - el.clientHeight));
      } else {
        el.scrollTop = 0;
      }
    });
  }, [chapterIndex, chapterLoading, isSpreadMode, activeBook.currentChapterIndex, activeBook.scrollRatio]);

  // Track live per-chapter progress (0-100%) for the default chapter progress bar
  useEffect(() => {
    if (isSpreadMode) {
      const pct = totalSpreads <= 1 ? 100 : Math.round((currentSpread / (totalSpreads - 1)) * 100);
      setChapterPct(Math.max(0, Math.min(100, pct)));
      return;
    }
    const el = readerScrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      setChapterPct(max <= 0 ? 100 : Math.max(0, Math.min(100, Math.round((el.scrollTop / max) * 100))));
      if (ttsActive && !programmaticScrollRef.current) {
        setFollowNarration(false);
      }
    };
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [isSpreadMode, currentSpread, totalSpreads, chapterIndex, chapterLoading, ttsActive]);

  const getFirstVisibleSegmentIndex = useCallback((): number => {
    if (!chapterSegments.length) return 0;
    if (isSpreadMode && spreadFrameRef.current) {
      const frameRect = spreadFrameRef.current.getBoundingClientRect();
      for (let i = 0; i < chapterSegments.length; i++) {
        const el = document.getElementById(`seg_${chapterSegments[i].segmentId}`);
        if (!el) continue;
        const r = el.getClientRects()[0] || el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.right > frameRect.left + 8 && r.left < frameRect.right - 8) {
          return i;
        }
      }
      return 0;
    }
    if (readerScrollRef.current) {
      const cRect = readerScrollRef.current.getBoundingClientRect();
      for (let i = 0; i < chapterSegments.length; i++) {
        const el = document.getElementById(`seg_${chapterSegments[i].segmentId}`);
        if (!el) continue;
        const r = el.getClientRects()[0] || el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.bottom > cRect.top + 8 && r.top < cRect.bottom) {
          return i;
        }
      }
    }
    return 0;
  }, [chapterSegments, isSpreadMode]);

  // Full Reader Keyboard Navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setInBookSearchOpen(true);
        return;
      }

      if (e.key === 'Escape') {
        if (focusOverlayOpen) { setFocusOverlayOpen(false); return; }
        if (lightboxImg) { setLightboxImg(null); return; }
        if (customThemeModalOpen) { setCustomThemeModalOpen(false); return; }
        if (inBookSearchOpen) { setInBookSearchOpen(false); return; }
        if (castDrawerOpen) { setCastDrawerOpen(false); return; }
        if (navDrawerOpen) { setNavDrawerOpen(false); return; }
        if (aaOpen) { setAaOpen(false); return; }
        if (ambientOpen) { setAmbientOpen(false); return; }
        if (sleepOpen) { setSleepOpen(false); return; }
        if (speedOpen) { setSpeedOpen(false); return; }
        if (fixSpeakerOpen) { setFixSpeakerOpen(false); return; }
        if (diagOpen) { setDiagOpen(false); return; }
        if (overflowMenuOpen) { setOverflowMenuOpen(false); return; }
        if (termTooltip) { setTermTooltip(null); return; }
        if (editingSegment) { setEditingSegment(null); return; }
        if (selectionPopover) { setSelectionPopover(null); return; }
        if (activeFootnote) { setActiveFootnote(null); return; }
        setChromeVisible((v) => !v);
        return;
      }

      if (inInput) return;

      // Lightbox zoom keys
      if (lightboxImg) {
        if (e.key === '+' || e.key === '=') setLightboxImg((l) => l && { ...l, zoom: Math.min(3, l.zoom + 0.25) });
        else if (e.key === '-') setLightboxImg((l) => l && { ...l, zoom: Math.max(0.5, l.zoom - 0.25) });
        else if (e.key === '0') setLightboxImg((l) => l && { ...l, zoom: 1 });
        return;
      }

      // Drawer tab switching with 1/2/3
      if (navDrawerOpen) {
        if (e.key === '1') setNavTab('toc');
        else if (e.key === '2') setNavTab('highlights');
        else if (e.key === '3') setNavTab('bookmarks');
        else if (e.key === 't' || e.key === 'T') setNavDrawerOpen(false);
        return;
      }

      if (castDrawerOpen) {
        if (e.key === 'c' || e.key === 'C') setCastDrawerOpen(false);
        return;
      }

      if (inBookSearchOpen || customThemeModalOpen) return;

      if (e.key === 'ArrowRight' || e.key === ']') {
        e.preventDefault();
        if (e.shiftKey || e.key === ']') {
          if (chapterIndex < activeBook.totalChapters - 1) setChapterIndex((c) => c + 1);
        } else {
          goNextPageOrChapter();
        }
      } else if (e.key === 'ArrowLeft' || e.key === '[') {
        e.preventDefault();
        if (e.shiftKey || e.key === '[') {
          if (chapterIndex > 0) setChapterIndex((c) => c - 1);
        } else {
          goPrevPageOrChapter();
        }
      } else if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        if (autoScrollActive && !isSpreadMode && e.shiftKey) {
          setAutoScrollSpeed((s) => Math.min(10, s + 1));
        } else if (isSpreadMode) {
          goNextPageOrChapter();
        } else {
          readerScrollRef.current?.scrollBy({ top: 180, behavior: 'smooth' });
        }
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        if (autoScrollActive && !isSpreadMode && e.shiftKey) {
          setAutoScrollSpeed((s) => Math.max(1, s - 1));
        } else if (isSpreadMode) {
          goPrevPageOrChapter();
        } else {
          readerScrollRef.current?.scrollBy({ top: -180, behavior: 'smooth' });
        }
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        if (isSpreadMode) goNextPageOrChapter();
        else readerScrollRef.current?.scrollBy({ top: window.innerHeight * 0.8, behavior: 'smooth' });
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        if (isSpreadMode) goPrevPageOrChapter();
        else readerScrollRef.current?.scrollBy({ top: -window.innerHeight * 0.8, behavior: 'smooth' });
      } else if (e.key === 'Home') {
        e.preventDefault();
        if (isSpreadMode) setCurrentSpread(0);
        else readerScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (e.key === 'End') {
        e.preventDefault();
        if (isSpreadMode) setCurrentSpread(Math.max(0, totalSpreads - 1));
        else if (readerScrollRef.current) {
          readerScrollRef.current.scrollTo({ top: readerScrollRef.current.scrollHeight, behavior: 'smooth' });
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (ttsActive && !e.shiftKey) {
          if (ttsPlaying) onStopTts(false);
          else onStartTts(activeSegmentIdx);
        } else if (autoScrollActive && !isSpreadMode && !e.shiftKey) {
          setAutoScrollPaused((p) => !p);
        } else if (isSpreadMode) {
          if (e.shiftKey) goPrevPageOrChapter();
          else goNextPageOrChapter();
        } else {
          readerScrollRef.current?.scrollBy({
            top: e.shiftKey ? -window.innerHeight * 0.75 : window.innerHeight * 0.75,
            behavior: 'smooth'
          });
        }
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        if (ttsPlaying) onStopTts(false);
        else {
          setFollowNarration(true);
          onStartTts(ttsActive ? (chapterIndex === narrationChapterIndex ? activeSegmentIdx : -1) : getFirstVisibleSegmentIndex());
        }
      } else if (e.key === 'r' || e.key === 'R') {
        if (ttsActive) {
          e.preventDefault();
          setFollowNarration(true);
          onJumpToNarration?.();
        }
      } else if (e.key === 'e' || e.key === 'E') {
        if (ttsActive && chapterIndex === narrationChapterIndex) {
          e.preventDefault();
          setFixSpeakerFilter('');
          setFixSpeakerOpen((v) => !v);
          setAmbientOpen(false);
          setSleepOpen(false);
          setSpeedOpen(false);
          setDiagOpen(false);
        }
      } else if (e.key === 'w' || e.key === 'W') {
        if (ttsActive) {
          e.preventDefault();
          setFocusOverlayOpen((v) => !v);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        const nextEn = !voiceSettings.ambientEnabled;
        onAmbientChange?.(voiceSettings.ambientMode || 'auto', nextEn, voiceSettings.ambientVolume ?? 0.34);
        onShowToast(nextEn ? 'Ambient soundscape ON' : 'Ambient soundscape OFF');
      } else if (e.key === 'q' || e.key === 'Q') {
        e.preventDefault();
        const order: Array<number | 'chapter' | null> = [null, 15, 30, 60, 'chapter'];
        const idx = order.indexOf(sleepTimer);
        onSetSleepTimer?.(order[(idx + 1) % order.length]);
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        if (isSpreadMode) {
          setDisplaySettings((d) => ({ ...d, flow: 'scrolled' }));
          setAutoScrollActive(true);
          setAutoScrollPaused(false);
          onShowToast('Switched to Infinite Scroll with Auto-Scroll.');
        } else {
          setAutoScrollActive((v) => !v);
          setAutoScrollPaused(false);
        }
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        const next: ReaderFlow = isSpreadMode ? 'scrolled' : 'paged';
        setDisplaySettings((d) => ({ ...d, flow: next }));
        onShowToast(next === 'paged' ? 'Book Spread (Paginated)' : 'Infinite Scroll');
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'h' || e.key === 'H') {
        setChromeVisible((v) => !v);
      } else if (e.key === 'd' || e.key === 'D') {
        setChromeVisible(true);
        setAaOpen((v) => !v);
      } else if (e.key === 't' || e.key === 'T') {
        setNavTab('toc');
        setNavDrawerOpen(true);
      } else if (e.key === 'c' || e.key === 'C') {
        setCastDrawerOpen(true);
      } else if (e.key === 'b' || e.key === 'B') {
        onAddBookmark(isSpreadMode ? currentSpread : undefined);
      } else if (e.key === '/') {
        e.preventDefault();
        setInBookSearchOpen(true);
      } else if (e.key === 's' || e.key === 'S') {
        onOpenSettings();
      } else if (e.key === 'g' || e.key === 'G') {
        onBackToLibrary();
      } else if (e.key === '+' || e.key === '=') {
        if (autoScrollActive && !isSpreadMode) setAutoScrollSpeed((s) => Math.min(10, s + 1));
        else if (ttsActive) {
          const next = stepPlaybackSpeed(voiceSettings.globalRate || 1.0, 1);
          if (onLiveSpeedChange) onLiveSpeedChange(next);
          else setVoiceSettings((v) => ({ ...v, globalRate: next }));
        } else setDisplaySettings((d) => ({ ...d, textSizePct: Math.min(180, d.textSizePct + 10) }));
      } else if (e.key === '-' || e.key === '_') {
        if (autoScrollActive && !isSpreadMode) setAutoScrollSpeed((s) => Math.max(1, s - 1));
        else if (ttsActive) {
          const next = stepPlaybackSpeed(voiceSettings.globalRate || 1.0, -1);
          if (onLiveSpeedChange) onLiveSpeedChange(next);
          else setVoiceSettings((v) => ({ ...v, globalRate: next }));
        } else setDisplaySettings((d) => ({ ...d, textSizePct: Math.max(70, d.textSizePct - 10) }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    aaOpen, activeBook.totalChapters, activeFootnote, activeSegmentIdx, ambientOpen, autoScrollActive,
    castDrawerOpen, chapterIndex, currentSpread, customThemeModalOpen, diagOpen, editingSegment,
    fixSpeakerOpen, focusOverlayOpen, getFirstVisibleSegmentIndex, goNextPageOrChapter, goPrevPageOrChapter, inBookSearchOpen, isSpreadMode, lightboxImg,
    narrationChapterIndex, navDrawerOpen, onAddBookmark, onAmbientChange, onBackToLibrary, onJumpToNarration,
    onLiveSpeedChange, onOpenSettings, onSetSleepTimer, onShowToast, onStartTts,
    onStopTts, overflowMenuOpen, selectionPopover, setChapterIndex, setDisplaySettings,
    setVoiceSettings, sleepOpen, sleepTimer, speedOpen, termTooltip, toggleFullscreen, totalSpreads, ttsActive, ttsPlaying,
    voiceSettings.ambientEnabled, voiceSettings.ambientMode, voiceSettings.ambientVolume, voiceSettings.globalRate
  ]);

  // Swipe gestures (angle-locked, ignored inside overlays/controls, zero per-pixel React state churn)
  const overlayOpen =
    navDrawerOpen || castDrawerOpen || aaOpen || customThemeModalOpen || inBookSearchOpen || !!lightboxImg || overflowMenuOpen;

  const handleTouchStart = (e: React.TouchEvent) => {
    handleManualScrollOverride();
    if (!appSettings.swipeToSwitchChapter || overlayOpen || e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, button, a, [role="dialog"], [data-interactive], [data-no-swipe]')) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    prevSwipeKeyRef.current = '';
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    let nextHint: { dir: 'next' | 'prev'; label: string } | null = null;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      if (dx < 0 && (isSpreadMode ? currentSpreadRef.current < totalSpreads - 1 || chapterIndex < activeBook.totalChapters - 1 : chapterIndex < activeBook.totalChapters - 1)) {
        nextHint = {
          dir: 'next',
          label: isSpreadMode && currentSpreadRef.current < totalSpreads - 1 ? 'Next Page →' : `Next: Ch. ${chapterIndex + 2} →`
        };
      } else if (dx > 0 && (isSpreadMode ? currentSpreadRef.current > 0 || chapterIndex > 0 : chapterIndex > 0)) {
        nextHint = {
          dir: 'prev',
          label: isSpreadMode && currentSpreadRef.current > 0 ? '← Prev Page' : `← Prev: Ch. ${chapterIndex}`
        };
      }
    }
    const key = nextHint ? `${nextHint.dir}:${nextHint.label}` : '';
    if (key !== prevSwipeKeyRef.current) {
      prevSwipeKeyRef.current = key;
      setSwipeHint(nextHint);
    }
  };

  const handleTouchEnd = () => {
    if (prevSwipeKeyRef.current.startsWith('next:')) goNextPageOrChapter();
    else if (prevSwipeKeyRef.current.startsWith('prev:')) goPrevPageOrChapter();
    touchStartRef.current = null;
    if (prevSwipeKeyRef.current !== '') {
      prevSwipeKeyRef.current = '';
      setSwipeHint(null);
    }
  };

  // Surface Theme & Light/Dark Chrome Detection (matches screenshot on light themes!)
  const isLightTheme = useMemo(() => {
    if (displaySettings.theme === 'white' || displaySettings.theme === 'sepia') return true;
    if (displaySettings.theme === 'custom') {
      const hex = displaySettings.customBg.replace('#', '');
      if (hex.length === 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return (r * 299 + g * 587 + b * 114) / 1000 > 140;
      }
    }
    return false;
  }, [displaySettings.theme, displaySettings.customBg]);

  const readerSurfaceStyle = useMemo(() => {
    const t = displaySettings.theme;
    if (t === 'white') return { backgroundColor: '#FFFFFF', color: '#1F2328' };
    if (t === 'darkgrey') return { backgroundColor: '#2B2B2B', color: '#E2E2E2' };
    if (t === 'black') return { backgroundColor: '#000000', color: '#C8C8C8' };
    if (t === 'custom') return { backgroundColor: displaySettings.customBg, color: displaySettings.customText };
    return { backgroundColor: '#F4E6C8', color: '#241C14' }; // Warm literary Sepia
  }, [displaySettings]);

  const activeFontFamily =
    displaySettings.fontFamily === 'original'
      ? '"Literata", "Newsreader", Georgia, Cambria, "Times New Roman", serif'
      : displaySettings.fontFamily;

  const chapterHighlights = useMemo(
    () => highlights.filter((h) => h.chapterIndex === chapterIndex),
    [highlights, chapterIndex]
  );

  const cachedChapterSet = useMemo(
    () => new Set(audioCacheEntries.map((e) => e.chapterIndex)),
    [audioCacheEntries]
  );

  const currentChMeta: ChapterMeta | undefined = activeBook.chapters?.[chapterIndex];
  const currentVirtualPage = currentChMeta?.startPage || chapterIndex + 1;
  const totalVirtualPages = activeBook.totalVirtualPages || activeBook.totalChapters || 1;
  const scrubPreviewChapter = useMemo(() => {
    if (scrubValue === null || !activeBook.chapters) return null;
    let found = activeBook.chapters[0];
    for (const c of activeBook.chapters) {
      if (c.startPage <= scrubValue) found = c;
      else break;
    }
    return found;
  }, [scrubValue, activeBook.chapters]);

  // Pre-index segments by blockIndex ONCE per chapter load (replaces O(blocks * segments) render loop!)
  const segmentsByBlock = useMemo(() => {
    const map = new Map<number, IndexedSegment[]>();
    for (let idx = 0; idx < chapterSegments.length; idx++) {
      const s = chapterSegments[idx];
      let arr = map.get(s.blockIndex);
      if (!arr) {
        arr = [];
        map.set(s.blockIndex, arr);
      }
      arr.push({ ...s, flatIdx: idx });
    }
    return map;
  }, [chapterSegments]);

  const activeBlockIndex = ttsActive ? (chapterSegments[activeSegmentIdx]?.blockIndex ?? -1) : -1;
  const spreadMaxImgHeight = isSpreadMode ? Math.max(180, spreadMetrics.height - 90) : undefined;

  const handlePrevChapter = useCallback(() => {
    setChapterIndex((c) => Math.max(0, c - 1));
  }, [setChapterIndex]);

  const handleNextChapter = useCallback(() => {
    setChapterIndex((c) => Math.min(activeBook.totalChapters - 1, c + 1));
  }, [setChapterIndex, activeBook.totalChapters]);

  const handleImageClick = useCallback((src: string, alt: string) => {
    setLightboxImg({ src, alt, zoom: 1 });
  }, []);

  const handleSegmentClick = useCallback((seg: IndexedSegment, r: DOMRect) => {
    setSpeakerFilter('');
    setEditingSegment({
      segment: seg,
      x: Math.min(window.innerWidth - 236, Math.max(12, r.left)),
      y: Math.min(window.innerHeight - 280, Math.max(56, r.bottom + 6))
    });
  }, []);

  const handleSegmentDoubleClick = useCallback(
    (seg: IndexedSegment) => {
      setFollowNarration(true);
      onStartTts(seg.flatIdx);
    },
    [onStartTts]
  );

  const handleFootnoteClick = useCallback((fn: FootnoteItem) => {
    setActiveFootnote(fn);
  }, []);

  const handleTermClick = useCallback(
    (
      info: { kind: 'char'; char: CharacterRecord } | { kind: 'gloss'; gloss: GlossaryEntry },
      rect: DOMRect
    ) => {
      setTermTooltip({
        info,
        x: Math.min(window.innerWidth - 268, Math.max(12, rect.left)),
        y: Math.min(window.innerHeight - 210, Math.max(56, rect.bottom + 8))
      });
    },
    []
  );

  // Single-pass spoiler-safe character name + glossary matcher (#9 & #15)
  const termMatcher = useMemo<InlineTermMatcher | null>(() => {
    const lookup = new Map<string, { kind: 'char'; char: CharacterRecord } | { kind: 'gloss'; gloss: GlossaryEntry }>();
    const patterns: string[] = [];
    for (const g of glossary) {
      if (!g.enabled || g.isRegex || !g.pattern || g.pattern.trim().length < 2) continue;
      const key = g.pattern.trim().toLowerCase();
      if (!lookup.has(key)) {
        lookup.set(key, { kind: 'gloss', gloss: g });
        patterns.push(escapeRegExp(g.pattern.trim()));
      }
    }
    const safeChars = [...characters]
      .filter((c) => (c.firstSeenChapter === undefined || c.firstSeenChapter <= chapterIndex) && c.canonicalName.trim().length >= 3)
      .sort((a, b) => (b.lineCount || 0) - (a.lineCount || 0))
      .slice(0, 45);
    for (const c of safeChars) {
      const name = c.canonicalName.trim();
      const key = name.toLowerCase();
      if (!lookup.has(key)) {
        lookup.set(key, { kind: 'char', char: c });
        patterns.push(escapeRegExp(name));
      }
    }
    if (patterns.length === 0) return null;
    patterns.sort((a, b) => b.length - a.length);
    try {
      return { regex: new RegExp(`\\b(?:${patterns.join('|')})\\b`, 'gi'), lookup };
    } catch {
      return null;
    }
  }, [characters, chapterIndex, glossary]);

  const chapterContentEl = (
    <ChapterContent
      chapterBlocks={chapterBlocks}
      segmentsByBlock={segmentsByBlock}
      chapterHighlights={chapterHighlights}
      isSpreadMode={isSpreadMode}
      isLightTheme={isLightTheme}
      ttsActive={ttsActive && chapterIndex === narrationChapterIndex}
      activeSegmentIdx={ttsActive && chapterIndex === narrationChapterIndex ? activeSegmentIdx : -1}
      activeBlockIndex={ttsActive && chapterIndex === narrationChapterIndex ? activeBlockIndex : -1}
      bionicReading={displaySettings.bionicReading}
      ttsFocusDim={displaySettings.ttsFocusDim}
      dialogueHighlight={displaySettings.dialogueHighlight}
      spreadMaxImgHeight={spreadMaxImgHeight}
      termMatcher={termMatcher}
      onTermClick={handleTermClick}
      chapterIndex={chapterIndex}
      totalChapters={activeBook.totalChapters}
      onPrevChapter={handlePrevChapter}
      onNextChapter={handleNextChapter}
      onImageLoad={recomputeTotalSpreads}
      onImageClick={handleImageClick}
      onSegmentClick={handleSegmentClick}
      onSegmentDoubleClick={handleSegmentDoubleClick}
      onFootnoteClick={handleFootnoteClick}
    />
  );

  // Header icon button helper (opaque solid surface in scroll mode so text never bleeds behind chrome)
  const headerClass = isSpreadMode
    ? isLightTheme
      ? 'bg-inherit text-[#4B5563]'
      : 'bg-inherit text-[#D4D4D4]'
    : 'bg-[var(--bg)] border-b border-[var(--border)] text-[var(--text)]';

  // Dismiss highlight toolbar whenever the browser selection collapses or page/chapter changes
  useEffect(() => {
    const onSelectionChange = () => {
      if (addingNoteMode) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setSelectionPopover(null);
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [addingNoteMode]);

  useEffect(() => {
    setSelectionPopover(null);
    setAddingNoteMode(false);
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) sel.removeAllRanges();
  }, [chapterIndex, currentSpread, isSpreadMode]);

  const handleTextMouseUp = (e: React.MouseEvent) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('header, footer, [data-no-swipe], [data-interactive], button, input, textarea, select')) {
      return;
    }
    // Defer 1 frame so simple clicks finalize/clear any previous selection before we measure it
    requestAnimationFrame(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        if (!addingNoteMode) setSelectionPopover(null);
        return;
      }
      const txt = sel.toString().trim();
      if (!txt || txt.length <= 2) {
        if (!addingNoteMode) setSelectionPopover(null);
        return;
      }
      const toEl = (n: Node | null) => (n?.nodeType === 1 ? n : n?.parentElement) as HTMLElement | null;
      const anchorEl = toEl(sel.anchorNode);
      const focusEl = toEl(sel.focusNode);
      if (
        anchorEl?.closest('header, footer, [data-no-swipe], [data-interactive], button, input, textarea, select') ||
        focusEl?.closest('header, footer, [data-no-swipe], [data-interactive], button, input, textarea, select')
      ) {
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      // Ignore degenerate (0,0,0,0) or offscreen ranges so the bar never sticks at the top-left corner!
      if (
        rect.width < 4 ||
        rect.height < 4 ||
        rect.bottom < 0 ||
        rect.top > window.innerHeight ||
        rect.right < 0 ||
        rect.left > window.innerWidth
      ) {
        setSelectionPopover(null);
        return;
      }
      setSelectionPopover({
        text: txt,
        x: Math.min(window.innerWidth - 230, Math.max(12, rect.left)),
        y: Math.max(60, rect.top - 52)
      });
    });
  };

  const handleSurfaceClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-interactive]')) return;
    if (window.getSelection()?.toString().trim()) return;
    setEditingSegment(null);
    setTermTooltip(null);
    setSelectionPopover(null);
    setActiveFootnote(null);
    setAaOpen(false);
    setAmbientOpen(false);
    setSleepOpen(false);
    setSpeedOpen(false);
    setFixSpeakerOpen(false);
    setDiagOpen(false);
    setOverflowMenuOpen(false);

    if (appSettings.tapToTurn) {
      const w = window.innerWidth;
      if (e.clientX < w * 0.2) {
        goPrevPageOrChapter();
        return;
      }
      if (e.clientX > w * 0.8) {
        goNextPageOrChapter();
        return;
      }
    }
    setChromeVisible((v) => !v);
  };

  const spreadPageLabel =
    columnCount === 2
      ? `pp. ${currentSpread * 2 + 1}–${Math.min(totalSpreads * 2, currentSpread * 2 + 2)} of ${totalSpreads * 2}`
      : `${currentSpread + 1} / ${totalSpreads}`;

  return (
    <div
      className={`h-[100dvh] w-full flex flex-col relative overflow-hidden ${isLightTheme ? 'reader-light' : ''}`}
      style={readerSurfaceStyle}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        touchStartRef.current = null;
        if (prevSwipeKeyRef.current !== '') {
          prevSwipeKeyRef.current = '';
          setSwipeHint(null);
        }
      }}
    >
      {/* Brightness Dimmer Overlay */}
      {displaySettings.brightness < 100 && (
        <div
          className="fixed inset-0 pointer-events-none z-20 bg-black"
          style={{ opacity: (100 - displaySettings.brightness) / 130 }}
        />
      )}

      {/* Swipe Edge Badge */}
      {swipeHint && (
        <div
          className={`fixed top-1/2 -translate-y-1/2 z-40 px-4 py-2 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text)] text-xs font-medium shadow-xl ${
            swipeHint.dir === 'next' ? 'right-4' : 'left-4'
          }`}
        >
          {swipeHint.label}
        </div>
      )}

      {/* Top Bar — Minimal single row in Spread mode, Material bar in Infinite Scroll */}
      <header
        className={`select-none fixed top-0 inset-x-0 z-30 pt-[env(safe-area-inset-top)] min-h-[3rem] sm:min-h-[3.25rem] px-2.5 sm:px-4 flex items-center justify-between gap-2 transition-transform duration-200 will-change-transform ${headerClass} ${
          chromeVisible ? 'translate-y-0' : '-translate-y-full pointer-events-none'
        }`}
        style={isSpreadMode ? { backgroundColor: readerSurfaceStyle.backgroundColor } : undefined}
      >
        {/* Left Group: TOC, Search, Aa */}
        <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
          {!isSpreadMode && (
            <button
              onClick={onBackToLibrary}
              aria-label="Back to library"
              title="Library (G)"
              className="p-2 rounded-full hover:bg-current/10"
            >
              <ArrowLeft className="w-[18px] h-[18px]" />
            </button>
          )}
          <button
            onClick={() => {
              setNavTab('toc');
              setNavDrawerOpen(true);
            }}
            aria-label="Table of contents"
            title="TOC & Bookmarks (T)"
            className="p-2 rounded-full hover:bg-current/10"
          >
            <List className="w-[18px] h-[18px]" />
          </button>
          <button
            onClick={() => setAaOpen((v) => !v)}
            aria-label="Display and layout settings"
            title="Display Settings (D)"
            className={`px-2 py-1 rounded-full text-sm font-serif font-bold hover:bg-current/10 ${
              aaOpen ? 'text-[var(--accent)]' : ''
            }`}
          >
            Aa
          </button>
        </div>

        {/* Center: Subtle Book Title */}
        <div className="flex-1 min-w-0 text-center px-2 pointer-events-none hidden sm:block">
          <span
            className={`text-[12px] sm:text-[13px] truncate inline-block max-w-full ${
              isSpreadMode
                ? isLightTheme
                  ? 'text-[#6B7280] font-normal'
                  : 'text-white/70 font-normal'
                : 'text-white/90 font-medium'
            }`}
          >
            {activeBook.title}
          </span>
        </div>

        {/* Right Group (decluttered: Audio, Cast, More — Search/Bookmark/Highlights/Fullscreen live inside More) */}
        <div className="flex items-center gap-0.5 sm:gap-1 relative">
          {isSpreadMode && (
            <button
              onClick={onBackToLibrary}
              aria-label="Return to library"
              title="Library (G)"
              className="p-2 rounded-full hover:bg-current/10"
            >
              <Folder className="w-[17px] h-[17px]" />
            </button>
          )}
          <button
            onClick={() => {
              if (ttsPlaying) onStopTts(false);
              else {
                setFollowNarration(true);
                onStartTts(ttsActive ? activeSegmentIdx : getFirstVisibleSegmentIndex());
              }
            }}
            aria-label={ttsPlaying ? 'Pause read aloud' : 'Start full-cast audio'}
            title="Full-Cast Audio (P)"
            className={`p-2 rounded-full hover:bg-current/10 ${ttsActive ? 'text-[var(--accent)]' : ''}`}
          >
            <Volume2 className="w-[17px] h-[17px]" />
          </button>
          <button
            onClick={() => setCastDrawerOpen(true)}
            aria-label="Cast and AI batch queue"
            title="Cast & Batch Queue (C)"
            className="p-2 rounded-full hover:bg-current/10"
          >
            <Sparkles className="w-[17px] h-[17px]" />
          </button>
          <button
            onClick={() => setOverflowMenuOpen((v) => !v)}
            aria-label="More reader options"
            title="More options"
            className="p-2 rounded-full hover:bg-current/10"
          >
            <MoreHorizontal className="w-[18px] h-[18px]" />
          </button>

          {/* Overflow Menu */}
          {overflowMenuOpen && (
            <div className="absolute right-0 top-11 w-56 py-1.5 rounded-xl ar-surface-elevated text-[var(--text)] text-xs sm:text-sm z-40">
              <button
                onClick={() => {
                  const next: ReaderFlow = isSpreadMode ? 'scrolled' : 'paged';
                  setDisplaySettings((d) => ({ ...d, flow: next }));
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                {isSpreadMode ? <ScrollText className="w-4 h-4 text-[var(--accent)]" /> : <Columns className="w-4 h-4 text-[var(--accent)]" />}
                {isSpreadMode ? 'Switch to Infinite Scroll (L)' : 'Switch to Book Spread (L)'}
              </button>
              <button
                onClick={() => {
                  setInBookSearchOpen(true);
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2.5"
              >
                <Search className="w-4 h-4" /> Search in book (/)
              </button>
              <button
                onClick={() => {
                  onAddBookmark(isSpreadMode ? currentSpread : undefined);
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2.5"
              >
                <Bookmark className="w-4 h-4" /> Add bookmark (B)
              </button>
              <button
                onClick={() => {
                  setNavTab('highlights');
                  setNavDrawerOpen(true);
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2.5"
              >
                <PenLine className="w-4 h-4" /> Highlights &amp; Notes
              </button>
              <button
                onClick={() => {
                  toggleFullscreen();
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2.5"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                {isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
              </button>
              <button
                onClick={() => {
                  if (isSpreadMode) setDisplaySettings((d) => ({ ...d, flow: 'scrolled' }));
                  onStopTts(true);
                  setAutoScrollPaused(false);
                  setAutoScrollActive((v) => !v);
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <ScrollText className="w-4 h-4" /> {autoScrollActive ? 'Stop Auto-Scroll' : 'Start Auto-Scroll (A)'}
              </button>
              <button
                onClick={() => {
                  setCastDrawerOpen(true);
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <Sparkles className="w-4 h-4" /> Cast & Batch Queue (C)
              </button>
              <button
                onClick={() => {
                  onOpenShortcuts();
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <Keyboard className="w-4 h-4" /> Keyboard Shortcuts (?)
              </button>
              {onOpenGuide && (
                <button
                  onClick={() => {
                    onOpenGuide();
                    setOverflowMenuOpen(false);
                  }}
                  className="w-full px-4 py-2 text-left hover:bg-white/10 flex items-center gap-2.5"
                >
                  <Sparkles className="w-4 h-4" /> Quick Start Guide (O)
                </button>
              )}
              <div className="my-1 border-t border-white/10" />
              <button
                onClick={() => {
                  onOpenSettings();
                  setOverflowMenuOpen(false);
                }}
                className="w-full px-4 py-2 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <Settings className="w-4 h-4" /> Settings (S)
              </button>
            </div>
          )}
        </div>
      </header>

      {/* 'Aa' Display & Flow Settings Popover */}
      {aaOpen && chromeVisible && (
        <div
          data-interactive="true"
          data-no-swipe="true"
          className="fixed top-[calc(3.25rem+env(safe-area-inset-top))] left-3 sm:left-24 z-40 w-[316px] max-w-[calc(100vw-24px)] rounded-2xl ar-surface-elevated text-[var(--text)] overflow-hidden text-sm"
        >
          {/* Flow Selector: Auto / Book Spread (Screenshot UI) / Infinite Scroll */}
          <div className="p-3.5 border-b border-white/10">
            <p className="text-xs text-center text-white/60 mb-2.5">Reader Layout (L)</p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'auto' as ReaderFlow, label: 'Auto', icon: Type },
                { id: 'paged' as ReaderFlow, label: 'Book Spread', icon: Columns },
                { id: 'scrolled' as ReaderFlow, label: 'Infinite', icon: ScrollText }
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setDisplaySettings((d) => ({ ...d, flow: f.id }))}
                  className={`py-2 rounded-lg flex flex-col items-center gap-1 transition ${
                    displaySettings.flow === f.id
                      ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'text-white/75 hover:bg-white/5'
                  }`}
                >
                  <f.icon className="w-4 h-4" />
                  <span className="text-[11px]">{f.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Brightness */}
          <div className="px-4 py-3 border-b border-white/10 flex items-center gap-3">
            <Sun className="w-4 h-4 text-white/60 flex-shrink-0" />
            <input
              type="range"
              aria-label="Brightness"
              min="30"
              max="100"
              value={displaySettings.brightness}
              onChange={(e) => setDisplaySettings((d) => ({ ...d, brightness: Number(e.target.value) }))}
              className="flex-1 accent-[var(--accent)]"
            />
            <button
              onClick={() => setDisplaySettings((d) => ({ ...d, brightness: 100 }))}
              className={`w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center ${
                displaySettings.brightness === 100 ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-white/10 text-white/70'
              }`}
              title="Reset Brightness"
            >
              A
            </button>
          </div>

          <div className="p-4 space-y-3.5 max-h-[56vh] overflow-y-auto">
            {/* Themes */}
            <div>
              <p className="text-xs text-white/60 mb-2">Theme</p>
              <div className="flex items-center justify-between">
                {[
                  { id: 'white' as const, bg: '#FFFFFF', border: '#D1D5DB', darkTick: true, label: 'White' },
                  { id: 'darkgrey' as const, bg: '#2B2B2B', border: '#6B7280', darkTick: false, label: 'Dark' },
                  { id: 'black' as const, bg: '#000000', border: '#4B5563', darkTick: false, label: 'OLED Black' },
                  { id: 'sepia' as const, bg: '#F4E6C8', border: '#D4B483', darkTick: true, label: 'Sepia' }
                ].map((th) => (
                  <button
                    key={th.id}
                    aria-label={`Theme ${th.label}`}
                    onClick={() => setDisplaySettings((d) => ({ ...d, theme: th.id }))}
                    style={{ backgroundColor: th.bg, borderColor: th.border }}
                    className="w-9 h-9 rounded-full border-2 flex items-center justify-center shadow-sm"
                  >
                    {displaySettings.theme === th.id && (
                      <Check className={`w-4 h-4 ${th.darkTick ? 'text-slate-900' : 'text-white'}`} />
                    )}
                  </button>
                ))}
                <button
                  aria-label="Custom theme"
                  onClick={() => setCustomThemeModalOpen(true)}
                  className={`w-9 h-9 rounded-full border-2 border-[var(--border-strong)] text-[var(--text)] flex items-center justify-center hover:bg-[var(--chip-hover)] ${
                    displaySettings.theme === 'custom' ? 'ring-2 ring-[var(--accent)]' : ''
                  }`}
                >
                  <Palette className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Text Size */}
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs">Text size</p>
                <p className="text-[11px] text-white/50">{displaySettings.textSizePct}%</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  aria-label="Decrease text size"
                  onClick={() => setDisplaySettings((d) => ({ ...d, textSizePct: Math.max(70, d.textSizePct - 10) }))}
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-lg"
                >
                  -
                </button>
                <button
                  aria-label="Increase text size"
                  onClick={() => setDisplaySettings((d) => ({ ...d, textSizePct: Math.min(180, d.textSizePct + 10) }))}
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-lg"
                >
                  +
                </button>
              </div>
            </div>

            {/* Alignment */}
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs">Text align</p>
                <p className="text-[11px] text-white/50 capitalize">{displaySettings.textAlign}</p>
              </div>
              <div className="flex items-center gap-1">
                {[
                  { id: 'original' as const, icon: AlignCenter, label: 'Original' },
                  { id: 'left' as const, icon: AlignLeft, label: 'Left' },
                  { id: 'justify' as const, icon: AlignJustify, label: 'Justify' }
                ].map((al) => (
                  <button
                    key={al.id}
                    aria-label={`Align ${al.label}`}
                    onClick={() => setDisplaySettings((d) => ({ ...d, textAlign: al.id }))}
                    className={`p-2 rounded-lg ${
                      displaySettings.textAlign === al.id ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-white/60 hover:bg-white/10'
                    }`}
                  >
                    <al.icon className="w-4 h-4" />
                  </button>
                ))}
              </div>
            </div>

            {/* Margin */}
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs">Margin</p>
                <p className="text-[11px] text-white/50">{displaySettings.marginPct}%</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  aria-label="Decrease margin"
                  onClick={() => setDisplaySettings((d) => ({ ...d, marginPct: Math.max(2, d.marginPct - 2) }))}
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-lg"
                >
                  -
                </button>
                <button
                  aria-label="Increase margin"
                  onClick={() => setDisplaySettings((d) => ({ ...d, marginPct: Math.min(20, d.marginPct + 2) }))}
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-lg"
                >
                  +
                </button>
              </div>
            </div>

            {/* Line Spacing */}
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs">Line spacing</p>
                <p className="text-[11px] text-white/50">{displaySettings.lineSpacing.toFixed(1)}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  aria-label="Decrease line spacing"
                  onClick={() =>
                    setDisplaySettings((d) => ({
                      ...d,
                      lineSpacing: Math.max(1.2, Number((d.lineSpacing - 0.1).toFixed(1)))
                    }))
                  }
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-lg"
                >
                  -
                </button>
                <button
                  aria-label="Increase line spacing"
                  onClick={() =>
                    setDisplaySettings((d) => ({
                      ...d,
                      lineSpacing: Math.min(2.6, Number((d.lineSpacing + 0.1).toFixed(1)))
                    }))
                  }
                  className="w-8 h-8 rounded-full hover:bg-white/10 text-lg"
                >
                  +
                </button>
              </div>
            </div>

            {/* Font + Reading Aid Toggles */}
            <select
              aria-label="Font family"
              value={displaySettings.fontFamily}
              onChange={(e) => setDisplaySettings((d) => ({ ...d, fontFamily: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] text-xs outline-none"
            >
              <option value="original">Literata / Literary Serif</option>
              <option value="'Newsreader', Georgia, serif">Newsreader Serif</option>
              <option value="Georgia, serif">Georgia</option>
              <option value="'Times New Roman', serif">Times New Roman</option>
              <option value="'Inter', system-ui, sans-serif">Inter Sans</option>
              <option value="'JetBrains Mono', monospace">JetBrains Mono</option>
              {customFonts.map((f) => (
                <option key={f.id} value={f.family}>{f.family} (Imported)</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
              <label className="p-2 rounded-lg bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] flex items-center justify-between gap-2 cursor-pointer">
                <span className="truncate">Bionic Reading</span>
                <input
                  type="checkbox"
                  checked={!!displaySettings.bionicReading}
                  onChange={(e) => setDisplaySettings((d) => ({ ...d, bionicReading: e.target.checked }))}
                  className="accent-[var(--accent)] shrink-0"
                />
              </label>
              <label className="p-2 rounded-lg bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] flex items-center justify-between gap-2 cursor-pointer">
                <span className="truncate">TTS Focus Dim</span>
                <input
                  type="checkbox"
                  checked={!!displaySettings.ttsFocusDim}
                  onChange={(e) => setDisplaySettings((d) => ({ ...d, ttsFocusDim: e.target.checked }))}
                  className="accent-[var(--accent)] shrink-0"
                />
              </label>
              <label className="p-2 rounded-lg bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] flex items-center justify-between gap-2 cursor-pointer">
                <span className="truncate">Dialogue Highlight</span>
                <input
                  type="checkbox"
                  checked={!!displaySettings.dialogueHighlight}
                  onChange={(e) => setDisplaySettings((d) => ({ ...d, dialogueHighlight: e.target.checked }))}
                  className="accent-[var(--accent)] shrink-0"
                />
              </label>
              <label className="p-2 rounded-lg bg-[var(--surface-2)] text-[var(--text)] border border-[var(--border)] flex items-center justify-between gap-2 cursor-pointer">
                <span className="truncate">Mini-Map Dots</span>
                <input
                  type="checkbox"
                  checked={displaySettings.showChapterMiniMap !== false}
                  onChange={(e) => setDisplaySettings((d) => ({ ...d, showChapterMiniMap: e.target.checked }))}
                  className="accent-[var(--accent)] shrink-0"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* READER BODY: TWO-COLUMN PAGINATED SPREAD vs INFINITE SCROLL       */}
      {/* ================================================================= */}
      {isSpreadMode ? (
        <div
          className="flex-1 relative flex items-center justify-center pt-[calc(3.5rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] overflow-hidden select-text touch-pan-y"
          onMouseUp={handleTextMouseUp}
          onClick={handleSurfaceClick}
        >
          {/* Generous Left Edge Tap Strip / Arrow */}
          <button
            data-interactive="true"
            onClick={(e) => {
              e.stopPropagation();
              if (ttsActive) setFollowNarration(false);
              goPrevPageOrChapter();
            }}
            disabled={chapterIndex === 0 && currentSpread === 0}
            aria-label="Previous page"
            title="Previous page (←)"
            className="absolute left-0 top-14 bottom-12 w-12 sm:w-16 z-20 flex items-center justify-start pl-1.5 sm:pl-3 opacity-50 hover:opacity-100 disabled:opacity-10 transition group"
          >
            <span className="p-2 rounded-full group-hover:bg-current/10">
              <ChevronLeft className="w-6 h-6" strokeWidth={1.6} />
            </span>
          </button>

          {/* Measured Spread Frame */}
          <div
            ref={spreadViewportRef}
            className="w-full h-full flex items-center justify-center px-4 overflow-hidden"
          >
            {chapterLoading ? (
              <div className="w-8 h-8 rounded-full border-2 border-current border-t-transparent animate-spin opacity-50" />
            ) : (
              <div
                ref={spreadFrameRef}
                style={{ width: `${spreadMetrics.frameWidth}px`, height: '100%' }}
                className="overflow-hidden relative"
              >
                <article
                  ref={spreadArticleRef}
                  className={`spread-content ${snapSpreadTransition ? '' : 'transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)]'}`}
                  style={{
                    columnWidth: `${spreadMetrics.columnWidth}px`,
                    columnCount,
                    columnGap: `${spreadMetrics.columnGap}px`,
                    height: `${spreadMetrics.height}px`,
                    transform: `translate3d(-${currentSpread * spreadMetrics.stepWidth}px, 0, 0)`,
                    fontFamily: activeFontFamily,
                    fontSize: `${Math.round(18 * (displaySettings.textSizePct / 100))}px`,
                    lineHeight: displaySettings.lineSpacing,
                    textAlign: displaySettings.textAlign === 'original' ? 'justify' : displaySettings.textAlign
                  }}
                >
                  {chapterContentEl}
                </article>
              </div>
            )}
          </div>

          {/* Generous Right Edge Tap Strip / Arrow */}
          <button
            data-interactive="true"
            onClick={(e) => {
              e.stopPropagation();
              if (ttsActive) setFollowNarration(false);
              goNextPageOrChapter();
            }}
            disabled={chapterIndex >= activeBook.totalChapters - 1 && currentSpread >= totalSpreads - 1}
            aria-label="Next page"
            title="Next page (→)"
            className="absolute right-0 top-14 bottom-12 w-12 sm:w-16 z-20 flex items-center justify-end pr-1.5 sm:pr-3 opacity-50 hover:opacity-100 disabled:opacity-10 transition group"
          >
            <span className="p-2 rounded-full group-hover:bg-current/10">
              <ChevronRight className="w-6 h-6" strokeWidth={1.6} />
            </span>
          </button>
        </div>
      ) : (
        <main
          ref={readerScrollRef}
          onScroll={() => {
            const el = readerScrollRef.current;
            if (!el) return;
            if (scrollSaveTimerRef.current) clearTimeout(scrollSaveTimerRef.current);
            scrollSaveTimerRef.current = window.setTimeout(() => {
              onSavePosition(chapterIndex, el.scrollTop, el.scrollHeight, el.clientHeight);
            }, 350);
          }}
          onWheel={handleManualScrollOverride}
          onMouseUp={handleTextMouseUp}
          onClick={handleSurfaceClick}
          className={`flex-1 overflow-y-auto overscroll-y-contain pt-[calc(3.5rem+env(safe-area-inset-top))] ${
            ttsActive
              ? 'pb-[calc(10.5rem+env(safe-area-inset-bottom))]'
              : 'pb-[calc(7.5rem+env(safe-area-inset-bottom))]'
          }`}
        >
          {chapterLoading ? (
            <div className="h-[75vh] flex items-center justify-center">
              <div className="w-8 h-8 rounded-full border-2 border-current border-t-transparent animate-spin opacity-60" />
            </div>
          ) : (
            <article
              className="max-w-3xl mx-auto py-6"
              style={{
                fontFamily: activeFontFamily,
                fontSize: `${Math.round(18 * (displaySettings.textSizePct / 100))}px`,
                lineHeight: displaySettings.lineSpacing,
                paddingLeft: `${displaySettings.marginPct}%`,
                paddingRight: `${displaySettings.marginPct}%`,
                textAlign: displaySettings.textAlign === 'original' ? 'left' : displaySettings.textAlign
              }}
            >
              {chapterContentEl}
            </article>
          )}
        </main>
      )}

      {/* Subtle Bottom Indicator in Paginated Spread Mode / Material Scrubber in Scroll Mode */}
      {isSpreadMode ? (
        <footer
          data-no-swipe="true"
          className={`select-none fixed bottom-0 inset-x-0 z-20 pb-[env(safe-area-inset-bottom)] min-h-[2.5rem] px-4 sm:px-6 flex flex-col justify-center opacity-70 hover:opacity-100 transition-opacity ${
            chromeVisible ? '' : 'opacity-0 pointer-events-none'
          }`}
          style={{ backgroundColor: readerSurfaceStyle.backgroundColor }}
        >
          <div className="flex items-center justify-between text-[11px] w-full">
            <span className="truncate max-w-[35%]">{currentChMeta?.title || `Chapter ${chapterIndex + 1}`}</span>
            <div className="flex items-center gap-3 flex-1 max-w-xs mx-3 py-2 relative">
              {appSettings.useBookWidePageIndicator && displaySettings.showChapterMiniMap !== false && activeBook.totalChapters > 1 && (
                <div className="pointer-events-none absolute inset-x-1 top-0.5 h-1.5 flex items-center">
                  {(() => {
                    const bmSet = new Set(bookmarks.map((bm) => bm.chapterIndex));
                    const hlSet = new Set(highlights.map((h) => h.chapterIndex));
                    const dots: Array<{ ch: number; color: string; title: string }> = [];
                    const maxCh = Math.max(1, activeBook.totalChapters - 1);
                    const seen = new Set<number>();
                    for (const ch of bmSet) {
                      if (!seen.has(ch)) { seen.add(ch); dots.push({ ch, color: '#f59e0b', title: `Bookmarked Ch. ${ch + 1}` }); }
                    }
                    for (const ch of cachedChapterSet) {
                      if (!seen.has(ch)) { seen.add(ch); dots.push({ ch, color: '#10b981', title: `Cached audio Ch. ${ch + 1}` }); }
                    }
                    for (const ch of hlSet) {
                      if (!seen.has(ch)) { seen.add(ch); dots.push({ ch, color: '#38bdf8', title: `Highlighted Ch. ${ch + 1}` }); }
                    }
                    return dots.slice(0, 60).map((d) => (
                      <span
                        key={d.ch}
                        title={d.title}
                        style={{
                          left: `${Math.min(100, Math.max(0, (d.ch / maxCh) * 100))}%`,
                          backgroundColor: d.color
                        }}
                        className="absolute w-1.5 h-1.5 -translate-x-1/2 rounded-full opacity-85"
                      />
                    ));
                  })()}
                </div>
              )}
              {appSettings.useBookWidePageIndicator ? (
                <input
                  type="range"
                  aria-label="Book progress scrubber"
                  min="1"
                  max={totalVirtualPages}
                  value={scrubValue !== null ? scrubValue : currentVirtualPage}
                  onChange={(e) => setScrubValue(Number(e.target.value))}
                  onMouseUp={() => {
                    if (scrubPreviewChapter) setChapterIndex(scrubPreviewChapter.index);
                    setScrubValue(null);
                  }}
                  onTouchEnd={() => {
                    if (scrubPreviewChapter) setChapterIndex(scrubPreviewChapter.index);
                    setScrubValue(null);
                  }}
                  className="w-full h-1.5 accent-current cursor-pointer opacity-75"
                />
              ) : (
                <input
                  type="range"
                  aria-label="Chapter progress scrubber"
                  min={0}
                  max={Math.max(0, totalSpreads - 1)}
                  value={currentSpread}
                  onChange={(e) => {
                    if (ttsActive) setFollowNarration(false);
                    setCurrentSpread(Number(e.target.value));
                  }}
                  className="w-full h-1.5 accent-current cursor-pointer opacity-75"
                />
              )}
            </div>
            <span className="font-mono whitespace-nowrap">
              {appSettings.useBookWidePageIndicator
                ? `${scrubValue !== null ? scrubValue : currentVirtualPage}/${totalVirtualPages}`
                : `${chapterPct}% · ${spreadPageLabel} · ${chapterIndex + 1}/${activeBook.totalChapters}`}
            </span>
          </div>
          {chapterIndex >= activeBook.totalChapters - 1 &&
            nextSeriesVolume &&
            appSettings.autoAdvanceVolume !== false &&
            onOpenNextVolume && (
              <div className="mb-1.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-3 py-1 text-[11px] text-[var(--text)]">
                <span className="truncate">
                  Finished this volume · Next: <strong>{nextSeriesVolume.title}</strong>
                </span>
                <button
                  onClick={() => onOpenNextVolume(nextSeriesVolume)}
                  className="shrink-0 px-2.5 py-0.5 rounded-md ar-btn-accent font-medium text-[11px]"
                >
                  Continue →
                </button>
              </div>
            )}
        </footer>
      ) : (
        <footer
          data-no-swipe="true"
          className={`select-none fixed bottom-0 inset-x-0 z-30 px-4 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] bg-[var(--bg)] border-t border-[var(--border)] text-[var(--text)] transition-transform duration-200 will-change-transform ${
            chromeVisible ? 'translate-y-0' : 'translate-y-full pointer-events-none'
          }`}
        >
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="truncate pr-4 font-medium">
              {appSettings.useBookWidePageIndicator && scrubPreviewChapter
                ? scrubPreviewChapter.title
                : currentChMeta?.title || `Chapter ${chapterIndex + 1}`}
            </span>
            <span className="whitespace-nowrap text-[var(--text-muted)] font-mono">
              {appSettings.useBookWidePageIndicator
                ? `${scrubValue !== null ? scrubValue : currentVirtualPage}/${totalVirtualPages}`
                : `${chapterPct}% · Ch. ${chapterIndex + 1}/${activeBook.totalChapters}`}
            </span>
          </div>
          <div className="py-1.5 relative">
            {/* Chapter Progress Mini-Map Dots (shown on book-wide scrubber, toggleable in Settings) */}
            {appSettings.useBookWidePageIndicator && displaySettings.showChapterMiniMap !== false && activeBook.totalChapters > 1 && (
              <div className="pointer-events-none absolute inset-x-1 top-0 h-1.5 flex items-center">
                {(() => {
                  const bmSet = new Set(bookmarks.map((bm) => bm.chapterIndex));
                  const hlSet = new Set(highlights.map((h) => h.chapterIndex));
                  const dots: Array<{ ch: number; color: string; title: string }> = [];
                  const maxCh = Math.max(1, activeBook.totalChapters - 1);
                  const seen = new Set<number>();
                  for (const ch of bmSet) {
                    if (!seen.has(ch)) { seen.add(ch); dots.push({ ch, color: '#f59e0b', title: `Bookmarked Ch. ${ch + 1}` }); }
                  }
                  for (const ch of cachedChapterSet) {
                    if (!seen.has(ch)) { seen.add(ch); dots.push({ ch, color: '#10b981', title: `Cached audio Ch. ${ch + 1}` }); }
                  }
                  for (const ch of hlSet) {
                    if (!seen.has(ch)) { seen.add(ch); dots.push({ ch, color: '#38bdf8', title: `Highlighted Ch. ${ch + 1}` }); }
                  }
                  return dots.slice(0, 60).map((d) => (
                    <span
                      key={d.ch}
                      title={d.title}
                      style={{
                        left: `${Math.min(100, Math.max(0, (d.ch / maxCh) * 100))}%`,
                        backgroundColor: d.color
                      }}
                      className="absolute w-1.5 h-1.5 -translate-x-1/2 rounded-full opacity-80"
                    />
                  ));
                })()}
              </div>
            )}
            {appSettings.useBookWidePageIndicator ? (
              <input
                type="range"
                aria-label="Book progress scrubber"
                min="1"
                max={totalVirtualPages}
                value={scrubValue !== null ? scrubValue : currentVirtualPage}
                onChange={(e) => setScrubValue(Number(e.target.value))}
                onMouseUp={() => {
                  if (scrubPreviewChapter) setChapterIndex(scrubPreviewChapter.index);
                  setScrubValue(null);
                }}
                onTouchEnd={() => {
                  if (scrubPreviewChapter) setChapterIndex(scrubPreviewChapter.index);
                  setScrubValue(null);
                }}
                className="w-full accent-[var(--accent)] h-1.5 cursor-pointer block"
              />
            ) : (
              <input
                type="range"
                aria-label="Chapter progress scrubber"
                min={0}
                max={100}
                value={chapterPct}
                onChange={(e) => {
                  if (ttsActive) setFollowNarration(false);
                  const pct = Number(e.target.value);
                  setChapterPct(pct);
                  const el = readerScrollRef.current;
                  if (el) {
                    programmaticScrollRef.current = true;
                    el.scrollTop = Math.round((pct / 100) * Math.max(0, el.scrollHeight - el.clientHeight));
                    window.setTimeout(() => { programmaticScrollRef.current = false; }, 120);
                  }
                }}
                className="w-full accent-[var(--accent)] h-1.5 cursor-pointer block"
              />
            )}
          </div>
          {chapterIndex >= activeBook.totalChapters - 1 &&
            nextSeriesVolume &&
            appSettings.autoAdvanceVolume !== false &&
            onOpenNextVolume && (
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-3 py-1.5 text-[11px]">
                <span className="truncate">
                  Finished this volume · Next: <strong>{nextSeriesVolume.title}</strong>
                </span>
                <button
                  onClick={() => onOpenNextVolume(nextSeriesVolume)}
                  className="shrink-0 px-2.5 py-1 rounded-md ar-btn-accent font-medium text-[11px]"
                >
                  Continue →
                </button>
              </div>
            )}
        </footer>
      )}

      {/* Full-Cast TTS Mini-Player (solid surface, free-scroll Jump button, 0.5x–3x wheel speed, Fix Speaker & Focus Mode) */}
      {ttsActive && (() => {
        const isViewingNarration = chapterIndex === narrationChapterIndex;
        const activeList = isViewingNarration ? chapterSegments : narrationSegments;
        const curSpkSeg = activeList[activeSegmentIdx] || chapterSegments[0];
        const info = getSpeakerInfo(curSpkSeg?.speakerId || 'N');
        const awayFromNarration = !followNarration || !isViewingNarration;
        return (
        <div
          data-interactive="true"
          data-no-swipe="true"
          className={`fixed inset-x-2.5 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[660px] z-40 px-3 py-2 rounded-2xl ar-mini-player flex items-center justify-between gap-2 transition-[bottom] duration-200 ${
            !chromeVisible
              ? 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]'
              : isSpreadMode
                ? 'bottom-[calc(2.9rem+env(safe-area-inset-bottom))]'
                : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold truncate max-w-[116px] ${info.badgeColor}`}>
              {info.name}
            </span>
            {!isViewingNarration && (
              <span className="px-1.5 py-0.5 rounded bg-[var(--surface-2)] border border-[var(--border)] text-[9px] font-mono text-[var(--text-muted)] shrink-0">
                Ch.{narrationChapterIndex + 1}
              </span>
            )}
            <button
              onClick={() => {
                if (voiceSettings.engine === 'gemini_tts') {
                  setDiagOpen((o) => !o);
                  setAmbientOpen(false);
                  setSleepOpen(false);
                  setSpeedOpen(false);
                  setFixSpeakerOpen(false);
                }
              }}
              className="text-[10px] text-[var(--text-dim)] hover:text-[var(--text)] truncate hidden md:inline font-mono text-left"
              title="Tap for Gemini diagnostics & voice-switching options"
            >
              {ttsBuffering
                ? 'Buffering...'
                : workerStatus.state === 'loading' && workerStatus.engine === voiceSettings.engine
                  ? `Loading ${workerStatus.progress ?? 0}%`
                  : activeTtsModel || voiceSettings.engine}
              {voiceSettings.engine === 'gemini_tts' && geminiDiag ? ` · ${geminiDiag.callsThisSession} req` : ''}
            </button>
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 relative">
            {/* Speed Pill */}
            <button
              ref={speedPillRef}
              onClick={() => {
                setSpeedOpen((o) => !o);
                setAudioMenuOpen(false);
                setAmbientOpen(false);
                setSleepOpen(false);
                setDiagOpen(false);
                setFixSpeakerOpen(false);
              }}
              aria-label="Playback speed"
              title="Click for 0.5x–3x slider, or scroll mouse wheel"
              className={`px-1.5 py-1 rounded text-[10px] font-mono transition ${
                speedOpen ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] text-[var(--text)]'
              }`}
            >
              {formatSpeed(voiceSettings.globalRate || 1.0)}x
            </button>

            {/* Essential Quick Controls (desktop visible, mobile tucked inside ⋯) */}
            {isViewingNarration && (
              <button
                onClick={() => {
                  setFixSpeakerFilter('');
                  setFixSpeakerOpen((o) => !o);
                  setAudioMenuOpen(false);
                  setSpeedOpen(false);
                  setAmbientOpen(false);
                  setSleepOpen(false);
                  setDiagOpen(false);
                }}
                aria-label="Fix current speaker"
                title="Fix speaker (E)"
                className={`p-1.5 rounded-full hover:bg-[var(--chip-hover)] hidden sm:inline-flex ${
                  fixSpeakerOpen ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <UserPen className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={() => {
                setAmbientOpen((o) => !o);
                setAudioMenuOpen(false);
                setSleepOpen(false);
                setDiagOpen(false);
                setSpeedOpen(false);
                setFixSpeakerOpen(false);
              }}
              aria-label="Ambient soundscape"
              title={`Ambient (M): ${voiceSettings.ambientEnabled ? (voiceSettings.ambientMode === 'auto' ? `Auto (${chapterEnvironment})` : voiceSettings.ambientMode) : 'Off'}`}
              className={`p-1.5 rounded-full hover:bg-[var(--chip-hover)] hidden sm:inline-flex ${
                voiceSettings.ambientEnabled ? 'text-sky-400' : 'text-[var(--text-muted)]'
              }`}
            >
              <CloudRain className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                setSleepOpen((o) => !o);
                setAudioMenuOpen(false);
                setAmbientOpen(false);
                setDiagOpen(false);
                setSpeedOpen(false);
                setFixSpeakerOpen(false);
              }}
              aria-label="Sleep timer"
              title="Sleep timer (Q)"
              className={`p-1.5 rounded-full hover:bg-[var(--chip-hover)] hidden sm:inline-flex ${
                sleepTimer !== null ? 'text-amber-400' : 'text-[var(--text-muted)]'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
            </button>

            {/* Popover: Speed Slider (0.5x – 3.0x in 0.25x steps + 0.85x, mouse wheel enabled) */}
            {speedOpen && (
              <div
                ref={speedPopoverRef}
                className="absolute right-0 bottom-12 w-64 p-3 rounded-xl ar-surface-elevated text-[var(--text)] space-y-2.5 text-xs z-50"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Playback Speed</span>
                  <span className="font-mono text-[11px] text-[var(--accent)]">
                    {formatSpeed(voiceSettings.globalRate || 1.0)}x
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Playback speed slider"
                  min={0}
                  max={SPEED_STEPS.length - 1}
                  step={1}
                  value={speedIndexOf(voiceSettings.globalRate || 1.0)}
                  onChange={(e) => {
                    const next = SPEED_STEPS[Number(e.target.value)] ?? 1.0;
                    onLiveSpeedChange?.(next);
                  }}
                  className="w-full accent-[var(--accent)]"
                />
                <div className="flex flex-wrap gap-1">
                  {[0.5, 0.75, 0.85, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0].map((val) => (
                    <button
                      key={val}
                      onClick={() => onLiveSpeedChange?.(val)}
                      className={`px-2 py-0.5 rounded-md font-mono text-[10px] border transition ${
                        Math.abs((voiceSettings.globalRate || 1.0) - val) < 0.02
                          ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-transparent'
                          : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {val}x
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-[var(--text-dim)]">Tip: scroll mouse wheel over speed pill or slider.</p>
              </div>
            )}

            {/* Popover: One-Tap Fix Speaker (#10) */}
            {fixSpeakerOpen && isViewingNarration && curSpkSeg && (
              <div className="absolute right-0 bottom-12 w-60 p-2.5 rounded-xl ar-surface-elevated text-[var(--text)] space-y-2 text-xs z-50">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Fix Current Speaker</span>
                  <button onClick={() => setFixSpeakerOpen(false)} aria-label="Close"><X className="w-3.5 h-3.5" /></button>
                </div>
                <p className="text-[10px] text-[var(--text-dim)] line-clamp-2">&ldquo;{curSpkSeg.text}&rdquo;</p>
                {characters.length > 8 && (
                  <input
                    value={fixSpeakerFilter}
                    onChange={(e) => setFixSpeakerFilter(e.target.value)}
                    placeholder="Filter cast..."
                    className="w-full px-2 py-1 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[11px] outline-none"
                  />
                )}
                <div className="max-h-40 overflow-y-auto space-y-0.5">
                  {[
                    { id: 'N', name: 'Narrator' },
                    { id: 'SYS', name: 'System' },
                    ...characters.map((c) => ({ id: c.characterId, name: c.canonicalName }))
                  ]
                    .filter((opt) => !fixSpeakerFilter.trim() || opt.name.toLowerCase().includes(fixSpeakerFilter.toLowerCase()))
                    .slice(0, 50)
                    .map((opt) => (
                      <button
                        key={opt.id}
                        onClick={() => {
                          onReassignSpeaker(curSpkSeg.segmentId, opt.id);
                          setFixSpeakerOpen(false);
                        }}
                        className={`w-full text-left px-2 py-1.5 rounded-lg ${
                          curSpkSeg.speakerId === opt.id ? 'bg-[var(--accent)] text-[var(--accent-ink)] font-medium' : 'hover:bg-[var(--chip-hover)]'
                        }`}
                      >
                        {opt.name}
                      </button>
                    ))}
                </div>
              </div>
            )}

            {/* Popover: Ambient */}
            {ambientOpen && (
              <div className="absolute right-0 bottom-12 w-60 p-3 rounded-xl ar-surface-elevated text-[var(--text)] space-y-2 text-xs z-50">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Ambient Soundscape</span>
                  <input
                    type="checkbox"
                    checked={!!voiceSettings.ambientEnabled}
                    onChange={(e) => onAmbientChange?.(voiceSettings.ambientMode || 'auto', e.target.checked, voiceSettings.ambientVolume ?? 0.34)}
                    className="accent-[var(--accent)]"
                  />
                </div>
                <p className="text-[10px] text-[var(--text-dim)]">Scene detected: <strong className="text-sky-400">{chapterEnvironment}</strong></p>
                <select
                  value={voiceSettings.ambientMode || 'auto'}
                  onChange={(e) => onAmbientChange?.(e.target.value as AmbientSoundscapeId, true, voiceSettings.ambientVolume ?? 0.34)}
                  className="w-full px-2 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs outline-none"
                >
                  {AMBIENT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
                <input
                  type="range"
                  min={0.02}
                  max={0.45}
                  step={0.02}
                  value={voiceSettings.ambientVolume ?? 0.34}
                  onChange={(e) => onAmbientChange?.(voiceSettings.ambientMode || 'auto', !!voiceSettings.ambientEnabled, Number(e.target.value))}
                  className="w-full accent-[var(--accent)]"
                />
                <label className="flex items-center justify-between text-[10px] text-[var(--text-muted)] pt-1 border-t border-[var(--border)] cursor-pointer">
                  <span>Auto Mix (2 beds)</span>
                  <input
                    type="checkbox"
                    checked={!!voiceSettings.ambientAutoMix}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientAutoMix: e.target.checked }))}
                    className="accent-[var(--accent)]"
                  />
                </label>
                {!voiceSettings.ambientAutoMix && (
                  <select
                    aria-label="Layer 2 ambient bed"
                    value={voiceSettings.ambientLayer2Mode || 'none'}
                    onChange={(e) => setVoiceSettings((v) => ({ ...v, ambientLayer2Mode: e.target.value as AmbientSoundscapeId }))}
                    className="w-full px-2 py-1 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[10px] outline-none"
                  >
                    <option value="none">Layer 2: Off</option>
                    {AMBIENT_OPTIONS.filter((o) => o.id !== 'auto' && o.id !== 'none').map((o) => (
                      <option key={o.id} value={o.id}>Layer 2: {o.label}</option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {/* Popover: Sleep Timer */}
            {sleepOpen && (
              <div className="absolute right-0 bottom-12 w-48 p-2.5 rounded-xl ar-surface-elevated text-[var(--text)] space-y-1 text-xs z-50">
                <p className="font-semibold px-1 pb-1">Sleep Timer (5s fade)</p>
                {[
                  { label: 'Off', val: null },
                  { label: '15 minutes', val: 15 },
                  { label: '30 minutes', val: 30 },
                  { label: '60 minutes', val: 60 },
                  { label: 'End of Chapter', val: 'chapter' as const }
                ].map((opt) => (
                  <button
                    key={opt.label}
                    onClick={() => {
                      onSetSleepTimer?.(opt.val);
                      setSleepOpen(false);
                    }}
                    className={`w-full text-left px-2 py-1.5 rounded-lg ${
                      sleepTimer === opt.val ? 'bg-[var(--accent)] text-[var(--accent-ink)] font-medium' : 'hover:bg-[var(--chip-hover)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {/* Popover: Gemini Live Diagnostics */}
            {diagOpen && geminiDiag && (
              <div className="absolute left-0 sm:right-0 sm:left-auto bottom-12 w-72 p-3 rounded-xl ar-surface-elevated text-[var(--text)] space-y-2 text-[11px] z-50">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sky-400">Gemini TTS Diagnostics</span>
                  <button onClick={() => setDiagOpen(false)} aria-label="Close"><X className="w-3.5 h-3.5" /></button>
                </div>
                <div className="space-y-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                  <p>Mode: <strong>{geminiDiag.mode}</strong> ({geminiDiag.status})</p>
                  <p>Model: {geminiDiag.modelId || '—'}</p>
                  <p>Session calls: {geminiDiag.callsThisSession} · last {geminiDiag.lastChars} chars</p>
                  {geminiDiag.lastError && <p className="text-rose-400 break-words">Err: {geminiDiag.lastError}</p>}
                </div>
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    onClick={() => {
                      setVoiceSettings((v) => ({ ...v, geminiMultiSpeakerMode: 'per_speaker' }));
                      setDiagOpen(false);
                      onShowToast('Switched to Per-Speaker calls (100% distinct voices).');
                    }}
                    className="px-2 py-1.5 rounded bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[10px] font-medium"
                  >
                    Force Per-Speaker
                  </button>
                  <button
                    onClick={() => {
                      setVoiceSettings((v) => ({ ...v, geminiHybridMode: !v.geminiHybridMode }));
                      setDiagOpen(false);
                      onShowToast('Toggled Hybrid Mode (saves ~65% Gemini quota).');
                    }}
                    className="px-2 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-medium"
                  >
                    {voiceSettings.geminiHybridMode ? 'Hybrid ON' : 'Enable Hybrid'}
                  </button>
                </div>
              </div>
            )}

            {/* Balanced Transport Group: subtle Jump, -10s, Play/Pause, +10s, Stop, More */}
            <button
              onClick={() => {
                setFollowNarration(true);
                onJumpToNarration?.();
              }}
              aria-label="Jump to narration position"
              title={`Jump to narration${!isViewingNarration ? ` (Ch. ${narrationChapterIndex + 1})` : ''} (R)`}
              className={`p-1.5 rounded-full transition ${
                awayFromNarration
                  ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'hover:bg-[var(--chip-hover)] text-[var(--text-muted)]'
              }`}
            >
              <LocateFixed className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                if (onRewind10) onRewind10();
                else onStartTts(isViewingNarration ? Math.max(0, activeSegmentIdx - 2) : -1);
              }}
              aria-label="Rewind 10 seconds"
              title="Back 10s"
              className="p-1.5 rounded-full hover:bg-[var(--chip-hover)] text-[var(--text)]"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                if (ttsPlaying) onStopTts(false);
                else {
                  setFollowNarration(true);
                  onStartTts(isViewingNarration ? activeSegmentIdx : -1);
                }
              }}
              aria-label={ttsPlaying ? 'Pause' : 'Play'}
              className="p-2 rounded-full ar-btn-accent"
            >
              {ttsPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              onClick={() => {
                if (onForward10) onForward10();
                else onStartTts(isViewingNarration ? Math.min(chapterSegments.length - 1, activeSegmentIdx + 2) : -1);
              }}
              aria-label="Forward 10 seconds"
              title="Forward 10s"
              className="p-1.5 rounded-full hover:bg-[var(--chip-hover)] text-[var(--text)]"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              onClick={() => onStopTts(true)}
              aria-label="Stop audio"
              title="Stop audio"
              className="p-1.5 rounded-full hover:bg-[var(--chip-hover)] text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                setAudioMenuOpen((o) => !o);
                setSpeedOpen(false);
                setAmbientOpen(false);
                setSleepOpen(false);
                setDiagOpen(false);
                setFixSpeakerOpen(false);
              }}
              aria-label="More audio controls"
              title="Audio tools (Ambient, Sleep, Focus, Loop, Fix Speaker)"
              className={`p-1.5 rounded-full hover:bg-[var(--chip-hover)] transition ${
                audioMenuOpen ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {/* Unified Audio Tools Popover (works identically on phone & desktop!) */}
            {audioMenuOpen && (
              <div className="absolute right-0 bottom-12 w-56 py-1.5 rounded-xl ar-surface-elevated text-[var(--text)] text-xs z-50 space-y-0.5">
                {isViewingNarration && (
                  <button
                    onClick={() => {
                      setAudioMenuOpen(false);
                      setFixSpeakerFilter('');
                      setFixSpeakerOpen(true);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2.5"
                  >
                    <UserPen className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Fix Speaker (E)
                  </button>
                )}
                <button
                  onClick={() => {
                    setAudioMenuOpen(false);
                    setAmbientOpen(true);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2.5">
                    <CloudRain className={`w-3.5 h-3.5 ${voiceSettings.ambientEnabled ? 'text-sky-400' : 'text-[var(--text-muted)]'}`} />
                    Ambient Soundscape
                  </span>
                  <span className="text-[10px] font-mono text-[var(--text-dim)]">{voiceSettings.ambientEnabled ? 'ON' : 'OFF'}</span>
                </button>
                <button
                  onClick={() => {
                    setAudioMenuOpen(false);
                    setSleepOpen(true);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-2.5">
                    <Moon className={`w-3.5 h-3.5 ${sleepTimer !== null ? 'text-amber-400' : 'text-[var(--text-muted)]'}`} />
                    Sleep Timer
                  </span>
                  <span className="text-[10px] font-mono text-[var(--text-dim)]">{sleepTimer === 'chapter' ? 'Ch' : sleepTimer ? `${sleepTimer}m` : 'Off'}</span>
                </button>
                <button
                  onClick={() => {
                    setAudioMenuOpen(false);
                    setFocusOverlayOpen(true);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2.5"
                >
                  <Headphones className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Focus Mode (W)
                </button>
                {onToggleLoop && (
                  <button
                    onClick={() => {
                      setAudioMenuOpen(false);
                      onToggleLoop();
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2.5">
                      <Repeat className={`w-3.5 h-3.5 ${loopA !== null ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`} />
                      A-B Loop
                    </span>
                    <span className="text-[10px] font-mono text-[var(--text-dim)]">
                      {loopA !== null && loopB !== null ? `${loopA + 1}–${loopB + 1}` : loopA !== null ? `A:${loopA + 1}` : 'Off'}
                    </span>
                  </button>
                )}
                <div className="my-1 border-t border-[var(--border)]" />
                <div className="px-2 py-1 grid grid-cols-2 gap-1">
                  <button
                    onClick={() => {
                      onStartTts(isViewingNarration ? Math.max(0, activeSegmentIdx - 1) : -1);
                    }}
                    className="px-2 py-1.5 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--chip-hover)] inline-flex items-center justify-center gap-1 text-[10px]"
                  >
                    <SkipBack className="w-3 h-3" /> Prev line
                  </button>
                  <button
                    onClick={() => {
                      onStartTts(isViewingNarration ? Math.min(chapterSegments.length - 1, activeSegmentIdx + 1) : -1);
                    }}
                    className="px-2 py-1.5 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--chip-hover)] inline-flex items-center justify-center gap-1 text-[10px]"
                  >
                    Next line <SkipForward className="w-3 h-3" />
                  </button>
                </div>
                {voiceSettings.engine === 'gemini_tts' && geminiDiag && (
                  <button
                    onClick={() => {
                      setAudioMenuOpen(false);
                      setDiagOpen(true);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-sky-400"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Gemini Diagnostics
                  </button>
                )}
                <button
                  onClick={() => {
                    setAudioMenuOpen(false);
                    onStopTts(true);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-rose-500/15 text-rose-400 flex items-center gap-2.5"
                >
                  <Square className="w-3.5 h-3.5" /> Stop Audio
                </button>
              </div>
            )}
          </div>
        </div>
        );
      })()}

      {/* Auto-Scroll Floating Pill (Infinite Scroll Mode — hides cleanly with reader UI until tapped!) */}
      {autoScrollActive && !isSpreadMode && (
        <div
          data-interactive="true"
          className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-40 px-3.5 py-2 rounded-full ar-mini-player text-[var(--text)] flex items-center gap-2 text-xs transition-all duration-200 ${
            chromeVisible
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 translate-y-3 pointer-events-none'
          }`}
        >
          <button
            aria-label={autoScrollPaused ? 'Resume auto-scroll' : 'Pause auto-scroll'}
            onClick={() => setAutoScrollPaused((p) => !p)}
            className="p-1"
          >
            {autoScrollPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          </button>
          <button onClick={() => setAutoScrollSpeed((s) => Math.max(1, s - 1))} className="px-1 font-bold">-</button>
          <input
            type="range"
            aria-label="Auto-scroll speed"
            min="1"
            max="10"
            value={autoScrollSpeed}
            onChange={(e) => setAutoScrollSpeed(Number(e.target.value))}
            className="w-20 accent-[var(--accent)]"
          />
          <button onClick={() => setAutoScrollSpeed((s) => Math.min(10, s + 1))} className="px-1 font-bold">+</button>
          <button onClick={() => setAutoScrollActive(false)} aria-label="Close auto-scroll" className="p-1 opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Spoiler-Safe Character Lookup (#9) & Glossary Tooltip (#15) */}
      {termTooltip && (
        <div
          data-interactive="true"
          data-no-swipe="true"
          style={{ left: termTooltip.x, top: termTooltip.y }}
          className="fixed z-50 w-64 p-3 rounded-xl ar-surface-elevated text-[var(--text)] text-xs space-y-1.5"
        >
          {termTooltip.info.kind === 'char' ? (() => {
            const c = termTooltip.info.char;
            return (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[13px] leading-tight">{c.canonicalName}</p>
                    <p className="text-[10px] text-[var(--text-dim)] capitalize">
                      {c.traits?.gender === 'F' ? 'Female' : c.traits?.gender === 'M' ? 'Male' : 'Character'} · {c.traits?.age || 'adult'}
                      {c.firstSeenChapter !== undefined ? ` · First Ch. ${c.firstSeenChapter + 1}` : ''}
                      {c.lastSeenChapter !== undefined ? ` · Last Ch. ${c.lastSeenChapter + 1}` : ''}
                    </p>
                  </div>
                  <button onClick={() => setTermTooltip(null)} aria-label="Close"><X className="w-3.5 h-3.5" /></button>
                </div>
                {c.aliases && c.aliases.length > 0 && (
                  <p className="text-[10px] text-[var(--text-muted)]">
                    Also known as: {c.aliases.slice(0, 4).join(', ')}
                  </p>
                )}
                {c.actingProfile && (
                  <p className="text-[10px] text-[var(--text-muted)] italic">&ldquo;{c.actingProfile}&rdquo;</p>
                )}
                <p className="text-[10px] font-mono text-[var(--text-dim)]">
                  Voice: {voiceSettings.engine === 'gemini_tts' ? c.geminiVoice : voiceSettings.engine === 'kokoro' ? c.kokoroVoice : c.phononVoice || 'Auto'}
                </p>
                <label className="block space-y-1 pt-1 border-t border-[var(--border)]">
                  <span className="text-[9px] uppercase tracking-wider text-[var(--text-dim)] font-semibold">
                    Personal Note
                  </span>
                  <textarea
                    rows={2}
                    defaultValue={c.userNote || ''}
                    placeholder="Add a reminder (e.g. MC's rival, met in sect trial)…"
                    onBlur={(e) => {
                      const val = e.target.value.trim();
                      if (val !== (c.userNote || '')) {
                        onUpdateCharacter(c.characterId, { userNote: val });
                      }
                    }}
                    className="w-full rounded-lg bg-[var(--surface-2)] border border-[var(--border)] px-2 py-1 text-[10px] outline-none resize-none focus:border-[var(--accent)]"
                  />
                </label>
                {c.firstSeenChapter !== undefined && c.firstSeenChapter !== chapterIndex && (
                  <button
                    onClick={() => {
                      setChapterIndex(c.firstSeenChapter!);
                      setTermTooltip(null);
                    }}
                    className="text-[10px] underline text-[var(--text)]"
                  >
                    Jump to Ch. {c.firstSeenChapter + 1}
                  </button>
                )}
              </>
            );
          })() : (
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-dim)] font-semibold">Pronunciation Glossary</p>
                <p className="font-mono text-xs">
                  {termTooltip.info.gloss.pattern} → <strong className="text-sky-400">{termTooltip.info.gloss.replacement}</strong>
                </p>
              </div>
              <button onClick={() => setTermTooltip(null)} aria-label="Close"><X className="w-3.5 h-3.5" /></button>
            </div>
          )}
        </div>
      )}

      {/* Footnote Popover */}
      {activeFootnote && (
        <div className="fixed bottom-20 inset-x-4 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-96 z-50 p-4 rounded-xl ar-surface-elevated text-[var(--text)] text-xs">
          <div className="flex justify-between items-center mb-1.5">
            <span className="font-semibold text-[var(--accent)]">Footnote {activeFootnote.label}</span>
            <button onClick={() => setActiveFootnote(null)} aria-label="Close footnote"><X className="w-4 h-4" /></button>
          </div>
          <p className="leading-relaxed opacity-90">{activeFootnote.text}</p>
        </div>
      )}

      {/* Highlight Selection Popover */}
      {selectionPopover && (
        <div
          data-interactive="true"
          data-no-swipe="true"
          style={{ left: selectionPopover.x, top: selectionPopover.y }}
          className="fixed z-50 p-2 rounded-xl ar-surface-elevated text-[var(--text)] flex flex-col gap-2"
        >
          <div className="flex items-center gap-2">
            {['#FDE047', '#86EFAC', '#93C5FD', '#FCA5A5'].map((col) => (
              <button
                key={col}
                aria-label={`Highlight ${col}`}
                onClick={() => {
                  onAddHighlight(selectionPopover.text, col, '');
                  setSelectionPopover(null);
                  setAddingNoteMode(false);
                  window.getSelection()?.removeAllRanges();
                }}
                style={{ backgroundColor: col }}
                className="w-6 h-6 rounded-full border border-black/20"
              />
            ))}
            <button onClick={() => setAddingNoteMode((v) => !v)} className="p-1.5 rounded-lg hover:bg-white/10" title="Add Note">
              <MessageSquarePlus className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                navigator.clipboard?.writeText(selectionPopover.text);
                setSelectionPopover(null);
                setAddingNoteMode(false);
                window.getSelection()?.removeAllRanges();
                onShowToast('Copied.');
              }}
              className="p-1.5 rounded-lg hover:bg-white/10"
              title="Copy"
            >
              <Copy className="w-4 h-4" />
            </button>
          </div>
          {addingNoteMode && (
            <div className="flex gap-1.5">
              <input
                value={highlightNoteDraft}
                onChange={(e) => setHighlightNoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onAddHighlight(selectionPopover.text, '#93C5FD', highlightNoteDraft);
                    setSelectionPopover(null);
                    setAddingNoteMode(false);
                    setHighlightNoteDraft('');
                    window.getSelection()?.removeAllRanges();
                  }
                }}
                placeholder="Add note..."
                className="px-2 py-1 rounded bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-xs outline-none w-36"
              />
              <button
                onClick={() => {
                  onAddHighlight(selectionPopover.text, '#93C5FD', highlightNoteDraft);
                  setSelectionPopover(null);
                  setAddingNoteMode(false);
                  setHighlightNoteDraft('');
                  window.getSelection()?.removeAllRanges();
                }}
                className="px-2 py-1 rounded ar-btn-accent text-xs font-medium"
              >
                Save
              </button>
            </div>
          )}
        </div>
      )}

      {/* Inline Segment Action & Speaker Reassignment Popover (tap ANY line while reading!) */}
      {editingSegment && (
        <div
          data-interactive="true"
          data-no-swipe="true"
          style={{ left: editingSegment.x, top: editingSegment.y }}
          className="fixed z-50 w-56 p-2.5 rounded-xl ar-surface-elevated text-[var(--text)] text-xs space-y-2"
        >
          <button
            onClick={() => {
              setFollowNarration(true);
              onStartTts(editingSegment.segment.flatIdx);
              setEditingSegment(null);
            }}
            className="w-full py-2 px-2.5 rounded-lg ar-btn-accent font-semibold flex items-center justify-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" /> Read from here
          </button>
          <div className="flex justify-between items-center pt-0.5">
            <span className="font-semibold text-[11px] text-white/75">Reassign Speaker</span>
            <button onClick={() => setEditingSegment(null)} aria-label="Close"><X className="w-3.5 h-3.5" /></button>
          </div>
          {characters.length > 10 && (
            <input
              value={speakerFilter}
              onChange={(e) => setSpeakerFilter(e.target.value)}
              placeholder="Filter cast..."
              className="w-full px-2 py-1 rounded bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-[11px] outline-none"
            />
          )}
          <div className="max-h-40 overflow-y-auto overscroll-contain space-y-1">
            {[
              { id: 'N', name: 'Narrator' },
              { id: 'SYS', name: 'System' },
              ...characters.map((c) => ({ id: c.characterId, name: c.canonicalName }))
            ]
              .filter((opt) => !speakerFilter.trim() || opt.name.toLowerCase().includes(speakerFilter.toLowerCase()))
              .slice(0, 60)
              .map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => {
                    onReassignSpeaker(editingSegment.segment.segmentId, opt.id);
                    setEditingSegment(null);
                  }}
                  className={`w-full text-left px-2 py-1.5 rounded-lg ${
                    editingSegment.segment.speakerId === opt.id ? 'bg-[#5C9CE6] text-white' : 'hover:bg-white/10'
                  }`}
                >
                  {opt.name}
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Lightbox Illustration Viewer */}
      {lightboxImg && (
        <div className="fixed inset-0 z-[70] bg-black/95 flex flex-col" role="dialog" aria-modal="true" aria-label="Illustration Viewer">
          <div className="h-14 px-4 flex items-center justify-between text-white border-b border-white/10">
            <span className="text-sm truncate">{lightboxImg.alt}</span>
            <div className="flex items-center gap-2">
              <button onClick={() => setLightboxImg((l) => l && { ...l, zoom: Math.max(0.5, l.zoom - 0.25) })} className="p-2 rounded-full hover:bg-white/10" aria-label="Zoom out"><ZoomOut className="w-5 h-5" /></button>
              <button onClick={() => setLightboxImg((l) => l && { ...l, zoom: 1 })} className="px-2 py-1 text-xs rounded hover:bg-white/10">Fit</button>
              <button onClick={() => setLightboxImg((l) => l && { ...l, zoom: Math.min(3, l.zoom + 0.25) })} className="p-2 rounded-full hover:bg-white/10" aria-label="Zoom in"><ZoomIn className="w-5 h-5" /></button>
              <button onClick={() => setLightboxImg(null)} className="p-2 rounded-full hover:bg-white/10" aria-label="Close"><X className="w-5 h-5" /></button>
            </div>
          </div>
          <div className="flex-1 overflow-auto flex items-center justify-center p-4" onClick={() => setLightboxImg(null)}>
            <img
              src={lightboxImg.src}
              alt={lightboxImg.alt}
              onClick={(e) => e.stopPropagation()}
              style={{ transform: `scale(${lightboxImg.zoom})`, transition: 'transform 0.15s ease' }}
              className="max-w-full max-h-full object-contain"
            />
          </div>
        </div>
      )}

      {/* 3-Tab Right Navigation Drawer (Virtualized TOC handles 1,000+ chapters effortlessly on mobile!) */}
      {navDrawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Book Navigation" data-no-swipe="true">
          <div className="fixed inset-0 bg-black/50" onClick={() => setNavDrawerOpen(false)} />
          <aside className="relative z-10 w-80 sm:w-96 max-w-[90vw] h-[100dvh] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] bg-[var(--surface)] border-r border-[var(--border)] text-[var(--text)] flex flex-col shadow-2xl will-change-transform">
            <div className="grid grid-cols-3 border-b border-white/10 flex-shrink-0">
              {[
                { id: 'toc' as const, icon: List, label: 'TOC (1)' },
                { id: 'highlights' as const, icon: Highlighter, label: 'Highlights (2)' },
                { id: 'bookmarks' as const, icon: Bookmark, label: 'Bookmarks (3)' }
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setNavTab(t.id)}
                  aria-label={t.label}
                  className={`py-3.5 flex justify-center border-b-2 transition ${
                    navTab === t.id ? 'border-[#5C9CE6] text-[#5C9CE6]' : 'border-transparent text-white/55 hover:text-white'
                  }`}
                >
                  <t.icon className="w-5 h-5" />
                </button>
              ))}
            </div>
            {navTab === 'toc' ? (
              <div className="flex-1 min-h-0 flex flex-col">
                {/* Reading Stats & Est. Time Left Bar */}
                {(() => {
                  const chWords = chapterSegments.reduce((sum, s) => sum + (s.text ? s.text.split(/\s+/).filter(Boolean).length : 0), 0);
                  const estMin = Math.max(1, Math.round(chWords / (220 * (voiceSettings.globalRate || 1.0))));
                  const minsTotal = Math.round((readingStats?.totalReadingMs || 0) / 60000);
                  return (
                    <div className="px-3 py-2 border-b border-white/10 bg-[#272727] text-[10px] text-white/70 flex items-center justify-between gap-2 flex-shrink-0">
                      <span>Ch. {chapterIndex + 1}: ~{estMin} min ({chWords.toLocaleString()} w)</span>
                      <span className="font-mono text-[#93C5FD]">
                        {readingStats ? `${readingStats.streakDays}d · ${minsTotal}m` : 'Tracking...'}
                      </span>
                    </div>
                  );
                })()}
                <div className="flex-1 min-h-0">
                  <VirtualTocList
                    chapters={activeBook.chapters}
                    activeChapterIndex={chapterIndex}
                    cachedChapterSet={cachedChapterSet}
                    onSelectChapter={(idx) => {
                      setChapterIndex(idx);
                      setNavDrawerOpen(false);
                    }}
                    onDeleteChapterAudio={onDeleteChapterAudio}
                  />
                </div>
              </div>
            ) : (
            <div className="flex-1 overflow-y-auto overscroll-contain p-2">
              {navTab === 'highlights' && (
                <div className="space-y-2 p-2">
                  {highlights.length > 0 && (
                    <button
                      onClick={() => {
                        const ok = exportHighlightsToMarkdown(activeBook, highlights);
                        if (ok) onShowToast(`Exported ${highlights.length} highlight(s) as Markdown.`, 'success');
                      }}
                      className="w-full py-2 px-3 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--chip-hover)] border border-[var(--border)] text-[var(--text)] text-xs font-medium flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> Export Highlights (.md)
                    </button>
                  )}
                  {highlights.length === 0 && (
                    <p className="text-xs text-white/50 text-center py-8">
                      Select text while reading to save color highlights & notes.
                    </p>
                  )}
                  {highlights.map((hl) => (
                    <div key={hl.id} className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-xs space-y-1.5">
                      <div className="flex justify-between items-center">
                        <button
                          onClick={() => {
                            setChapterIndex(hl.chapterIndex);
                            setNavDrawerOpen(false);
                          }}
                          className="font-semibold text-[#5C9CE6] hover:underline"
                        >
                          {hl.chapterTitle}
                        </button>
                        <button onClick={() => onDeleteHighlight(hl.id)} aria-label="Delete highlight">
                          <Trash2 className="w-3.5 h-3.5 opacity-60 hover:text-rose-400" />
                        </button>
                      </div>
                      <p className="pl-2 border-l-2 italic" style={{ borderColor: hl.color }}>
                        "{hl.text}"
                      </p>
                      {hl.note && <p className="text-white/75">{hl.note}</p>}
                    </div>
                  ))}
                </div>
              )}
              {navTab === 'bookmarks' && (
                <div className="space-y-2 p-2">
                  <button
                    onClick={() => onAddBookmark(isSpreadMode ? currentSpread : undefined)}
                    className="w-full py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium"
                  >
                    + Add Bookmark Here
                  </button>
                  {bookmarks.map((bm) => (
                    <div key={bm.id} className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-xs flex justify-between items-center">
                      <button
                        onClick={() => {
                          setChapterIndex(bm.chapterIndex);
                          if (typeof bm.spreadIndex === 'number') setCurrentSpread(bm.spreadIndex);
                          setNavDrawerOpen(false);
                        }}
                        className="text-left"
                      >
                        <p className="font-semibold">{bm.chapterTitle}</p>
                        <p className="text-white/55">Page {bm.virtualPage}</p>
                      </button>
                      <button onClick={() => onDeleteBookmark(bm.id)} aria-label="Delete bookmark">
                        <Trash2 className="w-3.5 h-3.5 opacity-60 hover:text-rose-400" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}
          </aside>
        </div>
      )}

      {/* Cast & Rolling Batch Drawer */}
      <CastDrawer
        open={castDrawerOpen}
        onClose={() => setCastDrawerOpen(false)}
        activeBook={activeBook}
        chapterIndex={chapterIndex}
        characters={characters}
        pendingMerges={pendingMerges}
        aiSettings={aiSettings}
        voiceSettings={voiceSettings}
        setVoiceSettings={setVoiceSettings}
        activeModelId={activeModelId}
        availableVoices={availableVoices}
        phononVoices={phononVoices}
        geminiTextPool={geminiTextPool}
        setGeminiTextPool={setGeminiTextPool}
        geminiTtsPool={geminiTtsPool}
        scanningModels={scanningModels}
        onScanGeminiModels={onScanGeminiModels}
        batchStatus={batchStatus}
        audioCacheEntries={audioCacheEntries}
        audioDownloadStatus={audioDownloadStatus}
        matchingPreset={matchingPreset}
        onApplyPreset={onApplyPreset}
        onPreviewVoice={onPreviewVoice}
        onRunBatch={onRunBatch}
        onPauseBatch={onPauseBatch}
        onDownloadAudioBatch={onDownloadAudioBatch}
        onCancelAudioDownload={onCancelAudioDownload}
        onExportChapterWav={onExportChapterWav}
        onUpdateCharacter={onUpdateCharacter}
        onMergeCharacters={onMergeCharacters}
        onDismissMerge={onDismissMerge}
        chapterSegments={chapterSegments}
        onReassignSpeaker={onReassignSpeaker}
        onJumpToChapter={(idx) => setChapterIndex(idx)}
        undoCount={undoCount}
        onUndoLastEdit={onUndoLastEdit}
        onReanalyzeChapterWithAi={onReanalyzeChapterWithAi}
        glossary={glossary}
        onSaveGlossaryEntry={onSaveGlossaryEntry}
        onDeleteGlossaryEntry={onDeleteGlossaryEntry}
        onSeedGlossary={onSeedGlossary}
        onCleanupAudio={onCleanupAudio}
        onExportPreset={onExportPreset}
        onImportPreset={onImportPreset}
        onImportBundleText={onImportBundleText}
        detectedPov={detectedPov}
        onShowToast={onShowToast}
        onUpdateBookPov={onUpdateBookPov}
        onUpdateNarratorMerge={onUpdateNarratorMerge}
        seriesSharedCast={seriesSharedCast}
        onToggleSeriesSharedCast={onToggleSeriesSharedCast}
      />

      {/* Custom Theme Modal */}
      {customThemeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Custom Theme">
          <div className="fixed inset-0 bg-black/60" onClick={() => setCustomThemeModalOpen(false)} />
          <div className="relative z-10 w-80 p-5 rounded-2xl ar-surface-elevated text-[var(--text)] space-y-4 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold">Custom Theme (Free)</span>
              <button onClick={() => setCustomThemeModalOpen(false)} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <label className="flex justify-between items-center">
              <span>Background</span>
              <input
                type="color"
                value={displaySettings.customBg}
                onChange={(e) => setDisplaySettings((d) => ({ ...d, theme: 'custom', customBg: e.target.value }))}
              />
            </label>
            <label className="flex justify-between items-center">
              <span>Text Color</span>
              <input
                type="color"
                value={displaySettings.customText}
                onChange={(e) => setDisplaySettings((d) => ({ ...d, theme: 'custom', customText: e.target.value }))}
              />
            </label>
            <button
              onClick={() => {
                setDisplaySettings((d) => ({ ...d, theme: 'custom' }));
                setCustomThemeModalOpen(false);
              }}
              className="w-full py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] font-medium"
            >
              Apply Custom Theme
            </button>
          </div>
        </div>
      )}

      {/* In-Book Search Modal (Instant Analyzed + Lazy Full-EPUB Scan!) */}
      {inBookSearchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-16" role="dialog" aria-modal="true" aria-label="Search in book">
          <div className="fixed inset-0 bg-black/60" onClick={() => { rawSearchAbortRef.current?.abort(); setInBookSearchOpen(false); }} />
          <div className="relative z-10 w-full max-w-md p-4 rounded-2xl ar-surface-elevated text-[var(--text)] space-y-3">
            <div className="flex items-center gap-2">
              <Search className="w-4 h-4 opacity-60" />
              <input
                autoFocus
                value={inBookQuery}
                onChange={async (e) => {
                  const q = e.target.value;
                  setInBookQuery(q);
                  if (!rawSearchProgress.running) {
                    setInBookResults(await onSearchInBook(q));
                  }
                }}
                placeholder="Search in book..."
                className="flex-1 bg-transparent text-sm outline-none"
              />
              <button onClick={() => { rawSearchAbortRef.current?.abort(); setInBookSearchOpen(false); }} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            {onSearchRawEpub && (
              <div className="flex items-center justify-between gap-2 text-[11px]">
                {rawSearchProgress.running ? (
                  <>
                    <span className="text-[#93C5FD]">
                      Scanning EPUB... {rawSearchProgress.done} / {rawSearchProgress.total}
                    </span>
                    <button
                      onClick={() => rawSearchAbortRef.current?.abort()}
                      className="px-2 py-1 rounded bg-rose-600/80 text-white font-medium"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    disabled={!inBookQuery.trim()}
                    onClick={async () => {
                      const ctrl = new AbortController();
                      rawSearchAbortRef.current = ctrl;
                      setRawSearchProgress({ running: true, done: 0, total: activeBook.totalChapters });
                      try {
                        const res = await onSearchRawEpub(inBookQuery, ctrl.signal, (done, total) => {
                          setRawSearchProgress({ running: true, done, total });
                        });
                        setInBookResults(res);
                      } finally {
                        setRawSearchProgress({ running: false, done: 0, total: 0 });
                        rawSearchAbortRef.current = null;
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#5C9CE6]/20 border border-[#5C9CE6]/40 text-[#93C5FD] disabled:opacity-40"
                  >
                    Scan all {activeBook.totalChapters} EPUB chapters
                  </button>
                )}
              </div>
            )}
            <div className="max-h-72 overflow-y-auto space-y-2">
              {inBookQuery.trim() && !rawSearchProgress.running && inBookResults.length === 0 && (
                <p className="text-xs text-white/50 py-4 text-center">No matches found in analyzed chapters — try full EPUB scan.</p>
              )}
              {inBookResults.map((r, i) => (
                <button
                  key={i}
                  onClick={() => {
                    rawSearchAbortRef.current?.abort();
                    setChapterIndex(r.chapterIndex);
                    setInBookSearchOpen(false);
                  }}
                  className="w-full text-left p-2.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--chip-hover)] text-xs"
                >
                  <span className="text-[#5C9CE6] font-semibold">Ch. {r.chapterIndex + 1}</span>
                  <p className="opacity-80 line-clamp-2 mt-0.5">{r.text}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <ListenFocusOverlay
        open={focusOverlayOpen}
        onClose={() => setFocusOverlayOpen(false)}
        bookTitle={activeBook.title}
        chapterTitle={
          activeBook.chapters?.[narrationChapterIndex]?.title ||
          `Chapter ${narrationChapterIndex + 1}`
        }
        segments={narrationSegments.length > 0 ? narrationSegments : chapterSegments}
        activeSegmentIdx={activeSegmentIdx}
        ttsPlaying={ttsPlaying}
        globalRate={voiceSettings.globalRate || 1.0}
        environmentLabel={voiceSettings.ambientEnabled ? (voiceSettings.ambientMode === 'auto' ? chapterEnvironment : voiceSettings.ambientMode || '') : ''}
        getSpeakerInfo={getSpeakerInfo}
        onPlayPause={() => {
          if (ttsPlaying) onStopTts(false);
          else onStartTts(chapterIndex === narrationChapterIndex ? activeSegmentIdx : -1);
        }}
        onPrev={() => onStartTts(chapterIndex === narrationChapterIndex ? Math.max(0, activeSegmentIdx - 1) : -1)}
        onNext={() => onStartTts(chapterIndex === narrationChapterIndex ? Math.min(chapterSegments.length - 1, activeSegmentIdx + 1) : -1)}
        onRewind10={onRewind10}
        loopA={loopA}
        loopB={loopB}
        onToggleLoop={onToggleLoop}
        onSpeedChange={(rate) => onLiveSpeedChange?.(rate)}
      />
    </div>
  );
}
