// Persistent AudioContext + Rolling Lookahead Prefetch Buffer + Phonon 31M + Kokoro-82M Worker + Gemini 3.8 Flash TTS
// Eliminates character-switch delays by keeping ONE AudioContext alive and prefetching 2–3 upcoming groups ahead.
import type {
  AiSettings,
  AudioTimestamp,
  CharacterRecord,
  GeminiDiagInfo,
  GlossaryEntry,
  ModelEntry,
  TextSegment,
  TtsEngineId,
  VoiceSettings,
  WorkerModelStatus
} from '../types';
import {
  buildGeminiTtsCandidateList,
  supportsSpeechMetadata
} from '../ai/geminiModels';
import {
  buildMergedPlaybackGroups,
  decodeGeminiAudioBase64,
  encodeFloat32ToWavBlob,
  modeToGeminiStyle,
  sanitizeAndFadePcm,
  type MergedPlaybackGroup
} from './audioUtils';
import { PHONON_VOICE_IDS, PHONON_VOICE_REPO_BASE } from './voiceCatalog';
import { detectContextualSfx, detectInlineSfx, renderRealSfxPcm } from './sfxEngine';
import { AmbientSoundscapeEngine, type ResolvedAmbient } from './ambientEngine';
import { applyGlossaryToText } from './glossary';
import {
  isGeminiKeyReady,
  markGeminiKeyCooldown,
  parseGeminiKeyList,
  recordGeminiTtsCall
} from './geminiUsage';
import {
  evictOldChapterAudio,
  loadChapterAudioFromOpfs,
  saveChapterAudioToOpfs
} from '../db';

export interface SpeakerVoiceInfo {
  name: string;
  voiceId: string;
  geminiVoice: string;
  phononVoice: string;
  kokoroVoice: string;
  pitch: number;
  speed: number;
  badgeColor: string;
}

export interface TtsCallbacks {
  onSegmentChange: (segmentIndex: number, segmentId: string) => void;
  onChapterComplete: () => void;
  onPlayingChange: (playing: boolean) => void;
  onBufferingChange: (buffering: boolean) => void;
  onModelStatus: (status: WorkerModelStatus) => void;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onActiveTtsModel?: (modelId: string) => void;
  onGeminiDiag?: (info: GeminiDiagInfo) => void;
  onSleepTimerEnd?: () => void;
}

interface SynthesizedAudio {
  pcm: Float32Array;
  sampleRate: number;
  modelLabel?: string;
}

interface ScheduledMeta {
  groupIdx: number;
  segmentIndex: number;
  segmentId: string;
  subSegments: MergedPlaybackGroup['subSegments'];
  modelLabel?: string;
  startAt: number;
  endAt: number;
}

