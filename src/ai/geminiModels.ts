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
  return s.includes('gemini-3.8') || s.includes('gemini-3.');
}

// Known safe defaults used only before/if live discovery has not run yet
export const DEFAULT_GEMINI_TTS_FALLBACKS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-preview-tts'
];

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
