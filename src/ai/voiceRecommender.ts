import type { AiSettings, CharacterRecord, ModelEntry, VoiceRecommendation } from '../types';
import {
  GEMINI_VOICE_CATALOG,
  KOKORO_VOICE_CATALOG,
  PHONON_VOICE_CATALOG,
  type VoiceProfile
} from '../audio/voiceCatalog';
import {
  DEFAULT_GEMINI_TEXT_FALLBACKS,
  discoverGeminiModels,
  rankGeminiModels,
  supportsThinkingBudget
} from './geminiModels';

interface ParsedPrompt {
  gender: 'M' | 'F' | 'U';
  age: 'child' | 'young' | 'adult' | 'elder';
  accent: 'US' | 'UK' | null;
  targetPitch: number; // 0..5 corresponding to very-low..high
  wantTags: string[];
  suggestedPitch: number; // TTS pitch multiplier 0.7..1.4
  suggestedSpeed: number; // TTS speed multiplier 0.7..1.5
}

const TAG_SYNONYMS: Record<string, string[]> = {
  deep: ['deep', 'low', 'very-low', 'baritone', 'bass', 'heavy', 'resonant', 'booming'],
  gravelly: ['gravelly', 'raspy', 'hoarse', 'rough', 'gruff', 'weathered', 'scarred'],
  calm: ['calm', 'composed', 'serene', 'steady', 'measured', 'tranquil', 'even', 'stoic'],
  cold: ['cold', 'icy', 'frosty', 'frigid', 'aloof', 'indifferent', 'distant', 'emotionless'],
  warm: ['warm', 'kind', 'comforting', 'friendly', 'gentle', 'tender', 'maternal'],
  soft: ['soft', 'quiet', 'whisper', 'breathy', 'delicate', 'fragile', 'hushed', 'shy', 'timid', 'meek'],
  bright: ['bright', 'clear', 'crisp', 'radiant', 'clean', 'sharp', 'light'],
  energetic: ['energetic', 'lively', 'upbeat', 'cheerful', 'bubbly', 'enthusiastic', 'excitable', 'playful'],
  authoritative: ['authoritative', 'commanding', 'firm', 'stern', 'strict', 'regal', 'noble', 'dignified', 'leader', 'proud', 'arrogant'],
  smooth: ['smooth', 'silky', 'velvety', 'polished', 'refined', 'elegant', 'graceful'],
  cunning: ['cunning', 'sly', 'schemer', 'sinister', 'seductive', 'bewitching', 'villain', 'mysterious'],
  mad: ['mad', 'crazy', 'insane', 'manic', 'eccentric', 'wild', 'intense', 'fierce', 'aggressive', 'fiery'],
  wise: ['wise', 'scholar', 'knowledgeable', 'mentor', 'sage', 'intelligent', 'analytical'],
  weary: ['weary', 'tired', 'melancholic', 'sad', 'exhausted', 'dry', 'bored'],
  narrator: ['narrator', 'storyteller', 'literary', 'informative'],
  system: ['system', 'monotone', 'emotionless', 'precise', 'robotic']
};

