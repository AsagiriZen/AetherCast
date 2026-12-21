import type { BookRecord, CastPreset, CharacterRecord, TextSegment } from '../../types';
import { RTOC_CAST_PRESET } from './rtocPreset';

export const BUILTIN_CAST_PRESETS: CastPreset[] = [RTOC_CAST_PRESET];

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
    const authorOk = !preset.authorMatch || author.includes(normalizeText(preset.authorMatch));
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
    voiceId: '',
    geminiVoice: c.geminiVoice,
    phononVoice: c.phononVoice,
    kokoroVoice: c.kokoroVoice,
    pitch: c.pitch,
    speed: c.speed,
    isUserLocked: true,
    lastSeenChapter: c.lastSeenChapter,
    lineCount: c.lineCount
  }));
}

export interface CompactScriptsPayload {
  presetId: string;
  totalChapters: number;
  keys: string[];
  chapters: Record<string, [number, TextSegment['mode']][]>;
}

const scriptsCache = new Map<string, Promise<CompactScriptsPayload | null>>();

export function loadPresetCompactScripts(preset: CastPreset): Promise<CompactScriptsPayload | null> {
  if (!preset.compactScriptsUrl) return Promise.resolve(null);
  const existing = scriptsCache.get(preset.presetId);
  if (existing) return existing;

  const p = fetch(preset.compactScriptsUrl)
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  scriptsCache.set(preset.presetId, p);
  return p;
}

// Overlay compact zero-text speaker-tag index onto a chapter's locally parsed dialogue/thought segments
export function applyCompactScriptToSegments(
  baseSegments: TextSegment[],
  chapterEntries: [number, TextSegment['mode']][] | undefined,
  keys: string[],
  presetId: string
): TextSegment[] {
  if (!chapterEntries || !chapterEntries.length || !keys.length) return baseSegments;
  let ptr = 0;
  return baseSegments.map((seg) => {
    if (!seg.isDialogue) return seg;
    const entry = chapterEntries[ptr++];
    if (!entry) return seg;
    const [keyIdx, mode] = entry;
    const rawKey = keys[keyIdx] || 'N';
    const speakerId =
      rawKey === 'N' || rawKey === 'SYS' || rawKey === 'U_M' || rawKey === 'U_F'
        ? rawKey
        : `preset_${presetId}_${rawKey}`;
    const validMode: TextSegment['mode'] =
      mode === 'd' || mode === 't' || mode === 'w' || mode === 'y' ? mode : seg.mode;
    return { ...seg, speakerId, mode: validMode };
  });
}
