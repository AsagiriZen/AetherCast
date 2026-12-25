import type { AppSurfaceMode, AppThemeId, ReaderTheme } from './types';

export interface AppSurfaceMeta {
  id: AppSurfaceMode;
  name: string;
  mode: 'dark' | 'light';
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  readerTheme: ReaderTheme;
}

export interface AppAccentMeta {
  id: string;
  name: string;
  hex: string;
  lightHex?: string; // Optional deeper shade when surface mode is light/warm
}

export interface AppThemeMeta {
  id: AppThemeId;
  name: string;
  tagline: string;
  mode: 'dark' | 'light';
  surfaceMode: AppSurfaceMode;
  bg: string;
  surface: string;
  surface2: string;
  accent: string;
  accent2: string;
  text: string;
  readerTheme: ReaderTheme;
}

export const APP_SURFACES: AppSurfaceMeta[] = [
  { id: 'light', name: 'Light', mode: 'light', bg: '#F4F6FA', surface: '#FFFFFF', surface2: '#E9EEF6', text: '#0F172A', readerTheme: 'white' },
  { id: 'warm', name: 'Warm', mode: 'light', bg: '#F4EBD7', surface: '#FBF5E8', surface2: '#E9DCC0', text: '#2B2118', readerTheme: 'sepia' },
  { id: 'soft', name: 'Soft', mode: 'dark', bg: '#222530', surface: '#2A2E3D', surface2: '#34394B', text: '#E4E7F1', readerTheme: 'custom' },
  { id: 'dark', name: 'Dark', mode: 'dark', bg: '#0E1014', surface: '#161920', surface2: '#1E232D', text: '#F1F5F9', readerTheme: 'darkgrey' },
  { id: 'oled', name: 'OLED', mode: 'dark', bg: '#000000', surface: '#0B0B0E', surface2: '#141419', text: '#F4F4F5', readerTheme: 'black' }
];

export const APP_ACCENTS: AppAccentMeta[] = [
  { id: 'coral', name: 'Coral', hex: '#F07178', lightHex: '#E11D48' },
  { id: 'indigo', name: 'Indigo', hex: '#818CF8', lightHex: '#4F46E5' },
  { id: 'sky', name: 'Sky', hex: '#38BDF8', lightHex: '#0284C7' },
  { id: 'lavender', name: 'Lavender', hex: '#C084FC', lightHex: '#7C3AED' },
  { id: 'emerald', name: 'Emerald', hex: '#34D399', lightHex: '#059669' },
  { id: 'amber', name: 'Amber', hex: '#FBBF24', lightHex: '#B45309' },
  { id: 'teal', name: 'Teal', hex: '#2DD4BF', lightHex: '#0F766E' },
  { id: 'rose', name: 'Rose', hex: '#F472B6', lightHex: '#DB2777' },
  { id: 'orange', name: 'Sunset', hex: '#FB923C', lightHex: '#C2410C' },
  { id: 'slate', name: 'Mono', hex: '#CBD5E1', lightHex: '#334155' }
];