function createSilentWavUrl(): string {
  // Valid 0.5s 8kHz mono PCM WAV containing all-zero samples (completely silent, keeps OS media session alive)
  const sampleRate = 8000;
  const numSamples = 4000;
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export class FullCastAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbSamples: { sampleRate: number; data: Float32Array } | null = null;
  private reverbBuffer: AudioBuffer | null = null;
  private ambient = new AmbientSoundscapeEngine();
  private chapterEnvironment: ResolvedAmbient = 'none';
  private sleepTimerId: number | null = null;
  private sleepFadeIntervalId: number | null = null;
  private sleepStopAtChapterEnd = false;
  private geminiSessionCalls = 0;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private scheduledQueue: ScheduledMeta[] = [];
  private timers: number[] = [];

  // Silent <audio loop> keep-alive keeps Web Audio & Media Session active when tab is hidden / screen locked
  private keepAliveEl: HTMLAudioElement | null = null;
  private keepAliveUrl: string | null = null;

  private playing = false;
  private runToken = 0;
  private pumping = false;
  private currentBookId = '';
  private currentChapterIndex = 0;
  private groups: MergedPlaybackGroup[] = [];
  private segments: TextSegment[] = [];
  private currentGroupIdx = 0;
  private nextGroupToSchedule = 0;
  private lastEmittedSegIdx = -1;
  private lastEmittedModelLabel = '';
  private chapterFinishedScheduling = false;
  private prefetchCache = new Map<number, Promise<SynthesizedAudio | null>>();
  private stitchedChunks: Float32Array[] = [];
  private stitchedTimestamps: AudioTimestamp[] = [];
  private stitchedSampleRate = 24000;
  private stitchedSamples = 0;
  private onVisibilityHandler: (() => void) | null = null;
  private webSpeechKeepAliveTimer: number | null = null;
  private highlightSyncTimer: number | null = null;

  // Serialize & pace Gemini TTS requests so free-tier RPM/RPD caps stretch far without HTTP 429 bursts,
  // with abortable sleeps + fetch timeouts so Pause/Jump NEVER deadlocks behind a stalled request!
  private geminiQueue: Promise<void> = Promise.resolve();
  private lastGeminiCallAt = 0;
  private geminiAbort: AbortController | null = null;
  private geminiCancelSleep: (() => void) | null = null;
  // Track multi-speaker support per model (so one model rejecting it never disables others)
  private geminiMultiSpeakerSupport = new Map<string, boolean>();
  private geminiKeyIdx = 0;
  private lastGeminiKeyUsed = '';
  private lastGeminiError = '';
  private geminiKeyLastCall = new Map<string, number>();
  // Bounded in-session audio cache so pausing, rewinding, or re-tapping a line costs ZERO extra API calls!
  private geminiChunkCache = new Map<string, SynthesizedAudio>();

  // Dedicated Kokoro worker (lazy)
  private kokoroWorker: Worker | null = null;
  private workerReqSeq = 1;
  private workerPending = new Map<
    number,
    {
      resolve: (val: SynthesizedAudio) => void;
      reject: (err: Error) => void;
      onGenerating?: () => void;
    }
  >();

  // Phonon 31M instance (runs inside phonon-tts's own internal Web Worker, lazy)
  private phononInstance: any = null;
  private phononLoading: Promise<any> | null = null;
  private phononVoiceUrls = new Map<string, string>();
  private phononRegisteredVoices = new Set<string>();
  private phononVoiceLoads = new Map<string, Promise<string | undefined>>();
  private lastMissingConfigToastAt = 0;
  public phononVoices: string[] = [];

  // Cached offline HTMLAudioElement playback
  private cachedAudioEl: HTMLAudioElement | null = null;
  private cachedAudioUrl: string | null = null;
  private cachedSyncTimer: number | null = null;

  // Fallback Web Speech tracking
  private usingWebSpeech = false;
  private webSpeechErrorStreak = 0;
  private callbacks: TtsCallbacks;

  private config: {
    voiceSettings: VoiceSettings;
    aiSettings: AiSettings;
    geminiTtsPool: ModelEntry[];
    availableVoices: SpeechSynthesisVoice[];
    characters: CharacterRecord[];
    glossary?: GlossaryEntry[];
  };

  constructor(
    callbacks: TtsCallbacks,
    initialConfig: FullCastAudioEngine['config']
  ) {
    this.callbacks = callbacks;
    this.config = initialConfig;

    // Resync AudioContext & active highlight when tab returns to foreground
    if (typeof document !== 'undefined') {
      this.onVisibilityHandler = () => {
        if (!this.playing) return;
        if (document.visibilityState === 'visible') {
          if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
          }
          if (this.cachedAudioEl && this.cachedAudioEl.paused) {
            this.cachedAudioEl.play().catch(() => {});
          } else if (!this.cachedAudioEl && this.keepAliveEl && this.keepAliveEl.paused) {
            this.keepAliveEl.play().catch(() => {});
          }
          this.syncActiveSegmentToClock();
        }
      };
      document.addEventListener('visibilitychange', this.onVisibilityHandler);
    }
  }

  private startKeepAlive() {
    if (typeof document === 'undefined') return;
    if (!this.keepAliveUrl) {
      this.keepAliveUrl = createSilentWavUrl();
    }
    if (!this.keepAliveEl) {
      const el = new Audio(this.keepAliveUrl);
      el.loop = true;
      el.setAttribute('playsinline', '');
      el.preload = 'auto';
      // Keep non-zero volume on all-zero silent PCM so iOS/Android keep audio session alive
      el.volume = 1.0;
      this.keepAliveEl = el;
    }
    if (this.keepAliveEl.paused) {
      this.keepAliveEl.play().catch(() => {});
    }
  }

  private stopKeepAlive() {
    if (this.keepAliveEl && !this.keepAliveEl.paused) {
      try {
        this.keepAliveEl.pause();
      } catch {
        // Ignore
      }
    }
  }

  private startHighlightTimer() {
    if (this.highlightSyncTimer !== null) return;
    this.highlightSyncTimer = window.setInterval(() => {
      if (!this.playing || this.usingWebSpeech || this.cachedAudioEl) return;
      this.syncActiveSegmentToClock();
    }, 180);
  }

  private stopHighlightTimer() {
    if (this.highlightSyncTimer !== null) {
      clearInterval(this.highlightSyncTimer);
      this.highlightSyncTimer = null;
    }
  }

  private syncActiveSegmentToClock() {
    if (!this.ctx || !this.scheduledQueue.length) return;
    const now = this.ctx.currentTime;
    const active =
      this.scheduledQueue.find((m) => m.startAt <= now && now <= m.endAt) ||
      this.scheduledQueue.find((m) => m.endAt >= now);
    if (!active) return;

    let targetSegIdx = active.segmentIndex;
    let targetSegId = active.segmentId;
    if (active.subSegments && active.subSegments.length > 1 && active.endAt > active.startAt) {
      const progress = Math.max(0, Math.min(1, (now - active.startAt) / (active.endAt - active.startAt)));
      const sub =
        active.subSegments.find((s) => progress >= s.startRatio && progress <= s.endRatio) ||
        active.subSegments[active.subSegments.length - 1];
      if (sub) {
        targetSegIdx = sub.segmentIndex;
        targetSegId = sub.segmentId;
      }
    }

    if (active.modelLabel && active.modelLabel !== this.lastEmittedModelLabel) {
      this.lastEmittedModelLabel = active.modelLabel;
      this.callbacks.onActiveTtsModel?.(active.modelLabel);
    }

    if (targetSegIdx !== this.lastEmittedSegIdx) {
      this.lastEmittedSegIdx = targetSegIdx;
      this.currentGroupIdx = active.groupIdx;
      this.callbacks.onSegmentChange(targetSegIdx, targetSegId);
    }
  }

  public updateConfig(next: FullCastAudioEngine['config']) {
    this.config = next;
    this.syncAmbient();
  }

  public clearChunkCache() {
    this.geminiChunkCache.clear();
  }

  public setChapterEnvironment(env: ResolvedAmbient) {
    this.chapterEnvironment = env || 'none';
    this.syncAmbient();
  }

  private resolveTargetAmbient(): ResolvedAmbient {
    const vs = this.config.voiceSettings;
    if (!vs.ambientEnabled) return 'none';
    const mode = vs.ambientMode || 'auto';
    return mode === 'auto' ? this.chapterEnvironment : mode;
  }

  public syncAmbient() {
    if (!this.playing) {
      this.ambient.stop();
      return;
    }
    const target = this.resolveTargetAmbient();
    if (target === 'none') {
      this.ambient.stop();
      return;
    }
    const ctx = this.getAudioContext();
    this.ambient.setTarget(ctx, target, this.config.voiceSettings.ambientVolume ?? 0.14, this.masterGain || ctx.destination);
  }

  public previewAmbient(env: ResolvedAmbient, volume: number) {
    if (env === 'none') {
      this.ambient.stop();
      return;
    }
    const ctx = this.getAudioContext();
    this.ambient.setTarget(ctx, env, volume, this.masterGain || ctx.destination);
  }

  // Live speed update without restarting synthesis!
  public setLiveGlobalRate(rate: number) {
    const clamped = Math.max(0.5, Math.min(2.0, rate || 1.0));
    if (this.cachedAudioEl) {
      this.cachedAudioEl.playbackRate = clamped;
    }
    for (const src of this.activeSources) {
      try {
        src.playbackRate.value = clamped;
      } catch {
        // Ignore
      }
    }
  }

  // Sleep timer with smooth 5-second master fade-out
  public setSleepTimer(mode: number | 'chapter' | null) {
    if (this.sleepTimerId !== null) {
      clearTimeout(this.sleepTimerId);
      this.sleepTimerId = null;
    }
    if (this.sleepFadeIntervalId !== null) {
      clearInterval(this.sleepFadeIntervalId);
      this.sleepFadeIntervalId = null;
    }
    this.sleepStopAtChapterEnd = false;
    if (mode === null) return;
    if (mode === 'chapter') {
      this.sleepStopAtChapterEnd = true;
      return;
    }
    const totalMs = Math.max(5000, mode * 60 * 1000);
    const fadeDelay = Math.max(0, totalMs - 5000);
    this.sleepTimerId = window.setTimeout(() => {
      if (!this.playing) return;
      if (this.masterGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
        this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 4.8);
      }
      if (this.cachedAudioEl) {
        const startVol = this.cachedAudioEl.volume;
        const steps = 10;
        let k = 0;
        if (this.sleepFadeIntervalId !== null) clearInterval(this.sleepFadeIntervalId);
        this.sleepFadeIntervalId = window.setInterval(() => {
          k++;
          if (this.cachedAudioEl) this.cachedAudioEl.volume = Math.max(0, startVol * (1 - k / steps));
          if (k >= steps && this.sleepFadeIntervalId !== null) {
            clearInterval(this.sleepFadeIntervalId);
            this.sleepFadeIntervalId = null;
          }
        }, 450);
      }
      this.sleepTimerId = window.setTimeout(() => {
        this.sleepTimerId = null;
        if (this.sleepFadeIntervalId !== null) {
          clearInterval(this.sleepFadeIntervalId);
          this.sleepFadeIntervalId = null;
        }
        if (this.cachedAudioEl) this.cachedAudioEl.volume = 1.0;
        this.stop(false, false);
        this.callbacks.onSleepTimerEnd?.();
      }, 5000);
    }, fadeDelay);
  }

  private getReverbBuffer(ctx: BaseAudioContext): AudioBuffer {
    if (ctx === this.ctx && this.reverbBuffer && this.reverbBuffer.sampleRate === ctx.sampleRate) {
      return this.reverbBuffer;
    }
    const dur = 0.85;
    const len = Math.floor(ctx.sampleRate * dur);
    if (!this.reverbSamples || this.reverbSamples.sampleRate !== ctx.sampleRate || this.reverbSamples.data.length !== len) {
      const data = new Float32Array(len);
      // Deterministic pseudo-random impulse tail for smooth, natural hall reverb across browsers
      let seed = 0x13579bdf;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed / 0xffffffff) * 2 - 1;
      };
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 2.5);
        data[i] = nextRand() * env * 0.52;
      }
      this.reverbSamples = { sampleRate: ctx.sampleRate, data };
    }
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    buf.getChannelData(0).set(this.reverbSamples.data);
    if (ctx === this.ctx) this.reverbBuffer = buf;
    return buf;
  }

  private getFxKind(fx?: { mode: TextSegment['mode']; speakerId: string; isBox?: boolean }): 'reverb' | 'thought' | 'whisper' | 'none' {
    if (!fx) return 'none';
    if (fx.isBox || this.isOtherworldlySpeaker(fx.speakerId)) return 'reverb';
    if (fx.mode === 't') return 'thought';
    if (fx.mode === 'w') return 'whisper';
    return 'none';
  }

  private connectAcousticFx(
    ctx: BaseAudioContext,
    src: AudioNode,
    dest: AudioNode,
    kind: 'reverb' | 'thought' | 'whisper' | 'none',
    fxScale: number
  ): AudioNode[] {
    if (kind === 'reverb') {
      // Boxed ([...], SYS) dialogue & ancient / celestial / beast / spirit entities: unmistakable hall reverb
      const dry = ctx.createGain();
      dry.gain.value = Math.max(0.42, 1 - 0.16 * fxScale);
      const conv = ctx.createConvolver();
      conv.buffer = this.getReverbBuffer(ctx);
      const wet = ctx.createGain();
      wet.gain.value = Math.min(0.9, 0.34 * fxScale);
      src.connect(dry);
      dry.connect(dest);
      src.connect(conv);
      conv.connect(wet);
      wet.connect(dest);
      return [dry, conv, wet];
    }
    if (kind === 'thought') {
      // Internal thought / telepathy: airy band-limit + intimate slapback echo + soft head-space reverb tail
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 180;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      const dry = ctx.createGain();
      dry.gain.value = Math.max(0.5, 1 - 0.16 * fxScale);
      const delay = ctx.createDelay(0.35);
      delay.delayTime.value = 0.125;
      const echoWet = ctx.createGain();
      echoWet.gain.value = Math.min(0.65, 0.22 * fxScale);
      const conv = ctx.createConvolver();
      conv.buffer = this.getReverbBuffer(ctx);
      const revWet = ctx.createGain();
      revWet.gain.value = Math.min(0.5, 0.18 * fxScale);
      src.connect(hp);
      hp.connect(lp);
      lp.connect(dry);
      dry.connect(dest);
      lp.connect(delay);
      delay.connect(echoWet);
      echoWet.connect(dest);
      lp.connect(conv);
      conv.connect(revWet);
      revWet.connect(dest);
      return [hp, lp, dry, delay, echoWet, conv, revWet];
    }
    if (kind === 'whisper') {
      // Whisper: slightly softer presence
      const wg = ctx.createGain();
      wg.gain.value = Math.max(0.42, Math.min(1.0, 1 - 0.26 * fxScale));
      src.connect(wg);
      wg.connect(dest);
      return [wg];
    }
    src.connect(dest);
    return [];
  }

  // Render exact acoustic FX into a PCM buffer via OfflineAudioContext so stitched OPFS WAVs
  // (and exported .wav files) keep box/deity hall reverb, thought echo, and whisper gain!
  private async bakeAcousticFxOffline(
    pcm: Float32Array,
    sampleRate: number,
    fx?: { mode: TextSegment['mode']; speakerId: string; isBox?: boolean }
  ): Promise<Float32Array> {
    const fxScale = Math.max(0, Math.min(2.0, this.config.voiceSettings.modeFxIntensity ?? 1.0));
    const fxOn = this.config.voiceSettings.modeFxEnabled !== false && fxScale > 0;
    const kind = fxOn ? this.getFxKind(fx) : 'none';
    if (kind === 'none' || pcm.length === 0) return pcm;

    const OAC =
      typeof window !== 'undefined'
        ? (window.OfflineAudioContext || (window as any).webkitOfflineAudioContext)
        : undefined;
    if (!OAC) return pcm;

    try {
      const sr = Math.max(8000, Math.round(sampleRate || 24000));
      const cleanPcm = sanitizeAndFadePcm(pcm, sr);
      const tailSec = kind === 'reverb' ? 0.72 : kind === 'thought' ? 0.45 : 0;
      const outLen = Math.max(1, cleanPcm.length + Math.round(tailSec * sr));
      const offCtx: OfflineAudioContext = new OAC(1, outLen, sr);

      const buf = offCtx.createBuffer(1, cleanPcm.length, sr);
      buf.getChannelData(0).set(cleanPcm);
      const src = offCtx.createBufferSource();
      src.buffer = buf;

      // Reuse shared FX graph with offline buffer (reverbBuffer sampleRate checked inside getReverbBuffer)
      this.connectAcousticFx(offCtx, src, offCtx.destination, kind, fxScale);
      src.start(0);

      const rendered = await offCtx.startRendering();
      const out = new Float32Array(rendered.getChannelData(0));
      // Gentle 20 ms fade at the end of reverb/echo tail to avoid clicks
      const fadeSamples = Math.min(out.length, Math.round(0.02 * sr));
      for (let i = 0; i < fadeSamples; i++) {
        out[out.length - 1 - i] *= i / Math.max(1, fadeSamples);
      }
      return out;
    } catch {
      return pcm;
    }
  }

  private getAudioContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AC({ sampleRate: 24000 });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);
      this.reverbBuffer = null;
      this.nextStartTime = 0;
      this.ctx.onstatechange = () => {
        if (this.playing && this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      };
    }
    if (!this.masterGain) {
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private isOtherworldlySpeaker(speakerId: string): boolean {
    return /ghost_spirit|devil_fiend|heavenly_venerable|underworld|yeong_seung|black_dragon|great_mountain|nether_crossing_ship|future_king|blood_yin|vast_cold|azure_tiger|golden_shaking|three_tailed|obsidian|salt_sea|radiance|silver_basket|golden_divine/i.test(speakerId || '');
  }

  // Exact persistent timeline cursor scheduler with optional per-mode acoustic FX
  private schedulePCM(
    ctx: AudioContext,
    float32Pcm: Float32Array,
    sampleRate: number,
    gapSec = 0.08,
    playbackRate = 1.0,
    detuneCents = 0,
    fx?: { mode: TextSegment['mode']; speakerId: string; isBox?: boolean }
  ): { node: AudioBufferSourceNode; startAt: number; endAt: number } {
    const cleanPcm = sanitizeAndFadePcm(float32Pcm, sampleRate);
    const buffer = ctx.createBuffer(1, Math.max(1, cleanPcm.length), sampleRate);
    buffer.getChannelData(0).set(cleanPcm);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = Math.max(0.5, Math.min(2.0, playbackRate));
    if (detuneCents !== 0 && 'detune' in src) {
      src.detune.value = Math.max(-350, Math.min(250, detuneCents));
    }

    const dest = this.masterGain || ctx.destination;
    const fxScale = Math.max(0, Math.min(2.0, this.config.voiceSettings.modeFxIntensity ?? 1.0));
    const fxOn = this.config.voiceSettings.modeFxEnabled !== false && fxScale > 0;
    const kind = fxOn ? this.getFxKind(fx) : 'none';
    const extraNodes = this.connectAcousticFx(ctx, src, dest, kind, fxScale);

    const origOnEnded = src.onended;
    src.addEventListener('ended', () => {
      for (const n of extraNodes) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    });
    void origOnEnded;

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    src.start(startAt);

    const detuneRate = detuneCents !== 0 ? Math.pow(2, detuneCents / 1200) : 1.0;
    const effectiveDuration = buffer.duration / (src.playbackRate.value * detuneRate);
    this.nextStartTime = startAt + effectiveDuration + gapSec;
    return { node: src, startAt, endAt: startAt + effectiveDuration };
  }

  public getSpeakerInfo(speakerId: string): SpeakerVoiceInfo {
    const vs = this.config.voiceSettings;
    if (speakerId === 'N') {
      return {
        name: 'Narrator',
        voiceId: vs.narratorVoiceId,
        geminiVoice: vs.narratorGeminiVoice || 'Charon',
        phononVoice: vs.narratorPhononVoice || 'Hugh',
        kokoroVoice: vs.narratorKokoroVoice || 'am_michael',
        pitch: 1.0,
        speed: 1.0,
        badgeColor: 'bg-slate-600'
      };
    }
    if (speakerId === 'SYS') {
      return {
        name: 'System',
        voiceId: '',
        geminiVoice: 'Orus',
        phononVoice: 'Miles',
        kokoroVoice: 'am_adam',
        pitch: 0.88,
        speed: 1.05,
        badgeColor: 'bg-indigo-600'
      };
    }
    let ch = this.config.characters.find((c) => c.characterId === speakerId);
    // Resilient fallback: match preset key suffix against canonicalName if character IDs came from an older import
    if (!ch && speakerId.startsWith('preset_')) {
      const normKey = speakerId.split('_').slice(2).join(' ').replace(/[^a-z0-9]/gi, '').toLowerCase();
      if (normKey) {
        ch = this.config.characters.find((c) => {
          const canon = c.canonicalName.replace(/[^a-z0-9]/gi, '').toLowerCase();
          return canon === normKey || (c.aliases || []).some((a) => a.replace(/[^a-z0-9]/gi, '').toLowerCase() === normKey);
        });
      }
    }
    if (ch) {
      return {
        name: ch.canonicalName,
        voiceId: ch.voiceId,
        geminiVoice: ch.geminiVoice || 'Puck',
        phononVoice: ch.phononVoice || (ch.traits?.gender === 'F' ? 'Harper' : 'Easton'),
        kokoroVoice: ch.kokoroVoice || (ch.traits?.gender === 'F' ? 'af_heart' : 'am_fenrir'),
        pitch: ch.pitch || 1.0,
        speed: ch.speed || 1.0,
        badgeColor: ch.traits?.gender === 'F' ? 'bg-rose-600' : 'bg-teal-600'
      };
    }
    return {
      name: 'Narrator',
      voiceId: vs.narratorVoiceId,
      geminiVoice: vs.narratorGeminiVoice || 'Charon',
      phononVoice: vs.narratorPhononVoice || 'Hugh',
      kokoroVoice: vs.narratorKokoroVoice || 'am_michael',
      pitch: 1.0,
      speed: 1.0,
      badgeColor: 'bg-slate-600'
    };
  }

  public async preloadLocalModel(engine: 'phonon' | 'kokoro'): Promise<boolean> {
    try {
      if (engine === 'phonon') {
        await this.ensurePhonon();
        return true;
      }
      const w = this.ensureKokoroWorker();
      w.postMessage({ type: 'load', engine: 'kokoro' });
      return true;
    } catch (err: any) {
      this.callbacks.onModelStatus({
        engine,
        state: 'error',
        message: err?.message || `Could not load ${engine}`
      });
      this.callbacks.onToast(`Local TTS load failed: ${err?.message || engine}`, 'error');
      return false;
    }
  }

  private emitPhononReady(instance: any) {
    const voiceList = Array.from(
      new Set([
        ...(Array.isArray(instance?.voices) ? instance.voices : []),
        ...Array.from(this.phononVoiceUrls.keys())
      ])
    ).filter((v) => v !== 'default');
    const displayCount = Math.max(voiceList.length, Array.isArray(instance?.voices) ? instance.voices.length : 1);
    this.phononVoices = voiceList.length > 0 ? voiceList : Array.isArray(instance?.voices) ? instance.voices : [];
    const backend = `${String(instance?.device || 'cpu').toUpperCase()} (${instance?.threads || 1}t)`;
    this.callbacks.onModelStatus({
      engine: 'phonon',
      state: 'ready',
      progress: 100,
      voices: this.phononVoices,
      backend,
      message: `Phonon 31M ready • ${backend} • ${displayCount} voices (on-demand)`
    });
  }

  private async ensurePhononVoiceCatalog() {
    // Seed immediately with our 26 verified English voice URLs
    for (const [name, id] of Object.entries(PHONON_VOICE_IDS)) {
      this.phononVoiceUrls.set(name.toLowerCase(), `${PHONON_VOICE_REPO_BASE}/voices/${id}.safetensors`);
    }
    // Preserve exact casing list for UI dropdowns
    const curatedNames = Object.keys(PHONON_VOICE_IDS);
    this.phononVoices = curatedNames;

    // Best-effort refresh from voices.jsonl (cached by browser Cache API) for any newly added English voices
    try {
      const jsonlUrl = `${PHONON_VOICE_REPO_BASE}/voices.jsonl`;
      const cache = typeof caches !== 'undefined' ? await caches.open('phonon-voice-catalog-v1').catch(() => null) : null;
      let res = cache ? await cache.match(jsonlUrl).catch(() => undefined) : undefined;
      if (!res) {
        const fetched = await fetch(jsonlUrl);
        if (fetched.ok) {
          res = fetched.clone();
          cache?.put(jsonlUrl, fetched).catch(() => {});
        }
      }
      if (res) {
        const txt = await res.text();
        const extraNames = new Set(curatedNames);
        for (const line of txt.split('\n')) {
          const clean = line.trim();
          if (!clean) continue;
          try {
            const row = JSON.parse(clean);
            const lang = String(row.lang || row.language || '').toLowerCase();
            if (lang && !lang.startsWith('en')) continue;
            const name = String(row.name || '').trim();
            const file = String(row.file || row.path || (row.id ? `voices/${row.id}.safetensors` : '')).trim();
            if (name && file && !this.phononVoiceUrls.has(name.toLowerCase())) {
              this.phononVoiceUrls.set(name.toLowerCase(), `${PHONON_VOICE_REPO_BASE}/${file.replace(/^\/+/, '')}`);
              extraNames.add(name);
            }
          } catch {
            // Skip malformed row
          }
        }
        this.phononVoices = Array.from(extraNames);
      }
    } catch {
      // Offline or blocked — keep our 26 verified voice URLs
    }
  }

  private async ensurePhononVoice(tts: any, requestedName: string | undefined): Promise<string | undefined> {
    if (!tts) return undefined;
    const bundled: string[] = Array.isArray(tts.voices) ? tts.voices : [];
    const target = (requestedName || 'Hugh').trim();
    const lower = target.toLowerCase();

    // Already registered in this Phonon instance
    const already = bundled.find((v) => v.toLowerCase() === lower);
    if (already) return already;
    if (this.phononRegisteredVoices.has(lower)) return target;

    const url = this.phononVoiceUrls.get(lower);
    if (!url || typeof tts.addVoice !== 'function') {
      return bundled[0]; // Graceful fallback to default voice
    }

    const inflight = this.phononVoiceLoads.get(lower);
    if (inflight) return inflight;

    const loadP = (async () => {
      try {
        // Cache each voice embedding (.safetensors ~250 KB) in Cache API so it loads instantly offline after first use
        const cache = typeof caches !== 'undefined' ? await caches.open('phonon-voice-catalog-v1').catch(() => null) : null;
        let bytes: ArrayBuffer | null = null;
        const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
        if (hit) {
          bytes = await hit.arrayBuffer();
        } else {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          cache?.put(url, res.clone()).catch(() => {});
          bytes = await res.arrayBuffer();
        }
        await tts.addVoice(target, bytes);
        this.phononRegisteredVoices.add(lower);
        return target;
      } catch (err) {
        console.warn(`[phonon-tts] Could not load voice "${target}", using default:`, err);
        return bundled[0];
      } finally {
        this.phononVoiceLoads.delete(lower);
      }
    })();

    this.phononVoiceLoads.set(lower, loadP);
    return loadP;
  }

  private async ensurePhonon(): Promise<any> {
    if (this.phononInstance) {
      // Re-emit ready status so revisiting Settings or clicking Pre-warm always updates the UI!
      this.emitPhononReady(this.phononInstance);
      return this.phononInstance;
    }
    if (this.phononLoading) {
      this.callbacks.onModelStatus({
        engine: 'phonon',
        state: 'loading',
        progress: 40,
        message: 'Phonon 31M is already loading...'
      });
      return this.phononLoading;
    }

    this.phononLoading = (async () => {
      this.callbacks.onModelStatus({
        engine: 'phonon',
        state: 'loading',
        progress: 5,
        message: 'Loading Phonon 31M (~64 MB, cached in browser)...'
      });

      const mod: any = await import('phonon-tts');
      const PhononTTS = mod.PhononTTS;
      if (!PhononTTS?.load) throw new Error('phonon-tts did not export PhononTTS.load');

      let lastProgEmit = 0;
      const fmtMb = (b: number) => `${(b / (1024 * 1024)).toFixed(1)} MB`;
      const instance = await PhononTTS.load({
        lang: 'en',
        quant: 'q8',
        device: 'auto',
        cache: true,
        onProgress: (p: { file: string; loaded: number; total: number | null; cached: boolean }) => {
          const pct = p.total ? Math.min(99, Math.max(2, Math.round((p.loaded / p.total) * 100))) : 50;
          const now = Date.now();
          if (!p.cached && now - lastProgEmit < 160 && pct < 99) return;
          lastProgEmit = now;
          const sizeText = p.total ? `${fmtMb(p.loaded)} / ${fmtMb(p.total)} · ${pct}%` : fmtMb(p.loaded);
          this.callbacks.onModelStatus({
            engine: 'phonon',
            state: 'loading',
            progress: pct,
            message: p.cached
              ? `Loading cached ${p.file}...`
              : `Downloading ${p.file} (${sizeText})`
          });
        }
      });

      this.phononInstance = instance;
      this.phononRegisteredVoices.clear();
      await this.ensurePhononVoiceCatalog();

      // Pre-warm narrator voice right away so the very first line speaks in a real voice instead of "default"
      const narratorVoice = this.config.voiceSettings.narratorPhononVoice || 'Hugh';
      await this.ensurePhononVoice(instance, narratorVoice);

      this.emitPhononReady(instance);
      return instance;
    })();

    try {
      return await this.phononLoading;
    } catch (err) {
      this.phononLoading = null;
      throw err;
    }
  }

  private ensureKokoroWorker(): Worker {
    if (this.kokoroWorker) return this.kokoroWorker;
    const worker = new Worker(new URL('../workers/ttsWorker.ts', import.meta.url), {
      type: 'module'
    });
    worker.onmessage = (e: MessageEvent<any>) => {
      const msg = e.data;
      if (msg.type === 'status') {
        this.callbacks.onModelStatus({
          engine: 'kokoro',
          state: msg.state,
          progress: msg.progress,
          message: msg.message,
          backend: msg.backend
        });
      } else if (msg.type === 'generating') {
        const pending = this.workerPending.get(msg.requestId);
        pending?.onGenerating?.();
      } else if (msg.type === 'audio') {
        const pending = this.workerPending.get(msg.requestId);
        if (pending) {
          this.workerPending.delete(msg.requestId);
          pending.resolve({ pcm: msg.pcm, sampleRate: msg.sampleRate || 24000 });
        }
      } else if (msg.type === 'error') {
        const pending = this.workerPending.get(msg.requestId);
        if (pending) {
          this.workerPending.delete(msg.requestId);
          pending.reject(new Error(msg.error || 'Worker synth failed'));
        }
      }
    };
    const failWorker = (reason: string) => {
      this.callbacks.onModelStatus({
        engine: 'kokoro',
        state: 'error',
        message: `Kokoro worker error: ${reason}`
      });
      for (const pending of this.workerPending.values()) {
        pending.reject(new Error(reason));
      }
      this.workerPending.clear();
      try {
        worker.terminate();
      } catch {
        // Ignore
      }
      this.kokoroWorker = null;
    };
    worker.onerror = (ev) => failWorker(ev?.message || 'failed to initialize Web Worker');
    worker.onmessageerror = () => failWorker('failed to deserialize worker message');
    this.kokoroWorker = worker;
    return worker;
  }

  private sleepAbortable(ms: number, token: number): Promise<boolean> {
    if (ms <= 0) return Promise.resolve(token === this.runToken && this.playing);
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(tid);
        if (this.geminiCancelSleep === cancel) this.geminiCancelSleep = null;
        resolve(ok);
      };
      const cancel = () => done(false);
      const tid = window.setTimeout(() => done(token === this.runToken && this.playing), ms);
      this.geminiCancelSleep = cancel;
    });
  }

  private async synthGeminiGroup(
    group: MergedPlaybackGroup,
    info: SpeakerVoiceInfo,
    token = this.runToken,
    offlineSignal?: AbortSignal,
    opts?: { pinnedKey?: string; silent?: boolean }
  ): Promise<SynthesizedAudio | null> {
    const allKeys = opts?.pinnedKey
      ? [opts.pinnedKey]
      : parseGeminiKeyList(this.config.aiSettings.apiKey, this.config.aiSettings.backupApiKeys);
    if (allKeys.length === 0) {
      this.lastGeminiError = 'Missing Gemini API key';
      if (!opts?.silent && Date.now() - this.lastMissingConfigToastAt > 5000) {
        this.lastMissingConfigToastAt = Date.now();
        this.callbacks.onToast('Add your Gemini API key in Settings to use Gemini TTS.', 'error');
      }
      return null;
    }

    const isPreview = group.speakerId === 'PREVIEW';
    const isOffline = !!offlineSignal;
    const isCancelled = () =>
      isOffline ? !!offlineSignal?.aborted : !isPreview && (!this.playing || token !== this.runToken);
    const secondaryInfo = group.secondarySpeakerId ? this.getSpeakerInfo(group.secondarySpeakerId) : null;
    const turnSig = group.turns?.length
      ? group.turns.map((t) => `${t.speakerId}:${t.mode}:${t.text.length}`).join('|')
      : `${group.speakerId}:${group.mode}:${group.text.length}`;
    const multiMode = this.config.voiceSettings.geminiMultiSpeakerMode || 'auto';
    // Include BOTH speakers' voices + multiMode + turn signature so changing a voice/mode never plays stale audio!
    const cacheKey = isPreview
      ? ''
      : `${this.currentBookId}::${this.currentChapterIndex}::${group.segmentIndices.join(',')}::${info.geminiVoice || ''}::${secondaryInfo?.geminiVoice || ''}::${multiMode}::${turnSig}`;
    if (!isOffline && cacheKey && this.geminiChunkCache.has(cacheKey)) {
      return this.geminiChunkCache.get(cacheKey)!;
    }

    const emitDiag = (mode: string, modelId: string, status: string, lastError = '', chars = 0) => {
      this.callbacks.onGeminiDiag?.({
        mode,
        modelId,
        status,
        lastError,
        callsThisSession: this.geminiSessionCalls,
        lastChars: chars,
        timestamp: Date.now()
      });
    };

    const cacheResult = (out: SynthesizedAudio) => {
      if (cacheKey) {
        this.geminiChunkCache.set(cacheKey, out);
        if (this.geminiChunkCache.size > 40) {
          const oldest = this.geminiChunkCache.keys().next().value;
          if (oldest) this.geminiChunkCache.delete(oldest);
        }
      }
      return out;
    };

    const decodeGeminiResponseAudio = async (b64: string, mimeType: string) => {
      const decoded = decodeGeminiAudioBase64(b64, mimeType);
      if ('pcm' in decoded) {
        return { pcm: decoded.pcm, sampleRate: decoded.sampleRate };
      }
      const ctx = this.getAudioContext();
      const audioBuf = await ctx.decodeAudioData(decoded.compressedBytes);
      return {
        pcm: sanitizeAndFadePcm(new Float32Array(audioBuf.getChannelData(0)), audioBuf.sampleRate),
        sampleRate: audioBuf.sampleRate
      };
    };

    // Collapse consecutive turns belonging to the same speaker (keeps per-turn split synthesis minimal & natural)
    const isMultiSpeakerGroup =
      !isPreview &&
      !!group.secondarySpeakerId &&
      !!group.turns &&
      group.turns.length >= 2;
    const mergedSpeakerTurns = (() => {
      if (!isMultiSpeakerGroup || !group.turns) return [];
      const collapsed: Array<{ speakerId: string; mode: TextSegment['mode']; text: string }> = [];
      for (const t of group.turns) {
        if (!t.text || !t.text.trim()) continue;
        const last = collapsed[collapsed.length - 1];
        if (last && last.speakerId === t.speakerId) {
          last.text = `${last.text} ${t.text}`;
          if (last.mode === 'd' && t.mode !== 'd') last.mode = t.mode;
        } else {
          collapsed.push({ speakerId: t.speakerId, mode: t.mode, text: t.text });
        }
      }
      return collapsed;
    })();
    const distinctVoicePair =
      !!secondaryInfo &&
      (info.geminiVoice || 'Charon').toLowerCase() !== (secondaryInfo.geminiVoice || 'Puck').toLowerCase();

    const runTask = async (): Promise<SynthesizedAudio | null> => {
      if (isCancelled()) return null;
      const vs = this.config.voiceSettings;
      const pool = buildGeminiTtsCandidateList(this.config.geminiTtsPool, {
        preferredModel: vs.geminiTtsModel,
        lockModel: vs.geminiTtsLockModel,
        allow25Fallback: vs.geminiTtsAllow25Fallback
      });
      const isLocked = !!vs.geminiTtsLockModel && !!(vs.geminiTtsModel || '').trim();
      const surroundingCtx = this.getSurroundingContext(group);
      const style = modeToGeminiStyle(group.mode, group.text, surroundingCtx);
      let lastError = '';
      const fetchTimeoutMs = isOffline && group.text.length > 1500 ? 60000 : 45000;

      const sanitizeAlias = (raw: string, fallback: string) => {
        const clean = (raw || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 18);
        return clean || fallback;
      };
      const rawA = sanitizeAlias(info.name, 'SpeakerA');
      const rawB = sanitizeAlias(secondaryInfo?.name || '', 'SpeakerB');
      const spkAName = rawA === rawB ? `${rawA}A` : rawA;
      const spkBName = rawA === rawB ? `${rawB}B` : rawB;
      const gloss = (t: string) => applyGlossaryToText(t, this.config.glossary);

      const useMetaBuild = (modelId: string) => supportsSpeechMetadata(modelId);
      const buildSingleBody = (
        text: string,
        voiceName: string,
        turnStyle: string,
        withMeta: boolean
      ) => ({
        contents: [
          {
            role: 'user',
            parts: [
              withMeta
                ? { text: gloss(text), speechMetadata: { style: turnStyle } }
                : { text: gloss(text) }
            ]
          }
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voiceName || 'Puck' }
            }
          }
        }
      });

      const buildMultiBody = (withMeta: boolean, includeStyle: boolean) => {
        const speakerVoiceConfigs = [
          {
            speaker: spkAName,
            voiceConfig: { prebuiltVoiceConfig: { voiceName: info.geminiVoice || 'Charon' } }
          },
          {
            speaker: spkBName,
            voiceConfig: { prebuiltVoiceConfig: { voiceName: secondaryInfo?.geminiVoice || 'Puck' } }
          }
        ];

        // Gemini 3.x REST API expects camelCase `speechMetadata` on each part (text is strictly verbatim!)
        if (withMeta) {
          return {
            contents: [
              {
                role: 'user',
                parts: mergedSpeakerTurns.map((t) => {
                  const spk = t.speakerId === group.speakerId ? spkAName : spkBName;
                  const speechMetadata: Record<string, string> = { speaker: spk };
                  if (includeStyle) {
                    speechMetadata.style = modeToGeminiStyle(t.mode, t.text, surroundingCtx);
                  }
                  return { text: gloss(t.text), speechMetadata };
                })
              }
            ],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                multiSpeakerVoiceConfig: { speakerVoiceConfigs }
              }
            }
          };
        }

        // Legacy Gemini 2.5 TTS models do NOT accept speechMetadata; they require inline SpeakerA:/SpeakerB: transcript
        const transcript = mergedSpeakerTurns
          .map((t) => `${t.speakerId === group.speakerId ? spkAName : spkBName}: ${gloss(t.text)}`)
          .join('\n');
        return {
          contents: [
            {
              role: 'user',
              parts: [{ text: transcript }]
            }
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              multiSpeakerVoiceConfig: { speakerVoiceConfigs }
            }
          }
        };
      };

      // Safe fallback when native multi-speaker fails for a model: synthesize each speaker turn with its OWN voice
      // and concatenate the PCM — NEVER flatten two characters into a single speaker's voice!
      const synthesizeTurnsIndividually = async (
        modelId: string,
        url: string,
        activeKey: string,
        keySlot: number,
        useMeta: boolean,
        minGapMs: number
      ): Promise<SynthesizedAudio | null> => {
        const chunks: Float32Array[] = [];
        let sampleRate = 24000;
        const turnGapSec = Math.max(0.05, (this.config.voiceSettings.gapMs ?? 80) / 1000);
        let firstCall = true;
        const perTurnTimeoutMs = isOffline ? 45000 : 30000;

        for (let ti = 0; ti < mergedSpeakerTurns.length; ti++) {
          if (isCancelled()) return null;
          const turn = mergedSpeakerTurns[ti];
          const turnInfo = this.getSpeakerInfo(turn.speakerId);
          const turnStyle = modeToGeminiStyle(turn.mode, turn.text, surroundingCtx);

          if (!firstCall) {
            const elapsed = Date.now() - (this.geminiKeyLastCall.get(activeKey) || 0);
            if (elapsed < minGapMs) {
              const wait = minGapMs - elapsed;
              if (isOffline) {
                await new Promise((r) => setTimeout(r, wait));
                if (isCancelled()) return null;
              } else {
                const ok = await this.sleepAbortable(wait, token);
                if (!ok) return null;
              }
            }
          }
          firstCall = false;
          const nowTs = Date.now();
          this.lastGeminiCallAt = nowTs;
          this.lastGeminiKeyUsed = activeKey;
          this.geminiKeyLastCall.set(activeKey, nowTs);

          const turnCtrl = new AbortController();
          if (!opts?.pinnedKey) this.geminiAbort = turnCtrl;
          const onOuterAbort = () => turnCtrl.abort('cancelled');
          offlineSignal?.addEventListener('abort', onOuterAbort, { once: true });
          const turnTimeoutId = window.setTimeout(() => turnCtrl.abort('timeout'), perTurnTimeoutMs);

          try {
            let tRes = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(buildSingleBody(turn.text, turnInfo.geminiVoice || 'Puck', turnStyle, useMeta)),
              signal: turnCtrl.signal
            });
            if (tRes.status === 400 && useMeta) {
              tRes = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(buildSingleBody(turn.text, turnInfo.geminiVoice || 'Puck', turnStyle, false)),
                signal: turnCtrl.signal
              });
            }
            if (!tRes.ok) {
              if (tRes.status === 429) {
                recordGeminiTtsCall(modelId, 0, true);
                let isDaily = false;
                try {
                  isDaily = /per[\s_-]*day|daily|rpd/i.test(await tRes.text());
                } catch {
                  // Ignore
                }
                markGeminiKeyCooldown(activeKey, modelId, isDaily ? 'daily' : 'rpm', isDaily ? 0 : 18000);
              }
              lastError = `${modelId} (split turn ${ti + 1}/${mergedSpeakerTurns.length}): HTTP ${tRes.status}`;
              return null;
            }
            const tData = await tRes.json();
            const tParts: any[] = tData?.candidates?.[0]?.content?.parts || [];
            const tAudio = tParts.find((p) => p?.inlineData?.data)?.inlineData;
            if (!tAudio?.data) {
              lastError = `${modelId} (split turn ${ti + 1}/${mergedSpeakerTurns.length}): empty audio`;
              return null;
            }
            recordGeminiTtsCall(modelId, turn.text.length, false);
            this.geminiSessionCalls += 1;
            const decoded = await decodeGeminiResponseAudio(tAudio.data, tAudio.mimeType || '');
            sampleRate = decoded.sampleRate;
            chunks.push(decoded.pcm);
            if (ti < mergedSpeakerTurns.length - 1) {
              const gapSamples = Math.round(turnGapSec * sampleRate);
              if (gapSamples > 0) chunks.push(new Float32Array(gapSamples));
            }
          } finally {
            clearTimeout(turnTimeoutId);
            offlineSignal?.removeEventListener('abort', onOuterAbort);
            if (this.geminiAbort === turnCtrl) this.geminiAbort = null;
          }
        }

        const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
        if (totalLen === 0) return null;
        const combined = new Float32Array(totalLen);
        let off = 0;
        for (const c of chunks) {
          combined.set(c, off);
          off += c.length;
        }
        this.geminiKeyIdx = keySlot;
        emitDiag('split', modelId, 'ok', '', group.text.length);
        return cacheResult({
          pcm: combined,
          sampleRate,
          modelLabel: `${modelId} (split)${allKeys.length > 1 ? ` · K${keySlot + 1}` : ''}`
        });
      };

      for (const modelId of pool) {
        if (isCancelled()) return null;
        const useMeta = useMetaBuild(modelId);
        const minGapMs = modelId.toLowerCase().includes('flash-lite') ? 4200 : 12500;
        const forcePerSpeaker = multiMode === 'per_speaker';
        const allowSplitFallback = multiMode !== 'multi_only' && !this.config.voiceSettings.geminiDisableSplitFallback;
        const modelSupportsMulti = !forcePerSpeaker && this.geminiMultiSpeakerSupport.get(modelId) !== false;
        const attemptMulti = isMultiSpeakerGroup && distinctVoicePair && mergedSpeakerTurns.length >= 2 && modelSupportsMulti;

        // Build ordered candidate key list starting from current active index, skipping keys exhausted/cooling down
        const orderedIndices: number[] = [];
        for (let k = 0; k < allKeys.length; k++) {
          orderedIndices.push((this.geminiKeyIdx + k) % allKeys.length);
        }
        const readyIndices = orderedIndices.filter((idx) => isGeminiKeyReady(allKeys[idx], modelId));
        if (readyIndices.length === 0) {
          lastError = `${modelId}: all ${allKeys.length} key(s) cooling down or daily limit reached`;
          continue;
        }

        for (let ki = 0; ki < readyIndices.length; ki++) {
          const keySlot = readyIndices[ki];
          const activeKey = allKeys[keySlot];
          if (isCancelled()) return null;

          // Pace per-key so parallel workers on separate-project keys never wait on each other!
          const lastForKey = this.geminiKeyLastCall.get(activeKey) || (this.lastGeminiKeyUsed === activeKey ? this.lastGeminiCallAt : 0);
          if (!isPreview && lastForKey > 0) {
            const elapsed = Date.now() - lastForKey;
            if (elapsed < minGapMs) {
              if (isOffline) {
                await new Promise((r) => setTimeout(r, minGapMs - elapsed));
                if (isCancelled()) return null;
              } else {
                const ok = await this.sleepAbortable(minGapMs - elapsed, token);
                if (!ok) return null;
              }
            }
          }

          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(activeKey)}`;
          const controller = new AbortController();
          if (!opts?.pinnedKey) this.geminiAbort = controller;
          const timeoutId = window.setTimeout(() => controller.abort('timeout'), fetchTimeoutMs);
          const nowTs = Date.now();
          this.lastGeminiCallAt = nowTs;
          this.lastGeminiKeyUsed = activeKey;
          this.geminiKeyLastCall.set(activeKey, nowTs);

          try {
            // In "per_speaker" mode (guaranteed 100% distinct voices!) or when model doesn't support multi-speaker:
            if (isMultiSpeakerGroup && distinctVoicePair && mergedSpeakerTurns.length >= 2 && !attemptMulti) {
              if (!forcePerSpeaker && !allowSplitFallback) {
                lastError = `${modelId}: multi-speaker disabled & split fallback blocked (free-tier guard)`;
                emitDiag('blocked', modelId, 'error', lastError, group.text.length);
                continue;
              }
              clearTimeout(timeoutId);
              const splitOut = await synthesizeTurnsIndividually(modelId, url, activeKey, keySlot, useMeta, minGapMs);
              if (splitOut) return splitOut;
              continue;
            }

            let res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(
                attemptMulti
                  ? buildMultiBody(useMeta, true)
                  : buildSingleBody(group.text, info.geminiVoice || 'Puck', style, useMeta)
              ),
              signal: controller.signal
            });

            // On HTTP 400 with multi-speaker + style, retry WITHOUT style first (keeping per-turn speaker metadata!)
            if (res.status === 400 && attemptMulti && useMeta) {
              const errBody = await res.text().catch(() => '');
              console.warn(`[gemini-tts] ${modelId} multi-speaker+style HTTP 400, retrying speaker-only:`, errBody.slice(0, 300));
              res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(buildMultiBody(true, false)),
                signal: controller.signal
              });
            }

            // If multi-speaker STILL returns HTTP 400, record per-model incompatibility and respect split guard
            if (res.status === 400 && attemptMulti) {
              const errBody = await res.text().catch(() => '');
              console.warn(`[gemini-tts] ${modelId} multi-speaker HTTP 400:`, errBody.slice(0, 300));
              this.geminiMultiSpeakerSupport.set(modelId, false);
              if (!allowSplitFallback) {
                lastError = `${modelId}: multi-speaker HTTP 400 (split fallback disabled to protect quota)`;
                emitDiag('2-spk-err', modelId, 'error', lastError, group.text.length);
                continue;
              }
              clearTimeout(timeoutId);
              const splitOut = await synthesizeTurnsIndividually(modelId, url, activeKey, keySlot, useMeta, minGapMs);
              if (splitOut) return splitOut;
              continue;
            }

            if (res.status === 400 && !attemptMulti && useMeta) {
              res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(buildSingleBody(group.text, info.geminiVoice || 'Puck', style, false)),
                signal: controller.signal
              });
            }

            if (res.ok) {
              const data = await res.json();
              const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
              // Scan ALL parts — Gemini 3.8 can place text/metadata at parts[0] and inline audio at parts[1]!
              const audioPart = parts.find((p) => p?.inlineData?.data)?.inlineData;
              const b64 = audioPart?.data;
              const mimeType = audioPart?.mimeType || '';
              if (b64) {
                this.geminiKeyIdx = keySlot;
                if (attemptMulti) this.geminiMultiSpeakerSupport.set(modelId, true);
                this.geminiSessionCalls += 1;
                recordGeminiTtsCall(modelId, group.text.length, false);
                const decoded = await decodeGeminiResponseAudio(b64, mimeType);
                const modeTag = attemptMulti ? '2-spk' : '1-spk';
                emitDiag(modeTag, modelId, 'ok', '', group.text.length);
                const out: SynthesizedAudio = {
                  pcm: decoded.pcm,
                  sampleRate: decoded.sampleRate,
                  modelLabel: `${attemptMulti ? `${modelId} (2-spk)` : modelId}${allKeys.length > 1 ? ` · K${keySlot + 1}` : ''}`
                };
                return cacheResult(out);
              }

              // If multiSpeakerVoiceConfig returned HTTP 200 with NO audio, NEVER flatten both speakers into Speaker A!
              if (attemptMulti) {
                const finishReason =
                  data?.candidates?.[0]?.finishReason ||
                  data?.promptFeedback?.blockReason ||
                  'empty';
                console.warn(`[gemini-tts] ${modelId} multi-speaker returned empty audio (${finishReason}).`);
                if (!allowSplitFallback) {
                  lastError = `${modelId}: empty multi-speaker audio (${finishReason})`;
                  emitDiag('2-spk-empty', modelId, 'error', lastError, group.text.length);
                  continue;
                }
                clearTimeout(timeoutId);
                const splitOut = await synthesizeTurnsIndividually(modelId, url, activeKey, keySlot, useMeta, minGapMs);
                if (splitOut) return splitOut;
                lastError = `${modelId}: empty multi-speaker audio (${finishReason})`;
                continue;
              }

              const finishReason =
                data?.candidates?.[0]?.finishReason ||
                data?.promptFeedback?.blockReason ||
                '';
              lastError = finishReason
                ? `${modelId}: empty audio (${finishReason})`
                : `${modelId}: empty audio response`;
              break;
            }

            let reason = `HTTP ${res.status}`;
            if (res.status === 429) {
              recordGeminiTtsCall(modelId, 0, true);
              let isDaily = false;
              try {
                const errText = await res.text();
                // Match "PerDay", "per_day", "per day", "daily", and "RPD"!
                isDaily = /per[\s_-]*day|daily|rpd/i.test(errText);
                reason = isDaily ? 'HTTP 429 (daily quota reached)' : 'HTTP 429 (rate limit)';
              } catch {
                reason = 'HTTP 429 (rate limit)';
              }
              markGeminiKeyCooldown(activeKey, modelId, isDaily ? 'daily' : 'rpm', isDaily ? 0 : 18000);
              const nextSlot = readyIndices[ki + 1];
              if (nextSlot !== undefined) {
                this.geminiKeyIdx = nextSlot;
                this.callbacks.onToast(
                  `Key #${keySlot + 1} ${isDaily ? 'hit daily limit' : 'rate-limited'} — switching to Key #${nextSlot + 1}...`,
                  'info'
                );
                continue; // Try next key immediately!
              }
            }
            lastError = `${modelId} (Key #${keySlot + 1}): ${reason}`;

            // Single short retry if only 1 key and transient 500/503 or non-daily 429
            if ((res.status === 503 || res.status === 500) && ki === readyIndices.length - 1) {
              if (isOffline) {
                await new Promise((r) => setTimeout(r, 3000));
                if (isCancelled()) return null;
              } else {
                const ok = await this.sleepAbortable(3000, token);
                if (!ok) return null;
              }
            }
          } catch (err: any) {
            if (controller.signal.aborted) {
              if (isCancelled()) return null;
              lastError = `${modelId}: timed out (${Math.round(fetchTimeoutMs / 1000)}s)`;
              break;
            }
            lastError = `${modelId}: ${err?.message || 'network error'}`;
          } finally {
            clearTimeout(timeoutId);
            if (this.geminiAbort === controller) this.geminiAbort = null;
          }
        }
      }

      if (lastError) {
        this.lastGeminiError = lastError;
        emitDiag('err', pool[0] || '', 'error', lastError, group.text.length);
      }
      if (lastError && !opts?.silent && (isPreview || !isCancelled())) {
        this.callbacks.onToast(
          isLocked
            ? `Locked Gemini TTS failed (${lastError}).`
            : `Gemini TTS unavailable (${lastError}).`,
          'error'
        );
      }
      return null;
    };

    // Parallel offline workers pinned to distinct keys run directly without contending on the shared queue
    if (opts?.pinnedKey) return runTask();
    const next = this.geminiQueue.then(runTask, runTask);
    this.geminiQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  private async synthPhononGroup(group: MergedPlaybackGroup, info: SpeakerVoiceInfo): Promise<SynthesizedAudio | null> {
    const tts = await this.ensurePhonon();
    const validVoice = await this.ensurePhononVoice(tts, info.phononVoice);
    const spokenText = applyGlossaryToText(group.text, this.config.glossary);
    const chunks: Float32Array[] = [];
    for await (const chunk of tts.stream(spokenText, validVoice ? { voice: validVoice } : undefined)) {
      if (!this.playing) return null;
      chunks.push(chunk instanceof Float32Array ? chunk : new Float32Array(chunk));
    }
    const total = chunks.reduce((s, c) => s + c.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of chunks) {
      merged.set(c, off);
      off += c.length;
    }
    return { pcm: merged, sampleRate: tts.sampleRate || 24000, modelLabel: `Phonon 31M (${validVoice || 'default'})` };
  }

  private async synthKokoroGroup(group: MergedPlaybackGroup, info: SpeakerVoiceInfo): Promise<SynthesizedAudio | null> {
    const worker = this.ensureKokoroWorker();
    const requestId = this.workerReqSeq++;
    const rate = (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0);
    const voiceId = info.kokoroVoice || 'am_michael';
    return new Promise<SynthesizedAudio>((resolve, reject) => {
      // Allow up to 180s during initial 86 MB model download/compile; once the worker emits
      // `generating`, enforce a generous 45s per-chunk WASM inference timeout.
      let timeoutId = window.setTimeout(() => {
        if (this.workerPending.has(requestId)) {
          this.workerPending.delete(requestId);
          worker.postMessage({ type: 'cancel', requestId });
          reject(new Error('Kokoro model load timed out (180s)'));
        }
      }, 180000);
      this.workerPending.set(requestId, {
        onGenerating: () => {
          clearTimeout(timeoutId);
          timeoutId = window.setTimeout(() => {
            if (this.workerPending.has(requestId)) {
              this.workerPending.delete(requestId);
              worker.postMessage({ type: 'cancel', requestId });
              reject(new Error('Kokoro synthesis timed out (45s)'));
            }
          }, 45000);
        },
        resolve: (val) => {
          clearTimeout(timeoutId);
          resolve({ ...val, modelLabel: `Kokoro (${voiceId})` });
        },
        reject: (err) => {
          clearTimeout(timeoutId);
          reject(err);
        }
      });
      worker.postMessage({
        type: 'synth',
        requestId,
        engine: 'kokoro',
        text: applyGlossaryToText(group.text, this.config.glossary),
        voice: voiceId,
        speed: rate
      });
    });
  }

  private async synthOrpheusGroup(group: MergedPlaybackGroup): Promise<SynthesizedAudio | null> {
    const groqKey =
      (this.config.voiceSettings.groqTtsApiKey || '').trim() ||
      (this.config.aiSettings.provider === 'groq' ? (this.config.aiSettings.apiKey || '').trim() : '');
    if (!groqKey) {
      if (Date.now() - this.lastMissingConfigToastAt > 5000) {
        this.lastMissingConfigToastAt = Date.now();
        this.callbacks.onToast('Add your Groq API key in Settings to use Orpheus TTS.', 'error');
      }
      return null;
    }

    const maleVoices = ['troy', 'austin', 'daniel'];
    const femaleVoices = ['autumn', 'diana', 'hannah'];
    const ch = this.config.characters.find((c) => c.characterId === group.speakerId);
    let voiceName = this.config.voiceSettings.narratorOrpheusVoice || 'troy';
    if (group.speakerId === 'SYS') {
      voiceName = 'daniel';
    } else if (group.speakerId !== 'N' && group.speakerId !== 'PREVIEW') {
      const pool = ch?.traits?.gender === 'F' ? femaleVoices : maleVoices;
      let hash = 0;
      const seed = ch?.canonicalName || group.speakerId;
      for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
      voiceName = pool[hash % pool.length];
    }

    const tag =
      group.mode === 'w' ? '[whisper] ' :
      group.mode === 'y' ? '[dramatic] ' :
      '';
    const input = `${tag}${applyGlossaryToText(group.text, this.config.glossary)}`.slice(0, 200).trim();
    if (!input) return null;

    const callOrpheus = (bodyText: string) =>
      fetch('https://api.groq.com/openai/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`
        },
        body: JSON.stringify({
          model: 'canopylabs/orpheus-v1-english',
          input: bodyText,
          voice: voiceName,
          response_format: 'wav'
        }),
        signal: controller.signal
      });

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort('timeout'), 18000);
    try {
      let res = await callOrpheus(input);
      if (res.status === 400 && tag) {
        // Retry once without bracketed vocal direction if Groq rejects the tag
        const plainInput = group.text.slice(0, 200).trim();
        if (plainInput) res = await callOrpheus(plainInput);
      }
      if (!res.ok) {
        let detail = '';
        try {
          const errJson = await res.json();
          detail = errJson?.error?.message || '';
        } catch {
          // Ignore non-JSON error body
        }
        const lower = detail.toLowerCase();
        const msg =
          res.status === 400 && lower.includes('terms')
            ? 'Accept Orpheus terms once in console.groq.com to enable this model.'
            : res.status === 429
              ? 'Orpheus TTS rate limit hit (HTTP 429 — ~10 RPM / 100 RPD on free tier).'
              : res.status === 401
                ? 'Orpheus TTS rejected the Groq API key (HTTP 401).'
                : `Orpheus TTS error (HTTP ${res.status})${detail ? `: ${detail.slice(0, 120)}` : ''}.`;
        this.callbacks.onToast(msg, 'error');
        return null;
      }
      const arr = await res.arrayBuffer();
      const ctx = this.getAudioContext();
      const decoded = await ctx.decodeAudioData(arr);
      return {
        pcm: sanitizeAndFadePcm(new Float32Array(decoded.getChannelData(0)), decoded.sampleRate),
        sampleRate: decoded.sampleRate,
        modelLabel: `Orpheus (${voiceName})`
      };
    } catch (err: any) {
      const reason = controller.signal.aborted ? 'timed out (18s)' : err?.message || 'error';
      this.callbacks.onToast(`Orpheus TTS unavailable (${reason}).`, 'error');
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async synthEdgeGroup(group: MergedPlaybackGroup, info: SpeakerVoiceInfo): Promise<SynthesizedAudio | null> {
    const proxy = this.config.voiceSettings.edgeProxyUrl;
    if (!proxy) {
      if (Date.now() - this.lastMissingConfigToastAt > 5000) {
        this.lastMissingConfigToastAt = Date.now();
        this.callbacks.onToast('Set an Edge TTS Proxy URL in Settings first.', 'error');
      }
      return null;
    }
    try {
      const spokenText = applyGlossaryToText(group.text, this.config.glossary);
      const url = `${proxy}?text=${encodeURIComponent(spokenText)}&voice=${encodeURIComponent(info.voiceId || 'en-US-AriaNeural')}&rate=${this.config.voiceSettings.globalRate || 1.0}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const arrBuf = await res.arrayBuffer();
      const ctx = this.getAudioContext();
      const decoded = await ctx.decodeAudioData(arrBuf);
      return { pcm: new Float32Array(decoded.getChannelData(0)), sampleRate: decoded.sampleRate };
    } catch {
      return null;
    }
  }

  private getSurroundingContext(group: MergedPlaybackGroup): string {
    const first = group.segmentIndices[0] ?? group.primarySegmentIndex;
    const last = group.segmentIndices[group.segmentIndices.length - 1] ?? first;
    const prev = this.segments.slice(Math.max(0, first - 2), first).map((s) => s.text).join(' ');
    const next = this.segments.slice(last + 1, Math.min(this.segments.length, last + 3)).map((s) => s.text).join(' ');
    return `${prev} ${next}`.trim();
  }

  private async synthesizeGroup(group: MergedPlaybackGroup, token = this.runToken): Promise<SynthesizedAudio | null> {
    // 1) Real CC0 Foley SFX for standalone cues (context-aware: skips "kugugugu" near laugh,
    //    mixes sword_clash + blade + slash in sword fights, alternates double-cough recordings!)
    const sfxOn = this.config.voiceSettings.sfxEnabled !== false;
    const surrounding = sfxOn ? this.getSurroundingContext(group) : '';
    if (sfxOn && group.segmentIndices.length === 1) {
      const standalone = detectContextualSfx(group.text, surrounding);
      if (standalone) {
        const rendered = await renderRealSfxPcm(standalone, this.getAudioContext(), 24000);
        if (rendered && rendered.pcm.length > 0) {
          return {
            pcm: rendered.pcm,
            sampleRate: rendered.sampleRate,
            modelLabel: `SFX (${standalone.kind})`
          };
        }
      }
    }

    // 2) Subtle inline cue inside dialogue (e.g. "I am from a civilized society, cough cough!")
    let effectiveGroup = group;
    let inlineCue: ReturnType<typeof detectInlineSfx> = null;
    if (sfxOn && !group.secondarySpeakerId) {
      inlineCue = detectInlineSfx(group.text, surrounding);
      if (inlineCue && inlineCue.cleanedText.length >= 4) {
        effectiveGroup = { ...group, text: inlineCue.cleanedText };
      }
    }

    const engine: TtsEngineId = this.config.voiceSettings.engine;
    const info = this.getSpeakerInfo(effectiveGroup.speakerId);

    // Hybrid Mode: route pure 3rd-person narration ('N') to unlimited local Phonon/Kokoro,
    // saving 60-75% of free Gemini TTS RPD for character dialogue!
    const useHybridLocal =
      engine === 'gemini_tts' &&
      !!this.config.voiceSettings.geminiHybridMode &&
      effectiveGroup.speakerId === 'N' &&
      !effectiveGroup.secondarySpeakerId;

    let res: SynthesizedAudio | null = null;
    try {
      if (useHybridLocal) {
        const localEng = this.config.voiceSettings.geminiHybridLocalEngine || 'phonon';
        res = localEng === 'kokoro'
          ? await this.synthKokoroGroup(effectiveGroup, info)
          : await this.synthPhononGroup(effectiveGroup, info);
        if (res) {
          res = { ...res, modelLabel: `Hybrid → ${localEng}` };
          this.callbacks.onGeminiDiag?.({
            mode: 'hybrid',
            modelId: localEng,
            status: 'ok',
            lastError: '',
            callsThisSession: this.geminiSessionCalls,
            lastChars: effectiveGroup.text.length,
            timestamp: Date.now()
          });
        }
      } else if (engine === 'gemini_tts') {
        res = await this.synthGeminiGroup(effectiveGroup, info, token);
      } else if (engine === 'phonon') {
        res = await this.synthPhononGroup(effectiveGroup, info);
      } else if (engine === 'kokoro') {
        res = await this.synthKokoroGroup(effectiveGroup, info);
      } else if (engine === 'orpheus') {
        res = await this.synthOrpheusGroup(effectiveGroup);
      } else if (engine === 'edge') {
        res = await this.synthEdgeGroup(effectiveGroup, info);
      }
    } catch (err: any) {
      if (token === this.runToken && this.playing) {
        this.callbacks.onToast(
          `${engine} unavailable (${err?.message || 'error'}), falling back to Browser TTS`,
          'error'
        );
      }
    }

    if (res && inlineCue) {
      const renderedInline = await renderRealSfxPcm(inlineCue.match, this.getAudioContext(), res.sampleRate || 24000);
      if (renderedInline && renderedInline.pcm.length > 0) {
        const merged = new Float32Array(res.pcm.length + renderedInline.pcm.length);
        merged.set(res.pcm, 0);
        merged.set(renderedInline.pcm, res.pcm.length);
        return { ...res, pcm: merged };
      }
    }

    return res; // null signals caller to fall back cleanly to Enhanced Web Speech API
  }

  private ensurePrefetched(groupIdx: number, token: number) {
    if (groupIdx < 0 || groupIdx >= this.groups.length) return;
    if (this.prefetchCache.has(groupIdx)) return;
    const group = this.groups[groupIdx];
    const p = this.synthesizeGroup(group, token).catch(() => null);
    this.prefetchCache.set(groupIdx, p);
    // Keep cache bounded — only store upcoming window
    if (token !== this.runToken) return;
    for (const key of this.prefetchCache.keys()) {
      if (key < this.currentGroupIdx - 1) this.prefetchCache.delete(key);
    }
  }

  private speakWebSpeechGroup(group: MergedPlaybackGroup, token: number) {
    if (typeof window === 'undefined' || !window.speechSynthesis || token !== this.runToken || !this.playing) return;
    this.usingWebSpeech = true;
    const info = this.getSpeakerInfo(group.speakerId);
    const primarySeg = this.segments[group.primarySegmentIndex];
    if (primarySeg) {
      this.callbacks.onSegmentChange(group.primarySegmentIndex, primarySeg.segmentId);
    }

    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(applyGlossaryToText(group.text, this.config.glossary));
    const v = this.config.availableVoices.find((x) => x.voiceURI === info.voiceId);
    if (v) u.voice = v;

    let pitch = info.pitch || 1.0;
    let rate = (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0);
    if (group.mode === 'w') {
      rate *= 0.92;
      u.volume = 0.72;
    } else if (group.mode === 'y') {
      pitch = Math.min(1.8, pitch * 1.12);
      rate *= 1.08;
    }
    u.pitch = Math.max(0.5, Math.min(1.8, pitch));
    u.rate = Math.max(0.5, Math.min(2.0, rate));

    const gapMs = this.config.voiceSettings.gapMs ?? 120;
    // Prevent Chromium's ~15s silent pause bug on long utterances in speechSynthesis
    if (this.webSpeechKeepAliveTimer !== null) {
      clearInterval(this.webSpeechKeepAliveTimer);
      this.webSpeechKeepAliveTimer = null;
    }
    this.webSpeechKeepAliveTimer = window.setInterval(() => {
      if (token !== this.runToken || !this.playing || !this.usingWebSpeech) return;
      try {
        if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
          window.speechSynthesis.pause();
          window.speechSynthesis.resume();
        }
      } catch {
        // Ignore
      }
    }, 11000);

    let finished = false;
    const advance = () => {
      if (finished) return;
      finished = true;
      if (this.webSpeechKeepAliveTimer !== null) {
        clearInterval(this.webSpeechKeepAliveTimer);
        this.webSpeechKeepAliveTimer = null;
      }
      if (token !== this.runToken || !this.playing) return;
      const nextIdx = this.currentGroupIdx + 1;
      if (nextIdx >= this.groups.length) {
        this.callbacks.onChapterComplete();
        return;
      }
      this.nextGroupToSchedule = nextIdx;
      this.currentGroupIdx = nextIdx;
      // Avoid throttled setTimeout when hidden — advance immediately on end!
      if (typeof document !== 'undefined' && document.hidden) {
        this.pumpTimeline(token);
      } else {
        const t = window.setTimeout(() => this.pumpTimeline(token), gapMs);
        this.timers.push(t);
      }
    };

    u.onend = () => {
      this.webSpeechErrorStreak = 0;
      advance();
    };
    u.onerror = (e) => {
      if (finished || token !== this.runToken || !this.playing) return;
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      this.webSpeechErrorStreak += 1;
      const fatal =
        e.error === 'not-allowed' ||
        e.error === 'synthesis-unavailable' ||
        e.error === 'audio-hardware' ||
        this.webSpeechErrorStreak >= 3;
      if (fatal) {
        finished = true;
        this.callbacks.onToast(
          `Browser speech unavailable (${e.error}). Switch to Phonon 31M, Kokoro-82M, or Gemini TTS.`,
          'error'
        );
        this.stop(false, false);
        return;
      }
      advance();
    };
    window.speechSynthesis.speak(u);
  }

  private finalizeChapterCache() {
    if (this.stitchedChunks.length > 0 && this.currentBookId) {
      const wavBlob = encodeFloat32ToWavBlob(this.stitchedChunks, this.stitchedSampleRate);
      const durationMs = Math.round((this.stitchedSamples / this.stitchedSampleRate) * 1000);
      saveChapterAudioToOpfs(
        {
          id: `${this.currentBookId}::${this.currentChapterIndex}`,
          bookId: this.currentBookId,
          chapterIndex: this.currentChapterIndex,
          engine: this.config.voiceSettings.engine,
          durationMs,
          timestamps: this.stitchedTimestamps,
          fxVersion: 2
        },
        wavBlob
      ).catch(() => {});
      evictOldChapterAudio(this.currentBookId, this.currentChapterIndex, 2).catch(() => {});
    }
  }

  // Eager hardware-clock scheduler: keeps multiple decoded buffers queued directly on AudioContext
  // so playback never stalls even when browsers throttle setTimeout in background tabs or lock screen.
  private async pumpTimeline(token: number) {
    if (this.pumping || token !== this.runToken || !this.playing) return;
    this.pumping = true;

    try {
      const engine = this.config.voiceSettings.engine;
      const ahead = Math.max(2, Math.min(4, this.config.voiceSettings.prefetchCount || 3));

      if (engine === 'webspeech') {
        if (this.nextGroupToSchedule >= this.groups.length) {
          this.callbacks.onChapterComplete();
          return;
        }
        this.currentGroupIdx = this.nextGroupToSchedule;
        this.speakWebSpeechGroup(this.groups[this.nextGroupToSchedule], token);
        return;
      }

      const ctx = this.getAudioContext();
      this.usingWebSpeech = false;
      this.startHighlightTimer();

      // Zero wasted lookahead on Gemini free tier (only synthesize the current chunk needed right now!).
      // Keep Kokoro at 2 ahead (FIFO worker serialized!) so the next speaker is pre-synthesized before current line ends!
      const effectiveAhead =
        engine === 'gemini_tts' ? 0 :
        engine === 'kokoro' ? 2 :
        ahead;
      const maxBufferedSources = engine === 'gemini_tts' ? 1 : 3;

      // Schedule decoded buffers ahead on hardware audio timeline
      while (token === this.runToken && this.playing) {
        if (this.nextGroupToSchedule >= this.groups.length) {
          this.chapterFinishedScheduling = true;
          if (this.activeSources.size === 0) {
            this.finalizeChapterCache();
            if (this.sleepStopAtChapterEnd) {
              this.sleepStopAtChapterEnd = false;
              this.stop(false, false);
              this.callbacks.onSleepTimerEnd?.();
              return;
            }
            this.callbacks.onChapterComplete();
          }
          return;
        }

        const bufferedAheadSec = this.nextStartTime - ctx.currentTime;
        if (this.activeSources.size >= maxBufferedSources && bufferedAheadSec >= (engine === 'gemini_tts' ? 6.0 : 4.0)) {
          return;
        }

        const groupIdx = this.nextGroupToSchedule;
        // Prime rolling lookahead prefetch ahead of current schedule cursor
        for (let i = 0; i <= effectiveAhead; i++) {
          this.ensurePrefetched(groupIdx + i, token);
        }

        const cachedPromise = this.prefetchCache.get(groupIdx);
        const needsWait = this.activeSources.size === 0 || this.nextStartTime <= ctx.currentTime + 0.05;
        if (needsWait) this.callbacks.onBufferingChange(true);

        const synth = cachedPromise ? await cachedPromise : null;
        if (token !== this.runToken || !this.playing) return;
        if (needsWait) this.callbacks.onBufferingChange(false);

        if (!synth || synth.pcm.length === 0) {
          // If something is still playing on the AudioContext, wait until it drains before WebSpeech fallback
          if (this.activeSources.size > 0) return;
          this.currentGroupIdx = groupIdx;
          this.speakWebSpeechGroup(this.groups[groupIdx], token);
          return;
        }

        const group = this.groups[groupIdx];
        const info = this.getSpeakerInfo(group.speakerId);
        const nextGroup = this.groups[groupIdx + 1];
        const baseGapSec = Math.max(0.02, (this.config.voiceSettings.gapMs ?? 80) / 1000);
        const gapSec = nextGroup && nextGroup.blockIndex !== group.endBlockIndex ? baseGapSec + 0.14 : baseGapSec;
        const playbackRate =
          engine === 'kokoro'
            ? 1.0
            : (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0);

        // Apply subtle bass deepening for rough beasts/dragons/monstrous entities (pitch <= 0.86)
        // so creatures like the Three-Tailed Fox sound genuinely heavy and gravelly across all engines!
        const detuneCents =
          info.pitch && info.pitch <= 0.86
            ? Math.round(Math.max(-220, (info.pitch - 1.0) * 900))
            : 0;
        const isBox =
          group.speakerId === 'SYS' ||
          /^[“"']?\[[\s\S]+\][”"']?$/.test((group.text || '').trim());
        const { node, startAt, endAt } = this.schedulePCM(ctx, synth.pcm, synth.sampleRate, gapSec, playbackRate, detuneCents, {
          mode: group.mode,
          speakerId: group.speakerId,
          isBox
        });
        this.activeSources.add(node);
        this.nextGroupToSchedule = groupIdx + 1;

        const primarySeg = this.segments[group.primarySegmentIndex];
        if (primarySeg) {
          this.scheduledQueue.push({
            groupIdx,
            segmentIndex: group.primarySegmentIndex,
            segmentId: primarySeg.segmentId,
            subSegments: group.subSegments,
            modelLabel: synth.modelLabel,
            startAt,
            endAt
          });
        }

        // Emit immediately for the very first active buffer so UI highlights & voice badge stay in exact sync
        if (this.activeSources.size === 1 && primarySeg) {
          this.lastEmittedSegIdx = group.primarySegmentIndex;
          this.currentGroupIdx = groupIdx;
          if (synth.modelLabel && synth.modelLabel !== this.lastEmittedModelLabel) {
            this.lastEmittedModelLabel = synth.modelLabel;
            this.callbacks.onActiveTtsModel?.(synth.modelLabel);
          }
          this.callbacks.onSegmentChange(group.primarySegmentIndex, primarySeg.segmentId);
        }

        // Record stitched PCM (with baked acoustic FX!) + sub-segment timestamps for OPFS cache & highlights
        const fxPcm = await this.bakeAcousticFxOffline(synth.pcm, synth.sampleRate, {
          mode: group.mode,
          speakerId: group.speakerId,
          isBox
        });
        if (token === this.runToken && this.playing) {
          const startMs = Math.round((this.stitchedSamples / synth.sampleRate) * 1000);
          this.stitchedChunks.push(fxPcm);
          this.stitchedSampleRate = synth.sampleRate;
          this.stitchedSamples += fxPcm.length;
          const endMs = Math.round((this.stitchedSamples / synth.sampleRate) * 1000);
          if (primarySeg) {
            const groupDurMs = Math.max(1, endMs - startMs);
            if (group.subSegments.length > 1) {
              for (const sub of group.subSegments) {
                this.stitchedTimestamps.push({
                  segmentIndex: sub.segmentIndex,
                  segmentId: sub.segmentId,
                  startMs: Math.round(startMs + sub.startRatio * groupDurMs),
                  endMs: Math.round(startMs + sub.endRatio * groupDurMs)
                });
              }
            } else {
              this.stitchedTimestamps.push({
                segmentIndex: group.primarySegmentIndex,
                segmentId: primarySeg.segmentId,
                startMs,
                endMs
              });
            }
          }
        }

        // Hardware audio thread fires onended even when tab is backgrounded / timers throttled!
        node.onended = () => {
          this.activeSources.delete(node);
          this.scheduledQueue = this.scheduledQueue.filter((m) => m.groupIdx !== groupIdx);
          if (token !== this.runToken || !this.playing) return;

          // Update highlight to the next queued segment playing right now
          this.syncActiveSegmentToClock();

          if (this.chapterFinishedScheduling && this.activeSources.size === 0) {
            this.finalizeChapterCache();
            if (this.sleepStopAtChapterEnd) {
              this.sleepStopAtChapterEnd = false;
              this.stop(false, false);
              this.callbacks.onSleepTimerEnd?.();
              return;
            }
            this.callbacks.onChapterComplete();
            return;
          }

          // Top up the hardware audio queue immediately
          this.pumpTimeline(token);
        };
      }
    } finally {
      this.pumping = false;
    }
  }

  // Pre-generate, stitch, and pin a full chapter WAV into OPFS for offline listening
  public async synthesizeAndCacheChapter(
    bookId: string,
    chapterIndex: number,
    segments: TextSegment[],
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
    opts?: { forceEngine?: TtsEngineId; pinned?: boolean }
  ): Promise<{ saved: boolean; sizeBytes: number; durationMs: number; error?: string }> {
    const engine = opts?.forceEngine || this.config.voiceSettings.engine;
    if (engine === 'webspeech') {
      return {
        saved: false,
        sizeBytes: 0,
        durationMs: 0,
        error: 'Browser Web Speech cannot record audio files. Switch to Phonon 31M, Kokoro-82M, Gemini TTS, Orpheus, or Edge Proxy.'
      };
    }
    if (!segments.length) {
      return { saved: false, sizeBytes: 0, durationMs: 0, error: 'Chapter has no speakable text.' };
    }

    // Use larger offline chunk sizes to minimize API calls & WASM overhead while keeping live playback snappy!
    const isGemini = engine === 'gemini_tts';
    const isKokoro = engine === 'kokoro';
    const isPhonon = engine === 'phonon';
    const isOrpheus = engine === 'orpheus';
    const maxChunkChars = isGemini
      ? Math.max(1200, Math.min(4800, this.config.voiceSettings.geminiMaxChunkChars || 4600))
      : isOrpheus
        ? 185
        : isKokoro
          ? 320
          : isPhonon
            ? 600
            : 420;
    const geminiSkipSfx = isGemini && this.config.voiceSettings.geminiSkipSfxSplit !== false;
    const isolateSfx = this.config.voiceSettings.sfxEnabled !== false && !geminiSkipSfx;
    const allowMulti = isGemini && !this.config.voiceSettings.geminiHybridMode && this.config.voiceSettings.geminiMultiSpeakerMode !== 'per_speaker';
    const groups = buildMergedPlaybackGroups(
      segments,
      this.config.voiceSettings.mergeSameSpeaker,
      maxChunkChars,
      allowMulti,
      isolateSfx,
      { maxMultiTurns: 24, isolateSpeakerFn: (id) => this.isOtherworldlySpeaker(id) }
    );

    const results: Array<SynthesizedAudio | null> = new Array(groups.length).fill(null);
    let completed = 0;
    let firstError = '';
    const synthAbort = new AbortController();
    const onOuterAbort = () => synthAbort.abort();
    if (signal?.aborted) return { saved: false, sizeBytes: 0, durationMs: 0, error: 'Cancelled' };
    signal?.addEventListener('abort', onOuterAbort, { once: true });

    const synthesizeOne = async (idx: number, pinnedKey?: string): Promise<SynthesizedAudio | null> => {
      const g = groups[idx];
      const info = this.getSpeakerInfo(g.speakerId);

      // Save API calls & bake real CC0 Foley cues directly into offline chapter WAVs!
      if (isolateSfx && g.segmentIndices.length === 1) {
        const first = g.segmentIndices[0];
        const prev = segments.slice(Math.max(0, first - 2), first).map((s) => s.text).join(' ');
        const next = segments.slice(first + 1, Math.min(segments.length, first + 3)).map((s) => s.text).join(' ');
        const sfxMatch = detectContextualSfx(g.text, `${prev} ${next}`);
        if (sfxMatch) {
          const rendered = await renderRealSfxPcm(sfxMatch, this.getAudioContext(), 24000);
          if (rendered && rendered.pcm.length > 0) {
            return { pcm: rendered.pcm, sampleRate: rendered.sampleRate, modelLabel: `SFX (${sfxMatch.kind})` };
          }
        }
      }

      const maxAttempts = isGemini ? 3 : 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (synthAbort.signal.aborted) return null;
        let synth: SynthesizedAudio | null = null;
        if (engine === 'gemini_tts' && this.config.voiceSettings.geminiHybridMode && g.speakerId === 'N' && !g.secondarySpeakerId) {
          const localEng = this.config.voiceSettings.geminiHybridLocalEngine || 'phonon';
          if (localEng === 'kokoro') {
            synth = await this.synthKokoroGroup(g, info);
          } else {
            const tts = await this.ensurePhonon();
            const validVoice = await this.ensurePhononVoice(tts, info.phononVoice);
            const sChunks: Float32Array[] = [];
            for await (const ch of tts.stream(applyGlossaryToText(g.text, this.config.glossary), validVoice ? { voice: validVoice, signal: synthAbort.signal } : { signal: synthAbort.signal })) {
              if (synthAbort.signal.aborted) return null;
              sChunks.push(ch instanceof Float32Array ? ch : new Float32Array(ch));
            }
            const total = sChunks.reduce((s, c) => s + c.length, 0);
            const merged = new Float32Array(total);
            let off = 0;
            for (const c of sChunks) {
              merged.set(c, off);
              off += c.length;
            }
            synth = { pcm: merged, sampleRate: tts.sampleRate || 24000 };
          }
        } else if (engine === 'gemini_tts') {
          synth = await this.synthGeminiGroup(
            g,
            info,
            this.runToken,
            synthAbort.signal,
            pinnedKey ? { pinnedKey, silent: true } : { silent: attempt < maxAttempts }
          );
        } else if (engine === 'phonon') {
          const tts = await this.ensurePhonon();
          const validVoice = await this.ensurePhononVoice(tts, info.phononVoice);
          const sChunks: Float32Array[] = [];
          for await (const ch of tts.stream(applyGlossaryToText(g.text, this.config.glossary), validVoice ? { voice: validVoice, signal: synthAbort.signal } : { signal: synthAbort.signal })) {
            if (synthAbort.signal.aborted) return null;
            sChunks.push(ch instanceof Float32Array ? ch : new Float32Array(ch));
          }
          const total = sChunks.reduce((s, c) => s + c.length, 0);
          const merged = new Float32Array(total);
          let off = 0;
          for (const c of sChunks) {
            merged.set(c, off);
            off += c.length;
          }
          synth = { pcm: merged, sampleRate: tts.sampleRate || 24000 };
        } else if (engine === 'kokoro') synth = await this.synthKokoroGroup(g, info);
        else if (engine === 'orpheus') synth = await this.synthOrpheusGroup(g);
        else if (engine === 'edge') synth = await this.synthEdgeGroup(g, info);

        if (synth && synth.pcm.length > 0) return synth;
        if (attempt < maxAttempts && !synthAbort.signal.aborted) {
          const waitMs = isGemini && /rate limit|429/i.test(this.lastGeminiError) ? 18500 : attempt * 2500;
          await new Promise((r) => setTimeout(r, waitMs));
        }
      }
      return null;
    };

    try {
      const geminiKeys = isGemini
        ? parseGeminiKeyList(this.config.aiSettings.apiKey, this.config.aiSettings.backupApiKeys)
        : [];
      const concurrency =
        isGemini && geminiKeys.length > 1
          ? Math.min(4, geminiKeys.length, groups.length)
          : engine === 'edge'
            ? Math.min(3, groups.length)
            : 1;

      const pending: number[] = groups.map((_, i) => i);
      let activeWorkers = concurrency;
      const runWorker = async (workerSlot: number) => {
        const pinnedKey = isGemini && concurrency > 1 ? geminiKeys[workerSlot] : undefined;
        try {
          while (!synthAbort.signal.aborted && !firstError) {
            const idx = pending.shift();
            if (idx === undefined) break;
            const out = await synthesizeOne(idx, pinnedKey);
            if (synthAbort.signal.aborted) return;
            if (!out || out.pcm.length === 0) {
              // If this parallel worker's key hit its daily cap while other keys are alive, hand the chunk back and retire this worker!
              if (pinnedKey && activeWorkers > 1 && /daily/i.test(this.lastGeminiError)) {
                pending.unshift(idx);
                return;
              }
              const detail = isGemini && this.lastGeminiError ? ` — ${this.lastGeminiError}` : '';
              firstError = `Chunk ${idx + 1}/${groups.length} failed (${engine})${detail}.`;
              synthAbort.abort();
              return;
            }
            results[idx] = out;
            completed += 1;
            onProgress?.(completed, groups.length);
          }
        } finally {
          activeWorkers -= 1;
        }
      };

      await Promise.all(Array.from({ length: concurrency }, (_, slot) => runWorker(slot)));
      if (!firstError && pending.length > 0 && !synthAbort.signal.aborted) {
        const detail = isGemini && this.lastGeminiError ? ` — ${this.lastGeminiError}` : '';
        firstError = `Chunk ${pending[0] + 1}/${groups.length} failed (${engine})${detail}.`;
      }
    } finally {
      signal?.removeEventListener('abort', onOuterAbort);
    }

    if (signal?.aborted) {
      return { saved: false, sizeBytes: 0, durationMs: 0, error: 'Cancelled' };
    }
    if (firstError) {
      return { saved: false, sizeBytes: 0, durationMs: 0, error: firstError };
    }

    const chunks: Float32Array[] = [];
    const timestamps: AudioTimestamp[] = [];
    let sampleRate = 24000;
    let totalSamples = 0;
    const gapSec = Math.max(0.02, (this.config.voiceSettings.gapMs ?? 80) / 1000);

    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const synth = results[i]!;
      sampleRate = synth.sampleRate || 24000;
      const isBox = g.speakerId === 'SYS' || /^[“"']?\[[\s\S]+\][”"']?$/.test((g.text || '').trim());
      const fxPcm = await this.bakeAcousticFxOffline(synth.pcm, sampleRate, {
        mode: g.mode,
        speakerId: g.speakerId,
        isBox
      });
      const startMs = Math.round((totalSamples / sampleRate) * 1000);
      chunks.push(fxPcm);
      totalSamples += fxPcm.length;
      const endMs = Math.round((totalSamples / sampleRate) * 1000);

      const primarySeg = segments[g.primarySegmentIndex];
      if (primarySeg) {
        const gDurMs = Math.max(1, endMs - startMs);
        if (g.subSegments.length > 1) {
          for (const sub of g.subSegments) {
            timestamps.push({
              segmentIndex: sub.segmentIndex,
              segmentId: sub.segmentId,
              startMs: Math.round(startMs + sub.startRatio * gDurMs),
              endMs: Math.round(startMs + sub.endRatio * gDurMs)
            });
          }
        } else {
          timestamps.push({
            segmentIndex: g.primarySegmentIndex,
            segmentId: primarySeg.segmentId,
            startMs,
            endMs
          });
        }
      }

      // Insert tiny natural silence gap between groups
      const nextG = groups[i + 1];
      if (nextG) {
        const extra = nextG.blockIndex !== g.endBlockIndex ? 0.14 : 0;
        const silenceSamples = Math.round((gapSec + extra) * sampleRate);
        if (silenceSamples > 0) {
          chunks.push(new Float32Array(silenceSamples));
          totalSamples += silenceSamples;
        }
      }
    }

    const wavBlob = encodeFloat32ToWavBlob(chunks, sampleRate);
    const durationMs = Math.round((totalSamples / sampleRate) * 1000);
    const record = await saveChapterAudioToOpfs(
      {
        id: `${bookId}::${chapterIndex}`,
        bookId,
        chapterIndex,
        engine,
        durationMs,
        timestamps,
        pinned: opts?.pinned !== false,
        fxVersion: 2
      },
      wavBlob
    );
    if (!record) {
      return {
        saved: false,
        sizeBytes: wavBlob.size,
        durationMs,
        error: 'OPFS storage unavailable in this browser.'
      };
    }
    return { saved: true, sizeBytes: wavBlob.size, durationMs };
  }

  public start(
    bookId: string,
    chapterIndex: number,
    segments: TextSegment[],
    fromSegmentIndex = 0
  ) {
    this.stop(false, true); // Reset timeline while keeping AudioContext & OS media session alive
    if (!segments || segments.length === 0) return;

    this.currentBookId = bookId;
    this.currentChapterIndex = chapterIndex;
    this.segments = segments;
    // Use multiSpeakerVoiceConfig 2-speaker batching up to ~3,000 chars for Gemini TTS (2x-3x fewer API calls!)
    // Keep Kokoro chunks shorter (220 chars) for snappy CPU/WASM generation, and isolate SFX lines so none get swallowed!
    const isGemini = this.config.voiceSettings.engine === 'gemini_tts';
    const isKokoro = this.config.voiceSettings.engine === 'kokoro';
    const isOrpheus = this.config.voiceSettings.engine === 'orpheus';
    const geminiChars = Math.max(1200, Math.min(4800, this.config.voiceSettings.geminiMaxChunkChars || 4200));
    const maxChunkChars = isGemini ? geminiChars : isOrpheus ? 185 : isKokoro ? 180 : 420;
    const mergeEnabled = this.config.voiceSettings.mergeSameSpeaker && this.config.voiceSettings.engine !== 'webspeech';
    const geminiSkipSfxSplit = isGemini && !!this.config.voiceSettings.geminiSkipSfxSplit;
    const isolateSfx = this.config.voiceSettings.sfxEnabled !== false && !geminiSkipSfxSplit;
    const allowMulti = isGemini && !this.config.voiceSettings.geminiHybridMode && this.config.voiceSettings.geminiMultiSpeakerMode !== 'per_speaker';
    const rawGroups = buildMergedPlaybackGroups(segments, mergeEnabled, maxChunkChars, allowMulti, isolateSfx, {
      maxMultiTurns: 24,
      isolateSpeakerFn: (id) => this.isOtherworldlySpeaker(id)
    });

    // If starting mid-chapter on a specific tapped line, rebuild the tail slice so playback begins on
    // the EXACT tapped sentence AND preserves secondarySpeakerId + turns for multi-speaker Gemini TTS!
    if (fromSegmentIndex > 0) {
      const hitIdx = rawGroups.findIndex((g) => g.segmentIndices.includes(fromSegmentIndex));
      if (hitIdx >= 0 && rawGroups[hitIdx].primarySegmentIndex !== fromSegmentIndex) {
        const hit = rawGroups[hitIdx];
        const splitPos = hit.segmentIndices.indexOf(fromSegmentIndex);
        const tailIndices = hit.segmentIndices.slice(splitPos);
        const tailSegs = tailIndices.map((idx) => segments[idx]).filter(Boolean);
        const rebuiltTail = buildMergedPlaybackGroups(
          tailSegs,
          mergeEnabled,
          maxChunkChars,
          allowMulti,
          isolateSfx,
          { maxMultiTurns: 24, isolateSpeakerFn: (id) => this.isOtherworldlySpeaker(id) }
        ).map((g) => {
          const origIndices = g.segmentIndices.map((localIdx) => tailIndices[localIdx]);
          const origSubs = g.subSegments.map((s) => {
            const origIdx = tailIndices[s.segmentIndex];
            return {
              ...s,
              segmentIndex: origIdx,
              segmentId: segments[origIdx]?.segmentId || s.segmentId
            };
          });
          return {
            ...g,
            segmentIndices: origIndices,
            subSegments: origSubs,
            primarySegmentIndex: tailIndices[g.primarySegmentIndex] ?? origIndices[0]
          };
        });
        rawGroups.splice(hitIdx, 1, ...rebuiltTail);
        rawGroups.forEach((g, idx) => { g.groupIndex = idx; });
      }
    }
    this.groups = rawGroups;

    const targetGroupIdx = Math.max(
      0,
      this.groups.findIndex((g) => g.segmentIndices.includes(fromSegmentIndex))
    );
    this.nextGroupToSchedule = targetGroupIdx >= 0 ? targetGroupIdx : 0;
    this.currentGroupIdx = this.nextGroupToSchedule;
    this.lastEmittedSegIdx = -1;
    this.lastEmittedModelLabel = '';
    this.chapterFinishedScheduling = false;
    this.scheduledQueue = [];

    this.stitchedChunks = [];
    this.stitchedTimestamps = [];
    this.stitchedSamples = 0;

    this.playing = true;
    this.webSpeechErrorStreak = 0;
    this.runToken += 1;
    const token = this.runToken;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
    }
    this.callbacks.onPlayingChange(true);
    this.startKeepAlive();
    this.syncAmbient();

    // Check OPFS for a pinned/cached full-chapter WAV first (zero latency, works 100% offline & in background!)
    loadChapterAudioFromOpfs(bookId, chapterIndex)
      .then((cached) => {
        if (token !== this.runToken || !this.playing) return;
        const fxEnabled = this.config.voiceSettings.modeFxEnabled !== false;
        const isStaleUnpinnedDryCache =
          cached && !cached.meta.pinned && fxEnabled && (cached.meta.fxVersion || 0) < 2;
        if (cached && !isStaleUnpinnedDryCache && cached.blob.size > 44 && cached.meta.timestamps?.length) {
          this.stopKeepAlive(); // Cached <audio> element itself holds the OS media session
          this.playCachedChapterAudio(cached.blob, cached.meta.timestamps, cached.meta.engine, fromSegmentIndex, token);
          return;
        }
        this.pumpTimeline(token);
      })
      .catch(() => {
        if (token !== this.runToken || !this.playing) return;
        this.pumpTimeline(token);
      });
  }

  private playCachedChapterAudio(
    blob: Blob,
    timestamps: AudioTimestamp[],
    engineName: string,
    fromSegmentIndex: number,
    token: number
  ) {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.playbackRate = Math.max(0.5, Math.min(2.0, this.config.voiceSettings.globalRate || 1.0));
    this.cachedAudioUrl = url;
    this.cachedAudioEl = audio;
    this.callbacks.onActiveTtsModel?.(`Offline WAV (${engineName})`);

    // Seek to matching segment timestamp if resuming mid-chapter
    const startTs = timestamps.find((t) => t.segmentIndex >= fromSegmentIndex) || timestamps[0];
    if (startTs && startTs.startMs > 0) {
      audio.currentTime = startTs.startMs / 1000;
    }

    let lastEmitted = -1;
    const syncCachedTime = () => {
      if (token !== this.runToken || !this.playing || !this.cachedAudioEl) return;
      const ms = this.cachedAudioEl.currentTime * 1000;
      let match = timestamps[0];
      for (const ts of timestamps) {
        if (ts.startMs <= ms) match = ts;
        else break;
      }
      if (match && match.segmentIndex !== lastEmitted) {
        lastEmitted = match.segmentIndex;
        this.callbacks.onSegmentChange(match.segmentIndex, match.segmentId);
      }
    };
    audio.addEventListener('timeupdate', syncCachedTime);
    this.cachedSyncTimer = window.setInterval(syncCachedTime, 150);

    audio.onended = () => {
      if (token !== this.runToken || !this.playing) return;
      this.cleanupCachedAudio();
      if (this.sleepStopAtChapterEnd) {
        this.sleepStopAtChapterEnd = false;
        this.stop(false, false);
        this.callbacks.onSleepTimerEnd?.();
        return;
      }
      this.callbacks.onChapterComplete();
    };
    audio.onerror = () => {
      if (token !== this.runToken || !this.playing) return;
      this.cleanupCachedAudio();
      this.startKeepAlive();
      this.pumpTimeline(token);
    };

    audio.play().catch(() => {
      if (token !== this.runToken || !this.playing) return;
      this.cleanupCachedAudio();
      this.startKeepAlive();
      this.pumpTimeline(token);
    });
  }

  private cleanupCachedAudio() {
    if (this.cachedSyncTimer !== null) {
      clearInterval(this.cachedSyncTimer);
      this.cachedSyncTimer = null;
    }
    if (this.cachedAudioEl) {
      try {
        this.cachedAudioEl.pause();
        this.cachedAudioEl.src = '';
      } catch {
        // Ignore
      }
      this.cachedAudioEl = null;
    }
    if (this.cachedAudioUrl) {
      URL.revokeObjectURL(this.cachedAudioUrl);
      this.cachedAudioUrl = null;
    }
  }

  public stop(closeContext = true, preserveKeepAlive = false) {
    this.playing = false;
    this.pumping = false;
    this.runToken += 1;
    // Immediately abort any in-flight Gemini HTTP call / retry sleep & reset queue so Play/Jump NEVER deadlocks!
    if (this.geminiCancelSleep) {
      this.geminiCancelSleep();
      this.geminiCancelSleep = null;
    }
    if (this.geminiAbort) {
      try {
        this.geminiAbort.abort('stopped');
      } catch {
        // Ignore
      }
      this.geminiAbort = null;
    }
    this.geminiQueue = Promise.resolve();
    this.callbacks.onPlayingChange(false);
    this.callbacks.onBufferingChange(false);

    for (const id of this.timers) clearTimeout(id);
    this.timers = [];
    if (this.webSpeechKeepAliveTimer !== null) {
      clearInterval(this.webSpeechKeepAliveTimer);
      this.webSpeechKeepAliveTimer = null;
    }
    if (this.sleepFadeIntervalId !== null) {
      clearInterval(this.sleepFadeIntervalId);
      this.sleepFadeIntervalId = null;
    }
    this.stopHighlightTimer();
    this.cleanupCachedAudio();
    this.ambient.stop();
    if (!preserveKeepAlive) {
      this.stopKeepAlive();
    }

    for (const node of this.activeSources) {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already stopped
      }
    }
    this.activeSources.clear();
    this.scheduledQueue = [];
    this.prefetchCache.clear();
    this.nextStartTime = 0;

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    // Cancel pending worker requests
    if (this.kokoroWorker) {
      for (const reqId of this.workerPending.keys()) {
        this.kokoroWorker.postMessage({ type: 'cancel', requestId: reqId });
      }
      this.workerPending.clear();
    }

    if (closeContext && this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  // Quick single-line voice preview for Cast Drawer & AI Voice Finder (falls back to Web Speech cleanly)
  public async previewVoice(
    sampleText: string,
    override: Partial<Pick<SpeakerVoiceInfo, 'voiceId' | 'geminiVoice' | 'phononVoice' | 'kokoroVoice' | 'pitch' | 'speed'>>
  ): Promise<void> {
    const info: SpeakerVoiceInfo = {
      name: 'Preview',
      voiceId: override.voiceId || this.config.voiceSettings.narratorVoiceId || '',
      geminiVoice: override.geminiVoice || 'Charon',
      phononVoice: override.phononVoice || 'Hugh',
      kokoroVoice: override.kokoroVoice || 'am_michael',
      pitch: override.pitch || 1.0,
      speed: override.speed || 1.0,
      badgeColor: 'bg-slate-600'
    };
    const fakeGroup: MergedPlaybackGroup = {
      groupIndex: 0,
      speakerId: 'PREVIEW',
      mode: 'd',
      text: sampleText,
      segmentIndices: [0],
      subSegments: [{ segmentIndex: 0, segmentId: 'preview', startRatio: 0, endRatio: 1 }],
      primarySegmentIndex: 0,
      blockIndex: 0,
      endBlockIndex: 0
    };
    const engine = this.config.voiceSettings.engine;
    try {
      let synth: SynthesizedAudio | null = null;
      if (engine === 'gemini_tts') synth = await this.synthGeminiGroup(fakeGroup, info);
      else if (engine === 'phonon') {
        const tts = await this.ensurePhonon();
        const validVoice = await this.ensurePhononVoice(tts, info.phononVoice);
        const pcm = await tts.synth(applyGlossaryToText(sampleText, this.config.glossary), validVoice ? { voice: validVoice } : undefined);
        synth = { pcm: pcm instanceof Float32Array ? pcm : new Float32Array(pcm), sampleRate: tts.sampleRate || 24000 };
      } else if (engine === 'kokoro') synth = await this.synthKokoroGroup(fakeGroup, info);
      else if (engine === 'orpheus') synth = await this.synthOrpheusGroup(fakeGroup);
      else if (engine === 'edge') synth = await this.synthEdgeGroup(fakeGroup, info);

      if (synth && synth.pcm.length > 0) {
        const ctx = this.getAudioContext();
        const buffer = ctx.createBuffer(1, synth.pcm.length, synth.sampleRate);
        buffer.getChannelData(0).set(synth.pcm);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = Math.max(0.5, Math.min(2.0, info.speed || 1.0));
        if (info.pitch && info.pitch <= 0.86 && 'detune' in src) {
          src.detune.value = Math.round(Math.max(-220, (info.pitch - 1.0) * 900));
        }
        src.connect(ctx.destination);
        src.start();
        return;
      }
    } catch {
      // Fall through to Web Speech preview
    }

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(applyGlossaryToText(sampleText, this.config.glossary));
      const v = this.config.availableVoices.find((x) => x.voiceURI === info.voiceId);
      if (v) u.voice = v;
      u.pitch = Math.max(0.5, Math.min(1.8, info.pitch || 1.0));
      u.rate = Math.max(0.5, Math.min(2.0, (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0)));
      window.speechSynthesis.speak(u);
    }
  }

  public destroy() {
    this.stop(true, false);
    if (this.sleepTimerId !== null) {
      clearTimeout(this.sleepTimerId);
      this.sleepTimerId = null;
    }
    if (this.sleepFadeIntervalId !== null) {
      clearInterval(this.sleepFadeIntervalId);
      this.sleepFadeIntervalId = null;
    }
    this.ambient.stop();
    if (this.onVisibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityHandler);
      this.onVisibilityHandler = null;
    }
    if (this.keepAliveUrl) {
      URL.revokeObjectURL(this.keepAliveUrl);
      this.keepAliveUrl = null;
    }
    this.keepAliveEl = null;
    try {
      this.phononInstance?.dispose?.();
    } catch {
      // Ignore
    }
    this.phononInstance = null;
    if (this.kokoroWorker) {
      this.kokoroWorker.terminate();
      this.kokoroWorker = null;
    }
  }
}
