// Lazy random-access EPUB engine built strictly on foliate-js + @zip.js/zip.js (NEVER epub.js)
import * as zip from '@zip.js/zip.js';
import { EPUB } from 'foliate-js/epub.js';
import type { BookRecord, ChapterBlock, ChapterMeta, FootnoteItem, InlineRun, TextSegment } from '../types';
import { DEMO_BOOK_1_CHAPTERS, DEMO_BOOK_2_CHAPTERS } from '../data/demoBooks';
import { loadEpubBinary } from '../db';

interface LoadedFoliateHandle {
  epub: any;
  zipReader: zip.ZipReader<Blob>;
  entriesByPath: Map<string, zip.Entry>;
  entriesByLower: Map<string, zip.Entry>;
  italicClasses: Set<string>;
}

const handleCache = new Map<string, LoadedFoliateHandle>();

// Bounded in-memory LRU cache of recently parsed chapters so Next/Prev switches are instant (<5ms)
const MAX_PARSED_CACHE = 6;
const parsedChapterCache = new Map<string, { blocks: ChapterBlock[]; segments: TextSegment[] }>();

function cacheParsedChapter(key: string, val: { blocks: ChapterBlock[]; segments: TextSegment[] }) {
  if (parsedChapterCache.has(key)) parsedChapterCache.delete(key);
  parsedChapterCache.set(key, val);
  if (parsedChapterCache.size > MAX_PARSED_CACHE) {
    const oldest = parsedChapterCache.keys().next().value;
    if (oldest !== undefined) parsedChapterCache.delete(oldest);
  }
}

export function getCachedParsedChapter(bookId: string, chIdx: number) {
  const key = `${bookId}::${chIdx}`;
  const hit = parsedChapterCache.get(key);
  if (hit) {
    // Refresh LRU order
    parsedChapterCache.delete(key);
    parsedChapterCache.set(key, hit);
  }
  return hit || null;
}

export function clearParsedChapterCache(bookId?: string) {
  if (!bookId) {
    parsedChapterCache.clear();
    return;
  }
  const prefix = `${bookId}::`;
  for (const k of Array.from(parsedChapterCache.keys())) {
    if (k.startsWith(prefix)) parsedChapterCache.delete(k);
  }
}

function inferMimeType(path: string): string {
  const ext = (path || '').split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    avif: 'image/avif'
  };
  return map[ext] || 'application/octet-stream';
}

function normalizeEntryPath(raw: string): string {
  let clean = (raw || '').split('#')[0].split('?')[0].replace(/^\/+/, '');
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Keep raw if malformed percent encoding
  }
  return clean;
}

function resolveRelativePath(baseDir: string, relPath: string): string {
  if (!relPath) return '';
  let clean = relPath.split('#')[0].split('?')[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Ignore
  }
  if (clean.startsWith('/')) clean = clean.slice(1);
  const parts = (baseDir ? baseDir.split('/') : []).concat(clean.split('/'));
  const stack: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') stack.pop();
    else stack.push(p);
  }
  return stack.join('/');
}

async function computeSha1(input: string | Uint8Array): Promise<Uint8Array> {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const buf = await crypto.subtle.digest('SHA-1', data.slice().buffer as ArrayBuffer);
  return new Uint8Array(buf);
}

