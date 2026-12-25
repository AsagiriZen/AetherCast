import type { CharacterRecord, TextSegment } from '../types';
import { detectContextualSfx } from './sfxEngine';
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

export interface MergedPlaybackGroup {
  groupIndex: number;
  speakerId: string;
  secondarySpeakerId?: string; // Present when 2 speakers are packed into 1 Gemini multiSpeakerVoiceConfig call!
  turns?: MergedTurn[];
  mode: TextSegment['mode'];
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

  const isStandaloneSfx = (idx: number): boolean => {
    if (!isolateSfx) return false;
    const prev = segments.slice(Math.max(0, idx - 2), idx).map((s) => s.text).join(' ');
    const next = segments.slice(idx + 1, Math.min(segments.length, idx + 3)).map((s) => s.text).join(' ');
    return !!detectContextualSfx(segments[idx].text, `${prev} ${next}`);
  };

  const isIgnorableSeparator = (rawText: string): boolean => {
    const t = (rawText || '').trim();
    if (!t) return true;
    // Skip pure scene dividers / empty ellipsis quotes ("***", "---", "◇◇◇", "“…”") so Gemini never wastes API calls!
    return /^(\*{2,}|[-–—]{2,}|~{2,}|#{2,}|◇+|◆+|◈+|○+|●+|※+|…+|\.{2,}|[“"']\s*(?:…+|\.{2,})\s*[”"'])$/.test(t);
  };

  const isBracketBox = (s: TextSegment) =>
    s.speakerId === 'SYS' || /^[“"']?\[[\s\S]+\][”"']?$/.test((s.text || '').trim());
  const isSpecialFxMode = (m: TextSegment['mode']) => m === 't' || m === 'w';
  const isReverbSpeaker = (id: string) => !!options?.isolateSpeakerFn?.(id);

  const groups: MergedPlaybackGroup[] = [];
  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];
    if (isIgnorableSeparator(seg.text)) continue;
    const segIsSfx = isStandaloneSfx(idx);
    const segIsBox = isBracketBox(seg);
    const segNeedsFx = segIsBox || isSpecialFxMode(seg.mode) || isReverbSpeaker(seg.speakerId);
    const prev = groups[groups.length - 1];
    const prevIsSfx = prev && prev.segmentIndices.length === 1 && isStandaloneSfx(prev.primarySegmentIndex);
    const prevIsBox = prev && isBracketBox(segments[prev.primarySegmentIndex]);
    const prevNeedsFx = prev && (prevIsBox || isSpecialFxMode(prev.mode) || isReverbSpeaker(prev.speakerId));
    const sameSpeakerMode = prev && prev.speakerId === seg.speakerId && prev.mode === seg.mode;
    const fits = prev && prev.text.length + seg.text.length + 1 <= maxChars;

    // Never swallow a standalone SFX cue or mix boxed [...] dialogue with regular unboxed speech!
    if (!segIsSfx && !prevIsSfx && segIsBox === prevIsBox && prev && fits && sameSpeakerMode && !prev.secondarySpeakerId) {
      prev.text = `${prev.text} ${seg.text}`;
      prev.segmentIndices.push(idx);
      prev.endBlockIndex = seg.blockIndex;
      if (prev.turns?.length) {
        const lastTurn = prev.turns[prev.turns.length - 1];
        if (lastTurn.speakerId === seg.speakerId && lastTurn.mode === seg.mode) {
          lastTurn.text = `${lastTurn.text} ${seg.text}`;
        } else {
          prev.turns.push({ speakerId: seg.speakerId, mode: seg.mode, text: seg.text });
        }
      }
      continue;
    }

    // Never pack thoughts ('t'), whispers ('w'), boxed ([...]/SYS), or reverb/deity speakers into a
    // dry Gemini multi-speaker group — otherwise Web Audio & offline FX baking lose their distinct FX!
    if (!segIsSfx && !prevIsSfx && !segNeedsFx && !prevNeedsFx && allowMultiSpeaker && prev && fits) {
      const speakers = new Set<string>([prev.speakerId]);
      if (prev.secondarySpeakerId) speakers.add(prev.secondarySpeakerId);
      const existingTurns = prev.turns || [{ speakerId: prev.speakerId, mode: prev.mode, text: prev.text }];
      const lastExisting = existingTurns[existingTurns.length - 1];
      const addsNewTurn = !(lastExisting && lastExisting.speakerId === seg.speakerId && lastExisting.mode === seg.mode);
      const withinTurnLimit = !addsNewTurn || existingTurns.length < maxMultiTurns;
      if (withinTurnLimit && (speakers.has(seg.speakerId) || speakers.size < 2)) {
        if (!prev.turns) {
          prev.turns = [{ speakerId: prev.speakerId, mode: prev.mode, text: prev.text }];
        }
        if (seg.speakerId !== prev.speakerId && !prev.secondarySpeakerId) {
          prev.secondarySpeakerId = seg.speakerId;
        }
        const lastTurn = prev.turns[prev.turns.length - 1];
        if (lastTurn && lastTurn.speakerId === seg.speakerId && lastTurn.mode === seg.mode) {
          lastTurn.text = `${lastTurn.text} ${seg.text}`;
        } else {
          prev.turns.push({ speakerId: seg.speakerId, mode: seg.mode, text: seg.text });
        }
        prev.text = `${prev.text} ${seg.text}`;
        prev.segmentIndices.push(idx);
        prev.endBlockIndex = seg.blockIndex;
        continue;
      }
    }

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
  for (const g of groups) {
    g.subSegments = computeSubSegments(g.segmentIndices, segments);
  }
  return groups;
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
