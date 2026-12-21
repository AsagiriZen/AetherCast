import Dexie, { type Table } from 'dexie';
import type {
  AudioCacheIndexRecord,
  BookmarkRecord,
  BookRecord,
  ChapterScriptRecord,
  CharacterRecord,
  HighlightRecord,
  SeriesRecord,
  ShelfRecord
} from './types';

// IndexedDB schema strictly using Dexie per AGENTS.md:
// books, characters, chapterScripts, audioCacheIndex (+ library metadata tables)
class AetherReadDatabase extends Dexie {
  books!: Table<BookRecord, string>;
  characters!: Table<CharacterRecord, string>;
  chapterScripts!: Table<ChapterScriptRecord, string>;
  audioCacheIndex!: Table<AudioCacheIndexRecord, string>;
  series!: Table<SeriesRecord, string>;
  shelves!: Table<ShelfRecord, string>;
  bookmarks!: Table<BookmarkRecord, string>;
  highlights!: Table<HighlightRecord, string>;
  epubFallback!: Table<{ bookId: string; blob: Blob; size: number }, string>;

  constructor() {
    super('AetherReadDB_v3');
    this.version(1).stores({
      books: 'bookId, seriesId, status, lastReadAt',
      characters: 'characterId, bookId, canonicalName',
      chapterScripts: 'id, bookId, chapterIndex',
      audioCacheIndex: 'id, bookId, chapterIndex, createdAt',
      series: 'id, name',
      shelves: 'id, order',
      bookmarks: 'id, bookId, chapterIndex',
      highlights: 'id, bookId, chapterIndex',
      epubFallback: 'bookId'
    });
  }
}

export const db = new AetherReadDatabase();

// ============================================================================
// OPFS HELPERS (Raw EPUB binaries & temporary stitched chapter audio files)
// ============================================================================
export function hasOpfs(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';
}

export async function saveEpubBinary(bookId: string, blob: Blob): Promise<{ storage: 'opfs' | 'idb'; size: number }> {
  if (hasOpfs()) {
    try {
      const root = await navigator.storage.getDirectory();
      const fh = await root.getFileHandle(`epub_${bookId}.epub`, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      return { storage: 'opfs', size: blob.size };
    } catch {
      // Fallback to IndexedDB when OPFS is unavailable (e.g., restricted incognito)
    }
  }
  await db.epubFallback.put({ bookId, blob, size: blob.size });
  return { storage: 'idb', size: blob.size };
}

export async function loadEpubBinary(bookId: string): Promise<Blob | null> {
  if (hasOpfs()) {
    try {
      const root = await navigator.storage.getDirectory();
      const fh = await root.getFileHandle(`epub_${bookId}.epub`);
      return await fh.getFile();
    } catch {
      // Try fallback table
    }
  }
  const rec = await db.epubFallback.get(bookId);
  return rec?.blob ?? null;
}

export async function deleteEpubBinary(bookId: string): Promise<void> {
  if (hasOpfs()) {
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(`epub_${bookId}.epub`);
    } catch {
      // Ignore missing file
    }
  }
  await db.epubFallback.delete(bookId);
}

export async function saveChapterAudioToOpfs(
  record: Omit<AudioCacheIndexRecord, 'opfsFileName' | 'sizeBytes' | 'createdAt'>,
  wavBlob: Blob
): Promise<AudioCacheIndexRecord | null> {
  if (!hasOpfs()) return null;
  const opfsFileName = `audio_${record.bookId}_ch${record.chapterIndex}.wav`;
  try {
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle(opfsFileName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(wavBlob);
    await writable.close();

    const full: AudioCacheIndexRecord = {
      ...record,
      opfsFileName,
      sizeBytes: wavBlob.size,
      createdAt: Date.now()
    };
    await db.audioCacheIndex.put(full);
    return full;
  } catch {
    return null;
  }
}

export async function loadChapterAudioFromOpfs(bookId: string, chapterIndex: number): Promise<{ blob: Blob; meta: AudioCacheIndexRecord } | null> {
  const id = `${bookId}::${chapterIndex}`;
  const meta = await db.audioCacheIndex.get(id);
  if (!meta || !hasOpfs()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle(meta.opfsFileName);
    const file = await fh.getFile();
    return { blob: file, meta };
  } catch {
    await db.audioCacheIndex.delete(id);
    return null;
  }
}

// Evict finished UNPINNED chapter audio files more than `keepBehind` chapters behind currentChapter
export async function evictOldChapterAudio(bookId: string, currentChapter: number, keepBehind = 2): Promise<number> {
  const entries = await db.audioCacheIndex.where('bookId').equals(bookId).toArray();
  const toDelete = entries.filter((e) => !e.pinned && e.chapterIndex < currentChapter - keepBehind);
  let removed = 0;
  for (const e of toDelete) {
    if (hasOpfs()) {
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(e.opfsFileName);
      } catch {
        // Ignore already removed
      }
    }
    await db.audioCacheIndex.delete(e.id);
    removed++;
  }
  return removed;
}

export async function listBookAudioCache(bookId: string): Promise<AudioCacheIndexRecord[]> {
  return await db.audioCacheIndex.where('bookId').equals(bookId).toArray();
}

export async function clearAllAudioCache(onlyUnpinned = false): Promise<number> {
  const entries = await db.audioCacheIndex.toArray();
  const targets = onlyUnpinned ? entries.filter((e) => !e.pinned) : entries;
  for (const e of targets) {
    if (hasOpfs()) {
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(e.opfsFileName);
      } catch {
        // Ignore
      }
    }
    await db.audioCacheIndex.delete(e.id);
  }
  return targets.length;
}