async function buildFoliateHandle(blob: Blob): Promise<LoadedFoliateHandle> {
  const zipReader = new zip.ZipReader(new zip.BlobReader(blob), { useWebWorkers: true });
  const entries = await zipReader.getEntries();

  const entriesByPath = new Map<string, zip.Entry>();
  const entriesByLower = new Map<string, zip.Entry>();
  for (const e of entries) {
    entriesByPath.set(e.filename, e);
    entriesByLower.set(e.filename.toLowerCase(), e);
  }

  const findEntry = (rawPath: string): zip.Entry | null => {
    const clean = normalizeEntryPath(rawPath);
    if (!clean) return null;
    if (entriesByPath.has(clean)) return entriesByPath.get(clean)!;
    const lower = clean.toLowerCase();
    if (entriesByLower.has(lower)) return entriesByLower.get(lower)!;
    const fileName = lower.split('/').pop();
    if (fileName) {
      for (const [k, v] of entriesByLower.entries()) {
        if (k.endsWith('/' + fileName) || k === fileName) return v;
      }
    }
    return null;
  };

  const loader = {
    async loadText(filename: string): Promise<string | null> {
      const entry = findEntry(filename);
      if (!entry || entry.directory || !('getData' in entry)) return null;
      return await entry.getData!(new zip.TextWriter());
    },
    async loadBlob(filename: string): Promise<Blob | null> {
      const entry = findEntry(filename);
      if (!entry || entry.directory || !('getData' in entry)) return null;
      return await entry.getData!(new zip.BlobWriter(inferMimeType(filename)));
    },
    getSize(filename: string): number {
      const entry = findEntry(filename);
      return entry?.uncompressedSize || 4000;
    },
    sha1: computeSha1
  };

  const epub = new EPUB(loader);
  await epub.init();

  // Extract stylesheet italic classes once per book (e.g. .run_3 { font-style: italic })
  const italicClasses = new Set<string>();
  const cssEntries = entries.filter((e) => !e.directory && /\.css$/i.test(e.filename)).slice(0, 6);
  for (const ce of cssEntries) {
    if ('getData' in ce && ce.getData) {
      try {
        const cssText = await ce.getData(new zip.TextWriter());
        const ruleRe = /\.([a-zA-Z0-9_-]+)\s*\{[^}]*font-style\s*:\s*italic/gi;
        let rm: RegExpExecArray | null;
        while ((rm = ruleRe.exec(cssText)) !== null) {
          italicClasses.add(rm[1]);
        }
      } catch {
        // Ignore unreadable CSS
      }
    }
  }

  return { epub, zipReader, entriesByPath, entriesByLower, italicClasses };
}

function flattenTocLabels(toc: any[] | undefined, epub: any, map: Map<string, string>) {
  if (!Array.isArray(toc)) return;
  for (const item of toc) {
    if (item?.href && item?.label) {
      try {
        const cleanHref = normalizeEntryPath(item.href);
        const resolved = epub.resolveHref?.(item.href);
        if (resolved && typeof resolved.index === 'number' && epub.sections[resolved.index]) {
          const secId = epub.sections[resolved.index].id;
          if (!map.has(secId)) map.set(secId, String(item.label).trim());
        }
        if (!map.has(cleanHref)) map.set(cleanHref, String(item.label).trim());
      } catch {
        // Ignore unresolvable href
      }
    }
    if (Array.isArray(item?.subitems)) flattenTocLabels(item.subitems, epub, map);
  }
}

function formatAuthor(rawAuthor: any): string {
  if (!rawAuthor) return 'Unknown Author';
  if (typeof rawAuthor === 'string') return rawAuthor;
  if (Array.isArray(rawAuthor)) {
    return rawAuthor
      .map((a) => (typeof a === 'string' ? a : a?.name || ''))
      .filter(Boolean)
      .join(', ') || 'Unknown Author';
  }
  return rawAuthor?.name || 'Unknown Author';
}

function formatLocalizedString(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    const first = Object.values(val)[0];
    return typeof first === 'string' ? first : '';
  }
  return '';
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export interface ParsedEpubMeta {
  title: string;
  author: string;
  coverDataUrl: string | null;
  chapters: ChapterMeta[];
  totalVirtualPages: number;
  seriesName: string;
  seriesIndex: number | null;
}