export const APP_THEMES: AppThemeMeta[] = [
  { id: 'obsidian', name: 'Obsidian', tagline: 'Dark · Coral', mode: 'dark', surfaceMode: 'dark', bg: '#0E1014', surface: '#161920', surface2: '#1E232D', accent: '#F07178', accent2: '#60A5FA', text: '#F1F5F9', readerTheme: 'darkgrey' },
  { id: 'midnight', name: 'Midnight', tagline: 'Indigo · Sky', mode: 'dark', surfaceMode: 'dark', bg: '#0B1020', surface: '#121A31', surface2: '#1B2645', accent: '#60A5FA', accent2: '#A78BFA', text: '#E6ECF5', readerTheme: 'custom' },
  { id: 'catppuccin', name: 'Catppuccin', tagline: 'Soft · Lavender', mode: 'dark', surfaceMode: 'soft', bg: '#1E1E2E', surface: '#26263A', surface2: '#313244', accent: '#CBA6F7', accent2: '#F5C2E7', text: '#CDD6F4', readerTheme: 'custom' },
  { id: 'nord', name: 'Nord', tagline: 'Soft · Frost', mode: 'dark', surfaceMode: 'soft', bg: '#242933', surface: '#2E3440', surface2: '#3B4252', accent: '#88C0D0', accent2: '#81A1C1', text: '#ECEFF4', readerTheme: 'custom' },
  { id: 'forest', name: 'Forest', tagline: 'Dark · Emerald', mode: 'dark', surfaceMode: 'dark', bg: '#0E1612', surface: '#15201B', surface2: '#1E2D26', accent: '#52B788', accent2: '#95D5B2', text: '#E8F0EB', readerTheme: 'custom' },
  { id: 'sepia', name: 'Sepia', tagline: 'Warm · Amber', mode: 'light', surfaceMode: 'warm', bg: '#F4EBD7', surface: '#FBF5E8', surface2: '#E9DCC0', accent: '#B45309', accent2: '#0F766E', text: '#2B2118', readerTheme: 'sepia' },
  { id: 'paper', name: 'Paper', tagline: 'Light · Indigo', mode: 'light', surfaceMode: 'light', bg: '#F4F6FA', surface: '#FFFFFF', surface2: '#E9EEF6', accent: '#4F46E5', accent2: '#0EA5E9', text: '#0F172A', readerTheme: 'white' },
  { id: 'oled', name: 'OLED Black', tagline: 'OLED · Rose', mode: 'dark', surfaceMode: 'oled', bg: '#000000', surface: '#0C0C0F', surface2: '#16161B', accent: '#F472B6', accent2: '#38BDF8', text: '#F4F4F5', readerTheme: 'black' }
];

export function getAppThemeMeta(id?: AppThemeId): AppThemeMeta {
  return APP_THEMES.find((t) => t.id === id) || APP_THEMES[0];
}

export function getAppSurfaceMeta(id?: AppSurfaceMode): AppSurfaceMeta {
  return APP_SURFACES.find((s) => s.id === id) || APP_SURFACES[3];
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '#F07178').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return [r, g, b];
}

// Pick crisp dark vs white text automatically for ANY accent color (WCAG relative luminance)
export function computeAccentInk(hex: string): string {
  const [r, g, b] = parseHexRgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.42 ? '#0F172A' : '#FFFFFF';
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function shiftHexBrightness(hex: string, delta: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n + delta)));
  const toH = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${toH(r)}${toH(g)}${toH(b)}`;
}

export function applyAppThemeToDom(
  id?: AppThemeId,
  surfaceOverride?: AppSurfaceMode,
  accentOverride?: string
) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const preset = getAppThemeMeta(id);
  const surface = surfaceOverride ? getAppSurfaceMeta(surfaceOverride) : null;
  const mode = surface ? surface.mode : preset.mode;

  root.dataset.appTheme = surface ? '' : preset.id;
  root.dataset.appSurface = surface ? surface.id : '';
  root.dataset.themeMode = mode;
  root.style.colorScheme = mode;

  // Apply custom or preset accent dynamically across ALL components
  const accent = accentOverride?.trim() || (surface ? preset.accent : '');
  if (accent && /^#[0-9a-fA-F]{3,6}$/.test(accent)) {
    const ink = computeAccentInk(accent);
    const hover = shiftHexBrightness(accent, mode === 'light' ? -18 : 16);
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-hover', hover);
    root.style.setProperty('--accent-soft', hexToRgba(accent, mode === 'light' ? 0.12 : 0.17));
    root.style.setProperty('--accent-ink', ink);
    root.style.setProperty('--glow', hexToRgba(accent, mode === 'light' ? 0.14 : 0.18));
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-hover');
    root.style.removeProperty('--accent-soft');
    root.style.removeProperty('--accent-ink');
    root.style.removeProperty('--glow');
  }

  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', surface ? surface.bg : preset.bg);
}
