// Local browser tracker for daily Gemini TTS API calls, estimated tokens,
// and per-key rate-limit / daily-exhaustion cooldowns (100% browser localStorage, zero backend).

const STORAGE_KEY = 'aether_gemini_tts_usage_v1';
const COOLDOWN_KEY = 'aether_gemini_key_cooldowns_v1';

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

interface KeyCooldownEntry {
  rpmUntil: number;
  dailyExhausted: boolean;
}

interface StoredCooldowns {
  dateKey: string;
  keys: Record<string, KeyCooldownEntry>;
}

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Short non-secret fingerprint so raw API keys are never written into the cooldown tracker
function keyFingerprint(rawKey: string): string {
  const clean = (rawKey || '').trim();
  if (clean.length <= 10) return `k_${clean.length}`;
  let h = 5381;
  for (let i = 0; i < clean.length; i++) {
    h = ((h << 5) + h) ^ clean.charCodeAt(i);
  }
  return `k_${(h >>> 0).toString(36)}_${clean.slice(-4)}`;
}

export function parseGeminiKeyList(primaryKey?: string, backupKeys?: string): string[] {
  const raw = [
    (primaryKey || '').trim(),
    ...(backupKeys || '').split(/[\r\n,;]+/).map((k) => k.trim())
  ].filter(Boolean);
  return Array.from(new Set(raw));
}

function readCooldowns(): StoredCooldowns {
  const key = todayKey();
  try {
    const raw = localStorage.getItem(COOLDOWN_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredCooldowns;
      if (parsed?.dateKey === key && parsed.keys) return parsed;
    }
  } catch {
    // Ignore
  }
  return { dateKey: key, keys: {} };
}

function saveCooldowns(data: StoredCooldowns) {
  try {
    localStorage.setItem(COOLDOWN_KEY, JSON.stringify(data));
  } catch {
    // Ignore
  }
}

export function isGeminiKeyReady(rawKey: string, modelId: string): boolean {
  const cd = readCooldowns();
  const entry = cd.keys[`${keyFingerprint(rawKey)}::${modelId}`];
  if (!entry) return true;
  if (entry.dailyExhausted) return false;
  return Date.now() >= (entry.rpmUntil || 0);
}

export function isGeminiKeyDailyExhausted(rawKey: string, modelId: string): boolean {
  const cd = readCooldowns();
  return !!cd.keys[`${keyFingerprint(rawKey)}::${modelId}`]?.dailyExhausted;
}

export function markGeminiKeyCooldown(
  rawKey: string,
  modelId: string,
  mode: 'rpm' | 'daily',
  cooldownMs = 15000
) {
  const cd = readCooldowns();
  const id = `${keyFingerprint(rawKey)}::${modelId}`;
  const prev = cd.keys[id] || { rpmUntil: 0, dailyExhausted: false };
  cd.keys[id] = {
    rpmUntil: mode === 'rpm' ? Date.now() + cooldownMs : prev.rpmUntil,
    dailyExhausted: mode === 'daily' ? true : prev.dailyExhausted
  };
  saveCooldowns(cd);
}

export function clearGeminiKeyCooldowns() {
  saveCooldowns({ dateKey: todayKey(), keys: {} });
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
  clearGeminiKeyCooldowns();
  return fresh;
}

export function getEstimatedDailyCap(modelId: string, keyCount = 1, customPerKeyLimit = 0): number {
  if (customPerKeyLimit > 0) {
    return customPerKeyLimit * Math.max(1, keyCount);
  }
  const id = (modelId || '').toLowerCase();
  // Realistic unbilled free-tier project estimates (Google enforces exact caps per project in AI Studio!)
  const perKey = id.includes('flash-lite') ? 20 : id.includes('flash') ? 10 : 15;
  return perKey * Math.max(1, keyCount);
}