export async function parseEpubWithFoliate(bookId: string | null, blob: Blob): Promise<{ meta: ParsedEpubMeta; handle: LoadedFoliateHandle }> {
  const handle = await buildFoliateHandle(blob);
  const { epub } = handle;

  const title = formatLocalizedString(epub.metadata?.title) || 'Untitled Book';
  const author = formatAuthor(epub.metadata?.author);

  // Detect series metadata from EPUB 3 belongs-to-collection
  let seriesName = '';
  let seriesIndex: number | null = null;
  const col = epub.metadata?.belongsTo?.series || epub.metadata?.belongsTo?.collection;
  if (col) {
    const firstCol = Array.isArray(col) ? col[0] : col;
    seriesName = formatLocalizedString(firstCol?.name) || '';
    if (firstCol?.position != null) {
      const n = parseFloat(String(firstCol.position));
      if (!Number.isNaN(n)) seriesIndex = n;
    }
  }

  // Cover as Data URL for IndexedDB persistence
  let coverDataUrl: string | null = null;
  try {
    const coverBlob: Blob | null = await epub.getCover();
    if (coverBlob && coverBlob.size > 0) {
      coverDataUrl = await blobToDataUrl(coverBlob);
    }
  } catch {
    // Fallback SVG cover will be generated by caller
  }

  const tocLabelMap = new Map<string, string>();
  flattenTocLabels(epub.toc, epub, tocLabelMap);

  let runningPage = 1;
  const chapters: ChapterMeta[] = (epub.sections || []).map((sec: any, idx: number) => {
    const byteSize = typeof sec.size === 'number' && sec.size > 0 ? sec.size : 4000;
    const estPages = Math.max(1, Math.round(byteSize / 1600));
    const startPage = runningPage;
    runningPage += estPages;
    return {
      index: idx,
      path: sec.id || `section_${idx}`,
      title: tocLabelMap.get(sec.id) || `Chapter ${idx + 1}`,
      estPages,
      startPage
    };
  });

  if (bookId) handleCache.set(bookId, handle);

  return {
    meta: {
      title,
      author,
      coverDataUrl,
      chapters,
      totalVirtualPages: Math.max(1, runningPage - 1),
      seriesName,
      seriesIndex
    },
    handle
  };
}

export function registerFoliateHandle(bookId: string, handle: LoadedFoliateHandle): void {
  handleCache.set(bookId, handle);
}

export function disposeFoliateHandle(bookId: string): void {
  clearParsedChapterCache(bookId);
  const handle = handleCache.get(bookId);
  if (handle) {
    try {
      handle.epub?.destroy?.();
    } catch {
      // Ignore
    }
    try {
      handle.zipReader?.close?.();
    } catch {
      // Ignore
    }
    handleCache.delete(bookId);
  }
}

export async function getRawChapterSource(
  book: BookRecord,
  chIdx: number
): Promise<{
  html: string;
  chapterPath: string;
  loadBlobFn: ((path: string) => Promise<Blob | null>) | null;
  italicClasses?: Set<string>;
}> {
  if (book.isDemo) {
    const src = book.demoKey === 2 ? DEMO_BOOK_2_CHAPTERS : DEMO_BOOK_1_CHAPTERS;
    return {
      html: src[chIdx]?.html || '<p>End of book.</p>',
      chapterPath: '',
      loadBlobFn: null
    };
  }

  let handle = handleCache.get(book.bookId);
  if (!handle) {
    const blob = await loadEpubBinary(book.bookId);
    if (!blob) throw new Error('EPUB binary not found in browser storage.');
    handle = await buildFoliateHandle(blob);
    handleCache.set(book.bookId, handle);
  }

  const section = handle.epub.sections[chIdx];
  const chPath = section?.id || book.chapters[chIdx]?.path || '';
  const html = (await handle.epub.loadText(chPath)) || '';

  return {
    html,
    chapterPath: chPath,
    loadBlobFn: (path: string) => handle!.epub.loadBlob(path),
    italicClasses: handle.italicClasses
  };
}

// Fast cached chapter loader & background adjacent-chapter prefetcher
export async function loadAndParseChapter(
  book: BookRecord,
  chIdx: number,
  blobUrlCache: Map<string, string>,
  cacheImages = true
): Promise<{ blocks: ChapterBlock[]; segments: TextSegment[] }> {
  if (cacheImages) {
    const cached = getCachedParsedChapter(book.bookId, chIdx);
    if (cached) return cached;
  }
  const { html, chapterPath, loadBlobFn, italicClasses } = await getRawChapterSource(book, chIdx);
  const parsed = await parseChapterToRichBlocks(
    html,
    chapterPath,
    loadBlobFn,
    blobUrlCache,
    cacheImages,
    italicClasses
  );
  if (cacheImages) {
    cacheParsedChapter(`${book.bookId}::${chIdx}`, parsed);
  }
  return parsed;
}

export function prefetchChapter(book: BookRecord, chIdx: number, blobUrlCache: Map<string, string>): void {
  if (chIdx < 0 || chIdx >= book.totalChapters) return;
  if (getCachedParsedChapter(book.bookId, chIdx)) return;
  loadAndParseChapter(book, chIdx, blobUrlCache, true).catch(() => {});
}

