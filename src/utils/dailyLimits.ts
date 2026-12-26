// Local-timezone Daily Reading & Audiobook Time Limit tracker (resets at local midnight!)

const STORAGE_KEY = 'aether_daily_limits_v1';

export interface DailyUsageState {
  dateKey: string; // YYYY-MM-DD in user's LOCAL time zone
  readMs: number;  // Silent reading time (reader open, audio paused)
  audioMs: number; // Audiobook listening time (TTS playing)
}

export function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTimeUntilLocalMidnight(now = new Date()): string {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  const diffMin = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60000));
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h <= 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function loadDailyUsage(): DailyUsageState {
  const today = getLocalDateKey();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailyUsageState>;
      if (parsed.dateKey === today) {
        return {
          dateKey: today,
          readMs: Math.max(0, Number(parsed.readMs) || 0),
          audioMs: Math.max(0, Number(parsed.audioMs) || 0)
        };
      }
    }
  } catch {
    // Ignore storage errors
  }
  return { dateKey: today, readMs: 0, audioMs: 0 };
}

export function saveDailyUsage(state: DailyUsageState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore
  }
}

export function formatMinutesCompact(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60000);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}
