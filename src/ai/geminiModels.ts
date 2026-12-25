import type { ModelEntry } from '../types';

// Priority ranking explicitly favoring low-latency Gemini Flash variants:
// 1: flash-lite
// 2: flash (non-thinking)
// 3: flash (thinking)
// 4: pro
// 5: everything else
export function geminiTierScore(id: string): number {
  const name = id.toLowerCase();
  if (name.includes('flash-lite')) return 1;
  if (name.includes('flash') && !name.includes('thinking')) return 2;
  if (name.includes('flash')) return 3;
  if (name.includes('pro')) return 4;
  return 5;
}

function geminiVersionScore(id: string): number {
  const name = id.toLowerCase();
  let v = 0;
  if (name.includes('gemini-3.8')) v = 100;
  else if (name.includes('gemini-3.7')) v = 97;
  else if (name.includes('gemini-3.6')) v = 95;
  else if (name.includes('gemini-3.5')) v = 92;
  else if (name.includes('gemini-3')) v = 88;
  else if (name.includes('gemini-2.5')) v = 75;
  else if (name.includes('gemma-4')) v = 70;
  else if (name.includes('gemma-3')) v = 60;
  else v = 30;
  if (name.includes('preview') || name.includes('exp')) v -= 3;
  // Deprioritize retiring gemini-2.5-flash-preview-tts (retires Jan 30, 2027)
  if (name.includes('2.5-flash-preview-tts')) v -= 25;
  return v;
}

export function rankGeminiModels<T extends { id: string }>(models: T[]): T[] {
  return [...models].sort((a, b) => {
    const tierDiff = geminiTierScore(a.id) - geminiTierScore(b.id);
    if (tierDiff !== 0) return tierDiff;
    return geminiVersionScore(b.id) - geminiVersionScore(a.id);
  });
}

function tierLabel(id: string): string {
  const s = geminiTierScore(id);
  if (s === 1) return 'Flash-Lite';
  if (s === 2) return 'Flash';
  if (s === 3) return 'Flash-Think';
  if (s === 4) return 'Pro';
  return 'Other';
}

export function supportsThinkingBudget(modelId: string): boolean {
  const s = modelId.toLowerCase();
  return s.includes('2.5-flash') || s.includes('2.5-pro') || s.includes('3.') || s.includes('thinking');
}

export function supportsSpeechMetadata(modelId: string): boolean {
  const s = modelId.toLowerCase();
  if (s.includes('3.1-')) return false;
  return s.includes('gemini-3.8') || s.includes('gemini-3.');
}

// Known safe 3.x defaults used only before/if live discovery has not run yet.
// Legacy 2.5 TTS is intentionally excluded from defaults so audio never silently downgrades.
export const DEFAULT_GEMINI_TTS_FALLBACKS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts'
];

export const KNOWN_GEMINI_TTS_PRESETS = [
  { id: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS (Best quality)' },
  { id: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash-Lite TTS (Fastest 3.x)' },
  { id: 'gemini-2.5-flash-preview-tts', label: 'Gemini 2.5 Flash Preview TTS (Legacy · Retires Jan 30, 2027)' }
];

export function isLegacy25TtsModel(modelId: string): boolean {
  return modelId.toLowerCase().includes('2.5') && modelId.toLowerCase().includes('tts');
}

export function buildGeminiTtsCandidateList(
  discoveredPool: ModelEntry[],
  options: {
    preferredModel?: string;
    lockModel?: boolean;
    allow25Fallback?: boolean;
  }
): string[] {
  const preferred = (options.preferredModel || '').trim();
  const lock = !!options.lockModel && !!preferred;
  if (lock) return [preferred];

  const discoveredIds = rankGeminiModels(
    discoveredPool.filter((m) => m.status !== 'unavailable')
  ).map((m) => m.id);

  const basePool = discoveredIds.length > 0 ? discoveredIds : [...DEFAULT_GEMINI_TTS_FALLBACKS];
  const filtered = options.allow25Fallback
    ? basePool
    : basePool.filter((id) => !isLegacy25TtsModel(id));

  const out: string[] = [];
  if (preferred) out.push(preferred);
  for (const id of filtered) {
    if (!out.includes(id)) out.push(id);
  }
  // If user enabled 2.5 fallback or everything else was filtered out and 2.5 exists in discovered pool
  if (out.length === 0) {
    return options.allow25Fallback ? basePool : [...DEFAULT_GEMINI_TTS_FALLBACKS];
  }
  return out;
}

export const DEFAULT_GEMINI_TEXT_FALLBACKS = [
  'gemini-3.8-flash-lite',
  'gemini-3.8-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash'
];

export async function discoverGeminiModels(apiKey: string): Promise<{
  textModels: ModelEntry[];
  ttsModels: ModelEntry[];
}> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  );
  if (!res.ok) throw new Error(`Model discovery failed (HTTP ${res.status})`);
  const data = await res.json();
  const all = data.models || [];

  const textModels: ModelEntry[] = [];
  const ttsModels: ModelEntry[] = [];

  for (const m of all) {
    const id = String(m.name || '').replace(/^models\//, '');
    const lower = id.toLowerCase();
    const methods: string[] = m.supportedGenerationMethods || [];
    if (!methods.includes('generateContent')) continue;
    // Filter out non-text/TTS & deprecated models (gemini-2.0-flash, 1.5, 1.0)
    if (
      /embedding|imagen|veo|aqa|bison|gecko|learnlm|robotics|2\.0-flash|1\.5-|1\.0-|live|native-audio/i.test(
        lower
      )
    ) {
      continue;
    }

    const entry: ModelEntry = {
      id,
      displayName: m.displayName || id,
      status: 'ready',
      cooldownUntil: 0,
      tierLabel: tierLabel(id),
      isThinking: lower.includes('thinking') || lower.includes('2.5-flash') || lower.includes('3.'),
      retiringNote: lower.includes('2.5-flash-preview-tts') ? 'Retires Jan 30, 2027' : undefined
    };

    if (lower.includes('-tts')) {
      ttsModels.push(entry);
    } else if (/gemini|gemma/i.test(lower)) {
      textModels.push(entry);
    }
  }

  return {
    textModels: rankGeminiModels(textModels),
    ttsModels: rankGeminiModels(ttsModels)
  };
}
