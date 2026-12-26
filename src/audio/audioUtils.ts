import type { CharacterRecord, TextSegment } from '../types';
import { detectContextualSfx, type SfxMatch, type SfxOptions } from './sfxEngine.ts';
import {
  GEMINI_VOICE_CATALOG,
  KOKORO_VOICE_CATALOG,
  PHONON_VOICE_CATALOG,
  type VoiceProfile
} from './voiceCatalog.ts';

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

// Smooth micro fade-in/out + hard clamp to prevent clicks, pops, or full-scale spikes between paragraphs
export function sanitizeAndFadePcm(samples: Float32Array, sampleRate = 24000): Float32Array {
  const len = samples.length;
  if (len === 0) return samples;
  const out = new Float32Array(len);
  const fadeIn = Math.min(len, Math.max(16, Math.round(sampleRate * 0.008)));   // 8 ms
  const fadeOut = Math.min(len, Math.max(24, Math.round(sampleRate * 0.014)));  // 14 ms
  for (let i = 0; i < len; i++) {
    let v = samples[i];
    if (!Number.isFinite(v)) v = 0;
    if (i < fadeIn) v *= i / fadeIn;
    else if (i >= len - fadeOut) v *= (len - 1 - i) / fadeOut;
    out[i] = v > 0.98 ? 0.98 : v < -0.98 ? -0.98 : v;
  }
  return out;
}

// Parse base64 audio returned by Gemini TTS (`audio/wav` with RIFF header + optional trailing chunks,
// OR raw `audio/L16;rate=24000`). Properly parsing ONLY the WAV `data` chunk completely eliminates
// the ear-splitting buzzing/static blast at the end of every Gemini TTS paragraph!
export function decodeGeminiAudioBase64(
  base64: string,
  mimeType = ''
): { pcm: Float32Array; sampleRate: number } | { compressedBytes: ArrayBuffer } {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const readFourCC = (off: number) =>
    off + 4 <= len
      ? String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3])
      : '';

  const lowerMime = (mimeType || '').toLowerCase();

  // Case 1: Full WAV container (`RIFF....WAVE`) — parse `fmt ` + `data` chunk ONLY (strips header & trailing metadata!)
  if (len >= 12 && readFourCC(0) === 'RIFF' && readFourCC(8) === 'WAVE') {
    let audioFormat = 1; // 1 = PCM, 3 = IEEE float
    let numChannels = 1;
    let sampleRate = 24000;
    let bitsPerSample = 16;
    let dataStart = -1;
    let dataSize = 0;

    let offset = 12;
    while (offset + 8 <= len) {
      const chunkId = readFourCC(offset);
      const chunkSize = view.getUint32(offset + 4, true);
      const payloadStart = offset + 8;
      const safeSize = Math.min(chunkSize, len - payloadStart);

      if (chunkId === 'fmt ' && safeSize >= 16) {
        audioFormat = view.getUint16(payloadStart, true);
        numChannels = Math.max(1, view.getUint16(payloadStart + 2, true));
        sampleRate = view.getUint32(payloadStart + 4, true) || 24000;
        bitsPerSample = view.getUint16(payloadStart + 14, true) || 16;
      } else if (chunkId === 'data') {
        dataStart = payloadStart;
        dataSize = safeSize;
        break;
      }
      // Chunks in RIFF are word-aligned (padded to even byte boundary)
      offset = payloadStart + chunkSize + (chunkSize & 1);
    }

    if (dataStart >= 0 && dataSize > 0) {
      const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
      const frameSize = bytesPerSample * numChannels;
      const frameCount = Math.floor(dataSize / frameSize);
      const out = new Float32Array(frameCount);

      if (audioFormat === 3 && bitsPerSample === 32) {
        for (let f = 0; f < frameCount; f++) {
          let sum = 0;
          const base = dataStart + f * frameSize;
          for (let ch = 0; ch < numChannels; ch++) sum += view.getFloat32(base + ch * 4, true);
          out[f] = sum / numChannels;
        }
      } else if (audioFormat === 1 && bitsPerSample === 16) {
        for (let f = 0; f < frameCount; f++) {
          let sum = 0;
          const base = dataStart + f * frameSize;
          for (let ch = 0; ch < numChannels; ch++) sum += view.getInt16(base + ch * 2, true) / 32768;
          out[f] = sum / numChannels;
        }
      } else {
        // Unsupported WAV encoding — let Web Audio decode it natively
        return { compressedBytes: bytes.buffer.slice(0) };
      }
      return { pcm: sanitizeAndFadePcm(out, sampleRate), sampleRate };
    }
    return { compressedBytes: bytes.buffer.slice(0) };
  }

  // Case 2: Non-PCM compressed container (MP3 / OGG / MP4 / WebM / FLAC)
  if (/(mpeg|mp3|ogg|opus|webm|mp4|aac|flac)/.test(lowerMime)) {
    return { compressedBytes: bytes.buffer.slice(0) };
  }

  // Case 3: Headerless raw Linear PCM (`audio/L16;rate=24000`)
  const rateMatch = lowerMime.match(/rate\s*=\s*(\d{4,6})/);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const alignedLen = len & ~1;
  const sampleCount = alignedLen / 2;
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return { pcm: sanitizeAndFadePcm(out, sampleRate), sampleRate };
}

