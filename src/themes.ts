import type { AppThemeId, ReaderTheme } from './types';

export interface AppThemeMeta {
  id: AppThemeId;
  name: string;
  tagline: string;
  mode: 'dark' | 'light';
  bg: string;
  surface: string;
  surface2: string;
  accent: string;
  accent2: string;
  text: string;
  readerTheme: ReaderTheme;
}

export const APP_THEMES: AppThemeMeta[] = [
  {
    id: 'obsidian',
    name: 'Obsidian',
    tagline: 'Sleek dark studio',
    mode: 'dark',
    bg: '#0E1014',
    surface: '#161920',
    surface2: '#1E232D',
    accent: '#F07178',
    accent2: '#60A5FA',
    text: '#F1F5F9',
    readerTheme: 'darkgrey'
  },
  {
    id: 'midnight',
    name: 'Midnight',
    tagline: 'Deep indigo night',
    mode: 'dark',
    bg: '#0B1020',
    surface: '#121A31',
    surface2: '#1B2645',
    accent: '#60A5FA',
    accent2: '#A78BFA',
    text: '#E6ECF5',
    readerTheme: 'custom'
  },
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    tagline: 'Soft mocha pastel',
    mode: 'dark',
    bg: '#1E1E2E',
    surface: '#26263A',
    surface2: '#313244',
    accent: '#CBA6F7',
    accent2: '#F5C2E7',
    text: '#CDD6F4',
    readerTheme: 'custom'
  },
  {
    id: 'nord',
    name: 'Nord',
    tagline: 'Calm arctic slate',
    mode: 'dark',
    bg: '#242933',
    surface: '#2E3440',
    surface2: '#3B4252',
    accent: '#88C0D0',
    accent2: '#81A1C1',
    text: '#ECEFF4',
    readerTheme: 'custom'
  },
  {
    id: 'forest',
    name: 'Forest',
    tagline: 'Quiet pine ink',
    mode: 'dark',
    bg: '#0E1612',
    surface: '#15201B',
    surface2: '#1E2D26',
    accent: '#52B788',
    accent2: '#95D5B2',
    text: '#E8F0EB',
    readerTheme: 'custom'
  },
  {
    id: 'sepia',
    name: 'Sepia',
    tagline: 'Warm parchment',
    mode: 'light',
    bg: '#F4EBD7',
    surface: '#FBF5E8',
    surface2: '#E9DCC0',
    accent: '#B45309',
    accent2: '#0F766E',
    text: '#2B2118',
    readerTheme: 'sepia'
  },
  {
    id: 'paper',
    name: 'Paper',
    tagline: 'Crisp daylight',
    mode: 'light',
    bg: '#F4F6FA',
    surface: '#FFFFFF',
    surface2: '#E9EEF6',
    accent: '#4F46E5',
    accent2: '#0EA5E9',
    text: '#0F172A',
    readerTheme: 'white'
  },
  {
    id: 'oled',
    name: 'OLED Black',
    tagline: 'True pitch black',
    mode: 'dark',
    bg: '#000000',
    surface: '#0C0C0F',
    surface2: '#16161B',
    accent: '#F472B6',
    accent2: '#38BDF8',
    text: '#F4F4F5',
    readerTheme: 'black'
  }
];

export function getAppThemeMeta(id?: AppThemeId): AppThemeMeta {
  return APP_THEMES.find((t) => t.id === id) || APP_THEMES[0];
}

export function applyAppThemeToDom(id?: AppThemeId) {
  if (typeof document === 'undefined') return;
  const meta = getAppThemeMeta(id);
  const root = document.documentElement;
  root.dataset.appTheme = meta.id;
  root.dataset.themeMode = meta.mode;
  root.style.colorScheme = meta.mode;
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', meta.bg);
}
