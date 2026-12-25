// Local browser tracker for daily Gemini TTS API calls, estimated tokens,
// and per-key rate-limit / daily-exhaustion cooldowns (100% browser localStorage, zero backend).

const STORAGE_KEY = 'aether_gemini_tts_usage_v1';
const COOLDOWN_KEY = 'aether_gemini_key_cooldowns_v1';
const LAST_GOOD_KEY = 'aether_gemini_last_good_key_v1';

export interface ModelUsageEntry {
  requests: number;      // Succeeded HTTP 200 calls with audio
  failed?: number;       // Non-429 HTTP errors / 400 retries / empty-audio responses
  rateLimits: number;    // HTTP 429 responses
  chars: number;
  estTokens: number;     // Uses real usageMetadata.totalTokenCount when available, else chars/4
  exactTokens?: boolean; // true once at least one response reported usageMetadata
}

export interface KeyUsageEntry {
  requests: number;
  failed: number;
  rateLimits: number;
  last4: string;
}

export interface GeminiTtsDailyUsage {
  dateKey: string;       // YYYY-MM-DD in America/Los_Angeles (matches Google AI Studio RPD reset!)
  requests: number;
  failed?: number;
  rateLimits: number;
  chars: number;
  estTokens: number;
  byModel: Record<string, ModelUsageEntry>;
  byKey?: Record<string, KeyUsageEntry>;
}

interface KeyCooldownEntry {
  rpmUntil: number;
  dailyExhausted: boolean;
  rpmStreak?: number;
}

interface StoredCooldowns {
  dateKey: string;
  keys: Record<string, KeyCooldownEntry>;
}

// Google AI Studio resets daily Gemini API quotas at midnight Pacific Time (PT), NOT local browser midnight!
function todayKey(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC if Intl timezone is unsupported
  }
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export const GEMINI_USAGE_EVENT = 'aether_gemini_usage_updated';

function emitUsageUpdate(usage: GeminiTtsDailyUsage) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GEMINI_USAGE_EVENT, { detail: usage }));
  }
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
  cooldownMs = 60000
) {
  const cd = readCooldowns();
  const id = `${keyFingerprint(rawKey)}::${modelId}`;
  const prev = cd.keys[id] || { rpmUntil: 0, dailyExhausted: false, rpmStreak: 0 };
  const nextStreak = mode === 'rpm' ? (prev.rpmStreak || 0) + 1 : prev.rpmStreak || 0;
  // Two consecutive 429s with no success in between strongly indicates daily/free-tier exhaustion
  const autoDaily = mode === 'daily' || nextStreak >= 2;
  cd.keys[id] = {
    rpmUntil: mode === 'rpm' ? Date.now() + cooldownMs : prev.rpmUntil,
    dailyExhausted: prev.dailyExhausted || autoDaily,
    rpmStreak: nextStreak
  };
  saveCooldowns(cd);
}

export function recordGeminiKeySuccess(rawKey: string, modelId: string) {
  const cd = readCooldowns();
  const fp = keyFingerprint(rawKey);
  const id = `${fp}::${modelId}`;
  const prev = cd.keys[id];
  if (prev && (prev.rpmStreak || prev.rpmUntil > 0 || prev.dailyExhausted)) {
    cd.keys[id] = { rpmUntil: 0, dailyExhausted: false, rpmStreak: 0 };
    saveCooldowns(cd);
  }
  try {
    localStorage.setItem(LAST_GOOD_KEY, JSON.stringify({ dateKey: todayKey(), fp }));
  } catch {
    // Ignore
  }
}

export function getLastGoodGeminiKeyIndex(allKeys: string[]): number {
  if (!allKeys.length) return 0;
  try {
    const raw = localStorage.getItem(LAST_GOOD_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { dateKey?: string; fp?: string };
    if (parsed?.dateKey === todayKey() && parsed.fp) {
      const idx = allKeys.findIndex((k) => keyFingerprint(k) === parsed.fp);
      if (idx >= 0) return idx;
    }
  } catch {
    // Ignore
  }
  return 0;
}

export function clearGeminiKeyCooldowns() {
  saveCooldowns({ dateKey: todayKey(), keys: {} });
  try {
    localStorage.removeItem(LAST_GOOD_KEY);
  } catch {
    // Ignore
  }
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
  return { dateKey: key, requests: 0, failed: 0, rateLimits: 0, chars: 0, estTokens: 0, byModel: {}, byKey: {} };
}

export interface RecordCallOptions {
  outcome?: 'ok' | 'rate_limit' | 'error';
  rawKey?: string;
  actualTokens?: number;
}

export function recordGeminiTtsCall(
  modelId: string,
  chars: number,
  isRateLimitOrOpts: boolean | RecordCallOptions = false
): GeminiTtsDailyUsage {
  const opts: RecordCallOptions =
    typeof isRateLimitOrOpts === 'boolean'
      ? { outcome: isRateLimitOrOpts ? 'rate_limit' : 'ok' }
      : isRateLimitOrOpts;
  const outcome = opts.outcome || 'ok';
  const usage = getGeminiTtsUsage();
  usage.failed = usage.failed || 0;
  usage.byKey = usage.byKey || {};

  const hasActual = typeof opts.actualTokens === 'number' && Number.isFinite(opts.actualTokens) && opts.actualTokens > 0;
  const tok = outcome === 'ok' ? (hasActual ? Math.round(opts.actualTokens!) : Math.max(0, Math.round(chars / 4))) : 0;
  const entry: ModelUsageEntry = usage.byModel[modelId] || {
    requests: 0,
    failed: 0,
    rateLimits: 0,
    chars: 0,
    estTokens: 0
  };
  entry.failed = entry.failed || 0;

  if (outcome === 'rate_limit') {
    usage.rateLimits += 1;
    entry.rateLimits += 1;
  } else if (outcome === 'error') {
    usage.failed += 1;
    entry.failed += 1;
  } else {
    usage.requests += 1;
    usage.chars += chars;
    usage.estTokens += tok;
    entry.requests += 1;
    entry.chars += chars;
    entry.estTokens += tok;
    if (hasActual) entry.exactTokens = true;
  }
  usage.byModel[modelId] = entry;

  if (opts.rawKey) {
    const fp = keyFingerprint(opts.rawKey);
    const prevKey = usage.byKey[fp] || { requests: 0, failed: 0, rateLimits: 0, last4: opts.rawKey.trim().slice(-4) };
    if (outcome === 'rate_limit') prevKey.rateLimits += 1;
    else if (outcome === 'error') prevKey.failed += 1;
    else prevKey.requests += 1;
    usage.byKey[fp] = prevKey;
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // Ignore quota errors
  }
  emitUsageUpdate(usage);
  return usage;
}

export function resetGeminiTtsUsage(): GeminiTtsDailyUsage {
  const fresh: GeminiTtsDailyUsage = {
    dateKey: todayKey(),
    requests: 0,
    failed: 0,
    rateLimits: 0,
    chars: 0,
    estTokens: 0,
    byModel: {},
    byKey: {}
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore
  }
  clearGeminiKeyCooldowns();
  emitUsageUpdate(fresh);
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
