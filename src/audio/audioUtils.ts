import type { CharacterRecord, TextSegment } from '../types';

export interface VoiceOption {
  id: string;
  gender: 'M' | 'F' | 'U';
  tone: string;
}

export const GEMINI_VOICE_POOL: VoiceOption[] = [
  { id: 'Charon', gender: 'M', tone: 'Informative / Narrator' },
  { id: 'Kore', gender: 'F', tone: 'Firm' },
  { id: 'Aoede', gender: 'F', tone: 'Breezy' },
  { id: 'Leda', gender: 'F', tone: 'Youthful' },
  { id: 'Zephyr', gender: 'F', tone: 'Bright' },
  { id: 'Autonoe', gender: 'F', tone: 'Warm' },
  { id: 'Callirrhoe', gender: 'F', tone: 'Easy-going' },
  { id: 'Puck', gender: 'M', tone: 'Upbeat' },
  { id: 'Fenrir', gender: 'M', tone: 'Excitable' },
  { id: 'Orus', gender: 'M', tone: 'Firm / System' },
  { id: 'Enceladus', gender: 'M', tone: 'Breathy' },
  { id: 'Iapetus', gender: 'M', tone: 'Clear' },
  { id: 'Umbriel', gender: 'M', tone: 'Deep' },
  { id: 'Algenib', gender: 'M', tone: 'Gravelly' },
  { id: 'Algieba', gender: 'M', tone: 'Smooth' },
  { id: 'Despina', gender: 'F', tone: 'Smooth' },
  { id: 'Erinome', gender: 'F', tone: 'Clear' },
  { id: 'Gacrux', gender: 'F', tone: 'Mature' },
  { id: 'Pulcherrima', gender: 'F', tone: 'Forward' },
  { id: 'Rasalgethi', gender: 'M', tone: 'Composed' },
  { id: 'Sadachbia', gender: 'M', tone: 'Lively' },
  { id: 'Sadaltager', gender: 'M', tone: 'Knowledgeable' },
  { id: 'Schedar', gender: 'M', tone: 'Even' },
  { id: 'Sulafat', gender: 'F', tone: 'Warm' },
  { id: 'Vindemiatrix', gender: 'F', tone: 'Gentle' },
  { id: 'Achernar', gender: 'F', tone: 'Soft' },
  { id: 'Achird', gender: 'M', tone: 'Friendly' },
  { id: 'Alnilam', gender: 'M', tone: 'Firm' },
  { id: 'Laomedeia', gender: 'F', tone: 'Upbeat' },
  { id: 'Zubenelgenubi', gender: 'M', tone: 'Casual' }
];

// Default English catalog presets for Gradium Phonon 31M (live catalog replaces once worker loads)
export const PHONON_DEFAULT_VOICES: VoiceOption[] = [
  { id: 'Hugh', gender: 'M', tone: 'Warm Narrator' },
  { id: 'Harper', gender: 'F', tone: 'Clear & Expressive' },
  { id: 'Freya', gender: 'F', tone: 'Smooth' },
  { id: 'Miles', gender: 'M', tone: 'Crisp' },
  { id: 'Zoey', gender: 'F', tone: 'Bright' },
  { id: 'Easton', gender: 'M', tone: 'Calm' },
  { id: 'Delia', gender: 'F', tone: 'Gentle' }
];

export const KOKORO_DEFAULT_VOICES: VoiceOption[] = [
  { id: 'am_michael', gender: 'M', tone: 'American Male (Narrator)' },
  { id: 'af_heart', gender: 'F', tone: 'American Female (Warm)' },
  { id: 'af_bella', gender: 'F', tone: 'American Female (Clear)' },
  { id: 'af_nicole', gender: 'F', tone: 'American Female (Soft)' },
  { id: 'am_adam', gender: 'M', tone: 'American Male (Deep)' },
  { id: 'am_fenrir', gender: 'M', tone: 'American Male (Bold)' },
  { id: 'bf_emma', gender: 'F', tone: 'British Female' },
  { id: 'bm_george', gender: 'M', tone: 'British Male' },
  { id: 'bm_lewis', gender: 'M', tone: 'British Male (Rich)' }
];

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

