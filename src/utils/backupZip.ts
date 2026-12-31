import * as zip from '@zip.js/zip.js';
import {
  db,
  exportJsonBackupData,
  importJsonBackupData,
  loadEpubBinary,
  saveEpubBinary,
  type BackupScope
} from '../db.ts';
import type { BookRecord, ChapterScriptRecord, SeriesRecord, ShelfRecord } from '../types.ts';
import { loadBookScriptBundle, saveBookScriptBundle, type StoredBookBundle } from './aiBundle.ts';

export function sanitizeZipPathSegment(raw: string, fallback = 'Untitled'): string {
  const cleaned = (raw || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

export function buildEpubZipPath(
  book: Pick<BookRecord, 'bookId' | 'title' | 'seriesId' | 'shelfIds'>,
  seriesById: Map<string, Pick<SeriesRecord, 'id' | 'name'>>,
  shelfById: Map<string, Pick<ShelfRecord, 'id' | 'name' | 'seriesIds'>>,
  usedPaths: Set<string>
): string {
  const series = book.seriesId ? seriesById.get(book.seriesId) : undefined;
  let shelf = book.shelfIds?.[0] ? shelfById.get(book.shelfIds[0]) : undefined;
  if (!shelf && book.seriesId) {
    for (const sh of shelfById.values()) {
      if (sh.seriesIds?.includes(book.seriesId)) {
        shelf = sh;
        break;
      }
    }
  }

  const parts = ['epubs'];
  if (shelf?.name) parts.push(sanitizeZipPathSegment(shelf.name, 'Shelf'));
  if (series?.name) parts.push(sanitizeZipPathSegment(series.name, 'Series'));
  if (!shelf?.name && !series?.name) parts.push('Unsorted');

  const dir = parts.join('/');
  const baseName = sanitizeZipPathSegment(book.title, book.bookId || 'book');
  let candidate = `${dir}/${baseName}.epub`;
  let counter = 2;
  while (usedPaths.has(candidate.toLowerCase())) {
    candidate = `${dir}/${baseName} (${counter}).epub`;
    counter += 1;
  }
  usedPaths.add(candidate.toLowerCase());
  return candidate;
}

export interface BackupEpubManifestEntry {
  bookId: string;
  path: string;
  sizeBytes: number;
}

export interface BackupScriptManifestEntry {
  bookId: string;
  path: string;
}

export async function exportFullLibraryZipBackup(options: {
  scope?: BackupScope;
  scopedBookId?: string;
  encryptedApiKeys?: unknown;
  onProgress?: (msg: string) => void;
}): Promise<{ blob: Blob; epubCount: number; scriptCount: number; customChapterCount: number; totalBytes: number }> {
  const scope = options.scope || 'all';
  // Pass includeInlineScriptBundles=false so ZIP stores them cleanly under scripts/ with manifest (no duplication)
  const rawJson = await exportJsonBackupData(scope, options.scopedBookId, false);
  const parsed = JSON.parse(rawJson) as {
    books?: BookRecord[];
    series?: SeriesRecord[];
    shelves?: ShelfRecord[];
    epubManifest?: BackupEpubManifestEntry[];
    scriptManifest?: BackupScriptManifestEntry[];
    chapterScriptManifest?: BackupScriptManifestEntry[];
    encryptedApiKeys?: unknown;
    [key: string]: unknown;
  };
  if (options.encryptedApiKeys) {
    parsed.encryptedApiKeys = options.encryptedApiKeys;
  }

  const books = Array.isArray(parsed.books) ? parsed.books : [];
  const seriesList = Array.isArray(parsed.series) ? parsed.series : [];
  const shelves = Array.isArray(parsed.shelves) ? parsed.shelves : [];
  const seriesById = new Map(seriesList.map((s) => [s.id, s]));
  const shelfById = new Map(shelves.map((s) => [s.id, s]));
  const usedPaths = new Set<string>();
  const usedScriptPaths = new Set<string>();
  const usedChapterPaths = new Set<string>();
  const epubManifest: BackupEpubManifestEntry[] = [];
  const scriptManifest: BackupScriptManifestEntry[] = [];
  const chapterScriptManifest: BackupScriptManifestEntry[] = [];

  const uniqueZipPath = (folder: string, rawId: string, used: Set<string>) => {
    const base = sanitizeZipPathSegment(rawId, 'book');
    let candidate = `${folder}/${base}.json`;
    let n = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${folder}/${base}_${n}.json`;
      n += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  };

  const zipWriter = new zip.ZipWriter(new zip.BlobWriter('application/zip'));
  let epubCount = 0;
  let scriptCount = 0;
  let customChapterCount = 0;

  // Store EPUBs at level 0 (they are already ZIP containers internally -> fast & zero wasted CPU!)
  const realBooks = books.filter((b) => !b.isDemo);
  for (let i = 0; i < realBooks.length; i++) {
    const book = realBooks[i];
    options.onProgress?.(`Packing EPUB ${i + 1}/${realBooks.length}: ${book.title}`);
    const epubBlob = await loadEpubBinary(book.bookId);
    if (!epubBlob || epubBlob.size === 0) continue;
    const entryPath = buildEpubZipPath(book, seriesById, shelfById, usedPaths);
    await zipWriter.add(entryPath, new zip.BlobReader(epubBlob), { level: 0 });
    epubManifest.push({ bookId: book.bookId, path: entryPath, sizeBytes: epubBlob.size });
    epubCount += 1;
  }

  // Include every saved AI script bundle per book with an exact bookId manifest
  for (const book of realBooks) {
    const bundle = await loadBookScriptBundle(book.bookId);
    if (bundle) {
      const entryPath = uniqueZipPath('scripts', book.bookId, usedScriptPaths);
      await zipWriter.add(entryPath, new zip.TextReader(JSON.stringify(bundle)), { level: 6 });
      scriptManifest.push({ bookId: book.bookId, path: entryPath });
      scriptCount += 1;
    }

    // Also save non-bundle chapterScripts (manual edits, rolling AI batch overrides) without duplicating bundle prose
    const savedChapters = await db.chapterScripts.where('bookId').equals(book.bookId).toArray();
    const customChapters = savedChapters.filter((ch) => ch.provider !== 'bundle-imported');
    if (customChapters.length > 0) {
      const entryPath = uniqueZipPath('chapterScripts', book.bookId, usedChapterPaths);
      await zipWriter.add(entryPath, new zip.TextReader(JSON.stringify(customChapters)), { level: 6 });
      chapterScriptManifest.push({ bookId: book.bookId, path: entryPath });
      customChapterCount += customChapters.length;
    }
  }

  parsed.epubManifest = epubManifest;
  parsed.scriptManifest = scriptManifest;
  parsed.chapterScriptManifest = chapterScriptManifest;
  await zipWriter.add('backup.json', new zip.TextReader(JSON.stringify(parsed, null, 2)), { level: 6 });
  const blob = await zipWriter.close();
  return { blob, epubCount, scriptCount, customChapterCount, totalBytes: blob.size };
}

export async function isLibraryBackupZip(file: File): Promise<boolean> {
  const reader = new zip.ZipReader(new zip.BlobReader(file));
  try {
    const entries = await reader.getEntries();
    return entries.some((e) => !e.directory && e.filename.replace(/\\/g, '/') === 'backup.json');
  } finally {
    await reader.close();
  }
}

export async function importFullLibraryZipBackup(
  file: File,
  fallbackBookId?: string,
  onProgress?: (msg: string) => void
): Promise<{
  restored: number;
  checksumOk: boolean;
  epubsRestored: number;
  scriptsRestored: number;
  customChaptersRestored: number;
  rawJson: string;
} | null> {
  const reader = new zip.ZipReader(new zip.BlobReader(file));
  try {
    const entries = await reader.getEntries();
    const byName = new Map<string, zip.FileEntry>();
    for (const e of entries) {
      if (!e.directory) byName.set(e.filename.replace(/\\/g, '/'), e as zip.FileEntry);
    }

    const backupEntry = byName.get('backup.json');
    if (!backupEntry) return null;

    const rawJson = await backupEntry.getData(new zip.TextWriter());
    const data = JSON.parse(rawJson) as {
      books?: BookRecord[];
      epubManifest?: BackupEpubManifestEntry[];
      scriptManifest?: BackupScriptManifestEntry[];
      chapterScriptManifest?: BackupScriptManifestEntry[];
      [key: string]: unknown;
    };

    // 1) Restore series, shelves, characters, bookmarks, highlights, glossary, stats, and matching book progress
    const { restored, checksumOk, scriptsRestored: inlineScriptsRestored } = await importJsonBackupData(rawJson, fallbackBookId);

    // 2) Restore organized EPUB binaries into OPFS (with IndexedDB fallback) & recreate full BookRecords
    const manifest = Array.isArray(data.epubManifest) ? data.epubManifest : [];
    const booksById = new Map<string, BookRecord>(
      (Array.isArray(data.books) ? data.books : []).map((b) => [b.bookId, b])
    );

    let epubsRestored = 0;
    for (let i = 0; i < manifest.length; i++) {
      const m = manifest[i];
      const normPath = m.path.replace(/\\/g, '/');
      const entry = byName.get(normPath);
      if (!entry) continue;
      const meta = booksById.get(m.bookId);
      onProgress?.(`Restoring EPUB ${i + 1}/${manifest.length}: ${meta?.title || m.bookId}`);
      const epubBlob = await entry.getData(new zip.BlobWriter('application/epub+zip'));
      const saved = await saveEpubBinary(m.bookId, epubBlob);
      if (meta) {
        const existing = await db.books.get(meta.bookId);
        await db.books.put({
          ...meta,
          storageBackend: saved.storage,
          sizeBytes: saved.size,
          // Keep newer local progress if already present with a later timestamp
          currentChapterIndex:
            existing && (existing.lastReadAt || 0) > (meta.lastReadAt || 0)
              ? existing.currentChapterIndex
              : meta.currentChapterIndex,
          currentSpreadIndex:
            existing && (existing.lastReadAt || 0) > (meta.lastReadAt || 0)
              ? existing.currentSpreadIndex
              : meta.currentSpreadIndex,
          scrollRatio:
            existing && (existing.lastReadAt || 0) > (meta.lastReadAt || 0)
              ? existing.scrollRatio
              : meta.scrollRatio,
          highestAnalyzedChapter: Math.max(
            existing?.highestAnalyzedChapter ?? -1,
            meta.highestAnalyzedChapter ?? -1
          )
        });
      }
      epubsRestored += 1;
    }

    // 3) Restore saved per-book script bundles (manifest first for exact bookId, fallback for legacy ZIPs)
    let scriptsRestored = inlineScriptsRestored;
    const restoredScriptPaths = new Set<string>();
    const scriptManifest = Array.isArray(data.scriptManifest) ? data.scriptManifest : [];
    for (const sm of scriptManifest) {
      const normPath = sm.path.replace(/\\/g, '/');
      const entry = byName.get(normPath);
      if (!entry || !sm.bookId) continue;
      try {
        const txt = await entry.getData(new zip.TextWriter());
        const bundle = JSON.parse(txt) as StoredBookBundle;
        await saveBookScriptBundle(sm.bookId, bundle);
        restoredScriptPaths.add(normPath);
        scriptsRestored += 1;
      } catch {
        // Skip malformed script entry
      }
    }
    for (const [name, entry] of byName.entries()) {
      if (!name.startsWith('scripts/') || !name.endsWith('.json') || restoredScriptPaths.has(name)) continue;
      const bookId = name.slice('scripts/'.length, -'.json'.length);
      if (!bookId) continue;
      try {
        const txt = await entry.getData(new zip.TextWriter());
        const bundle = JSON.parse(txt) as StoredBookBundle;
        await saveBookScriptBundle(bookId, bundle);
        scriptsRestored += 1;
      } catch {
        // Skip malformed script entry
      }
    }

    // 4) Restore custom/edited chapterScripts (manual edits & rolling AI batch chapters)
    let customChaptersRestored = 0;
    const chapterScriptManifest = Array.isArray(data.chapterScriptManifest) ? data.chapterScriptManifest : [];
    for (const cm of chapterScriptManifest) {
      const normPath = cm.path.replace(/\\/g, '/');
      const entry = byName.get(normPath);
      if (!entry) continue;
      try {
        const txt = await entry.getData(new zip.TextWriter());
        const records = JSON.parse(txt) as ChapterScriptRecord[];
        if (Array.isArray(records) && records.length > 0) {
          await db.chapterScripts.bulkPut(records);
          customChaptersRestored += records.length;
        }
      } catch {
        // Skip malformed chapterScript entry
      }
    }

    return { restored, checksumOk, epubsRestored, scriptsRestored, customChaptersRestored, rawJson };
  } finally {
    await reader.close();
  }
}
