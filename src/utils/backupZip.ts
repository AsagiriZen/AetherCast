import * as zip from '@zip.js/zip.js';
import {
  db,
  exportJsonBackupData,
  importJsonBackupData,
  loadEpubBinary,
  saveEpubBinary,
  type BackupScope
} from '../db.ts';
import type { BookRecord, SeriesRecord, ShelfRecord } from '../types.ts';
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

export async function exportFullLibraryZipBackup(options: {
  scope?: BackupScope;
  scopedBookId?: string;
  encryptedApiKeys?: unknown;
  onProgress?: (msg: string) => void;
}): Promise<{ blob: Blob; epubCount: number; scriptCount: number; totalBytes: number }> {
  const scope = options.scope || 'all';
  const rawJson = await exportJsonBackupData(scope, options.scopedBookId);
  const parsed = JSON.parse(rawJson) as {
    books?: BookRecord[];
    series?: SeriesRecord[];
    shelves?: ShelfRecord[];
    epubManifest?: BackupEpubManifestEntry[];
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
  const epubManifest: BackupEpubManifestEntry[] = [];

  const zipWriter = new zip.ZipWriter(new zip.BlobWriter('application/zip'));
  let epubCount = 0;
  let scriptCount = 0;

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

  // Include any saved AI script bundles per book so custom cast/script timelines restore seamlessly
  for (const book of realBooks) {
    const bundle = await loadBookScriptBundle(book.bookId);
    if (!bundle) continue;
    await zipWriter.add(
      `scripts/${sanitizeZipPathSegment(book.bookId, 'book')}.json`,
      new zip.TextReader(JSON.stringify(bundle)),
      { level: 6 }
    );
    scriptCount += 1;
  }

  parsed.epubManifest = epubManifest;
  await zipWriter.add('backup.json', new zip.TextReader(JSON.stringify(parsed, null, 2)), { level: 6 });
  const blob = await zipWriter.close();
  return { blob, epubCount, scriptCount, totalBytes: blob.size };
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
      [key: string]: unknown;
    };

    // 1) Restore series, shelves, characters, bookmarks, highlights, glossary, stats, and matching book progress
    const { restored, checksumOk } = await importJsonBackupData(rawJson, fallbackBookId);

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
              : meta.scrollRatio
        });
      }
      epubsRestored += 1;
    }

    // 3) Restore any saved per-book script bundles inside scripts/*.json
    let scriptsRestored = 0;
    for (const [name, entry] of byName.entries()) {
      if (!name.startsWith('scripts/') || !name.endsWith('.json')) continue;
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

    return { restored, checksumOk, epubsRestored, scriptsRestored, rawJson };
  } finally {
    await reader.close();
  }
}
