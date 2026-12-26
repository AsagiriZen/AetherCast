import type { AiSettings, CharacterRecord, ModelEntry, PendingMerge, TextSegment } from '../types';
import type { ResolvedAmbient } from '../audio/ambientEngine';
import {
  DEFAULT_GEMINI_TEXT_FALLBACKS,
  discoverGeminiModels,
  rankGeminiModels,
  supportsThinkingBudget
} from './geminiModels.ts';

export const ALLOWED_ENVIRONMENTS: ResolvedAmbient[] = [
  'none', 'rain', 'storm', 'snow', 'wind', 'fire', 'cave', 'forest', 'river', 'night', 'battle', 'temple', 'crowd'
];

// Keep SYSTEM_PROMPT 100% static/identical across chapters for automatic prompt caching (Gemini, etc.)
export const SYSTEM_PROMPT = `You are a literary dialogue-attribution engine. Read the provided chapter and return ONLY valid JSON matching the schema.
Rules:
1. Label every numbered line [1..K]. Ignore [CTX], ACTIVE_PAIR, and [N] lines in the output.
2. Speaker IDs: Reuse existing c# IDs from CAST whenever possible. NEVER dump unnamed speaking characters into N (Narrator)! For recurring nameless speakers, create descriptive n# entries in "new" (e.g. "Old Man", "Man in Suit", "Subway Passenger", "Guard", "Dokkaebi") so they keep a consistent voice. Use U_M (unnamed male), U_F (unnamed female), U_E (unnamed elder), or U_C (unnamed child) for one-off extras, SYS for system/UI boxes, and N strictly for non-dialogue quotes (signs, titles, emphasis).
3. Conversation Memory: Track active speakers and conversation partners (including ACTIVE_PAIR from the previous chapter) across long inner monologues, narration gaps, and silence beats ("..."). Reset active conversation partners ONLY on explicit scene breaks (***, ---, time/location jumps). In 1st-person prose, "I/my" speech beats belong to the protagonist; direct vocatives inside quotes (e.g. "Kim Hyung,", "Daoist Seo,") name the addressee, NOT the speaker; alternating unattributed lines swap between the active pair.
4. Modes: Set "m" to "d" (spoken dialogue), "t" (internal thought/telepathy), "w" (whisper/murmur), or "y" (shout/scream).
5. Aliases & Merges: Only add to "aliases" or "merges" when the text explicitly confirms identity (e.g. a character unmasking or stating their true name).
6. Environment: Set "env" to the chapter's dominant ambient soundscape from the allowed enum (rain, storm, snow, wind, fire, cave, forest, river, night, battle, temple, crowd), or "none" if neutral/no distinct ambience.`;

// Flat array schema with 1-letter keys (works across Gemini responseSchema, Groq, and OpenRouter strict JSON modes)
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    env: {
      type: 'STRING',
      enum: ALLOWED_ENVIRONMENTS
    },
    new: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          g: { type: 'STRING', enum: ['M', 'F', 'U'] },
          a: { type: 'STRING', enum: ['child', 'young', 'adult', 'elder'] }
        },
        required: ['id', 'name', 'g', 'a']
      }
    },
    aliases: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          add: { type: 'ARRAY', items: { type: 'STRING' } }
        },
        required: ['id', 'add']
      }
    },
    merges: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          from: { type: 'STRING' },
          to: { type: 'STRING' }
        },
        required: ['from', 'to']
      }
    },
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          i: { type: 'INTEGER' },
          s: { type: 'STRING' },
          m: { type: 'STRING', enum: ['d', 't', 'w', 'y'] }
        },
        required: ['i', 's', 'm']
      }
    }
  },
  required: ['env', 'new', 'aliases', 'merges', 'lines']
};

export interface LlmAttributionResponse {
  env?: string;
  new?: Array<{ id: string; name: string; g?: string; a?: string }>;
  aliases?: Array<{ id: string; add?: string[] }>;
  merges?: Array<{ from: string; to: string }>;
  lines?: Array<{ i: number; s: string; m?: string }>;
}

// Pipe-delimited sliding cast: main recurring characters + anyone seen in last 20 chapters (capped at 40)
export function buildSlidingCast(allChars: CharacterRecord[], chapterIndex: number, maxEntries = 40): CharacterRecord[] {
  const recentOrMain = allChars.filter(
    (c) => (c.lineCount || 0) >= 8 || c.isUserLocked || chapterIndex - (c.lastSeenChapter ?? 0) <= 20
  );
  const source = recentOrMain.length > 0 ? recentOrMain : allChars;
  return [...source]
    .sort((a, b) => {
      const aMain = (a.lineCount || 0) >= 8 || a.isUserLocked ? 1 : 0;
      const bMain = (b.lineCount || 0) >= 8 || b.isUserLocked ? 1 : 0;
      if (aMain !== bMain) return bMain - aMain;
      return (b.lastSeenChapter || 0) - (a.lastSeenChapter || 0) || (b.lineCount || 0) - (a.lineCount || 0);
    })
    .slice(0, maxEntries);
}

export function buildCompactLlmInput(
  segments: TextSegment[],
  prevCtx: string[],
  slidingCast: CharacterRecord[],
  chapterIndex: number,
  partLabel?: string,
  activeSpeakers?: string[]
): string {
  const castLines = slidingCast.map(
    (c, idx) =>
      `c${idx + 1}|${c.canonicalName}|${(c.aliases || []).join(',')}|${c.traits?.gender || 'U'},${c.traits?.age || 'adult'}`
  );
  const activeLine = activeSpeakers && activeSpeakers.length > 0
    ? `ACTIVE_PAIR: ${activeSpeakers.slice(-3).join(', ')}`
    : '';
  const ctx = (prevCtx || []).slice(-3).map((l) => `[CTX] ${l}`).join('\n');
  const segLines = segments
    .map((s) => (s.speakIndex ? `[${s.speakIndex}] ${s.text}` : `[N] ${s.text}`))
    .join('\n');
  const header = partLabel ? `CHAPTER ${chapterIndex + 1} (${partLabel}):` : `CHAPTER ${chapterIndex + 1}:`;
  return `CAST (id|name|aliases|traits):\n${castLines.join('\n') || '(none)'}\n\n${header}\n${activeLine ? activeLine + '\n' : ''}${ctx ? ctx + '\n' : ''}${segLines}`;
}

// Mega-chapter splitter: split chapters exceeding ~4,500 words at scene breaks with 3-line [CTX] bridge
export function splitMegaChapterSegments(segments: TextSegment[], maxWords = 4500): TextSegment[][] {
  const totalWords = segments.reduce((sum, s) => sum + s.text.split(/\s+/).filter(Boolean).length, 0);
  if (totalWords <= maxWords) return [segments];

  const chunks: TextSegment[][] = [];
  let current: TextSegment[] = [];
  let words = 0;

  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    const w = seg.text.split(/\s+/).filter(Boolean).length;
    const isSceneBreak = /^\s*(\*{3,}|-{3,}|~{3,}|#{3,})\s*$/.test(seg.text);

    if ((words >= maxWords * 0.75 && isSceneBreak) || words + w > maxWords) {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
        words = 0;
      }
    }
    current.push(seg);
    words += w;
  }
  if (current.length > 0) chunks.push(current);

  // Renumber speakIndex sequentially within each chunk so [1..K] stays tight for each API call
  return chunks.map((chunk) => {
    let k = 0;
    return chunk.map((s) => {
      if (s.isDialogue && s.speakerId !== 'SYS') {
        k += 1;
        return { ...s, speakIndex: k };
      }
      if (s.isDialogue && s.speakerId === 'SYS') {
        k += 1;
        return { ...s, speakIndex: k };
      }
      return { ...s, speakIndex: null };
    });
  });
}

