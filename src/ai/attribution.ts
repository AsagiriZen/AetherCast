import type { AiSettings, CharacterRecord, ModelEntry, PendingMerge, TextSegment } from '../types';
import {
  DEFAULT_GEMINI_TEXT_FALLBACKS,
  discoverGeminiModels,
  rankGeminiModels,
  supportsThinkingBudget
} from './geminiModels';

// Keep SYSTEM_PROMPT 100% static/identical across chapters for automatic prompt caching (Gemini, etc.)
export const SYSTEM_PROMPT = `You are a literary dialogue-attribution engine. Read the provided chapter and return ONLY valid JSON matching the schema.
Rules:
1. Label every numbered line [1..K]. Ignore [CTX] and [N] lines in the output.
2. Speaker IDs: Reuse existing c# IDs from CAST whenever possible. Only create n# entries in "new" for named or recurring speakers. Use U_M/U_F for unnamed one-off extras, SYS for system/UI boxes, and N for non-dialogue quotes (sarcasm, signs, titles).
3. Context: Use surrounding [N] action beats, pronouns, and turn-taking to resolve unattributed exchanges.
4. Modes: Set "m" to "d" (spoken dialogue), "t" (internal thought/telepathy), "w" (whisper/murmur), or "y" (shout/scream).
5. Aliases & Merges: Only add to "aliases" or "merges" when the text explicitly confirms identity (e.g. a character unmasking or stating their true name).`;

// Flat array schema with 1-letter keys (works across Gemini responseSchema, Groq, and OpenRouter strict JSON modes)
export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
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
  required: ['new', 'aliases', 'merges', 'lines']
};

export interface LlmAttributionResponse {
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
  partLabel?: string
): string {
  const castLines = slidingCast.map(
    (c, idx) =>
      `c${idx + 1}|${c.canonicalName}|${(c.aliases || []).join(',')}|${c.traits?.gender || 'U'},${c.traits?.age || 'adult'}`
  );
  const ctx = (prevCtx || []).slice(-3).map((l) => `[CTX] ${l}`).join('\n');
  const segLines = segments
    .map((s) => (s.speakIndex ? `[${s.speakIndex}] ${s.text}` : `[N] ${s.text}`))
    .join('\n');
  const header = partLabel ? `CHAPTER ${chapterIndex + 1} (${partLabel}):` : `CHAPTER ${chapterIndex + 1}:`;
  return `CAST (id|name|aliases|traits):\n${castLines.join('\n') || '(none)'}\n\n${header}\n${ctx ? ctx + '\n' : ''}${segLines}`;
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
    lastSeenChapter: chIdx,
    lineCount: 0
  };
}

