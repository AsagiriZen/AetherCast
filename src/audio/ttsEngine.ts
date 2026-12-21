// Persistent AudioContext + Rolling Lookahead Prefetch Buffer + Phonon 31M + Kokoro-82M Worker + Gemini 3.8 Flash TTS
// Eliminates character-switch delays by keeping ONE AudioContext alive and prefetching 2–3 upcoming groups ahead.
import type {
  AiSettings,
  AudioTimestamp,
  CharacterRecord,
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
  encodeFloat32ToWavBlob,
  modeToGeminiStyle,
  pcm16Base64ToFloat32,
  type MergedPlaybackGroup
} from './audioUtils';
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
}

interface SynthesizedAudio {
  pcm: Float32Array;
  sampleRate: number;
}

interface ScheduledMeta {
  groupIdx: number;
  segmentIndex: number;
  segmentId: string;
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
  private chapterFinishedScheduling = false;
  private prefetchCache = new Map<number, Promise<SynthesizedAudio | null>>();
  private stitchedChunks: Float32Array[] = [];
  private stitchedTimestamps: AudioTimestamp[] = [];
  private stitchedSampleRate = 24000;
  private stitchedSamples = 0;
  private onVisibilityHandler: (() => void) | null = null;
  private webSpeechKeepAliveTimer: number | null = null;

  // Dedicated Kokoro worker (lazy)
  private kokoroWorker: Worker | null = null;
  private workerReqSeq = 1;
  private workerPending = new Map<
    number,
    { resolve: (val: SynthesizedAudio) => void; reject: (err: Error) => void }
  >();

  // Phonon 31M instance (runs inside phonon-tts's own internal Web Worker, lazy)
  private phononInstance: any = null;
  private phononLoading: Promise<any> | null = null;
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

  private syncActiveSegmentToClock() {
    if (!this.ctx || !this.scheduledQueue.length) return;
    const now = this.ctx.currentTime;
    const active =
      this.scheduledQueue.find((m) => m.startAt <= now && now <= m.endAt) ||
      this.scheduledQueue.find((m) => m.endAt >= now);
    if (active && active.segmentIndex !== this.lastEmittedSegIdx) {
      this.lastEmittedSegIdx = active.segmentIndex;
      this.currentGroupIdx = active.groupIdx;
      this.callbacks.onSegmentChange(active.segmentIndex, active.segmentId);
    }
  }

  public updateConfig(next: FullCastAudioEngine['config']) {
    this.config = next;
  }

