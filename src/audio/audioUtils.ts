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
  isNarration?: boolean;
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

// Find globally optimal monotonic silence-valley split points inside a TTS waveform near cumulative
// speech-weight ratios using Dynamic Programming (Viterbi). Unlike greedy per-split search, DP prevents
// any boundary from jumping seconds early/late to steal a neighbor's pause and enforces realistic slice durations!
export function findSilenceSplitPoints(
  pcm: Float32Array,
  sampleRate: number,
  targetRatios: number[],
  windowRatio = 0.16
): number[] {
  const n = pcm.length;
  const K = targetRatios.length;
  if (n === 0 || K === 0) return [];

  const rClamped = targetRatios.map((r) => Math.max(0.01, Math.min(0.99, r)));
  // Ensure strictly non-decreasing targets
  for (let i = 1; i < K; i++) {
    if (rClamped[i] < rClamped[i - 1]) rClamped[i] = rClamped[i - 1];
  }

  const hop = Math.max(64, Math.round(sampleRate * 0.01)); // 10 ms frame hop
  const win = Math.max(hop * 2, Math.round(sampleRate * 0.06)); // 60 ms smoothed RMS window
  const numFrames = Math.max(1, Math.floor((n - win) / hop) + 1);
  if (numFrames <= K * 2 + 4) {
    return rClamped.map((r) => Math.round(r * n));
  }

  // Prefix sum of squares for O(n) exact smoothed RMS envelope
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const s = pcm[i];
    prefix[i + 1] = prefix[i] + s * s;
  }
  const rms = new Float32Array(numFrames);
  const sampleSorted = new Float32Array(Math.min(numFrames, 600));
  const sStep = numFrames / sampleSorted.length;
  for (let f = 0; f < numFrames; f++) {
    const a = f * hop;
    const b = Math.min(n, a + win);
    rms[f] = Math.sqrt((prefix[b] - prefix[a]) / Math.max(1, b - a));
  }
  for (let i = 0; i < sampleSorted.length; i++) {
    sampleSorted[i] = rms[Math.min(numFrames - 1, Math.floor(i * sStep))];
  }
  sampleSorted.sort();
  const floorRms = sampleSorted[Math.floor(sampleSorted.length * 0.08)] || 0;
  const speechRms = sampleSorted[Math.floor(sampleSorted.length * 0.78)] || 0;
  if (speechRms < 1e-4) {
    return rClamped.map((r) => Math.round(r * n));
  }

  // Collect sustained quiet pause valleys (contiguous frames below dynamic silence threshold)
  const silThresh = Math.max(0.008, floorRms + (speechRms - floorRms) * 0.16);
  const minRunFrames = 4; // >= 40 ms pause (filters out micro stop-consonants)
  interface Candidate {
    frame: number;
    sample: number;
    isValley: boolean;
    pauseBonus: number;
  }
  const valleys: Candidate[] = [];
  let f = 2; // Skip very start/end edges
  const fEnd = numFrames - 2;
  while (f < fEnd) {
    if (rms[f] <= silThresh) {
      const startF = f;
      let minR = rms[f];
      let minF = f;
      while (f < fEnd && rms[f] <= silThresh) {
        if (rms[f] < minR) {
          minR = rms[f];
          minF = f;
        }
        f++;
      }
      const runLen = f - startF;
      if (runLen >= minRunFrames) {
        // Blend valley midpoint (natural break) with quietest point
        const midF = (startF + f - 1) * 0.5;
        const chosenF = Math.round(midF * 0.7 + minF * 0.3);
        const durMs = (runLen * hop * 1000) / sampleRate;
        const depth = Math.max(0, Math.min(1, 1 - minR / Math.max(speechRms, 1e-4)));
        const durFactor = Math.min(1, durMs / 280);
        valleys.push({
          frame: chosenF,
          sample: Math.min(n - 1, chosenF * hop + Math.round(win * 0.5)),
          isValley: true,
          pauseBonus: (0.45 + 0.55 * durFactor) * depth * 2.4
        });
      }
    } else {
      f++;
    }
  }

  // Cap valley count to keep DP sub-5 ms even on very long 3-minute chapters
  let pruned = valleys;
  if (valleys.length > 220) {
    pruned = [...valleys]
      .sort((a, b) => b.pauseBonus - a.pauseBonus)
      .slice(0, 220)
      .sort((a, b) => a.frame - b.frame);
  }

  // Add proportional fallback candidates so DP never gets stuck if a region lacks a clear pause
  const fallback: Candidate[] = rClamped.map((r) => {
    const sample = Math.max(1, Math.min(n - 1, Math.round(r * n)));
    const frame = Math.max(1, Math.min(numFrames - 2, Math.floor(sample / hop)));
    return { frame, sample, isValley: false, pauseBonus: -1.6 };
  });

  const cands = [...pruned, ...fallback].sort((a, b) => a.sample - b.sample);
  // Deduplicate nearly identical candidate positions (< 25 ms apart), keeping stronger pauseBonus
  const minDedup = Math.round(sampleRate * 0.025);
  const uniq: Candidate[] = [];
  for (const c of cands) {
    const prev = uniq[uniq.length - 1];
    if (prev && c.sample - prev.sample < minDedup) {
      if (c.pauseBonus > prev.pauseBonus) uniq[uniq.length - 1] = c;
    } else {
      uniq.push(c);
    }
  }

  const M = uniq.length;
  if (M < K) {
    return rClamped.map((r) => Math.round(r * n));
  }

  const expectedPos = rClamped.map((r) => r * n);
  const expectedDur: number[] = [];
  for (let i = 0; i <= K; i++) {
    const lo = i === 0 ? 0 : expectedPos[i - 1];
    const hi = i === K ? n : expectedPos[i];
    expectedDur.push(Math.max(sampleRate * 0.12, hi - lo));
  }
  const avgSegDur = n / (K + 1);
  const sigmaPos = Math.max(
    sampleRate * 0.6,
    Math.min(Math.max(avgSegDur * 1.45, n * Math.min(0.12, windowRatio)), sampleRate * 4.5)
  );
  const minGapSamples = Math.max(
    Math.round(sampleRate * 0.08),
    Math.min(Math.round(sampleRate * 0.16), Math.round(Math.min(...expectedDur) * 0.35))
  );

  // DP tables: dp[i * M + j] = min cost to place split i at candidate j
  const INF = 1e18;
  const dp = new Float64Array(K * M);
  const back = new Int32Array(K * M);
  dp.fill(INF);
  back.fill(-1);

  const nodeCost = (i: number, j: number): number => {
    const dPos = (uniq[j].sample - expectedPos[i]) / sigmaPos;
    // Quadratic position prior + pause bonus (negative = good!)
    return 1.15 * dPos * dPos - uniq[j].pauseBonus;
  };
  const segCost = (actual: number, exp: number): number => {
    const err = (actual - exp) / Math.max(sampleRate * 0.45, exp);
    let c = 1.4 * err * err;
    if (actual < exp * 0.32) c += 2.6;
    if (actual > exp * 2.6) c += 2.0;
    return c;
  };

  for (let j = 0; j < M; j++) {
    const s = uniq[j].sample;
    if (s < minGapSamples || n - s < minGapSamples) continue;
    dp[j] = nodeCost(0, j) + segCost(s, expectedDur[0]);
  }

  for (let i = 1; i < K; i++) {
    const rowOff = i * M;
    const prevOff = (i - 1) * M;
    const expD = expectedDur[i];
    for (let j = i; j < M; j++) {
      const sj = uniq[j].sample;
      if (n - sj < minGapSamples) continue;
      let best = INF;
      let bestP = -1;
      for (let p = i - 1; p < j; p++) {
        const pv = dp[prevOff + p];
        if (pv >= INF * 0.5) continue;
        const actual = sj - uniq[p].sample;
        if (actual < minGapSamples) break; // uniq is ascending, so higher p yields even smaller gaps
        const c = pv + segCost(actual, expD);
        if (c < best) {
          best = c;
          bestP = p;
        }
      }
      if (bestP >= 0) {
        dp[rowOff + j] = best + nodeCost(i, j);
        back[rowOff + j] = bestP;
      }
    }
  }

  // Pick best final split including tail segment duration cost
  const lastOff = (K - 1) * M;
  const tailExp = expectedDur[K];
  let bestFinal = INF;
  let bestJ = -1;
  for (let j = K - 1; j < M; j++) {
    const pv = dp[lastOff + j];
    if (pv >= INF * 0.5) continue;
    const c = pv + segCost(n - uniq[j].sample, tailExp);
    if (c < bestFinal) {
      bestFinal = c;
      bestJ = j;
    }
  }

  if (bestJ < 0) {
    return rClamped.map((r) => Math.round(r * n));
  }

  const out = new Array<number>(K);
  let cur = bestJ;
  for (let i = K - 1; i >= 0; i--) {
    out[i] = uniq[cur].sample;
    cur = back[i * M + cur];
    if (i > 0 && cur < 0) return rClamped.map((r) => Math.round(r * n));
  }
  return out;
}

