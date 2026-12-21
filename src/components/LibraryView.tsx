import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, BookOpen, CheckSquare, Folder, FolderPlus, Grid, Keyboard,
  Layers, Library, List, Menu, MoreVertical, Plus, Search, Settings, Trash2, X
} from 'lucide-react';
import type { AppSettings, BookRecord, SeriesRecord, ShelfRecord } from '../types';

interface LibraryViewProps {
  books: BookRecord[];
  seriesList: SeriesRecord[];
  shelves: ShelfRecord[];
  appSettings: AppSettings;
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

  // Measure actual grid column count for accurate ArrowUp/ArrowDown navigation
  const getColCount = () => {
    if (libViewMode === 'list' || !gridRef.current) return 1;
    const cols = window.getComputedStyle(gridRef.current).gridTemplateColumns.split(' ').filter(Boolean).length;
    return Math.max(1, cols);
  };

  // Comprehensive Library keyboard navigation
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
    seriesModalOpen
  ]);

  const activeHeaderTitle = activeSeriesId
    ? seriesList.find((s) => s.id === activeSeriesId)?.name || 'Series'
    : activeShelfId
      ? shelves.find((s) => s.id === activeShelfId)?.name || 'Shelf'
      : 'All Books';

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#212121] text-[#ECECEC] overflow-x-hidden">
      {/* Material Top App Bar */}
      <header className="sticky top-0 z-30 min-h-[3.5rem] pt-[env(safe-area-inset-top)] px-3 sm:px-5 bg-[#212121] border-b border-white/5 flex items-center justify-between gap-2 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          {activeSeriesId ? (
            <button
              onClick={() => setActiveSeriesId(null)}
              aria-label="Back to All Books"
              className="p-2 rounded-full hover:bg-white/10"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : (
            <button
              onClick={() => setLibDrawerOpen(true)}
              aria-label="Open library drawer"
              className="p-2 rounded-full hover:bg-white/10"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          {!libSearchOpen && <h1 className="text-lg font-medium truncate">{activeHeaderTitle}</h1>}
        </div>

        {libSearchOpen && (
          <input
            ref={searchInputRef}
            autoFocus
            value={libSearchQuery}
            onChange={(e) => setLibSearchQuery(e.target.value)}
            placeholder="Search title or author..."
            aria-label="Search library"
            className="flex-1 bg-[#303030] px-3.5 py-1.5 rounded-lg text-sm outline-none border border-white/10 focus:border-[#F07178]"
          />
        )}

        <div className="flex items-center gap-1 relative">
          <button
            onClick={() => {
              setLibSearchOpen((v) => !v);
              if (libSearchOpen) setLibSearchQuery('');
              else setTimeout(() => searchInputRef.current?.focus(), 20);
            }}
            className="p-2 rounded-full hover:bg-white/10"
            aria-label="Search books"
            title="Search (/)"
          >
            {libSearchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
          </button>
          {!activeSeriesId && (
            <button
              onClick={() => setGroupBySeries((g) => !g)}
              aria-label="Toggle group by series"
              aria-pressed={groupBySeries}
              className={`p-2 rounded-full transition ${
                groupBySeries ? 'text-[#F07178] bg-[#F07178]/15' : 'hover:bg-white/10'
              }`}
              title="Group by Series (G)"
            >
              <Library className="w-5 h-5" />
            </button>
          )}
          <button
            onClick={onOpenShortcuts}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="p-2 rounded-full hover:bg-white/10 hidden sm:inline-flex"
          >
            <Keyboard className="w-5 h-5" />
          </button>
          <button
            onClick={() => setLibMenuOpen((v) => !v)}
            aria-label="Library options"
            className="p-2 rounded-full hover:bg-white/10"
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {libMenuOpen && (
            <div className="absolute right-0 top-12 w-52 py-1.5 rounded-xl bg-[#303030] shadow-2xl border border-white/10 text-sm z-40">
              <button
                onClick={() => {
                  setLibViewMode((m) => (m === 'grid' ? 'list' : 'grid'));
                  setLibMenuOpen(false);
                }}
                className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5"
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
                className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <CheckSquare className="w-4 h-4" /> Multi-Select
              </button>
              <button
                onClick={() => {
                  setSeriesModalOpen(true);
                  setLibMenuOpen(false);
                }}
                className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <Folder className="w-4 h-4" /> Manage Series
              </button>
              <button
                onClick={() => {
                  setLibSort((s) => (s === 'recent' ? 'title' : s === 'title' ? 'author' : 'recent'));
                  setLibMenuOpen(false);
                }}
                className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <Layers className="w-4 h-4" /> Sort: {libSort}
              </button>
              <div className="my-1 border-t border-white/10" />
              <button
                onClick={() => {
                  onOpenSettings();
                  setLibMenuOpen(false);
                }}
                className="w-full px-4 py-2.5 text-left hover:bg-white/10 flex items-center gap-2.5"
              >
                <Settings className="w-4 h-4" /> Settings (S)
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-5 py-4 pb-24">
        {/* Multi-Select Batch Bar */}
        {multiSelect && selectedBookIds.size > 0 && (
          <div className="mb-4 p-3 rounded-xl bg-[#303030] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium">{selectedBookIds.size} selected</span>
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
                className="bg-[#212121] px-2.5 py-1.5 rounded-lg border border-white/10"
              >
                <option value="" disabled>
                  Assign to Series...
                </option>
                <option value="">Remove from Series</option>
                {seriesList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  onDeleteBooks(Array.from(selectedBookIds));
                  setSelectedBookIds(new Set());
                  setMultiSelect(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#F07178] text-white font-medium"
              >
                Delete
              </button>
            </div>
          </div>
        )}

        {/* Continue Reading Hero Banner */}
        {!activeSeriesId && !activeShelfId && libFilter === 'all' && !libSearchQuery && books[0] && (
          <button
            onClick={() => onOpenBook(books[0])}
            className="w-full text-left mb-5 p-3 rounded-xl bg-[#2B2B2B] hover:bg-[#323232] border border-white/5 flex items-center gap-3.5 transition"
          >
            <img
              src={books[0].coverDataUrl}
              alt={books[0].title}
              loading="lazy"
              decoding="async"
              className="w-11 h-16 rounded object-cover shadow flex-shrink-0"
            />
            <div className="flex-1 min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-[#F07178] font-semibold">
                Continue Reading
              </p>
              <p className="text-sm font-medium truncate">{books[0].title}</p>
              <p className="text-xs text-white/55">
                Ch. {(books[0].currentChapterIndex || 0) + 1} / {books[0].totalChapters}
              </p>
            </div>
            <span className="px-3.5 py-1.5 rounded-full bg-[#F07178] text-white text-xs font-medium flex-shrink-0">
              Resume
            </span>
          </button>
        )}

        {/* Filter Chips */}
        {!activeSeriesId && (
          <div className="flex items-center gap-2 mb-4 overflow-x-auto pb-1">
            {(['all', 'reading', 'unread', 'finished'] as const).map((chip) => (
              <button
                key={chip}
                onClick={() => setLibFilter(chip)}
                className={`px-3 py-1 rounded-full text-xs capitalize transition whitespace-nowrap ${
                  libFilter === chip
                    ? 'bg-[#F07178] text-white font-medium'
                    : 'bg-[#2E2E2E] text-white/70 hover:bg-[#383838]'
                }`}
              >
                {chip}
              </button>
            ))}
          </div>
        )}

        {/* Books & Stacked Series */}
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-white/50">
            <div className="w-7 h-7 rounded-full border-2 border-[#F07178] border-t-transparent animate-spin" />
            <p className="text-xs">Loading library...</p>
          </div>
        ) : libraryDisplayItems.length === 0 ? (
          <div className="py-16 text-center text-white/50">
            <BookOpen className="w-10 h-10 mx-auto mb-2 opacity-40" />
            <p className="text-sm">No books found. Tap + (or press I) or drop an .epub file to import.</p>
          </div>
        ) : libViewMode === 'grid' ? (
          <div ref={gridRef} className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5 sm:gap-4">
            {libraryDisplayItems.map((item, idx) => {
              if (item.kind === 'series') {
                const topBook = item.books[0];
                return (
                  <button
                    key={item.series.id}
                    ref={(el) => { itemRefs.current[idx] = el; }}
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() => setActiveSeriesId(item.series.id)}
                    className="group text-left cursor-pointer relative pt-2 rounded-md"
                  >
                    <div className="absolute top-0 left-2.5 right-2.5 h-3 rounded-t-md bg-[#3E3E3E] border-t border-white/15" />
                    <div className="absolute top-1 left-1.5 right-1.5 h-3 rounded-t-md bg-[#363636] border-t border-white/15" />
                    <div className="relative rounded-md overflow-hidden bg-[#303030] shadow-md group-hover:shadow-xl transition">
                      <div className="aspect-[2/3] relative overflow-hidden">
                        <img
                          src={topBook.coverDataUrl}
                          alt={item.series.name}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/75 text-white text-[11px] font-semibold backdrop-blur-sm">
                          {item.books.length} vols
                        </span>
                      </div>
                      <div className="p-2.5 bg-[#303030]">
                        <h3 className="text-sm font-medium truncate text-[#F2F2F2]">{item.series.name}</h3>
                        <p className="text-xs text-white/55 truncate mt-0.5">{topBook.author}</p>
                      </div>
                    </div>
                  </button>
                );
              }

              const b = item.book;
              const isSel = selectedBookIds.has(b.bookId);
              return (
                <div
                  key={b.bookId}
                  className={`group rounded-md overflow-hidden bg-[#303030] shadow-md hover:shadow-xl transition relative ${
                    isSel ? 'ring-2 ring-[#F07178]' : ''
                  }`}
                >
                  <button
                    ref={(el) => { itemRefs.current[idx] = el; }}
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
                    className="w-full text-left block rounded-md"
                  >
                    <div className="aspect-[2/3] relative overflow-hidden bg-[#1A1A1A]">
                      <img src={b.coverDataUrl} alt={b.title} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                      {b.volumeNumber && (
                        <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-semibold text-white">
                          Vol. {b.volumeNumber}
                        </span>
                      )}
                      {b.totalChapters > 0 && (b.currentChapterIndex || 0) > 0 && (
                        <div className="absolute bottom-0 inset-x-0 h-1 bg-black/50">
                          <div
                            className="h-full bg-[#F07178]"
                            style={{
                              width: `${Math.min(100, Math.round((((b.currentChapterIndex || 0) + 1) / b.totalChapters) * 100))}%`
                            }}
                          />
                        </div>
                      )}
                    </div>
                    <div className="p-2.5 bg-[#303030]">
                      <h3 className="text-sm font-medium truncate text-[#F2F2F2]">{b.title}</h3>
                      <p className="text-xs text-white/55 truncate mt-0.5">{b.author}</p>
                    </div>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setAssignSeriesBook(b);
                      setAssignVolDraft(b.volumeNumber ? String(b.volumeNumber) : '');
                    }}
                    aria-label={`Series & options for ${b.title}`}
                    className="absolute top-1.5 right-1.5 p-2 rounded-full bg-black/65 text-white/90 hover:bg-black/85 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition active:scale-95"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredBooks.map((b, idx) => (
              <div
                key={b.bookId}
                className="p-2 rounded-lg bg-[#303030] hover:bg-[#383838] flex items-center gap-3"
              >
                <button
                  ref={(el) => { itemRefs.current[idx] = el; }}
                  onFocus={() => setFocusedIdx(idx)}
                  onClick={() => onOpenBook(b)}
                  className="flex-1 flex items-center gap-3.5 text-left min-w-0 rounded-lg"
                >
                  <img src={b.coverDataUrl} alt={b.title} loading="lazy" decoding="async" className="w-11 h-16 rounded object-cover flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{b.title}</p>
                    <p className="text-xs text-white/55 truncate">{b.author}</p>
                    <p className="text-[11px] text-white/40 mt-0.5">
                      Ch. {(b.currentChapterIndex || 0) + 1}/{b.totalChapters}
                      {b.storageBackend ? ` · ${b.storageBackend.toUpperCase()}` : ''}
                    </p>
                  </div>
                </button>
                <button
                  onClick={() => {
                    setAssignSeriesBook(b);
                    setAssignVolDraft(b.volumeNumber ? String(b.volumeNumber) : '');
                  }}
                  aria-label={`Series & options for ${b.title}`}
                  className="p-2 rounded-full hover:bg-white/10"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Import FAB */}
      <button
        onClick={onImportClick}
        aria-label="Import EPUB file"
        className="fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-5 sm:right-6 z-30 w-14 h-14 rounded-full bg-[#F07178] hover:bg-[#e56068] active:scale-95 text-white shadow-xl flex items-center justify-center transition transform hover:scale-105"
        title="Import EPUB (I)"
      >
        <Plus className="w-6 h-6" />
      </button>

      {/* Left Library Drawer */}
      {libDrawerOpen && (
        <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label="Library Navigation">
          <div className="fixed inset-0 bg-black/50" onClick={() => setLibDrawerOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[85vw] h-[100dvh] bg-[#212121] text-[#ECECEC] px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col shadow-2xl overscroll-contain">
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <span className="font-semibold text-base flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-[#F07178]" /> AetherRead
              </span>
              <button onClick={() => setLibDrawerOpen(false)} aria-label="Close drawer" className="p-1 rounded-full hover:bg-white/10">
                <X className="w-5 h-5" />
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
                className={`w-full text-left px-3 py-2.5 rounded-lg ${
                  !activeSeriesId && !activeShelfId && libFilter === 'all'
                    ? 'bg-[#F07178]/15 text-[#F07178] font-medium'
                    : 'hover:bg-white/5'
                }`}
              >
                All Books ({books.length})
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
                  className={`w-full text-left px-3 py-2 rounded-lg capitalize ${
                    libFilter === f ? 'bg-[#F07178]/15 text-[#F07178]' : 'hover:bg-white/5'
                  }`}
                >
                  {f}
                </button>
              ))}

              {appSettings.showSeriesInDrawer && seriesList.length > 0 && (
                <div className="pt-3 mt-2 border-t border-white/10">
                  <p className="px-3 text-xs font-semibold text-white/45 uppercase mb-1.5">Series</p>
                  {seriesList.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => {
                        setActiveSeriesId(s.id);
                        setActiveShelfId(null);
                        setLibDrawerOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg truncate ${
                        activeSeriesId === s.id ? 'bg-[#F07178]/15 text-[#F07178]' : 'hover:bg-white/5'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="pt-3 mt-2 border-t border-white/10">
                <p className="px-3 text-xs font-semibold text-white/45 uppercase mb-1.5">
                  Categories / Shelves
                </p>
                {shelves.map((sh) => (
                  <button
                    key={sh.id}
                    onClick={() => {
                      setActiveShelfId(sh.id);
                      setActiveSeriesId(null);
                      setLibDrawerOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg truncate ${
                      activeShelfId === sh.id ? 'bg-[#F07178]/15 text-[#F07178]' : 'hover:bg-white/5'
                    }`}
                  >
                    {sh.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-white/10 flex gap-2">
              <input
                value={newShelfName}
                onChange={(e) => setNewShelfName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newShelfName.trim()) {
                    onCreateShelf(newShelfName.trim());
                    setNewShelfName('');
                  }
                }}
                placeholder="New category..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#303030] text-xs outline-none"
              />
              <button
                onClick={() => {
                  if (!newShelfName.trim()) return;
                  onCreateShelf(newShelfName.trim());
                  setNewShelfName('');
                }}
                aria-label="Create shelf"
                className="px-2.5 py-1.5 rounded-lg bg-[#F07178] text-white"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Manage Series Modal */}
      {seriesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Manage Series">
          <div className="fixed inset-0 bg-black/60" onClick={() => setSeriesModalOpen(false)} />
          <div className="relative z-10 w-96 max-w-full p-5 rounded-2xl bg-[#303030] text-white shadow-2xl space-y-4 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold">Manage Series</span>
              <button onClick={() => setSeriesModalOpen(false)} aria-label="Close"><X className="w-4 h-4" /></button>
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
                className="flex-1 px-3 py-2 rounded-lg bg-[#212121] text-xs outline-none"
              />
              <button
                onClick={() => {
                  if (!newSeriesName.trim()) return;
                  onCreateSeries(newSeriesName.trim());
                  setNewSeriesName('');
                }}
                className="px-3 py-2 rounded-lg bg-[#F07178] text-xs font-medium"
              >
                Create
              </button>
            </div>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {seriesList.map((s) => (
                <div key={s.id} className="p-2.5 rounded-lg bg-[#212121] flex justify-between items-center text-xs">
                  <span className="truncate pr-2">{s.name}</span>
                  <button
                    onClick={() => onDeleteSeries(s.id)}
                    aria-label={`Delete series ${s.name}`}
                    className="text-white/50 hover:text-[#F07178]"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Book Options">
          <div className="fixed inset-0 bg-black/60" onClick={() => setAssignSeriesBook(null)} />
          <div className="relative z-10 w-80 p-5 rounded-2xl bg-[#303030] text-white shadow-2xl space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold truncate pr-2">{assignSeriesBook.title}</span>
              <button onClick={() => setAssignSeriesBook(null)} aria-label="Close"><X className="w-4 h-4" /></button>
            </div>
            <label className="block text-xs space-y-1">
              <span className="text-white/60">Series</span>
              <select
                defaultValue={assignSeriesBook.seriesId || ''}
                onChange={(e) => {
                  const vol = assignVolDraft ? Number(assignVolDraft) : null;
                  onAssignBookToSeries(assignSeriesBook, e.target.value || null, vol);
                  setAssignSeriesBook(null);
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#212121] text-xs outline-none"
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
              <span className="text-white/60">Volume # (optional)</span>
              <input
                type="number"
                value={assignVolDraft}
                onChange={(e) => setAssignVolDraft(e.target.value)}
                placeholder="e.g. 1"
                className="w-full px-3 py-2 rounded-lg bg-[#212121] text-xs outline-none"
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
                className="flex-1 py-2 rounded-lg bg-[#F07178] text-xs font-medium"
              >
                Save Volume
              </button>
              <button
                onClick={() => {
                  onDeleteBooks([assignSeriesBook.bookId]);
                  setAssignSeriesBook(null);
                }}
                className="px-3 py-2 rounded-lg bg-rose-600/25 text-rose-300 hover:bg-rose-600/40 text-xs flex items-center gap-1"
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
