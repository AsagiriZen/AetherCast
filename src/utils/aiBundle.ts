import * as zip from '@zip.js/zip.js';
import { hasOpfs, type BackupScope } from '../db';
import { AMBIENT_OPTIONS } from '../audio/ambientEngine';
import {
  GEMINI_VOICE_POOL,
  KOKORO_DEFAULT_VOICES,
  PHONON_DEFAULT_VOICES
} from '../audio/audioUtils';
import { SFX_CATALOG } from '../audio/sfxEngine';
import type { CompactScriptsPayload } from '../data/castPresets';
import type {
  BookRecord,
  CharacterRecord,
  CharacterTraits,
  GlossaryEntry,
  TextSegment,
  VoiceSettings
} from '../types';

export interface BundleCharacter {
  key: string;
  canonicalName: string;
  aliases?: string[];
  traits?: Partial<CharacterTraits>;
  personality?: string;
  archetype?: string;
  voiceDescription?: string;
  actingProfile?: string;
  geminiVoice?: string;
  kokoroVoice?: string;
  phononVoice?: string;
  pitch?: number;
  depth?: number;
  speed?: number;
  firstSeenChapter?: number;
  lastSeenChapter?: number;
  lineCount?: number;
}

export interface BundleSfxCue {
  word: string;
  kind: string;
  contextNote?: string;
}

export interface BundleGlossaryItem {
  pattern: string;
  replacement: string;
  isRegex?: boolean;
}

export interface AetherBookBundle {
  format: 'aethercast-book-bundle' | 'aetherreads-book-bundle';
  version: 1;
  title?: string;
  author?: string;
  totalChapters?: number;
  povMode?: 'auto' | 'first' | 'third';
  narratorMergedCharKey?: string | null;
  narrator?: {
    geminiVoice?: string;
    kokoroVoice?: string;
    phononVoice?: string;
    orpheusVoice?: string;
  };
  boxFxStyle?: VoiceSettings['boxFxStyle'];
  kwangStyle?: VoiceSettings['kwangStyle'];
  recommendedAmbientVolume?: number;
  characters?: BundleCharacter[];
  keys?: string[];
  chapters?: Record<string, [number, TextSegment['mode']][]>;
  narration?: Record<string, [number, number][]>;
  environments?: Record<string, string>;
  chapterEmotions?: Record<string, Record<string, string>>;
  sceneNotes?: Record<string, string>;
  sfxCues?: BundleSfxCue[];
  glossary?: BundleGlossaryItem[];
}

export interface StoredBookBundle extends CompactScriptsPayload {
  format: 'aethercast-book-bundle' | 'aetherreads-book-bundle';
  version: 1;
  chapterEmotions?: Record<string, Record<string, string>>;
  sceneNotes?: Record<string, string>;
  sfxCues?: BundleSfxCue[];
  importedAt: number;
}

// ============================================================================
// OPFS LAZY STORAGE (Zero memory bloat for 1,000+ chapter web novels)
// ============================================================================
const bundleMemCache = new Map<string, StoredBookBundle | null>();

function bundleFileName(bookId: string): string {
  return `bundle_${bookId}.json`;
}

