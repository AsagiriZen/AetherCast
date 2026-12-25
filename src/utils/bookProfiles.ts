import type { AmbientSoundscapeId, DisplaySettings, TtsEngineId, VoiceSettings } from '../types';

const STORAGE_KEY = 'aether_book_profiles_v1';

export interface BookSettingsProfile {
  engine?: TtsEngineId;
  globalRate?: number;
  gapMs?: number;
  sfxVolume?: number;
  ambientEnabled?: boolean;
  ambientMode?: AmbientSoundscapeId;
  ambientVolume?: number;
  fontFamily?: string;
  textSizePct?: number;
  lineSpacing?: number;
  updatedAt: number;
}

function readAll(): Record<string, BookSettingsProfile> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) || {};
  } catch {
    // Ignore
  }
  return {};
}

export function getBookProfile(bookId: string): BookSettingsProfile | null {
  if (!bookId) return null;
  return readAll()[bookId] || null;
}

export function saveBookProfile(
  bookId: string,
  vs: VoiceSettings,
  ds: DisplaySettings
) {
  if (!bookId) return;
  try {
    const all = readAll();
    all[bookId] = {
      engine: vs.engine,
      globalRate: vs.globalRate,
      gapMs: vs.gapMs,
      sfxVolume: vs.sfxVolume,
      ambientEnabled: vs.ambientEnabled,
      ambientMode: vs.ambientMode,
      ambientVolume: vs.ambientVolume,
      fontFamily: ds.fontFamily,
      textSizePct: ds.textSizePct,
      lineSpacing: ds.lineSpacing,
      updatedAt: Date.now()
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota errors
  }
}