export function parseVoicePrompt(rawPrompt: string, fallbackTraits?: CharacterRecord['traits']): ParsedPrompt {
  const lower = (rawPrompt || '').toLowerCase();

  // Gender detection
  let gender: 'M' | 'F' | 'U' = fallbackTraits?.gender || 'U';
  const maleRe = /\b(male|man|men|boy|guy|dude|he|him|his|baritone|bass|father|dad|brother|uncle|grandpa|grandfather|old man|king|emperor|prince|lord|gentleman|swordsman|patriarch|husband)\b/;
  const femaleRe = /\b(female|woman|women|girl|lady|she|her|hers|soprano|alto|mother|mom|sister|aunt|grandma|grandmother|old woman|queen|empress|princess|maiden|mistress|saintess|matriarch|wife|heroine|goddess|fairy)\b/;
  const isMale = maleRe.test(lower);
  const isFemale = femaleRe.test(lower);
  if (isMale && !isFemale) gender = 'M';
  else if (isFemale && !isMale) gender = 'F';

  // Age detection (numeric age first, then keywords)
  let age: 'child' | 'young' | 'adult' | 'elder' = fallbackTraits?.age || 'adult';
  const numAgeMatch = lower.match(/\b(\d{1,4})\s*(?:yr|yrs|year|years|yo|y\/o|-year|-yr)?\s*(?:old)?\b/);
  if (numAgeMatch && /\b(yr|yrs|year|yo|y\/o|old|age|aged)\b/.test(lower)) {
    const n = Number(numAgeMatch[1]);
    if (n <= 13) age = 'child';
    else if (n <= 26) age = 'young';
    else if (n <= 52) age = 'adult';
    else age = 'elder';
  } else if (/\b(child|kid|toddler|little boy|little girl|preteen|baby|young child)\b/.test(lower)) {
    age = 'child';
  } else if (/\b(teen|teenager|youth|young|boyish|girlish|student|early 20|mid 20|twenties|20s)\b/.test(lower)) {
    age = 'young';
  } else if (/\b(old|elder|elderly|ancient|aged|millennia|century|centuries|grandpa|grandma|grandfather|grandmother|patriarch|matriarch|veteran|60s|70s|80s)\b/.test(lower)) {
    age = 'elder';
  } else if (/\b(middle[- ]aged|30s|40s|50s|mature|adult)\b/.test(lower)) {
    age = 'adult';
  }

  // Accent preference
  let accent: 'US' | 'UK' | null = null;
  if (/\b(british|uk|english accent|rp|posh|london|aristocratic british)\b/.test(lower)) accent = 'UK';
  else if (/\b(american|us|usa)\b/.test(lower)) accent = 'US';

  // Pitch target (0 = very-low, 5 = high)
  let targetPitch = gender === 'F' ? 3 : 2;
  if (age === 'child') targetPitch = 5;
  else if (age === 'young') targetPitch = gender === 'F' ? 4 : 2.5;
  else if (age === 'elder') targetPitch = gender === 'F' ? 1.8 : 0.8;

  if (/\b(very deep|ultra deep|sub-bass|booming|thunderous|bass|gravelly|growl)\b/.test(lower)) targetPitch = Math.max(0, targetPitch - 1.8);
  else if (/\b(deep|low|baritone|heavy|husky|dark|rich)\b/.test(lower)) targetPitch = Math.max(0.3, targetPitch - 1.1);
  if (/\b(high[- ]?pitched|shrill|squeaky|soprano|cute|girlish|childish)\b/.test(lower)) targetPitch = Math.min(5, targetPitch + 1.5);
  else if (/\b(bright|light|airy|youthful|clear high)\b/.test(lower)) targetPitch = Math.min(4.7, targetPitch + 0.7);

  // Extract tags via synonym clusters + direct word matches
  const wantTags = new Set<string>();
  const words = lower.match(/[a-z0-9-]+/g) || [];
  for (const w of words) wantTags.add(w);
  for (const [cluster, terms] of Object.entries(TAG_SYNONYMS)) {
    if (terms.some((t) => lower.includes(t))) {
      wantTags.add(cluster);
      for (const t of terms) wantTags.add(t);
    }
  }

  // Tune playback pitch & speed subtly so voices match age & demeanor
  let suggestedPitch = 1.0;
  if (/\b(very deep|bass|booming|thunderous)\b/.test(lower)) suggestedPitch = 0.86;
  else if (/\b(deep|low|baritone|gravelly|husky)\b/.test(lower)) suggestedPitch = 0.92;
  else if (age === 'child') suggestedPitch = 1.18;
  else if (age === 'elder') suggestedPitch = gender === 'F' ? 0.92 : 0.88;
  else if (/\b(high[- ]?pitched|squeaky|cute)\b/.test(lower)) suggestedPitch = 1.12;
  else if (age === 'young' && !/\b(deep|low)\b/.test(lower)) suggestedPitch = 1.04;

  let suggestedSpeed = 1.0;
  if (/\b(slow|measured|weary|tired|calm|serene|ancient|elder|solemn|whisper|sleepy|languid)\b/.test(lower)) {
    suggestedSpeed = 0.94;
  } else if (/\b(fast|energetic|excitable|upbeat|bubbly|manic|crazy|mad|rapid|panicked)\b/.test(lower)) {
    suggestedSpeed = 1.08;
  } else if (/\b(cold|stoic|robotic|system|crisp|sharp)\b/.test(lower)) {
    suggestedSpeed = 1.02;
  }

  return {
    gender,
    age,
    accent,
    targetPitch,
    wantTags: Array.from(wantTags),
    suggestedPitch: Number(suggestedPitch.toFixed(2)),
    suggestedSpeed: Number(suggestedSpeed.toFixed(2))
  };
}