  private getAudioContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AC({ sampleRate: 24000 });
      this.nextStartTime = 0;
      this.ctx.onstatechange = () => {
        if (this.playing && this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
      };
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  // Exact persistent timeline cursor scheduler matching user snippet
  private schedulePCM(
    ctx: AudioContext,
    float32Pcm: Float32Array,
    sampleRate: number,
    gapSec = 0.08,
    playbackRate = 1.0
  ): { node: AudioBufferSourceNode; startAt: number; endAt: number } {
    const buffer = ctx.createBuffer(1, Math.max(1, float32Pcm.length), sampleRate);
    buffer.getChannelData(0).set(float32Pcm);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = Math.max(0.5, Math.min(2.0, playbackRate));
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextStartTime);
    src.start(startAt);

    const effectiveDuration = buffer.duration / src.playbackRate.value;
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
    const ch = this.config.characters.find((c) => c.characterId === speakerId);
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

  private async ensurePhonon(): Promise<any> {
    if (this.phononInstance) return this.phononInstance;
    if (this.phononLoading) return this.phononLoading;

    this.phononLoading = (async () => {
      this.callbacks.onModelStatus({
        engine: 'phonon',
        state: 'loading',
        progress: 5,
        message: 'Downloading Phonon 31M (~64 MB, cached in browser)...'
      });

      const mod: any = await import('phonon-tts');
      const PhononTTS = mod.PhononTTS;
      if (!PhononTTS?.load) throw new Error('phonon-tts did not export PhononTTS.load');

      const instance = await PhononTTS.load({
        lang: 'en',
        quant: 'q8',
        device: 'auto',
        cache: true,
        onProgress: (p: { file: string; loaded: number; total: number | null; cached: boolean }) => {
          const pct = p.total ? Math.min(99, Math.round((p.loaded / p.total) * 100)) : 50;
          this.callbacks.onModelStatus({
            engine: 'phonon',
            state: 'loading',
            progress: pct,
            message: p.cached
              ? `Loading cached ${p.file}...`
              : `Downloading ${p.file} (${pct}%)...`
          });
        }
      });

      this.phononInstance = instance;
      this.phononVoices = Array.isArray(instance.voices) ? instance.voices : [];
      this.callbacks.onModelStatus({
        engine: 'phonon',
        state: 'ready',
        progress: 100,
        voices: this.phononVoices,
        backend: `${String(instance.device || 'cpu').toUpperCase()} (${instance.threads || 1}t)`,
        message: `Phonon 31M ready • ${String(instance.device || 'cpu').toUpperCase()} • ${this.phononVoices.length} voices`
      });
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
    this.kokoroWorker = worker;
    return worker;
  }

  private async synthGeminiGroup(group: MergedPlaybackGroup, info: SpeakerVoiceInfo): Promise<SynthesizedAudio | null> {
    const apiKey = this.config.aiSettings.apiKey;
    if (!apiKey) return null;

    const vs = this.config.voiceSettings;
    const pool = buildGeminiTtsCandidateList(this.config.geminiTtsPool, {
      preferredModel: vs.geminiTtsModel,
      lockModel: vs.geminiTtsLockModel,
      allow25Fallback: vs.geminiTtsAllow25Fallback
    });
    const isLocked = !!vs.geminiTtsLockModel && !!(vs.geminiTtsModel || '').trim();
    const style = modeToGeminiStyle(group.mode);
    let lastError = '';

    for (const modelId of pool) {
      const useMeta = supportsSpeechMetadata(modelId);
      const buildBody = (withMeta: boolean) => ({
        contents: [
          {
            parts: [
              withMeta
                ? { text: group.text, speech_metadata: { style } }
                : { text: group.text }
            ]
          }
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: info.geminiVoice || 'Puck' }
            }
          }
        }
      });

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const maxAttempts = isLocked ? 3 : 2;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          let res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildBody(useMeta))
          });

          // Gracefully retry without speech_metadata if endpoint rejects it
          if (res.status === 400 && useMeta) {
            res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(buildBody(false))
            });
          }

          if (res.ok) {
            const data = await res.json();
            const b64 = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
            if (b64) {
              this.callbacks.onActiveTtsModel?.(modelId);
              return { pcm: pcm16Base64ToFloat32(b64), sampleRate: 24000 };
            }
            lastError = `${modelId}: empty audio response`;
            break;
          }

          lastError = `${modelId}: HTTP ${res.status}`;
          // Retry transient 429/503/500 with brief backoff before abandoning a 3.x model!
          if ((res.status === 429 || res.status === 503 || res.status === 500) && attempt < maxAttempts - 1) {
            const delayMs = 1100 * Math.pow(2, attempt);
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          break;
        } catch (err: any) {
          lastError = `${modelId}: ${err?.message || 'network error'}`;
          if (attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 900));
            continue;
          }
        }
      }
    }

    if (lastError) {
      this.callbacks.onToast(
        isLocked
          ? `Locked Gemini TTS failed (${lastError}).`
          : `Gemini TTS unavailable (${lastError}).`,
        'error'
      );
    }
    return null;
  }

  private async synthPhononGroup(group: MergedPlaybackGroup, info: SpeakerVoiceInfo): Promise<SynthesizedAudio | null> {
    const tts = await this.ensurePhonon();
    const validVoice =
      this.phononVoices.length === 0
        ? undefined
        : this.phononVoices.find((v) => v.toLowerCase() === info.phononVoice.toLowerCase()) ||
          this.phononVoices[0];
    const chunks: Float32Array[] = [];
    for await (const chunk of tts.stream(group.text, validVoice ? { voice: validVoice } : undefined)) {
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
    this.callbacks.onActiveTtsModel?.(`Phonon 31M (${validVoice || 'default'})`);
    return { pcm: merged, sampleRate: tts.sampleRate || 24000 };
  }

  private async synthKokoroGroup(group: MergedPlaybackGroup, info: SpeakerVoiceInfo): Promise<SynthesizedAudio | null> {
    const worker = this.ensureKokoroWorker();
    const requestId = this.workerReqSeq++;
    const rate = (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0);
    return new Promise<SynthesizedAudio>((resolve, reject) => {
      this.workerPending.set(requestId, { resolve, reject });
      worker.postMessage({
        type: 'synth',
        requestId,
        engine: 'kokoro',
        text: group.text,
        voice: info.kokoroVoice || 'am_michael',
        speed: rate
      });
    });
  }

  private async synthEdgeGroup(group: MergedPlaybackGroup, info: SpeakerVoiceInfo): Promise<SynthesizedAudio | null> {
    const proxy = this.config.voiceSettings.edgeProxyUrl;
    if (!proxy) return null;
    try {
      const url = `${proxy}?text=${encodeURIComponent(group.text)}&voice=${encodeURIComponent(info.voiceId || 'en-US-AriaNeural')}&rate=${this.config.voiceSettings.globalRate || 1.0}`;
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

  private async synthesizeGroup(group: MergedPlaybackGroup): Promise<SynthesizedAudio | null> {
    const engine: TtsEngineId = this.config.voiceSettings.engine;
    const info = this.getSpeakerInfo(group.speakerId);

    try {
      if (engine === 'gemini_tts') {
        const res = await this.synthGeminiGroup(group, info);
        if (res) return res;
      } else if (engine === 'phonon') {
        const res = await this.synthPhononGroup(group, info);
        if (res) return res;
      } else if (engine === 'kokoro') {
        const res = await this.synthKokoroGroup(group, info);
        if (res) return res;
      } else if (engine === 'edge') {
        const res = await this.synthEdgeGroup(group, info);
        if (res) return res;
      }
    } catch (err: any) {
      this.callbacks.onToast(
        `${engine} unavailable (${err?.message || 'error'}), falling back to Browser TTS`,
        'error'
      );
    }

    return null; // Signals caller to fall back cleanly to Enhanced Web Speech API
  }

  private ensurePrefetched(groupIdx: number, token: number) {
    if (groupIdx < 0 || groupIdx >= this.groups.length) return;
    if (this.prefetchCache.has(groupIdx)) return;
    const group = this.groups[groupIdx];
    const p = this.synthesizeGroup(group).catch(() => null);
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
    const u = new SpeechSynthesisUtterance(group.text);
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
          timestamps: this.stitchedTimestamps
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

      // Schedule up to 3 decoded buffers ahead (or ~10s buffered on hardware audio timeline)
      while (token === this.runToken && this.playing) {
        if (this.nextGroupToSchedule >= this.groups.length) {
          this.chapterFinishedScheduling = true;
          if (this.activeSources.size === 0) {
            this.finalizeChapterCache();
            this.callbacks.onChapterComplete();
          }
          return;
        }

        const bufferedAheadSec = this.nextStartTime - ctx.currentTime;
        if (this.activeSources.size >= 3 && bufferedAheadSec >= 4.0) {
          return;
        }

        const groupIdx = this.nextGroupToSchedule;
        // Prime rolling lookahead prefetch ahead of current schedule cursor
        for (let i = 0; i <= ahead; i++) {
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

        const { node, startAt, endAt } = this.schedulePCM(ctx, synth.pcm, synth.sampleRate, gapSec, playbackRate);
        this.activeSources.add(node);
        this.nextGroupToSchedule = groupIdx + 1;

        // Record stitched PCM + timestamp for OPFS cache
        const startMs = Math.round((this.stitchedSamples / synth.sampleRate) * 1000);
        this.stitchedChunks.push(synth.pcm);
        this.stitchedSampleRate = synth.sampleRate;
        this.stitchedSamples += synth.pcm.length;
        const endMs = Math.round((this.stitchedSamples / synth.sampleRate) * 1000);
        const primarySeg = this.segments[group.primarySegmentIndex];
        if (primarySeg) {
          this.stitchedTimestamps.push({
            segmentIndex: group.primarySegmentIndex,
            segmentId: primarySeg.segmentId,
            startMs,
            endMs
          });
          this.scheduledQueue.push({
            groupIdx,
            segmentIndex: group.primarySegmentIndex,
            segmentId: primarySeg.segmentId,
            startAt,
            endAt
          });
        }

        // Emit immediately for the very first active buffer so UI highlights right away
        if (this.activeSources.size === 1 && primarySeg) {
          this.lastEmittedSegIdx = group.primarySegmentIndex;
          this.currentGroupIdx = groupIdx;
          this.callbacks.onSegmentChange(group.primarySegmentIndex, primarySeg.segmentId);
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
    signal?: AbortSignal
  ): Promise<{ saved: boolean; sizeBytes: number; durationMs: number; error?: string }> {
    const engine = this.config.voiceSettings.engine;
    if (engine === 'webspeech') {
      return {
        saved: false,
        sizeBytes: 0,
        durationMs: 0,
        error: 'Browser Web Speech cannot record audio files. Switch to Phonon 31M, Kokoro-82M, Gemini TTS, or Edge Proxy.'
      };
    }
    if (!segments.length) {
      return { saved: false, sizeBytes: 0, durationMs: 0, error: 'Chapter has no speakable text.' };
    }

    const groups = buildMergedPlaybackGroups(
      segments,
      this.config.voiceSettings.mergeSameSpeaker,
      420
    );

    const chunks: Float32Array[] = [];
    const timestamps: AudioTimestamp[] = [];
    let sampleRate = 24000;
    let totalSamples = 0;
    const gapSec = Math.max(0.02, (this.config.voiceSettings.gapMs ?? 80) / 1000);

    for (let i = 0; i < groups.length; i++) {
      if (signal?.aborted) {
        return { saved: false, sizeBytes: 0, durationMs: 0, error: 'Cancelled' };
      }
      const g = groups[i];
      const info = this.getSpeakerInfo(g.speakerId);
      let synth: SynthesizedAudio | null = null;

      if (engine === 'gemini_tts') synth = await this.synthGeminiGroup(g, info);
      else if (engine === 'phonon') {
        const tts = await this.ensurePhonon();
        const validVoice =
          this.phononVoices.length === 0
            ? undefined
            : this.phononVoices.find((v) => v.toLowerCase() === info.phononVoice.toLowerCase()) ||
              this.phononVoices[0];
        const sChunks: Float32Array[] = [];
        for await (const ch of tts.stream(g.text, validVoice ? { voice: validVoice, signal } : { signal })) {
          if (signal?.aborted) return { saved: false, sizeBytes: 0, durationMs: 0, error: 'Cancelled' };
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
      else if (engine === 'edge') synth = await this.synthEdgeGroup(g, info);

      if (!synth || synth.pcm.length === 0) {
        return {
          saved: false,
          sizeBytes: 0,
          durationMs: 0,
          error: `Synthesis failed on chunk ${i + 1}/${groups.length} (${engine}).`
        };
      }

      sampleRate = synth.sampleRate || 24000;
      const startMs = Math.round((totalSamples / sampleRate) * 1000);
      chunks.push(synth.pcm);
      totalSamples += synth.pcm.length;
      const endMs = Math.round((totalSamples / sampleRate) * 1000);

      const primarySeg = segments[g.primarySegmentIndex];
      if (primarySeg) {
        timestamps.push({
          segmentIndex: g.primarySegmentIndex,
          segmentId: primarySeg.segmentId,
          startMs,
          endMs
        });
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

      onProgress?.(i + 1, groups.length);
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
        pinned: true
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
    this.groups = buildMergedPlaybackGroups(
      segments,
      this.config.voiceSettings.mergeSameSpeaker && this.config.voiceSettings.engine !== 'webspeech',
      420
    );

    const targetGroupIdx = Math.max(
      0,
      this.groups.findIndex((g) => g.segmentIndices.includes(fromSegmentIndex))
    );
    this.nextGroupToSchedule = targetGroupIdx >= 0 ? targetGroupIdx : 0;
    this.currentGroupIdx = this.nextGroupToSchedule;
    this.lastEmittedSegIdx = -1;
    this.chapterFinishedScheduling = false;
    this.scheduledQueue = [];

    this.stitchedChunks = [];
    this.stitchedTimestamps = [];
    this.stitchedSamples = 0;

    this.playing = true;
    this.webSpeechErrorStreak = 0;
    this.runToken += 1;
    const token = this.runToken;
    this.callbacks.onPlayingChange(true);
    this.startKeepAlive();

    // Check OPFS for a pinned/cached full-chapter WAV first (zero latency, works 100% offline & in background!)
    loadChapterAudioFromOpfs(bookId, chapterIndex)
      .then((cached) => {
        if (token !== this.runToken || !this.playing) return;
        if (cached && cached.blob.size > 44 && cached.meta.timestamps?.length) {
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
    this.callbacks.onPlayingChange(false);
    this.callbacks.onBufferingChange(false);

    for (const id of this.timers) clearTimeout(id);
    this.timers = [];
    if (this.webSpeechKeepAliveTimer !== null) {
      clearInterval(this.webSpeechKeepAliveTimer);
      this.webSpeechKeepAliveTimer = null;
    }
    this.cleanupCachedAudio();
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
        const validVoice =
          this.phononVoices.length === 0
            ? undefined
            : this.phononVoices.find((v) => v.toLowerCase() === info.phononVoice.toLowerCase()) || this.phononVoices[0];
        const pcm = await tts.synth(sampleText, validVoice ? { voice: validVoice } : undefined);
        synth = { pcm: pcm instanceof Float32Array ? pcm : new Float32Array(pcm), sampleRate: tts.sampleRate || 24000 };
      } else if (engine === 'kokoro') synth = await this.synthKokoroGroup(fakeGroup, info);
      else if (engine === 'edge') synth = await this.synthEdgeGroup(fakeGroup, info);

      if (synth && synth.pcm.length > 0) {
        const ctx = this.getAudioContext();
        const buffer = ctx.createBuffer(1, synth.pcm.length, synth.sampleRate);
        buffer.getChannelData(0).set(synth.pcm);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = Math.max(0.5, Math.min(2.0, info.speed || 1.0));
        src.connect(ctx.destination);
        src.start();
        return;
      }
    } catch {
      // Fall through to Web Speech preview
    }

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(sampleText);
      const v = this.config.availableVoices.find((x) => x.voiceURI === info.voiceId);
      if (v) u.voice = v;
      u.pitch = Math.max(0.5, Math.min(1.8, info.pitch || 1.0));
      u.rate = Math.max(0.5, Math.min(2.0, (info.speed || 1.0) * (this.config.voiceSettings.globalRate || 1.0)));
      window.speechSynthesis.speak(u);
    }
  }

  public destroy() {
    this.stop(true, false);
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
