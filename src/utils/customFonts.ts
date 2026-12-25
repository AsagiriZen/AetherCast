// Dynamic custom font (.woff2 / .ttf / .otf) loader backed by IndexedDB + FontFace API
import { db } from '../db';
import type { CustomFontRecord } from '../types';

const loadedFamilies = new Set<string>();

export async function registerCustomFontRecord(rec: CustomFontRecord): Promise<boolean> {
  if (typeof FontFace === 'undefined' || !rec.data) return false;
  if (loadedFamilies.has(rec.family)) return true;
  try {
    const face = new FontFace(rec.family, rec.data);
    const loaded = await face.load();
    document.fonts.add(loaded);
    loadedFamilies.add(rec.family);
    return true;
  } catch {
    return false;
  }
}

export async function loadAllCustomFonts(): Promise<CustomFontRecord[]> {
  try {
    const all = await db.customFonts.toArray();
    for (const rec of all) {
      await registerCustomFontRecord(rec);
    }
    return all;
  } catch {
    return [];
  }
}

export async function importCustomFontFile(file: File): Promise<CustomFontRecord> {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const format = ext === 'woff2' ? 'woff2' : ext === 'woff' ? 'woff' : ext === 'otf' ? 'opentype' : 'truetype';
  const family = file.name
    .replace(/\.(woff2?|ttf|otf)$/i, '')
    .replace(/[^A-Za-z0-9\s_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40) || `CustomFont_${Date.now()}`;
  const data = await file.arrayBuffer();
  const rec: CustomFontRecord = {
    id: `font_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    family,
    format,
    data,
    sizeBytes: file.size,
    createdAt: Date.now()
  };
  await registerCustomFontRecord(rec);
  await db.customFonts.put(rec);
  return rec;
}