const PITCH_SCORE_MAP: Record<VoiceProfile['pitchBand'], number> = {
  'very-low': 0,
  low: 1,
  'mid-low': 2,
  mid: 3,
  'mid-high': 4,
  high: 5
};

function scoreVoice(
  v: VoiceProfile,
  parsed: ParsedPrompt,
  usedSet: Set<string>,
  seedOffset = 0
): number {
  let score = 40;
  if (parsed.gender !== 'U') {
    if (v.gender === parsed.gender) score += 28;
    else score -= 45;
  }

  // Age fit
  if (v.age === parsed.age) score += 16;
  else if (parsed.age === 'child' && v.age === 'young') score += 8;
  else if (parsed.age === 'young' && v.age === 'adult') score += 4;
  else if (parsed.age === 'elder' && v.age === 'adult' && (v.pitchBand === 'very-low' || v.pitchBand === 'low')) score += 5;
  else if ((parsed.age === 'child' && v.age === 'elder') || (parsed.age === 'elder' && v.age === 'child')) score -= 22;

  // Pitch band proximity
  const pDiff = Math.abs(PITCH_SCORE_MAP[v.pitchBand] - parsed.targetPitch);
  score += Math.max(-10, 14 - pDiff * 5);

  // Accent match
  if (parsed.accent) {
    if (v.accent === parsed.accent) score += 14;
    else if (v.accent !== 'neutral') score -= 4;
  }

  // Tag overlap
  let tagHits = 0;
  for (const t of v.tags) {
    if (parsed.wantTags.includes(t)) tagHits += 1;
  }
  score += Math.min(34, tagHits * 6);

  // Quality & uniqueness tie-breaker
  score += (v.quality || 3) * 1.4;
  if (usedSet.has(v.id.toLowerCase())) score -= 8;

  // Deterministic micro-variance for spreading tied ranks
  score += ((v.id.charCodeAt(0) + seedOffset) % 3) * 0.01;
  return score;
}

function rankCatalog(
  catalog: VoiceProfile[],
  parsed: ParsedPrompt,
  usedIds: Set<string>,
  seedOffset = 0
): Array<{ profile: VoiceProfile; score: number }> {
  return catalog
    .map((profile) => ({ profile, score: scoreVoice(profile, parsed, usedIds, seedOffset) }))
    .sort((a, b) => b.score - a.score);
}

function rankBrowserMatch(
  voices: SpeechSynthesisVoice[],
  parsed: ParsedPrompt,
  usedIds: Set<string>
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const fRe = /female|aria|jenny|sonia|samantha|victoria|zira|karen|ava|emma|olivia|libby|natasha/i;
  const mRe = /male|guy|ryan|daniel|alex|david|christopher|george|andrew|brian|eric|roger|steffan/i;
  const ukRe = /en[-_]?gb|british|uk|george|daniel|sonia|libby|serena|martha/i;
  return [...voices]
    .map((v) => {
      let s = /^en/i.test(v.lang) ? 30 : 0;
      if (/natural|neural/i.test(v.name)) s += 20;
      else if (/google/i.test(v.name)) s += 12;
      if (parsed.gender === 'F' && fRe.test(v.name)) s += 25;
      if (parsed.gender === 'M' && mRe.test(v.name)) s += 25;
      if (parsed.accent === 'UK' && ukRe.test(`${v.name} ${v.lang}`)) s += 15;
      if (usedIds.has(v.voiceURI.toLowerCase())) s -= 6;
      return { v, s };
    })
    .sort((a, b) => b.s - a.s)[0]?.v || voices[0];
}

function normalizeMatchPct(rawScore: number): number {
  return Math.max(55, Math.min(99, Math.round(rawScore * 0.72 + 12)));
}

