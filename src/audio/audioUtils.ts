import type { CharacterRecord, TextSegment } from '../types';
import {
  GEMINI_VOICE_CATALOG,
  KOKORO_VOICE_CATALOG,
  PHONON_VOICE_CATALOG,
  type VoiceProfile
} from './voiceCatalog';

export interface VoiceOption {
  id: string;
  gender: 'M' | 'F' | 'U';
  tone: string;
  age?: VoiceProfile['age'];
  accent?: VoiceProfile['accent'];
  description?: string;
}

export const GEMINI_VOICE_POOL: VoiceOption[] = GEMINI_VOICE_CATALOG.map((v) => ({
  id: v.id,
  gender: v.gender,
  tone: v.tone,
  age: v.age,
  accent: v.accent,
  description: v.description
}));

// Full 26 English US/UK catalog presets for Gradium Phonon 31M (live catalog merges once worker loads)
export const PHONON_DEFAULT_VOICES: VoiceOption[] = PHONON_VOICE_CATALOG.map((v) => ({
  id: v.id,
  gender: v.gender,
  tone: v.tone,
  age: v.age,
  accent: v.accent,
  description: v.description
}));

// Full 28 English voices for Kokoro-82M
export const KOKORO_DEFAULT_VOICES: VoiceOption[] = KOKORO_VOICE_CATALOG.map((v) => ({
  id: v.id,
  gender: v.gender,
  tone: v.tone,
  age: v.age,
  accent: v.accent,
  description: v.description
}));

export function rankBrowserVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const score = (v: SpeechSynthesisVoice) => {
    const n = v.name.toLowerCase();
    let s = /^en/i.test(v.lang) ? 50 : 0;
    if (n.includes('natural') || n.includes('neural')) s += 40;
    else if (n.includes('google')) s += 30;
    else if (n.includes('enhanced') || n.includes('premium') || n.includes('samantha') || n.includes('daniel')) s += 25;
    return s;
  };
  return [...voices].sort((a, b) => score(b) - score(a));
}

function scoreAutoVoice(
  v: VoiceProfile,
  char: CharacterRecord,
  usageCount: number
): number {
  let s = 0;
  const g = char.traits?.gender || 'U';
  const a = char.traits?.age || 'adult';
  if (g !== 'U') s += v.gender === g ? 35 : -50;
  if (v.age === a) s += 16;
  else if (a === 'child' && v.age === 'young') s += 8;
  else if (a === 'young' && v.age === 'adult') s += 4;
  else if (a === 'elder' && (v.pitchBand === 'very-low' || v.pitchBand === 'low')) s += 8;
  else if ((a === 'child' && v.age === 'elder') || (a === 'elder' && v.age === 'child')) s -= 25;

  const desc = (char.voiceDescription || '').toLowerCase();
  if (desc) {
    for (const tag of v.tags) {
      if (desc.includes(tag)) s += 7;
    }
  }
  s += (v.quality || 3) * 1.2;
  // Strong penalty so every character gets a unique voice whenever possible
  s -= usageCount * 42;
  return s;
}