// Legacy helper kept for compatibility — delegates cleanly to container-aware decoder
export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const res = decodeGeminiAudioBase64(base64);
  return 'pcm' in res ? res.pcm : new Float32Array(0);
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

export interface MergedTurn {
  speakerId: string;
  mode: TextSegment['mode'];
  text: string;
}

export interface EmbeddedGroupItem {
  kind: 'speech' | 'local_speech' | 'sfx';
  speakerId: string;
  mode: TextSegment['mode'];
  text: string;
  isBox?: boolean;
  isNarration?: boolean; // true for 1st-person MC prose (gets intimate close-mic EQ vs projected spoken dialogue!)
  segmentIndex: number;
  segmentId: string;
  sfxMatch?: SfxMatch;
}

export interface MergedPlaybackGroup {
  groupIndex: number;
  speakerId: string;
  secondarySpeakerId?: string; // Present when 2 speakers are packed into 1 Gemini multiSpeakerVoiceConfig call!
  turns?: MergedTurn[];
  embeddedItems?: EmbeddedGroupItem[]; // Present when smartSplice keeps SFX / FX modes inside 1 Gemini API call!
  mode: TextSegment['mode'];
  isNarration?: boolean; // true when a standalone chunk is 1st-person MC narration prose
  text: string;
  segmentIndices: number[]; // indices in chapterSegments
  subSegments: MergedSubSegment[];
  primarySegmentIndex: number;
  blockIndex: number;
  endBlockIndex: number;
}

export interface MergedPlaybackOptions {
  maxMultiTurns?: number;
  isolateSpeakerFn?: (speakerId: string) => boolean;
  isolateFxModes?: boolean; // false = keep thoughts/whispers batched to cut Gemini calls!
  narratorAliasId?: string | null; // merge 'N' into protagonist so 1st-person books cut Gemini calls in half!
  smartSplice?: boolean; // Keep SFX & FX modes inside ONE Gemini call, silence-splicing audio locally!
  overflowLocalSpeaker?: boolean; // Voice 3rd+ speaker interjections locally (Phonon/Kokoro) to stay in 1 Gemini call!
  hybridLocalNarrator?: boolean; // When Hybrid Mode is ON with smartSplice, voice 'N' locally inside the same group!
  includeSfx?: boolean; // false when user disabled SFX completely (even under smartSplice)
  kwangStyle?: SfxOptions['kwangStyle'];
}

