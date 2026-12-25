// Per-book Pronunciation Dictionary (Glossary) applied strictly before TTS synthesis.
// Displayed EPUB text is never modified.
import type { GlossaryEntry } from '../types';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function applyGlossaryToText(text: string, entries: GlossaryEntry[] | undefined): string {
  if (!text || !entries || entries.length === 0) return text;
  let out = text;
  for (const e of entries) {
    if (!e.enabled || !e.pattern.trim()) continue;
    try {
      const re = e.isRegex
        ? new RegExp(e.pattern, 'gi')
        : new RegExp(`(?<![A-Za-z])${escapeRe(e.pattern.trim())}(?![A-Za-z])`, 'gi');
      out = out.replace(re, e.replacement);
    } catch {
      // Ignore malformed user regex
    }
  }
  return out;
}

export const RTOC_DEFAULT_GLOSSARY: Array<Omit<GlossaryEntry, 'id' | 'bookId'>> = [
  { pattern: 'Seo Eun-hyun', replacement: 'Suh Oon-hyun', enabled: true },
  { pattern: 'Buk Hyang-hwa', replacement: 'Book Hyang-hwa', enabled: true },
  { pattern: 'Cheongmun Ryeong', replacement: 'Chung-moon Ryung', enabled: true },
  { pattern: 'Kim Young-hoon', replacement: 'Kim Yung-hoon', enabled: true },
  { pattern: 'Jeon Myeong-hoon', replacement: 'Jun Myung-hoon', enabled: true },
  { pattern: 'Seo Hweol', replacement: 'Suh Hwul', enabled: true },
  { pattern: 'Seo Ran', replacement: 'Suh Ran', enabled: true },
  { pattern: 'Yuan Li', replacement: 'Yoo-ahn Lee', enabled: true },
  { pattern: 'Qi', replacement: 'Chee', enabled: true },
  { pattern: 'Dao', replacement: 'Dow', enabled: true },
  { pattern: 'Daoist', replacement: 'Dow-ist', enabled: true },
  { pattern: 'Dantian', replacement: 'Dahn-tyen', enabled: true },
  { pattern: 'Hyung', replacement: 'Hyung', enabled: false }
];
