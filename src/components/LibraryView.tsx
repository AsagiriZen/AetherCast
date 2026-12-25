import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  Folder,
  FolderPlus,
  Grid,
  Headphones,
  Keyboard,
  Layers,
  Library,
  List,
  Menu,
  MoreVertical,
  Palette,
  Play,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import type { AppSettings, BookRecord, SeriesRecord, ShelfRecord } from '../types';
import type { AppSurfaceMeta, AppThemeMeta } from '../themes';
import ThemePicker from './ThemePicker';

interface LibraryViewProps {
  books: BookRecord[];
  seriesList: SeriesRecord[];
  shelves: ShelfRecord[];
  appSettings: AppSettings;
  onSelectAppTheme: (theme: AppThemeMeta) => void;
  onSelectSurface: (surface: AppSurfaceMeta) => void;
  onSelectAccent: (hex: string) => void;
  loading?: boolean;
  onOpenBook: (book: BookRecord) => void;
  onImportClick: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onCreateSeries: (name: string) => void;
  onDeleteSeries: (id: string) => void;
  onAssignBookToSeries: (book: BookRecord, seriesId: string | null, volNum: number | null) => void;
  onCreateShelf: (name: string) => void;
  onDeleteBooks: (bookIds: string[]) => void;
}

type DisplayItem =
  | { kind: 'series'; series: SeriesRecord; books: BookRecord[] }
  | { kind: 'book'; book: BookRecord };