// Lazy full-text search across ALL raw EPUB spine chapters via @zip.js/zip.js (supports progress + cancel!)
export async function searchRawEpubChapters(
  book: BookRecord,
  query: string,
  options?: {
    signal?: AbortSignal;
    maxResults?: number;
    onProgress?: (scanned: number, total: number) => void;
  }
): Promise<Array<{ chapterIndex: number; text: string }>> {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];
  const maxResults = options?.maxResults ?? 60;
  const results: Array<{ chapterIndex: number; text: string }> = [];

  for (let i = 0; i < book.totalChapters; i++) {
    if (options?.signal?.aborted) break;
    try {
      const { html } = await getRawChapterSource(book, i);
      const plain = html
        .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&rsquo;/g, '’')
        .replace(/&lsquo;/g, '‘')
        .replace(/&rdquo;/g, '”')
        .replace(/&ldquo;/g, '“')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');
      const lower = plain.toLowerCase();
      const idx = lower.indexOf(q);
      if (idx >= 0) {
        const start = Math.max(0, idx - 55);
        const end = Math.min(plain.length, idx + q.length + 75);
        const snippet = `${start > 0 ? '…' : ''}${plain.slice(start, end).trim()}${end < plain.length ? '…' : ''}`;
        results.push({ chapterIndex: i, text: snippet });
        if (results.length >= maxResults) {
          options?.onProgress?.(i + 1, book.totalChapters);
          break;
        }
      }
    } catch {
      // Skip unreadable chapter
    }
    if (i % 8 === 0 || i === book.totalChapters - 1) {
      options?.onProgress?.(i + 1, book.totalChapters);
      // Yield to UI thread so typing/cancelling stays buttery smooth on 1,000+ chapters!
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return results;
}

// Safely extract inline runs (preserving italic, bold, and clickable superscript footnotes without XSS)
function extractInlineRunsFromElement(el: Element, footnoteMap: Map<string, string>): {
  runs: InlineRun[];
  footnotes: FootnoteItem[];
} {
  const runs: InlineRun[] = [];
  const footnotes: FootnoteItem[] = [];

  const walk = (node: Node, style: { italic?: boolean; bold?: boolean }) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent || '';
      if (txt) runs.push({ kind: 'text', text: txt, italic: style.italic, bold: style.bold });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const elem = node as Element;
    const tag = elem.tagName.toLowerCase();

    if (tag === 'sup') {
      const a = elem.querySelector('a[href^="#"]');
      const href = a?.getAttribute('href') || elem.getAttribute('href') || '';
      const targetId = href.replace(/^#/, '');
      const label = (elem.textContent || '*').trim();
      const noteText =
        (targetId && footnoteMap.get(targetId)) ||
        elem.getAttribute('data-footnote') ||
        '';
      if (noteText) {
        footnotes.push({ label, text: noteText });
        runs.push({ kind: 'footnote', label, text: noteText });
        return;
      }
    }

    if (tag === 'a' && elem.getAttribute('href')?.startsWith('#')) {
      const targetId = elem.getAttribute('href')!.slice(1);
      const noteText = footnoteMap.get(targetId);
      if (noteText && (elem.getAttribute('epub:type') === 'noteref' || /^\s*\[?\d+\]?\s*$/.test(elem.textContent || ''))) {
        const label = (elem.textContent || '*').trim();
        footnotes.push({ label, text: noteText });
        runs.push({ kind: 'footnote', label, text: noteText });
        return;
      }
    }

    const nextStyle = {
      italic: style.italic || tag === 'em' || tag === 'i',
      bold: style.bold || tag === 'strong' || tag === 'b'
    };
    for (const child of Array.from(elem.childNodes)) {
      walk(child, nextStyle);
    }
  };

  for (const child of Array.from(el.childNodes)) {
    walk(child, {});
  }

  return { runs, footnotes };
}