export async function deleteBookCompletely(bookId: string): Promise<void> {
  await deleteEpubBinary(bookId);
  const audioEntries = await db.audioCacheIndex.where('bookId').equals(bookId).toArray();
  for (const e of audioEntries) {
    if (hasOpfs()) {
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(e.opfsFileName);
      } catch {
        // Ignore
      }
    }
  }
  await Promise.all([
    db.books.delete(bookId),
    db.characters.where('bookId').equals(bookId).delete(),
    db.chapterScripts.where('bookId').equals(bookId).delete(),
    db.audioCacheIndex.where('bookId').equals(bookId).delete(),
    db.bookmarks.where('bookId').equals(bookId).delete(),
    db.highlights.where('bookId').equals(bookId).delete()
  ]);
}

export async function getStorageStats(): Promise<{
  opfsAvailable: boolean;
  usageBytes: number;
  quotaBytes: number;
  booksCount: number;
  charactersCount: number;
  scriptsCount: number;
  audioFilesCount: number;
  pinnedAudioCount: number;
  audioBytes: number;
  pinnedAudioBytes: number;
  epubBytes: number;
}> {
  let usageBytes = 0;
  let quotaBytes = 0;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage || 0;
      quotaBytes = est.quota || 0;
    } catch {
      // Ignore
    }
  }
  const [books, charactersCount, scriptsCount, audioEntries] = await Promise.all([
    db.books.toArray(),
    db.characters.count(),
    db.chapterScripts.count(),
    db.audioCacheIndex.toArray()
  ]);
  const audioBytes = audioEntries.reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
  const pinnedEntries = audioEntries.filter((a) => a.pinned);
  const pinnedAudioBytes = pinnedEntries.reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
  const epubBytes = books.reduce((sum, b) => sum + (b.isDemo ? 0 : b.sizeBytes || 0), 0);
  return {
    opfsAvailable: hasOpfs(),
    usageBytes,
    quotaBytes,
    booksCount: books.length,
    charactersCount,
    scriptsCount,
    audioFilesCount: audioEntries.length,
    pinnedAudioCount: pinnedEntries.length,
    audioBytes,
    pinnedAudioBytes,
    epubBytes
  };
}

export async function exportJsonBackupData(): Promise<string> {
  const [books, series, shelves, characters, bookmarks, highlights] = await Promise.all([
    db.books.toArray(),
    db.series.toArray(),
    db.shelves.toArray(),
    db.characters.toArray(),
    db.bookmarks.toArray(),
    db.highlights.toArray()
  ]);
  return JSON.stringify(
    {
      version: 3,
      exportedAt: new Date().toISOString(),
      books,
      series,
      shelves,
      characters,
      bookmarks,
      highlights
    },
    null,
    2
  );
}

export async function importJsonBackupData(rawJson: string): Promise<{ restored: number }> {
  const data = JSON.parse(rawJson);
  let restored = 0;
  if (Array.isArray(data.series) && data.series.length) {
    await db.series.bulkPut(data.series);
    restored += data.series.length;
  }
  if (Array.isArray(data.shelves) && data.shelves.length) {
    await db.shelves.bulkPut(data.shelves);
    restored += data.shelves.length;
  }
  if (Array.isArray(data.characters) && data.characters.length) {
    // Support preset/cast JSONs that identify their book by title instead of bookId
    let matchedBookId: string | null = null;
    if (data.title) {
      const targetTitle = String(data.title).toLowerCase().replace(/[’‘`]/g, "'");
      const allBooks = await db.books.toArray();
      const found = allBooks.find((b) =>
        b.title.toLowerCase().replace(/[’‘`]/g, "'").includes(targetTitle.slice(0, 20))
      );
      if (found) matchedBookId = found.bookId;
    }
    const charsToPut = data.characters.map((c: CharacterRecord) =>
      c.bookId === 'PLACEHOLDER_MATCH_BY_TITLE' && matchedBookId
        ? { ...c, bookId: matchedBookId }
        : c
    );
    await db.characters.bulkPut(charsToPut);
    restored += charsToPut.length;
  }
  if (Array.isArray(data.bookmarks) && data.bookmarks.length) {
    await db.bookmarks.bulkPut(data.bookmarks);
    restored += data.bookmarks.length;
  }
  if (Array.isArray(data.highlights) && data.highlights.length) {
    await db.highlights.bulkPut(data.highlights);
    restored += data.highlights.length;
  }
  // Merge book progress for matching bookIds (never overwrite missing EPUB binaries)
  if (Array.isArray(data.books)) {
    for (const incoming of data.books) {
      const existing = await db.books.get(incoming.bookId);
      if (existing) {
        await db.books.put({
          ...existing,
          currentChapterIndex: incoming.currentChapterIndex ?? existing.currentChapterIndex,
          currentSpreadIndex: incoming.currentSpreadIndex ?? existing.currentSpreadIndex,
          scrollRatio: incoming.scrollRatio ?? existing.scrollRatio,
          seriesId: incoming.seriesId ?? existing.seriesId,
          volumeNumber: incoming.volumeNumber ?? existing.volumeNumber,
          shelfIds: incoming.shelfIds ?? existing.shelfIds,
          status: incoming.status ?? existing.status
        });
        restored++;
      }
    }
  }
  return { restored };
}