export function autoAssignVoices(
  characters: CharacterRecord[],
  rankedVoices: SpeechSynthesisVoice[],
  narratorVoiceId: string,
  phononCatalog: string[] = []
): CharacterRecord[] {
  const pool = rankedVoices.filter((v) => v.voiceURI !== narratorVoiceId);
  const fPool = pool.filter((v) => /female|aria|jenny|sonia|samantha|victoria|zira|karen|ava|emma|libby|olivia/i.test(v.name));
  const mPool = pool.filter((v) => /male|guy|ryan|daniel|alex|david|christopher|george|andrew|brian|eric/i.test(v.name));
  const usage = new Map<string, number>();
  const gUsage = new Map<string, number>();
  const pUsage = new Map<string, number>();
  const kUsage = new Map<string, number>();

  // Account for already-assigned voices so newly discovered characters pick unused voices first
  for (const c of characters) {
    if (c.voiceId) usage.set(c.voiceId, (usage.get(c.voiceId) || 0) + 1);
    if (c.geminiVoice) gUsage.set(c.geminiVoice, (gUsage.get(c.geminiVoice) || 0) + 1);
    if (c.phononVoice) pUsage.set(c.phononVoice, (pUsage.get(c.phononVoice) || 0) + 1);
    if (c.kokoroVoice) kUsage.set(c.kokoroVoice, (kUsage.get(c.kokoroVoice) || 0) + 1);
  }

  const pSource: VoiceProfile[] =
    phononCatalog.length > 0
      ? phononCatalog.map((id) => {
          const preset = PHONON_VOICE_CATALOG.find((p) => p.id.toLowerCase() === id.toLowerCase());
          return (
            preset || {
              id,
              gender: 'U',
              age: 'adult',
              pitchBand: 'mid',
              accent: 'neutral',
              tone: 'Catalog',
              description: id,
              tags: []
            }
          );
        })
      : PHONON_VOICE_CATALOG;

  const pitchSpread = [1.0, 0.94, 1.06, 0.89, 1.11, 0.97, 1.03];
  const speedSpread = [1.0, 0.96, 1.04, 0.93, 1.07];

  // Prioritize main characters (higher lineCount) so they claim the highest-fit unique voices first
  const orderedIndices = characters
    .map((c, idx) => ({ idx, lines: c.lineCount || 0, locked: c.isUserLocked ? 1 : 0 }))
    .sort((a, b) => b.locked - a.locked || b.lines - a.lines);

  const result = characters.map((c) => ({ ...c }));

  for (const { idx } of orderedIndices) {
    const c = result[idx];
    let voiceId = c.voiceId;
    let pitch = c.pitch || 1.0;
    let speed = c.speed || 1.0;

    if (!(c.isUserLocked && voiceId) && !voiceId && pool.length > 0) {
      let cand =
        c.traits?.gender === 'F' && fPool.length
          ? fPool
          : c.traits?.gender === 'M' && mPool.length
            ? mPool
            : pool;
      cand = [...cand].sort((a, b) => (usage.get(a.voiceURI) || 0) - (usage.get(b.voiceURI) || 0));
      const chosen = cand[0];
      const cnt = usage.get(chosen.voiceURI) || 0;
      usage.set(chosen.voiceURI, cnt + 1);
      voiceId = chosen.voiceURI;
      if (cnt > 0 && pitch === 1.0) {
        pitch = pitchSpread[cnt % pitchSpread.length];
        speed = speedSpread[cnt % speedSpread.length];
      }
    }

    let geminiVoice = c.geminiVoice;
    if (!geminiVoice) {
      const best = [...GEMINI_VOICE_CATALOG].sort(
        (a, b) => scoreAutoVoice(b, c, gUsage.get(b.id) || 0) - scoreAutoVoice(a, c, gUsage.get(a.id) || 0)
      )[0];
      const cnt = gUsage.get(best.id) || 0;
      gUsage.set(best.id, cnt + 1);
      geminiVoice = best.id;
      if (cnt > 0 && pitch === 1.0 && !c.isUserLocked) {
        pitch = pitchSpread[cnt % pitchSpread.length];
      }
    }

    let phononVoice = c.phononVoice;
    if (!phononVoice) {
      const best = [...pSource].sort(
        (a, b) => scoreAutoVoice(b, c, pUsage.get(b.id) || 0) - scoreAutoVoice(a, c, pUsage.get(a.id) || 0)
      )[0];
      pUsage.set(best.id, (pUsage.get(best.id) || 0) + 1);
      phononVoice = best.id;
    }

    let kokoroVoice = c.kokoroVoice;
    if (!kokoroVoice) {
      const best = [...KOKORO_VOICE_CATALOG].sort(
        (a, b) => scoreAutoVoice(b, c, kUsage.get(b.id) || 0) - scoreAutoVoice(a, c, kUsage.get(a.id) || 0)
      )[0];
      kUsage.set(best.id, (kUsage.get(best.id) || 0) + 1);
      kokoroVoice = best.id;
    }

    result[idx] = { ...c, voiceId, geminiVoice, phononVoice, kokoroVoice, pitch, speed };
  }

  return result;
}