// Client-side guardrails: fuzzy name-to-ID recovery, missing-index repair, safe merge gating
export function reconcileLlmOutput(
  bookId: string,
  chapterIndex: number,
  baseChunk: TextSegment[],
  slidingCast: CharacterRecord[],
  allChars: CharacterRecord[],
  llmJson: LlmAttributionResponse
): { segments: TextSegment[]; characters: CharacterRecord[]; pendingMerges: PendingMerge[] } {
  const idMap = new Map<string, string>();
  slidingCast.forEach((c, i) => idMap.set(`c${i + 1}`, c.characterId));

  const updatedChars = allChars.map((c) => ({ ...c, aliases: [...(c.aliases || [])] }));
  const pendingMerges: PendingMerge[] = [];

  const findByName = (raw: string) => {
    const clean = raw.trim().toLowerCase();
    return updatedChars.find(
      (c) =>
        c.canonicalName.toLowerCase() === clean ||
        (c.aliases || []).some((a) => a.toLowerCase() === clean)
    );
  };

  // Register new characters
  for (const n of llmJson?.new || []) {
    if (!n?.id || !n?.name) continue;
    const ex = findByName(n.name);
    if (ex) {
      idMap.set(n.id, ex.characterId);
    } else {
      const gender = (['M', 'F', 'U'].includes(n.g || '') ? n.g : 'U') as 'M' | 'F' | 'U';
      const age = (['child', 'young', 'adult', 'elder'].includes(n.a || '') ? n.a : 'adult') as 'child' | 'young' | 'adult' | 'elder';
      const created = makeCharacter(bookId, n.name, gender, age, chapterIndex);
      idMap.set(n.id, created.characterId);
      updatedChars.push(created);
    }
  }

  // Safe alias appending (low risk — auto-append)
  for (const al of llmJson?.aliases || []) {
    const targetId = idMap.get(al.id);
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
    const fromId = idMap.get(mg.from) || findByName(mg.from)?.characterId;
    const toId = idMap.get(mg.to) || findByName(mg.to)?.characterId;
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
    if (seg.speakerId === 'SYS' || /^\[.+\]$/.test(seg.text)) {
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
      if (['N', 'SYS', 'U_M', 'U_F'].includes(rawS)) {
        resolved = rawS;
      } else if (idMap.has(rawS)) {
        resolved = idMap.get(rawS)!;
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
      ch.lastSeenChapter = chapterIndex;
      ch.lineCount = (ch.lineCount || 0) + 1;
      if (recentTwo[recentTwo.length - 1] !== resolved) {
        recentTwo.push(resolved);
        if (recentTwo.length > 2) recentTwo.shift();
      }
    }

    return { ...seg, speakerId: resolved, mode };
  });

  return { segments: finalSegs, characters: updatedChars, pendingMerges };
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
  const femaleHints = /\b(she|her|hers|lady|queen|princess|elena|lyra|sister|woman|girl)\b/i;
  const maleHints = /\b(he|him|his|lord|captain|king|arthur|marcus|malakor|man|boy|brother)\b/i;
  const speechVerbs =
    '(?:said|asked|replied|muttered|whispered|shouted|yelled|roared|growled|laughed|sighed|warned|interrupted|scoffed|grunted|called|cried|sneered|teased|chuckled|mused|purred|snarled|breathed|demanded|smiled|answered|thought|gasped|read|admitted|murmured|continued)';
  const stopWords = new Set([
    'The', 'A', 'An', 'He', 'She', 'They', 'It', 'This', 'That', 'Inside', 'Before', 'After',
    'With', 'When', 'If', 'Then', 'Now', 'Just', 'Not', 'Every', 'Someone', 'Four', 'Silence',
    'Floor', 'Ash', 'Heavy', 'Fine', 'Easy', 'Wait', 'Hold', 'Save', 'Watch', 'You', 'We', 'I'
  ]);

  const stripTitle = (s: string) => s.trim().replace(/^(?:the|lord|lady|captain|sir|king|queen|prince|princess)\s+/i, '').toLowerCase();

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

  const lastTwo: string[] = [];
  const updated = segments.map((seg, idx) => {
    if (!seg.isDialogue) return seg;
    if (seg.speakerId === 'SYS' || /^\[.+\]$/.test(seg.text)) {
      return { ...seg, speakerId: 'SYS', mode: 'd' as const };
    }

    const prev = idx > 0 && segments[idx - 1].blockIndex === seg.blockIndex ? segments[idx - 1] : null;
    const next = idx < segments.length - 1 && segments[idx + 1].blockIndex === seg.blockIndex ? segments[idx + 1] : null;
    const ctx = `${prev?.text || ''} ${next?.text || ''}`;

    let mode: TextSegment['mode'] = seg.mode || 'd';
    if (/\b(whispered|murmured|softly|quietly|breathed)\b/i.test(ctx)) mode = 'w';
    else if (/\b(shouted|yelled|roared|snarled|boomed|cried)\b/i.test(ctx) || /!$/.test(seg.text.replace(/[”"]$/, ''))) mode = 'y';
    else if (/\b(thought|realized)\b/i.test(ctx)) mode = 't';

    const reveal = seg.text.match(/\bI am ([A-Z][a-z]+)\b/);
    if (reveal && /Hooded Man/i.test(seg.text)) {
      const target = getOrCreate(reveal[1], ctx);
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

    let matched: CharacterRecord | null = null;
    for (const c of chars) {
      const names = [c.canonicalName, ...(c.aliases || [])];
      if (names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(ctx))) {
        matched = c;
        break;
      }
    }

    if (!matched && ctx) {
      const p1 = new RegExp(`\\b((?:The\\s+)?(?:Lord|Lady|Captain)?\\s*[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?)\\s+${speechVerbs}\\b`);
      const p2 = new RegExp(`\\b${speechVerbs}\\s+((?:The\\s+)?(?:Lord|Lady|Captain)?\\s*[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?)\\b`);
      const m = ctx.match(p1) || ctx.match(p2);
      if (m?.[1] && !stopWords.has(m[1].trim()) && !stopWords.has(m[1].trim().split(' ')[0])) {
        matched = getOrCreate(m[1], ctx);
      }
    }

    if (!matched) {
      if (lastTwo.length >= 2) matched = chars.find((c) => c.characterId === lastTwo[lastTwo.length - 2]) || null;
      else if (lastTwo.length === 1) matched = chars.find((c) => c.characterId === lastTwo[0]) || null;
    }

    const speakerId = matched ? matched.characterId : 'N';
    if (matched) {
      matched.lastSeenChapter = chIdx;
      matched.lineCount = (matched.lineCount || 0) + 1;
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
      headers['X-Title'] = 'AetherRead';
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
