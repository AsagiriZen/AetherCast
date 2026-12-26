// Smart series auto-naming, volume extraction, and folder-based grouping helpers.

const STOP_TRAILING_RE =
  /[\s\-–—:,._]*(?:(?:vol(?:ume)?|book|bk|part|pt|ch(?:apter)?|ep(?:isode)?|issue|no|number|#)\.?(?:\s*\d+)?|\(\s*(?:vol(?:ume)?|book|part)?\.?\s*\d+\s*\)|\[\s*\d+\s*\]|\d{1,4})[\s\-–—:,._]*$/i;

const GENERIC_SINGLE_WORDS = new Set(['the', 'a', 'an', 'my', 'our', 'new', 'vol', 'volume', 'book', 'part', 'chapter']);

export function cleanSeriesName(raw: string): string {
  let s = (raw || '').replace(/\.epub$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Repeatedly strip trailing volume/book/number tokens (e.g. "Nano Machine Vol. 02 (1)")
  for (let i = 0; i < 3; i++) {
    const next = s.replace(STOP_TRAILING_RE, '').trim();
    if (!next || next === s || next.length < 2) break;
    s = next;
  }
  s = s.replace(/[\s\-–—:,._]+$/g, '').trim();
  return s || (raw || '').trim() || 'New Series';
}

export function inferSeriesNameFromPair(titleA: string, titleB: string): string {
  const cleanA = (titleA || '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanB = (titleB || '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

  const wordsA = cleanA.split(/\s+/).filter(Boolean);
  const wordsB = cleanB.split(/\s+/).filter(Boolean);

  // Common word prefix (handles "Nanomachine 1" + "Nanomachine 02" -> "Nanomachine")
  const norm = (w: string) => w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  let commonCount = 0;
  while (
    commonCount < wordsA.length &&
    commonCount < wordsB.length &&
    norm(wordsA[commonCount]) === norm(wordsB[commonCount]) &&
    norm(wordsA[commonCount]).length > 0
  ) {
    commonCount++;
  }

  if (commonCount > 0) {
    const joined = wordsA.slice(0, commonCount).join(' ');
    const stripped = cleanSeriesName(joined);
    if (stripped.length >= 3 && !GENERIC_SINGLE_WORDS.has(stripped.toLowerCase())) {
      return stripped;
    }
  }

  // Fallback: common character prefix trimmed to word boundary (handles "Nanomachine1" vs "Nanomachine2")
  const minLen = Math.min(cleanA.length, cleanB.length);
  let p = 0;
  while (p < minLen && cleanA[p].toLowerCase() === cleanB[p].toLowerCase()) p++;
  if (p >= 4) {
    const charPrefix = cleanSeriesName(cleanA.slice(0, p));
    if (charPrefix.length >= 3 && !GENERIC_SINGLE_WORDS.has(charPrefix.toLowerCase())) {
      return charPrefix;
    }
  }

  // Last resort: strip volume number from first book's title
  const fromA = cleanSeriesName(cleanA);
  if (fromA.length >= 3 && !GENERIC_SINGLE_WORDS.has(fromA.toLowerCase())) return fromA;
  return cleanSeriesName(cleanB);
}

export function inferVolumeNumberFromText(text: string): number | null {
  const s = (text || '').replace(/\.epub$/i, '').replace(/[_]+/g, ' ').trim();
  const explicit = s.match(/(?:vol(?:ume)?|book|bk|part|pt|#)\.?\s*(\d{1,4})/i);
  if (explicit) return parseInt(explicit[1], 10);
  const trailing = s.match(/(?:^|[\s\-–—:,._(])(\d{1,4})(?:\s*\))?$/);
  if (trailing) {
    const n = parseInt(trailing[1], 10);
    if (n >= 0 && n < 2000) return n;
  }
  return null;
}

export function formatFolderName(folderName: string): string {
  return folderName.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function extractFolderSeriesFromPath(relPath: string, hasSubfolders: boolean): string | null {
  return extractFolderSeriesAndSectionFromPath(relPath, hasSubfolders).seriesName;
}

export function extractFolderSeriesAndSectionFromPath(
  relPath: string,
  hasSubfolders: boolean
): { seriesName: string | null; sectionName: string | null } {
  const norm = (relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!norm) return { seriesName: null, sectionName: null };
  const parts = norm.split('/').filter(Boolean);
  if (parts.length < 2) return { seriesName: null, sectionName: null };
  if (parts.length === 2) {
    // Only 1 folder deep (e.g. "Nano Machine/01.epub")
    return { seriesName: hasSubfolders ? null : formatFolderName(parts[0]), sectionName: null };
  }
  if (parts.length === 3) {
    // e.g. "WebNovels/Absolute Sword Sense/vol1.epub"
    return { seriesName: formatFolderName(parts[1]), sectionName: null };
  }
  // 4+ parts (e.g. "WebNovels/MySeries/Season 1/vol1.epub") -> series + section!
  return {
    seriesName: formatFolderName(parts[parts.length - 3]),
    sectionName: formatFolderName(parts[parts.length - 2])
  };
}

export function normalizeBookTitle(title: string): string {
  return (title || '')
    .toLowerCase()
    .replace(/\.epub$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