function makeCharacter(bookId: string, name: string, gender: 'M' | 'F' | 'U', age: 'child' | 'young' | 'adult' | 'elder', chIdx: number): CharacterRecord {
  return {
    characterId: `char_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    bookId,
    canonicalName: name.trim(),
    aliases: [],
    traits: { gender, age },
    voiceId: '',
    geminiVoice: '',
    phononVoice: '',
    kokoroVoice: '',
    pitch: 1.0,
    speed: 1.0,
    isUserLocked: false,
    firstSeenChapter: chIdx,
    lastSeenChapter: chIdx,
    lineCount: 0
  };
}

// Client-side guardrails: fuzzy name-to-ID recovery, missing-index repair, safe merge gating, env validation
export function reconcileLlmOutput(
  bookId: string,
  chapterIndex: number,
  baseChunk: TextSegment[],
  slidingCast: CharacterRecord[],
  allChars: CharacterRecord[],
  llmJson: LlmAttributionResponse
): { segments: TextSegment[]; characters: CharacterRecord[]; pendingMerges: PendingMerge[]; environment?: ResolvedAmbient } {
  const idMap = new Map<string, string>();
  const idMapLower = new Map<string, string>();
  const registerId = (shortId: string, charId: string) => {
    idMap.set(shortId, charId);
    idMapLower.set(shortId.trim().toLowerCase(), charId);
  };
  slidingCast.forEach((c, i) => registerId(`c${i + 1}`, c.characterId));

  const updatedChars = allChars.map((c) => ({ ...c, aliases: [...(c.aliases || [])] }));
  const pendingMerges: PendingMerge[] = [];

  const normName = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/^(?:the|lord|lady|captain|sir|king|queen|prince|princess|senior|junior|elder|master|director|manager|section chief|deputy manager|general)\s+/i, '')
      .replace(/[\s\-_.'’]+/g, '');

  const findByName = (raw: string) => {
    const clean = raw.trim().toLowerCase();
    const norm = normName(raw);
    return updatedChars.find(
      (c) =>
        c.canonicalName.toLowerCase() === clean ||
        (norm.length >= 3 && normName(c.canonicalName) === norm) ||
        (c.aliases || []).some(
          (a) => a.toLowerCase() === clean || (norm.length >= 3 && normName(a) === norm)
        )
    );
  };

  // Register new characters
  for (const n of llmJson?.new || []) {
    if (!n?.id || !n?.name) continue;
    const ex = findByName(n.name);
    if (ex) {
      registerId(n.id, ex.characterId);
    } else {
      const gender = (['M', 'F', 'U'].includes(n.g || '') ? n.g : 'U') as 'M' | 'F' | 'U';
      const age = (['child', 'young', 'adult', 'elder'].includes(n.a || '') ? n.a : 'adult') as 'child' | 'young' | 'adult' | 'elder';
      const created = makeCharacter(bookId, n.name, gender, age, chapterIndex);
      registerId(n.id, created.characterId);
      updatedChars.push(created);
    }
  }

  // Safe alias appending (low risk — auto-append)
  for (const al of llmJson?.aliases || []) {
    const targetId = idMap.get(al.id) || idMapLower.get(String(al.id || '').trim().toLowerCase());
    const ch = targetId ? updatedChars.find((x) => x.characterId === targetId) : undefined;
    if (ch && Array.isArray(al.add)) {
      for (const alias of al.add) {
        const clean = String(alias || '').trim();
        if (clean && clean.toLowerCase() !== ch.canonicalName.toLowerCase() && !ch.aliases.some((a) => a.toLowerCase() === clean.toLowerCase())) {
          ch.aliases.push(clean);
        }
      }
    }
  }

  // Safe merge gating: gate merges involving established or user-locked characters
  for (const mg of llmJson?.merges || []) {
    const fromId = idMap.get(mg.from) || idMapLower.get(String(mg.from || '').trim().toLowerCase()) || findByName(mg.from)?.characterId;
    const toId = idMap.get(mg.to) || idMapLower.get(String(mg.to || '').trim().toLowerCase()) || findByName(mg.to)?.characterId;
    if (!fromId || !toId || fromId === toId) continue;
    const fromChar = updatedChars.find((x) => x.characterId === fromId);
    const toChar = updatedChars.find((x) => x.characterId === toId);
    if (!fromChar || !toChar) continue;
    const reason = fromChar.isUserLocked || toChar.isUserLocked
      ? 'Locked character voice — confirm merge'
      : 'Possible same character revealed in text';
    pendingMerges.push({
      fromId,
      toId,
      fromName: fromChar.canonicalName,
      toName: toChar.canonicalName,
      reason
    });
  }

  // Index lookup + fuzzy recovery + missing-index repair
  const lineMap = new Map<number, { i: number; s: string; m?: string }>();
  for (const l of llmJson?.lines || []) {
    if (typeof l?.i === 'number') lineMap.set(l.i, l);
  }

  const recentTwo: string[] = [];
  const finalSegs = baseChunk.map((seg) => {
    if (!seg.speakIndex) return seg;
    if (seg.speakerId === 'SYS') {
      return { ...seg, speakerId: 'SYS', mode: 'd' as const };
    }

    const lab = lineMap.get(seg.speakIndex);
    let resolved = 'N';
    let mode: TextSegment['mode'] = seg.mode || 'd';

    if (!lab) {
      // Missing-index repair: alternate if two recent speakers exist, else reuse last speaker
      resolved = recentTwo.length >= 2 ? recentTwo[recentTwo.length - 2] : (recentTwo[recentTwo.length - 1] || 'N');
    } else {
      const rawS = String(lab.s || '').trim();
      if (['N', 'SYS', 'U_M', 'U_F', 'U_E', 'U_C'].includes(rawS)) {
        resolved = rawS;
      } else if (idMap.has(rawS)) {
        resolved = idMap.get(rawS)!;
      } else if (idMapLower.has(rawS.toLowerCase())) {
        resolved = idMapLower.get(rawS.toLowerCase())!;
      } else {
        // Fuzzy Name-to-ID recovery
        const fuzzy = findByName(rawS);
        resolved = fuzzy ? fuzzy.characterId : (recentTwo[recentTwo.length - 1] || 'N');
      }
      if (lab.m && ['d', 't', 'w', 'y'].includes(lab.m)) {
        mode = lab.m as TextSegment['mode'];
      }
    }

    const ch = updatedChars.find((c) => c.characterId === resolved);
    if (ch) {
      if (ch.firstSeenChapter === undefined || chapterIndex < ch.firstSeenChapter) {
        ch.firstSeenChapter = chapterIndex;
      }
      ch.lastSeenChapter = chapterIndex;
      ch.lineCount = (ch.lineCount || 0) + 1;
      if (recentTwo[recentTwo.length - 1] !== resolved) {
        recentTwo.push(resolved);
        if (recentTwo.length > 2) recentTwo.shift();
      }
    }

    return { ...seg, speakerId: resolved, mode };
  });

  const rawEnv = String(llmJson?.env || '').trim().toLowerCase() as ResolvedAmbient;
  const environment = ALLOWED_ENVIRONMENTS.includes(rawEnv) ? rawEnv : undefined;
  return { segments: finalSegs, characters: updatedChars, pendingMerges, environment };
}

const ATTRIBUTION_SPEECH_VERBS =
  '(?:said|asked|replied|answered|muttered|murmured|whispered|shouted|yelled|roared|growled|laughed|chuckled|giggled|cackled|sighed|warned|interrupted|scoffed|snorted|grunted|called|cried|sneered|teased|mused|purred|snarled|breathed|demanded|smiled|frowned|spoke|continued|added|declared|exclaimed|bellowed|hissed|sang|chanted|remarked|commented|groaned|sobbed|wept|gasped|blurted|stammered|spat|snapped|barked|boomed|echoed|resounded|greeted|thought|read|admitted)';

const SCENE_BREAK_RE = /^\s*(\*{3,}|-{3,}|~{3,}|#{3,}|={3,}|◆+|◇+|•{3,})\s*$/;
const FIRST_PERSON_DIRECT_SPEAK_RE = new RegExp(
  `\\bI\\s+(?:${ATTRIBUTION_SPEECH_VERBS}|smile\\s+wryly|sigh|sweat|cough|greet|convey|explain|introduce|thank|apologize|reply|answer|ask|tell|say|whisper|shout|mutter|shook my head|bowed|nodded|opened my mouth|cleared my throat|forced a smile)\\b|\\b(?:said|asked|replied|answered|muttered|murmured|whispered|shouted|thought|spoke|sighed|laughed|smiled)\\s+I\\b`,
  'i'
);
const FIRST_PERSON_ACTION_RE = /^(?:I\b|My\b)|(?:\.\s+I\s+)/;
const FIRST_PERSON_REACTION_ONLY_RE = /\bI\s+(?:looked|stared|glanced|turned|flinched|froze|blinked|watched|listened|felt|heard|saw|noticed|realized|take\s+out|remember|was\s+shocked|am\s+startled)\b/i;
const CONTINUING_BEAT_RE = /(?:,\s*$|\b(?:continuing|continues|adds|added|goes\s+on|keeps\s+speaking|say|says|said|ask|asks|asked|reply|replies|replied|shout|shouts|shouted|mutter|mutters|muttered|laugh|laughs|laughed|sigh|sighs|sighed|whisper|whispers|whispered)\s*[,:：]\s*$)/i;
const SCENE_INTRO_LEAD_RE = /^(?:(?:Then|Now|Hearing\s+this|Seeing\s+this|At\s+that|At\s+this|At\s+my\s+words|Suddenly|Immediately|Soon|After\s+[^,.!?]{1,36}|Before\s+[^,.!?]{1,36}|While\s+[^,.!?]{1,36}|With\s+[^,.!?]{1,30}|In\s+response|Finally|Eventually|Meanwhile|Instead|However|Quickly|Slowly)[,!\s]+)/i;
const INTRO_TOPIC_VERB_RE = /\b(?:starts?|begins?|opens?|speaks?|continues?|scowls?|frowns?|sneers?|smirks?|grins?|smiles?|laughs?|chuckles?|sighs?|glares?|turns?|looks?|nods?|waves?|points?|thumps?|spits?|coughs?|clears? (?:his|her) throat|tilts?|shrugs?|bows?|asks?|says?|replies?|answers?|mutters?|whispers?|shouts?|yells?|roars?|interrupts?|adds?|calls?)\b/i;
const SILENCE_QUOTE_RE = /^[“"']\s*(?:…+|\.{2,})\s*[”"']$/;

const OBJECT_BEFORE_RE =
  /\b(?:at|to|toward|towards|from|against|with|before|after|by|of|for|approaches|approached|addresses|addressed|faces|faced|confronts|confronted|watches|watched|eyes|eyed|grabs|grabbed|lifts|lifted|holds|held|kicks|kicked|hits|hit|strikes|struck|caresses|caressed|bites|bit|swallows|swallowed|ignores|ignored|notices|noticed|follows|followed|saves|saved|protects|protected|hugs|hugged|kisses|kissed|thanks|thanked|answers|answered|calls out to|called out to|looks at|looked at|stares at|stared at|turns to|turned to|glances at|glanced at|glares at|glared at|smiles at|smiled at|points at|pointed at|shouts at|shouted at|whispers to|whispered to|speaks to|spoke to|talks to|talked to)\s+(?:the\s+|manager\s+|director\s+|senior\s+|junior\s+|elder\s+|section\s+chief\s+|deputy\s+manager\s+|chained\s+|bound\s+|fallen\s+|wounded\s+|dying\s+|young\s+|old\s+|sleeping\s+|unconscious\s+|captured\s+|kneeling\s+)*$/i;

const VOICE_CUE_RE =
  /\b(?:with|in)\s+(?:a|an|his|her|their)\s+(?:[a-z-]+\s+){0,2}(?:voice|tone)\b/i;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCharMatchers(chars: CharacterRecord[]) {
  const list: Array<{
    characterId: string;
    gender: 'M' | 'F' | 'U';
    term: string;
    len: number;
    re: RegExp;
  }> = [];
  for (const c of chars) {
    const terms = [c.canonicalName, ...(c.aliases || [])].filter((t) => t && t.trim().length >= 3);
    for (const term of terms) {
      list.push({
        characterId: c.characterId,
        gender: c.traits?.gender || 'U',
        term,
        len: term.length,
        re: new RegExp(`(?<![A-Za-z])${escapeRegex(term)}(?![A-Za-z])`, 'i')
      });
    }
  }
  list.sort((a, b) => b.len - a.len);
  return list;
}

function findSubjectCharacterInText(
  ctx: string,
  matchers: ReturnType<typeof buildCharMatchers>,
  excludedCharId = '',
  requireSpeechVerb = false
): string {
  if (!ctx) return '';
  const verbRe = new RegExp(`^\\s+(?:[^.!?]{0,28})?\\b${ATTRIBUTION_SPEECH_VERBS}\\b`, 'i');
  const voiceRe = /^['’]s\s+(?:voice|tone|words?|murmur|whisper|roar|laugh|shout|sigh|giggle|question|cry|growl|response|reply|answer|command)/i;
  const anyPossRe = /^['’]s\b/i;

  const hits: Array<{ characterId: string; score: number }> = [];
  const rejectedSpans: Array<[number, number]> = [];
  const overlapsRejected = (start: number, end: number) =>
    rejectedSpans.some(([rs, re]) => start < re && end > rs);

  for (const m of matchers) {
    const match = m.re.exec(ctx);
    if (!match) continue;
    const pos = match.index;
    const end = pos + match[0].length;
    if (overlapsRejected(pos, end)) continue;

    const before = ctx.slice(Math.max(0, pos - 24), pos).toLowerCase();
    const after = ctx.slice(end, end + 40);

    // Skip indirect/direct objects ("I looked at Buk Hyang-hwa", "spoke to Seo Eun-hyun")
    if (OBJECT_BEFORE_RE.test(before)) {
      rejectedSpans.push([pos, end]);
      continue;
    }

    if (m.characterId === excludedCharId) continue;

    const isVoiceOwner = voiceRe.test(after) && !/\b(?:at|to|hearing|heard|from)\s+$/i.test(before);
    // Reject ALL non-voice possessive mentions ("Kim Young-hoon's Inner Core", "Yuan Li's corpse", etc.)
    // so merely mentioning someone's body/core/item never hijacks speaker attribution!
    if (anyPossRe.test(after) && !isVoiceOwner) {
      rejectedSpans.push([pos, end]);
      continue;
    }

    const hasVerbAfter = verbRe.test(after);
    const hasSentenceVoiceCue = VOICE_CUE_RE.test(ctx);
    if (requireSpeechVerb && !hasVerbAfter && !isVoiceOwner && !hasSentenceVoiceCue) continue;

    const isStart = pos <= 2 || /(?:^|[.!?]\s+)(?:(?:Senior|Junior|Elder|Master|Lord|Lady|Director|Manager|Section Chief|Deputy Manager|General)\s+)?$/i.test(before);
    const score =
      (isVoiceOwner ? 60 : 0) +
      (hasVerbAfter ? 50 : 0) +
      (hasSentenceVoiceCue && isStart ? 45 : 0) +
      (isStart ? 30 : 0) +
      Math.min(10, m.len / 2) -
      Math.min(15, pos / 15);
    hits.push({ characterId: m.characterId, score });
  }
  if (!hits.length) return '';
  hits.sort((a, b) => b.score - a.score);
  return hits[0].characterId;
}

function detectDirectAddresseeId(
  quoteText: string,
  matchers: ReturnType<typeof buildCharMatchers>
): string {
  const inner = quoteText.replace(/^[“"]+|[”"]+$/g, '').trim();
  if (!inner) return '';
  const sample = inner.slice(0, 96);
  const hits: Array<{ characterId: string; pos: number; score: number }> = [];
  for (const m of matchers) {
    const match = m.re.exec(sample);
    if (!match) continue;
    const before = sample.slice(0, match.index).toLowerCase();
    const after = sample.slice(match.index + match[0].length, match.index + match[0].length + 22);
    if (
      match.index === 0 &&
      /^(?:[,!?.…—\s]|$|\s+you\b|\s+is\b|\s+isn|\s+was\b|\s+have\b|\s+has\b|\s+will\b|\s+here\b)/i.test(after)
    ) {
      hits.push({ characterId: m.characterId, pos: match.index, score: 100 });
      continue;
    }
    if (
      /(?:,\s*|\s+(?:hey|ah|oh|uh|well|wait|listen|sorry|thank you|thanks|look|stop|yes|no|you|damn|damn it|ptui|please|excuse me|calm down|senior|junior|brother|sister|master|elder|lord|lady|miss|young|mr\.?|ms\.?|good|goodbye|welcome|farewell|it's been a while|how have you been)[,!\s]*)$/i.test(before) &&
      /^(?:[,!?.…—]|$|\s+(?:you|here|there|that|have|are|is|do|don't|can|would|why|what|where|when|how)\b)/i.test(after)
    ) {
      hits.push({ characterId: m.characterId, pos: match.index, score: 85 });
      continue;
    }
    if (/[,\s]$/.test(before) && /^[,!.?…]*$/.test(after.trim())) {
      hits.push({ characterId: m.characterId, pos: match.index, score: 75 });
    }
  }
  if (!hits.length) return '';
  hits.sort((a, b) => b.score - a.score || a.pos - b.pos);
  return hits[0].characterId;
}

function detectPronounSpeechGender(ctx: string): 'F' | 'M' | null {
  if (!ctx) return null;
  const fSpeech = new RegExp(`\\bshe\\s+(?:[^.!?]{0,20})?\\b${ATTRIBUTION_SPEECH_VERBS}\\b`, 'i');
  const mSpeech = new RegExp(`\\bhe\\s+(?:[^.!?]{0,20})?\\b${ATTRIBUTION_SPEECH_VERBS}\\b`, 'i');
  const f = fSpeech.test(ctx);
  const m = mSpeech.test(ctx);
  if (f && !m) return 'F';
  if (m && !f) return 'M';
  return null;
}

function findProtagonistId(chars: CharacterRecord[]): string {
  // Prefer curated RToC protagonist ID or canonical name if present
  const rtoc = chars.find(
    (c) =>
      c.characterId.endsWith('_seo_eun_hyun') ||
      c.canonicalName.toLowerCase() === 'seo eun-hyun'
  );
  return rtoc?.characterId || '';
}

// Conservative, high-precision post-pass with scene-level conversation memory (`sceneCast` + `activePartner`).
// Fixes unambiguous swapped lines (same-block "I asked", explicit "<Name> said/asked/replied", continuation intros,
// silence beats, direct address contradictions, and "she/he said" gender contradictions) across long monologues.
export function refineDialogueSpeakers(
  segments: TextSegment[],
  characters: CharacterRecord[]
): TextSegment[] {
  if (!segments.length || !characters.length) return segments;
  const matchers = buildCharMatchers(characters);
  if (!matchers.length) return segments;

  const charById = new Map(characters.map((c) => [c.characterId, c]));
  const protagonistId = findProtagonistId(characters);
  let recentTwo: string[] = [];
  let sceneCast: string[] = [];
  let activePartner = '';
  let lastBlockSeen = -10;
  let lastDialogueSpeaker = '';
  let lastDialogueBlock = -10;
  let lastDialogueUnclosed = false;
  let changed = false;

  const pushSceneChar = (id: string) => {
    if (!id || !charById.has(id)) return;
    sceneCast = sceneCast.filter((x) => x !== id);
    sceneCast.push(id);
    if (sceneCast.length > 5) sceneCast.shift();
    if (id !== protagonistId) activePartner = id;
  };

  const resetScene = () => {
    recentTwo = [];
    sceneCast = [];
    activePartner = '';
    lastDialogueSpeaker = '';
    lastDialogueBlock = -10;
    lastDialogueUnclosed = false;
  };

  const pickOtherInScene = (excludedId: string, wantGender?: 'F' | 'M' | null): string => {
    const pool = [...new Set([...recentTwo].reverse().concat([...sceneCast].reverse()))];
    if (wantGender) {
      const gm = pool.find((id) => id !== excludedId && charById.get(id)?.traits?.gender === wantGender);
      if (gm) return gm;
    }
    const other = pool.find((id) => id !== excludedId);
    if (other) return other;
    if (activePartner && activePartner !== excludedId && (!wantGender || charById.get(activePartner)?.traits?.gender === wantGender)) {
      return activePartner;
    }
    if (protagonistId && excludedId !== protagonistId && (!wantGender || charById.get(protagonistId)?.traits?.gender === wantGender)) {
      return protagonistId;
    }
    return '';
  };

  const out = segments.map((seg, idx) => {
    if (!seg.isDialogue || seg.speakerId === 'SYS') {
      if (SCENE_BREAK_RE.test(seg.text) || seg.blockIndex - lastBlockSeen > 45) {
        resetScene();
      } else if (seg.text) {
        const mentioned = findSubjectCharacterInText(seg.text, matchers, '', false);
        if (mentioned && mentioned !== protagonistId) pushSceneChar(mentioned);
      }
      return seg;
    }
    if (seg.blockIndex - lastBlockSeen > 45) resetScene();
    lastBlockSeen = seg.blockIndex;

    // Pure italic thought in 1st-person books belongs to protagonist — do NOT reset sceneCast/activePartner!
    if (seg.mode === 't') {
      if (protagonistId && seg.speakerId === 'N') {
        changed = true;
        return { ...seg, speakerId: protagonistId };
      }
      return seg;
    }

    const isBracket = /^\[.+\]$/.test(seg.text.trim());
    const sameBlockCtx = segments
      .filter((x, j) => j !== idx && !x.isDialogue && x.blockIndex === seg.blockIndex)
      .map((x) => x.text)
      .join(' ');
    const prevBlockNarr = segments
      .filter((x) => !x.isDialogue && x.blockIndex === seg.blockIndex - 1)
      .map((x) => x.text)
      .join(' ');
    const prevEndsWithIntro = /[,:：]\s*$/.test(prevBlockNarr.trim()) || CONTINUING_BEAT_RE.test(prevBlockNarr.trim());
    const prevHasVoiceCue = VOICE_CUE_RE.test(prevBlockNarr);
    const prevIsExplicitNextIntro =
      !isBracket &&
      prevBlockNarr.length <= 200 &&
      (prevHasVoiceCue ||
        ((SCENE_INTRO_LEAD_RE.test(prevBlockNarr.trim()) || /\b(?:starts? the main topic|opens? (?:his|her) mouth|looks? at (?:me|us) and says|scowls? again|turns? to (?:me|us))\b/i.test(prevBlockNarr)) &&
          INTRO_TOPIC_VERB_RE.test(prevBlockNarr)));
    const prevQuoteText = segments.find((x) => x.isDialogue && x.blockIndex === seg.blockIndex - 2)?.text || '';
    const prevWasSilenceBeat =
      SILENCE_QUOTE_RE.test(prevQuoteText.trim()) &&
      /^\s*I\s+(?:sigh|sighs|sighed|cough|nod|smile|swallow|bow|shake)/i.test(prevBlockNarr);
    // Skip prevBlockNarr if it actually tagged the previous quote (unless continuation, topic intro, or silence beat!)
    const prevBlockTaggedPriorQuote =
      segments.some((x) => x.isDialogue && x.blockIndex === seg.blockIndex - 2) &&
      !prevEndsWithIntro &&
      !prevIsExplicitNextIntro &&
      !prevWasSilenceBeat &&
      !/…\s*$/.test(prevBlockNarr.trim());
    const nextBlockNarr = segments
      .filter((x) => !x.isDialogue && x.blockIndex === seg.blockIndex + 1)
      .map((x) => x.text)
      .join(' ');

    const addresseeId = detectDirectAddresseeId(seg.text, matchers);
    let nextSpeaker = seg.speakerId;

    // 0) Multi-paragraph continuation quote (previous paragraph opened “/「/『 without closing it,
    //    and this paragraph does not start a new quote) ALWAYS keeps the exact same speaker!
    const startsWithQuoteOrBracket = /^[“"「『\[]/.test(seg.text.trim());
    const isMultiParaCont =
      !isBracket &&
      lastDialogueUnclosed &&
      !startsWithQuoteOrBracket &&
      seg.blockIndex === lastDialogueBlock + 1 &&
      !!lastDialogueSpeaker &&
      charById.has(lastDialogueSpeaker);
    if (isMultiParaCont) {
      nextSpeaker = lastDialogueSpeaker;
    }

    // 1) Explicit same-block attribution (highest precision!)
    if (!isMultiParaCont && sameBlockCtx) {
      if (!isBracket && FIRST_PERSON_DIRECT_SPEAK_RE.test(sameBlockCtx) && protagonistId && addresseeId !== protagonistId) {
        nextSpeaker = protagonistId;
      } else {
        const explicitSame = findSubjectCharacterInText(sameBlockCtx, matchers, addresseeId, true);
        if (explicitSame) {
          nextSpeaker = explicitSame;
        } else {
          const pGender = detectPronounSpeechGender(sameBlockCtx);
          const curGender = charById.get(nextSpeaker)?.traits?.gender;
          if (pGender && curGender && curGender !== 'U' && curGender !== pGender) {
            const alt = pickOtherInScene(nextSpeaker, pGender);
            if (alt) nextSpeaker = alt;
          }
        }
      }
    }

    // 1b) Continuation intro / explicit topic intro / silence beat right before this quote
    if (nextSpeaker === seg.speakerId && prevBlockNarr && !sameBlockCtx) {
      if (!isBracket && prevWasSilenceBeat && protagonistId) {
        nextSpeaker = protagonistId;
      } else if (prevEndsWithIntro) {
        if (!isBracket && /^(?:I|My)\b|\bI\s+(?:say|says|said|ask|asked|smile|laugh|sigh|continue|reply|add)/i.test(prevBlockNarr.trim()) && protagonistId) {
          nextSpeaker = protagonistId;
        } else {
          const contNamed = findSubjectCharacterInText(prevBlockNarr, matchers, addresseeId, false);
          if (contNamed) nextSpeaker = contNamed;
        }
      }
    }

    // 2) Next-block explicit speech-verb tag (classic Korean web novel format: "Quote"\nBuk Hyang-hwa asked.)
    if (nextSpeaker === seg.speakerId && nextBlockNarr) {
      const explicitNext = findSubjectCharacterInText(nextBlockNarr, matchers, addresseeId, true);
      if (explicitNext) {
        nextSpeaker = explicitNext;
      } else if (!isBracket && FIRST_PERSON_DIRECT_SPEAK_RE.test(nextBlockNarr) && protagonistId && addresseeId !== protagonistId) {
        nextSpeaker = protagonistId;
      } else {
        const pGender = detectPronounSpeechGender(nextBlockNarr);
        const curGender = charById.get(nextSpeaker)?.traits?.gender;
        if (pGender && curGender && curGender !== 'U' && curGender !== pGender) {
          const alt = pickOtherInScene(nextSpeaker, pGender);
          if (alt) nextSpeaker = alt;
        }
      }
    }

    // 3) Prev-block explicit speech-verb tag introducing quote (when NOT the trailing tag of the previous quote!)
    if (!isMultiParaCont && nextSpeaker === seg.speakerId && prevBlockNarr && !sameBlockCtx && !prevBlockTaggedPriorQuote) {
      const explicitPrev = findSubjectCharacterInText(prevBlockNarr, matchers, addresseeId, true);
      if (explicitPrev && (nextSpeaker === 'N' || nextSpeaker === addresseeId || prevIsExplicitNextIntro)) {
        nextSpeaker = explicitPrev;
      } else if (
        !isBracket &&
        FIRST_PERSON_DIRECT_SPEAK_RE.test(prevBlockNarr) &&
        protagonistId &&
        (nextSpeaker === 'N' || nextSpeaker === addresseeId)
      ) {
        nextSpeaker = protagonistId;
      } else if (
        !isBracket &&
        nextSpeaker === 'N' &&
        !/^\s*(?:I|My)\b/.test(prevBlockNarr.trim())
      ) {
        // Physical action beat before unattributed dialogue (e.g. "Jinlu Yeon-cheon strokes Cheongmun's body...")
        const actionBeatSubject = findSubjectCharacterInText(prevBlockNarr, matchers, addresseeId, false);
        if (actionBeatSubject) nextSpeaker = actionBeatSubject;
      }
    }

    // Track multi-paragraph unclosed quote state for the next block
    const trimmedQ = seg.text.trim();
    const openedUnclosed =
      (trimmedQ.includes('“') && !trimmedQ.includes('”')) ||
      (trimmedQ.includes('「') && !trimmedQ.includes('」')) ||
      (trimmedQ.includes('『') && !trimmedQ.includes('』')) ||
      ((trimmedQ.match(/"/g) || []).length % 2 === 1);
    lastDialogueUnclosed = openedUnclosed || (lastDialogueUnclosed && !/[”」』"]/.test(trimmedQ) && seg.blockIndex === lastDialogueBlock + 1);
    lastDialogueBlock = seg.blockIndex;
    if (nextSpeaker && charById.has(nextSpeaker)) lastDialogueSpeaker = nextSpeaker;

    // 4) Direct addressee contradiction: you almost never address yourself by name at the start of a quote!
    if (addresseeId && nextSpeaker === addresseeId) {
      const alt = pickOtherInScene(addresseeId);
      if (alt) nextSpeaker = alt;
    }

    // Track addressee & resolved speaker in sceneCast + activePartner + recentTwo
    if (addresseeId) {
      pushSceneChar(addresseeId);
      if (!recentTwo.includes(addresseeId)) {
        recentTwo.push(addresseeId);
        if (recentTwo.length > 2) recentTwo.shift();
      }
    }
    if (nextSpeaker && charById.has(nextSpeaker)) {
      pushSceneChar(nextSpeaker);
      if (recentTwo[recentTwo.length - 1] !== nextSpeaker) {
        recentTwo.push(nextSpeaker);
        if (recentTwo.length > 2) recentTwo.shift();
      }
    }

    if (nextSpeaker !== seg.speakerId) {
      changed = true;
      return { ...seg, speakerId: nextSpeaker };
    }
    return seg;
  });

  return changed ? out : segments;
}

// Auto-detect 1st-person vs 3rd-person POV strictly from non-dialogue prose narration
export function detectBookPov(
  segments: TextSegment[],
  protagonistName = ''
): 'first' | 'third' {
  const narrLines = segments.filter((s) => !s.isDialogue && (s.text || '').trim().length > 15);
  if (narrLines.length === 0) return 'third';
  const fpRe = /\b(?:I|I['’]m|I['’]ve|I['’]d|I['’]ll|my|myself|mine)\b/g;
  const tpRe = /\b(?:he|him|his|she|her|hers|himself|herself)\b/gi;
  const protRe = protagonistName.trim().length >= 3
    ? new RegExp(`\\b${protagonistName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi')
    : null;
  let fpHits = 0;
  let tpHits = 0;
  let protHits = 0;
  for (const s of narrLines.slice(0, 180)) {
    const t = s.text;
    fpHits += (t.match(fpRe) || []).length;
    tpHits += (t.match(tpRe) || []).length;
    if (protRe) protHits += (t.match(protRe) || []).length;
  }
  if (fpHits >= 4 && fpHits >= protHits * 1.5) return 'first';
  if (fpHits >= 8 && fpHits >= tpHits * 0.45) return 'first';
  return 'third';
}

// Local deterministic JS heuristic fallback (works offline with zero API keys)
export function runLocalHeuristicAttribution(
  bookId: string,
  segments: TextSegment[],
  existingChars: CharacterRecord[],
  chIdx: number
): { segments: TextSegment[]; characters: CharacterRecord[]; pendingMerges: PendingMerge[] } {
  const chars = existingChars.map((c) => ({ ...c, aliases: [...(c.aliases || [])] }));
  const pendingMerges: PendingMerge[] = [];
  const femaleHints = /\b(she|her|hers|lady|queen|princess|miss|madam|maiden|wife|mother|sister|daughter|aunt|grandmother|empress|matriarch|saintess|goddess|elena|lyra|hyang-hwa|hye-seo|min-hee|woman|girl)\b/i;
  const maleHints = /\b(he|him|his|lord|captain|king|prince|sir|husband|father|brother|son|uncle|grandfather|emperor|patriarch|arthur|marcus|malakor|eun-hyun|young-hoon|myeong-hoon|man|boy)\b/i;
  const speechVerbs = ATTRIBUTION_SPEECH_VERBS;
  const stopWords = new Set([
    'The', 'A', 'An', 'He', 'She', 'They', 'It', 'This', 'That', 'Inside', 'Before', 'After',
    'With', 'When', 'If', 'Then', 'Now', 'Just', 'Not', 'Every', 'Someone', 'Four', 'Silence',
    'Floor', 'Ash', 'Heavy', 'Fine', 'Easy', 'Wait', 'Hold', 'Save', 'Watch', 'You', 'We', 'I'
  ]);

  const stripTitle = (s: string) =>
    s
      .trim()
      .replace(/^(?:the|lord|lady|captain|sir|king|queen|prince|princess|senior|junior|elder|master|director|manager|section chief|deputy manager|general)\s+/i, '')
      .toLowerCase();

  const findChar = (name: string) => {
    const n = name.trim().toLowerCase();
    const nBare = stripTitle(name);
    return chars.find(
      (c) =>
        c.canonicalName.toLowerCase() === n ||
        (nBare.length >= 3 && stripTitle(c.canonicalName) === nBare) ||
        (c.aliases || []).some((a) => a.toLowerCase() === n || (nBare.length >= 3 && stripTitle(a) === nBare))
    );
  };

  const getOrCreate = (raw: string, ctx: string) => {
    const clean = raw.trim().replace(/[.,!?;:]+$/, '');
    const found = findChar(clean);
    if (found) {
      found.lastSeenChapter = chIdx;
      return found;
    }
    const gender: 'M' | 'F' | 'U' =
      femaleHints.test(ctx) || femaleHints.test(clean)
        ? 'F'
        : maleHints.test(ctx) || maleHints.test(clean)
          ? 'M'
          : 'U';
    const created = makeCharacter(bookId, clean, gender, 'adult', chIdx);
    chars.push(created);
    return created;
  };

  const protagonistId = findProtagonistId(chars);
  let lastTwo: string[] = [];
  let sceneCast: string[] = [];
  let activePartner = '';
  let lastDialogueSpeaker = '';
  let lastBlockSeen = -10;
  let matchers = buildCharMatchers(chars);

  const pushSceneChar = (id: string) => {
    if (!id) return;
    sceneCast = sceneCast.filter((x) => x !== id);
    sceneCast.push(id);
    if (sceneCast.length > 5) sceneCast.shift();
    if (id !== protagonistId) activePartner = id;
  };

  const resetScene = () => {
    lastTwo = [];
    sceneCast = [];
    activePartner = '';
    lastDialogueSpeaker = '';
  };

  const updated = segments.map((seg, idx) => {
    if (!seg.isDialogue) {
      if (SCENE_BREAK_RE.test(seg.text) || seg.blockIndex - lastBlockSeen > 45) {
        resetScene();
      } else if (seg.text) {
        const mentioned = findSubjectCharacterInText(seg.text, matchers, '', false);
        if (mentioned && mentioned !== protagonistId) pushSceneChar(mentioned);
      }
      return seg;
    }
    if (seg.speakerId === 'SYS' || /^\[.+\]$/.test(seg.text)) {
      const inner = seg.text.slice(1, -1).trim();
      if (inner.length <= 35 && !/[.!?…]/.test(inner)) {
        return { ...seg, speakerId: 'SYS', mode: 'd' as const };
      }
    }

    if (seg.blockIndex - lastBlockSeen > 45) resetScene();
    const isBracket = /^\[.+\]$/.test(seg.text.trim());
    const prevBlockNarr = segments
      .filter((x) => !x.isDialogue && x.blockIndex === seg.blockIndex - 1)
      .map((x) => x.text)
      .join(' ');
    const prevEndsWithIntro = /[,:：]\s*$/.test(prevBlockNarr.trim()) || CONTINUING_BEAT_RE.test(prevBlockNarr.trim());
    const prevHasVoiceCue = VOICE_CUE_RE.test(prevBlockNarr);
    const prevIsExplicitNextIntro =
      !isBracket &&
      prevBlockNarr.length <= 200 &&
      (prevHasVoiceCue ||
        ((SCENE_INTRO_LEAD_RE.test(prevBlockNarr.trim()) || /\b(?:starts? the main topic|opens? (?:his|her) mouth|looks? at (?:me|us) and says|scowls? again|turns? to (?:me|us))\b/i.test(prevBlockNarr)) &&
          INTRO_TOPIC_VERB_RE.test(prevBlockNarr)));
    const prevQuoteText = segments.find((x) => x.isDialogue && x.blockIndex === seg.blockIndex - 2)?.text || '';
    const prevWasSilenceBeat =
      SILENCE_QUOTE_RE.test(prevQuoteText.trim()) &&
      /^\s*I\s+(?:sigh|sighs|sighed|cough|nod|smile|swallow|bow|shake)/i.test(prevBlockNarr);
    const prevBlockTaggedPriorQuote =
      segments.some((x) => x.isDialogue && x.blockIndex === seg.blockIndex - 2) &&
      !prevEndsWithIntro &&
      !prevIsExplicitNextIntro &&
      !prevWasSilenceBeat &&
      !/…\s*$/.test(prevBlockNarr.trim());
    const sameBlockCtx = segments
      .filter((x, j) => j !== idx && !x.isDialogue && x.blockIndex === seg.blockIndex)
      .map((x) => x.text)
      .join(' ');
    const nextBlockNarr = segments
      .filter((x) => !x.isDialogue && x.blockIndex === seg.blockIndex + 1)
      .map((x) => x.text)
      .join(' ');
    const ctx = [sameBlockCtx, nextBlockNarr, prevBlockTaggedPriorQuote ? '' : prevBlockNarr].filter(Boolean).join(' ');

    // Pure italic thought keeps active conversation memory alive!
    if (seg.mode === 't' && protagonistId) {
      return { ...seg, speakerId: protagonistId };
    }

    let mode: TextSegment['mode'] = seg.mode || 'd';
    if (/\b(whispered|murmured|softly|quietly|breathed)\b/i.test(sameBlockCtx || nextBlockNarr || prevBlockNarr)) mode = 'w';
    else if (/\b(shouted|yelled|roared|snarled|boomed|cried)\b/i.test(sameBlockCtx || nextBlockNarr) || /!$/.test(seg.text.replace(/[”"]$/, ''))) mode = 'y';
    else if (/\b(thought|realized)\b/i.test(sameBlockCtx)) mode = 't';

    const reveal = seg.text.match(/\bI am ([A-Z][a-z]+)\b/);
    if (reveal && /Hooded Man/i.test(seg.text)) {
      const target = getOrCreate(reveal[1], ctx);
      matchers = buildCharMatchers(chars);
      const src = findChar('The Hooded Man') || findChar('Hooded Man');
      if (src && target && src.characterId !== target.characterId) {
        pendingMerges.push({
          fromId: src.characterId,
          toId: target.characterId,
          fromName: src.canonicalName,
          toName: target.canonicalName,
          reason: 'Identity reveal detected ("I am ...")'
        });
      }
    }

    const addresseeId = detectDirectAddresseeId(seg.text, matchers);
    let matchedId = '';

    // Seed activePartner at scene opening via lookahead (fixes unattributed openings before names appear!)
    if (!isBracket && !activePartner && lastTwo.length === 0) {
      const lookAheadLimit = seg.blockIndex + 20;
      for (let lj = idx + 1; lj < segments.length && segments[lj].blockIndex <= lookAheadLimit; lj++) {
        const ls = segments[lj];
        if (!ls.isDialogue && SCENE_BREAK_RE.test(ls.text)) break;
        if (!ls.isDialogue && ls.text) {
          const foundAhead = findSubjectCharacterInText(ls.text, matchers, '', false);
          if (foundAhead && foundAhead !== protagonistId) {
            pushSceneChar(foundAhead);
            break;
          }
        } else if (ls.isDialogue) {
          const aheadAddr = detectDirectAddresseeId(ls.text, matchers);
          if (aheadAddr && aheadAddr !== protagonistId) {
            pushSceneChar(aheadAddr);
            break;
          }
        }
      }
    }

    // 1) Same-block attribution first (explicit "I said/..." or subject name excluding addressee/objects)
    if (sameBlockCtx) {
      if (protagonistId && FIRST_PERSON_DIRECT_SPEAK_RE.test(sameBlockCtx) && addresseeId !== protagonistId) matchedId = protagonistId;
      else matchedId = findSubjectCharacterInText(sameBlockCtx, matchers, addresseeId, false);
    }

    // 1b) Continuation intro or silence beat right before this quote
    if (!matchedId && prevBlockNarr && prevEndsWithIntro) {
      if (!isBracket && protagonistId && addresseeId !== protagonistId && /^(?:I|My)\b|\bI\s+(?:say|says|said|ask|asked|smile|laugh|sigh|continue|reply|add)/i.test(prevBlockNarr.trim())) {
        matchedId = protagonistId;
      } else {
        const contNamed = findSubjectCharacterInText(prevBlockNarr, matchers, addresseeId, false);
        if (contNamed) matchedId = contNamed;
        else if (lastDialogueSpeaker && lastDialogueSpeaker !== addresseeId) matchedId = lastDialogueSpeaker;
      }
    }

    // 2) Next-block narration tag (classic Korean web novel format)
    if (!matchedId && nextBlockNarr) {
      if (protagonistId && FIRST_PERSON_DIRECT_SPEAK_RE.test(nextBlockNarr) && addresseeId !== protagonistId) matchedId = protagonistId;
      else {
        matchedId = findSubjectCharacterInText(nextBlockNarr, matchers, addresseeId, true);
        if (!matchedId && !isBracket && protagonistId && addresseeId !== protagonistId && FIRST_PERSON_ACTION_RE.test(nextBlockNarr) && !FIRST_PERSON_REACTION_ONLY_RE.test(nextBlockNarr)) {
          matchedId = protagonistId;
        }
      }
    }

    // 2b) Pronoun gender cue in same/next block ("She laughed." / "He asked.") beats prev-block tag!
    if (!matchedId) {
      const pGender = detectPronounSpeechGender(sameBlockCtx || nextBlockNarr);
      if (pGender) {
        const pool = [...new Set([...sceneCast].reverse().concat([...lastTwo].reverse()))];
        const gMatch = pool.find(
          (id) => id !== addresseeId && chars.find((c) => c.characterId === id)?.traits?.gender === pGender
        );
        if (gMatch) matchedId = gMatch;
      }
    }

    // 3) Prev-block narration introducing the quote (skip if it was the trailing tag of the previous quote!)
    if (!matchedId && prevBlockNarr && !prevBlockTaggedPriorQuote) {
      if (!isBracket && prevWasSilenceBeat && protagonistId) {
        matchedId = protagonistId;
      } else if (!isBracket && protagonistId && FIRST_PERSON_DIRECT_SPEAK_RE.test(prevBlockNarr)) {
        matchedId = protagonistId;
      } else {
        const hasIntro = new RegExp(`\\b${speechVerbs}\\b|[:：…]\\s*$`, 'i').test(prevBlockNarr) || prevIsExplicitNextIntro || VOICE_CUE_RE.test(prevBlockNarr);
        matchedId = findSubjectCharacterInText(prevBlockNarr, matchers, addresseeId, !hasIntro);
      }
    }

    // 4) Discover brand-new named speaker via "<Name> <speechVerb>" or "<Name> ... with a <adj> voice"
    if (!matchedId && ctx) {
      const p1 = new RegExp(`\\b((?:The\\s+)?(?:Lord|Lady|Captain)?\\s*[A-Z][a-z]+(?:[\\s-][A-Z]?[a-z]+)?)\\s+${speechVerbs}\\b`);
      const p2 = new RegExp(`\\b${speechVerbs}\\s+((?:The\\s+)?(?:Lord|Lady|Captain)?\\s*[A-Z][a-z]+(?:[\\s-][A-Z]?[a-z]+)?)\\b`);
      const p3 = VOICE_CUE_RE.test(prevBlockNarr)
        ? prevBlockNarr.trim().match(/^((?:The\s+)?(?:Lord|Lady|Captain)?\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+(?:-[a-z]+)?)?)\b/)
        : null;
      const m = ctx.match(p1) || ctx.match(p2) || p3;
      if (m?.[1] && !stopWords.has(m[1].trim()) && !stopWords.has(m[1].trim().split(' ')[0])) {
        const created = getOrCreate(m[1], ctx);
        matchers = buildCharMatchers(chars);
        if (created.characterId !== addresseeId) matchedId = created.characterId;
      }
    }

    // 5) Pronoun gender cue ("she said" / "he asked")
    if (!matchedId) {
      const pGender = detectPronounSpeechGender(sameBlockCtx || nextBlockNarr || prevBlockNarr);
      if (pGender) {
        const pool = [...new Set([...sceneCast].reverse().concat([...lastTwo].reverse()))];
        const gMatch = pool.find(
          (id) => id !== addresseeId && chars.find((c) => c.characterId === id)?.traits?.gender === pGender
        );
        if (gMatch) matchedId = gMatch;
      }
    }

    // 6) Addressee inversion & scene-level conversation partner alternation
    if (!matchedId && addresseeId) {
      const other = [...lastTwo].reverse().find((id) => id !== addresseeId);
      if (other) matchedId = other;
      else if (protagonistId && addresseeId !== protagonistId) matchedId = protagonistId;
      else if (addresseeId === protagonistId && activePartner) matchedId = activePartner;
    }

    if (!matchedId) {
      const isSilence = SILENCE_QUOTE_RE.test(seg.text.trim());
      if (lastTwo.length >= 2) {
        const cand = lastTwo[lastTwo.length - 2];
        if (cand !== addresseeId && (seg.blockIndex - lastBlockSeen <= 18 || isSilence)) matchedId = cand;
        else if (activePartner && activePartner !== addresseeId && lastDialogueSpeaker === protagonistId) matchedId = activePartner;
      } else if (lastTwo.length === 1 && lastTwo[0] !== addresseeId) {
        if (protagonistId && lastTwo[0] !== protagonistId && seg.blockIndex - lastBlockSeen >= 1) {
          matchedId = protagonistId;
        } else if (protagonistId && lastTwo[0] === protagonistId && activePartner && activePartner !== addresseeId) {
          matchedId = activePartner;
        } else {
          matchedId = lastTwo[0];
        }
      } else if (activePartner && activePartner !== addresseeId && seg.blockIndex - lastBlockSeen <= 25) {
        matchedId = lastDialogueSpeaker === activePartner && protagonistId ? protagonistId : activePartner;
      }
    }

    if (addresseeId) {
      pushSceneChar(addresseeId);
      if (!lastTwo.includes(addresseeId)) {
        lastTwo.push(addresseeId);
        if (lastTwo.length > 2) lastTwo.shift();
      }
    }

    lastBlockSeen = seg.blockIndex;
    const matched = matchedId ? chars.find((c) => c.characterId === matchedId) || null : null;
    const speakerId = matched ? matched.characterId : 'N';
    if (matched) {
      if (matched.firstSeenChapter === undefined || chIdx < matched.firstSeenChapter) {
        matched.firstSeenChapter = chIdx;
      }
      matched.lastSeenChapter = chIdx;
      matched.lineCount = (matched.lineCount || 0) + 1;
      lastDialogueSpeaker = speakerId;
      pushSceneChar(speakerId);
      if (lastTwo[lastTwo.length - 1] !== speakerId) {
        lastTwo.push(speakerId);
        if (lastTwo.length > 2) lastTwo.shift();
      }
    }

    return { ...seg, speakerId, mode };
  });

  return { segments: updated, characters: chars, pendingMerges };
}

function parseJsonSafe(raw: string): LlmAttributionResponse {
  const trimmed = (raw || '{}').trim();
  const stripped = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  return JSON.parse(stripped || '{}');
}

export interface LlmCallHooks {
  geminiTextPool: ModelEntry[];
  setGeminiTextPool: (updater: ModelEntry[] | ((prev: ModelEntry[]) => ModelEntry[])) => void;
  setGeminiTtsPool: (pool: ModelEntry[]) => void;
  setActiveModelId: (id: string) => void;
}

export async function callLlmWithFailover(
  aiSettings: AiSettings,
  userPrompt: string,
  hooks: LlmCallHooks
): Promise<{ data: LlmAttributionResponse; modelUsed: string }> {
  const { provider, apiKey } = aiSettings;
  if (!apiKey) throw new Error('No API key configured');

  if (provider === 'gemini') {
    let pool = hooks.geminiTextPool;
    if (pool.length === 0) {
      try {
        const res = await discoverGeminiModels(apiKey);
        pool = res.textModels;
        hooks.setGeminiTextPool(pool);
        hooks.setGeminiTtsPool(res.ttsModels);
      } catch {
        pool = DEFAULT_GEMINI_TEXT_FALLBACKS.map((id) => ({
          id,
          displayName: id,
          status: 'ready' as const,
          cooldownUntil: 0,
          isThinking: supportsThinkingBudget(id)
        }));
      }
    }

    const sortedPool = rankGeminiModels(pool);
    const now = Date.now();
    const candidates = sortedPool.filter((m) => m.status !== 'unavailable' && (m.cooldownUntil || 0) <= now);
    if (candidates.length === 0) {
      throw new Error('All Gemini models are currently on cooldown.');
    }

    for (const model of candidates) {
      hooks.setActiveModelId(model.id);
      hooks.setGeminiTextPool((prev) =>
        prev.map((m) => (m.id === model.id ? { ...m, status: 'active' } : m))
      );

      let disableThinking = supportsThinkingBudget(model.id);
      // Exponential backoff on HTTP 429 (up to 3 attempts per model before failing over)
      for (let attempt = 0; attempt < 3; attempt++) {
        const generationConfig: Record<string, unknown> = {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RESPONSE_SCHEMA,
          temperature: 0.1
        };
        if (disableThinking) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig
          })
        });

        if (res.ok) {
          const data = await res.json();
          const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
          hooks.setGeminiTextPool((prev) =>
            prev.map((m) => (m.id === model.id ? { ...m, status: 'ready' } : m))
          );
          return { data: parseJsonSafe(raw), modelUsed: model.id };
        }

        // If model rejects thinkingConfig or responseSchema, retry cleanly without thinkingConfig
        if (res.status === 400 && disableThinking) {
          disableThinking = false;
          continue;
        }

        if (res.status === 404) {
          hooks.setGeminiTextPool((prev) =>
            prev.map((m) => (m.id === model.id ? { ...m, status: 'unavailable' } : m))
          );
          break;
        }

        if (res.status === 429 || res.status === 503 || res.status === 500) {
          if (attempt < 2) {
            const delayMs = 2000 * Math.pow(2, attempt); // 2s, 4s exponential backoff
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          hooks.setGeminiTextPool((prev) =>
            prev.map((m) =>
              m.id === model.id ? { ...m, status: 'cooldown', cooldownUntil: Date.now() + 60000 } : m
            )
          );
          break;
        }

        throw new Error(`Gemini HTTP ${res.status}`);
      }
    }

    throw new Error('All available Gemini Flash/Pro models failed or hit rate limits.');
  }

  // Groq / OpenRouter failover list with strict json_object output
  const models =
    provider === 'groq'
      ? [
          ...(aiSettings.customModel ? [aiSettings.customModel] : []),
          'llama-3.1-8b-instant',
          'openai/gpt-oss-20b',
          'llama-3.3-70b-versatile'
        ]
      : [
          ...(aiSettings.customModel ? [aiSettings.customModel] : []),
          'google/gemma-3-27b-it:free',
          'meta-llama/llama-3.3-70b-instruct:free'
        ];

  const endpoint =
    provider === 'groq'
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';

  for (const mId of models) {
    hooks.setActiveModelId(mId);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    };
    if (provider === 'openrouter') {
      headers['HTTP-Referer'] = window.location.origin;
      headers['X-Title'] = 'AetherCast';
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: mId,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userPrompt }
          ],
          response_format: { type: 'json_object' },
          temperature: 0.1
        })
      });

      if (res.ok) {
        const data = await res.json();
        const raw = data?.choices?.[0]?.message?.content || '{}';
        return { data: parseJsonSafe(raw), modelUsed: mId };
      }
      if (res.status === 429 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 2500));
        continue;
      }
      if (res.status !== 429 && res.status !== 503 && res.status !== 404) {
        throw new Error(`${provider} HTTP ${res.status}`);
      }
      break;
    }
  }

  throw new Error(`All ${provider} models failed or rate-limited.`);
}