// Find cleanest sustained silence-valley split points inside a TTS waveform near each cumulative char ratio.
// Uses a smoothed 80 ms energy window (matching Gemini `\n\n` paragraph breaks) instead of a tiny 15 ms dip
// so we never cut inside a consonant/comma and never splice boxes/SFX before dialogue finishes!
export function findSilenceSplitPoints(
  pcm: Float32Array,
  sampleRate: number,
  targetRatios: number[],
  windowRatio = 0.16
): number[] {
  const n = pcm.length;
  if (n === 0 || targetRatios.length === 0) return [];
  const stepLen = Math.max(64, Math.round(sampleRate * 0.015)); // 15 ms hop
  const winLen = Math.max(stepLen * 2, Math.round(sampleRate * 0.085)); // 85 ms sustained pause window!
  const minGap = Math.max(winLen * 2, Math.round(sampleRate * 0.16)); // At least 160 ms per slice
  const points: number[] = [];
  let prev = 0;

  for (let i = 0; i < targetRatios.length; i++) {
    const r = Math.max(0.02, Math.min(0.98, targetRatios[i]));
    const center = Math.round(r * n);
    const halfWin = Math.round(Math.max(sampleRate * 0.35, windowRatio * n));
    const lo = Math.max(prev + minGap, center - halfWin);
    const hi = Math.min(n - minGap, center + halfWin);
    if (lo >= hi) {
      const clamped = Math.max(prev + 1, Math.min(n - 1, center));
      points.push(clamped);
      prev = clamped;
      continue;
    }

    let bestPos = center;
    let bestScore = Infinity;
    for (let pos = lo; pos <= hi; pos += stepLen) {
      let sum = 0;
      const end = Math.min(n, pos + winLen);
      for (let k = pos; k < end; k++) {
        const s = pcm[k];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / Math.max(1, end - pos));
      // Strong bonus for true sustained paragraph silence vs tiny word gaps
      const distPenalty = (Math.abs(pos - center) / Math.max(1, halfWin)) * 0.015;
      const score = rms + distPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestPos = pos + Math.round((end - pos) / 2);
      }
    }
    points.push(bestPos);
    prev = bestPos;
  }
  return points;
}

export function estimateSpeechWeight(text: string): number {
  const s = (text || '').trim();
  if (!s) return 4;
  // Base spoken character count (words/syllables correlate well with length)
  let w = Math.max(8, s.length);
  // Add realistic pause equivalents for punctuation & dramatic pacing
  const majorPauses = (s.match(/[.!?…]+/g) || []).length;
  const minorPauses = (s.match(/[,;:—–-]+/g) || []).length;
  w += majorPauses * 10 + minorPauses * 4;
  // Short standalone shouts/ellipses carry extra silence/breath in Gemini TTS
  if (s.length <= 18) w += 6;
  return w;
}

export function alignSubSegmentsToPcmSilence(
  pcm: Float32Array,
  sampleRate: number,
  subSegments: MergedSubSegment[]
): MergedSubSegment[] {
  if (!subSegments || subSegments.length <= 1 || pcm.length < sampleRate * 0.4) {
    return subSegments;
  }
  const targetRatios = subSegments.slice(0, -1).map((s) => s.endRatio);
  const splits = findSilenceSplitPoints(pcm, sampleRate, targetRatios);
  if (splits.length !== subSegments.length - 1) return subSegments;
  const total = pcm.length || 1;
  return subSegments.map((s, idx) => {
    const startSample = idx === 0 ? 0 : splits[idx - 1];
    const endSample = idx === splits.length ? total : splits[idx];
    return {
      ...s,
      startRatio: startSample / total,
      endRatio: endSample / total
    };
  });
}