export function estimateSpeechWeight(text: string): number {
  const raw = (text || '').trim();
  if (!raw) return 4;
  // Strip non-spoken quotes, brackets, and markdown decorators
  const spoken = raw.replace(/[“”"'‘’*_`~\[\]()]/g, '').trim();
  if (!spoken) return 4;
  // Digits expand when spoken aloud ("124" -> "one hundred twenty four")
  const digitCount = (spoken.match(/\d/g) || []).length;
  const baseChars = Math.max(5, spoken.length - digitCount + digitCount * 2.2);
  // Add realistic pause weights for punctuation & dramatic pacing
  const ellipses = (raw.match(/…|\.{3,}/g) || []).length;
  const majorPauses = (raw.replace(/\.{3,}/g, '').match(/[.!?]+/g) || []).length;
  const midPauses = (raw.match(/[;—–:]/g) || []).length;
  const commas = (raw.match(/,/g) || []).length;
  let w = baseChars + ellipses * 15 + majorPauses * 11 + midPauses * 7 + commas * 4;
  // Short standalone shouts/exclamations carry extra trailing breath in Gemini TTS
  if (spoken.length <= 18) w += 5;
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
        prev.isNarration = segIsMergedNarr;
        prev.text = seg.text;
        prev.turns = [{ speakerId: segEff, mode: seg.mode, text: seg.text, isNarration: segIsMergedNarr }];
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
          prev.turns = [{ speakerId: prevEff, mode: prev.mode, text: prev.text, isNarration: prev.isNarration }];
        }
        if (segEff !== prevEff && !prev.secondarySpeakerId) {
          prev.secondarySpeakerId = segEff;
        }
        const lastTurn = prev.turns[prev.turns.length - 1];
        if (lastTurn && effSpk(lastTurn.speakerId) === segEff) {
          lastTurn.text = `${lastTurn.text}\n\n${seg.text}`;
          if (!segIsMergedNarr) lastTurn.isNarration = false;
        } else {
          prev.turns.push({ speakerId: segEff, mode: seg.mode, text: seg.text, isNarration: segIsMergedNarr });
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

// Context-aware expressive acting direction for Gemini Native AI TTS (zero extra API calls!).
// Narration stays locked to one steady storytelling style so voice timbre never shifts mid-scene
// from action words ("roared", "laughs", "Boom!", "Yuan Li").
export function modeToGeminiStyle(
  mode: TextSegment['mode'],
  text = '',
  _surrounding = '',
  isNarration = false,
  hasPersonaAnchor = false
): string {
  if (isNarration && mode !== 'w' && mode !== 'y' && mode !== 't') {
    return 'steady, consistent, natural literary narration';
  }
  // When a character already has a locked actingProfile / chapterEmotions anchor, keep normal dialogue ('d')
  // steady instead of flipping timbre on ad-hoc punctuation or keyword guesses between reloads!
  if (hasPersonaAnchor && mode === 'd') {
    return 'consistent natural spoken delivery';
  }
  if (mode === 'w') return 'whispering softly, hushed and intimate';
  if (mode === 'y') return 'shouting urgently with sharp energy';
  if (mode === 't') return 'quiet, intimate, reflective internal monologue';
  const sample = `${text}`.toLowerCase();

  if (/\b(ah+h*|aargh|argh|urgh|gah|agony|writhe in pain|unbearable)\b/.test(sample)) {
    return 'strained, breathless voice filled with pain and agony';
  }
  if (/\b(sob|sobs|sobbing|wept|weeping|tears|crying|cried)\b/.test(sample)) {
    return 'emotional, trembling voice holding back tears';
  }
  if (/\b(haha|hehe|kuku|keke|hoho|cackle)\b/i.test(sample)) {
    return 'mocking, theatrical laugh';
  }
  if (/\b(snarled|furious|enraged|roared|bellowed)\b/.test(sample) || /!{2,}/.test(text)) {
    return 'fierce, urgent, angry, high-intensity delivery';
  }
  if (/\b(panting|out of breath|exhausted|gasped|wheezed|breathless)\b/.test(sample)) {
    return 'exhausted, breathless, slightly strained voice';
  }
  if (/\b(ice[- ]cold|expressionless|hollow|coldly|indifferent|monotone)\b/.test(sample)) {
    return 'cold, detached, calm, restrained delivery';
  }
  return 'steady, natural, consistent literary delivery';
}

export interface GeminiMultiSpeakerPart {
  text: string;
  speechMetadata: { speaker: 'Speaker1' | 'Speaker2'; style?: string };
}

// Pick a guaranteed distinct fallback voice if two speakers in a 2-speaker Gemini call share the same voiceName.
export function pickDistinctGeminiVoice(primaryVoice: string, preferFemale = false): string {
  const norm = (primaryVoice || '').trim().toLowerCase();
  const candidates = preferFemale
    ? ['Despina', 'Kore', 'Aoede', 'Leda', 'Sulafat', 'Vindemiatrix', 'Gacrux', 'Pulcherrima']
    : ['Algenib', 'Orus', 'Fenrir', 'Charon', 'Iapetus', 'Umbriel', 'Alnilam', 'Schedar'];
  return candidates.find((v) => v.toLowerCase() !== norm) || (norm === 'puck' ? 'Charon' : 'Puck');
}

// Build Gemini 3.x multi-speaker parts with canonical `Speaker1`/`Speaker2` aliases and paragraph-level
// re-anchoring (<= ~900 chars per part, capped at 10 parts total) — keeps speaker identity rock-solid
// inside ONE single HTTP call (ZERO extra API calls!) without overloading multi-part TTS generation!
export function buildGeminiMultiSpeakerParts(
  turns: Array<{ speakerId: string; mode: TextSegment['mode']; text: string; isNarration?: boolean }>,
  primarySpeakerId: string,
  glossFn: (t: string) => string,
  styleFn: (turn: { speakerId: string; mode: TextSegment['mode']; text: string; isNarration?: boolean }) => string,
  includeStyle: boolean,
  maxPartChars = 900,
  maxParts = 10
): GeminiMultiSpeakerPart[] {
  const rawParts: GeminiMultiSpeakerPart[] = [];
  for (const t of turns) {
    const clean = glossFn(t.text || '').trim();
    if (!clean) continue;
    const speaker: 'Speaker1' | 'Speaker2' = t.speakerId === primarySpeakerId ? 'Speaker1' : 'Speaker2';
    const style = includeStyle ? styleFn(t) : undefined;
    const paras = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let buf = '';
    for (const para of paras) {
      if (buf && buf.length + para.length + 2 > maxPartChars) {
        rawParts.push({
          text: buf,
          speechMetadata: style ? { speaker, style } : { speaker }
        });
        buf = para;
      } else {
        buf = buf ? `${buf}\n\n${para}` : para;
      }
    }
    if (buf) {
      rawParts.push({
        text: buf,
        speechMetadata: style ? { speaker, style } : { speaker }
      });
    }
  }
  if (rawParts.length <= maxParts) return rawParts;

  // Fold smallest adjacent same-speaker pairs until total parts <= maxParts (never drops text!)
  const merged = rawParts.map((p) => ({ ...p, speechMetadata: { ...p.speechMetadata } }));
  while (merged.length > maxParts) {
    let bestIdx = -1;
    let bestLen = Infinity;
    for (let i = 0; i < merged.length - 1; i++) {
      if (merged[i].speechMetadata.speaker === merged[i + 1].speechMetadata.speaker) {
        const len = merged[i].text.length + merged[i + 1].text.length;
        if (len < bestLen) {
          bestLen = len;
          bestIdx = i;
        }
      }
    }
    if (bestIdx < 0) break;
    merged[bestIdx].text = `${merged[bestIdx].text}\n\n${merged[bestIdx + 1].text}`;
    merged.splice(bestIdx + 1, 1);
  }
  return merged;
}

// Build legacy Gemini 2.5 / 3.1 transcript with `Speaker1:`/`Speaker2:` prefixed on EVERY paragraph
// line so multi-paragraph speeches never collapse back to Speaker1 after a blank line!
export function buildGeminiLegacyTranscript(
  turns: Array<{ speakerId: string; mode: TextSegment['mode']; text: string; isNarration?: boolean }>,
  primarySpeakerId: string,
  glossFn: (t: string) => string
): string {
  const lines: string[] = [];
  for (const t of turns) {
    const clean = glossFn(t.text || '').trim();
    if (!clean) continue;
    const spk = t.speakerId === primarySpeakerId ? 'Speaker1' : 'Speaker2';
    for (const para of clean.split(/\n+/).map((p) => p.trim()).filter(Boolean)) {
      lines.push(`${spk}: ${para}`);
    }
  }
  return lines.join('\n');
}
