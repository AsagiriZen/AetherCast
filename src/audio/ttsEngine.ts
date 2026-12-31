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
  alignSubSegmentsToPcmSilence,
  buildGeminiLegacyTranscript,
  buildGeminiMultiSpeakerParts,
  buildMergedPlaybackGroups,
  decodeGeminiAudioBase64,
  encodeFloat32ToWavBlob,
  estimateSpeechWeight,
  findSilenceSplitPoints,
  modeToGeminiStyle,
  pickDistinctGeminiVoice,
  remapRebuiltTailGroup,
  sanitizeAndFadePcm,
  type MergedPlaybackGroup,
  type MergedSubSegment
} from './audioUtils';
import { PHONON_VOICE_IDS, PHONON_VOICE_REPO_BASE } from './voiceCatalog';
import { detectContextualSfx, detectInlineSfx, renderRealSfxPcm, setSfxMasterVolume } from './sfxEngine';
import { AmbientSoundscapeEngine, detectAmbientFromText, detectAmbientMixFromText, type ResolvedAmbient } from './ambientEngine';
import { applyGlossaryToText } from './glossary';
import {
  getLastGoodGeminiKeyIndex,
  isGeminiKeyReady,
  markGeminiKeyCooldown,
  parseGeminiKeyList,
  recordGeminiKeySuccess,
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
  kokoroVoiceBlend?: string;
  actingProfile?: string;
  pitch: number;
  depth?: number; // -8..+4 semitones deep/beast shift + low-shelf bass boost
  speed: number;
  volumeDb?: number;
  pan?: number;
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
  onPrepareNextChapter?: (bookId: string, currentChapterIndex: number) => void;
}

interface HistoryAudioEntry {
  groupIdx: number;
  pcm: Float32Array;
  sampleRate: number;
  playbackRate: number;
  detuneCents: number;
  gapSec: number;
  fx?: { mode: TextSegment['mode']; speakerId: string; isBox?: boolean; isNarration?: boolean; depth?: number; volumeDb?: number; pan?: number; skipFx?: boolean };
  subSegments: MergedPlaybackGroup['subSegments'];
  primarySegmentIndex: number;
  segmentId: string;
  modelLabel?: string;
  startAt: number;
  endAt: number;
  durationSec: number;
}

interface SynthesizedAudio {
  pcm: Float32Array;
  sampleRate: number;
  modelLabel?: string;
  fxAlreadyBaked?: boolean;
  exactSubSegments?: MergedSubSegment[]; // Actual measured slice timings so highlight never jumps ahead of audio!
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
  private masterEqLow: BiquadFilterNode | null = null;
  private masterEqMid: BiquadFilterNode | null = null;
  private masterEqHigh: BiquadFilterNode | null = null;
  private reverbSamples: { sampleRate: number; data: Float32Array } | null = null;
  private reverbBuffer: AudioBuffer | null = null;
  private ambient = new AmbientSoundscapeEngine();
  private chapterEnvironment: ResolvedAmbient = 'none';
  private chapterEmotions: Record<string, string> = {};
  private lastMidAmbientCheckSeg = -999;
  private narratorMergedCharId: string | null = null;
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
  private paused = false;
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
  private recentHistory: HistoryAudioEntry[] = [];
  private nextChPrefetchRequested = -1;
  private nextChPrefetchAbort: AbortController | null = null;
  private nextChPrefetchPromise: Promise<{ bookId: string; chapterIndex: number; synth: SynthesizedAudio } | null> | null = null;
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
  private groupRetryCount = new Map<number, number>();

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
  private cachedMediaSource: MediaElementAudioSourceNode | null = null;
  private cachedSyncTimer: number | null = null;