function buildLocalReason(v: VoiceProfile, parsed: ParsedPrompt, otherTone?: string): string {
  const matched = v.tags.filter((t) => parsed.wantTags.includes(t)).slice(0, 3);
  const parts: string[] = [];
  if (matched.length > 0) parts.push(matched.join(', '));
  parts.push(`${v.pitchBand.replace('-', ' ')} ${v.gender === 'F' ? 'female' : 'male'}`);
  if (v.accent === 'UK') parts.push('British accent');
  const note = otherTone ? ` (${otherTone})` : '';
  return `${v.id}: ${parts.join(' · ')}${note}.`;
}

export function recommendVoicesLocally(
  prompt: string,
  options: {
    character?: CharacterRecord;
    availableVoices?: SpeechSynthesisVoice[];
    phononVoices?: string[];
    existingCharacters?: CharacterRecord[];
    count?: number;
  } = {}
): VoiceRecommendation[] {
  const count = options.count || 3;
  const combinedPrompt = [
    prompt.trim(),
    options.character?.voiceDescription || ''
  ]
    .filter(Boolean)
    .join(' ');
  const parsed = parseVoicePrompt(combinedPrompt, options.character?.traits);

  const usedGemini = new Set<string>();
  const usedKokoro = new Set<string>();
  const usedPhonon = new Set<string>();
  const usedBrowser = new Set<string>();
  for (const ch of options.existingCharacters || []) {
    if (options.character && ch.characterId === options.character.characterId) continue;
    if (ch.geminiVoice) usedGemini.add(ch.geminiVoice.toLowerCase());
    if (ch.kokoroVoice) usedKokoro.add(ch.kokoroVoice.toLowerCase());
    if (ch.phononVoice) usedPhonon.add(ch.phononVoice.toLowerCase());
    if (ch.voiceId) usedBrowser.add(ch.voiceId.toLowerCase());
  }

  const phononSource: VoiceProfile[] =
    options.phononVoices && options.phononVoices.length > 0
      ? options.phononVoices.map((id) => {
          const found = PHONON_VOICE_CATALOG.find((p) => p.id.toLowerCase() === id.toLowerCase());
          return (
            found || {
              id,
              gender: 'U',
              age: 'adult',
              pitchBand: 'mid',
              accent: 'neutral',
              tone: 'Catalog Voice',
              description: id,
              tags: []
            }
          );
        })
      : PHONON_VOICE_CATALOG;

  const gTop = rankCatalog(GEMINI_VOICE_CATALOG, parsed, usedGemini);
  const kTop = rankCatalog(KOKORO_VOICE_CATALOG, parsed, usedKokoro);
  const pTop = rankCatalog(phononSource, parsed, usedPhonon);
  const browserPick = rankBrowserMatch(options.availableVoices || [], parsed, usedBrowser);

  const results: VoiceRecommendation[] = [];
  for (let i = 0; i < count; i++) {
    const g = gTop[i] || gTop[0];
    const k = kTop[i] || kTop[0];
    const p = pTop[i] || pTop[0];
    const pitchJitter = i === 0 ? 0 : i === 1 ? -0.02 : 0.02;
    const speedJitter = i === 0 ? 0 : i === 1 ? -0.02 : 0.02;

    results.push({
      geminiVoice: g.profile.id,
      kokoroVoice: k.profile.id,
      phononVoice: p.profile.id,
      browserVoiceUri: browserPick?.voiceURI || '',
      browserVoiceName: browserPick?.name || 'System Default',
      pitch: Number(Math.max(0.7, Math.min(1.4, parsed.suggestedPitch + pitchJitter)).toFixed(2)),
      speed: Number(Math.max(0.75, Math.min(1.45, parsed.suggestedSpeed + speedJitter)).toFixed(2)),
      inferredGender: parsed.gender,
      inferredAge: parsed.age,
      matchScore: Math.max(55, normalizeMatchPct(g.score) - i * 4),
      reason: buildLocalReason(g.profile, parsed, g.profile.tone),
      source: 'local'
    });
  }
  return results;
}