export function autoAssignVoices(
  characters: CharacterRecord[],
  rankedVoices: SpeechSynthesisVoice[],
  narratorVoiceId: string,
  phononCatalog: string[] = []
): CharacterRecord[] {
  const pool = rankedVoices.filter((v) => v.voiceURI !== narratorVoiceId);
  const fPool = pool.filter((v) => /female|aria|jenny|sonia|samantha|victoria|zira|karen/i.test(v.name));
  const mPool = pool.filter((v) => /male|guy|ryan|daniel|alex|david|christopher/i.test(v.name));
  const usage = new Map<string, number>();
  const gUsage = new Map<string, number>();
  const pUsage = new Map<string, number>();
  const kUsage = new Map<string, number>();

  const pSource: VoiceOption[] =
    phononCatalog.length > 0
      ? phononCatalog.map((id) => {
          const preset = PHONON_DEFAULT_VOICES.find((p) => p.id.toLowerCase() === id.toLowerCase());
          return preset || { id, gender: 'U', tone: 'Catalog' };
        })
      : PHONON_DEFAULT_VOICES;

  return characters.map((c) => {
    let voiceId = c.voiceId;
    let pitch = c.pitch || 1.0;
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
      if (cnt > 0) pitch = cnt % 2 === 1 ? 1.07 : 0.93;
    }

    let geminiVoice = c.geminiVoice;
    if (!geminiVoice) {
      const gCand = GEMINI_VOICE_POOL.filter(
        (g) => !c.traits?.gender || c.traits.gender === 'U' || g.gender === c.traits.gender
      );
      const list = gCand.length ? gCand : GEMINI_VOICE_POOL;
      const chosen = [...list].sort((a, b) => (gUsage.get(a.id) || 0) - (gUsage.get(b.id) || 0))[0];
      gUsage.set(chosen.id, (gUsage.get(chosen.id) || 0) + 1);
      geminiVoice = chosen.id;
    }

    let phononVoice = c.phononVoice;
    if (!phononVoice) {
      const pCand = pSource.filter(
        (p) => !c.traits?.gender || c.traits.gender === 'U' || p.gender === 'U' || p.gender === c.traits.gender
      );
      const list = pCand.length ? pCand : pSource;
      const chosen = [...list].sort((a, b) => (pUsage.get(a.id) || 0) - (pUsage.get(b.id) || 0))[0];
      pUsage.set(chosen.id, (pUsage.get(chosen.id) || 0) + 1);
      phononVoice = chosen.id;
    }

    let kokoroVoice = c.kokoroVoice;
    if (!kokoroVoice) {
      const kCand = KOKORO_DEFAULT_VOICES.filter(
        (k) => !c.traits?.gender || c.traits.gender === 'U' || k.gender === c.traits.gender
      );
      const list = kCand.length ? kCand : KOKORO_DEFAULT_VOICES;
      const chosen = [...list].sort((a, b) => (kUsage.get(a.id) || 0) - (kUsage.get(b.id) || 0))[0];
      kUsage.set(chosen.id, (kUsage.get(chosen.id) || 0) + 1);
      kokoroVoice = chosen.id;
    }

    return { ...c, voiceId, geminiVoice, phononVoice, kokoroVoice, pitch, speed: c.speed || 1.0 };
  });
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

export interface MergedPlaybackGroup {
  groupIndex: number;
  speakerId: string;
  mode: TextSegment['mode'];
  text: string;
  segmentIndices: number[]; // indices in chapterSegments
  primarySegmentIndex: number;
  blockIndex: number;
  endBlockIndex: number;
}

// Merge consecutive segments spoken by the same speaker + mode (up to maxChars) to minimize API calls & switch lag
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
        primarySegmentIndex: idx,
        blockIndex: seg.blockIndex,
        endBlockIndex: seg.blockIndex
      });
    }
  }
  return groups;
}

export function modeToGeminiStyle(mode: TextSegment['mode']): string {
  if (mode === 'w') return 'whispering softly and quietly';
  if (mode === 'y') return 'shouting urgently with high energy';
  if (mode === 't') return 'calm, soft internal monologue';
  return 'natural literary narration';
}