export async function saveBookScriptBundle(bookId: string, bundle: StoredBookBundle): Promise<boolean> {
  bundleMemCache.set(bookId, bundle);
  if (!hasOpfs()) {
    try {
      localStorage.setItem(`aether_bundle_${bookId}`, JSON.stringify(bundle));
      return true;
    } catch {
      return false;
    }
  }
  try {
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle(bundleFileName(bookId), { create: true });
    const writable = await fh.createWritable();
    await writable.write(JSON.stringify(bundle));
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function loadBookScriptBundle(bookId: string): Promise<StoredBookBundle | null> {
  if (bundleMemCache.has(bookId)) return bundleMemCache.get(bookId) ?? null;
  if (hasOpfs()) {
    try {
      const root = await navigator.storage.getDirectory();
      const fh = await root.getFileHandle(bundleFileName(bookId));
      const file = await fh.getFile();
      const parsed = JSON.parse(await file.text()) as StoredBookBundle;
      bundleMemCache.set(bookId, parsed);
      return parsed;
    } catch {
      // Not present in OPFS
    }
  }
  try {
    const raw = localStorage.getItem(`aether_bundle_${bookId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredBookBundle;
      bundleMemCache.set(bookId, parsed);
      return parsed;
    }
  } catch {
    // Ignore
  }
  bundleMemCache.set(bookId, null);
  return null;
}

export async function deleteBookScriptBundle(bookId: string): Promise<void> {
  bundleMemCache.delete(bookId);
  if (hasOpfs()) {
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(bundleFileName(bookId));
    } catch {
      // Ignore missing
    }
  }
  try {
    localStorage.removeItem(`aether_bundle_${bookId}`);
  } catch {
    // Ignore
  }
}

// ============================================================================
// PROMPT GENERATOR (Live-synced to AetherCast voice, ambient & SFX catalogs)
// ============================================================================
export function generateFullBookAnalysisPrompt(book?: BookRecord | null): string {
  const validAmbients = AMBIENT_OPTIONS.filter((a) => a.id !== 'auto' && a.id !== 'none')
    .map((a) => `"${a.id}" (${a.label})`)
    .join(', ');

  const geminiList = GEMINI_VOICE_POOL.map((v) => `${v.id}[${v.gender}${v.age ? `/${v.age}` : ''}:${v.tone}]`).join(', ');
  const kokoroList = KOKORO_DEFAULT_VOICES.map((v) => `${v.id}[${v.gender}:${v.tone}]`).join(', ');
  const phononList = PHONON_DEFAULT_VOICES.map((v) => `${v.id}[${v.gender}:${v.tone}]`).join(', ');
  const sfxKinds = SFX_CATALOG.map((s) => `${s.kind} (${s.triggers})`).join('\n  - ');

  let bookBlock = `BOOK METADATA:
- I have attached the EPUB file. Auto-detect its title, author, total chapter count, and 0-based spine chapter indices.`;

  if (book) {
    const chList = book.chapters || [];
    let chSample = '';
    if (chList.length > 0 && chList.length <= 160) {
      chSample = `\nCHAPTER INDEX MAP (0-based — use these EXACT keys in "chapters" / "environments"):\n` +
        chList.map((c) => `  ${c.index}: ${c.title}`).join('\n');
    } else if (chList.length > 160) {
      const head = chList.slice(0, 25).map((c) => `  ${c.index}: ${c.title}`).join('\n');
      const tail = chList.slice(-10).map((c) => `  ${c.index}: ${c.title}`).join('\n');
      chSample = `\nCHAPTER INDEX SAMPLE (0-based, ${chList.length} total chapters):\n${head}\n  ... (${chList.length - 35} more chapters) ...\n${tail}`;
    }
    bookBlock = `BOOK METADATA (from AetherCast):
- Title: ${book.title}
- Author: ${book.author}
- Total Chapters: ${book.totalChapters}${chSample}`;
  }

  return `You are an expert audiobook director, literary analyst, and voice-casting engineer creating a complete, zero-text **AetherCast Full-Cast Book Script Bundle** (\`.json\` file, format \`"aethercast-book-bundle"\`, version \`1\`).

I am providing you with an EPUB book. Analyze the **ENTIRE book with deep scene context** — do NOT skip chapters, do NOT dump raw copyrighted chapter prose into the output, and output **strictly valid JSON** matching the exact schema below.

${bookBlock}

---

### CRITICAL QUALITY RULES (READ CAREFULLY)
1. **Context-First Speaker Attribution (NEVER lazy-lump!):**
   - Read every chapter sequentially tracking **who is actually physically present in the scene**, conversational turn-taking (A→B→A→B), honorifics, titles, aliases, and speech quirks.
   - **Unattributed lines:** When a dialogue line has no explicit "said X" tag, infer the speaker from the active conversation context — do NOT dump it onto \`"N"\` (Narrator) or the protagonist unless they genuinely spoke it.
   - **Possessive / mention trap:** If a narration line says *"Kim's sword hummed"* or *"around Yuan Li's Inner Core"*, that character is ONLY mentioned — do NOT switch the next boxed/dialogue line to them unless they are actually speaking in that scene!
   - **Nameless characters:** Reuse recurring nameless voices like \`"U_M"\` (unnamed male), \`"U_F"\` (unnamed female), or create descriptive keys like \`"shopkeeper_old"\`, \`"bandit_leader"\` when they have 3+ lines in a scene.
   - **Delivery mode codes** (for every dialogue/thought/whisper/shout/bracketed line, in exact reading order):
     - \`"d"\` = normal spoken dialogue (quotes \`"..."\`, corner brackets \`「...」\`/\`『...』\`, or spirit-comm/system boxes \`[...]\`)
     - \`"t"\` = inner thought / internal monologue (italics, single quotes for thoughts, silent reflections)
     - \`"w"\` = whispered / quiet / murmuring / dying breath
     - \`"y"\` = shouted / yelled / roaring / intense battle cry
   - **System / Boxed text:** Put true RPG/status/skill windows under \`"SYS"\`, EXCEPT when a character is speaking *through* a box / telepathy / spirit transmission (\`[...]\`) — assign that character's own key!
2. **POV Detection & Narrator Merge:**
   - Set \`"povMode"\` to \`"first"\` if prose uses first-person *"I/my"* (saves ~50% TTS calls by merging narrator with MC), \`"third"\` for omniscient/third-person, or \`"auto"\`.
   - For \`"first"\` person books, set \`"narratorMergedCharKey"\` to the protagonist's \`key\`. For \`"third"\`, set \`null\`.
   - Optional \`"narration"\` RLE map encodes \`[keyIdx, runCount]\` across non-dialogue paragraphs when POV shifts mid-book (e.g., MC POV vs side-character interlude).
3. **Complete Unique Voice Casting (Age + Personality + Acting Profile + Acoustic Depth):**
   - Give EVERY recurring character a **distinct, unique** voice pairing across all 3 engines (avoid reusing the same voice ID across main characters!).
   - Match **gender**, **age** (\`"child" | "young" | "adult" | "elder"\`), **personality**, **archetype**, **actingProfile** (short persistent Gemini acting direction e.g. \`"earnest, humble, quietly resolute delivery with restrained fatigue"\` — sent automatically on every line with 0 extra API calls!), and **pitch/depth/speed**:
     - \`"pitch"\`: \`0.7\` to \`1.4\` (default \`1.0\`)
     - \`"depth"\`: \`-8\` to \`+4\` semitones bass shift (\`0\` normal; \`-3\` to \`-6\` for ancient monsters, booming generals, demons, beasts!)
     - \`"speed"\`: \`0.7\` to \`1.5\` (\`0.90\`–\`0.95\` stoic/elder/imposing, \`1.03\`–\`1.12\` energetic/youthful)
4. **Per-Chapter Scene Emotion & Acting Cues (\`chapterEmotions\`):**
   - For EVERY chapter, analyze each active speaking character's **emotional state and scene delivery** (e.g., grief, cold sarcasm, fierce battle strain, amused teasing, trembling fear, solemn awe, ancient mockery).
   - Output compact cues under \`"chapterEmotions": { "<chIdx>": { "<char_key>": "short 3-6 word acting direction" } }\`.
   - AetherCast sends these automatically via \`speechMetadata.style\` — **zero extra API calls**, dramatically better acting!
5. **Ambient Sound Stage Analysis (per chapter):**
   - Set \`"environments"\` for each chapter to the single dominant ambient scene ID (or \`"none"\` for plain indoor neutral scenes).
   - ONLY use these exact valid IDs:
     ${validAmbients}, "none"
6. **Sound Effects (SFX) & Optional Immersion Metadata:**
   - AetherCast automatically intercepts standalone onomatopoeia/sound effects (e.g., *"Fwoosh!"*, *"Kuwa Kwang!"*, *"Squirm."*, *"Summon!"*) and plays real CC0 Foley audio instead of reading them aloud.
   - Populate optional \`"sfxCues"\` for book-specific/unusual sound-effect words (Korean/Chinese/Japanese romanized SFX, spells, monster sounds) mapped to our valid \`kind\` names below!
   - Valid SFX \`kind\` names & built-in triggers:
  - ${sfxKinds}
7. **Pronunciation Glossary (optional but recommended):**
   - Add tricky names, cultivation/magic terms, titles, or non-English words in \`"glossary"\` so TTS pronounces them accurately (e.g., \`{ "pattern": "Qi", "replacement": "Chee" }\`).
8. **Large Web Novels (500–1,500+ Chapters) — Split, Number & Package as ONE \`.zip\` File:**
   - **NEVER truncate mid-JSON or skip chapters.**
   - **Preferred (if you can create downloadable files / run Python):** Write cleanly numbered, labeled \`.json\` part files and bundle ALL of them into **one downloadable \`.zip\` archive** (e.g. \`book_slug_aethercast_bundle.zip\`) using this exact naming convention:
     - \`00_cast_meta.json\` — Full metadata (\`title\`, \`author\`, \`totalChapters\`, \`povMode\`, \`narratorMergedCharKey\`, \`narrator\`, \`boxFxStyle\`, \`kwangStyle\`, \`recommendedAmbientVolume\`), complete \`characters\` array, full \`keys\` array, \`glossary\`, and \`sfxCues\`.
     - \`01_chapters_000-049.json\` — Same \`format\`, \`version\`, \`keys\` array + \`chapters\`, \`narration\`, \`environments\`, \`chapterEmotions\`, and \`sceneNotes\` for chapters \`0\`–\`49\`.
     - \`02_chapters_050-099.json\`, \`03_chapters_100-149.json\`, ... — Continue in clean 50-chapter numbered chunks until the final chapter is complete, then zip them all into one download link. AetherCast automatically scans the \`.zip\`, sorts the numbered parts in order, remaps speaker keys, merges everything, and stores the full cast + scripts locally!
   - **Important:** Every part file inside the \`.zip\` MUST be complete, valid JSON with \`"format": "aethercast-book-bundle"\`, \`"version": 1\`, and its own matching \`"keys"\` array so speaker indices always remap safely.
   - **Fallback (if you cannot create \`.zip\` files):** Output **Part 1** as complete valid JSON with full metadata + \`characters\` + \`keys\` + \`glossary\` + \`sfxCues\` + chapters \`0\`–\`49\`. When I reply \`"continue"\`, output **Part 2** (next 50 chapters) with the same \`keys\` array.

---

### VALID VOICE CATALOGS (USE EXACT IDs!)
- **Gemini TTS voices (30):** ${geminiList}
- **Kokoro-82M voices (28):** ${kokoroList}
- **Phonon 31M voices (26):** ${phononList}
- **Groq Orpheus narrator options:** \`troy\`, \`austin\`, \`daniel\` (M), \`autumn\`, \`diana\`, \`hannah\` (F)

---

### EXACT JSON OUTPUT SCHEMA (\`.json\` file)
Output **ONLY** valid JSON (no intro, no trailing notes, no comments):

\`\`\`json
{
  "format": "aethercast-book-bundle",
  "version": 1,
  "title": "Exact Book Title",
  "author": "Author Name",
  "totalChapters": 100,
  "povMode": "first",
  "narratorMergedCharKey": "protagonist_key",
  "narrator": {
    "geminiVoice": "Charon",
    "kokoroVoice": "am_michael",
    "phononVoice": "Hugh",
    "orpheusVoice": "troy"
  },
  "boxFxStyle": "telepathy",
  "kwangStyle": "metal_hit",
  "recommendedAmbientVolume": 0.34,
  "characters": [
    {
      "key": "protagonist_key",
      "canonicalName": "Full Name",
      "aliases": ["Nickname", "Title", "Surname"],
      "traits": { "gender": "M", "age": "adult" },
      "personality": "Earnest, resilient, calm under pressure",
      "archetype": "Protagonist / Swordsman",
      "voiceDescription": "28yo calm, warm, slightly weary resolute baritone",
      "actingProfile": "earnest, calm, humble delivery with quiet stubborn resolve",
      "geminiVoice": "Iapetus",
      "kokoroVoice": "am_echo",
      "phononVoice": "Easton",
      "pitch": 0.96,
      "depth": 0,
      "speed": 0.98,
      "firstSeenChapter": 0,
      "lastSeenChapter": 99,
      "lineCount": 1240
    }
  ],
  "keys": ["N", "SYS", "U_M", "U_F", "protagonist_key"],
  "chapters": {
    "0": [[4, "d"], [4, "t"], [2, "y"], [1, "d"]],
    "1": [[4, "d"], [4, "w"]]
  },
  "narration": {
    "0": [[4, 42]],
    "1": [[0, 15], [4, 28]]
  },
  "environments": {
    "0": "rain",
    "1": "battle"
  },
  "chapterEmotions": {
    "0": {
      "protagonist_key": "quiet, watchful, damp exhaustion"
    },
    "1": {
      "protagonist_key": "fierce, breathless, strained resolve"
    }
  },
  "sceneNotes": {
    "0": "Opening scene in rain-soaked courtyard",
    "1": "Duel inside misty bamboo forest"
  },
  "sfxCues": [
    { "word": "kwaang", "kind": "metal_hit", "contextNote": "Heavy sword clash impact" }
  ],
  "glossary": [
    { "pattern": "Qi", "replacement": "Chee", "isRegex": false }
  ]
}
\`\`\`

### FIELD CONSTRAINTS
- \`"keys"\` MUST start with \`["N", "SYS", "U_M", "U_F", ...]\` followed by every character \`key\` used inside \`"chapters"\` and \`"narration"\`.
- Each tuple in \`chapters[chIdx]\` is \`[keyIndex, mode]\` where \`keyIndex\` is the 0-based index in \`"keys"\` and \`mode\` is one of \`"d" | "t" | "w" | "y"\`.
- Each tuple in \`narration[chIdx]\` is \`[keyIndex, runCount]\` (Run-Length Encoded across non-dialogue narration segments).
- \`chIdx\` keys are 0-based chapter index strings (\`"0"\`, \`"1"\`, ...).
- \`boxFxStyle\`: \`"telepathy" | "ethereal" | "crystalline" | "radio" | "hall" | "off"\`.
- \`kwangStyle\`: \`"metal_hit" | "anvil" | "boom" | "gong" | "clash"\`.
- \`recommendedAmbientVolume\`: \`0.10\` to \`0.45\`.

Now analyze the attached EPUB thoroughly and output the complete JSON bundle.`;
}

// ============================================================================
// SAFE JSON PARSER & NORMALIZER
// ============================================================================
function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  if (fenced) return fenced[1].trim();
  // Try slicing from first '{' to last '}' if chatbot added prose outside JSON
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first && !trimmed.startsWith('{')) {
    return trimmed.slice(first, last + 1);
  }
  return trimmed;
}

export type ParsedUpload =
  | { kind: 'bundle'; bundle: AetherBookBundle }
  | { kind: 'backup'; rawJson: string };

export function detectAndParseUploadedJson(rawText: string): ParsedUpload {
  const cleaned = stripCodeFences(rawText);
  const data = JSON.parse(cleaned);
  if (!data || typeof data !== 'object') {
    throw new Error('JSON must be an object.');
  }

  const isBundle =
    data.format === 'aethercast-book-bundle' ||
    data.format === 'aetherreads-book-bundle' ||
    (Array.isArray(data.keys) && data.chapters && typeof data.chapters === 'object') ||
    (Array.isArray(data.characters) && data.characters.some((c: unknown) => !!c && typeof c === 'object' && 'key' in c));

  if (isBundle) {
    return {
      kind: 'bundle',
      bundle: {
        format: 'aethercast-book-bundle',
        version: 1,
        ...data
      } as AetherBookBundle
    };
  }

  const isBackup =
    typeof data.version === 'number' ||
    Array.isArray(data.books) ||
    Array.isArray(data.characters) ||
    Array.isArray(data.glossary);

  if (isBackup) {
    return { kind: 'backup', rawJson: cleaned };
  }

  throw new Error('Unrecognized JSON format. Upload an AetherCast Book Script Bundle (.json) or backup file.');
}

function normalizeName(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const VALID_MODES = new Set<TextSegment['mode']>(['d', 't', 'w', 'y']);
const VALID_AMBIENT_SET = new Set(AMBIENT_OPTIONS.map((a) => a.id).filter((id) => id !== 'auto'));

export function buildCharacterRecordsFromBundle(
  bundle: AetherBookBundle,
  bookId: string,
  existingChars: CharacterRecord[]
): {
  characters: CharacterRecord[];
  keyToCharId: Map<string, string>;
  added: number;
  updated: number;
} {
  const byName = new Map<string, CharacterRecord>();
  for (const ec of existingChars) {
    byName.set(normalizeName(ec.canonicalName), ec);
    for (const al of ec.aliases || []) {
      const k = normalizeName(al);
      if (k && !byName.has(k)) byName.set(k, ec);
    }
  }

  const keyToCharId = new Map<string, string>();
  const resultMap = new Map<string, CharacterRecord>();
  for (const ec of existingChars) {
    resultMap.set(ec.characterId, ec);
  }

  let added = 0;
  let updated = 0;
  const incoming = bundle.characters || [];

  incoming.forEach((bc, idx) => {
    const cleanKey = (bc.key || bc.canonicalName || `char_${idx}`)
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '') || `char_${idx}`;
    const name = (bc.canonicalName || cleanKey).trim();
    const match = byName.get(normalizeName(name));
    const charId = match ? match.characterId : `bundle_${cleanKey}`;

    const descParts = [bc.voiceDescription, bc.archetype, bc.personality]
      .map((s) => (s || '').trim())
      .filter(Boolean);
    const mergedDesc = descParts.join(' · ') || match?.voiceDescription;

    const mergedAliases = Array.from(
      new Set([...(match?.aliases || []), ...(bc.aliases || [])].filter((a) => a && a.trim()))
    );

    const gPool = GEMINI_VOICE_POOL;
    const kPool = KOKORO_DEFAULT_VOICES;
    const pPool = PHONON_DEFAULT_VOICES;
    const gender: CharacterTraits['gender'] =
      bc.traits?.gender === 'M' || bc.traits?.gender === 'F' || bc.traits?.gender === 'U'
        ? bc.traits.gender
        : match?.traits?.gender || 'U';
    const age: CharacterTraits['age'] =
      bc.traits?.age === 'child' || bc.traits?.age === 'young' || bc.traits?.age === 'adult' || bc.traits?.age === 'elder'
        ? bc.traits.age
        : match?.traits?.age || 'adult';

    const record: CharacterRecord = {
      characterId: charId,
      bookId,
      canonicalName: name,
      aliases: mergedAliases,
      traits: { gender, age },
      voiceDescription: mergedDesc,
      actingProfile: bc.actingProfile?.trim() || match?.actingProfile,
      voiceId: match?.voiceId || '',
      geminiVoice: bc.geminiVoice || match?.geminiVoice || gPool[idx % gPool.length].id,
      kokoroVoice: bc.kokoroVoice || match?.kokoroVoice || kPool[idx % kPool.length].id,
      phononVoice: bc.phononVoice || match?.phononVoice || pPool[idx % pPool.length].id,
      pitch: typeof bc.pitch === 'number' ? Math.max(0.7, Math.min(1.4, bc.pitch)) : (match?.pitch ?? 1.0),
      depth: typeof bc.depth === 'number' ? Math.max(-8, Math.min(4, bc.depth)) : (match?.depth ?? 0),
      speed: typeof bc.speed === 'number' ? Math.max(0.7, Math.min(1.5, bc.speed)) : (match?.speed ?? 1.0),
      isUserLocked: true,
      firstSeenChapter: bc.firstSeenChapter ?? match?.firstSeenChapter,
      lastSeenChapter: bc.lastSeenChapter ?? match?.lastSeenChapter ?? 0,
      lineCount: bc.lineCount ?? match?.lineCount ?? 0
    };

    if (match) updated++;
    else added++;
    resultMap.set(charId, record);
    keyToCharId.set(bc.key || cleanKey, charId);
    keyToCharId.set(cleanKey, charId);
  });

  return {
    characters: Array.from(resultMap.values()),
    keyToCharId,
    added,
    updated
  };
}

export function mergeStoredBundle(
  existing: StoredBookBundle | null,
  incoming: AetherBookBundle,
  totalChaptersFallback: number
): { merged: StoredBookBundle; chaptersAdded: number; environmentsAdded: number } {
  const keys: string[] = existing?.keys?.length ? [...existing.keys] : ['N', 'SYS', 'U_M', 'U_F'];
  const keyIndex = new Map<string, number>();
  keys.forEach((k, i) => keyIndex.set(k, i));

  const incomingKeys = Array.isArray(incoming.keys) ? incoming.keys : [];
  const remap = new Map<number, number>();
  incomingKeys.forEach((rawKey, oldIdx) => {
    const k = String(rawKey || 'N');
    let nextIdx = keyIndex.get(k);
    if (nextIdx === undefined) {
      nextIdx = keys.length;
      keys.push(k);
      keyIndex.set(k, nextIdx);
    }
    remap.set(oldIdx, nextIdx);
  });

  const chapters: Record<string, [number, TextSegment['mode']][]> = { ...(existing?.chapters || {}) };
  let chaptersAdded = 0;
  if (incoming.chapters && typeof incoming.chapters === 'object') {
    for (const [chKey, entries] of Object.entries(incoming.chapters)) {
      if (!Array.isArray(entries)) continue;
      const sanitized: [number, TextSegment['mode']][] = [];
      for (const tup of entries) {
        if (!Array.isArray(tup) || tup.length < 1) continue;
        const oldIdx = Number(tup[0]) || 0;
        const mappedIdx = remap.get(oldIdx) ?? 0;
        const mode = VALID_MODES.has(tup[1] as TextSegment['mode']) ? (tup[1] as TextSegment['mode']) : 'd';
        sanitized.push([mappedIdx, mode]);
      }
      if (sanitized.length > 0) {
        chapters[chKey] = sanitized;
        chaptersAdded++;
      }
    }
  }

  const narration: Record<string, [number, number][]> = { ...(existing?.narration || {}) };
  if (incoming.narration && typeof incoming.narration === 'object') {
    for (const [chKey, runs] of Object.entries(incoming.narration)) {
      if (!Array.isArray(runs)) continue;
      const sanitized: [number, number][] = [];
      for (const tup of runs) {
        if (!Array.isArray(tup) || tup.length < 2) continue;
        const mappedIdx = remap.get(Number(tup[0]) || 0) ?? 0;
        const count = Math.max(0, Number(tup[1]) || 0);
        if (count > 0) sanitized.push([mappedIdx, count]);
      }
      if (sanitized.length > 0) narration[chKey] = sanitized;
    }
  }

  const environments: Record<string, string> = { ...(existing?.environments || {}) };
  let environmentsAdded = 0;
  if (incoming.environments && typeof incoming.environments === 'object') {
    for (const [chKey, env] of Object.entries(incoming.environments)) {
      const id = String(env || '').toLowerCase().trim();
      if (VALID_AMBIENT_SET.has(id as Parameters<typeof VALID_AMBIENT_SET.has>[0])) {
        environments[chKey] = id;
        environmentsAdded++;
      }
    }
  }

  const chapterEmotions: Record<string, Record<string, string>> = { ...(existing?.chapterEmotions || {}) };
  if (incoming.chapterEmotions && typeof incoming.chapterEmotions === 'object') {
    for (const [chKey, charMap] of Object.entries(incoming.chapterEmotions)) {
      if (!charMap || typeof charMap !== 'object') continue;
      const mergedMap: Record<string, string> = { ...(chapterEmotions[chKey] || {}) };
      for (const [ck, cue] of Object.entries(charMap)) {
        const cleanCue = String(cue || '').trim().slice(0, 120);
        if (cleanCue) mergedMap[ck] = cleanCue;
      }
      if (Object.keys(mergedMap).length > 0) chapterEmotions[chKey] = mergedMap;
    }
  }

  const sceneNotes: Record<string, string> = { ...(existing?.sceneNotes || {}), ...(incoming.sceneNotes || {}) };
  const sfxCues: BundleSfxCue[] = [
    ...(existing?.sfxCues || []),
    ...((incoming.sfxCues || []).filter((c) => c && c.word && c.kind))
  ];
  const dedupSfx = Array.from(new Map(sfxCues.map((c) => [c.word.toLowerCase(), c])).values());

  return {
    merged: {
      format: 'aethercast-book-bundle',
      version: 1,
      presetId: existing?.presetId || `bundle_${Date.now()}`,
      totalChapters: Math.max(existing?.totalChapters || 0, incoming.totalChapters || 0, totalChaptersFallback),
      keys,
      chapters,
      narration,
      environments,
      chapterEmotions,
      sceneNotes,
      sfxCues: dedupSfx,
      importedAt: Date.now()
    },
    chaptersAdded,
    environmentsAdded
  };
}

export function buildGlossaryFromBundle(
  bundle: AetherBookBundle,
  bookId: string,
  existingGlossary: GlossaryEntry[]
): { entries: GlossaryEntry[]; added: number } {
  const seen = new Set(existingGlossary.map((g) => g.pattern.toLowerCase()));
  const entries: GlossaryEntry[] = [];
  for (const item of bundle.glossary || []) {
    if (!item?.pattern?.trim()) continue;
    const key = item.pattern.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      id: `gloss_bundle_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      bookId,
      pattern: item.pattern.trim(),
      replacement: String(item.replacement ?? ''),
      isRegex: !!item.isRegex,
      enabled: true
    });
  }
  return { entries, added: entries.length };
}

export function applyBundleScriptToSegments(
  baseSegments: TextSegment[],
  bundle: StoredBookBundle,
  chapterIndex: number,
  characters: CharacterRecord[]
): TextSegment[] {
  const chEntries = bundle.chapters?.[String(chapterIndex)];
  const narrRuns = bundle.narration?.[String(chapterIndex)];
  if ((!chEntries?.length && !narrRuns?.length) || !bundle.keys?.length) return baseSegments;

  const byKey = new Map<string, string>();
  for (const c of characters) {
    byKey.set(c.characterId, c.characterId);
    const strippedBundle = c.characterId.replace(/^bundle_/, '').toLowerCase();
    byKey.set(strippedBundle, c.characterId);
    const presetMatch = c.characterId.match(/^preset_[^_]+_(.+)$/);
    if (presetMatch) byKey.set(presetMatch[1].toLowerCase(), c.characterId);
    byKey.set(normalizeName(c.canonicalName).replace(/\s+/g, '_'), c.characterId);
    for (const al of c.aliases || []) {
      const k = normalizeName(al).replace(/\s+/g, '_');
      if (k && !byKey.has(k)) byKey.set(k, c.characterId);
    }
  }

  const resolveKey = (idx: number): string => {
    const raw = bundle.keys[idx] || 'N';
    if (raw === 'N' || raw === 'SYS' || raw === 'U_M' || raw === 'U_F') return raw;
    const clean = raw.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    return byKey.get(raw) || byKey.get(clean) || byKey.get(`bundle_${clean}`) || `bundle_${clean}`;
  };

  const narrKeys: number[] = [];
  if (narrRuns && narrRuns.length > 0) {
    for (const [kIdx, count] of narrRuns) {
      for (let i = 0; i < count; i++) narrKeys.push(kIdx);
    }
  }

  let dlgPtr = 0;
  let narrPtr = 0;
  return baseSegments.map((seg) => {
    if (!seg.isDialogue) {
      if (narrKeys.length === 0) return seg;
      const nIdx = narrKeys[narrPtr++];
      if (nIdx === undefined) return seg;
      const speakerId = resolveKey(nIdx);
      return speakerId === seg.speakerId ? seg : { ...seg, speakerId };
    }
    if (!chEntries || chEntries.length === 0) return seg;
    const entry = chEntries[dlgPtr++];
    if (!entry) return seg;
    const [kIdx, mode] = entry;
    const speakerId = resolveKey(kIdx);
    const validMode = VALID_MODES.has(mode) ? mode : seg.mode;
    if (speakerId === seg.speakerId && validMode === seg.mode) return seg;
    return { ...seg, speakerId, mode: validMode };
  });
}

export interface BundleDiffSummary {
  newChars: number;
  updatedChars: number;
  chaptersCount: number;
  environmentsCount: number;
  emotionChaptersCount: number;
  glossaryCount: number;
  sfxCuesCount: number;
  warnings: string[];
}

export function previewBundleDiff(
  bundle: AetherBookBundle,
  targetBook: BookRecord | null,
  existingChars: CharacterRecord[]
): BundleDiffSummary {
  const existingNames = new Set<string>();
  for (const c of existingChars) {
    existingNames.add(normalizeName(c.canonicalName));
    for (const al of c.aliases || []) existingNames.add(normalizeName(al));
  }
  let newChars = 0;
  let updatedChars = 0;
  for (const bc of bundle.characters || []) {
    if (existingNames.has(normalizeName(bc.canonicalName || bc.key))) updatedChars++;
    else newChars++;
  }
  const warnings: string[] = [];
  const chEntries = Object.keys(bundle.chapters || {});
  if (targetBook) {
    const outOfRange = chEntries.filter((k) => Number(k) >= targetBook.totalChapters || Number(k) < 0);
    if (outOfRange.length > 0) warnings.push(`${outOfRange.length} chapter index(es) exceed book total (${targetBook.totalChapters}).`);
  }
  let invalidAmb = 0;
  for (const env of Object.values(bundle.environments || {})) {
    const id = String(env || '').toLowerCase().trim();
    if (id && id !== 'none' && !VALID_AMBIENT_SET.has(id as Parameters<typeof VALID_AMBIENT_SET.has>[0])) {
      invalidAmb++;
    }
  }
  if (invalidAmb > 0) warnings.push(`${invalidAmb} invalid ambient scene ID(s) will be skipped.`);
  const maxIdx = (bundle.keys?.length || 1) - 1;
  let badRefs = 0;
  for (const list of Object.values(bundle.chapters || {})) {
    if (!Array.isArray(list)) continue;
    for (const tup of list) {
      if (Array.isArray(tup) && Number(tup[0]) > maxIdx) badRefs++;
    }
  }
  if (badRefs > 0) warnings.push(`${badRefs} speaker index ref(s) exceed keys array (will default to Narrator).`);
  return {
    newChars,
    updatedChars,
    chaptersCount: chEntries.length,
    environmentsCount: Object.keys(bundle.environments || {}).length,
    emotionChaptersCount: Object.keys(bundle.chapterEmotions || {}).length,
    glossaryCount: (bundle.glossary || []).length,
    sfxCuesCount: (bundle.sfxCues || []).length,
    warnings
  };
}

// Merge multiple partial part*.json chatbot outputs into ONE clean shareable AetherBookBundle
export function mergeMultipleBundles(bundles: AetherBookBundle[]): AetherBookBundle {
  const keys: string[] = ['N', 'SYS', 'U_M', 'U_F'];
  const keyIndex = new Map<string, number>();
  keys.forEach((k, i) => keyIndex.set(k, i));

  const charMap = new Map<string, BundleCharacter>();
  const chapters: Record<string, [number, TextSegment['mode']][]> = {};
  const narration: Record<string, [number, number][]> = {};
  const environments: Record<string, string> = {};
  const chapterEmotions: Record<string, Record<string, string>> = {};
  const sceneNotes: Record<string, string> = {};
  const sfxMap = new Map<string, BundleSfxCue>();
  const glossMap = new Map<string, BundleGlossaryItem>();

  let title: string | undefined;
  let author: string | undefined;
  let totalChapters = 0;
  let povMode: AetherBookBundle['povMode'];
  let narratorMergedCharKey: AetherBookBundle['narratorMergedCharKey'];
  let narrator: AetherBookBundle['narrator'];
  let boxFxStyle: AetherBookBundle['boxFxStyle'];
  let kwangStyle: AetherBookBundle['kwangStyle'];
  let recommendedAmbientVolume: number | undefined;

  for (const b of bundles) {
    title = title || b.title;
    author = author || b.author;
    totalChapters = Math.max(totalChapters, b.totalChapters || 0);
    povMode = povMode || b.povMode;
    if (narratorMergedCharKey === undefined && b.narratorMergedCharKey !== undefined) {
      narratorMergedCharKey = b.narratorMergedCharKey;
    }
    narrator = narrator || b.narrator;
    boxFxStyle = boxFxStyle || b.boxFxStyle;
    kwangStyle = kwangStyle || b.kwangStyle;
    if (recommendedAmbientVolume === undefined && typeof b.recommendedAmbientVolume === 'number') {
      recommendedAmbientVolume = b.recommendedAmbientVolume;
    }

    for (const c of b.characters || []) {
      const k = (c.key || c.canonicalName || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      if (!k) continue;
      const prev = charMap.get(k);
      charMap.set(k, prev ? { ...prev, ...c, aliases: Array.from(new Set([...(prev.aliases || []), ...(c.aliases || [])])) } : c);
    }

    const remap = new Map<number, number>();
    (b.keys || []).forEach((rawKey, oldIdx) => {
      const k = String(rawKey || 'N');
      let ni = keyIndex.get(k);
      if (ni === undefined) {
        ni = keys.length;
        keys.push(k);
        keyIndex.set(k, ni);
      }
      remap.set(oldIdx, ni);
    });

    for (const [chKey, list] of Object.entries(b.chapters || {})) {
      if (!Array.isArray(list)) continue;
      chapters[chKey] = list
        .filter((t) => Array.isArray(t) && t.length >= 1)
        .map((t) => [remap.get(Number(t[0]) || 0) ?? 0, VALID_MODES.has(t[1] as TextSegment['mode']) ? (t[1] as TextSegment['mode']) : 'd']);
    }
    for (const [chKey, runs] of Object.entries(b.narration || {})) {
      if (!Array.isArray(runs)) continue;
      narration[chKey] = runs
        .filter((t) => Array.isArray(t) && t.length >= 2)
        .map((t) => [remap.get(Number(t[0]) || 0) ?? 0, Math.max(0, Number(t[1]) || 0)]);
    }
    for (const [chKey, env] of Object.entries(b.environments || {})) {
      const id = String(env || '').toLowerCase().trim();
      if (VALID_AMBIENT_SET.has(id as Parameters<typeof VALID_AMBIENT_SET.has>[0])) environments[chKey] = id;
    }
    for (const [chKey, map] of Object.entries(b.chapterEmotions || {})) {
      if (!map || typeof map !== 'object') continue;
      chapterEmotions[chKey] = { ...(chapterEmotions[chKey] || {}), ...map };
    }
    Object.assign(sceneNotes, b.sceneNotes || {});
    for (const s of b.sfxCues || []) {
      if (s?.word && s?.kind) sfxMap.set(s.word.toLowerCase(), s);
    }
    for (const g of b.glossary || []) {
      if (g?.pattern?.trim()) glossMap.set(g.pattern.trim().toLowerCase(), g);
    }
  }

  return {
    format: 'aethercast-book-bundle',
    version: 1,
    title,
    author,
    totalChapters: Math.max(totalChapters, Object.keys(chapters).length),
    povMode,
    narratorMergedCharKey,
    narrator,
    boxFxStyle,
    kwangStyle,
    recommendedAmbientVolume,
    characters: Array.from(charMap.values()),
    keys,
    chapters,
    narration,
    environments,
    chapterEmotions,
    sceneNotes,
    sfxCues: Array.from(sfxMap.values()),
    glossary: Array.from(glossMap.values())
  };
}

// Scan a .zip archive of numbered AI bundle part JSON files (00_cast_meta.json, 01_chapters_000-049.json, ...)
// and automatically merge them into one unified AetherBookBundle.
export async function extractAndMergeBundlesFromZip(
  file: File
): Promise<{ bundle: AetherBookBundle; partCount: number; partNames: string[]; skippedFiles: string[] }> {
  const reader = new zip.ZipReader(new zip.BlobReader(file));
  try {
    const entries = await reader.getEntries();
    const jsonEntries = entries
      .filter((entry) => {
        if (entry.directory) return false;
        const name = entry.filename.replace(/\\/g, '/');
        if (name.includes('__MACOSX/')) return false;
        const base = name.split('/').pop() || '';
        if (base.startsWith('.')) return false;
        return base.toLowerCase().endsWith('.json');
      })
      .sort((a, b) => a.filename.localeCompare(b.filename, undefined, { numeric: true }));

    if (jsonEntries.length === 0) {
      throw new Error('No .json bundle part files found inside this ZIP.');
    }

    const parsedBundles: AetherBookBundle[] = [];
    const partNames: string[] = [];
    const skippedFiles: string[] = [];

    for (const entry of jsonEntries) {
      try {
        const text = await (entry as any).getData(new zip.TextWriter());
        const parsed = detectAndParseUploadedJson(text);
        if (parsed.kind === 'bundle') {
          parsedBundles.push(parsed.bundle);
          partNames.push(entry.filename);
        } else {
          skippedFiles.push(entry.filename);
        }
      } catch {
        skippedFiles.push(entry.filename);
      }
    }

    if (parsedBundles.length === 0) {
      throw new Error('No valid AetherCast bundle JSON parts found inside this ZIP.');
    }

    const bundle = parsedBundles.length === 1 ? parsedBundles[0] : mergeMultipleBundles(parsedBundles);
    return {
      bundle,
      partCount: parsedBundles.length,
      partNames,
      skippedFiles
    };
  } finally {
    await reader.close().catch(() => {});
  }
}

export type { BackupScope };