export async function parseChapterToRichBlocks(
  rawHtml: string,
  chapterPath: string,
  loadBlobFn: ((path: string) => Promise<Blob | null>) | null,
  blobUrlCache: Map<string, string>,
  cacheImages = true,
  italicClasses?: Set<string>
): Promise<{ blocks: ChapterBlock[]; segments: TextSegment[] }> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml || '', 'text/html');
  doc.querySelectorAll('script, style, link, meta, iframe, object, embed').forEach((el) => el.remove());

  const chapterDir = chapterPath && chapterPath.includes('/')
    ? chapterPath.slice(0, chapterPath.lastIndexOf('/'))
    : '';

  const footnoteMap = new Map<string, string>();
  doc.querySelectorAll('[id]').forEach((el) => {
    const id = el.getAttribute('id');
    if (id && /^(fn|note|footnote|endnote|nt)/i.test(id)) {
      const txt = el.textContent?.trim();
      if (txt) footnoteMap.set(id, txt);
    }
  });

  const resolveImageSrc = async (rawSrc: string | null): Promise<string | null> => {
    if (!rawSrc || !cacheImages) return null;
    if (rawSrc.startsWith('data:') || rawSrc.startsWith('blob:') || /^https?:\/\//i.test(rawSrc)) {
      return rawSrc;
    }
    if (!loadBlobFn) return null;
    const resolved = resolveRelativePath(chapterDir, rawSrc);
    if (blobUrlCache.has(resolved)) return blobUrlCache.get(resolved)!;
    try {
      const blob = await loadBlobFn(resolved);
      if (!blob) return null;
      const typed = blob.type ? blob : new Blob([blob], { type: inferMimeType(resolved) });
      const url = URL.createObjectURL(typed);
      blobUrlCache.set(resolved, url);
      return url;
    } catch {
      return null;
    }
  };

  // Synchronous DOM walk (avoids thousands of microtask ticks per chapter!);
  // collect image placeholders and resolve them in parallel only when present.
  const rawBlocks: Omit<ChapterBlock, 'blockIndex'>[] = [];
  const pendingImages: Array<{ blockIdx: number; kind: 'img' | 'svg'; ref: string }> = [];

  const processNode = (node: Node) => {
    if (!node) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent?.trim();
      if (t) rawBlocks.push({ type: 'paragraph', text: t, html: t, footnotes: [], inlineRuns: [{ kind: 'text', text: t }] });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const elem = node as Element;
    const tag = elem.tagName.toLowerCase();

    if (tag === 'img') {
      if (cacheImages) {
        const src = elem.getAttribute('src');
        if (src) {
          const idx = rawBlocks.length;
          rawBlocks.push({ type: 'image', src: '', alt: elem.getAttribute('alt') || 'Illustration' });
          pendingImages.push({ blockIdx: idx, kind: 'img', ref: src });
        }
      }
      return;
    }

    if (tag === 'svg') {
      const imgEl = elem.querySelector('image');
      if (imgEl) {
        if (cacheImages) {
          const href =
            imgEl.getAttribute('xlink:href') ||
            imgEl.getAttribute('href') ||
            imgEl.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
          if (href) {
            const idx = rawBlocks.length;
            rawBlocks.push({ type: 'image', src: '', alt: elem.getAttribute('aria-label') || 'Illustration' });
            pendingImages.push({ blockIdx: idx, kind: 'img', ref: href });
          }
        }
        return;
      }
      if (cacheImages) {
        const serialized = new XMLSerializer().serializeToString(elem);
        const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
        rawBlocks.push({ type: 'image', src: dataUrl, alt: elem.getAttribute('aria-label') || 'Illustration' });
      }
      return;
    }

    if (tag === 'hr') {
      rawBlocks.push({ type: 'hr' });
      return;
    }

    if (/^h[1-4]$/.test(tag)) {
      const text = elem.textContent?.trim();
      if (text) rawBlocks.push({ type: 'heading', level: Number(tag[1]), text });
      return;
    }

    if (tag === 'blockquote') {
      const text = elem.textContent?.trim();
      if (text) rawBlocks.push({ type: 'blockquote', text });
      return;
    }

    if (tag === 'p' || tag === 'li' || tag === 'figure') {
      if (elem.querySelector('img, svg')) {
        for (let i = 0; i < elem.childNodes.length; i++) {
          processNode(elem.childNodes[i]);
        }
        return;
      }
      const { runs, footnotes } = extractInlineRunsFromElement(elem, footnoteMap);
      const hasSup = !!elem.querySelector('sup');
      let text: string;
      if (hasSup) {
        const clone = elem.cloneNode(true) as Element;
        clone.querySelectorAll('sup').forEach((s) => s.remove());
        text = (clone.textContent || '').trim();
      } else {
        text = (elem.textContent || '').trim();
      }
      if (text) {
        rawBlocks.push({
          type: 'paragraph',
          text,
          html: elem.innerHTML.trim(),
          footnotes,
          inlineRuns: runs
        });
      }
      return;
    }

    if (tag === 'aside' && elem.id && /^(fn|note|footnote|endnote)/i.test(elem.id)) return;

    for (let i = 0; i < elem.childNodes.length; i++) {
      processNode(elem.childNodes[i]);
    }
  };

  if (doc.body) {
    for (let i = 0; i < doc.body.childNodes.length; i++) {
      processNode(doc.body.childNodes[i]);
    }
  }

  // Resolve all chapter images in parallel only if any exist
  if (pendingImages.length > 0) {
    await Promise.all(
      pendingImages.map(async (item) => {
        const resolved = await resolveImageSrc(item.ref);
        rawBlocks[item.blockIdx].src = resolved || '';
      })
    );
  }

  const filteredRaw = rawBlocks.filter((b) => b.type !== 'image' || !!b.src);
  const blocks: ChapterBlock[] = filteredRaw.map((b, idx) => ({ ...b, blockIndex: idx }));
  const segments: TextSegment[] = [];
  let speakIdx = 0;

  // Build quick helper for italic detection without re-creating DOMParser
  const checkPureItalic = (html: string | undefined, text: string): boolean => {
    if (!html || /[“"]/.test(text)) return false;
    const trimmed = html.trim();
    if (/^<(em|i)>[\s\S]*<\/(em|i)>$/i.test(trimmed)) return true;
    if (italicClasses && italicClasses.size > 0) {
      const spanClass = trimmed.match(/^<span\s+class="([^"]+)"[^>]*>[\s\S]*<\/span>$/i)?.[1];
      if (spanClass && spanClass.split(/\s+/).some((c) => italicClasses.has(c))) return true;
    }
    return false;
  };

  const SCENE_DIVIDER_RE = /^\s*(\*{3,}|-{3,}|~{3,}|#{3,}|={3,}|◆+|◇+|•{3,})\s*$/;
  let inOpenQuote: 'curly' | 'straight' | 'jp1' | 'jp2' | null = null;
  const openQuoteChar = (kind: NonNullable<typeof inOpenQuote>) =>
    kind === 'curly' ? '”' : kind === 'jp1' ? '」' : kind === 'jp2' ? '』' : '"';

  const processInlineQuotes = (rawText: string, blockIndex: number, startLocalIdx: number) => {
    const quoteRegex = /([“"][^”"]+[”"]|「[^」]+」|『[^』]+』)/g;
    let last = 0;
    let match: RegExpExecArray | null;
    let found = false;
    let localIdx = startLocalIdx;

    while ((match = quoteRegex.exec(rawText)) !== null) {
      found = true;
      const before = rawText.slice(last, match.index).trim();
      if (before) {
        segments.push({
          segmentId: `b${blockIndex}_s${localIdx++}`,
          blockIndex,
          speakIndex: null,
          text: before,
          isDialogue: false,
          speakerId: 'N',
          mode: 'd'
        });
      }
      speakIdx += 1;
      segments.push({
        segmentId: `b${blockIndex}_s${localIdx++}`,
        blockIndex,
        speakIndex: speakIdx,
        text: match[1].trim(),
        isDialogue: true,
        speakerId: 'N',
        mode: 'd'
      });
      last = quoteRegex.lastIndex;
    }

    const after = rawText.slice(last).trim();
    if (after) {
      // Detect unclosed multi-paragraph opening quote (e.g., “Ah, Orabeoni... ending without ”)
      const unclosedMatch = after.match(/(?:^|\s)([“「『]|")([^”」』"]*)$/);
      if (unclosedMatch) {
        const ch = unclosedMatch[1];
        const offsetInAfter = unclosedMatch.index! + unclosedMatch[0].indexOf(ch);
        const leadNarr = after.slice(0, offsetInAfter).trim();
        const openDialogue = after.slice(offsetInAfter).trim();
        if (leadNarr) {
          segments.push({
            segmentId: `b${blockIndex}_s${localIdx++}`,
            blockIndex,
            speakIndex: null,
            text: leadNarr,
            isDialogue: false,
            speakerId: 'N',
            mode: 'd'
          });
        }
        if (openDialogue) {
          speakIdx += 1;
          segments.push({
            segmentId: `b${blockIndex}_s${localIdx++}`,
            blockIndex,
            speakIndex: speakIdx,
            text: openDialogue,
            isDialogue: true,
            speakerId: 'N',
            mode: 'd'
          });
          inOpenQuote = ch === '“' ? 'curly' : ch === '「' ? 'jp1' : ch === '『' ? 'jp2' : 'straight';
          return localIdx;
        }
      }
      segments.push({
        segmentId: `b${blockIndex}_s${localIdx++}`,
        blockIndex,
        speakIndex: null,
        text: after,
        isDialogue: false,
        speakerId: 'N',
        mode: 'd'
      });
    } else if (!found) {
      segments.push({
        segmentId: `b${blockIndex}_s${localIdx++}`,
        blockIndex,
        speakIndex: null,
        text: rawText,
        isDialogue: false,
        speakerId: 'N',
        mode: 'd'
      });
    }
    return localIdx;
  };

  blocks.forEach((blk) => {
    if (blk.type === 'image' || blk.type === 'hr') {
      inOpenQuote = null;
      return;
    }
    const text = blk.text || '';
    if (!text) return;

    if (blk.type === 'heading') {
      inOpenQuote = null;
      segments.push({
        segmentId: `b${blk.blockIndex}_s0`,
        blockIndex: blk.blockIndex,
        speakIndex: null,
        text,
        isDialogue: false,
        speakerId: 'N',
        mode: 'd'
      });
      return;
    }

    if (SCENE_DIVIDER_RE.test(text)) {
      inOpenQuote = null;
      segments.push({
        segmentId: `b${blk.blockIndex}_s0`,
        blockIndex: blk.blockIndex,
        speakIndex: null,
        text,
        isDialogue: false,
        speakerId: 'N',
        mode: 'd'
      });
      return;
    }

    // Continuation of an unclosed multi-paragraph quote from the previous paragraph!
    if (inOpenQuote !== null) {
      const closer = openQuoteChar(inOpenQuote);
      const closeIdx = text.indexOf(closer);
      if (closeIdx === -1) {
        speakIdx += 1;
        segments.push({
          segmentId: `b${blk.blockIndex}_s0`,
          blockIndex: blk.blockIndex,
          speakIndex: speakIdx,
          text,
          isDialogue: true,
          speakerId: 'N',
          mode: 'd'
        });
        return;
      }
      const contDialogue = text.slice(0, closeIdx + 1).trim();
      const rest = text.slice(closeIdx + 1).trim();
      inOpenQuote = null;
      let localIdx = 0;
      if (contDialogue) {
        speakIdx += 1;
        segments.push({
          segmentId: `b${blk.blockIndex}_s${localIdx++}`,
          blockIndex: blk.blockIndex,
          speakIndex: speakIdx,
          text: contDialogue,
          isDialogue: true,
          speakerId: 'N',
          mode: 'd'
        });
      }
      if (rest) processInlineQuotes(rest, blk.blockIndex, localIdx);
      return;
    }

    // Bracketed box: only short labels/titles or explicit [System: ...] notices are SYS;
    // full sentences spoken by beasts, cultivators, or deities go through speaker attribution.
    if (/^\[.+\]$/.test(text)) {
      speakIdx += 1;
      const inner = text.slice(1, -1).trim();
      const isSysLabel =
        !inner ||
        /^(?:system|notice|warning|alert|status|notification|quest|skill|technique|realm|title|rank|reward|penalty|hp|mp|qi|level|lv\.|stats?|error|tip)\b\s*[:\-–—]/i.test(inner) ||
        (inner.length <= 35 && !/[.!?…]/.test(inner));
      segments.push({
        segmentId: `b${blk.blockIndex}_s0`,
        blockIndex: blk.blockIndex,
        speakIndex: speakIdx,
        text,
        isDialogue: true,
        speakerId: isSysLabel ? 'SYS' : 'N',
        mode: 'd'
      });
      return;
    }

    // Pure italicized internal thought (including stylesheet italic classes like .run_3)
    if (checkPureItalic(blk.html, text)) {
      speakIdx += 1;
      segments.push({
        segmentId: `b${blk.blockIndex}_s0`,
        blockIndex: blk.blockIndex,
        speakIndex: speakIdx,
        text,
        isDialogue: true,
        speakerId: 'N',
        mode: 't'
      });
      return;
    }

    processInlineQuotes(text, blk.blockIndex, 0);
  });

  return { blocks, segments };
}