export default function LibraryView({
  books,
  seriesList,
  shelves,
  appSettings,
  onSelectAppTheme,
  onSelectSurface,
  onSelectAccent,
  loading = false,
  onOpenBook,
  onImportClick,
  onOpenSettings,
  onOpenShortcuts,
  onCreateSeries,
  onDeleteSeries,
  onAssignBookToSeries,
  onCreateShelf,
  onDeleteBooks
}: LibraryViewProps) {
  const [activeSeriesId, setActiveSeriesId] = useState<string | null>(null);
  const [activeShelfId, setActiveShelfId] = useState<string | null>(null);
  const [libFilter, setLibFilter] = useState<'all' | 'reading' | 'unread' | 'finished'>('all');
  const [groupBySeries, setGroupBySeries] = useState(true);
  const [libViewMode, setLibViewMode] = useState<'grid' | 'list'>('grid');
  const [libSearchOpen, setLibSearchOpen] = useState(false);
  const [libSearchQuery, setLibSearchQuery] = useState('');
  const [libSort, setLibSort] = useState<'recent' | 'title' | 'author'>('recent');
  const [libDrawerOpen, setLibDrawerOpen] = useState(false);
  const [libMenuOpen, setLibMenuOpen] = useState(false);
  const [themePopoverOpen, setThemePopoverOpen] = useState(false);
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(new Set());
  const [newShelfName, setNewShelfName] = useState('');
  const [seriesModalOpen, setSeriesModalOpen] = useState(false);
  const [newSeriesName, setNewSeriesName] = useState('');
  const [assignSeriesBook, setAssignSeriesBook] = useState<BookRecord | null>(null);
  const [assignVolDraft, setAssignVolDraft] = useState<string>('');
  const [focusedIdx, setFocusedIdx] = useState(0);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const statusCounts = useMemo(() => {
    const counts = { all: books.length, reading: 0, unread: 0, finished: 0, castReady: 0 };
    for (const b of books) {
      if (b.status === 'reading') counts.reading++;
      else if (b.status === 'finished') counts.finished++;
      else counts.unread++;
      if ((b.highestAnalyzedChapter ?? -1) >= 0) counts.castReady++;
    }
    return counts;
  }, [books]);

  const filteredBooks = useMemo(() => {
    return books
      .filter((b) => {
        if (activeSeriesId && b.seriesId !== activeSeriesId) return false;
        if (activeShelfId && !(b.shelfIds || []).includes(activeShelfId)) return false;
        if (libFilter !== 'all' && b.status !== libFilter) return false;
        if (libSearchQuery.trim()) {
          const q = libSearchQuery.toLowerCase();
          return b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q);
        }
        return true;
      })
      .sort((a, b) => {
        if (activeSeriesId) return (a.volumeNumber || 999) - (b.volumeNumber || 999);
        if (libSort === 'title') return a.title.localeCompare(b.title);
        if (libSort === 'author') return a.author.localeCompare(b.author);
        return (b.lastReadAt || 0) - (a.lastReadAt || 0);
      });
  }, [books, activeSeriesId, activeShelfId, libFilter, libSearchQuery, libSort]);

  const libraryDisplayItems: DisplayItem[] = useMemo(() => {
    if (!groupBySeries || activeSeriesId || libViewMode === 'list') {
      return filteredBooks.map((b) => ({ kind: 'book', book: b }));
    }
    const items: DisplayItem[] = [];
    const seenSeries = new Set<string>();
    for (const b of filteredBooks) {
      if (b.seriesId) {
        if (!seenSeries.has(b.seriesId)) {
          seenSeries.add(b.seriesId);
          const ser = seriesList.find((s) => s.id === b.seriesId) || {
            id: b.seriesId,
            name: 'Series',
            createdAt: 0
          };
          const serBooks = filteredBooks
            .filter((x) => x.seriesId === b.seriesId)
            .sort((a, c) => (a.volumeNumber || 999) - (c.volumeNumber || 999));
          items.push({ kind: 'series', series: ser, books: serBooks });
        }
      } else {
        items.push({ kind: 'book', book: b });
      }
    }
    return items;
  }, [filteredBooks, groupBySeries, activeSeriesId, libViewMode, seriesList]);

  const safeFocusedIdx = Math.max(0, Math.min(focusedIdx, Math.max(0, libraryDisplayItems.length - 1)));

  const getColCount = () => {
    if (libViewMode === 'list' || !gridRef.current) return 1;
    const cols = window.getComputedStyle(gridRef.current).gridTemplateColumns.split(' ').filter(Boolean).length;
    return Math.max(1, cols);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setLibSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 20);
        return;
      }

      if (e.key === 'Escape') {
        if (assignSeriesBook) { setAssignSeriesBook(null); return; }
        if (seriesModalOpen) { setSeriesModalOpen(false); return; }
        if (themePopoverOpen) { setThemePopoverOpen(false); return; }
        if (libMenuOpen) { setLibMenuOpen(false); return; }
        if (libDrawerOpen) { setLibDrawerOpen(false); return; }
        if (libSearchOpen) { setLibSearchOpen(false); setLibSearchQuery(''); return; }
        if (multiSelect) { setMultiSelect(false); setSelectedBookIds(new Set()); return; }
        if (activeSeriesId) { setActiveSeriesId(null); return; }
        return;
      }

      if (inInput || seriesModalOpen || assignSeriesBook || libDrawerOpen) return;

      const total = libraryDisplayItems.length;
      if (e.key === '/') {
        e.preventDefault();
        setLibSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 20);
      } else if (e.key === 'v' || e.key === 'V') {
        setLibViewMode((m) => (m === 'grid' ? 'list' : 'grid'));
      } else if (e.key === 'g' || e.key === 'G') {
        setGroupBySeries((g) => !g);
      } else if (e.key === 'i' || e.key === 'I') {
        onImportClick();
      } else if (e.key === 'm' || e.key === 'M') {
        setLibDrawerOpen(true);
      } else if (e.key === 's' || e.key === 'S') {
        onOpenSettings();
      } else if ((e.key === 'c' || e.key === 'C') && books[0]) {
        onOpenBook(books[0]);
      } else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
        if (activeSeriesId) {
          e.preventDefault();
          setActiveSeriesId(null);
        }
      } else if (total > 0 && ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const cols = getColCount();
        let next = safeFocusedIdx;
        if (e.key === 'ArrowRight') next = Math.min(total - 1, safeFocusedIdx + 1);
        else if (e.key === 'ArrowLeft') next = Math.max(0, safeFocusedIdx - 1);
        else if (e.key === 'ArrowDown') next = Math.min(total - 1, safeFocusedIdx + cols);
        else if (e.key === 'ArrowUp') next = Math.max(0, safeFocusedIdx - cols);
        setFocusedIdx(next);
        itemRefs.current[next]?.focus();
      } else if (e.key === 'Enter' && total > 0 && document.activeElement === document.body) {
        const it = libraryDisplayItems[safeFocusedIdx];
        if (it?.kind === 'series') setActiveSeriesId(it.series.id);
        else if (it?.kind === 'book') onOpenBook(it.book);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    activeSeriesId,
    assignSeriesBook,
    books,
    safeFocusedIdx,
    libDrawerOpen,
    libMenuOpen,
    libSearchOpen,
    libraryDisplayItems,
    multiSelect,
    onImportClick,
    onOpenBook,
    onOpenSettings,
    seriesModalOpen,
    themePopoverOpen
  ]);

  const activeHeaderTitle = activeSeriesId
    ? seriesList.find((s) => s.id === activeSeriesId)?.name || 'Series'
    : activeShelfId
      ? shelves.find((s) => s.id === activeShelfId)?.name || 'Shelf'
      : 'AetherReads';

  const heroBook = !activeSeriesId && !activeShelfId && libFilter === 'all' && !libSearchQuery ? books[0] : null;
  const heroPct =
    heroBook && heroBook.totalChapters > 0
      ? Math.min(100, Math.round((((heroBook.currentChapterIndex || 0) + 1) / heroBook.totalChapters) * 100))
      : 0;
  const heroRemaining = heroBook
    ? Math.max(0, heroBook.totalChapters - ((heroBook.currentChapterIndex || 0) + 1))
    : 0;
  const heroAnalyzed = heroBook ? Math.max(0, (heroBook.highestAnalyzedChapter ?? -1) + 1) : 0;

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[var(--bg)] text-[var(--text)] overflow-x-hidden">
      {/* Frosted Studio Top Bar */}
      <header className="sticky top-0 z-30 min-h-[3.85rem] pt-[env(safe-area-inset-top)] px-3 sm:px-6 ar-header flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {activeSeriesId ? (
            <button
              onClick={() => setActiveSeriesId(null)}
              aria-label="Back to All Books"
              className="p-2 rounded-xl hover:bg-[var(--chip-hover)] transition"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : (
            <button
              onClick={() => setLibDrawerOpen(true)}
              aria-label="Open library drawer"
              className="p-2 rounded-xl hover:bg-[var(--chip-hover)] transition"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          {!libSearchOpen && (
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-sm border border-[var(--border)]"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <BookOpen className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h1 className="text-[15px] sm:text-base font-semibold tracking-tight truncate leading-tight">
                  {activeHeaderTitle}
                </h1>
                {!activeSeriesId && !activeShelfId && (
                  <p className="text-[10px] text-[var(--text-dim)] leading-tight hidden sm:block">
                    Full-Cast Local Audiobook Reader
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {libSearchOpen ? (
          <div className="flex-1 max-w-md relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-dim)] pointer-events-none" />
            <input
              ref={searchInputRef}
              autoFocus
              value={libSearchQuery}
              onChange={(e) => setLibSearchQuery(e.target.value)}
              placeholder="Search title or author..."
              aria-label="Search library"
              className="w-full ar-input pl-9 pr-3 py-2 rounded-xl text-sm"
            />
          </div>
        ) : (
          <button
            onClick={() => {
              setLibSearchOpen(true);
              setTimeout(() => searchInputRef.current?.focus(), 20);
            }}
            className="hidden md:flex items-center gap-2.5 px-3.5 py-2 rounded-full ar-input text-xs text-[var(--text-dim)] w-72 hover:border-[var(--border-strong)]"
            aria-label="Search books"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="flex-1 text-left">Search your library...</span>
            <kbd className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-[var(--kbd-bg)] text-[var(--text-muted)]">/</kbd>
          </button>
        )}

        <div className="flex items-center gap-1 relative">
          <button
            onClick={() => {
              setLibSearchOpen((v) => !v);
              if (libSearchOpen) setLibSearchQuery('');
              else setTimeout(() => searchInputRef.current?.focus(), 20);
            }}
            className={`p-2 rounded-xl hover:bg-[var(--chip-hover)] transition ${libSearchOpen ? '' : 'md:hidden'}`}
            aria-label="Search books"
            title="Search (/)"
          >
            {libSearchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
          </button>

          <button
            onClick={() => {
              setThemePopoverOpen((o) => !o);
              setLibMenuOpen(false);
            }}
            aria-label="Switch theme"
            title="Themes"
            className={`p-2 rounded-xl transition ${
              themePopoverOpen
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'hover:bg-[var(--chip-hover)]'
            }`}
          >
            <Palette className="w-[18px] h-[18px]" />
          </button>

          {!activeSeriesId && (
            <button
              onClick={() => setGroupBySeries((g) => !g)}
              aria-label="Toggle group by series"
              aria-pressed={groupBySeries}
              className={`p-2 rounded-xl transition hidden sm:inline-flex ${
                groupBySeries
                  ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'hover:bg-[var(--chip-hover)]'
              }`}
              title="Group by Series (G)"
            >
              <Library className="w-[18px] h-[18px]" />
            </button>
          )}
          <button
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Settings (S)"
            className="p-2 rounded-xl hover:bg-[var(--chip-hover)] transition hidden sm:inline-flex"
          >
            <Settings className="w-[18px] h-[18px]" />
          </button>
          <button
            onClick={onOpenShortcuts}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="p-2 rounded-xl hover:bg-[var(--chip-hover)] transition hidden lg:inline-flex"
          >
            <Keyboard className="w-[18px] h-[18px]" />
          </button>
          <button
            onClick={() => {
              setLibMenuOpen((v) => !v);
              setThemePopoverOpen(false);
            }}
            aria-label="Library options"
            className="p-2 rounded-xl hover:bg-[var(--chip-hover)] transition"
          >
            <MoreVertical className="w-[18px] h-[18px]" />
          </button>

          {themePopoverOpen && (
            <div className="fixed sm:absolute right-3 sm:right-0 top-[calc(3.9rem+env(safe-area-inset-top))] sm:top-12 w-72 max-w-[calc(100vw-24px)] p-3.5 rounded-2xl ar-surface-elevated z-50 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">App Theme</span>
                <button
                  onClick={() => setThemePopoverOpen(false)}
                  aria-label="Close theme picker"
                  className="p-1 rounded-lg hover:bg-[var(--chip-hover)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <ThemePicker
                compact
                value={appSettings.appTheme || 'obsidian'}
                surfaceMode={appSettings.appSurfaceMode}
                accentColor={appSettings.appAccentColor}
                onChange={(t) => onSelectAppTheme(t)}
                onSelectSurface={(s) => onSelectSurface(s)}
                onSelectAccent={(hex) => onSelectAccent(hex)}
              />
            </div>
          )}

          {libMenuOpen && (
            <div className="absolute right-0 top-12 w-56 p-1.5 rounded-2xl ar-surface-elevated text-sm z-40">
              <button
                onClick={() => {
                  setLibViewMode((m) => (m === 'grid' ? 'list' : 'grid'));
                  setLibMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
              >
                {libViewMode === 'grid' ? <List className="w-4 h-4" /> : <Grid className="w-4 h-4" />}
                {libViewMode === 'grid' ? 'List View (V)' : 'Grid View (V)'}
              </button>
              <button
                onClick={() => {
                  setMultiSelect((m) => !m);
                  setSelectedBookIds(new Set());
                  setLibMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
              >
                <CheckSquare className="w-4 h-4" /> Multi-Select
              </button>
              <button
                onClick={() => {
                  setSeriesModalOpen(true);
                  setLibMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
              >
                <Folder className="w-4 h-4" /> Manage Series
              </button>
              <button
                onClick={() => {
                  setLibSort((s) => (s === 'recent' ? 'title' : s === 'title' ? 'author' : 'recent'));
                  setLibMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
              >
                <Layers className="w-4 h-4" /> Sort: <span className="capitalize font-medium">{libSort}</span>
              </button>
              <div className="my-1 border-t border-[var(--border)]" />
              <button
                onClick={() => {
                  onOpenSettings();
                  setLibMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
              >
                <Settings className="w-4 h-4" /> Settings (S)
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-7 pb-28 space-y-6">
        {/* Multi-Select Batch Bar */}
        {multiSelect && selectedBookIds.size > 0 && (
          <div className="p-3 rounded-2xl ar-surface flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold px-1">{selectedBookIds.size} selected</span>
            <div className="flex items-center gap-2">
              <select
                defaultValue=""
                onChange={(e) => {
                  const sId = e.target.value;
                  for (const id of selectedBookIds) {
                    const b = books.find((x) => x.bookId === id);
                    if (b) onAssignBookToSeries(b, sId || null, b.volumeNumber);
                  }
                  setSelectedBookIds(new Set());
                  setMultiSelect(false);
                }}
                className="ar-input px-2.5 py-1.5 rounded-xl text-xs"
              >
                <option value="" disabled>Assign to Series...</option>
                <option value="">Remove from Series</option>
                {seriesList.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <button
                onClick={() => {
                  onDeleteBooks(Array.from(selectedBookIds));
                  setSelectedBookIds(new Set());
                  setMultiSelect(false);
                }}
                className="px-3.5 py-1.5 rounded-xl ar-btn-accent font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        )}

        {/* Cinematic Continue Reading Spotlight */}
        {heroBook && (
          <section className="relative rounded-3xl overflow-hidden border border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--surface)] shadow-[var(--shadow-elevated)] transition-all">
            {/* Subtle blurred cover ambient backdrop */}
            <img
              src={heroBook.coverDataUrl}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 w-full h-full object-cover blur-3xl scale-125 opacity-[0.18] pointer-events-none select-none"
            />
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background:
                  'linear-gradient(120deg, var(--surface) 0%, transparent 55%, var(--glow) 100%)'
              }}
            />
            <div className="relative z-10 p-5 sm:p-7 flex flex-col sm:flex-row items-start sm:items-center gap-5 sm:gap-7">
              <button
                onClick={() => onOpenBook(heroBook)}
                className="group relative shrink-0 rounded-2xl overflow-hidden shadow-2xl ring-1 ring-white/15 focus-visible:outline-none"
              >
                <img
                  src={heroBook.coverDataUrl}
                  alt={heroBook.title}
                  loading="lazy"
                  decoding="async"
                  className="w-24 h-36 sm:w-28 sm:h-[168px] object-cover group-hover:scale-[1.04] transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition flex items-center justify-center">
                  <span className="w-10 h-10 rounded-full bg-black/65 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 scale-90 group-hover:scale-100 transition backdrop-blur-sm">
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </span>
                </div>
              </button>

              <div className="flex-1 min-w-0 space-y-2.5 w-full">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <Headphones className="w-3 h-3" /> Continue Reading
                  </span>
                  {heroAnalyzed > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--chip-bg)] border border-[var(--border)] text-[10px] font-medium text-[var(--text-muted)]">
                      <Sparkles className="w-3 h-3" style={{ color: 'var(--accent-2)' }} />
                      {heroAnalyzed} ch. cast ready
                    </span>
                  )}
                </div>

                <div className="space-y-1">
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight line-clamp-2 leading-tight">
                    {heroBook.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--text-muted)] truncate">
                    {heroBook.author}
                  </p>
                </div>

                <div className="pt-1 space-y-1.5 max-w-md">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span className="font-medium text-[var(--text)]">
                      Chapter {(heroBook.currentChapterIndex || 0) + 1}{' '}
                      <span className="text-[var(--text-dim)] font-normal">
                        of {heroBook.totalChapters}
                      </span>
                    </span>
                    <span className="font-mono">
                      {heroPct}%{heroRemaining > 0 ? ` · ${heroRemaining} left` : ''}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--chip-hover)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(4, heroPct)}%`, backgroundColor: 'var(--accent)' }}
                    />
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={() => onOpenBook(heroBook)}
                    className="px-5 py-2.5 rounded-xl ar-btn-accent text-xs font-semibold inline-flex items-center gap-2"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" /> Resume Reading
                  </button>
                  <button
                    onClick={onImportClick}
                    className="px-4 py-2.5 rounded-xl bg-[var(--chip-bg)] hover:bg-[var(--chip-hover)] border border-[var(--border)] text-xs font-medium inline-flex items-center gap-1.5 transition"
                  >
                    <Upload className="w-3.5 h-3.5" /> Import EPUB
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Quick Library Pulse Strip (compact reading overview) */}
        {!activeSeriesId && books.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[
              { label: 'Total Books', val: statusCounts.all, icon: BookOpen },
              { label: 'Reading Now', val: statusCounts.reading, icon: Headphones },
              { label: 'Finished', val: statusCounts.finished, icon: CheckCircle2 },
              { label: 'Cast Ready', val: statusCounts.castReady, icon: Sparkles }
            ].map((stat) => {
              const Icon = stat.icon;
              return (
                <div
                  key={stat.label}
                  className="px-3.5 py-3 rounded-2xl bg-[var(--surface)] border border-[var(--border)] flex items-center gap-3"
                >
                  <div
                    className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-bold leading-none font-mono">{stat.val}</p>
                    <p className="text-[10px] text-[var(--text-dim)] mt-1 truncate">{stat.label}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Filter Bar, Shelf Chips & View Controls */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {!activeSeriesId ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(['all', 'reading', 'unread', 'finished'] as const).map((chip) => (
                  <button
                    key={chip}
                    onClick={() => {
                      setLibFilter(chip);
                      setActiveShelfId(null);
                    }}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium capitalize whitespace-nowrap flex items-center gap-1.5 ${
                      libFilter === chip && !activeShelfId ? 'ar-pill-active' : 'ar-pill'
                    }`}
                  >
                    <span>{chip}</span>
                    <span
                      className={`text-[10px] font-mono ${
                        libFilter === chip && !activeShelfId ? 'opacity-85' : 'opacity-60'
                      }`}
                    >
                      {statusCounts[chip]}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-xs text-[var(--text-muted)]">
                {filteredBooks.length} {filteredBooks.length === 1 ? 'volume' : 'volumes'}
              </span>
            )}

            <div className="flex items-center gap-1.5">
              <button
                onClick={() =>
                  setLibSort((s) => (s === 'recent' ? 'title' : s === 'title' ? 'author' : 'recent'))
                }
                className="px-3 py-1.5 rounded-xl ar-pill text-xs font-medium capitalize hidden sm:inline-flex items-center gap-1.5"
                title="Change sort order"
              >
                <Layers className="w-3.5 h-3.5" /> {libSort}
              </button>
              <div className="flex items-center p-0.5 rounded-xl bg-[var(--chip-bg)] border border-[var(--border)]">
                <button
                  onClick={() => setLibViewMode('grid')}
                  aria-label="Grid view"
                  className={`p-1.5 rounded-lg transition ${
                    libViewMode === 'grid'
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--text-dim)]'
                  }`}
                >
                  <Grid className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => setLibViewMode('list')}
                  aria-label="List view"
                  className={`p-1.5 rounded-lg transition ${
                    libViewMode === 'list'
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--text-dim)]'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
              {!heroBook && (
                <button
                  onClick={onImportClick}
                  className="px-3.5 py-1.5 rounded-xl ar-btn-accent text-xs font-semibold hidden sm:inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" /> Import EPUB
                </button>
              )}
            </div>
          </div>

          {/* Inline Shelf Quick-Switch Pills */}
          {!activeSeriesId && shelves.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)] pr-1 shrink-0">
                Shelves
              </span>
              {shelves.map((sh) => (
                <button
                  key={sh.id}
                  onClick={() => setActiveShelfId((prev) => (prev === sh.id ? null : sh.id))}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition border ${
                    activeShelfId === sh.id
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]'
                      : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--chip-hover)]'
                  }`}
                >
                  {sh.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Books & Stacked Series */}
        {loading ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3 text-[var(--text-dim)]">
            <div
              className="w-8 h-8 rounded-full border-2 border-t-transparent animate-spin"
              style={{ borderColor: 'var(--accent)', borderTopColor: 'transparent' }}
            />
            <p className="text-xs">Loading your library...</p>
          </div>
        ) : libraryDisplayItems.length === 0 ? (
          <div className="py-20 px-6 rounded-3xl bg-[var(--surface)] border-2 border-dashed border-[var(--border)] text-center space-y-3">
            <div
              className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <BookOpen className="w-7 h-7" />
            </div>
            <h3 className="text-base font-semibold">Your shelf is waiting</h3>
            <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto leading-relaxed">
              Drop any DRM-free <code className="font-mono">.epub</code> file right onto this page — books, character casts, and audio live 100% locally in your browser.
            </p>
            <button
              onClick={onImportClick}
              className="mt-2 px-5 py-2.5 rounded-xl ar-btn-accent text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Import EPUB
            </button>
          </div>
        ) : libViewMode === 'grid' ? (
          <div
            ref={gridRef}
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 sm:gap-5"
          >
            {libraryDisplayItems.map((item, idx) => {
              if (item.kind === 'series') {
                const topBook = item.books[0];
                return (
                  <button
                    key={item.series.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() => setActiveSeriesId(item.series.id)}
                    className="group text-left relative pt-2.5 rounded-2xl transition-transform duration-200 hover:-translate-y-0.5"
                  >
                    <div className="absolute top-0 left-3.5 right-3.5 h-4 rounded-t-xl bg-[var(--surface-3)] border border-[var(--border)]" />
                    <div className="absolute top-1.5 left-2 right-2 h-4 rounded-t-xl bg-[var(--surface-2)] border border-[var(--border)]" />
                    <div className="relative rounded-2xl overflow-hidden ar-card">
                      <div className="aspect-[2/3] relative overflow-hidden">
                        <img
                          src={topBook.coverDataUrl}
                          alt={item.series.name}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                        />
                        <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/70 text-white text-[10px] font-semibold backdrop-blur-md">
                          {item.books.length} vols
                        </span>
                      </div>
                      <div className="p-3">
                        <h3 className="text-[13px] font-semibold line-clamp-2 leading-snug">
                          {item.series.name}
                        </h3>
                        <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                          {topBook.author}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              }

              const b = item.book;
              const isSel = selectedBookIds.has(b.bookId);
              const pct =
                b.totalChapters > 0 && (b.currentChapterIndex || 0) > 0
                  ? Math.min(100, Math.round((((b.currentChapterIndex || 0) + 1) / b.totalChapters) * 100))
                  : 0;
              const hasCast = (b.highestAnalyzedChapter ?? -1) >= 0;
              return (
                <div
                  key={b.bookId}
                  className={`group rounded-2xl overflow-hidden ar-card relative transition-all duration-200 hover:-translate-y-0.5 ${
                    isSel ? 'ring-2 ring-[var(--accent)]' : ''
                  }`}
                >
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() => {
                      if (multiSelect) {
                        setSelectedBookIds((prev) => {
                          const n = new Set(prev);
                          if (n.has(b.bookId)) n.delete(b.bookId);
                          else n.add(b.bookId);
                          return n;
                        });
                      } else {
                        onOpenBook(b);
                      }
                    }}
                    className="w-full text-left block"
                  >
                    <div className="aspect-[2/3] relative overflow-hidden bg-[var(--surface-2)]">
                      <img
                        src={b.coverDataUrl}
                        alt={b.title}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-60 group-hover:opacity-80 transition pointer-events-none" />
                      {b.volumeNumber && (
                        <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/70 text-[10px] font-semibold text-white backdrop-blur-md">
                          Vol. {b.volumeNumber}
                        </span>
                      )}
                      {hasCast && (
                        <span
                          title="Cast script ready"
                          className="absolute bottom-3 left-2.5 px-2 py-0.5 rounded-full bg-black/70 text-[9px] font-semibold text-white backdrop-blur-md inline-flex items-center gap-1"
                        >
                          <Sparkles className="w-2.5 h-2.5 text-amber-300" /> Cast
                        </span>
                      )}
                      <span className="absolute bottom-3 right-2.5 px-2 py-0.5 rounded-full bg-black/70 text-[9px] font-mono text-white/95 backdrop-blur-md">
                        {pct > 0 ? `${pct}%` : `Ch. ${(b.currentChapterIndex || 0) + 1}`}
                      </span>
                      {pct > 0 && (
                        <div className="absolute bottom-0 inset-x-0 h-1 bg-black/45">
                          <div
                            className="h-full"
                            style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }}
                          />
                        </div>
                      )}
                    </div>
                    <div className="p-3">
                      <h3 className="text-[13px] font-semibold line-clamp-2 leading-snug">
                        {b.title}
                      </h3>
                      <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {b.author}
                      </p>
                      <p className="text-[10px] text-[var(--text-dim)] font-mono mt-1.5">
                        Ch. {(b.currentChapterIndex || 0) + 1} / {b.totalChapters}
                      </p>
                    </div>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setAssignSeriesBook(b);
                      setAssignVolDraft(b.volumeNumber ? String(b.volumeNumber) : '');
                    }}
                    aria-label={`Series & options for ${b.title}`}
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 text-white hover:bg-black/80 backdrop-blur-sm opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition active:scale-95"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredBooks.map((b, idx) => {
              const pct =
                b.totalChapters > 0
                  ? Math.min(100, Math.round((((b.currentChapterIndex || 0) + 1) / b.totalChapters) * 100))
                  : 0;
              return (
                <div
                  key={b.bookId}
                  className="p-2.5 rounded-2xl ar-card flex items-center gap-3 hover:border-[var(--border-strong)] transition"
                >
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() => onOpenBook(b)}
                    className="flex-1 flex items-center gap-3.5 text-left min-w-0 rounded-xl"
                  >
                    <img
                      src={b.coverDataUrl}
                      alt={b.title}
                      loading="lazy"
                      decoding="async"
                      className="w-12 h-[68px] rounded-lg object-cover shrink-0 shadow"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-sm font-semibold truncate">{b.title}</p>
                      <p className="text-xs text-[var(--text-muted)] truncate">{b.author}</p>
                      <div className="flex items-center gap-2 max-w-xs">
                        <div className="flex-1 h-1 rounded-full bg-[var(--chip-hover)] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${Math.max(3, pct)}%`, backgroundColor: 'var(--accent)' }}
                          />
                        </div>
                        <span className="text-[10px] text-[var(--text-dim)] font-mono shrink-0">
                          Ch. {(b.currentChapterIndex || 0) + 1}/{b.totalChapters}
                          {b.storageBackend ? ` · ${b.storageBackend.toUpperCase()}` : ''}
                        </span>
                      </div>
                    </div>
                  </button>
                  <button
                    onClick={() => {
                      setAssignSeriesBook(b);
                      setAssignVolDraft(b.volumeNumber ? String(b.volumeNumber) : '');
                    }}
                    aria-label={`Series & options for ${b.title}`}
                    className="p-2 rounded-xl hover:bg-[var(--chip-hover)]"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Subtle local-first drop hint footer */}
        {books.length > 0 && (
          <div className="pt-2 text-center">
            <p className="text-[11px] text-[var(--text-dim)] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)]">
              <Upload className="w-3 h-3" />
              Drop a DRM-free <code className="font-mono">.epub</code> anywhere to add it · 100% local &amp; private
            </p>
          </div>
        )}
      </main>

      {/* Mobile Import FAB */}
      <button
        onClick={onImportClick}
        aria-label="Import EPUB file"
        className="sm:hidden fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-5 z-30 w-14 h-14 rounded-2xl ar-btn-accent flex items-center justify-center"
        title="Import EPUB (I)"
      >
        <Plus className="w-6 h-6" />
      </button>

      {/* Left Library Drawer */}
      {libDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Library Navigation"
        >
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={() => setLibDrawerOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-[100dvh] bg-[var(--surface)] text-[var(--text)] border-r border-[var(--border)] px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col shadow-2xl overscroll-contain">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--border)]">
              <span className="font-semibold text-base flex items-center gap-2.5">
                <span
                  className="w-7 h-7 rounded-lg flex items-center justify-center"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <BookOpen className="w-4 h-4" />
                </span>
                AetherReads
              </span>
              <button
                onClick={() => setLibDrawerOpen(false)}
                aria-label="Close drawer"
                className="p-1.5 rounded-xl hover:bg-[var(--chip-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto py-3 space-y-1 text-sm">
              <button
                onClick={() => {
                  setActiveSeriesId(null);
                  setActiveShelfId(null);
                  setLibFilter('all');
                  setLibDrawerOpen(false);
                }}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between ${
                  !activeSeriesId && !activeShelfId && libFilter === 'all'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'hover:bg-[var(--chip-hover)]'
                }`}
              >
                <span>All Books</span>
                <span className="font-mono text-[11px] opacity-70">{books.length}</span>
              </button>
              {(['reading', 'unread', 'finished'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => {
                    setActiveSeriesId(null);
                    setActiveShelfId(null);
                    setLibFilter(f);
                    setLibDrawerOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl text-xs capitalize flex items-center justify-between ${
                    libFilter === f
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'hover:bg-[var(--chip-hover)]'
                  }`}
                >
                  <span>{f}</span>
                  <span className="font-mono text-[11px] opacity-60">{statusCounts[f]}</span>
                </button>
              ))}

              {appSettings.showSeriesInDrawer && seriesList.length > 0 && (
                <div className="pt-3 mt-2 border-t border-[var(--border)]">
                  <p className="px-3 text-[10px] font-semibold text-[var(--text-dim)] uppercase tracking-wider mb-1.5">
                    Series
                  </p>
                  {seriesList.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => {
                        setActiveSeriesId(s.id);
                        setActiveShelfId(null);
                        setLibDrawerOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs truncate ${
                        activeSeriesId === s.id
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                          : 'hover:bg-[var(--chip-hover)]'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="pt-3 mt-2 border-t border-[var(--border)]">
                <p className="px-3 text-[10px] font-semibold text-[var(--text-dim)] uppercase tracking-wider mb-1.5">
                  Shelves
                </p>
                {shelves.map((sh) => (
                  <button
                    key={sh.id}
                    onClick={() => {
                      setActiveShelfId(sh.id);
                      setActiveSeriesId(null);
                      setLibDrawerOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs truncate ${
                      activeShelfId === sh.id
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                        : 'hover:bg-[var(--chip-hover)]'
                    }`}
                  >
                    {sh.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--border)] flex gap-2">
              <input
                value={newShelfName}
                onChange={(e) => setNewShelfName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newShelfName.trim()) {
                    onCreateShelf(newShelfName.trim());
                    setNewShelfName('');
                  }
                }}
                placeholder="New shelf..."
                className="flex-1 ar-input px-3 py-2 rounded-xl text-xs"
              />
              <button
                onClick={() => {
                  if (!newShelfName.trim()) return;
                  onCreateShelf(newShelfName.trim());
                  setNewShelfName('');
                }}
                aria-label="Create shelf"
                className="px-3 py-2 rounded-xl ar-btn-accent"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Manage Series Modal */}
      {seriesModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Manage Series"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setSeriesModalOpen(false)}
          />
          <div className="relative z-10 w-96 max-w-full p-5 rounded-2xl ar-surface-elevated space-y-4 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold">Manage Series</span>
              <button
                onClick={() => setSeriesModalOpen(false)}
                aria-label="Close"
                className="p-1 rounded-lg hover:bg-[var(--chip-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={newSeriesName}
                onChange={(e) => setNewSeriesName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newSeriesName.trim()) {
                    onCreateSeries(newSeriesName.trim());
                    setNewSeriesName('');
                  }
                }}
                placeholder="New series name..."
                className="flex-1 ar-input px-3 py-2 rounded-xl text-xs"
              />
              <button
                onClick={() => {
                  if (!newSeriesName.trim()) return;
                  onCreateSeries(newSeriesName.trim());
                  setNewSeriesName('');
                }}
                className="px-3.5 py-2 rounded-xl ar-btn-accent text-xs font-semibold"
              >
                Create
              </button>
            </div>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {seriesList.map((s) => (
                <div
                  key={s.id}
                  className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] flex justify-between items-center text-xs"
                >
                  <span className="truncate pr-2">{s.name}</span>
                  <button
                    onClick={() => onDeleteSeries(s.id)}
                    aria-label={`Delete series ${s.name}`}
                    className="text-[var(--text-dim)] hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Assign Book to Series / Delete Modal */}
      {assignSeriesBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Book Options"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setAssignSeriesBook(null)}
          />
          <div className="relative z-10 w-80 p-5 rounded-2xl ar-surface-elevated space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold truncate pr-2">{assignSeriesBook.title}</span>
              <button
                onClick={() => setAssignSeriesBook(null)}
                aria-label="Close"
                className="p-1 rounded-lg hover:bg-[var(--chip-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block text-xs space-y-1">
              <span className="text-[var(--text-muted)]">Series</span>
              <select
                defaultValue={assignSeriesBook.seriesId || ''}
                onChange={(e) => {
                  const vol = assignVolDraft ? Number(assignVolDraft) : null;
                  onAssignBookToSeries(assignSeriesBook, e.target.value || null, vol);
                  setAssignSeriesBook(null);
                }}
                className="w-full ar-input px-3 py-2 rounded-xl text-xs"
              >
                <option value="">No Series (Standalone)</option>
                {seriesList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs space-y-1">
              <span className="text-[var(--text-muted)]">Volume # (optional)</span>
              <input
                type="number"
                value={assignVolDraft}
                onChange={(e) => setAssignVolDraft(e.target.value)}
                placeholder="e.g. 1"
                className="w-full ar-input px-3 py-2 rounded-xl text-xs"
              />
            </label>
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => {
                  onAssignBookToSeries(
                    assignSeriesBook,
                    assignSeriesBook.seriesId,
                    assignVolDraft ? Number(assignVolDraft) : null
                  );
                  setAssignSeriesBook(null);
                }}
                className="flex-1 py-2 rounded-xl ar-btn-accent text-xs font-semibold"
              >
                Save Volume
              </button>
              <button
                onClick={() => {
                  onDeleteBooks([assignSeriesBook.bookId]);
                  setAssignSeriesBook(null);
                }}
                className="px-3 py-2 rounded-xl bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 text-xs flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
