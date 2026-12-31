import type { BookRecord, CastPreset, CharacterRecord, TextSegment } from '../../types';
import { RTOC_CAST_PRESET } from './rtocPreset';
import { CRA_CAST_PRESET } from './craPreset';

export const BUILTIN_CAST_PRESETS: CastPreset[] = [RTOC_CAST_PRESET, CRA_CAST_PRESET];

function normalizeText(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findMatchingCastPreset(
  book: Pick<BookRecord, 'title' | 'author' | 'totalChapters'> | null | undefined
): CastPreset | null {
  if (!book) return null;
  const title = normalizeText(book.title);
  const author = normalizeText(book.author);
  for (const preset of BUILTIN_CAST_PRESETS) {
    const titleOk = title.includes(normalizeText(preset.titleMatch));
    const authorOk =
      !preset.authorMatch ||
      author.includes(normalizeText(preset.authorMatch)) ||
      (preset.presetId.startsWith('cra') &&
        (author.includes('kwan') || !author || author === 'unknown author' || title === 'crazy rich asians'));
    if (titleOk && (authorOk || title.includes('tale of cultivation'))) {
      return preset;
    }
  }
  return null;
}

export function buildCharactersFromPreset(preset: CastPreset, bookId: string): CharacterRecord[] {
  return preset.characters.map((c) => ({
    characterId: `preset_${preset.presetId}_${c.key}`,
    bookId,
    canonicalName: c.canonicalName,
    aliases: [...c.aliases],
    traits: { ...c.traits },
    voiceDescription: c.voiceDescription,
    actingProfile: c.actingProfile,
    voiceId: '',
    geminiVoice: c.geminiVoice,
    phononVoice: c.phononVoice,
    kokoroVoice: c.kokoroVoice,
    pitch: c.pitch,
    depth: c.depth ?? 0,
    speed: c.speed,
    isUserLocked: true,
    firstSeenChapter: c.firstSeenChapter,
    lastSeenChapter: c.lastSeenChapter,
    lineCount: c.lineCount
  }));
}

export interface CompactScriptsPayload {
  presetId: string;
  totalChapters: number;
  keys: string[];
  chapters: Record<string, [number, TextSegment['mode']][]>;
  narration?: Record<string, [number, number][]>; // RLE [keyIdx, runCount] over !isDialogue segments (1st-person Seo vs 3rd-person N)
  environments?: Record<string, string>; // Dominant ambient soundscape per chapter
  emotions?: Record<string, Record<string, string>>; // Per-chapter, per-character short emotion/acting cues
}

const scriptsCache = new Map<string, Promise<CompactScriptsPayload | null>>();

export function loadPresetCompactScripts(
  preset: CastPreset,
  bypassCache = false
): Promise<CompactScriptsPayload | null> {
  if (!preset.compactScriptsUrl) return Promise.resolve(null);
  const cacheKey = preset.compactScriptsUrl;
  if (!bypassCache) {
    const existing = scriptsCache.get(cacheKey);
    if (existing) return existing;
  }

  const fetchUrl = bypassCache
    ? `${preset.compactScriptsUrl}${preset.compactScriptsUrl.includes('?') ? '&' : '?'}_t=${Date.now()}`
    : preset.compactScriptsUrl;

  const p = fetch(fetchUrl, bypassCache ? { cache: 'no-store' } : undefined)
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  scriptsCache.set(cacheKey, p);
  return p;
}

// Overlay compact zero-text speaker-tag index + optional 1st/3rd-person narration POV runs onto a chapter
export function applyCompactScriptToSegments(
  baseSegments: TextSegment[],
  chapterEntries: [number, TextSegment['mode']][] | undefined,
  keys: string[],
  presetId: string,
  narrationRle?: [number, number][]
): TextSegment[] {
  if ((!chapterEntries?.length && !narrationRle?.length) || !keys.length) return baseSegments;

  const resolveSpeakerId = (keyIdx: number) => {
    const rawKey = keys[keyIdx] || 'N';
    return rawKey === 'N' || rawKey === 'SYS' || rawKey === 'U_M' || rawKey === 'U_F'
      ? rawKey
      : `preset_${presetId}_${rawKey}`;
  };

  // Expand compact RLE narration POV array once per chapter load (typically 1-4 tuples!)
  const narrKeys: number[] = [];
  if (narrationRle && narrationRle.length > 0) {
    for (const [keyIdx, count] of narrationRle) {
      for (let k = 0; k < count; k++) narrKeys.push(keyIdx);
    }
  }

  let dlgPtr = 0;
  let narrPtr = 0;
  return baseSegments.map((seg) => {
    if (!seg.isDialogue) {
      if (narrKeys.length === 0) return seg;
      const nKeyIdx = narrKeys[narrPtr++];
      if (nKeyIdx === undefined) return seg;
      const speakerId = resolveSpeakerId(nKeyIdx);
      return speakerId === seg.speakerId ? seg : { ...seg, speakerId };
    }
    if (!chapterEntries || !chapterEntries.length) return seg;
    const entry = chapterEntries[dlgPtr++];
    if (!entry) return seg;
    const [keyIdx, mode] = entry;
    const speakerId = resolveSpeakerId(keyIdx);
    const validMode: TextSegment['mode'] =
      mode === 'd' || mode === 't' || mode === 'w' || mode === 'y' ? mode : seg.mode;
    return { ...seg, speakerId, mode: validMode };
  });
}
