import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Flame,
  Folder,
  FolderMinus,
  FolderPlus,
  GitMerge,
  Grid,
  Headphones,
  Keyboard,
  Layers,
  Library,
  List,
  ListPlus,
  Menu,
  MoreVertical,
  Palette,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import type { AppSettings, BookRecord, ReadingStatsRecord, SeriesRecord, ShelfRecord } from '../types';
import { formatMinutesCompact, type DailyUsageState } from '../utils/dailyLimits';
import type { AppSurfaceMeta, AppThemeMeta } from '../themes';
import ThemePicker from './ThemePicker';
import ConfirmModal from './ConfirmModal';
import BookEditModal from './BookEditModal';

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
  onImportFolderClick?: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  activeSeriesId: string | null;
  setActiveSeriesId: (id: string | null | ((prev: string | null) => string | null)) => void;
  activeShelfId: string | null;
  setActiveShelfId: (id: string | null | ((prev: string | null) => string | null)) => void;
  onCreateSeries: (name: string) => void | Promise<SeriesRecord | null>;
  onRenameSeries: (id: string, newName: string) => void;
  onDeleteSeries: (id: string) => void;
  onAssignBookToSeries: (book: BookRecord, seriesId: string | null, volNum: number | null) => void;
  onCreateSeriesFromBooks: (sourceBook: BookRecord, targetBook: BookRecord) => Promise<SeriesRecord | null>;
  onCreateShelf: (name: string) => void;
  onRenameShelf: (id: string, newName: string) => void;
  onDeleteShelf: (id: string) => void;
  onToggleBookShelf: (book: BookRecord, shelfId: string, add: boolean) => void;
  onDeleteBooks: (bookIds: string[]) => void;
  onAddSeriesSection: (seriesId: string, name: string) => void;
  onRenameSeriesSection: (seriesId: string, sectionId: string, name: string) => void;
  onDeleteSeriesSection: (seriesId: string, sectionId: string) => void;
  onMoveBookToSection: (book: BookRecord, sectionId: string | null) => void;
  onReorderVolume: (sourceBook: BookRecord, targetBook: BookRecord) => void;
  onMergeSeries: (fromId: string, toId: string, asSection: boolean) => void;
  onAddSeriesToShelf: (seriesId: string, shelfId: string) => void;
  onRemoveSeriesFromShelf: (seriesId: string, shelfId: string) => void;
  onUpdateBookMeta: (
    book: BookRecord,
    patch: Partial<Pick<BookRecord, 'title' | 'author' | 'status' | 'coverDataUrl' | 'queuedAt'>>
  ) => void;
  onToggleQueue: (book: BookRecord, queued: boolean) => void;
  canInstallApp?: boolean;
  onInstallApp?: () => void;
  allReadingStats?: ReadingStatsRecord[];
  dailyUsage?: DailyUsageState;
  readLimitReached?: boolean;
  onReadLimitBlocked?: () => void;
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
  onImportFolderClick,
  onOpenSettings,
  onOpenShortcuts,
  activeSeriesId,
  setActiveSeriesId,
  activeShelfId,
  setActiveShelfId,
  onCreateSeries,
  onRenameSeries,
  onDeleteSeries,
  onAssignBookToSeries,
  onCreateSeriesFromBooks,
  onCreateShelf,
  onRenameShelf,
  onDeleteShelf,
  onToggleBookShelf,
  onDeleteBooks,
  onAddSeriesSection,
  onRenameSeriesSection,
  onDeleteSeriesSection,
  onMoveBookToSection,
  onReorderVolume,
  onMergeSeries,
  onAddSeriesToShelf,
  onRemoveSeriesFromShelf,
  onUpdateBookMeta,
  onToggleQueue,
  canInstallApp = false,
  onInstallApp,
  allReadingStats = [],
  dailyUsage,
  readLimitReached = false,
  onReadLimitBlocked
}: LibraryViewProps) {
  const [libFilter, setLibFilter] = useState<'all' | 'reading' | 'unread' | 'finished'>('all');
  const [groupBySeries, setGroupBySeries] = useState(true);
  const [libViewMode, setLibViewMode] = useState<'grid' | 'list'>('grid');
  const [libSearchOpen, setLibSearchOpen] = useState(false);
  const [libSearchQuery, setLibSearchQuery] = useState('');
  const [libSort, setLibSort] = useState<'recent' | 'title' | 'author' | 'added' | 'volumes' | 'chapters'>('recent');
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [libDrawerOpen, setLibDrawerOpen] = useState(false);
  const [libMenuOpen, setLibMenuOpen] = useState(false);
  const [themePopoverOpen, setThemePopoverOpen] = useState(false);
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(new Set());
  const [newShelfName, setNewShelfName] = useState('');
  const [seriesModalOpen, setSeriesModalOpen] = useState(false);
  const [newSeriesName, setNewSeriesName] = useState('');
  const [editingSeriesId, setEditingSeriesId] = useState<string | null>(null);
  const [editingSeriesDraft, setEditingSeriesDraft] = useState('');
  const [addBooksSeriesOpen, setAddBooksSeriesOpen] = useState(false);
  const [shelvesModalOpen, setShelvesModalOpen] = useState(false);
  const [editingShelfId, setEditingShelfId] = useState<string | null>(null);
  const [editingShelfDraft, setEditingShelfDraft] = useState('');
  const [addBooksShelfOpen, setAddBooksShelfOpen] = useState(false);
  const [renamePromptSeries, setRenamePromptSeries] = useState<SeriesRecord | null>(null);
  const [renamePromptDraft, setRenamePromptDraft] = useState('');
  const [draggedBookId, setDraggedBookId] = useState<string | null>(null);
  const [draggedSeriesId, setDraggedSeriesId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [assignSeriesBook, setAssignSeriesBook] = useState<BookRecord | null>(null);
  const [assignVolDraft, setAssignVolDraft] = useState<string>('');
  const [editingBook, setEditingBook] = useState<BookRecord | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);
  const [pendingMergeSeries, setPendingMergeSeries] = useState<{ from: SeriesRecord; to: SeriesRecord } | null>(null);
  const [mergeAsSection, setMergeAsSection] = useState(true);
  const [newSectionName, setNewSectionName] = useState('');
  const [addingSection, setAddingSection] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionDraft, setEditingSectionDraft] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const longPressTimerRef = useRef<number | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    target:
      | { kind: 'book'; book: BookRecord }
      | { kind: 'series'; series: SeriesRecord }
      | { kind: 'shelf'; shelf: ShelfRecord };
  } | null>(null);
  const [focusedIdx, setFocusedIdx] = useState(0);

  const openContextMenuAt = (
    clientX: number,
    clientY: number,
    target:
      | { kind: 'book'; book: BookRecord }
      | { kind: 'series'; series: SeriesRecord }
      | { kind: 'shelf'; shelf: ShelfRecord }
  ) => {
    const menuW = 224;
    const menuH = 260;
    const x = Math.min(window.innerWidth - menuW - 8, Math.max(8, clientX));
    const y = Math.min(window.innerHeight - menuH - 8, Math.max(8, clientY));
    setContextMenu({ x, y, target });
  };

  const openContextMenu = (
    e: React.MouseEvent,
    target:
      | { kind: 'book'; book: BookRecord }
      | { kind: 'series'; series: SeriesRecord }
      | { kind: 'shelf'; shelf: ShelfRecord }
  ) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenuAt(e.clientX, e.clientY, target);
  };

  const startLongPress = (
    e: React.TouchEvent,
    target:
      | { kind: 'book'; book: BookRecord }
      | { kind: 'series'; series: SeriesRecord }
      | { kind: 'shelf'; shelf: ShelfRecord }
  ) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (longPressTimerRef.current !== null) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      openContextMenuAt(t.clientX, t.clientY, target);
      longPressTimerRef.current = null;
    }, 450);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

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
    const activeShelf = activeShelfId ? shelves.find((s) => s.id === activeShelfId) : null;
    return books
      .filter((b) => {
        if (activeSeriesId && b.seriesId !== activeSeriesId) return false;
        if (activeShelfId) {
          const inBook = (b.shelfIds || []).includes(activeShelfId);
          const inSeries = !!(b.seriesId && activeShelf?.seriesIds?.includes(b.seriesId));
          if (!inBook && !inSeries) return false;
        }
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
        if (libSort === 'added') return (b.addedAt || b.lastReadAt || 0) - (a.addedAt || a.lastReadAt || 0);
        if (libSort === 'chapters') return (b.totalChapters || 0) - (a.totalChapters || 0);
        return (b.lastReadAt || 0) - (a.lastReadAt || 0);
      });
  }, [books, activeSeriesId, activeShelfId, shelves, libFilter, libSearchQuery, libSort]);

  const homeStats = useMemo(() => {
    let totalMs = 0;
    let totalWords = 0;
    let maxStreak = 0;
    for (const st of allReadingStats) {
      totalMs += st.totalReadingMs || 0;
      totalWords += st.totalWordsRead || 0;
      if ((st.streakDays || 0) > maxStreak) maxStreak = st.streakDays || 0;
    }
    return { totalMs, totalWords, maxStreak };
  }, [allReadingStats]);

  const queuedBooks = useMemo(
    () => books.filter((b) => !!b.queuedAt).sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0)),
    [books]
  );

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
    const itemChapters = (it: DisplayItem) =>
      it.kind === 'series'
        ? it.books.reduce((sum, bk) => sum + (bk.totalChapters || 0), 0)
        : it.book.totalChapters || 0;
    const itemVolumes = (it: DisplayItem) => (it.kind === 'series' ? it.books.length : 1);
    const itemAdded = (it: DisplayItem) =>
      it.kind === 'series'
        ? Math.max(...it.books.map((bk) => bk.addedAt || bk.lastReadAt || 0))
        : it.book.addedAt || it.book.lastReadAt || 0;
    const itemTitle = (it: DisplayItem) => (it.kind === 'series' ? it.series.name : it.book.title);
    const itemAuthor = (it: DisplayItem) => (it.kind === 'series' ? it.books[0]?.author || '' : it.book.author);

    if (libSort === 'volumes') items.sort((a, b) => itemVolumes(b) - itemVolumes(a) || itemChapters(b) - itemChapters(a));
    else if (libSort === 'chapters') items.sort((a, b) => itemChapters(b) - itemChapters(a));
    else if (libSort === 'added') items.sort((a, b) => itemAdded(b) - itemAdded(a));
    else if (libSort === 'title') items.sort((a, b) => itemTitle(a).localeCompare(itemTitle(b)));
    else if (libSort === 'author') items.sort((a, b) => itemAuthor(a).localeCompare(itemAuthor(b)));
    return items;
  }, [filteredBooks, groupBySeries, activeSeriesId, libViewMode, seriesList, libSort]);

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
        if (activeSeriesId || activeShelfId) {
          e.preventDefault();
          window.history.back();
        }
      } else if (total > 0 && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const cols = getColCount();
        let next = safeFocusedIdx;
        if (e.key === 'ArrowDown') next = Math.min(total - 1, safeFocusedIdx + cols);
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

  const draggedBook = useMemo(
    () => (draggedBookId ? books.find((b) => b.bookId === draggedBookId) || null : null),
    [draggedBookId, books]
  );

  const activeSeriesObj = useMemo(
    () => (activeSeriesId ? seriesList.find((s) => s.id === activeSeriesId) || null : null),
    [activeSeriesId, seriesList]
  );

  const activeShelfObj = useMemo(
    () => (activeShelfId ? shelves.find((s) => s.id === activeShelfId) || null : null),
    [activeShelfId, shelves]
  );

  const draggedSeries = useMemo(
    () => (draggedSeriesId ? seriesList.find((s) => s.id === draggedSeriesId) || null : null),
    [draggedSeriesId, seriesList]
  );

  const handleBookDropOnBook = async (targetBook: BookRecord) => {
    const src = draggedBook;
    setDraggedBookId(null);
    setDropTargetId(null);
    if (!src || src.bookId === targetBook.bookId) return;
    // Inside a series, drag-to-reorder volumes cleanly!
    if (activeSeriesId) {
      if (src.seriesId === activeSeriesId && targetBook.seriesId === activeSeriesId) {
        onReorderVolume(src, targetBook);
      }
      return;
    }
    // If target already belongs to a series, drop adds the book to that series
    if (targetBook.seriesId && groupBySeries) {
      const vol = src.volumeNumber ?? books.filter((b) => b.seriesId === targetBook.seriesId).length + 1;
      onAssignBookToSeries(src, targetBook.seriesId, vol);
      return;
    }
    const created = await onCreateSeriesFromBooks(src, targetBook);
    if (created) {
      setRenamePromptSeries(created);
      setRenamePromptDraft(created.name);
    }
  };

  const handleDropOnSeries = (targetSeries: SeriesRecord) => {
    const srcSeries = draggedSeries;
    const srcBook = draggedBook;
    setDraggedSeriesId(null);
    setDraggedBookId(null);
    setDropTargetId(null);
    if (srcSeries && srcSeries.id !== targetSeries.id) {
      setMergeAsSection(true);
      setPendingMergeSeries({ from: srcSeries, to: targetSeries });
      return;
    }
    if (!srcBook || srcBook.seriesId === targetSeries.id) return;
    const count = books.filter((b) => b.seriesId === targetSeries.id).length;
    onAssignBookToSeries(srcBook, targetSeries.id, srcBook.volumeNumber ?? count + 1);
  };

  const handleDropOnShelf = (targetShelf: ShelfRecord) => {
    const srcSeries = draggedSeries;
    const srcBook = draggedBook;
    setDraggedSeriesId(null);
    setDraggedBookId(null);
    setDropTargetId(null);
    if (srcSeries) {
      onAddSeriesToShelf(srcSeries.id, targetShelf.id);
      return;
    }
    if (!srcBook) return;
    if ((srcBook.shelfIds || []).includes(targetShelf.id)) return;
    onToggleBookShelf(srcBook, targetShelf.id, true);
  };

  const handleDropToRemove = () => {
    const srcSeries = draggedSeries;
    const srcBook = draggedBook;
    setDraggedSeriesId(null);
    setDraggedBookId(null);
    setDropTargetId(null);
    if (srcSeries && activeShelfObj) {
      onRemoveSeriesFromShelf(srcSeries.id, activeShelfObj.id);
      return;
    }
    if (!srcBook) return;
    if (activeSeriesObj && srcBook.seriesId === activeSeriesObj.id) {
      onAssignBookToSeries(srcBook, null, srcBook.volumeNumber);
    } else if (activeShelfObj && (srcBook.shelfIds || []).includes(activeShelfObj.id)) {
      onToggleBookShelf(srcBook, activeShelfObj.id, false);
    }
  };

  const activeHeaderTitle = activeSeriesObj
    ? activeSeriesObj.name
    : activeShelfId
      ? shelves.find((s) => s.id === activeShelfId)?.name || 'Shelf'
      : 'AetherCast';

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
              onClick={() => {
                setActiveSeriesId(null);
                setEditingSeriesId(null);
              }}
              onDragOver={(e) => {
                if (!draggedBookId) return;
                e.preventDefault();
                setDropTargetId('__remove_back__');
              }}
              onDragLeave={() => setDropTargetId((cur) => (cur === '__remove_back__' ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                handleDropToRemove();
              }}
              aria-label="Back to All Books"
              title="Back to All Books (or drop a book here to remove from series)"
              className={`p-2 rounded-xl transition flex items-center gap-1.5 ${
                dropTargetId === '__remove_back__'
                  ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/60'
                  : 'hover:bg-[var(--chip-hover)]'
              }`}
            >
              <ArrowLeft className="w-5 h-5" />
              {draggedBookId && (
                <span className="text-[11px] font-medium hidden sm:inline">Drop to remove</span>
              )}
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
            <button
              type="button"
              onClick={() => {
                setActiveSeriesId(null);
                setActiveShelfId(null);
                setLibFilter('all');
                setLibSearchQuery('');
              }}
              title="Go to Library Home"
              className="flex items-center gap-2 min-w-0 rounded-lg px-1 py-0.5 hover:bg-[var(--chip-hover)] transition text-left"
            >
              <img src="/icons/icon.svg" alt="" className="w-5 h-5 rounded-md shrink-0" />
              <div className="min-w-0">
                <h1 className="text-[15px] font-semibold tracking-tight truncate leading-tight">
                  {activeHeaderTitle}
                </h1>
              </div>
            </button>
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

          {canInstallApp && onInstallApp && (
            <button
              onClick={onInstallApp}
              aria-label="Install app"
              title="Install AetherCast"
              className="px-2 sm:px-2.5 py-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--chip-bg)] text-[var(--text-muted)] hover:text-[var(--text)] text-xs font-medium inline-flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Install</span>
            </button>
          )}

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
              className="relative p-2 rounded-xl hover:bg-[var(--chip-hover)] text-[var(--text)] transition hidden sm:inline-flex items-center justify-center"
              title={`Group by Series (G) — currently ${groupBySeries ? 'ON' : 'OFF'}`}
            >
              <Library className={`w-[18px] h-[18px] ${groupBySeries ? 'opacity-100' : 'opacity-45'}`} />
              {groupBySeries && (
                <span
                  className="absolute bottom-1 w-1 h-1 rounded-full"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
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
                  setShelvesModalOpen(true);
                  setLibMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
              >
                <Library className="w-4 h-4" /> Manage Shelves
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
                  onImportClick();
                  setLibMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
              >
                <Upload className="w-4 h-4" /> Import EPUB(s)
              </button>
              {onImportFolderClick && (
                <button
                  onClick={() => {
                    onImportFolderClick();
                    setLibMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
                >
                  <FolderPlus className="w-4 h-4" /> Import Folder
                </button>
              )}
              <div className="my-1 border-t border-[var(--border)]" />
              {canInstallApp && onInstallApp && (
                <button
                  onClick={() => {
                    onInstallApp();
                    setLibMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 text-left rounded-xl hover:bg-[var(--chip-hover)] flex items-center gap-2.5 text-xs"
                >
                  <Download className="w-4 h-4" /> Install App
                </button>
              )}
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
                  const ids = Array.from(selectedBookIds);
                  setConfirmState({
                    title: `Delete ${ids.length} book${ids.length === 1 ? '' : 's'}?`,
                    message: 'This removes the selected book(s) and their cached audio from your browser storage.',
                    confirmLabel: 'Delete Books',
                    danger: true,
                    onConfirm: () => {
                      onDeleteBooks(ids);
                      setSelectedBookIds(new Set());
                      setMultiSelect(false);
                      setConfirmState(null);
                    }
                  });
                }}
                className="px-3.5 py-1.5 rounded-xl ar-btn-accent font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        )}

        {/* Minimalist Continue Reading Card (flat hairline, zero glow/blur) */}
        {heroBook && (
          <section className="rounded-xl border border-[var(--border)] hover:border-[var(--border-strong)] bg-[var(--surface)] transition-colors">
            <div className="p-4 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center gap-5 sm:gap-6">
              <button
                onClick={() => onOpenBook(heroBook)}
                className="group relative shrink-0 rounded-lg overflow-hidden border border-[var(--border)] focus-visible:outline-none"
              >
                <img
                  src={heroBook.coverDataUrl}
                  alt={heroBook.title}
                  width={96}
                  height={144}
                  loading="eager"
                  fetchPriority="high"
                  decoding="sync"
                  className="w-20 h-[120px] sm:w-24 sm:h-36 object-cover transition-opacity group-hover:opacity-90"
                />
              </button>

              <div className="flex-1 min-w-0 space-y-2 w-full">
                <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--text-dim)]">
                  Continue Reading
                  {heroAnalyzed > 0 ? ` · ${heroAnalyzed} ch. cast ready` : ''}
                </p>

                <div className="space-y-0.5">
                  <h2 className="text-xl sm:text-2xl font-semibold tracking-tight line-clamp-2 leading-tight">
                    {heroBook.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[var(--text-muted)] truncate">
                    {heroBook.author}
                  </p>
                </div>

                <div className="pt-1 space-y-1.5 max-w-sm">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>
                      Ch. {(heroBook.currentChapterIndex || 0) + 1} of {heroBook.totalChapters}
                    </span>
                    <span className="font-mono text-[var(--text-dim)]">
                      {heroPct}%{heroRemaining > 0 ? ` · ${heroRemaining} left` : ''}
                    </span>
                  </div>
                  <div className="h-1 rounded-full bg-[var(--chip-hover)] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(4, heroPct)}%`, backgroundColor: 'var(--accent)' }}
                    />
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => onOpenBook(heroBook)}
                    className="px-4 py-2 rounded-lg ar-btn-accent text-xs font-medium inline-flex items-center gap-2"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" /> Resume
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Sleek Home Screen Reading Stats Strip */}
        {!activeSeriesId && !activeShelfId && books.length > 0 && (
          <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-dim)] font-medium">Streak</p>
                <p className="text-sm font-semibold font-mono mt-0.5">{homeStats.maxStreak}d</p>
              </div>
              <Flame className="w-4 h-4 text-[var(--text-dim)] shrink-0" />
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-dim)] font-medium">Read Today</p>
                <p className="text-sm font-semibold font-mono mt-0.5">
                  {formatMinutesCompact(dailyUsage?.readMs || 0)}
                  {(appSettings.dailyReadLimitMin || 0) > 0 && (
                    <span className="text-[10px] font-normal text-[var(--text-dim)]"> / {appSettings.dailyReadLimitMin}m</span>
                  )}
                </p>
              </div>
              <Clock className="w-4 h-4 text-[var(--text-dim)] shrink-0" />
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-dim)] font-medium">Audio Today</p>
                <p className="text-sm font-semibold font-mono mt-0.5">
                  {formatMinutesCompact(dailyUsage?.audioMs || 0)}
                  {(appSettings.dailyAudioLimitMin || 0) > 0 && (
                    <span className="text-[10px] font-normal text-[var(--text-dim)]"> / {appSettings.dailyAudioLimitMin}m</span>
                  )}
                </p>
              </div>
              <Headphones className="w-4 h-4 text-[var(--text-dim)] shrink-0" />
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-dim)] font-medium">Total Read</p>
                <p className="text-sm font-semibold font-mono mt-0.5">
                  {homeStats.totalWords >= 1000
                    ? `${(homeStats.totalWords / 1000).toFixed(1)}k w`
                    : `${homeStats.totalWords} w`}
                </p>
              </div>
              <BookOpen className="w-4 h-4 text-[var(--text-dim)] shrink-0" />
            </div>
          </section>
        )}

        {/* Quiet Single-Line Library Summary */}
        {!activeSeriesId && books.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)] text-xs text-[var(--text-muted)]">
            <h2 className="font-medium text-[var(--text)]">Library</h2>
            <div className="flex items-center gap-3 flex-wrap">
              <p className="font-mono text-[11px] text-[var(--text-dim)]">
                {statusCounts.all} {statusCounts.all === 1 ? 'book' : 'books'}
                {' · '}
                {statusCounts.reading} reading
                {' · '}
                {statusCounts.finished} finished
                {' · '}
                {statusCounts.castReady} cast ready
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setSeriesModalOpen(true)}
                  className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[11px] font-medium text-[var(--text)] inline-flex items-center gap-1 transition"
                  title="Create, rename, or delete series"
                >
                  <Folder className="w-3 h-3" /> Series{seriesList.length > 0 ? ` (${seriesList.length})` : ''}
                </button>
                <button
                  onClick={() => setShelvesModalOpen(true)}
                  className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[11px] font-medium text-[var(--text)] inline-flex items-center gap-1 transition"
                  title="Create, rename, or delete shelves"
                >
                  <Library className="w-3 h-3" /> Shelves{shelves.length > 0 ? ` (${shelves.length})` : ''}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Filter Bar, Shelf Chips & View Controls */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2.5">
            {!activeSeriesId ? (
              <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(['all', 'reading', 'unread', 'finished'] as const).map((chip) => (
                  <button
                    key={chip}
                    onClick={() => {
                      setLibFilter(chip);
                      setActiveShelfId(null);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium capitalize whitespace-nowrap flex items-center gap-1.5 shrink-0 ${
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
            ) : activeSeriesObj ? (
              <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                {editingSeriesId === activeSeriesObj.id ? (
                  <div className="flex items-center gap-1.5 flex-1 max-w-sm">
                    <input
                      autoFocus
                      value={editingSeriesDraft}
                      onChange={(e) => setEditingSeriesDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && editingSeriesDraft.trim()) {
                          onRenameSeries(activeSeriesObj.id, editingSeriesDraft.trim());
                          setEditingSeriesId(null);
                        } else if (e.key === 'Escape') {
                          setEditingSeriesId(null);
                        }
                      }}
                      aria-label="Series name"
                      className="flex-1 ar-input px-2.5 py-1 rounded-lg text-xs"
                    />
                    <button
                      onClick={() => {
                        if (editingSeriesDraft.trim()) onRenameSeries(activeSeriesObj.id, editingSeriesDraft.trim());
                        setEditingSeriesId(null);
                      }}
                      aria-label="Save series name"
                      className="p-1.5 rounded-lg ar-btn-accent"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setEditingSeriesId(null)}
                      aria-label="Cancel rename"
                      className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--chip-hover)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-xs text-[var(--text-muted)] font-mono">
                      {filteredBooks.length} {filteredBooks.length === 1 ? 'volume' : 'volumes'}
                    </span>
                    <button
                      onClick={() => {
                        setEditingSeriesId(activeSeriesObj.id);
                        setEditingSeriesDraft(activeSeriesObj.name);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[11px] font-medium inline-flex items-center gap-1 transition"
                    >
                      <Pencil className="w-3 h-3" /> Rename
                    </button>
                    <button
                      onClick={() => {
                        setAddingSection((v) => !v);
                        setNewSectionName('');
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[11px] font-medium inline-flex items-center gap-1 transition"
                      title="Create a section or season inside this series"
                    >
                      <Layers className="w-3 h-3" /> + Section
                    </button>
                    <button
                      onClick={() => setAddBooksSeriesOpen(true)}
                      className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[11px] font-medium inline-flex items-center gap-1 transition"
                    >
                      <Plus className="w-3 h-3" /> Add / Edit Books
                    </button>
                    <button
                      onClick={() => {
                        setConfirmState({
                          title: `Delete "${activeSeriesObj.name}"?`,
                          message: 'All volumes in this series will stay safely in your Library as standalone books.',
                          confirmLabel: 'Delete Series',
                          danger: true,
                          onConfirm: () => {
                            onDeleteSeries(activeSeriesObj.id);
                            setActiveSeriesId(null);
                            setConfirmState(null);
                          }
                        });
                      }}
                      className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-rose-500/15 hover:text-rose-400 hover:border-rose-500/35 text-[11px] font-medium inline-flex items-center gap-1 transition"
                    >
                      <Trash2 className="w-3 h-3" /> Delete Series
                    </button>
                  </>
                )}
              </div>
            ) : null}

            <div className="flex items-center gap-1.5 shrink-0 relative">
              <div className="relative hidden sm:inline-flex">
                <Layers className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-dim)] pointer-events-none" />
                <select
                  aria-label="Sort library"
                  value={libSort}
                  onChange={(e) => setLibSort(e.target.value as typeof libSort)}
                  className="pl-8 pr-3 py-1.5 rounded-xl ar-pill text-xs font-medium outline-none cursor-pointer bg-[var(--surface)]"
                >
                  <option value="recent">Recent</option>
                  <option value="title">A–Z</option>
                  <option value="author">Author</option>
                  <option value="added">Date Added</option>
                  <option value="volumes">Most Volumes</option>
                  <option value="chapters">Most Chapters</option>
                </select>
              </div>
              <div className="relative hidden sm:inline-flex">
                <button
                  type="button"
                  onClick={() => setImportMenuOpen((v) => !v)}
                  className="px-3 py-1.5 rounded-xl ar-btn-accent text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" /> Import <ChevronDown className="w-3 h-3 opacity-80" />
                </button>
                {importMenuOpen && (
                  <div
                    className="fixed sm:absolute right-0 top-10 w-64 p-2 rounded-2xl ar-surface-elevated z-50 text-xs space-y-1"
                    onMouseLeave={() => setImportMenuOpen(false)}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setImportMenuOpen(false);
                        onImportClick();
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-[var(--chip-hover)] text-left flex items-center gap-2.5"
                    >
                      <Upload className="w-4 h-4 text-[var(--accent)] shrink-0" />
                      <div>
                        <p className="font-medium">Select EPUB Files</p>
                        <p className="text-[10px] text-[var(--text-dim)]">Pick one or multiple .epub files</p>
                      </div>
                    </button>
                    {onImportFolderClick && (
                      <button
                        type="button"
                        onClick={() => {
                          setImportMenuOpen(false);
                          onImportFolderClick();
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-[var(--chip-hover)] text-left flex items-center gap-2.5"
                      >
                        <FolderPlus className="w-4 h-4 text-[var(--accent)] shrink-0" />
                        <div>
                          <p className="font-medium">Select Folder</p>
                          <p className="text-[10px] text-[var(--text-dim)]">Auto-groups subfolders into series &amp; seasons</p>
                        </div>
                      </button>
                    )}
                    <p className="px-3 pt-1.5 pb-1 text-[10px] leading-snug text-[var(--text-dim)] border-t border-[var(--border)]">
                      Tip: Drag &amp; drop <strong>multiple folders + EPUB files together</strong> anywhere on this page to import everything at once.
                    </p>
                  </div>
                )}
              </div>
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
            </div>
          </div>

          {/* Inline Shelf Quick-Switch Pills (drag-drop & right-click supported!) */}
          {!activeSeriesId && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)] pr-1 shrink-0">
                  Shelves
                </span>
                {shelves.map((sh) => {
                  const isShelfDrop = dropTargetId === `shelf:${sh.id}`;
                  return (
                    <button
                      key={sh.id}
                      onClick={() => setActiveShelfId((prev) => (prev === sh.id ? null : sh.id))}
                      onContextMenu={(e) => openContextMenu(e, { kind: 'shelf', shelf: sh })}
                      onTouchStart={(e) => startLongPress(e, { kind: 'shelf', shelf: sh })}
                      onTouchMove={cancelLongPress}
                      onTouchEnd={cancelLongPress}
                      onTouchCancel={cancelLongPress}
                      onDragOver={(e) => {
                        if (!draggedBookId && !draggedSeriesId) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDropTargetId(`shelf:${sh.id}`);
                      }}
                      onDragLeave={() =>
                        setDropTargetId((cur) => (cur === `shelf:${sh.id}` ? null : cur))
                      }
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleDropOnShelf(sh);
                      }}
                      title="Click to filter · Right-click to rename/edit/delete · Drop a book or series here to add"
                      className={`px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition border ${
                        isShelfDrop
                          ? 'ring-2 ring-[var(--accent)] bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text)]'
                          : activeShelfId === sh.id
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]'
                            : 'bg-[var(--surface)] border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--chip-hover)]'
                      }`}
                    >
                      {sh.name}
                    </button>
                  );
                })}
                <button
                  onClick={() => setShelvesModalOpen(true)}
                  aria-label="Manage shelves"
                  title="Create, rename, or delete shelves"
                  className="px-2 py-1 rounded-full border border-dashed border-[var(--border-strong)] text-[11px] text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-[var(--chip-bg)] inline-flex items-center gap-1 shrink-0 transition"
                >
                  <Plus className="w-3 h-3" /> Manage
                </button>
              </div>

              {/* Active Shelf Inline Actions (Rename / Add-Edit Books / Delete) */}
              {activeShelfObj && (
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  {editingShelfId === activeShelfObj.id ? (
                    <div className="flex items-center gap-1.5 flex-1 max-w-sm">
                      <input
                        autoFocus
                        value={editingShelfDraft}
                        onChange={(e) => setEditingShelfDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && editingShelfDraft.trim()) {
                            onRenameShelf(activeShelfObj.id, editingShelfDraft.trim());
                            setEditingShelfId(null);
                          } else if (e.key === 'Escape') {
                            setEditingShelfId(null);
                          }
                        }}
                        aria-label="Shelf name"
                        className="flex-1 ar-input px-2.5 py-1 rounded-lg text-xs"
                      />
                      <button
                        onClick={() => {
                          if (editingShelfDraft.trim()) onRenameShelf(activeShelfObj.id, editingShelfDraft.trim());
                          setEditingShelfId(null);
                        }}
                        aria-label="Save shelf name"
                        className="p-1.5 rounded-lg ar-btn-accent"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setEditingShelfId(null)}
                        aria-label="Cancel rename"
                        className="p-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--chip-hover)]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="text-[11px] text-[var(--text-dim)] font-mono">
                        Shelf: <strong className="text-[var(--text)]">{activeShelfObj.name}</strong> ({filteredBooks.length})
                      </span>
                      <button
                        onClick={() => {
                          setEditingShelfId(activeShelfObj.id);
                          setEditingShelfDraft(activeShelfObj.name);
                        }}
                        className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[11px] font-medium inline-flex items-center gap-1 transition"
                      >
                        <Pencil className="w-3 h-3" /> Rename
                      </button>
                      <button
                        onClick={() => setAddBooksShelfOpen(true)}
                        className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[11px] font-medium inline-flex items-center gap-1 transition"
                      >
                        <Plus className="w-3 h-3" /> Add / Edit Books
                      </button>
                      <button
                        onClick={() => {
                          setConfirmState({
                            title: `Delete shelf "${activeShelfObj.name}"?`,
                            message: 'All books on this shelf will stay safely in your Library.',
                            confirmLabel: 'Delete Shelf',
                            danger: true,
                            onConfirm: () => {
                              onDeleteShelf(activeShelfObj.id);
                              setActiveShelfId(null);
                              setConfirmState(null);
                            }
                          });
                        }}
                        className="px-2.5 py-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-rose-500/15 hover:text-rose-400 hover:border-rose-500/35 text-[11px] font-medium inline-flex items-center gap-1 transition"
                      >
                        <Trash2 className="w-3 h-3" /> Delete Shelf
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Up Next Reading Queue Strip */}
        {!activeSeriesId && !activeShelfId && queuedBooks.length > 0 && (
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold uppercase tracking-wider text-[var(--text-dim)] inline-flex items-center gap-1.5">
                <ListPlus className="w-3.5 h-3.5 text-[var(--accent)]" /> Up Next ({queuedBooks.length})
              </span>
              <span className="text-[var(--text-dim)] font-mono">Click to read</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {queuedBooks.map((qb) => (
                <div
                  key={qb.bookId}
                  className="shrink-0 flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] pl-1.5 pr-2 py-1 max-w-[220px]"
                >
                  <button
                    onClick={() => onOpenBook(qb)}
                    className="flex items-center gap-2 min-w-0 text-left hover:opacity-85"
                  >
                    <img
                      src={qb.coverDataUrl}
                      alt=""
                      className="h-8 w-6 rounded object-cover shrink-0"
                    />
                    <span className="text-[11px] font-medium truncate">{qb.title}</span>
                  </button>
                  <button
                    onClick={() => onToggleQueue(qb, false)}
                    aria-label={`Remove ${qb.title} from queue`}
                    className="p-0.5 rounded text-[var(--text-dim)] hover:text-[var(--text)]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Inline Add Section Form inside Series View */}
        {activeSeriesObj && addingSection && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newSectionName.trim()) {
                onAddSeriesSection(activeSeriesObj.id, newSectionName.trim());
                setNewSectionName('');
                setAddingSection(false);
              }
            }}
            className="flex items-center gap-2 max-w-sm rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
          >
            <input
              autoFocus
              value={newSectionName}
              onChange={(e) => setNewSectionName(e.target.value)}
              placeholder="Section name (e.g. Season 1, Arc 2)…"
              className="flex-1 bg-transparent text-xs outline-none"
            />
            <button type="submit" className="px-2.5 py-1 rounded-lg ar-btn-accent text-[11px] font-medium">
              Add
            </button>
            <button
              type="button"
              onClick={() => setAddingSection(false)}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </form>
        )}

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
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                onClick={onImportClick}
                className="px-5 py-2.5 rounded-xl ar-btn-accent text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Import EPUB(s)
              </button>
              {onImportFolderClick && (
                <button
                  onClick={onImportFolderClick}
                  className="px-4 py-2.5 rounded-xl border border-[var(--border)] hover:bg-[var(--chip-bg)] text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <FolderPlus className="w-4 h-4" /> Import Folder
                </button>
              )}
            </div>
          </div>
        ) : activeSeriesObj && (activeSeriesObj.sections?.length || 0) > 0 && libViewMode === 'grid' ? (
          <div className="space-y-5">
            {[
              ...(activeSeriesObj.sections || []).sort((a, b) => a.order - b.order).map((sec) => ({
                id: sec.id,
                name: sec.name,
                isUnsectioned: false,
                books: filteredBooks.filter((b) => b.sectionId === sec.id)
              })),
              {
                id: '__unsectioned__',
                name: 'Unsectioned',
                isUnsectioned: true,
                books: filteredBooks.filter(
                  (b) => !b.sectionId || !(activeSeriesObj.sections || []).some((s) => s.id === b.sectionId)
                )
              }
            ]
              .filter((g) => !g.isUnsectioned || g.books.length > 0 || !!draggedBookId)
              .map((group) => {
                const isCollapsed = collapsedSections.has(group.id);
                const isSecDrop = dropTargetId === `section:${group.id}`;
                return (
                  <div key={group.id} className="space-y-2.5">
                    <div
                      onDragOver={(e) => {
                        if (!draggedBookId) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDropTargetId(`section:${group.id}`);
                      }}
                      onDragLeave={() =>
                        setDropTargetId((cur) => (cur === `section:${group.id}` ? null : cur))
                      }
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const src = draggedBook;
                        setDraggedBookId(null);
                        setDropTargetId(null);
                        if (src && src.seriesId === activeSeriesObj.id) {
                          onMoveBookToSection(src, group.isUnsectioned ? null : group.id);
                        }
                      }}
                      className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border transition ${
                        isSecDrop
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border)] bg-[var(--surface)]'
                      }`}
                    >
                      <button
                        onClick={() =>
                          setCollapsedSections((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.id)) next.delete(group.id);
                            else next.add(group.id);
                            return next;
                          })
                        }
                        className="flex items-center gap-2 text-xs font-semibold min-w-0 flex-1 text-left"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--text-dim)]" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-dim)]" />
                        )}
                        {!group.isUnsectioned && editingSectionId === group.id ? (
                          <input
                            autoFocus
                            value={editingSectionDraft}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setEditingSectionDraft(e.target.value)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter' && editingSectionDraft.trim()) {
                                onRenameSeriesSection(activeSeriesObj.id, group.id, editingSectionDraft.trim());
                                setEditingSectionId(null);
                              } else if (e.key === 'Escape') {
                                setEditingSectionId(null);
                              }
                            }}
                            onBlur={() => {
                              if (editingSectionDraft.trim()) {
                                onRenameSeriesSection(activeSeriesObj.id, group.id, editingSectionDraft.trim());
                              }
                              setEditingSectionId(null);
                            }}
                            className="bg-[var(--bg)] border border-[var(--accent)] rounded px-1.5 py-0.5 text-xs outline-none"
                          />
                        ) : (
                          <span className="truncate">{group.name}</span>
                        )}
                        <span className="text-[10px] font-mono text-[var(--text-dim)]">
                          {group.books.length}
                        </span>
                        {isSecDrop && (
                          <span className="text-[10px] font-medium text-[var(--accent)] ml-auto">
                            Drop to move here
                          </span>
                        )}
                      </button>
                      {!group.isUnsectioned && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => {
                              setEditingSectionId(group.id);
                              setEditingSectionDraft(group.name);
                            }}
                            aria-label={`Rename section ${group.name}`}
                            className="p-1 rounded hover:bg-[var(--chip-hover)] text-[var(--text-muted)]"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() =>
                              setConfirmState({
                                title: `Delete section "${group.name}"?`,
                                message: 'Books inside this section will move back to Unsectioned.',
                                confirmLabel: 'Delete Section',
                                danger: true,
                                onConfirm: () => {
                                  onDeleteSeriesSection(activeSeriesObj.id, group.id);
                                  setConfirmState(null);
                                }
                              })
                            }
                            aria-label={`Delete section ${group.name}`}
                            className="p-1 rounded hover:bg-rose-500/15 hover:text-rose-400 text-[var(--text-muted)]"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    {!isCollapsed && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 sm:gap-5">
                        {group.books.map((b) => {
                          const isBeingDragged = draggedBookId === b.bookId;
                          const isDropTarget =
                            draggedBookId !== null &&
                            draggedBookId !== b.bookId &&
                            dropTargetId === `book:${b.bookId}`;
                          return (
                            <div
                              key={b.bookId}
                              draggable={!multiSelect}
                              onContextMenu={(e) => openContextMenu(e, { kind: 'book', book: b })}
                              onTouchStart={(e) => startLongPress(e, { kind: 'book', book: b })}
                              onTouchMove={cancelLongPress}
                              onTouchEnd={cancelLongPress}
                              onTouchCancel={cancelLongPress}
                              onDragStart={(e) => {
                                setDraggedBookId(b.bookId);
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', b.bookId);
                              }}
                              onDragEnd={() => {
                                setDraggedBookId(null);
                                setDropTargetId(null);
                              }}
                              onDragOver={(e) => {
                                if (!draggedBookId || draggedBookId === b.bookId) return;
                                e.preventDefault();
                                setDropTargetId(`book:${b.bookId}`);
                              }}
                              onDragLeave={() =>
                                setDropTargetId((cur) => (cur === `book:${b.bookId}` ? null : cur))
                              }
                              onDrop={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                handleBookDropOnBook(b);
                              }}
                              className={`group rounded-xl overflow-hidden ar-card relative h-full flex flex-col transition ${
                                isBeingDragged ? 'opacity-45 scale-[0.98]' : ''
                              } ${isDropTarget ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]' : ''}`}
                            >
                              <button
                                onClick={() => onOpenBook(b)}
                                className="w-full text-left flex flex-col flex-1"
                              >
                                <div className="aspect-[2/3] w-full relative overflow-hidden bg-[var(--surface-2)]">
                                  <img
                                    src={b.coverDataUrl}
                                    alt={b.title}
                                    loading="lazy"
                                    decoding="async"
                                    draggable={false}
                                    className="w-full h-full object-cover group-hover:opacity-90 transition-opacity"
                                  />
                                  {b.volumeNumber && (
                                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-white">
                                      Vol. {b.volumeNumber}
                                    </span>
                                  )}
                                  {isDropTarget && (
                                    <div className="absolute inset-x-0 bottom-0 py-1.5 px-2 bg-black/85 text-white text-[10px] font-semibold text-center">
                                      Drop to reorder
                                    </div>
                                  )}
                                </div>
                                <div className="p-2.5 flex-1 flex flex-col">
                                  <h3 className="text-[13px] font-medium line-clamp-2 leading-snug">
                                    {b.title}
                                  </h3>
                                  <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                    {b.author}
                                  </p>
                                </div>
                              </button>
                            </div>
                          );
                        })}
                        {group.books.length === 0 && (
                          <div className="col-span-full py-4 text-center text-[11px] text-[var(--text-dim)] border border-dashed border-[var(--border)] rounded-xl">
                            Drag a volume onto &ldquo;{group.name}&rdquo; above to add it here
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        ) : libViewMode === 'grid' ? (
          <div
            ref={gridRef}
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 sm:gap-5"
          >
            {libraryDisplayItems.map((item, idx) => {
              if (item.kind === 'series') {
                const topBook = item.books[0];
                const isDropTarget =
                  dropTargetId === `series:${item.series.id}` &&
                  draggedSeriesId !== item.series.id;
                const isBeingDragged = draggedSeriesId === item.series.id;
                return (
                  <button
                    key={item.series.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    draggable={!multiSelect}
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() => {
                      if (readLimitReached && onReadLimitBlocked) {
                        onReadLimitBlocked();
                        return;
                      }
                      setActiveSeriesId(item.series.id);
                    }}
                    onContextMenu={(e) => openContextMenu(e, { kind: 'series', series: item.series })}
                    onTouchStart={(e) => startLongPress(e, { kind: 'series', series: item.series })}
                    onTouchMove={cancelLongPress}
                    onTouchEnd={cancelLongPress}
                    onTouchCancel={cancelLongPress}
                    onDragStart={(e) => {
                      if (multiSelect) return;
                      setDraggedSeriesId(item.series.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', `series:${item.series.id}`);
                    }}
                    onDragEnd={() => {
                      setDraggedSeriesId(null);
                      setDropTargetId(null);
                    }}
                    onDragOver={(e) => {
                      if (!draggedBookId && (!draggedSeriesId || draggedSeriesId === item.series.id)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      setDropTargetId(`series:${item.series.id}`);
                    }}
                    onDragLeave={() =>
                      setDropTargetId((cur) => (cur === `series:${item.series.id}` ? null : cur))
                    }
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleDropOnSeries(item.series);
                    }}
                    className={`group text-left relative pt-2 rounded-xl h-full flex flex-col transition ${
                      isBeingDragged ? 'opacity-45 scale-[0.98]' : ''
                    } ${
                      isDropTarget ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]' : ''
                    }`}
                  >
                    <div className="absolute top-0 left-3 right-3 h-3 rounded-t-lg bg-[var(--surface-3)] border border-[var(--border)]" />
                    <div className="absolute top-1 left-1.5 right-1.5 h-3 rounded-t-lg bg-[var(--surface-2)] border border-[var(--border)]" />
                    <div className="relative rounded-xl overflow-hidden ar-card flex-1 flex flex-col">
                      <div className="aspect-[2/3] relative overflow-hidden">
                        <img
                          src={topBook.coverDataUrl}
                          alt={item.series.name}
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          className="w-full h-full object-cover group-hover:opacity-90 transition-opacity"
                        />
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/75 text-white text-[10px] font-medium">
                          {item.books.length} vols
                        </span>
                        {isDropTarget && (
                          <div className="absolute inset-x-0 bottom-0 py-1.5 px-2 bg-black/85 text-white text-[10px] font-semibold text-center">
                            {draggedSeriesId ? 'Drop to merge series' : '+ Add to series'}
                          </div>
                        )}
                      </div>
                      <div className="p-2.5 flex-1 flex flex-col">
                        <h3 className="text-[13px] font-medium line-clamp-2 leading-snug">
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
              const isBeingDragged = draggedBookId === b.bookId;
              const isDropTarget =
                draggedBookId !== null &&
                draggedBookId !== b.bookId &&
                dropTargetId === `book:${b.bookId}`;
              const pct =
                b.totalChapters > 0 && (b.currentChapterIndex || 0) > 0
                  ? Math.min(100, Math.round((((b.currentChapterIndex || 0) + 1) / b.totalChapters) * 100))
                  : 0;
              const hasCast = (b.highestAnalyzedChapter ?? -1) >= 0;
              return (
                <div
                  key={b.bookId}
                  draggable={!multiSelect}
                  onContextMenu={(e) => openContextMenu(e, { kind: 'book', book: b })}
                  onTouchStart={(e) => startLongPress(e, { kind: 'book', book: b })}
                  onTouchMove={cancelLongPress}
                  onTouchEnd={cancelLongPress}
                  onTouchCancel={cancelLongPress}
                  onDragStart={(e) => {
                    if (multiSelect) return;
                    setDraggedBookId(b.bookId);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', b.bookId);
                  }}
                  onDragEnd={() => {
                    setDraggedBookId(null);
                    setDropTargetId(null);
                  }}
                  onDragOver={(e) => {
                    if (!draggedBookId || draggedBookId === b.bookId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    setDropTargetId(`book:${b.bookId}`);
                  }}
                  onDragLeave={() =>
                    setDropTargetId((cur) => (cur === `book:${b.bookId}` ? null : cur))
                  }
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleBookDropOnBook(b);
                  }}
                  className={`group rounded-xl overflow-hidden ar-card relative h-full flex flex-col transition ${
                    isSel ? 'ring-1 ring-[var(--accent)]' : ''
                  } ${isBeingDragged ? 'opacity-45 scale-[0.98]' : ''} ${
                    isDropTarget ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]' : ''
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
                    className="w-full text-left flex flex-col flex-1"
                  >
                    <div className="aspect-[2/3] w-full relative overflow-hidden bg-[var(--surface-2)]">
                      <img
                        src={b.coverDataUrl}
                        alt={b.title}
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        className="w-full h-full object-cover group-hover:opacity-90 transition-opacity"
                      />
                      {b.volumeNumber && (
                        <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-white">
                          Vol. {b.volumeNumber}
                        </span>
                      )}
                      {isDropTarget && (
                        <div className="absolute inset-x-0 bottom-0 py-1.5 px-2 bg-black/85 text-white text-[10px] font-semibold text-center">
                          {activeSeriesId ? 'Drop to reorder' : 'Drop to create series'}
                        </div>
                      )}
                      {pct > 0 && !isDropTarget && (
                        <div className="absolute bottom-0 inset-x-0 h-[3px] bg-black/50">
                          <div
                            className="h-full"
                            style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }}
                          />
                        </div>
                      )}
                    </div>
                    <div className="p-2.5 flex-1 flex flex-col">
                      <h3 className="text-[13px] font-medium line-clamp-2 leading-snug">
                        {b.title}
                      </h3>
                      <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {b.author}
                      </p>
                      <p className="text-[10px] text-[var(--text-dim)] font-mono mt-auto pt-1.5">
                        Ch. {(b.currentChapterIndex || 0) + 1}/{b.totalChapters}
                        {hasCast ? ' · Cast' : ''}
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
                  onContextMenu={(e) => openContextMenu(e, { kind: 'book', book: b })}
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

        {/* Subtle local-first import hint footer */}
        {books.length > 0 && (
          <div className="pt-2 text-center">
            <p className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-[var(--text-dim)] px-3 py-1.5 rounded-full bg-[var(--surface)] border border-[var(--border)]">
              <Upload className="w-3 h-3 shrink-0" />
              <span>
                {activeSeriesObj
                  ? `Drag a book to the bottom zone or back arrow to remove from "${activeSeriesObj.name}"`
                  : 'Drop .epub files or folders (subfolders auto-group into series) · Drag a book onto another to create a series'}
              </span>
            </p>
            <p className="sm:hidden text-[11px] text-[var(--text-dim)]">
              100% local &amp; private · Tap + to import an EPUB
            </p>
          </div>
        )}
      </main>

      {/* Drag-to-Remove Drop Bar (appears when dragging a book or series inside a series OR shelf view) */}
      {(activeSeriesObj || activeShelfObj) && (draggedBookId || (activeShelfObj && draggedSeriesId)) && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropTargetId('__remove_bar__');
          }}
          onDragLeave={() => setDropTargetId((cur) => (cur === '__remove_bar__' ? null : cur))}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleDropToRemove();
          }}
          className={`fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-50 px-6 py-3.5 rounded-2xl border-2 border-dashed text-xs font-semibold flex items-center gap-2.5 transition shadow-2xl ${
            dropTargetId === '__remove_bar__'
              ? 'bg-rose-600 text-white border-rose-300 scale-105'
              : 'bg-[var(--surface)] text-[var(--text)] border-rose-400/60'
          }`}
        >
          <FolderMinus className="w-4 h-4 shrink-0" />
          <span>
            Drop here to remove from &ldquo;{activeSeriesObj ? activeSeriesObj.name : activeShelfObj?.name}&rdquo;
          </span>
        </div>
      )}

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
                <img src="/icons/icon.svg" alt="" className="w-7 h-7 rounded-lg shrink-0" />
                AetherCast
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

      {/* Manage Shelves Modal */}
      {shelvesModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Manage Shelves"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setShelvesModalOpen(false)}
          />
          <div className="relative z-10 w-96 max-w-full p-5 rounded-2xl ar-surface-elevated space-y-4 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold">Manage Shelves</span>
              <button
                onClick={() => setShelvesModalOpen(false)}
                aria-label="Close"
                className="p-1 rounded-lg hover:bg-[var(--chip-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={newShelfName}
                onChange={(e) => setNewShelfName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newShelfName.trim()) {
                    onCreateShelf(newShelfName.trim());
                    setNewShelfName('');
                  }
                }}
                placeholder="New shelf name..."
                className="flex-1 ar-input px-3 py-2 rounded-xl text-xs"
              />
              <button
                onClick={() => {
                  if (!newShelfName.trim()) return;
                  onCreateShelf(newShelfName.trim());
                  setNewShelfName('');
                }}
                className="px-3.5 py-2 rounded-xl ar-btn-accent text-xs font-semibold"
              >
                Create
              </button>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {shelves.length === 0 && (
                <p className="text-xs text-[var(--text-dim)] text-center py-4">
                  No shelves yet. Create one above to organize books freely.
                </p>
              )}
              {shelves.map((sh) => {
                const count = books.filter((b) => (b.shelfIds || []).includes(sh.id)).length;
                const isEditing = editingShelfId === sh.id;
                return (
                  <div
                    key={sh.id}
                    className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] flex justify-between items-center gap-2 text-xs"
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5 flex-1 min-w-0">
                        <input
                          autoFocus
                          value={editingShelfDraft}
                          onChange={(e) => setEditingShelfDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && editingShelfDraft.trim()) {
                              onRenameShelf(sh.id, editingShelfDraft.trim());
                              setEditingShelfId(null);
                            } else if (e.key === 'Escape') {
                              setEditingShelfId(null);
                            }
                          }}
                          className="flex-1 min-w-0 ar-input px-2 py-1 rounded-lg text-xs"
                        />
                        <button
                          onClick={() => {
                            if (editingShelfDraft.trim()) onRenameShelf(sh.id, editingShelfDraft.trim());
                            setEditingShelfId(null);
                          }}
                          aria-label="Save name"
                          className="p-1 rounded-lg ar-btn-accent"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          onClick={() => {
                            setActiveSeriesId(null);
                            setActiveShelfId(sh.id);
                            setShelvesModalOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left truncate hover:underline"
                        >
                          <span className="font-medium">{sh.name}</span>
                          <span className="ml-1.5 text-[10px] font-mono text-[var(--text-dim)]">
                            ({count})
                          </span>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => {
                              setEditingShelfId(sh.id);
                              setEditingShelfDraft(sh.name);
                            }}
                            aria-label={`Rename shelf ${sh.name}`}
                            className="p-1 text-[var(--text-dim)] hover:text-[var(--text)]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              onDeleteShelf(sh.id);
                              if (activeShelfId === sh.id) setActiveShelfId(null);
                            }}
                            aria-label={`Delete shelf ${sh.name}`}
                            className="p-1 text-[var(--text-dim)] hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Books in Active Shelf Modal */}
      {addBooksShelfOpen && activeShelfObj && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Books in Shelf"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setAddBooksShelfOpen(false)}
          />
          <div className="relative z-10 w-96 max-w-full p-5 rounded-2xl ar-surface-elevated space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold truncate pr-2">Books in &ldquo;{activeShelfObj.name}&rdquo;</span>
              <button
                onClick={() => setAddBooksShelfOpen(false)}
                aria-label="Close"
                className="p-1 rounded-lg hover:bg-[var(--chip-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Toggle books to add or remove them from this shelf:
            </p>
            <div className="max-h-72 overflow-y-auto space-y-1.5">
              {books.map((bk) => {
                const inShelf = (bk.shelfIds || []).includes(activeShelfObj.id);
                return (
                  <label
                    key={bk.bookId}
                    className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] flex items-center gap-2.5 cursor-pointer hover:border-[var(--border-strong)] text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={inShelf}
                      onChange={(e) => onToggleBookShelf(bk, activeShelfObj.id, e.target.checked)}
                      className="accent-[var(--accent)] w-4 h-4 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate">{bk.title}</p>
                      <p className="text-[10px] text-[var(--text-dim)] truncate">{bk.author}</p>
                    </div>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end pt-1">
              <button
                onClick={() => setAddBooksShelfOpen(false)}
                className="px-4 py-1.5 rounded-lg ar-btn-accent text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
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
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {seriesList.length === 0 && (
                <p className="text-xs text-[var(--text-dim)] text-center py-4">
                  No series yet. Create one above, import a folder, or drag one book onto another.
                </p>
              )}
              {seriesList.map((s) => {
                const count = books.filter((b) => b.seriesId === s.id).length;
                const isEditing = editingSeriesId === s.id;
                return (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] flex justify-between items-center gap-2 text-xs"
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5 flex-1 min-w-0">
                        <input
                          autoFocus
                          value={editingSeriesDraft}
                          onChange={(e) => setEditingSeriesDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && editingSeriesDraft.trim()) {
                              onRenameSeries(s.id, editingSeriesDraft.trim());
                              setEditingSeriesId(null);
                            } else if (e.key === 'Escape') {
                              setEditingSeriesId(null);
                            }
                          }}
                          className="flex-1 min-w-0 ar-input px-2 py-1 rounded-lg text-xs"
                        />
                        <button
                          onClick={() => {
                            if (editingSeriesDraft.trim()) onRenameSeries(s.id, editingSeriesDraft.trim());
                            setEditingSeriesId(null);
                          }}
                          aria-label="Save name"
                          className="p-1 rounded-lg ar-btn-accent"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          onClick={() => {
                            setActiveSeriesId(s.id);
                            setSeriesModalOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left truncate hover:underline"
                        >
                          <span className="font-medium">{s.name}</span>
                          <span className="ml-1.5 text-[10px] font-mono text-[var(--text-dim)]">
                            ({count})
                          </span>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => {
                              setEditingSeriesId(s.id);
                              setEditingSeriesDraft(s.name);
                            }}
                            aria-label={`Rename series ${s.name}`}
                            className="p-1 text-[var(--text-dim)] hover:text-[var(--text)]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              onDeleteSeries(s.id);
                              if (activeSeriesId === s.id) setActiveSeriesId(null);
                            }}
                            aria-label={`Delete series ${s.name}`}
                            className="p-1 text-[var(--text-dim)] hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Auto-Created Series Rename Prompt (right after dragging Book A onto Book B!) */}
      {renamePromptSeries && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Name New Series"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setRenamePromptSeries(null)}
          />
          <div className="relative z-10 w-80 max-w-full p-5 rounded-2xl ar-surface-elevated space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold">New Series Created</span>
              <button
                onClick={() => setRenamePromptSeries(null)}
                aria-label="Close"
                className="p-1 rounded-lg hover:bg-[var(--chip-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Auto-named from both books — edit if you&apos;d like:
            </p>
            <input
              autoFocus
              value={renamePromptDraft}
              onChange={(e) => setRenamePromptDraft(e.target.value)}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && renamePromptDraft.trim()) {
                  onRenameSeries(renamePromptSeries.id, renamePromptDraft.trim());
                  setRenamePromptSeries(null);
                } else if (e.key === 'Escape') {
                  setRenamePromptSeries(null);
                }
              }}
              className="w-full ar-input px-3 py-2 rounded-xl text-xs"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setRenamePromptSeries(null)}
                className="px-3 py-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--chip-bg)] text-xs"
              >
                Keep
              </button>
              <button
                onClick={() => {
                  if (renamePromptDraft.trim()) {
                    onRenameSeries(renamePromptSeries.id, renamePromptDraft.trim());
                  }
                  setRenamePromptSeries(null);
                }}
                className="px-3.5 py-1.5 rounded-lg ar-btn-accent text-xs font-semibold"
              >
                Save Name
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Books in Active Series Modal */}
      {addBooksSeriesOpen && activeSeriesObj && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Books in Series"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={() => setAddBooksSeriesOpen(false)}
          />
          <div className="relative z-10 w-96 max-w-full p-5 rounded-2xl ar-surface-elevated space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <span className="font-semibold truncate pr-2">Books in &ldquo;{activeSeriesObj.name}&rdquo;</span>
              <button
                onClick={() => setAddBooksSeriesOpen(false)}
                aria-label="Close"
                className="p-1 rounded-lg hover:bg-[var(--chip-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Toggle books to add or remove them from this series:
            </p>
            <div className="max-h-72 overflow-y-auto space-y-1.5">
              {books.map((bk) => {
                const inSeries = bk.seriesId === activeSeriesObj.id;
                return (
                  <label
                    key={bk.bookId}
                    className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] flex items-center gap-2.5 cursor-pointer hover:border-[var(--border-strong)] text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={inSeries}
                      onChange={(e) => {
                        if (e.target.checked) {
                          const nextVol = bk.volumeNumber ?? books.filter((x) => x.seriesId === activeSeriesObj.id).length + 1;
                          onAssignBookToSeries(bk, activeSeriesObj.id, nextVol);
                        } else {
                          onAssignBookToSeries(bk, null, bk.volumeNumber);
                        }
                      }}
                      className="accent-[var(--accent)] w-4 h-4 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate">{bk.title}</p>
                      <p className="text-[10px] text-[var(--text-dim)] truncate">
                        {bk.author}
                        {bk.seriesId && bk.seriesId !== activeSeriesObj.id
                          ? ` · in ${seriesList.find((s) => s.id === bk.seriesId)?.name || 'other series'}`
                          : ''}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end pt-1">
              <button
                onClick={() => setAddBooksSeriesOpen(false)}
                className="px-4 py-1.5 rounded-lg ar-btn-accent text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right-Click Context Menu (Book & Series Cards) */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[90] w-[208px] py-1.5 rounded-xl ar-surface-elevated text-[var(--text)] text-xs space-y-0.5"
          role="menu"
        >
          {contextMenu.target.kind === 'book' ? (() => {
            const b = contextMenu.target.book;
            return (
              <>
                <div className="px-3 py-1 text-[10px] font-medium text-[var(--text-dim)] truncate border-b border-[var(--border)] mb-1">
                  {b.title}
                </div>
                <button
                  onClick={() => { onOpenBook(b); setContextMenu(null); }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Open / Read
                </button>
                <button
                  onClick={() => {
                    setEditingBook(b);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Pencil className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Edit Info &amp; Cover…
                </button>
                <button
                  onClick={() => {
                    onToggleQueue(b, !b.queuedAt);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <ListPlus className="w-3.5 h-3.5 text-[var(--text-muted)]" /> {b.queuedAt ? 'Remove from Queue' : 'Add to Up Next'}
                </button>
                <button
                  onClick={() => {
                    setAssignSeriesBook(b);
                    setAssignVolDraft(b.volumeNumber ? String(b.volumeNumber) : '');
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Folder className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Series &amp; Shelves…
                </button>
                {b.seriesId && (
                  <button
                    onClick={() => {
                      onAssignBookToSeries(b, null, b.volumeNumber);
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                  >
                    <FolderMinus className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Remove from Series
                  </button>
                )}
                {activeShelfObj && (b.shelfIds || []).includes(activeShelfObj.id) && (
                  <button
                    onClick={() => {
                      onToggleBookShelf(b, activeShelfObj.id, false);
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                  >
                    <FolderMinus className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Remove from Shelf
                  </button>
                )}
                <button
                  onClick={() => {
                    setMultiSelect(true);
                    setSelectedBookIds((prev) => new Set(prev).add(b.bookId));
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Select Multiple
                </button>
                <div className="my-1 border-t border-[var(--border)]" />
                <button
                  onClick={() => {
                    setConfirmState({
                      title: `Delete "${b.title}"?`,
                      message: 'This removes the book and its cached audio from your browser storage.',
                      confirmLabel: 'Delete Book',
                      danger: true,
                      onConfirm: () => {
                        onDeleteBooks([b.bookId]);
                        setConfirmState(null);
                      }
                    });
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-rose-500/15 text-rose-400 flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Book
                </button>
              </>
            );
          })() : contextMenu.target.kind === 'series' ? (() => {
            const s = contextMenu.target.series;
            return (
              <>
                <div className="px-3 py-1 text-[10px] font-medium text-[var(--text-dim)] truncate border-b border-[var(--border)] mb-1">
                  {s.name}
                </div>
                <button
                  onClick={() => { setActiveSeriesId(s.id); setContextMenu(null); }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Folder className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Open Series
                </button>
                <button
                  onClick={() => {
                    setActiveSeriesId(s.id);
                    setEditingSeriesId(s.id);
                    setEditingSeriesDraft(s.name);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Pencil className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Rename Series
                </button>
                <button
                  onClick={() => {
                    setActiveSeriesId(s.id);
                    setAddBooksSeriesOpen(true);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Plus className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Add / Edit Books
                </button>
                <div className="my-1 border-t border-[var(--border)]" />
                <button
                  onClick={() => {
                    setConfirmState({
                      title: `Delete "${s.name}"?`,
                      message: 'All volumes in this series will stay safely in your Library as standalone books.',
                      confirmLabel: 'Delete Series',
                      danger: true,
                      onConfirm: () => {
                        onDeleteSeries(s.id);
                        if (activeSeriesId === s.id) setActiveSeriesId(null);
                        setConfirmState(null);
                      }
                    });
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-rose-500/15 text-rose-400 flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Series
                </button>
              </>
            );
          })() : (() => {
            const sh = contextMenu.target.shelf;
            return (
              <>
                <div className="px-3 py-1 text-[10px] font-medium text-[var(--text-dim)] truncate border-b border-[var(--border)] mb-1">
                  {sh.name}
                </div>
                <button
                  onClick={() => {
                    setActiveSeriesId(null);
                    setActiveShelfId(sh.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Library className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Open Shelf
                </button>
                <button
                  onClick={() => {
                    setActiveSeriesId(null);
                    setActiveShelfId(sh.id);
                    setEditingShelfId(sh.id);
                    setEditingShelfDraft(sh.name);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Pencil className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Rename Shelf
                </button>
                <button
                  onClick={() => {
                    setActiveSeriesId(null);
                    setActiveShelfId(sh.id);
                    setAddBooksShelfOpen(true);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-[var(--chip-hover)] flex items-center gap-2"
                >
                  <Plus className="w-3.5 h-3.5 text-[var(--text-muted)]" /> Add / Edit Books
                </button>
                <div className="my-1 border-t border-[var(--border)]" />
                <button
                  onClick={() => {
                    setConfirmState({
                      title: `Delete shelf "${sh.name}"?`,
                      message: 'All books on this shelf will stay safely in your Library.',
                      confirmLabel: 'Delete Shelf',
                      danger: true,
                      onConfirm: () => {
                        onDeleteShelf(sh.id);
                        if (activeShelfId === sh.id) setActiveShelfId(null);
                        setConfirmState(null);
                      }
                    });
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-rose-500/15 text-rose-400 flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Shelf
                </button>
              </>
            );
          })()}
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
            {shelves.length > 0 && (
              <div className="space-y-1.5 text-xs">
                <span className="text-[var(--text-muted)] block">Shelves</span>
                <div className="flex flex-wrap gap-1.5">
                  {shelves.map((sh) => {
                    const active = (assignSeriesBook.shelfIds || []).includes(sh.id);
                    return (
                      <button
                        key={sh.id}
                        type="button"
                        onClick={() => {
                          onToggleBookShelf(assignSeriesBook, sh.id, !active);
                          setAssignSeriesBook((cur) =>
                            cur
                              ? {
                                  ...cur,
                                  shelfIds: !active
                                    ? Array.from(new Set([...(cur.shelfIds || []), sh.id]))
                                    : (cur.shelfIds || []).filter((id) => id !== sh.id)
                                }
                              : null
                          );
                        }}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                          active
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)]/40 text-[var(--accent)]'
                            : 'bg-[var(--surface-2)] border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        {active ? '✓ ' : '+ '}
                        {sh.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setEditingBook(assignSeriesBook);
                  setAssignSeriesBook(null);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--chip-hover)] text-[11px] font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Pencil className="w-3 h-3" /> Edit Info &amp; Cover
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleQueue(assignSeriesBook, !assignSeriesBook.queuedAt);
                  setAssignSeriesBook(null);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--chip-hover)] text-[11px] font-medium inline-flex items-center justify-center gap-1.5"
              >
                <ListPlus className="w-3 h-3" /> {assignSeriesBook.queuedAt ? 'Unqueue' : 'Up Next'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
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
              {assignSeriesBook.seriesId && (
                <button
                  onClick={() => {
                    onAssignBookToSeries(assignSeriesBook, null, assignSeriesBook.volumeNumber);
                    setAssignSeriesBook(null);
                  }}
                  className="px-3 py-2 rounded-xl border border-[var(--border)] hover:bg-[var(--chip-bg)] text-xs flex items-center gap-1"
                  title="Remove this book from its series"
                >
                  <FolderMinus className="w-3.5 h-3.5" /> Remove
                </button>
              )}
              <button
                onClick={() => {
                  const targetBook = assignSeriesBook;
                  setAssignSeriesBook(null);
                  setConfirmState({
                    title: `Delete "${targetBook.title}"?`,
                    message: 'This removes the book and its cached audio from your browser storage.',
                    confirmLabel: 'Delete Book',
                    danger: true,
                    onConfirm: () => {
                      onDeleteBooks([targetBook.bookId]);
                      setConfirmState(null);
                    }
                  });
                }}
                className="px-3 py-2 rounded-xl bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 text-xs flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Inbuilt Merge Series Modal */}
      {pendingMergeSeries && (
        <div
          className="fixed inset-0 z-[118] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
          onClick={() => setPendingMergeSeries(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm rounded-2xl ar-surface-elevated p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]">
                <GitMerge className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-[15px] font-semibold">Merge Series?</h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  Move all volumes from <strong className="text-[var(--text)]">{pendingMergeSeries.from.name}</strong> into{' '}
                  <strong className="text-[var(--text)]">{pendingMergeSeries.to.name}</strong>.
                </p>
              </div>
            </div>
            <label className="flex items-center gap-2.5 text-xs cursor-pointer rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5">
              <input
                type="checkbox"
                checked={mergeAsSection}
                onChange={(e) => setMergeAsSection(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>
                Move &ldquo;{pendingMergeSeries.from.name}&rdquo; into a new Section/Season inside &ldquo;{pendingMergeSeries.to.name}&rdquo;
              </span>
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setPendingMergeSeries(null)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border)] text-xs hover:bg-[var(--chip-hover)]"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onMergeSeries(pendingMergeSeries.from.id, pendingMergeSeries.to.id, mergeAsSection);
                  setPendingMergeSeries(null);
                }}
                className="px-4 py-2 rounded-xl ar-btn-accent text-xs font-semibold"
              >
                Merge Series
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Cover & Metadata Editor */}
      <BookEditModal
        book={editingBook}
        onClose={() => setEditingBook(null)}
        onSave={(bk, patch) => onUpdateBookMeta(bk, patch)}
      />

      {/* Sleek Inbuilt Confirmation Modal (replaces browser confirm popups) */}
      <ConfirmModal
        open={!!confirmState}
        title={confirmState?.title || ''}
        message={confirmState?.message || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        danger={confirmState?.danger}
        onConfirm={() => confirmState?.onConfirm()}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}