const VOICE_MATCH_SCHEMA = {
  type: 'OBJECT',
  properties: {
    inferredGender: { type: 'STRING', enum: ['M', 'F', 'U'] },
    inferredAge: { type: 'STRING', enum: ['child', 'young', 'adult', 'elder'] },
    suggestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          geminiVoice: { type: 'STRING' },
          kokoroVoice: { type: 'STRING' },
          phononVoice: { type: 'STRING' },
          pitch: { type: 'NUMBER' },
          speed: { type: 'NUMBER' },
          matchScore: { type: 'INTEGER' },
          reason: { type: 'STRING' }
        },
        required: ['geminiVoice', 'kokoroVoice', 'phononVoice', 'pitch', 'speed', 'matchScore', 'reason']
      }
    }
  },
  required: ['inferredGender', 'inferredAge', 'suggestions']
};

function buildVoiceCastingPrompt(
  userDescription: string,
  character: CharacterRecord | undefined,
  usedVoices: { gemini: string[]; kokoro: string[]; phonon: string[] },
  phononCatalog: VoiceProfile[]
): string {
  const gList = GEMINI_VOICE_CATALOG.map((v) => `${v.id}(${v.gender},${v.age},${v.pitchBand}:${v.tone})`).join('; ');
  const kList = KOKORO_VOICE_CATALOG.map((v) => `${v.id}(${v.gender},${v.age},${v.accent},${v.pitchBand}:${v.tone})`).join('; ');
  const pList = phononCatalog.map((v) => `${v.id}(${v.gender},${v.age},${v.accent},${v.pitchBand}:${v.tone})`).join('; ');

  return `Pick the 3 best-fitting DISTINCT voices for this character description across ALL 3 TTS engines.
Character: ${character ? `${character.canonicalName} (known traits: ${character.traits.gender}, ${character.traits.age}${character.voiceDescription ? `; notes: ${character.voiceDescription}` : ''})` : 'Unnamed / Custom'}
User voice prompt: "${userDescription}"
Already-used voices (prefer unused for uniqueness if equally fitting):
- Gemini used: ${usedVoices.gemini.slice(0, 20).join(',') || 'none'}
- Kokoro used: ${usedVoices.kokoro.slice(0, 20).join(',') || 'none'}
- Phonon used: ${usedVoices.phonon.slice(0, 20).join(',') || 'none'}

GEMINI_VOICES: ${gList}
KOKORO_VOICES: ${kList}
PHONON_VOICES: ${pList}

Return ONLY valid JSON matching the schema with exactly 3 ranked suggestions (best first). pitch in [0.75, 1.35], speed in [0.80, 1.30], matchScore in [60, 99], and a short 1-sentence reason explaining the vocal match.`;
}

function validateVoiceId(id: string | undefined, catalog: VoiceProfile[], fallback: string): string {
  if (!id) return fallback;
  const match = catalog.find((v) => v.id.toLowerCase() === id.trim().toLowerCase());
  return match ? match.id : fallback;
}