function computeSubSegments(indices: number[], segments: TextSegment[]): MergedSubSegment[] {
  if (indices.length === 0) return [];
  const weights = indices.map((i) => estimateSpeechWeight(segments[i]?.text || ''));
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
// When allowMultiSpeaker is true (Gemini TTS), packs up to 2 distinct speakers into one multiSpeakerVoiceConfig
// request — cutting API calls by 2x-3x while preserving line-by-line highlight tracking via subSegments!
export function buildMergedPlaybackGroups(
  segments: TextSegment[],
  enabled: boolean,
  maxChars = 420,
  allowMultiSpeaker = false,
  isolateSfx = false,
  options?: MergedPlaybackOptions
): MergedPlaybackGroup[] {
  const maxMultiTurns = options?.maxMultiTurns ?? 24;
  const isolateFxModes = options?.isolateFxModes !== false;
  const smartSplice = !!options?.smartSplice;
  const overflowLocalSpeaker = smartSplice && !!options?.overflowLocalSpeaker;
  const hybridLocalNarrator = smartSplice && !!options?.hybridLocalNarrator;
  const narratorAlias = options?.narratorAliasId || '';
  const resolveSegSpk = (seg: TextSegment) =>
    narratorAlias && seg.speakerId === 'N' && (!seg.isDialogue || seg.mode === 't')
      ? narratorAlias
      : seg.speakerId;
  const effSpk = (id: string) => id;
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

  const getSfxMatch = (idx: number): SfxMatch | null => {
    if (options?.includeSfx === false) return null;
    if (!isolateSfx && !smartSplice) return null;
    const prev = segments.slice(Math.max(0, idx - 2), idx).map((s) => s.text).join(' ');
    const next = segments.slice(idx + 1, Math.min(segments.length, idx + 3)).map((s) => s.text).join(' ');
    return detectContextualSfx(segments[idx].text, `${prev} ${next}`, { kwangStyle: options?.kwangStyle });
  };

  const isStandaloneSfx = (idx: number): boolean => !smartSplice && !!getSfxMatch(idx);

  const isIgnorableSeparator = (rawText: string): boolean => {
    const t = (rawText || '').trim();
    if (!t) return true;
    // Skip pure scene dividers / empty ellipsis quotes ("***", "---", "◇◇◇", "“…”") so Gemini never wastes API calls!
    return /^(\*{2,}|[-–—]{2,}|~{2,}|#{2,}|◇+|◆+|◈+|○+|●+|※+|…+|\.{2,}|[“"']\s*(?:…+|\.{2,})\s*[”"'])$/.test(t);
  };

  const isBracketBox = (s: TextSegment) =>
    s.speakerId === 'SYS' || /^[“"']?\[[\s\S]+\][”"']?$/.test((s.text || '').trim());
  const isSpecialFxMode = (m: TextSegment['mode']) => !smartSplice && isolateFxModes && (m === 't' || m === 'w');
  const isReverbSpeaker = (id: string) => !smartSplice && !!options?.isolateSpeakerFn?.(effSpk(id));

  const groups: MergedPlaybackGroup[] = [];
  let grpOverflowChars = 0;
  let grpOverflowStreak = 0;
  const MAX_OVERFLOW_CHARS = 480;
  const MAX_OVERFLOW_STREAK = 3;
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    if (isIgnorableSeparator(seg.text)) continue;
    const sfxHit = smartSplice ? getSfxMatch(idx) : null;
    const segEff = resolveSegSpk(seg);
    const segIsSfx = isStandaloneSfx(idx);
    const segIsBox = isBracketBox(seg);
    const segIsMergedNarr = !!narratorAlias && !seg.isDialogue && seg.speakerId === 'N';
    const segNeedsFx = segIsBox || isSpecialFxMode(seg.mode) || isReverbSpeaker(segEff);
    const prev = groups[groups.length - 1];
    const prevEff = prev ? effSpk(prev.speakerId) : '';
    const prevIsSfx = prev && prev.segmentIndices.length === 1 && isStandaloneSfx(prev.primarySegmentIndex);
    const prevIsBox = prev && isBracketBox(segments[prev.primarySegmentIndex]);
    const prevNeedsFx = prev && (prevIsBox || isSpecialFxMode(prev.mode) || isReverbSpeaker(prevEff));
    const sameSpeakerMode = prev && prevEff === segEff && prev.mode === seg.mode;
    const fits = prev && prev.text.length + seg.text.length + 2 <= maxChars;

    // Smart Splice: attach standalone SFX right onto the active Gemini chunk (ZERO extra API calls!)
    if (smartSplice && sfxHit && prev && prev.embeddedItems) {
      prev.embeddedItems.push({
        kind: 'sfx',
        speakerId: segEff,
        mode: seg.mode,
        text: seg.text,
        segmentIndex: idx,
        segmentId: seg.segmentId,
        sfxMatch: sfxHit
      });
      prev.segmentIndices.push(idx);
      prev.endBlockIndex = seg.blockIndex;
      continue;
    }

    // Smart Splice: attach same-speaker (any mode/box!) or up to 2 speakers into ONE Gemini call
    // with `\n\n` silence anchors so every slice still gets its exact individual FX locally!
    if (smartSplice && !sfxHit && prev && prev.embeddedItems && fits) {
      // If the active group started with a pure-SFX segment (prev.text === ''), promote this
      // speech segment to become the group's first speaker cleanly with NO leading `\n\n`!
      if (!prev.text) {
        prev.speakerId = segEff;
        prev.mode = seg.mode;
        prev.text = seg.text;
        prev.turns = [{ speakerId: segEff, mode: seg.mode, text: seg.text }];
        prev.embeddedItems.push({
          kind: 'speech',
          speakerId: segEff,
          mode: seg.mode,
          text: seg.text,
          isBox: segIsBox,
          isNarration: segIsMergedNarr,
          segmentIndex: idx,
          segmentId: seg.segmentId
        });
        prev.segmentIndices.push(idx);
        prev.endBlockIndex = seg.blockIndex;
        grpOverflowStreak = 0;
        continue;
      }
      // Hybrid Mode + Smart Splice: route pure 3rd-person 'N' lines to local TTS inside the active group
      // instead of disabling 2-speaker batching and shattering every box into separate API calls!
      if (hybridLocalNarrator && segEff === 'N' && prev.text) {
        prev.embeddedItems.push({
          kind: 'local_speech',
          speakerId: segEff,
          mode: seg.mode,
          text: seg.text,
          isBox: segIsBox,
          segmentIndex: idx,
          segmentId: seg.segmentId
        });
        prev.segmentIndices.push(idx);
        prev.endBlockIndex = seg.blockIndex;
        continue;
      }
      const speakers = new Set<string>([prevEff]);
      if (prev.secondarySpeakerId) speakers.add(effSpk(prev.secondarySpeakerId));
      const existingTurns = prev.turns || [{ speakerId: prevEff, mode: prev.mode, text: prev.text }];
      const lastExisting = existingTurns[existingTurns.length - 1];
      const addsNewTurn = !(lastExisting && effSpk(lastExisting.speakerId) === segEff);
      const withinTurnLimit = !addsNewTurn || existingTurns.length < maxMultiTurns;
      const canMergeSameSpk = speakers.size === 1 && speakers.has(segEff);
      const canMergeTwoSpk = allowMultiSpeaker && withinTurnLimit && (speakers.has(segEff) || speakers.size < 2);
      if (canMergeSameSpk || canMergeTwoSpk) {
        if (!prev.turns) {
          prev.turns = [{ speakerId: prevEff, mode: prev.mode, text: prev.text }];
        }
        if (segEff !== prevEff && !prev.secondarySpeakerId) {
          prev.secondarySpeakerId = segEff;
        }
        const lastTurn = prev.turns[prev.turns.length - 1];
        if (lastTurn && effSpk(lastTurn.speakerId) === segEff) {
          lastTurn.text = `${lastTurn.text}\n\n${seg.text}`;
        } else {
          prev.turns.push({ speakerId: segEff, mode: seg.mode, text: seg.text });
        }
        prev.embeddedItems.push({
          kind: 'speech',
          speakerId: segEff,
          mode: seg.mode,
          text: seg.text,
          isBox: segIsBox,
          isNarration: segIsMergedNarr,
          segmentIndex: idx,
          segmentId: seg.segmentId
        });
        prev.text = `${prev.text}\n\n${seg.text}`;
        prev.segmentIndices.push(idx);
        prev.endBlockIndex = seg.blockIndex;
        grpOverflowStreak = 0;
        continue;
      }
      // 3rd+ speaker interjection inside an active 2-speaker Gemini group:
      // route SHORT non-box interjections to local TTS (Phonon/Kokoro) so Gemini stays at 1 call.
      // NEVER demote boxed dialogue ([...]) or long speeches (>120 chars) like Yuan Li's monologues to local TTS!
      if (
        overflowLocalSpeaker &&
        allowMultiSpeaker &&
        speakers.size >= 2 &&
        !segIsBox &&
        seg.text.length <= 120 &&
        grpOverflowStreak < MAX_OVERFLOW_STREAK &&
        grpOverflowChars + seg.text.length <= MAX_OVERFLOW_CHARS
      ) {
        prev.embeddedItems.push({
          kind: 'local_speech',
          speakerId: segEff,
          mode: seg.mode,
          text: seg.text,
          isBox: segIsBox,
          segmentIndex: idx,
          segmentId: seg.segmentId
        });
        prev.segmentIndices.push(idx);
        prev.endBlockIndex = seg.blockIndex;
        grpOverflowChars += seg.text.length;
        grpOverflowStreak += 1;
        continue;
      }
    }

    // Never swallow a standalone SFX cue or mix boxed [...] dialogue with regular unboxed speech!
    if (!smartSplice && !segIsSfx && !prevIsSfx && segIsBox === prevIsBox && prev && fits && sameSpeakerMode && !prev.secondarySpeakerId) {
      prev.text = `${prev.text} ${seg.text}`;
      prev.segmentIndices.push(idx);
      prev.endBlockIndex = seg.blockIndex;
      if (prev.turns?.length) {
        const lastTurn = prev.turns[prev.turns.length - 1];
        if (effSpk(lastTurn.speakerId) === segEff && lastTurn.mode === seg.mode) {
          lastTurn.text = `${lastTurn.text} ${seg.text}`;
        } else {
          prev.turns.push({ speakerId: segEff, mode: seg.mode, text: seg.text });
        }
      }
      continue;
    }

    // Never pack thoughts ('t'), whispers ('w'), boxed ([...]/SYS), or reverb/deity speakers into a
    // dry Gemini multi-speaker group when smartSplice is OFF.
    if (!smartSplice && !segIsSfx && !prevIsSfx && !segNeedsFx && !prevNeedsFx && allowMultiSpeaker && prev && fits) {
      // Hybrid Mode + Smart Splice: route pure 3rd-person 'N' lines to local TTS inside the active group
      // instead of disabling 2-speaker batching and shattering every box into separate API calls!
      if (hybridLocalNarrator && segEff === 'N' && prev.text) {
        prev.embeddedItems.push({
          kind: 'local_speech',
          speakerId: segEff,
          mode: seg.mode,
          text: seg.text,
          isBox: segIsBox,
          segmentIndex: idx,
          segmentId: seg.segmentId
        });
        prev.segmentIndices.push(idx);
        prev.endBlockIndex = seg.blockIndex;
        continue;
      }
      const speakers = new Set<string>([prevEff]);
      if (prev.secondarySpeakerId) speakers.add(effSpk(prev.secondarySpeakerId));
      const existingTurns = prev.turns || [{ speakerId: prevEff, mode: prev.mode, text: prev.text }];
      const lastExisting = existingTurns[existingTurns.length - 1];
      const addsNewTurn = !(lastExisting && effSpk(lastExisting.speakerId) === segEff && lastExisting.mode === seg.mode);
      const withinTurnLimit = !addsNewTurn || existingTurns.length < maxMultiTurns;
      if (withinTurnLimit && (speakers.has(segEff) || speakers.size < 2)) {
        if (!prev.turns) {
          prev.turns = [{ speakerId: prevEff, mode: prev.mode, text: prev.text }];
        }
        if (segEff !== prevEff && !prev.secondarySpeakerId) {
          prev.secondarySpeakerId = segEff;
        }
        const lastTurn = prev.turns[prev.turns.length - 1];
        if (lastTurn && effSpk(lastTurn.speakerId) === segEff && lastTurn.mode === seg.mode) {
          lastTurn.text = `${lastTurn.text} ${seg.text}`;
        } else {
          prev.turns.push({ speakerId: segEff, mode: seg.mode, text: seg.text });
        }
        prev.text = `${prev.text} ${seg.text}`;
        prev.segmentIndices.push(idx);
        prev.endBlockIndex = seg.blockIndex;
        continue;
      }
    }

    const firstEmbedded: EmbeddedGroupItem[] | undefined = smartSplice
      ? [
          sfxHit
            ? { kind: 'sfx', speakerId: segEff, mode: seg.mode, text: seg.text, segmentIndex: idx, segmentId: seg.segmentId, sfxMatch: sfxHit }
            : { kind: 'speech', speakerId: segEff, mode: seg.mode, text: seg.text, isBox: segIsBox, isNarration: segIsMergedNarr, segmentIndex: idx, segmentId: seg.segmentId }
        ]
      : undefined;

    grpOverflowChars = 0;
    grpOverflowStreak = 0;
    groups.push({
      groupIndex: groups.length,
      speakerId: segEff,
      mode: seg.mode,
      isNarration: segIsMergedNarr,
      text: sfxHit ? '' : seg.text,
      embeddedItems: firstEmbedded,
      segmentIndices: [idx],
      subSegments: [],
      primarySegmentIndex: idx,
      blockIndex: seg.blockIndex,
      endBlockIndex: seg.blockIndex
    });
  }
  for (const g of groups) {
    g.subSegments = computeSubSegments(g.segmentIndices, segments);
  }
  return groups;
}

// Remap a group rebuilt from a mid-chapter tail slice back to original chapter segment indices.
// Ensures Smart Splice embeddedItems, subSegments, segmentIndices, and primarySegmentIndex all
// preserve global indices so playback never jumps back to segment 0!
export function remapRebuiltTailGroup(
  group: MergedPlaybackGroup,
  tailIndices: number[],
  segments: Pick<TextSegment, 'segmentId'>[]
): MergedPlaybackGroup {
  const origIndices = group.segmentIndices.map((localIdx) => tailIndices[localIdx] ?? localIdx);
  const origSubs = group.subSegments.map((s) => {
    const origIdx = tailIndices[s.segmentIndex] ?? s.segmentIndex;
    return {
      ...s,
      segmentIndex: origIdx,
      segmentId: segments[origIdx]?.segmentId || s.segmentId
    };
  });
  const origEmbedded = group.embeddedItems?.map((it) => {
    const origIdx = tailIndices[it.segmentIndex] ?? it.segmentIndex;
    return {
      ...it,
      segmentIndex: origIdx,
      segmentId: segments[origIdx]?.segmentId || it.segmentId
    };
  });
  return {
    ...group,
    segmentIndices: origIndices,
    subSegments: origSubs,
    embeddedItems: origEmbedded,
    primarySegmentIndex: tailIndices[group.primarySegmentIndex] ?? origIndices[0] ?? 0
  };
}

// Context-aware expressive acting direction for Gemini Native AI TTS (zero extra API calls!)
export function modeToGeminiStyle(
  mode: TextSegment['mode'],
  text = '',
  surrounding = ''
): string {
  const sample = `${text}`.toLowerCase();
  const ctx = `${text} ${surrounding}`.toLowerCase();

  if (/\b(ah+h*|aargh|argh|urgh|gah|agony|writhe in pain|unbearable)\b/.test(sample) || /writhe in pain|screamed in pain|excruciating/i.test(ctx)) {
    return mode === 'w' ? 'strained, trembling whisper of intense pain' : 'strained, breathless voice filled with pain and agony';
  }
  if (/\b(sob|sobs|sobbing|wept|weeping|tears|crying|cried)\b/.test(ctx) && mode !== 'y') {
    return 'emotional, trembling voice holding back tears';
  }
  if (/\b(cackle|evil laugh|laughed madly|burst into laughter|chuckle|grin)\b/.test(ctx) && /\b(haha|hehe|kuku|keke|hoho|laugh)/i.test(sample)) {
    return 'mocking, theatrical, chilling laugh';
  }
  if (/\b(snarled|furious|enraged|rage|roared|bellowed)\b/.test(ctx) || /!{2,}/.test(text)) {
    return 'fierce, urgent, angry, high-intensity delivery';
  }
  if (/\b(panting|out of breath|exhausted|gasped|wheezed|breathless)\b/.test(ctx)) {
    return 'exhausted, breathless, slightly strained voice';
  }
  if (/\b(ice[- ]cold|expressionless|hollow|coldly|indifferent|monotone)\b/.test(ctx)) {
    return 'cold, detached, calm, restrained delivery';
  }
  if (mode === 'w') return 'whispering softly, hushed and intimate';
  if (mode === 'y') return 'shouting urgently with sharp energy';
  if (mode === 't') return 'quiet, intimate, reflective internal monologue';
  return 'expressive, natural literary narration with clear emotional pacing';
}