  // Single-flight voice preview state (prevents overlapping clicks & allows instant cancel)
  private previewReqId = 0;
  private previewAudioEl: HTMLAudioElement | null = null;
  private previewBufferSource: AudioBufferSourceNode | null = null;
  private previewBufferCache = new Map<string, AudioBuffer>();
  private geminiKeyIdxLoaded = false;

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
    }, 60);
  }

  private stopHighlightTimer() {
    if (this.highlightSyncTimer !== null) {
      clearInterval(this.highlightSyncTimer);
      this.highlightSyncTimer = null;
    }
  }

  private syncActiveSegmentToClock() {
    if (!this.ctx || !this.scheduledQueue.length) return;
    // Subtract real output latency (wired ~40ms, Bluetooth ~150-300ms) so highlight matches what you HEAR!
    const outLatency = Math.min(0.45, Math.max(0, (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)));
    const now = Math.max(0, this.ctx.currentTime - outLatency);
    // Never jump early into the next chunk while sitting inside an inter-chunk silence gap!
    const active = this.scheduledQueue.find((m) => m.startAt <= now && now <= m.endAt);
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

      // Mid-chapter ambient crossfade: smoothly transition soundscapes as scenes shift (rain -> battle -> temple)
      if (
        this.config.voiceSettings.ambientEnabled &&
        (this.config.voiceSettings.ambientMode || 'auto') === 'auto' &&
        this.config.voiceSettings.midChapterAmbient !== false &&
        targetSegIdx - this.lastMidAmbientCheckSeg >= 8
      ) {
        this.lastMidAmbientCheckSeg = targetSegIdx;
        const winStart = Math.max(0, targetSegIdx - 4);
        const winEnd = Math.min(this.segments.length, targetSegIdx + 12);
        const windowText = this.segments.slice(winStart, winEnd).map((s) => s.text).join(' ');
        const mix = detectAmbientMixFromText(windowText);
        if (mix.primary !== 'none' && mix.primary !== this.chapterEnvironment && this.ctx) {
          this.chapterEnvironment = mix.primary;
          this.syncAmbient(windowText);
        }
      }
    }
  }

  public updateConfig(next: FullCastAudioEngine['config']) {
    this.config = next;
    setSfxMasterVolume(next.voiceSettings.sfxVolume ?? 1.0);
    this.applyMasterEq();
    this.syncAmbient();
  }

  public setChapterEmotions(emotions: Record<string, string> | undefined) {
    this.chapterEmotions = emotions || {};
  }

  // Subtle 0.65s harmonic chime stinger when moving to a new chapter during continuous listening
  public playChapterStinger() {
    if (!this.config.voiceSettings.chapterStingers) return;
    try {
      const ctx = this.getAudioContext();
      const dest = this.masterGain || ctx.destination;
      const now = ctx.currentTime + 0.02;
      const freqs = [392.0, 587.33]; // Warm G4 + D5 fifth chime
      for (let i = 0; i < freqs.length; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freqs[i];
        gain.gain.setValueAtTime(0.0001, now + i * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.045, now + i * 0.09 + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.72);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(now + i * 0.09);
        osc.stop(now + i * 0.09 + 0.76);
      }
    } catch {
      // Ignore
    }
  }

  // Interactive FX audition helper (0 API calls — reuses bundled /voices/gemini/charon.wav!)
  public async auditionFxSample(
    fxKind: 'none' | 'thought' | 'telepathy' | 'ethereal' | 'crystalline' | 'radio' | 'hall' | 'narration_intimate' | 'dialogue_projected',
    voiceSlug = 'charon'
  ): Promise<void> {
    this.stopPreview();
    const myReq = this.previewReqId;
    const slug = (voiceSlug || 'charon').trim().toLowerCase();
    try {
      const ctx = this.getAudioContext();
      let buffer = this.previewBufferCache.get(slug);
      if (!buffer) {
        const res = await fetch(`/voices/gemini/${encodeURIComponent(slug)}.wav`);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        if (myReq !== this.previewReqId) return;
        buffer = await ctx.decodeAudioData(arr);
        this.previewBufferCache.set(slug, buffer);
      }
      if (myReq !== this.previewReqId) return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const fxScale = Math.max(0.2, Math.min(2.0, this.config.voiceSettings.modeFxIntensity ?? 1.0));
      const extraNodes = this.connectAcousticFx(ctx, src, ctx.destination, fxKind, fxScale, 0);
      this.previewBufferSource = src;
      src.onended = () => {
        for (const n of extraNodes) {
          try { n.disconnect(); } catch { /* Ignore */ }
        }
        if (this.previewBufferSource === src) this.previewBufferSource = null;
      };
      src.start();
    } catch {
      // Ignore
    }
  }

  public clearChunkCache() {
    this.geminiChunkCache.clear();
    if (this.nextChPrefetchAbort) {
      try { this.nextChPrefetchAbort.abort('cleared'); } catch { /* ignore */ }
      this.nextChPrefetchAbort = null;
    }
    this.nextChPrefetchPromise = null;
    this.nextChPrefetchRequested = -1;
    this.paused = false;
  }

  public isPaused(): boolean {
    return this.paused && !this.playing;
  }

  // Pre-synthesize Group 0 of the NEXT chapter in the background while the current chapter finishes,
  // slashing chapter-transition dead air from ~8-15s down to ~0ms!
  public prefetchChapterStart(bookId: string, chapterIndex: number, segments: TextSegment[]) {
    if (!segments?.length) return;
    if (this.config.voiceSettings.engine !== 'gemini_tts') return;
    // Never queue a background next-chapter call while the current chapter is still buffering!
    if (this.activeSources.size === 0) return;
    const grpCfg = this.buildGroupingConfig();
    const groups = buildMergedPlaybackGroups(
      segments,
      grpCfg.mergeEnabled,
      grpCfg.maxChunkChars,
      grpCfg.allowMulti,
      grpCfg.isolateSfx,
      grpCfg.grpOpts
    );
    const first = groups[0];
    if (!first) return;
    if (this.nextChPrefetchAbort) {
      try { this.nextChPrefetchAbort.abort('replaced'); } catch { /* ignore */ }
    }
    const info = this.getSpeakerInfo(first.speakerId);
    const ac = new AbortController();
    this.nextChPrefetchAbort = ac;
    // Run silently using offlineSignal so it NEVER cancels the currently playing chapter's HTTP call!
    const p = this.synthGeminiGroup(first, info, this.runToken, ac.signal, { silent: true })
      .then((synth) => (synth && synth.pcm.length > 0 ? { bookId, chapterIndex, synth } : null))
      .catch(() => null);
    this.nextChPrefetchPromise = p;
  }

  private buildGroupingConfig() {
    const isGemini = this.config.voiceSettings.engine === 'gemini_tts';
    const isKokoro = this.config.voiceSettings.engine === 'kokoro';
    const isOrpheus = this.config.voiceSettings.engine === 'orpheus';
    const quotaMode = this.config.voiceSettings.geminiQuotaMode || 'balanced';
    const defaultGeminiChars = quotaMode === 'ultra_saver' ? 3000 : 2200;
    const geminiChars = Math.max(900, Math.min(3200, this.config.voiceSettings.geminiMaxChunkChars || defaultGeminiChars));
    const maxChunkChars = isGemini ? geminiChars : isOrpheus ? 185 : isKokoro ? 180 : 420;
    const mergeEnabled = this.config.voiceSettings.mergeSameSpeaker && this.config.voiceSettings.engine !== 'webspeech';
    const smartSplice = isGemini && quotaMode !== 'full_fx';
    const includeSfx = this.config.voiceSettings.sfxEnabled !== false;
    const isolateSfx = includeSfx && !smartSplice && !(isGemini && this.config.voiceSettings.geminiSkipSfxSplit);
    const isolateFxModes = !isGemini || quotaMode === 'full_fx';
    const hybridOn = isGemini && !!this.config.voiceSettings.geminiHybridMode && !this.narratorMergedCharId;
    const allowMulti =
      isGemini &&
      this.config.voiceSettings.geminiMultiSpeakerMode !== 'per_speaker' &&
      (smartSplice || !hybridOn);
    const grpOpts = {
      maxMultiTurns: quotaMode === 'ultra_saver' ? 14 : 10,
      isolateSpeakerFn: (id: string) => quotaMode !== 'ultra_saver' && this.isOtherworldlySpeaker(id),
      isolateFxModes,
      narratorAliasId: this.narratorMergedCharId,
      smartSplice,
      overflowLocalSpeaker: isGemini && smartSplice && (this.config.voiceSettings.geminiOverflowToLocal !== false),
      hybridLocalNarrator: hybridOn && smartSplice,
      includeSfx,
      kwangStyle: this.config.voiceSettings.kwangStyle
    };
    return { isGemini, maxChunkChars, mergeEnabled, allowMulti, isolateSfx, grpOpts };
  }

  // True instant pause: suspends AudioContext / cached <audio> WITHOUT aborting or re-splitting
  // the active chunk, so resuming costs 0 API calls and preserves the EXACT mood & voice!
  public pause() {
    if (!this.playing) return;
    if (this.usingWebSpeech) {
      this.stop(false);
      return;
    }
    if (this.cachedAudioEl) {
      this.playing = false;
      this.paused = true;
      this.stopHighlightTimer();
      try {
        this.cachedAudioEl.pause();
      } catch {
        // Ignore
      }
      this.ambient.stop();
      this.callbacks.onPlayingChange(false);
      this.callbacks.onBufferingChange(false);
      return;
    }
    if (this.ctx && this.ctx.state !== 'closed' && this.activeSources.size > 0) {
      this.playing = false;
      this.paused = true;
      this.stopHighlightTimer();
      this.ctx.suspend().catch(() => {});
      this.ambient.stop();
      this.callbacks.onPlayingChange(false);
      this.callbacks.onBufferingChange(false);
      return;
    }
    // Nothing actively scheduled yet (e.g. stopped mid-buffer) — clean stop
    this.stop(false);
  }

  public resume(): boolean {
    if (!this.paused || this.playing) return false;
    if (this.cachedAudioEl) {
      this.paused = false;
      this.playing = true;
      this.cachedAudioEl.play().catch(() => {});
      this.callbacks.onPlayingChange(true);
      this.syncAmbient();
      return true;
    }
    if (this.ctx && this.ctx.state !== 'closed' && this.activeSources.size > 0) {
      this.paused = false;
      this.playing = true;
      this.ctx.resume().catch(() => {});
      this.startHighlightTimer();
      this.callbacks.onPlayingChange(true);
      this.syncAmbient();
      this.pumpTimeline(this.runToken);
      return true;
    }
    this.paused = false;
    return false;
  }

  public setChapterEnvironment(env: ResolvedAmbient) {
    this.chapterEnvironment = env || 'none';
    this.syncAmbient();
  }

  public setNarratorMerge(charId: string | null | undefined) {
    this.narratorMergedCharId = charId || null;
  }

  private resolveTargetAmbient(): ResolvedAmbient {
    const vs = this.config.voiceSettings;
    if (!vs.ambientEnabled) return 'none';
    const mode = vs.ambientMode || 'auto';
    return mode === 'auto' ? this.chapterEnvironment : mode;
  }

  public syncAmbient(sampleText?: string) {
    if (!this.playing) {
      this.ambient.stop();
      return;
    }
    const vs = this.config.voiceSettings;
    const target = this.resolveTargetAmbient();
    const vol1 = vs.ambientVolume ?? 0.34;
    if (target === 'none') {
      this.ambient.stop();
      return;
    }
    const ctx = this.getAudioContext();
    const dest = this.masterGain || ctx.destination;

    if (vs.ambientAutoMix && (vs.ambientMode || 'auto') === 'auto') {
      const text = sampleText || this.segments.slice(0, 24).map((s) => s.text).join(' ');
      const mix = detectAmbientMixFromText(text);
      const p = mix.primary !== 'none' ? mix.primary : target;
      const s = mix.secondary !== 'none' && mix.secondary !== p ? mix.secondary : 'none';
      this.ambient.setDualTarget(ctx, p, s, vol1, vol1 * (mix.secondaryRatio || 0.45), dest);
      return;
    }

    const layer2Mode = vs.ambientLayer2Mode && vs.ambientLayer2Mode !== 'auto' ? vs.ambientLayer2Mode : 'none';
    const vol2 = vs.ambientLayer2Volume ?? 0.16;
    if (layer2Mode !== 'none' && layer2Mode !== target && vol2 > 0.001) {
      this.ambient.setDualTarget(ctx, target, layer2Mode, vol1, vol2, dest);
    } else {
      this.ambient.setTarget(ctx, target, vol1, dest);
    }
  }

  public applyMasterEq() {
    if (!this.masterEqLow || !this.masterEqMid || !this.masterEqHigh) return;
    const preset = this.config.voiceSettings.masterEqPreset || 'flat';
    if (preset === 'warm_night') {
      this.masterEqLow.gain.value = 3.0;
      this.masterEqMid.gain.value = -1.0;
      this.masterEqHigh.gain.value = -3.5;
    } else if (preset === 'crisp_speech') {
      this.masterEqLow.gain.value = -2.0;
      this.masterEqMid.gain.value = 2.8;
      this.masterEqHigh.gain.value = 2.2;
    } else if (preset === 'vocal_boost') {
      this.masterEqLow.gain.value = -1.5;
      this.masterEqMid.gain.value = 4.2;
      this.masterEqHigh.gain.value = 1.0;
    } else {
      this.masterEqLow.gain.value = 0;
      this.masterEqMid.gain.value = 0;
      this.masterEqHigh.gain.value = 0;
    }
  }

  private pruneRecentHistory(nowSec: number) {
    // Keep at least 40s of already-played audio in RAM so repeated -10s rewinds cost 0 API calls!
    const keepAfter = nowSec - 45;
    while (this.recentHistory.length > 1 && this.recentHistory[0].endAt < keepAfter) {
      this.recentHistory.shift();
    }
  }

  private createScheduledSourceForHistory(
    ctx: AudioContext,
    entry: HistoryAudioEntry,
    whenSec: number,
    wallOffsetSec: number,
    token: number
  ) {
    const buffer = ctx.createBuffer(1, Math.max(1, entry.pcm.length), entry.sampleRate);
    buffer.getChannelData(0).set(entry.pcm);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = Math.max(0.5, Math.min(3.0, entry.playbackRate));
    if (entry.detuneCents !== 0 && 'detune' in src) {
      src.detune.value = Math.max(-900, Math.min(450, entry.detuneCents));
    }
    const detuneRate = entry.detuneCents !== 0 ? Math.pow(2, entry.detuneCents / 1200) : 1.0;
    const rateMult = src.playbackRate.value * detuneRate;
    const bufferOffsetSec = Math.max(0, Math.min(Math.max(0, buffer.duration - 0.04), wallOffsetSec * rateMult));

    const baseDest = this.masterGain || ctx.destination;
    const extraNodes: AudioNode[] = [];
    let finalDest: AudioNode = baseDest;
    const fx = entry.fx;
    const volDb = Math.max(-6, Math.min(6, fx?.volumeDb || 0));
    const panVal = Math.max(-0.6, Math.min(0.6, fx?.pan || 0));
    if (Math.abs(volDb) > 0.05) {
      const trim = ctx.createGain();
      trim.gain.value = Math.pow(10, volDb / 20);
      trim.connect(finalDest);
      extraNodes.push(trim);
      finalDest = trim;
    }
    if (Math.abs(panVal) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = panVal;
      panner.connect(finalDest);
      extraNodes.push(panner);
      finalDest = panner;
    }
    const fxScale = Math.max(0, Math.min(2.0, this.config.voiceSettings.modeFxIntensity ?? 1.0));
    const fxOn = !fx?.skipFx && this.config.voiceSettings.modeFxEnabled !== false && fxScale > 0;
    const kind = fxOn ? this.getFxKind(fx) : 'none';
    const depth = fx?.skipFx ? 0 : (fx?.depth || 0);
    const bassBoostDb = fx?.skipFx ? 0 : (depth <= -2 ? Math.min(9, Math.abs(depth) * 1.4) : entry.detuneCents <= -200 ? 4.5 : 0);
    extraNodes.push(...this.connectAcousticFx(ctx, src, finalDest, kind, fxScale, bassBoostDb));

    src.addEventListener('ended', () => {
      for (const n of extraNodes) {
        try { n.disconnect(); } catch { /* ignore */ }
      }
    });

    const virtualStart = whenSec - wallOffsetSec;
    const virtualEnd = virtualStart + entry.durationSec;
    entry.startAt = virtualStart;
    entry.endAt = virtualEnd;

    src.start(whenSec, bufferOffsetSec);
    this.activeSources.add(src);
    this.scheduledQueue.push({
      groupIdx: entry.groupIdx,
      segmentIndex: entry.primarySegmentIndex,
      segmentId: entry.segmentId,
      subSegments: entry.subSegments,
      modelLabel: entry.modelLabel,
      startAt: virtualStart,
      endAt: virtualEnd
    });

    src.onended = () => {
      this.activeSources.delete(src);
      this.ambient.setDucking(this.activeSources.size > 0);
      this.scheduledQueue = this.scheduledQueue.filter((m) => m.groupIdx !== entry.groupIdx);
      if (token !== this.runToken || !this.playing) return;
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
      } else {
        this.pumpTimeline(token);
      }
    };
    return virtualEnd;
  }

  public rewindSeconds(sec = 10) {
    if (this.cachedAudioEl) {
      const dur = Number.isFinite(this.cachedAudioEl.duration) ? this.cachedAudioEl.duration : Infinity;
      this.cachedAudioEl.currentTime = Math.max(0, Math.min(dur, this.cachedAudioEl.currentTime - sec));
      return;
    }
    if ((!this.playing && !this.paused) || !this.segments.length) return;

    // Instant ZERO-API-CALL seek inside the rolling 30-45s played audio history buffer!
    if (this.ctx && this.ctx.state !== 'closed' && this.recentHistory.length > 0) {
      const outLat = Math.min(0.45, Math.max(0, (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0)));
      const now = Math.max(0, this.ctx.currentTime - outLat);
      const targetTime = now - sec;
      const lastEntry = this.recentHistory[this.recentHistory.length - 1];

      // Allow rewind anywhere inside (or clamped to start of) history, and forward within already-scheduled history
      const canSeekInHistory = sec >= 0 || targetTime < lastEntry.endAt - 0.1;
      if (canSeekInHistory) {
        let hitIdx = this.recentHistory.findIndex((e) => targetTime >= e.startAt && targetTime < e.endAt + e.gapSec);
        if (hitIdx < 0) {
          hitIdx = targetTime < this.recentHistory[0].startAt ? 0 : this.recentHistory.length - 1;
        }
        const entry0 = this.recentHistory[hitIdx];
        const offset0 = Math.max(0, Math.min(Math.max(0, entry0.durationSec - 0.08), targetTime - entry0.startAt));

        // Cancel existing audio nodes WITHOUT touching geminiChunkCache, prefetchCache, or recentHistory!
        this.runToken += 1;
        const token = this.runToken;
        this.pumping = false;
        for (const node of this.activeSources) {
          try {
            node.onended = null;
            node.stop();
            node.disconnect();
          } catch {
            // Ignore
          }
        }
        this.activeSources.clear();
        this.scheduledQueue = [];

        let cursor = this.ctx.currentTime + 0.02;
        for (let h = hitIdx; h < this.recentHistory.length; h++) {
          const e = this.recentHistory[h];
          const off = h === hitIdx ? offset0 : 0;
          const vEnd = this.createScheduledSourceForHistory(this.ctx, e, cursor, off, token);
          cursor = vEnd + e.gapSec;
        }
        this.nextStartTime = cursor;
        this.nextGroupToSchedule = lastEntry.groupIdx + 1;
        this.chapterFinishedScheduling = this.nextGroupToSchedule >= this.groups.length;

        // Emit the exact rewound line immediately so UI highlight jumps instantaneously!
        const frac = entry0.durationSec > 0 ? Math.max(0, Math.min(1, offset0 / entry0.durationSec)) : 0;
        const hitSub =
          entry0.subSegments.find((s) => frac >= s.startRatio && frac <= s.endRatio) ||
          entry0.subSegments[0];
        if (hitSub) {
          this.lastEmittedSegIdx = hitSub.segmentIndex;
          this.currentGroupIdx = entry0.groupIdx;
          this.callbacks.onSegmentChange(hitSub.segmentIndex, hitSub.segmentId);
        }
        if (this.playing) {
          this.startHighlightTimer();
          this.pumpTimeline(token);
        }
        return;
      }
    }

    // Fallback (only when forwarding past buffered audio or with no history yet)
    const approxStep = Math.sign(sec) * Math.max(1, Math.round(Math.abs(sec) / 5));
    const target = Math.max(0, Math.min(this.segments.length - 1, (this.lastEmittedSegIdx >= 0 ? this.lastEmittedSegIdx : 0) - approxStep));
    this.start(this.currentBookId, this.currentChapterIndex, this.segments, target);
  }

  public forwardSeconds(sec = 10) {
    this.rewindSeconds(-Math.abs(sec));
  }

  public previewAmbient(env: ResolvedAmbient, volume: number) {
    if (env === 'none') {
      this.ambient.stop();
      return;
    }
    const ctx = this.getAudioContext();
    this.ambient.setTarget(ctx, env, volume, this.masterGain || ctx.destination);
  }

  // Live speed update without restarting synthesis! (0.5x – 3.0x)
  public setLiveGlobalRate(rate: number) {
    const clamped = Math.max(0.5, Math.min(3.0, rate || 1.0));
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

  private getFxKind(fx?: { mode: TextSegment['mode']; speakerId: string; isBox?: boolean; isNarration?: boolean }):
    'telepathy' | 'ethereal' | 'crystalline' | 'radio' | 'hall' | 'thought' | 'whisper' | 'narration_intimate' | 'dialogue_projected' | 'none' {
    if (!fx) return 'none';
    if (fx.isBox) {
      const boxStyle = this.config.voiceSettings.boxFxStyle || 'telepathy';
      return boxStyle === 'off' ? 'none' : boxStyle;
    }
    if (this.isOtherworldlySpeaker(fx.speakerId)) return 'hall';
    if (fx.mode === 't') return 'thought';
    if (fx.mode === 'w') return 'whisper';
    // 1st-person merged MC separation (0 extra API calls!):
    // Narration = warm close-mic storytelling voice; spoken dialogue = crisp forward room presence
    if (this.narratorMergedCharId && fx.speakerId === this.narratorMergedCharId && fx.mode === 'd') {
      return fx.isNarration ? 'narration_intimate' : 'dialogue_projected';
    }
    return 'none';
  }

  // Trim excessive leading/trailing silence edges returned by cloud TTS engines (cuts dead-air pauses!)
  private trimEdgeSilence(pcm: Float32Array, sampleRate: number, threshold = 0.009): Float32Array {
    if (pcm.length < sampleRate * 0.15) return pcm;
    const pad = Math.round(sampleRate * 0.025); // Keep 25 ms natural breath padding
    let start = 0;
    while (start < pcm.length - 1 && Math.abs(pcm[start]) < threshold) start++;
    let end = pcm.length - 1;
    while (end > start && Math.abs(pcm[end]) < threshold) end--;
    if (end <= start) return pcm;
    start = Math.max(0, start - pad);
    end = Math.min(pcm.length, end + pad);
    if (start === 0 && end === pcm.length) return pcm;
    return pcm.slice(start, end);
  }

  private connectAcousticFx(
    ctx: BaseAudioContext,
    src: AudioNode,
    dest: AudioNode,
    kind: 'telepathy' | 'ethereal' | 'crystalline' | 'radio' | 'hall' | 'thought' | 'whisper' | 'narration_intimate' | 'dialogue_projected' | 'none',
    fxScale: number,
    bassBoostDb = 0
  ): AudioNode[] {
    const nodes: AudioNode[] = [];
    // Optional low-shelf bass boost for deep / beast voices (makes monsters/dragons genuinely gravelly & heavy!)
    let input: AudioNode = src;
    if (bassBoostDb > 0.5) {
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'lowshelf';
      shelf.frequency.value = 175;
      shelf.gain.value = Math.min(10, bassBoostDb);
      src.connect(shelf);
      nodes.push(shelf);
      input = shelf;
    }

    if (kind === 'telepathy') {
      // Crisp focused spirit-sense voice transmission (intimate, NO muddy cathedral tail!)
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 240;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3900;
      const dry = ctx.createGain();
      dry.gain.value = Math.max(0.55, 1 - 0.1 * fxScale);
      const delay = ctx.createDelay(0.25);
      delay.delayTime.value = 0.068;
      const wet = ctx.createGain();
      wet.gain.value = Math.min(0.45, 0.16 * fxScale);
      input.connect(hp);
      hp.connect(lp);
      lp.connect(dry);
      dry.connect(dest);
      lp.connect(delay);
      delay.connect(wet);
      wet.connect(dest);
      nodes.push(hp, lp, dry, delay, wet);
      return nodes;
    }
    if (kind === 'ethereal') {
      // Airy dual micro-echo spirit transmission shimmer
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 310;
      const dry = ctx.createGain();
      dry.gain.value = 0.85;
      const d1 = ctx.createDelay(0.25);
      d1.delayTime.value = 0.052;
      const d2 = ctx.createDelay(0.3);
      d2.delayTime.value = 0.118;
      const g1 = ctx.createGain();
      g1.gain.value = Math.min(0.38, 0.15 * fxScale);
      const g2 = ctx.createGain();
      g2.gain.value = Math.min(0.28, 0.11 * fxScale);
      input.connect(hp);
      hp.connect(dry);
      dry.connect(dest);
      hp.connect(d1);
      d1.connect(g1);
      g1.connect(dest);
      hp.connect(d2);
      d2.connect(g2);
      g2.connect(dest);
      nodes.push(hp, dry, d1, d2, g1, g2);
      return nodes;
    }
    if (kind === 'crystalline') {
      // Spirit-stone / glass bell resonance
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 360;
      const peak = ctx.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.value = 2400;
      peak.Q.value = 1.6;
      peak.gain.value = Math.min(8, 4.5 * fxScale);
      const d = ctx.createDelay(0.25);
      d.delayTime.value = 0.075;
      const wet = ctx.createGain();
      wet.gain.value = Math.min(0.4, 0.14 * fxScale);
      const dry = ctx.createGain();
      dry.gain.value = 0.9;
      input.connect(hp);
      hp.connect(peak);
      peak.connect(dry);
      dry.connect(dest);
      peak.connect(d);
      d.connect(wet);
      wet.connect(dest);
      nodes.push(hp, peak, dry, d, wet);
      return nodes;
    }
    if (kind === 'radio') {
      // Clean system / comm-badge voice filter
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1450;
      bp.Q.value = 0.65;
      const gain = ctx.createGain();
      gain.gain.value = 1.35;
      input.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      nodes.push(bp, gain);
      return nodes;
    }
    if (kind === 'hall') {
      // Ancient / celestial / beast / spirit entities: deep hall reverb
      const dry = ctx.createGain();
      dry.gain.value = Math.max(0.45, 1 - 0.16 * fxScale);
      const conv = ctx.createConvolver();
      conv.buffer = this.getReverbBuffer(ctx);
      const wet = ctx.createGain();
      wet.gain.value = Math.min(0.85, 0.32 * fxScale);
      input.connect(dry);
      dry.connect(dest);
      input.connect(conv);
      conv.connect(wet);
      wet.connect(dest);
      nodes.push(dry, conv, wet);
      return nodes;
    }
    if (kind === 'thought') {
      // Internal thought: intimate airy band-limit + subtle short reflection (NO long repeating echo!)
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 190;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      const dry = ctx.createGain();
      dry.gain.value = Math.max(0.58, 1 - 0.12 * fxScale);
      const delay = ctx.createDelay(0.25);
      delay.delayTime.value = 0.085;
      const echoWet = ctx.createGain();
      echoWet.gain.value = Math.min(0.4, 0.14 * fxScale);
      const conv = ctx.createConvolver();
      conv.buffer = this.getReverbBuffer(ctx);
      const revWet = ctx.createGain();
      revWet.gain.value = Math.min(0.38, 0.14 * fxScale);
      input.connect(hp);
      hp.connect(lp);
      lp.connect(dry);
      dry.connect(dest);
      lp.connect(delay);
      delay.connect(echoWet);
      echoWet.connect(dest);
      lp.connect(conv);
      conv.connect(revWet);
      revWet.connect(dest);
      nodes.push(hp, lp, dry, delay, echoWet, conv, revWet);
      return nodes;
    }
    if (kind === 'whisper') {
      // Whisper: slightly softer presence
      const wg = ctx.createGain();
      wg.gain.value = Math.max(0.42, Math.min(1.0, 1 - 0.26 * fxScale));
      input.connect(wg);
      wg.connect(dest);
      nodes.push(wg);
      return nodes;
    }
    if (kind === 'narration_intimate') {
      // 1st-person MC narration: close-mic proximity warmth, relaxed upper-mids, slightly softer level
      const s = Math.min(1.4, Math.max(0.3, fxScale));
      const warm = ctx.createBiquadFilter();
      warm.type = 'lowshelf';
      warm.frequency.value = 160;
      warm.gain.value = 2.4 * s;
      const relax = ctx.createBiquadFilter();
      relax.type = 'peaking';
      relax.frequency.value = 2600;
      relax.Q.value = 0.9;
      relax.gain.value = -2.4 * s;
      const soften = ctx.createBiquadFilter();
      soften.type = 'highshelf';
      soften.frequency.value = 6200;
      soften.gain.value = -1.8 * s;
      const g = ctx.createGain();
      g.gain.value = Math.max(0.80, 1 - 0.11 * s);
      input.connect(warm);
      warm.connect(relax);
      relax.connect(soften);
      soften.connect(g);
      g.connect(dest);
      nodes.push(warm, relax, soften, g);
      return nodes;
    }
    if (kind === 'dialogue_projected') {
      // 1st-person MC spoken dialogue: open-air clarity, light HP cleanup, subtle 16ms room reflection
      const s = Math.min(1.4, Math.max(0.3, fxScale));
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 95;
      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 2900;
      presence.Q.value = 1.0;
      presence.gain.value = 2.0 * s;
      const dry = ctx.createGain();
      dry.gain.value = 1.03;
      const refl = ctx.createDelay(0.1);
      refl.delayTime.value = 0.016;
      const reflGain = ctx.createGain();
      reflGain.gain.value = Math.min(0.12, 0.075 * s);
      input.connect(hp);
      hp.connect(presence);
      presence.connect(dry);
      dry.connect(dest);
      presence.connect(refl);
      refl.connect(reflGain);
      reflGain.connect(dest);
      nodes.push(hp, presence, dry, refl, reflGain);
      return nodes;
    }
    input.connect(dest);
    return nodes;
  }

  // Render exact acoustic FX & bass depth into a PCM buffer via OfflineAudioContext so stitched OPFS WAVs
  // (and exported .wav files) keep spirit-comm FX, thought reflection, beast depth, and whisper gain!
  private async bakeAcousticFxOffline(
    pcm: Float32Array,
    sampleRate: number,
    fx?: { mode: TextSegment['mode']; speakerId: string; isBox?: boolean; isNarration?: boolean; depth?: number }
  ): Promise<Float32Array> {
    const fxScale = Math.max(0, Math.min(2.0, this.config.voiceSettings.modeFxIntensity ?? 1.0));
    const fxOn = this.config.voiceSettings.modeFxEnabled !== false && fxScale > 0;
    const kind = fxOn ? this.getFxKind(fx) : 'none';
    const depth = fx?.depth || 0;
    const bassBoostDb = depth <= -2 ? Math.min(9, Math.abs(depth) * 1.4) : 0;
    if (kind === 'none' && depth === 0) return pcm;
    if (pcm.length === 0) return pcm;

    const OAC =
      typeof window !== 'undefined'
        ? (window.OfflineAudioContext || (window as any).webkitOfflineAudioContext)
        : undefined;
    if (!OAC) return pcm;

    try {
      const sr = Math.max(8000, Math.round(sampleRate || 24000));
      const cleanPcm = sanitizeAndFadePcm(this.trimEdgeSilence(pcm, sr), sr);
      const tailSec =
        kind === 'hall' ? 0.45 :
        kind === 'thought' ? 0.20 :
        kind === 'telepathy' || kind === 'ethereal' || kind === 'crystalline' ? 0.16 :
        kind === 'dialogue_projected' ? 0.04 :
        0;
      const rateScale = depth !== 0 ? Math.pow(2, depth / 12) : 1.0;
      const outLen = Math.max(1, Math.round(cleanPcm.length / rateScale) + Math.round(tailSec * sr));
      const offCtx: OfflineAudioContext = new OAC(1, outLen, sr);

      const buf = offCtx.createBuffer(1, cleanPcm.length, sr);
      buf.getChannelData(0).set(cleanPcm);
      const src = offCtx.createBufferSource();
      src.buffer = buf;
      if (depth !== 0 && 'detune' in src) {
        src.detune.value = Math.max(-900, Math.min(450, depth * 100));
      }

      this.connectAcousticFx(offCtx, src, offCtx.destination, kind, fxScale, bassBoostDb);
      src.start(0);

      const rendered = await offCtx.startRendering();
      const out = new Float32Array(rendered.getChannelData(0));
      const fadeSamples = Math.min(out.length, Math.round(0.018 * sr));
      for (let i = 0; i < fadeSamples; i++) {
        out[out.length - 1 - i] *= i / Math.max(1, fadeSamples);
      }
      return out;
    } catch {
      return pcm;
    }
  }

  private async renderEmbeddedSfxOnly(
    group: MergedPlaybackGroup,
    sampleRate = 24000
  ): Promise<SynthesizedAudio | null> {
    const sfxItems = (group.embeddedItems || []).filter((it) => it.kind === 'sfx' && it.sfxMatch);
    if (sfxItems.length === 0) return null;
    const chunks: Float32Array[] = [];
    let sr = sampleRate;
    const gapSamples = Math.round(0.04 * sr);
    for (let i = 0; i < sfxItems.length; i++) {
      const rendered = await renderRealSfxPcm(sfxItems[i].sfxMatch!, this.getAudioContext(), sr);
      if (rendered && rendered.pcm.length > 0) {
        sr = rendered.sampleRate || sr;
        chunks.push(rendered.pcm);
        if (i < sfxItems.length - 1 && gapSamples > 0) {
          chunks.push(new Float32Array(gapSamples));
        }
      }
    }
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    if (total === 0) return null;
    const pcm = new Float32Array(total);
    let off = 0;
    for (const c of chunks) {
      pcm.set(c, off);
      off += c.length;
    }
    return {
      pcm,
      sampleRate: sr,
      modelLabel: `SFX (${sfxItems.map((s) => s.sfxMatch!.kind).join('+')})`,
      fxAlreadyBaked: true
    };
  }

  private resamplePcmLinear(src: Float32Array, fromRate: number, toRate: number): Float32Array {
    if (!src.length || fromRate === toRate || fromRate <= 0 || toRate <= 0) return src;
    const ratio = fromRate / toRate;
    const outLen = Math.max(1, Math.floor(src.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = src[Math.min(src.length - 1, idx)] || 0;
      const b = src[Math.min(src.length - 1, idx + 1)] || a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  private async synthLocalOverflowSlice(
    text: string,
    info: SpeakerVoiceInfo,
    targetSampleRate: number,
    offlineSignal?: AbortSignal
  ): Promise<Float32Array | null> {
    const clean = (text || '').trim();
    if (!clean) return null;
    const localEng = this.config.voiceSettings.geminiHybridLocalEngine || 'phonon';
    const isStopped = () => (offlineSignal ? offlineSignal.aborted : !this.playing);
    try {
      let rawPcm: Float32Array | null = null;
      let sr = targetSampleRate;
      if (localEng === 'kokoro') {
        const fakeGroup: MergedPlaybackGroup = {
          groupIndex: 0,
          speakerId: 'OVERFLOW',
          mode: 'd',
          text: clean,
          segmentIndices: [],
          subSegments: [],
          primarySegmentIndex: 0,
          blockIndex: 0,
          endBlockIndex: 0
        };
        const out = await this.synthKokoroGroup(fakeGroup, info);
        if (out && out.pcm.length > 0) {
          rawPcm = out.pcm;
          sr = out.sampleRate || targetSampleRate;
        }
      } else {
        const tts = await this.ensurePhonon();
        if (isStopped()) return null;
        const validVoice = await this.ensurePhononVoice(tts, info.phononVoice);
        const spokenText = applyGlossaryToText(clean, this.config.glossary);
        const chunks: Float32Array[] = [];
        await this.withTimeout(
          (async () => {
            for await (const chunk of tts.stream(
              spokenText,
              validVoice
                ? { voice: validVoice, ...(offlineSignal ? { signal: offlineSignal } : {}) }
                : offlineSignal
                  ? { signal: offlineSignal }
                  : undefined
            )) {
              if (isStopped()) return;
              chunks.push(chunk instanceof Float32Array ? chunk : new Float32Array(chunk));
            }
          })(),
          15000,
          'Phonon overflow stream'
        );
        if (isStopped()) return null;
        const total = chunks.reduce((s, c) => s + c.length, 0);
        if (total > 0) {
          rawPcm = new Float32Array(total);
          let off = 0;
          for (const c of chunks) {
            rawPcm.set(c, off);
            off += c.length;
          }
          sr = tts.sampleRate || targetSampleRate;
        }
      }
      if (!rawPcm || rawPcm.length === 0) return null;
      const resampled = this.resamplePcmLinear(rawPcm, sr, targetSampleRate);
      return sanitizeAndFadePcm(this.trimEdgeSilence(resampled, targetSampleRate), targetSampleRate);
    } catch (err: any) {
      console.warn(`[smart-splice] Local 3rd-speaker (${localEng}) failed:`, err);
      if (Date.now() - this.lastMissingConfigToastAt > 6000) {
        this.lastMissingConfigToastAt = Date.now();
        this.callbacks.onToast(
          `Local 3rd-speaker TTS (${localEng}) unavailable (${err?.message || 'error'}).`,
          'error'
        );
      }
      return null;
    }
  }

  private async prefetchLocalOverflowSlices(
    group: MergedPlaybackGroup,
    targetSampleRate = 24000,
    offlineSignal?: AbortSignal
  ): Promise<Map<number, Float32Array>> {
    const out = new Map<number, Float32Array>();
    const items = group.embeddedItems;
    if (!items) return out;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind !== 'local_speech') continue;
      if (offlineSignal?.aborted) break;
      const pcm = await this.synthLocalOverflowSlice(
        it.text,
        this.getSpeakerInfo(it.speakerId),
        targetSampleRate,
        offlineSignal
      );
      if (pcm && pcm.length > 0) out.set(i, pcm);
    }
    return out;
  }

  // Silence-anchor splicing: takes a SINGLE Gemini TTS audio buffer generated with `\n\n` pauses
  // (and NO standalone SFX words or short 3rd+ overflow interjections sent to Gemini), coalesces
  // consecutive same-FX speech runs to minimize cut points, slices cleanly at sustained 85 ms
  // silence valleys, applies per-run FX locally, splices local overflow + CC0 Foley SFX, and
  // returns EXACT measured sub-segment highlight ratios so audio and highlight never drift!
  // Compute accurate highlight ratios strictly over cloud `speech` items inside raw Gemini `decoded.pcm`
  // so missing/timed-out local_speech or SFX items can NEVER teleport highlights onto unvoiced paragraphs!
  private buildCloudSpeechSubSegments(group: MergedPlaybackGroup): MergedSubSegment[] | undefined {
    const items = group.embeddedItems?.filter((it) => it.kind === 'speech');
    if (!items || items.length === 0) return undefined;
    const weights = items.map((it) => estimateSpeechWeight(it.text));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let cursor = 0;
    return items.map((it, k) => {
      const startRatio = cursor / total;
      cursor += weights[k];
      const endRatio = k === items.length - 1 ? 1 : cursor / total;
      return {
        segmentIndex: it.segmentIndex,
        segmentId: it.segmentId,
        startRatio,
        endRatio
      };
    });
  }

  private async assembleSmartSplicedAudio(
    pcm: Float32Array,
    sampleRate: number,
    group: MergedPlaybackGroup,
    prefetchedLocal?: Map<number, Float32Array>,
    offlineSignal?: AbortSignal,
    allowInlineLocalSynth = true
  ): Promise<{ pcm: Float32Array; baked: boolean; exactSubSegments?: MergedSubSegment[] }> {
    const items = group.embeddedItems;
    if (!items || items.length === 0 || pcm.length === 0) {
      return { pcm, baked: false };
    }
    const speechItems = items.filter((it) => it.kind === 'speech');
    const hasSfx = items.some((it) => it.kind === 'sfx' && it.sfxMatch);
    const hasLocal = items.some((it) => it.kind === 'local_speech');
    if (speechItems.length === 0 && !hasLocal) {
      const onlySfx = await this.renderEmbeddedSfxOnly(group, sampleRate);
      return { pcm: onlySfx ? onlySfx.pcm : new Float32Array(0), baked: true };
    }

    const isMultiSpkGroup = !!group.secondarySpeakerId;
    const isGeminiEngine = this.config.voiceSettings.engine === 'gemini_tts';
    const fxScale = Math.max(0, Math.min(2.0, this.config.voiceSettings.modeFxIntensity ?? 1.0));
    const fxOn = this.config.voiceSettings.modeFxEnabled !== false && fxScale > 0;
    const fxForItem = (item: (typeof items)[number]) => {
      const spkInfo = this.getSpeakerInfo(item.speakerId);
      const kind = fxOn
        ? this.getFxKind({ mode: item.mode, speakerId: item.speakerId, isBox: item.isBox, isNarration: item.isNarration })
        : 'none';
      // Apply depth strictly per isolated speaker slice (never disabled globally!) so Yuan Li (-4 st)
      // keeps his deep ancient-monster weight while Cheongmun/Seo stay untouched at depth 0!
      return { kind, depth: spkInfo.depth || 0, speakerId: item.speakerId };
    };

    const resolvedSpeechFx = speechItems.map((it) => fxForItem(it));
    const firstFx = resolvedSpeechFx[0];
    const allUniformFx = resolvedSpeechFx.every(
      (r) => r.kind === firstFx.kind && r.depth === firstFx.depth && r.speakerId === firstFx.speakerId
    );
    // Fast path: no SFX, no local overflow, AND every line shares identical FX/depth/speaker — let normal FX handle it.
    if (!hasSfx && !hasLocal && allUniformFx) {
      return { pcm, baked: false };
    }

    // Coalesce consecutive cloud `speech` items (not separated by SFX/local_speech) that share
    // the exact same FX kind, depth, AND speakerId into ONE uncut run — slashes silence cuts AND
    // guarantees a monster's depth/bass boost can NEVER spill into another character's slice!
    interface SpeechRun {
      items: (typeof items);
      kind: ReturnType<FullCastAudioEngine['getFxKind']>;
      depth: number;
      speakerId: string;
      charWeight: number;
    }
    type StitchedEntry =
      | { kind: 'run'; runIdx: number; items: (typeof items) }
      | { kind: 'sfx'; item: (typeof items)[number] }
      | { kind: 'local'; item: (typeof items)[number]; origIdx: number };

    const speechRuns: SpeechRun[] = [];
    const stitchedOrder: StitchedEntry[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'sfx' && item.sfxMatch) {
        stitchedOrder.push({ kind: 'sfx', item });
      } else if (item.kind === 'local_speech') {
        stitchedOrder.push({ kind: 'local', item, origIdx: i });
      } else if (item.kind === 'speech') {
        const { kind, depth, speakerId } = fxForItem(item);
        const w = estimateSpeechWeight(item.text);
        const prevEntry = stitchedOrder[stitchedOrder.length - 1];
        if (
          prevEntry &&
          prevEntry.kind === 'run' &&
          speechRuns[prevEntry.runIdx].kind === kind &&
          speechRuns[prevEntry.runIdx].depth === depth &&
          speechRuns[prevEntry.runIdx].speakerId === speakerId
        ) {
          speechRuns[prevEntry.runIdx].items.push(item);
          speechRuns[prevEntry.runIdx].charWeight += w;
          prevEntry.items.push(item);
        } else {
          const runIdx = speechRuns.length;
          speechRuns.push({ items: [item], kind, depth, speakerId, charWeight: w });
          stitchedOrder.push({ kind: 'run', runIdx, items: [item] });
        }
      }
    }

    // Also satisfy lint for isMultiSpkGroup / isGeminiEngine removal cleanly
    void isMultiSpkGroup;
    void isGeminiEngine;

    // Compute cumulative char-length ratios across coalesced speech runs ONLY (far fewer cuts!)
    const totalW = speechRuns.reduce((sum, r) => sum + r.charWeight, 0) || 1;
    const targetRatios: number[] = [];
    let acc = 0;
    for (let i = 0; i < speechRuns.length - 1; i++) {
      acc += speechRuns[i].charWeight;
      targetRatios.push(acc / totalW);
    }
    const splits = speechRuns.length > 1 ? findSilenceSplitPoints(pcm, sampleRate, targetRatios) : [];
    const bounds = [0, ...splits, pcm.length];

    const runSlices: Float32Array[] = [];
    for (let i = 0; i < speechRuns.length; i++) {
      const start = Math.max(0, Math.min(pcm.length, bounds[i]));
      const end = Math.max(start, Math.min(pcm.length, bounds[i + 1]));
      const rawSlice = sanitizeAndFadePcm(pcm.subarray(start, end), sampleRate);
      const run = speechRuns[i];
      const leadItem = run.items[0];
      if (run.kind !== 'none' || run.depth !== 0) {
        runSlices.push(
          await this.bakeAcousticFxOffline(rawSlice, sampleRate, {
            mode: leadItem.mode,
            speakerId: leadItem.speakerId,
            isBox: leadItem.isBox,
            isNarration: leadItem.isNarration,
            depth: run.depth
          })
        );
      } else {
        runSlices.push(this.trimEdgeSilence(rawSlice, sampleRate));
      }
    }

    // Stitch coalesced runs + local overflow + CC0 Foley SFX in EXACT reading order
    // while tracking exact sample offsets for frame-accurate highlighting!
    const outChunks: Float32Array[] = [];
    const rawSpans: Array<{ segmentIndex: number; segmentId: string; startSample: number; endSample: number }> = [];
    let cursorSample = 0;
    const sfxGapSamples = Math.round(0.02 * sampleRate); // Tight 20 ms gap around SFX
    const speechGapSamples = Math.round(
      Math.min(0.08, Math.max(0.02, (this.config.voiceSettings.gapMs ?? 80) / 1000)) * sampleRate
    );

    for (let i = 0; i < stitchedOrder.length; i++) {
      const entry = stitchedOrder[i];
      let chunk: Float32Array | null = null;
      let spanItems: (typeof items) = [];

      if (entry.kind === 'sfx') {
        const rendered = await renderRealSfxPcm(entry.item.sfxMatch!, this.getAudioContext(), sampleRate);
        if (rendered && rendered.pcm.length > 0) chunk = rendered.pcm;
        spanItems = [entry.item];
      } else if (entry.kind === 'run') {
        chunk = runSlices[entry.runIdx] || null;
        spanItems = entry.items;
      } else if (entry.kind === 'local') {
        let localRaw = prefetchedLocal?.get(entry.origIdx) || null;
        if (!localRaw && allowInlineLocalSynth) {
          localRaw = await this.synthLocalOverflowSlice(
            entry.item.text,
            this.getSpeakerInfo(entry.item.speakerId),
            sampleRate,
            offlineSignal
          );
        }
        if (localRaw && localRaw.length > 0) {
          const { kind: localKind, depth: localDepth } = fxForItem(entry.item);
          chunk =
            localKind !== 'none' || localDepth !== 0
              ? await this.bakeAcousticFxOffline(localRaw, sampleRate, {
                  mode: entry.item.mode,
                  speakerId: entry.item.speakerId,
                  isBox: entry.item.isBox,
                  depth: localDepth
                })
              : localRaw;
        }
        spanItems = [entry.item];
      }

      if (!chunk || chunk.length === 0) continue;
      const chunkStart = cursorSample;
      outChunks.push(chunk);
      cursorSample += chunk.length;

      // Subdivide multi-line run duration using DP silence alignment on the actual run waveform!
      const weights = spanItems.map((it) => estimateSpeechWeight(it.text));
      const wSum = weights.reduce((a, b) => a + b, 0) || 1;
      let runSubs: MergedSubSegment[] = [];
      let accW = 0;
      for (let k = 0; k < spanItems.length; k++) {
        const sR = accW / wSum;
        accW += weights[k];
        const eR = k === spanItems.length - 1 ? 1 : accW / wSum;
        runSubs.push({
          segmentIndex: spanItems[k].segmentIndex,
          segmentId: spanItems[k].segmentId,
          startRatio: sR,
          endRatio: eR
        });
      }
      if (spanItems.length > 1 && chunk.length > sampleRate * 0.4) {
        runSubs = alignSubSegmentsToPcmSilence(chunk, sampleRate, runSubs);
      }
      for (let k = 0; k < runSubs.length; k++) {
        const startSample = chunkStart + Math.round(runSubs[k].startRatio * chunk.length);
        const endSample =
          k === runSubs.length - 1
            ? chunkStart + chunk.length
            : chunkStart + Math.round(runSubs[k].endRatio * chunk.length);
        rawSpans.push({
          segmentIndex: runSubs[k].segmentIndex,
          segmentId: runSubs[k].segmentId,
          startSample,
          endSample: Math.max(startSample + 1, endSample)
        });
      }

      const nextEntry = stitchedOrder[i + 1];
      if (nextEntry) {
        const isSfxBoundary = entry.kind === 'sfx' || nextEntry.kind === 'sfx';
        const gap = isSfxBoundary ? sfxGapSamples : speechGapSamples;
        if (gap > 0) {
          outChunks.push(new Float32Array(gap));
          cursorSample += gap;
        }
      }
    }

    const totalLen = cursorSample;
    if (totalLen === 0) return { pcm, baked: false };
    const stitched = new Float32Array(totalLen);
    let off = 0;
    for (const c of outChunks) {
      stitched.set(c, off);
      off += c.length;
    }
    const exactSubSegments: MergedSubSegment[] = rawSpans.map((sp) => ({
      segmentIndex: sp.segmentIndex,
      segmentId: sp.segmentId,
      startRatio: sp.startSample / totalLen,
      endRatio: sp.endSample / totalLen
    }));
    return { pcm: stitched, baked: true, exactSubSegments };
  }

  private getAudioContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AC({ sampleRate: 24000 });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1.0;
      this.masterEqLow = this.ctx.createBiquadFilter();
      this.masterEqLow.type = 'lowshelf';
      this.masterEqLow.frequency.value = 180;
      this.masterEqMid = this.ctx.createBiquadFilter();
      this.masterEqMid.type = 'peaking';
      this.masterEqMid.frequency.value = 2400;
      this.masterEqMid.Q.value = 0.9;
      this.masterEqHigh = this.ctx.createBiquadFilter();
      this.masterEqHigh.type = 'highshelf';
      this.masterEqHigh.frequency.value = 5200;
      this.masterGain.connect(this.masterEqLow);
      this.masterEqLow.connect(this.masterEqMid);
      this.masterEqMid.connect(this.masterEqHigh);
      this.masterEqHigh.connect(this.ctx.destination);
      this.applyMasterEq();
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
      this.masterEqLow = this.ctx.createBiquadFilter();
      this.masterEqLow.type = 'lowshelf';
      this.masterEqLow.frequency.value = 180;
      this.masterEqMid = this.ctx.createBiquadFilter();
      this.masterEqMid.type = 'peaking';
      this.masterEqMid.frequency.value = 2400;
      this.masterEqMid.Q.value = 0.9;
      this.masterEqHigh = this.ctx.createBiquadFilter();
      this.masterEqHigh.type = 'highshelf';
      this.masterEqHigh.frequency.value = 5200;
      this.masterGain.connect(this.masterEqLow);
      this.masterEqLow.connect(this.masterEqMid);
      this.masterEqMid.connect(this.masterEqHigh);
      this.masterEqHigh.connect(this.ctx.destination);
      this.applyMasterEq();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private isOtherworldlySpeaker(speakerId: string): boolean {
    return /ghost_spirit|devil_fiend|heavenly_venerable|underworld|yeong_seung|black_dragon|great_mountain|nether_crossing_ship|future_king|blood_yin|vast_cold|azure_tiger|golden_shaking|three_tailed|obsidian|salt_sea|radiance|silver_basket|golden_divine|sword_spear_heavenly_lord|red_scaled_snake|demon_beast/i.test(speakerId || '');
  }

  // Exact persistent timeline cursor scheduler with optional per-mode acoustic FX + depth/bass boost
  private schedulePCM(
    ctx: AudioContext,
    float32Pcm: Float32Array,
    sampleRate: number,
    gapSec = 0.08,
    playbackRate = 1.0,
    detuneCents = 0,
    fx?: { mode: TextSegment['mode']; speakerId: string; isBox?: boolean; isNarration?: boolean; depth?: number; volumeDb?: number; pan?: number; skipFx?: boolean; skipEdgeTrim?: boolean }
  ): { node: AudioBufferSourceNode; startAt: number; endAt: number; cleanPcm: Float32Array } {
    const cleanPcm = sanitizeAndFadePcm(fx?.skipEdgeTrim ? float32Pcm : this.trimEdgeSilence(float32Pcm, sampleRate), sampleRate);
    const buffer = ctx.createBuffer(1, Math.max(1, cleanPcm.length), sampleRate);
    buffer.getChannelData(0).set(cleanPcm);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = Math.max(0.5, Math.min(3.0, playbackRate));
    if (detuneCents !== 0 && 'detune' in src) {
      src.detune.value = Math.max(-900, Math.min(450, detuneCents));
    }

    const baseDest = this.masterGain || ctx.destination;
    const extraNodes: AudioNode[] = [];
    let finalDest: AudioNode = baseDest;

    // Subtle per-character volume trim (-6..+6 dB) and stereo pan (-0.6..+0.6)
    const volDb = Math.max(-6, Math.min(6, fx?.volumeDb || 0));
    const panVal = Math.max(-0.6, Math.min(0.6, fx?.pan || 0));
    if (Math.abs(volDb) > 0.05) {
      const trim = ctx.createGain();
      trim.gain.value = Math.pow(10, volDb / 20);
      trim.connect(finalDest);
      extraNodes.push(trim);
      finalDest = trim;
    }
    if (Math.abs(panVal) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = panVal;
      panner.connect(finalDest);
      extraNodes.push(panner);
      finalDest = panner;
    }

    const fxScale = Math.max(0, Math.min(2.0, this.config.voiceSettings.modeFxIntensity ?? 1.0));
    const fxOn = !fx?.skipFx && this.config.voiceSettings.modeFxEnabled !== false && fxScale > 0;
    const kind = fxOn ? this.getFxKind(fx) : 'none';
    const depth = fx?.skipFx ? 0 : (fx?.depth || 0);
    const bassBoostDb = fx?.skipFx ? 0 : (depth <= -2 ? Math.min(9, Math.abs(depth) * 1.4) : detuneCents <= -200 ? 4.5 : 0);
    extraNodes.push(...this.connectAcousticFx(ctx, src, finalDest, kind, fxScale, bassBoostDb));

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
    return { node: src, startAt, endAt: startAt + effectiveDuration, cleanPcm };
  }

  public getSpeakerInfo(speakerId: string): SpeakerVoiceInfo {
    const vs = this.config.voiceSettings;
    if (speakerId === 'N' && this.narratorMergedCharId) {
      const merged = this.config.characters.find((c) => c.characterId === this.narratorMergedCharId);
      if (merged) {
        return {
          name: merged.canonicalName,
          voiceId: merged.voiceId,
          geminiVoice: merged.geminiVoice || vs.narratorGeminiVoice || 'Charon',
          phononVoice: merged.phononVoice || vs.narratorPhononVoice || 'Hugh',
          kokoroVoice: merged.kokoroVoice || vs.narratorKokoroVoice || 'am_michael',
          kokoroVoiceBlend: merged.kokoroVoiceBlend,
          actingProfile: merged.actingProfile,
          pitch: merged.pitch || 1.0,
          depth: merged.depth || 0,
          speed: merged.speed || 1.0,
          volumeDb: merged.volumeDb || 0,
          pan: merged.pan || 0,
          badgeColor: merged.traits?.gender === 'F' ? 'bg-rose-600' : 'bg-teal-600'
        };
      }
    }
    if (speakerId === 'N') {
      return {
        name: 'Narrator',
        voiceId: vs.narratorVoiceId,
        geminiVoice: vs.narratorGeminiVoice || 'Charon',
        phononVoice: vs.narratorPhononVoice || 'Hugh',
        kokoroVoice: vs.narratorKokoroVoice || 'am_michael',
        pitch: 1.0,
        depth: 0,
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
        depth: -1,
        speed: 1.05,
        badgeColor: 'bg-indigo-600'
      };
    }
    // Distinct persistent voices for unnamed/nameless speakers (never collapse into Narrator!)
    if (speakerId === 'U_M') {
      return { name: 'Unnamed (M)', voiceId: '', geminiVoice: 'Puck', phononVoice: 'Reuben', kokoroVoice: 'am_puck', pitch: 0.98, depth: 0, speed: 1.02, badgeColor: 'bg-sky-700' };
    }
    if (speakerId === 'U_F') {
      return { name: 'Unnamed (F)', voiceId: '', geminiVoice: 'Leda', phononVoice: 'Zoey', kokoroVoice: 'af_sky', pitch: 1.04, depth: 0, speed: 1.02, badgeColor: 'bg-pink-700' };
    }
    if (speakerId === 'U_E') {
      return { name: 'Unnamed Elder', voiceId: '', geminiVoice: 'Umbriel', phononVoice: 'Edwin', kokoroVoice: 'bm_george', pitch: 0.86, depth: -2, speed: 0.93, badgeColor: 'bg-amber-700' };
    }
    if (speakerId === 'U_C') {
      return { name: 'Unnamed Child', voiceId: '', geminiVoice: 'Laomedeia', phononVoice: 'Pippa', kokoroVoice: 'bf_lily', pitch: 1.15, depth: 2, speed: 1.08, badgeColor: 'bg-emerald-700' };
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
      const isYuanLi = /yuan[\s_-]*li/i.test(speakerId) || /yuan[\s_-]*li/i.test(ch.canonicalName);
      // Restore Yuan Li's signature deep ancient-monster depth (-4 st) even if an older DB record stored 0
      const resolvedDepth =
        ch.depth !== undefined && !(isYuanLi && ch.depth === 0 && !ch.isUserLocked)
          ? ch.depth
          : isYuanLi
            ? -4
            : 0;
      return {
        name: ch.canonicalName,
        voiceId: ch.voiceId,
        geminiVoice: ch.geminiVoice || 'Puck',
        phononVoice: ch.phononVoice || (ch.traits?.gender === 'F' ? 'Harper' : 'Easton'),
        kokoroVoice: ch.kokoroVoice || (ch.traits?.gender === 'F' ? 'af_heart' : 'am_fenrir'),
        kokoroVoiceBlend: ch.kokoroVoiceBlend,
        actingProfile: ch.actingProfile,
        pitch: isYuanLi && (ch.pitch || 1.0) > 0.82 ? 0.80 : ch.pitch || 1.0,
        depth: resolvedDepth,
        speed: ch.speed || 1.0,
        volumeDb: ch.volumeDb || 0,
        pan: ch.pan || 0,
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
      depth: 0,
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

  private async withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    let timer: number | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error(`${label} timed out (${Math.round(ms / 1000)}s)`)), ms);
        })
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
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
          const ctrl = new AbortController();
          const tId = window.setTimeout(() => ctrl.abort('timeout'), 12000);
          try {
            const res = await fetch(url, { signal: ctrl.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            cache?.put(url, res.clone()).catch(() => {});
            bytes = await res.arrayBuffer();
          } finally {
            clearTimeout(tId);
          }
        }
        await this.withTimeout(Promise.resolve(tts.addVoice(target, bytes)), 10000, `Phonon voice "${target}"`);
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

      const mod: any = await this.withTimeout(import('phonon-tts'), 25000, 'Phonon module load');
      const PhononTTS = mod.PhononTTS;
      if (!PhononTTS?.load) throw new Error('phonon-tts did not export PhononTTS.load');

      let lastProgEmit = 0;
      const fmtMb = (b: number) => `${(b / (1024 * 1024)).toFixed(1)} MB`;
      const instance = await this.withTimeout(
        PhononTTS.load({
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
        }),
        60000,
        'Phonon 31M load'
      );

      this.phononInstance = instance;
      this.phononRegisteredVoices.clear();
      await this.withTimeout(this.ensurePhononVoiceCatalog(), 8000, 'Phonon voice catalog').catch(() => {});

      // Pre-warm narrator voice right away so the very first line speaks in a real voice instead of "default"
      const narratorVoice = this.config.voiceSettings.narratorPhononVoice || 'Hugh';
      await this.withTimeout(this.ensurePhononVoice(instance, narratorVoice), 12000, 'Phonon narrator voice').catch(() => {});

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
    // Pure-SFX smartSplice group (e.g., SFX at the very start of a chapter/seek): 0 API calls!
    if (!group.text.trim() && group.embeddedItems?.some((it) => it.kind === 'sfx')) {
      return this.renderEmbeddedSfxOnly(group, 24000);
    }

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

    if (!opts?.pinnedKey && !this.geminiKeyIdxLoaded && allKeys.length > 0) {
      this.geminiKeyIdx = getLastGoodGeminiKeyIndex(allKeys);
      this.geminiKeyIdxLoaded = true;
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
    const hasEmbedded = !!group.embeddedItems?.length;
    const hasLocalOverflow = !!group.embeddedItems?.some((i) => i.kind === 'local_speech');
    const localEngTag = hasLocalOverflow ? `+${this.config.voiceSettings.geminiHybridLocalEngine || 'phonon'}` : '';
    const embSig = hasEmbedded
      ? `v2:${info.depth || 0}:${secondaryInfo?.depth || 0}:${this.config.voiceSettings.boxFxStyle || 'telepathy'}:${this.config.voiceSettings.kwangStyle || 'metal_hit'}:${this.config.voiceSettings.modeFxEnabled !== false ? 1 : 0}:${this.config.voiceSettings.modeFxIntensity ?? 1}:${localEngTag}:${group.embeddedItems!.map((i) => (i.kind === 'sfx' ? `S${i.sfxMatch?.kind || ''}` : `${i.kind === 'local_speech' ? 'L' : 'T'}${i.speakerId}${i.mode}${i.isBox ? 1 : 0}${i.text.length}`)).join(',')}`
      : `v2:${info.depth || 0}`;
    // Include BOTH speakers' voices + multiMode + turn/embedded signature so changing voice/mode/FX never plays stale audio!
    const cacheKey = isPreview
      ? ''
      : `${this.currentBookId}::${this.currentChapterIndex}::${group.segmentIndices.join(',')}::${info.geminiVoice || ''}::${secondaryInfo?.geminiVoice || ''}::${multiMode}::${turnSig}::${embSig}`;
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
      const collapsed: Array<{ speakerId: string; mode: TextSegment['mode']; text: string; isNarration?: boolean }> = [];
      for (const t of group.turns) {
        if (!t.text || !t.text.trim()) continue;
        const last = collapsed[collapsed.length - 1];
        if (last && last.speakerId === t.speakerId) {
          // Preserve `\n\n` silence anchors in smartSplice groups so local RMS slicing lands cleanly!
          last.text = `${last.text}${hasEmbedded ? '\n\n' : ' '}${t.text}`;
          if (last.mode === 'd' && t.mode !== 'd') last.mode = t.mode;
          if (!t.isNarration) last.isNarration = false;
        } else {
          collapsed.push({ speakerId: t.speakerId, mode: t.mode, text: t.text, isNarration: t.isNarration });
        }
      }
      return collapsed;
    })();
    const primaryVoiceName = info.geminiVoice || 'Charon';
    const rawSecondaryVoiceName = secondaryInfo?.geminiVoice || 'Puck';
    const secondaryIsFemale =
      !!group.secondarySpeakerId &&
      this.config.characters.find((c) => c.characterId === group.secondarySpeakerId)?.traits?.gender === 'F';
    // Guarantee distinct voices inside every 2-speaker request (never fall back to single-speaker Seo!)
    const secondaryVoiceName =
      secondaryInfo && rawSecondaryVoiceName.toLowerCase() === primaryVoiceName.toLowerCase()
        ? pickDistinctGeminiVoice(primaryVoiceName, secondaryIsFemale)
        : rawSecondaryVoiceName;
    const distinctVoicePair = !!secondaryInfo;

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
      const hasPersonaAnchor = (spkId: string, spkInfo: SpeakerVoiceInfo, isNarration = false) => {
        if (isNarration) return false;
        const shortKey = spkId.replace(/^preset_[^_]+_/, '').replace(/^bundle_/, '');
        return Boolean(this.chapterEmotions[spkId] || this.chapterEmotions[shortKey] || spkInfo.actingProfile);
      };
      const applyVoicePersona = (baseStyle: string, spkId: string, spkInfo: SpeakerVoiceInfo, isNarration = false) => {
        const parts: string[] = [];
        // Keep narration rock-steady: never force chapter-level shouting/anger emotions onto calm prose!
        if (!isNarration) {
          const shortKey = spkId.replace(/^preset_[^_]+_/, '').replace(/^bundle_/, '');
          const sceneEmotion = this.chapterEmotions[spkId] || this.chapterEmotions[shortKey];
          // Always lock on the immutable actingProfile FIRST so character voice stays identical across reloads,
          // then layer the subtle per-chapter scene emotion on top.
          if (spkInfo.actingProfile) parts.push(spkInfo.actingProfile);
          if (sceneEmotion && sceneEmotion !== spkInfo.actingProfile) parts.push(sceneEmotion);
          if (/yuan[\s_-]*li/i.test(spkId) || /yuan[\s_-]*li/i.test(spkInfo.name)) {
            parts.push('deep, harsh, rough, gravelly, raspy ancient monster voice');
          } else if ((spkInfo.depth || 0) <= -3) {
            parts.push('deep, gravelly, booming, harsh voice');
          }
        } else if (spkInfo.actingProfile) {
          parts.push('consistent, steady storytelling voice');
        }
        parts.push(baseStyle);
        return parts.filter(Boolean).join('; ');
      };
      const isPureNarrationGroup = !!group.isNarration && (!group.embeddedItems?.length || group.embeddedItems.every((i) => i.kind === 'sfx' || i.isNarration));
      const style = applyVoicePersona(
        modeToGeminiStyle(group.mode, group.text, '', isPureNarrationGroup, hasPersonaAnchor(group.speakerId, info, isPureNarrationGroup)),
        group.speakerId,
        info,
        isPureNarrationGroup
      );
      // Kick off local 3rd-speaker Phonon/Kokoro synthesis IN PARALLEL with Gemini HTTP so there's zero pause!
      const localPrefetchPromise = hasLocalOverflow
        ? this.prefetchLocalOverflowSlices(group, 24000, offlineSignal)
        : null;
      let lastError = '';
      // Tight, realistic timeout so a stalled Gemini endpoint rotates keys / falls back promptly
      // instead of leaving the user stuck buffering for 1-2+ minutes!
      const fetchTimeoutMs = Math.max(18000, Math.min(35000, 12000 + group.text.length * 8));
      let timeoutRetries = 0;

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
        // Deterministically assign Speaker1/Speaker2 by sorted speakerId so reloading from a different line
        // in the same exchange NEVER swaps a character between Speaker1/Speaker2 (eliminates timbre drift!).
        const secId = group.secondarySpeakerId || '';
        const swapOrder = !!secId && secId.localeCompare(group.speakerId) < 0;
        const slot1Id = swapOrder ? secId : group.speakerId;
        const slot1Voice = swapOrder ? secondaryVoiceName : primaryVoiceName;
        const slot2Voice = swapOrder ? primaryVoiceName : secondaryVoiceName;

        const speakerVoiceConfigs = [
          {
            speaker: 'Speaker1',
            voiceConfig: { prebuiltVoiceConfig: { voiceName: slot1Voice } }
          },
          {
            speaker: 'Speaker2',
            voiceConfig: { prebuiltVoiceConfig: { voiceName: slot2Voice } }
          }
        ];

        // Gemini 3.x REST API: re-anchor speechMetadata on every paragraph block inside ONE single HTTP call!
        if (withMeta) {
          const parts = buildGeminiMultiSpeakerParts(
            mergedSpeakerTurns,
            slot1Id,
            gloss,
            (t) => {
              const turnInfo = t.speakerId === group.speakerId ? info : secondaryInfo || info;
              return applyVoicePersona(
                modeToGeminiStyle(t.mode, t.text, '', !!t.isNarration, hasPersonaAnchor(t.speakerId, turnInfo, !!t.isNarration)),
                t.speakerId,
                turnInfo,
                !!t.isNarration
              );
            },
            includeStyle
          );
          return {
            contents: [{ role: 'user', parts }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                multiSpeakerVoiceConfig: { speakerVoiceConfigs }
              }
            }
          };
        }

        // Legacy Gemini 2.5 / 3.1 TTS: prefix EVERY paragraph line with Speaker1:/Speaker2:
        const transcript = buildGeminiLegacyTranscript(mergedSpeakerTurns, slot1Id, gloss);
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
        const perTurnTimeoutMs = Math.max(15000, Math.min(28000, 9000 + Math.round(group.text.length / Math.max(1, mergedSpeakerTurns.length)) * 10));

        for (let ti = 0; ti < mergedSpeakerTurns.length; ti++) {
          if (isCancelled()) return null;
          const turn = mergedSpeakerTurns[ti];
          emitDiag('split-turn', modelId, `turn ${ti + 1}/${mergedSpeakerTurns.length}`, '', turn.text.length);
          const turnInfo = this.getSpeakerInfo(turn.speakerId);
          const turnStyle = applyVoicePersona(
            modeToGeminiStyle(turn.mode, turn.text, '', !!turn.isNarration, hasPersonaAnchor(turn.speakerId, turnInfo, !!turn.isNarration)),
            turn.speakerId,
            turnInfo,
            !!turn.isNarration
          );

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
              recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });
              this.geminiSessionCalls += 1;
              tRes = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(buildSingleBody(turn.text, turnInfo.geminiVoice || 'Puck', turnStyle, false)),
                signal: turnCtrl.signal
              });
            }
            if (!tRes.ok) {
              this.geminiSessionCalls += 1;
              if (tRes.status === 429) {
                recordGeminiTtsCall(modelId, 0, { outcome: 'rate_limit', rawKey: activeKey });
                let isDaily = false;
                try {
                  isDaily = /per[\s_-]*day|daily|rpd|free[\s_-]*tier|limit:\s*0|generaterequestsperday/i.test(await tRes.text());
                } catch {
                  // Ignore
                }
                markGeminiKeyCooldown(activeKey, modelId, isDaily ? 'daily' : 'rpm', isDaily ? 0 : 60000);
              } else {
                recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });
              }
              lastError = `${modelId} (split turn ${ti + 1}/${mergedSpeakerTurns.length}): HTTP ${tRes.status}`;
              return null;
            }
            const tData = await tRes.json();
            const tParts: any[] = tData?.candidates?.[0]?.content?.parts || [];
            const tAudio = tParts.find((p) => p?.inlineData?.data)?.inlineData;
            this.geminiSessionCalls += 1;
            if (!tAudio?.data) {
              recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });
              lastError = `${modelId} (split turn ${ti + 1}/${mergedSpeakerTurns.length}): empty audio`;
              return null;
            }
            const tActualTokens = Number(tData?.usageMetadata?.totalTokenCount || 0) || undefined;
            recordGeminiKeySuccess(activeKey, modelId);
            recordGeminiTtsCall(modelId, turn.text.length, { outcome: 'ok', rawKey: activeKey, actualTokens: tActualTokens });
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
        const prefetchedLocal = localPrefetchPromise ? await this.withTimeout(localPrefetchPromise, 22000, 'Local overflow TTS').catch(() => undefined) : undefined;
        const assembled = hasEmbedded
          ? await this.withTimeout(
              this.assembleSmartSplicedAudio(combined, sampleRate, group, prefetchedLocal, offlineSignal, !localPrefetchPromise),
              12000,
              'Smart Splice audio assembly'
            ).catch(() => ({ pcm: combined, baked: false, exactSubSegments: this.buildCloudSpeechSubSegments(group) }))
          : { pcm: combined, baked: false, exactSubSegments: undefined };
        return cacheResult({
          pcm: assembled.pcm,
          sampleRate,
          modelLabel: `${modelId} (split${localEngTag})${allKeys.length > 1 ? ` · K${keySlot + 1}` : ''}`,
          fxAlreadyBaked: assembled.baked,
          exactSubSegments: assembled.exactSubSegments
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
              emitDiag('pacing', modelId, 'waiting', '', group.text.length);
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
          const fetchWithHardTimeout = (bodyObj: unknown) =>
            this.withTimeout(
              fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(bodyObj),
                signal: controller.signal
              }),
              fetchTimeoutMs + 1500,
              `${modelId} HTTP fetch`
            );

          try {
            // In "per_speaker" mode (guaranteed 100% distinct voices!) or when model doesn't support multi-speaker:
            if (isMultiSpeakerGroup && distinctVoicePair && mergedSpeakerTurns.length >= 2 && !attemptMulti) {
              if (!forcePerSpeaker && !allowSplitFallback) {
                lastError = `${modelId}: multi-speaker disabled & split fallback blocked (free-tier guard)`;
                emitDiag('blocked', modelId, 'error', lastError, group.text.length);
                continue;
              }
              clearTimeout(timeoutId);
              emitDiag('split-fetching', modelId, 'pending', '', group.text.length);
              const splitOut = await synthesizeTurnsIndividually(modelId, url, activeKey, keySlot, useMeta, minGapMs);
              if (splitOut) return splitOut;
              continue;
            }

            const reqBody = attemptMulti
              ? buildMultiBody(useMeta, true)
              : buildSingleBody(group.text, info.geminiVoice || 'Puck', style, useMeta);
            emitDiag(attemptMulti ? '2-spk-fetching' : '1-spk-fetching', modelId, 'pending', '', group.text.length);
            console.info(
              `[gemini-tts] → POST ${modelId} K${keySlot + 1} (${attemptMulti ? '2-spk' : '1-spk'}, ${group.text.length} chars)`
            );
            let res = await fetchWithHardTimeout(reqBody);

            // On HTTP 400 with multi-speaker + style, retry WITHOUT style first (keeping per-turn speaker metadata!)
            if (res.status === 400 && attemptMulti && useMeta) {
              recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });
              this.geminiSessionCalls += 1;
              const errBody = await res.text().catch(() => '');
              console.warn(`[gemini-tts] ${modelId} multi-speaker+style HTTP 400, retrying speaker-only:`, errBody.slice(0, 300));
              res = await fetchWithHardTimeout(buildMultiBody(true, false));
            }

            // If multi-speaker STILL returns HTTP 400, record per-model incompatibility and respect split guard
            if (res.status === 400 && attemptMulti) {
              recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });
              this.geminiSessionCalls += 1;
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
              recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });
              this.geminiSessionCalls += 1;
              res = await fetchWithHardTimeout(buildSingleBody(group.text, info.geminiVoice || 'Puck', style, false));
            }

            if (res.ok) {
              const data = await res.json();
              const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
              // Scan ALL parts — Gemini 3.8 can place text/metadata at parts[0] and inline audio at parts[1]!
              const audioPart = parts.find((p) => p?.inlineData?.data)?.inlineData;
              const b64 = audioPart?.data;
              const mimeType = audioPart?.mimeType || '';
              this.geminiSessionCalls += 1;
              if (b64) {
                this.geminiKeyIdx = keySlot;
                recordGeminiKeySuccess(activeKey, modelId);
                if (attemptMulti) this.geminiMultiSpeakerSupport.set(modelId, true);
                const actualTokens = Number(data?.usageMetadata?.totalTokenCount || 0) || undefined;
                recordGeminiTtsCall(modelId, group.text.length, { outcome: 'ok', rawKey: activeKey, actualTokens });
                const decoded = await decodeGeminiResponseAudio(b64, mimeType);
                const prefetchedLocal = localPrefetchPromise ? await this.withTimeout(localPrefetchPromise, 22000, 'Local overflow TTS').catch(() => undefined) : undefined;
                const assembled = hasEmbedded
                  ? await this.withTimeout(
                      this.assembleSmartSplicedAudio(decoded.pcm, decoded.sampleRate, group, prefetchedLocal, offlineSignal, !localPrefetchPromise),
                      12000,
                      'Smart Splice audio assembly'
                    ).catch(() => ({ pcm: decoded.pcm, baked: false, exactSubSegments: this.buildCloudSpeechSubSegments(group) }))
                  : { pcm: decoded.pcm, baked: false, exactSubSegments: undefined };
                const modeTag = hasEmbedded ? (attemptMulti ? `2-spk+splice${localEngTag}` : `1-spk+splice${localEngTag}`) : attemptMulti ? '2-spk' : '1-spk';
                emitDiag(modeTag, modelId, 'ok', '', group.text.length);
                const out: SynthesizedAudio = {
                  pcm: assembled.pcm,
                  sampleRate: decoded.sampleRate,
                  modelLabel: `${attemptMulti ? `${modelId} (2-spk${localEngTag})` : modelId}${allKeys.length > 1 ? ` · K${keySlot + 1}` : ''}`,
                  fxAlreadyBaked: assembled.baked,
                  exactSubSegments: assembled.exactSubSegments
                };
                return cacheResult(out);
              }

              // Count HTTP 200 empty-audio responses too (Google still counts them against RPM/RPD!)
              recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });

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

            this.geminiSessionCalls += 1;
            let reason = `HTTP ${res.status}`;
            if (res.status === 429) {
              recordGeminiTtsCall(modelId, 0, { outcome: 'rate_limit', rawKey: activeKey });
              let isDaily = false;
              try {
                const errText = await res.text();
                // Match "PerDay", "per_day", "per day", "daily", "RPD", "limit: 0", and "free_tier"!
                isDaily = /per[\s_-]*day|daily|rpd|free[\s_-]*tier|limit:\s*0|generaterequestsperday/i.test(errText);
                reason = isDaily ? 'HTTP 429 (daily quota reached)' : 'HTTP 429 (rate limit)';
              } catch {
                reason = 'HTTP 429 (rate limit)';
              }
              markGeminiKeyCooldown(activeKey, modelId, isDaily ? 'daily' : 'rpm', isDaily ? 0 : 60000);
              const nextSlot = readyIndices[ki + 1];
              if (nextSlot !== undefined) {
                this.geminiKeyIdx = nextSlot;
                this.callbacks.onToast(
                  `Key #${keySlot + 1} ${isDaily ? 'hit daily limit' : 'rate-limited'} — switching to Key #${nextSlot + 1}...`,
                  'info'
                );
                continue; // Try next key immediately!
              }
            } else {
              recordGeminiTtsCall(modelId, 0, { outcome: 'error', rawKey: activeKey });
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
            if (controller.signal.aborted || /timed out/i.test(String(err?.message || ''))) {
              if (isCancelled()) return null;
              lastError = `${modelId} (Key #${keySlot + 1}): timed out (${Math.round(fetchTimeoutMs / 1000)}s)`;
              emitDiag('timeout', modelId, 'error', lastError, group.text.length);
              const nextSlot = readyIndices[ki + 1];
              if (nextSlot !== undefined && timeoutRetries < 2) {
                timeoutRetries++;
                this.geminiKeyIdx = nextSlot;
                this.callbacks.onToast(`Key #${keySlot + 1} timed out — trying Key #${nextSlot + 1}...`, 'info');
                continue;
              }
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
    const runStream = async () => {
      for await (const chunk of tts.stream(spokenText, validVoice ? { voice: validVoice } : undefined)) {
        if (!this.playing) return null;
        chunks.push(chunk instanceof Float32Array ? chunk : new Float32Array(chunk));
      }
      const total = chunks.reduce((s, c) => s + c.length, 0);
      if (total === 0) return null;
      const merged = new Float32Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      return { pcm: merged, sampleRate: tts.sampleRate || 24000, modelLabel: `Phonon 31M (${validVoice || 'default'})` };
    };
    return this.withTimeout(runStream(), 35000, 'Phonon synthesis');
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
        blend: info.kokoroVoiceBlend,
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
    // 0) Pure-SFX group in smartSplice mode (e.g. SFX at very start of chapter/seek): 0 API calls!
    if (!group.text.trim() && group.embeddedItems?.some((it) => it.kind === 'sfx')) {
      const rendered = await this.withTimeout(this.renderEmbeddedSfxOnly(group, 24000), 5000, 'SFX load').catch(() => null);
      if (rendered) return rendered;
    }

    // 1) Real CC0 Foley SFX for standalone cues (context-aware: skips "kugugugu" near laugh,
    //    mixes sword_clash + blade + slash in sword fights, alternates double-cough recordings!)
    const sfxOn = this.config.voiceSettings.sfxEnabled !== false;
    const surrounding = sfxOn ? this.getSurroundingContext(group) : '';
    if (sfxOn && group.segmentIndices.length === 1 && !group.embeddedItems?.length) {
      const standalone = detectContextualSfx(group.text, surrounding, { kwangStyle: this.config.voiceSettings.kwangStyle });
      if (standalone) {
        const rendered = await this.withTimeout(
          renderRealSfxPcm(standalone, this.getAudioContext(), 24000),
          4500,
          'SFX decode'
        ).catch(() => null);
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
    if (sfxOn && !group.secondarySpeakerId && !group.embeddedItems?.length) {
      inlineCue = detectInlineSfx(group.text, surrounding);
      if (inlineCue && inlineCue.cleanedText.length >= 4) {
        effectiveGroup = { ...group, text: inlineCue.cleanedText };
      }
    }

    const engine: TtsEngineId = this.config.voiceSettings.engine;
    const info = this.getSpeakerInfo(effectiveGroup.speakerId);

    // Hybrid Mode: route pure 3rd-person narration ('N') to unlimited local Phonon/Kokoro,
    // saving 60-75% of free Gemini TTS RPD for character dialogue!
    // Never activate Hybrid when the book is 1st-person / narrator is merged into the main character.
    const useHybridLocal =
      engine === 'gemini_tts' &&
      !!this.config.voiceSettings.geminiHybridMode &&
      !this.narratorMergedCharId &&
      effectiveGroup.speakerId === 'N' &&
      !effectiveGroup.secondarySpeakerId;

    let res: SynthesizedAudio | null = null;
    try {
      if (useHybridLocal) {
        const localEng = this.config.voiceSettings.geminiHybridLocalEngine || 'phonon';
        this.callbacks.onGeminiDiag?.({
          mode: 'hybrid-loading',
          modelId: localEng,
          status: 'loading',
          lastError: '',
          callsThisSession: this.geminiSessionCalls,
          lastChars: effectiveGroup.text.length,
          timestamp: Date.now()
        });
        try {
          res = localEng === 'kokoro'
            ? await this.synthKokoroGroup(effectiveGroup, info)
            : await this.synthPhononGroup(effectiveGroup, info);
        } catch (localErr: any) {
          console.warn(`[hybrid-tts] Local ${localEng} failed, falling back to Gemini TTS:`, localErr);
          if (token === this.runToken && this.playing) {
            this.callbacks.onToast(
              `Local ${localEng} stalled (${localErr?.message || 'error'}) — switching this line to Gemini TTS.`,
              'info'
            );
          }
          res = await this.synthGeminiGroup(effectiveGroup, info, token);
        }
        if (res && !res.modelLabel?.toLowerCase().includes('gemini')) {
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
    const p = this.synthesizeGroup(group, token).catch((err) => {
      console.error('[tts-engine] synthesizeGroup failed:', err);
      this.callbacks.onGeminiDiag?.({
        mode: 'err',
        modelId: this.config.voiceSettings.engine,
        status: 'error',
        lastError: err?.message || String(err || 'Unexpected TTS error'),
        callsThisSession: this.geminiSessionCalls,
        lastChars: group.text.length,
        timestamp: Date.now()
      });
      return null;
    });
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

      // Prefetch 1 chunk ahead on Gemini TTS so the next chunk/box is already fetched while current audio
      // plays — eliminates 4-8s "Buffering..." dead-air pauses with ZERO extra API calls!
      // Keep Kokoro at 2 ahead (FIFO worker serialized!) so the next speaker is pre-synthesized before current line ends!
      const effectiveAhead =
        engine === 'gemini_tts' ? 1 :
        engine === 'kokoro' ? 2 :
        ahead;
      const maxBufferedSources = engine === 'gemini_tts' ? 2 : 3;

      // Schedule decoded buffers ahead on hardware audio timeline
      while (token === this.runToken && this.playing) {
        if (this.nextGroupToSchedule >= this.groups.length) {
          this.chapterFinishedScheduling = true;
          // Trigger background prefetch of NEXT chapter's first chunk well before this chapter finishes!
          if (this.nextChPrefetchRequested !== this.currentChapterIndex) {
            this.nextChPrefetchRequested = this.currentChapterIndex;
            this.callbacks.onPrepareNextChapter?.(this.currentBookId, this.currentChapterIndex);
          }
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
        // Prime rolling lookahead prefetch ahead of current schedule cursor.
        // On Gemini startup (nothing playing yet), fetch ONLY group 0 first so group 1 never competes!
        const loopAhead = engine === 'gemini_tts' ? 0 : effectiveAhead;
        for (let i = 0; i <= loopAhead; i++) {
          this.ensurePrefetched(groupIdx + i, token);
        }

        const cachedPromise = this.prefetchCache.get(groupIdx);
        const needsWait = this.activeSources.size === 0 || this.nextStartTime <= ctx.currentTime + 0.05;
        if (needsWait) this.callbacks.onBufferingChange(true);

        const synth = cachedPromise ? await cachedPromise : null;
        if (token !== this.runToken || !this.playing) return;
        if (needsWait) this.callbacks.onBufferingChange(false);

        if (!synth || synth.pcm.length === 0) {
          // If something is still playing on the AudioContext, wait until it drains before retry/fallback
          if (this.activeSources.size > 0) return;
          // Give Gemini ONE clean retry on transient stall before dropping to Browser TTS
          const retries = this.groupRetryCount.get(groupIdx) || 0;
          if (engine === 'gemini_tts' && retries < 1 && !/daily quota|Missing Gemini/i.test(this.lastGeminiError)) {
            this.groupRetryCount.set(groupIdx, retries + 1);
            this.prefetchCache.delete(groupIdx);
            this.callbacks.onToast('Gemini TTS stalled on this chunk — retrying once...', 'info');
            const ok = await this.sleepAbortable(800, token);
            if (!ok) return;
            continue;
          }
          this.currentGroupIdx = groupIdx;
          this.lastEmittedSegIdx = -1;
          this.speakWebSpeechGroup(this.groups[groupIdx], token);
          return;
        }
        // Start prefetching groupIdx + 1 immediately once groupIdx succeeds and begins scheduling!
        if (engine === 'gemini_tts' && groupIdx + 1 < this.groups.length) {
          this.ensurePrefetched(groupIdx + 1, token);
        }

        const group = this.groups[groupIdx];
        const info = this.getSpeakerInfo(group.speakerId);
        const nextGroup = this.groups[groupIdx + 1];
        const isCurrentSfx = !!synth.modelLabel?.startsWith('SFX (');
        const nextIsSfx =
          !!nextGroup &&
          nextGroup.segmentIndices.length === 1 &&
          !!detectContextualSfx(nextGroup.text, '', { kwangStyle: this.config.voiceSettings.kwangStyle });
        const baseGapSec = Math.max(0.02, (this.config.voiceSettings.gapMs ?? 80) / 1000);
        const sceneBreakExtra =
          engine !== 'gemini_tts' && /\*{3}|—{3}|-{3}|…|\.{3}$/.test((group.text || '').trim())
            ? Math.max(0, (this.config.voiceSettings.sceneBreakPauseMs ?? 450) / 1000)
            : 0;
        // Tight cinematic pacing around SFX (no awkward dead air before/after!)
        const gapSec = isCurrentSfx || nextIsSfx
          ? 0.02
          : (nextGroup && nextGroup.blockIndex !== group.endBlockIndex
              ? baseGapSec + 0.06
              : baseGapSec) + sceneBreakExtra;
        const playbackRate =
          engine === 'kokoro'
            ? 1.0
            : (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0);

        // True voice depth shift (-8..+4 st) + automatic deep bass fallback for low-pitch beasts!
        // Disabled on multi-speaker chunks here because assembleSmartSplicedAudio() applies each
        // speaker's depth STRICTLY to their own isolated slice (zero leak onto other characters!),
        // while single-speaker Gemini chunks (e.g. Yuan Li alone) keep their full deep old-monster depth!
        const isMultiSpk = !!group.secondarySpeakerId;
        const skipDspDepth = isMultiSpk;
        const depthSemitones = skipDspDepth ? 0 : (info.depth ?? 0);
        const pitchDetune = skipDspDepth
          ? 0
          : depthSemitones !== 0
            ? depthSemitones * 100
            : info.pitch && info.pitch <= 0.86
              ? Math.round(Math.max(-320, (info.pitch - 1.0) * 1050))
              : 0;
        const isBox =
          group.speakerId === 'SYS' ||
          /^[“"']?\[[\s\S]+\][”"']?$/.test((group.text || '').trim());
        const { node, startAt, endAt, cleanPcm } = this.schedulePCM(
          ctx,
          synth.pcm,
          synth.sampleRate,
          gapSec,
          playbackRate,
          synth.fxAlreadyBaked ? 0 : pitchDetune,
          synth.fxAlreadyBaked
            ? {
                mode: group.mode,
                speakerId: group.speakerId,
                volumeDb: info.volumeDb,
                pan: info.pan,
                skipFx: true,
                skipEdgeTrim: !!synth.exactSubSegments?.length
              }
            : {
                mode: group.mode,
                speakerId: group.speakerId,
                isBox,
                isNarration: group.isNarration,
                depth: depthSemitones,
                volumeDb: info.volumeDb,
                pan: info.pan,
                skipEdgeTrim: !!synth.exactSubSegments?.length
              }
        );
        this.activeSources.add(node);
        this.ambient.setDucking(true);
        this.nextGroupToSchedule = groupIdx + 1;

        // Immediately prefetch the next spoken chunk while a 0-cost SFX plays — kills dead-air pause after SFX!
        if (isCurrentSfx && groupIdx + 1 < this.groups.length) {
          this.ensurePrefetched(groupIdx + 1, token);
        }

        const primarySeg = this.segments[group.primarySegmentIndex];
        // Snap un-baked multi-segment Gemini TTS chunks to real silence valleys in the decoded PCM!
        const activeSubSegs = synth.exactSubSegments?.length
          ? synth.exactSubSegments
          : group.subSegments.length > 1
            ? alignSubSegmentsToPcmSilence(cleanPcm, synth.sampleRate, group.subSegments)
            : group.subSegments;
        if (primarySeg) {
          this.scheduledQueue.push({
            groupIdx,
            segmentIndex: group.primarySegmentIndex,
            segmentId: primarySeg.segmentId,
            subSegments: activeSubSegs,
            modelLabel: synth.modelLabel,
            startAt,
            endAt
          });
          this.recentHistory.push({
            groupIdx,
            pcm: cleanPcm,
            sampleRate: synth.sampleRate,
            playbackRate,
            detuneCents: synth.fxAlreadyBaked ? 0 : pitchDetune,
            gapSec,
            fx: synth.fxAlreadyBaked
              ? {
                  mode: group.mode,
                  speakerId: group.speakerId,
                  volumeDb: info.volumeDb,
                  pan: info.pan,
                  skipFx: true
                }
              : {
                  mode: group.mode,
                  speakerId: group.speakerId,
                  isBox,
                  isNarration: group.isNarration,
                  depth: depthSemitones,
                  volumeDb: info.volumeDb,
                  pan: info.pan
                },
            subSegments: activeSubSegs,
            primarySegmentIndex: group.primarySegmentIndex,
            segmentId: primarySeg.segmentId,
            modelLabel: synth.modelLabel,
            startAt,
            endAt,
            durationSec: Math.max(0.04, endAt - startAt)
          });
          this.pruneRecentHistory(ctx.currentTime);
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

        // Record stitched PCM (with baked acoustic FX + depth!) + sub-segment timestamps for OPFS cache & highlights
        const fxPcm = synth.fxAlreadyBaked
          ? synth.pcm
          : isMultiSpk
            ? synth.pcm
            : await this.bakeAcousticFxOffline(synth.pcm, synth.sampleRate, {
                mode: group.mode,
                speakerId: group.speakerId,
                isBox,
                depth: depthSemitones
              });
        if (token === this.runToken && this.playing) {
          const startMs = Math.round((this.stitchedSamples / synth.sampleRate) * 1000);
          this.stitchedChunks.push(fxPcm);
          this.stitchedSampleRate = synth.sampleRate;
          this.stitchedSamples += fxPcm.length;
          const endMs = Math.round((this.stitchedSamples / synth.sampleRate) * 1000);
          if (primarySeg) {
            const groupDurMs = Math.max(1, endMs - startMs);
            if (activeSubSegs.length > 1) {
              for (const sub of activeSubSegs) {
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
          this.ambient.setDucking(this.activeSources.size > 0);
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
    } catch (err: any) {
      console.error('[tts-engine] pumpTimeline error:', err);
      if (token === this.runToken) {
        this.callbacks.onBufferingChange(false);
        this.callbacks.onGeminiDiag?.({
          mode: 'err',
          modelId: this.config.voiceSettings.engine,
          status: 'error',
          lastError: err?.message || String(err || 'Playback error'),
          callsThisSession: this.geminiSessionCalls,
          lastChars: 0,
          timestamp: Date.now()
        });
        this.callbacks.onToast(`Audio playback error: ${err?.message || 'unknown error'}`, 'error');
        this.stop(false);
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
    const quotaMode = this.config.voiceSettings.geminiQuotaMode || 'balanced';
    const maxChunkChars = isGemini
      ? Math.max(900, Math.min(3200, this.config.voiceSettings.geminiMaxChunkChars || (quotaMode === 'ultra_saver' ? 3000 : 2400)))
      : isOrpheus
        ? 185
        : isKokoro
          ? 320
          : isPhonon
            ? 600
            : 420;
    const smartSplice = isGemini && quotaMode !== 'full_fx';
    const includeSfx = this.config.voiceSettings.sfxEnabled !== false;
    const isolateSfx = includeSfx && !smartSplice && !(isGemini && this.config.voiceSettings.geminiSkipSfxSplit);
    const isolateFxModes = !isGemini || quotaMode === 'full_fx';
    const hybridOn = isGemini && !!this.config.voiceSettings.geminiHybridMode && !this.narratorMergedCharId;
    // Keep 2-speaker batching ON whenever smartSplice is active (even with Hybrid Mode!),
    // so Hybrid Mode routes 'N' locally inside the group instead of splitting every box into a new API call!
    const allowMulti =
      isGemini &&
      this.config.voiceSettings.geminiMultiSpeakerMode !== 'per_speaker' &&
      (smartSplice || !hybridOn);
    const groups = buildMergedPlaybackGroups(
      segments,
      this.config.voiceSettings.mergeSameSpeaker,
      maxChunkChars,
      allowMulti,
      isolateSfx,
      {
        maxMultiTurns: quotaMode === 'ultra_saver' ? 14 : 10,
        isolateSpeakerFn: (id) => quotaMode !== 'ultra_saver' && this.isOtherworldlySpeaker(id),
        isolateFxModes,
        narratorAliasId: this.narratorMergedCharId,
        smartSplice,
        overflowLocalSpeaker: isGemini && smartSplice && (this.config.voiceSettings.geminiOverflowToLocal !== false),
        hybridLocalNarrator: hybridOn && smartSplice,
        includeSfx,
        kwangStyle: this.config.voiceSettings.kwangStyle
      }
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

      // Pure-SFX group in smartSplice mode: 0 API calls!
      if (!g.text.trim() && g.embeddedItems?.some((it) => it.kind === 'sfx')) {
        const rendered = await this.renderEmbeddedSfxOnly(g, 24000);
        if (rendered) return rendered;
      }

      // Save API calls & bake real CC0 Foley cues directly into offline chapter WAVs!
      if (isolateSfx && g.segmentIndices.length === 1) {
        const first = g.segmentIndices[0];
        const prev = segments.slice(Math.max(0, first - 2), first).map((s) => s.text).join(' ');
        const next = segments.slice(first + 1, Math.min(segments.length, first + 3)).map((s) => s.text).join(' ');
        const sfxMatch = detectContextualSfx(g.text, `${prev} ${next}`, { kwangStyle: this.config.voiceSettings.kwangStyle });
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
        if (engine === 'gemini_tts' && this.config.voiceSettings.geminiHybridMode && !this.narratorMergedCharId && g.speakerId === 'N' && !g.secondarySpeakerId) {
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
      const gInfo = this.getSpeakerInfo(g.speakerId);
      const fxPcm = synth.fxAlreadyBaked
        ? synth.pcm
        : await this.bakeAcousticFxOffline(synth.pcm, sampleRate, {
            mode: g.mode,
            speakerId: g.speakerId,
            isBox,
            depth: gInfo.depth || 0
          });
      const startMs = Math.round((totalSamples / sampleRate) * 1000);
      chunks.push(fxPcm);
      totalSamples += fxPcm.length;
      const endMs = Math.round((totalSamples / sampleRate) * 1000);

      const activeSubSegs = synth.exactSubSegments?.length ? synth.exactSubSegments : g.subSegments;
      const primarySeg = segments[g.primarySegmentIndex];
      if (primarySeg) {
        const gDurMs = Math.max(1, endMs - startMs);
        if (activeSubSegs.length > 1) {
          for (const sub of activeSubSegs) {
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
    const grpCfg = this.buildGroupingConfig();
    const { mergeEnabled, maxChunkChars, allowMulti, isolateSfx, grpOpts } = grpCfg;
    const rawGroups = buildMergedPlaybackGroups(segments, mergeEnabled, maxChunkChars, allowMulti, isolateSfx, grpOpts);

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
          grpOpts
        ).map((g) => remapRebuiltTailGroup(g, tailIndices, segments));
        rawGroups.splice(hitIdx, 1, ...rebuiltTail);
        rawGroups.forEach((g, idx) => { g.groupIndex = idx; });
      }
    }
    this.groups = rawGroups;

    const exactGroupIdx = this.groups.findIndex((g) => g.segmentIndices.includes(fromSegmentIndex));
    const nextGroupIdx = this.groups.findIndex((g) => g.segmentIndices.some((idx) => idx >= fromSegmentIndex));
    const targetGroupIdx = exactGroupIdx >= 0 ? exactGroupIdx : nextGroupIdx >= 0 ? nextGroupIdx : 0;

    // Fast-start first chunk on Gemini TTS: split an oversized opening group (>1100 chars or >5 turns)
    // so first audio begins in ~4-8s instead of waiting 1-2 minutes for a massive multi-speaker payload!
    if (grpCfg.isGemini && rawGroups[targetGroupIdx]) {
      const opener = rawGroups[targetGroupIdx];
      const openerTurns = opener.turns?.length || 1;
      if (opener.segmentIndices.length > 2 && (opener.text.length > 1100 || openerTurns > 5)) {
        const fastChars = 1100;
        const fastIndices: number[] = [];
        let accChars = 0;
        for (const gi of opener.segmentIndices) {
          const segLen = (segments[gi]?.text || '').length + 2;
          if (fastIndices.length > 0 && accChars + segLen > fastChars) break;
          fastIndices.push(gi);
          accChars += segLen;
        }
        const restIndices = opener.segmentIndices.slice(fastIndices.length);
        if (fastIndices.length > 0 && restIndices.length > 0) {
          const fastTail = buildMergedPlaybackGroups(
            fastIndices.map((idx) => segments[idx]).filter(Boolean),
            mergeEnabled,
            fastChars,
            allowMulti,
            isolateSfx,
            { ...grpOpts, maxMultiTurns: 5 }
          ).map((g) => remapRebuiltTailGroup(g, fastIndices, segments));
          const restTail = buildMergedPlaybackGroups(
            restIndices.map((idx) => segments[idx]).filter(Boolean),
            mergeEnabled,
            maxChunkChars,
            allowMulti,
            isolateSfx,
            grpOpts
          ).map((g) => remapRebuiltTailGroup(g, restIndices, segments));
          rawGroups.splice(targetGroupIdx, 1, ...fastTail, ...restTail);
          rawGroups.forEach((g, idx) => { g.groupIndex = idx; });
          this.groups = rawGroups;
        }
      }
    }

    this.nextGroupToSchedule = targetGroupIdx;
    this.currentGroupIdx = this.nextGroupToSchedule;
    this.lastEmittedSegIdx = fromSegmentIndex;
    this.lastMidAmbientCheckSeg = -999;
    this.lastEmittedModelLabel = '';
    this.chapterFinishedScheduling = false;
    this.scheduledQueue = [];
    this.groupRetryCount.clear();

    // Immediately emit the exact starting line so Focus Mode & highlights never lag on line 0 while buffering!
    const startSeg = segments[fromSegmentIndex];
    if (startSeg) {
      this.callbacks.onSegmentChange(fromSegmentIndex, startSeg.segmentId);
    }

    this.stitchedChunks = [];
    this.stitchedTimestamps = [];
    this.stitchedSamples = 0;
    this.recentHistory = [];
    this.nextChPrefetchRequested = -1;

    this.playing = true;
    this.paused = false;
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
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

    // Seed group 0 instantly if it was pre-synthesized in the background during the previous chapter!
    const seededPrefetch = this.nextChPrefetchPromise;
    if (fromSegmentIndex === 0 && seededPrefetch) {
      this.nextChPrefetchPromise = null;
      this.prefetchCache.set(
        0,
        seededPrefetch.then((hit) =>
          hit && hit.bookId === bookId && hit.chapterIndex === chapterIndex ? hit.synth : null
        )
      );
    }

    // Check OPFS for a pinned/cached full-chapter WAV first (500ms guard — local OPFS reads take <15ms!)
    this.withTimeout(loadChapterAudioFromOpfs(bookId, chapterIndex), 500, 'OPFS cache lookup')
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
    audio.playbackRate = Math.max(0.5, Math.min(3.0, this.config.voiceSettings.globalRate || 1.0));
    this.cachedAudioUrl = url;
    this.cachedAudioEl = audio;
    this.callbacks.onActiveTtsModel?.(`Offline WAV (${engineName})`);

    // Route cached OPFS WAV through the persistent AudioContext master EQ bus!
    try {
      const ctx = this.getAudioContext();
      if (this.masterGain && typeof ctx.createMediaElementSource === 'function') {
        const mediaSrc = ctx.createMediaElementSource(audio);
        mediaSrc.connect(this.masterGain);
        this.cachedMediaSource = mediaSrc;
      }
    } catch {
      // Fallback gracefully to direct HTMLAudioElement output
    }

    // Seek to matching segment timestamp if resuming mid-chapter.
    // If cached audio doesn't cover fromSegmentIndex, fall back to live synthesis instead of jumping to segment 0!
    const startTs = timestamps.find((t) => t.segmentIndex >= fromSegmentIndex);
    if (fromSegmentIndex > 0 && !startTs) {
      this.cleanupCachedAudio();
      this.startKeepAlive();
      this.pumpTimeline(token);
      return;
    }
    const targetSec = startTs && startTs.startMs > 0 ? startTs.startMs / 1000 : 0;
    let seekPending = targetSec > 0;
    const applyStartSeek = () => {
      if (token !== this.runToken || !this.cachedAudioEl || targetSec <= 0) return;
      try {
        this.cachedAudioEl.currentTime = targetSec;
      } catch {
        // Retry once metadata loads
      }
    };
    if (targetSec > 0) {
      audio.addEventListener('seeked', () => {
        if (token !== this.runToken) return;
        seekPending = false;
        syncCachedTime();
      }, { once: true });
      if (audio.readyState >= 1) {
        applyStartSeek();
      } else {
        audio.addEventListener('loadedmetadata', applyStartSeek, { once: true });
      }
    }

    let lastEmitted = -1;
    const syncCachedTime = () => {
      if (token !== this.runToken || !this.playing || !this.cachedAudioEl) return;
      if (audio.readyState < 1 || audio.seeking) return;
      if (seekPending) {
        if (Math.abs(audio.currentTime - targetSec) < 0.35) {
          seekPending = false;
        } else {
          return;
        }
      }
      const ms = this.cachedAudioEl.currentTime * 1000;
      let match = timestamps[0];
      for (const ts of timestamps) {
        if (ts.startMs <= ms) match = ts;
        else break;
      }
      if (match) {
        if (match.segmentIndex !== lastEmitted) {
          lastEmitted = match.segmentIndex;
          this.callbacks.onSegmentChange(match.segmentIndex, match.segmentId);
        }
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
    if (this.cachedMediaSource) {
      try {
        this.cachedMediaSource.disconnect();
      } catch {
        // Ignore
      }
      this.cachedMediaSource = null;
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
    this.paused = false;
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

    if (closeContext) {
      this.recentHistory = [];
      if (this.nextChPrefetchAbort) {
        try { this.nextChPrefetchAbort.abort('stopped'); } catch { /* ignore */ }
        this.nextChPrefetchAbort = null;
      }
      this.nextChPrefetchPromise = null;
      this.nextChPrefetchRequested = -1;
    }
    if (closeContext && this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  // Cancel any currently playing or pending voice preview immediately (prevents stacked rapid clicks!)
  public stopPreview() {
    this.previewReqId += 1;
    if (this.previewAudioEl) {
      try {
        this.previewAudioEl.pause();
        this.previewAudioEl.src = '';
      } catch {
        // Ignore
      }
      this.previewAudioEl = null;
    }
    if (this.previewBufferSource) {
      try {
        this.previewBufferSource.stop();
        this.previewBufferSource.disconnect();
      } catch {
        // Ignore
      }
      this.previewBufferSource = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  // Zero-API-call official Google demo preview URL for all 30 Gemini prebuilt voices
  private getGeminiDemoAudioUrl(voiceName: string): string {
    const clean = (voiceName || 'Charon').trim().toLowerCase();
    // Google Cloud docs host Aoede under the filename typo `aoeda`
    const slug = clean === 'aoede' ? 'aoeda' : clean;
    return `https://docs.cloud.google.com/static/text-to-speech/docs/audio/chirp3-hd-${encodeURIComponent(slug)}.wav`;
  }

  // Quick single-line voice preview for Cast Drawer & AI Voice Finder
  // Uses zero-API-call Google demo WAVs for Gemini TTS + strict single-flight cancellation for rapid clicks!
  public async previewVoice(
    sampleText: string,
    override: Partial<Pick<SpeakerVoiceInfo, 'voiceId' | 'geminiVoice' | 'phononVoice' | 'kokoroVoice' | 'pitch' | 'depth' | 'speed'>>
  ): Promise<void> {
    this.stopPreview();
    const myReq = this.previewReqId;

    const info: SpeakerVoiceInfo = {
      name: 'Preview',
      voiceId: override.voiceId || this.config.voiceSettings.narratorVoiceId || '',
      geminiVoice: override.geminiVoice || 'Charon',
      phononVoice: override.phononVoice || 'Hugh',
      kokoroVoice: override.kokoroVoice || 'am_michael',
      pitch: override.pitch || 1.0,
      depth: override.depth || 0,
      speed: override.speed || 1.0,
      badgeColor: 'bg-slate-600'
    };
    const depthSemitones = info.depth || 0;
    const previewDetuneCents =
      depthSemitones !== 0
        ? depthSemitones * 100
        : info.pitch && Math.abs(info.pitch - 1.0) > 0.01
          ? Math.round(Math.max(-500, Math.min(450, (info.pitch - 1.0) * 900)))
          : 0;
    const previewBassBoostDb =
      depthSemitones <= -2 ? Math.min(9, Math.abs(depthSemitones) * 1.4) : previewDetuneCents <= -200 ? 4.5 : 0;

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

    // 1) Gemini TTS: same-origin bundled demo WAV -> full Web Audio pitch, depth & bass boost (0 API calls, works offline!)
    if (engine === 'gemini_tts') {
      const slug = (info.geminiVoice || 'Charon').trim().toLowerCase();
      const localUrl = `/voices/gemini/${encodeURIComponent(slug)}.wav`;
      try {
        const ctx = this.getAudioContext();
        let buffer = this.previewBufferCache.get(slug);
        if (!buffer) {
          const res = await fetch(localUrl);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const arr = await res.arrayBuffer();
          if (myReq !== this.previewReqId) return;
          buffer = await ctx.decodeAudioData(arr);
          this.previewBufferCache.set(slug, buffer);
        }
        if (myReq !== this.previewReqId) return;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = Math.max(0.5, Math.min(3.0, info.speed || 1.0));
        if (previewDetuneCents !== 0 && 'detune' in src) {
          src.detune.value = Math.max(-900, Math.min(450, previewDetuneCents));
        }
        const extraNodes = this.connectAcousticFx(ctx, src, ctx.destination, 'none', 1.0, previewBassBoostDb);
        this.previewBufferSource = src;
        src.onended = () => {
          for (const n of extraNodes) {
            try { n.disconnect(); } catch { /* Ignore */ }
          }
          if (this.previewBufferSource === src) this.previewBufferSource = null;
        };
        src.start();
        return;
      } catch {
        if (myReq !== this.previewReqId) return;
        // Fallback to remote official Google WAV stream if local file unavailable (still 0 API calls!)
        const demoUrl = this.getGeminiDemoAudioUrl(info.geminiVoice);
        const played = await new Promise<boolean>((resolve) => {
          if (myReq !== this.previewReqId) {
            resolve(true);
            return;
          }
          const audio = new Audio(demoUrl);
          audio.playbackRate = Math.max(0.7, Math.min(1.5, info.speed || 1.0));
          this.previewAudioEl = audio;
          const done = (ok: boolean) => {
            if (this.previewAudioEl === audio) this.previewAudioEl = null;
            resolve(ok);
          };
          audio.onended = () => done(true);
          audio.onerror = () => done(false);
          audio.play().catch(() => done(false));
        });
        if (played || myReq !== this.previewReqId) return;
      }
    }

    try {
      let synth: SynthesizedAudio | null = null;
      if (engine === 'phonon') {
        const tts = await this.ensurePhonon();
        if (myReq !== this.previewReqId) return;
        const validVoice = await this.ensurePhononVoice(tts, info.phononVoice);
        if (myReq !== this.previewReqId) return;
        const pcm = await this.withTimeout(
          Promise.resolve(tts.synth(applyGlossaryToText(sampleText, this.config.glossary), validVoice ? { voice: validVoice } : undefined)),
          20000,
          'Phonon preview'
        );
        if (myReq !== this.previewReqId) return;
        synth = { pcm: pcm instanceof Float32Array ? pcm : new Float32Array(pcm), sampleRate: tts.sampleRate || 24000 };
      } else if (engine === 'kokoro') synth = await this.synthKokoroGroup(fakeGroup, info);
      else if (engine === 'orpheus') synth = await this.synthOrpheusGroup(fakeGroup);
      else if (engine === 'edge') synth = await this.synthEdgeGroup(fakeGroup, info);

      if (myReq !== this.previewReqId) return;
      if (synth && synth.pcm.length > 0) {
        const ctx = this.getAudioContext();
        const buffer = ctx.createBuffer(1, synth.pcm.length, synth.sampleRate);
        buffer.getChannelData(0).set(synth.pcm);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = Math.max(0.5, Math.min(3.0, info.speed || 1.0));
        if (previewDetuneCents !== 0 && 'detune' in src) {
          src.detune.value = Math.max(-900, Math.min(450, previewDetuneCents));
        }
        const extraNodes = this.connectAcousticFx(ctx, src, ctx.destination, 'none', 1.0, previewBassBoostDb);
        this.previewBufferSource = src;
        src.onended = () => {
          for (const n of extraNodes) {
            try { n.disconnect(); } catch { /* Ignore */ }
          }
          if (this.previewBufferSource === src) this.previewBufferSource = null;
        };
        src.start();
        return;
      }
    } catch {
      if (myReq !== this.previewReqId) return;
      // Fall through to Web Speech preview
    }

    if (myReq !== this.previewReqId) return;
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(applyGlossaryToText(sampleText, this.config.glossary));
      const v = this.config.availableVoices.find((x) => x.voiceURI === info.voiceId);
      if (v) u.voice = v;
      u.pitch = Math.max(0.5, Math.min(1.8, info.pitch || 1.0));
      u.rate = Math.max(0.5, Math.min(3.0, (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0)));
      window.speechSynthesis.speak(u);
    }
  }

  public destroy() {
    this.stopPreview();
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