export async function recommendVoicesWithAi(
  prompt: string,
  options: {
    aiSettings: AiSettings;
    character?: CharacterRecord;
    availableVoices?: SpeechSynthesisVoice[];
    phononVoices?: string[];
    existingCharacters?: CharacterRecord[];
    geminiTextPool?: ModelEntry[];
    setGeminiTextPool?: (updater: ModelEntry[] | ((prev: ModelEntry[]) => ModelEntry[])) => void;
  }
): Promise<VoiceRecommendation[]> {
  const localFallback = recommendVoicesLocally(prompt, {
    character: options.character,
    availableVoices: options.availableVoices,
    phononVoices: options.phononVoices,
    existingCharacters: options.existingCharacters,
    count: 3
  });

  const { provider, apiKey } = options.aiSettings;
  if (!prompt.trim() || provider === 'local' || !apiKey) {
    return localFallback;
  }

  const phononCatalog: VoiceProfile[] =
    options.phononVoices && options.phononVoices.length > 0
      ? options.phononVoices.map(
          (id) =>
            PHONON_VOICE_CATALOG.find((p) => p.id.toLowerCase() === id.toLowerCase()) || {
              id,
              gender: 'U',
              age: 'adult',
              pitchBand: 'mid',
              accent: 'neutral',
              tone: 'Catalog',
              description: id,
              tags: []
            }
        )
      : PHONON_VOICE_CATALOG;

  const usedVoices = {
    gemini: (options.existingCharacters || [])
      .filter((c) => !options.character || c.characterId !== options.character.characterId)
      .map((c) => c.geminiVoice)
      .filter(Boolean),
    kokoro: (options.existingCharacters || [])
      .filter((c) => !options.character || c.characterId !== options.character.characterId)
      .map((c) => c.kokoroVoice)
      .filter(Boolean),
    phonon: (options.existingCharacters || [])
      .filter((c) => !options.character || c.characterId !== options.character.characterId)
      .map((c) => c.phononVoice)
      .filter(Boolean)
  };

  const userPrompt = buildVoiceCastingPrompt(prompt, options.character, usedVoices, phononCatalog);
  const sysPrompt =
    'You are an audiobook casting director. Match character descriptions to exact voice IDs from the provided Gemini, Kokoro, and Phonon catalogs. Return ONLY valid JSON.';

  try {
    let rawJsonText = '';
    if (provider === 'gemini') {
      let pool = options.geminiTextPool || [];
      if (pool.length === 0) {
        try {
          const discovered = await discoverGeminiModels(apiKey);
          pool = discovered.textModels;
          options.setGeminiTextPool?.(pool);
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
      const candidates = rankGeminiModels(pool).filter(
        (m) => m.status !== 'unavailable' && (m.cooldownUntil || 0) <= Date.now()
      );
      for (const model of candidates.slice(0, 3)) {
        const generationConfig: Record<string, unknown> = {
          responseMimeType: 'application/json',
          responseSchema: VOICE_MATCH_SCHEMA,
          temperature: 0.2
        };
        if (supportsThinkingBudget(model.id)) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sysPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig
          })
        });
        if (res.ok) {
          const data = await res.json();
          rawJsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (rawJsonText) break;
        }
      }
    } else {
      const endpoint =
        provider === 'groq'
          ? 'https://api.groq.com/openai/v1/chat/completions'
          : 'https://openrouter.ai/api/v1/chat/completions';
      const modelId =
        options.aiSettings.customModel ||
        (provider === 'groq' ? 'llama-3.1-8b-instant' : 'google/gemma-3-27b-it:free');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      };
      if (provider === 'openrouter') {
        headers['HTTP-Referer'] = window.location.origin;
        headers['X-Title'] = 'AetherRead';
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelId,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: userPrompt }
          ],
          response_format: { type: 'json_object' },
          temperature: 0.2
        })
      });
      if (res.ok) {
        const data = await res.json();
        rawJsonText = data?.choices?.[0]?.message?.content || '';
      }
    }

    if (!rawJsonText) return localFallback;
    const cleaned = rawJsonText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];
    if (!arr.length) return localFallback;

    const browserFallback = localFallback[0];
    return arr.slice(0, 3).map((s: any, idx: number) => {
      const fb = localFallback[idx] || browserFallback;
      return {
        geminiVoice: validateVoiceId(s.geminiVoice, GEMINI_VOICE_CATALOG, fb.geminiVoice),
        kokoroVoice: validateVoiceId(s.kokoroVoice, KOKORO_VOICE_CATALOG, fb.kokoroVoice),
        phononVoice: validateVoiceId(s.phononVoice, phononCatalog, fb.phononVoice),
        browserVoiceUri: fb.browserVoiceUri,
        browserVoiceName: fb.browserVoiceName,
        pitch: Number(Math.max(0.7, Math.min(1.4, Number(s.pitch) || fb.pitch)).toFixed(2)),
        speed: Number(Math.max(0.75, Math.min(1.45, Number(s.speed) || fb.speed)).toFixed(2)),
        inferredGender: (['M', 'F', 'U'].includes(parsed.inferredGender) ? parsed.inferredGender : fb.inferredGender) as 'M' | 'F' | 'U',
        inferredAge: (['child', 'young', 'adult', 'elder'].includes(parsed.inferredAge) ? parsed.inferredAge : fb.inferredAge) as VoiceRecommendation['inferredAge'],
        matchScore: Math.max(50, Math.min(99, Math.round(Number(s.matchScore) || fb.matchScore))),
        reason: String(s.reason || fb.reason).trim(),
        source: provider
      };
    });
  } catch {
    return localFallback;
  }
}