// Convert base64 16-bit signed mono PCM (Gemini TTS) directly to Float32Array
export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  const sampleCount = Math.floor(len / 2);
  const out = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

// Encode Float32Array mono PCM into a playable WAV Blob (for OPFS stitched chapter cache)
export function encodeFloat32ToWavBlob(chunks: Float32Array[], sampleRate = 24000): Blob {
  const totalSamples = chunks.reduce((sum, c) => sum + c.length, 0);
  const byteLength = totalSamples * 2;
  const buf = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, byteLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buf], { type: 'audio/wav' });
}

export interface MergedSubSegment {
  segmentIndex: number;
  segmentId: string;
  startRatio: number; // 0..1 proportional char offset inside group.text
  endRatio: number;   // 0..1
}

export interface MergedPlaybackGroup {
  groupIndex: number;
  speakerId: string;
  mode: TextSegment['mode'];
  text: string;
  segmentIndices: number[]; // indices in chapterSegments
  subSegments: MergedSubSegment[];
  primarySegmentIndex: number;
  blockIndex: number;
  endBlockIndex: number;
}

function computeSubSegments(indices: number[], segments: TextSegment[]): MergedSubSegment[] {
  if (indices.length === 0) return [];
  const weights = indices.map((i) => Math.max(8, (segments[i]?.text || '').trim().length));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return indices.map((segIdx, k) => {
    const startRatio = cursor / total;
    cursor += weights[k];
    const endRatio = k === indices.length - 1 ? 1 : cursor / total;
    return {
      segmentIndex: segIdx,
      segmentId: segments[segIdx]?.segmentId || '',
      startRatio,
      endRatio
    };
  });
}

// Merge consecutive segments spoken by the same speaker + mode (up to maxChars) to minimize API calls & switch lag.
// Sub-segment ratios preserve line-by-line highlight tracking inside merged blocks!
export function buildMergedPlaybackGroups(
  segments: TextSegment[],
  enabled: boolean,
  maxChars = 420
): MergedPlaybackGroup[] {
  if (!enabled) {
    return segments.map((s, idx) => ({
      groupIndex: idx,
      speakerId: s.speakerId,
      mode: s.mode,
      text: s.text,
      segmentIndices: [idx],
      subSegments: [{ segmentIndex: idx, segmentId: s.segmentId, startRatio: 0, endRatio: 1 }],
      primarySegmentIndex: idx,
      blockIndex: s.blockIndex,
      endBlockIndex: s.blockIndex
    }));
  }

  const groups: MergedPlaybackGroup[] = [];
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    const prev = groups[groups.length - 1];
    if (
      prev &&
      prev.speakerId === seg.speakerId &&
      prev.mode === seg.mode &&
      prev.text.length + seg.text.length + 1 <= maxChars
    ) {
      prev.text = `${prev.text} ${seg.text}`;
      prev.segmentIndices.push(idx);
      prev.endBlockIndex = seg.blockIndex;
    } else {
      groups.push({
        groupIndex: groups.length,
        speakerId: seg.speakerId,
        mode: seg.mode,
        text: seg.text,
        segmentIndices: [idx],
        subSegments: [],
        primarySegmentIndex: idx,
        blockIndex: seg.blockIndex,
        endBlockIndex: seg.blockIndex
      });
    }
  }
  for (const g of groups) {
    g.subSegments = computeSubSegments(g.segmentIndices, segments);
  }
  return groups;
}

export function modeToGeminiStyle(mode: TextSegment['mode']): string {
  if (mode === 'w') return 'whispering softly and quietly';
  if (mode === 'y') return 'shouting urgently with high energy';
  if (mode === 't') return 'calm, soft internal monologue';
  return 'natural literary narration';
}
