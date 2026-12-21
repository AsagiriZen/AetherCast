// Local browser tracker for daily Gemini TTS API calls & estimated tokens (zero backend).
// Resets automatically each calendar day (UTC/local date key) so users can see remaining free-tier quota.

const STORAGE_KEY = 'aether_gemini_tts_usage_v1';

export interface ModelUsageEntry {
  requests: number;
  rateLimits: number;
  chars: number;
  estTokens: number;
}

export interface GeminiTtsDailyUsage {
  dateKey: string;
  requests: number;
  rateLimits: number;
  chars: number;
  estTokens: number;
  byModel: Record<string, ModelUsageEntry>;
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getGeminiTtsUsage(): GeminiTtsDailyUsage {
  const key = todayKey();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as GeminiTtsDailyUsage;
      if (parsed?.dateKey === key) return parsed;
    }
  } catch {
    // Ignore corrupt storage
  }
  return { dateKey: key, requests: 0, rateLimits: 0, chars: 0, estTokens: 0, byModel: {} };
}

export function recordGeminiTtsCall(modelId: string, chars: number, isRateLimit = false): GeminiTtsDailyUsage {
  const usage = getGeminiTtsUsage();
  const estTokens = Math.max(0, Math.round(chars / 4));
  const entry = usage.byModel[modelId] || { requests: 0, rateLimits: 0, chars: 0, estTokens: 0 };

  if (isRateLimit) {
    usage.rateLimits += 1;
    entry.rateLimits += 1;
  } else {
    usage.requests += 1;
    usage.chars += chars;
    usage.estTokens += estTokens;
    entry.requests += 1;
    entry.chars += chars;
    entry.estTokens += estTokens;
  }
  usage.byModel[modelId] = entry;

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // Ignore quota errors
  }
  return usage;
}

export function resetGeminiTtsUsage(): GeminiTtsDailyUsage {
  const fresh: GeminiTtsDailyUsage = {
    dateKey: todayKey(),
    requests: 0,
    rateLimits: 0,
    chars: 0,
    estTokens: 0,
    byModel: {}
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore
  }
  return fresh;
}

export function getEstimatedDailyCap(modelId: string): number {
  const id = (modelId || '').toLowerCase();
  if (id.includes('flash-lite')) return 100; // Note: Tier 1 / shared pools can cap at 100 RPD; free varies 100-500 RPD
  if (id.includes('flash')) return 20;
  return 100;
}
