// Dedicated Web Worker for Kokoro-82M local neural TTS (Phonon 31M manages its own internal worker).
// Lazy-loads kokoro-js strictly when selected by the user.

interface LoadMsg {
  type: 'load';
  engine: 'kokoro';
}

interface SynthMsg {
  type: 'synth';
  requestId: number;
  engine: 'kokoro';
  text: string;
  voice?: string;
  blend?: string; // Optional weighted secondary voice e.g. "am_fenrir:0.35"
  speed?: number;
}

interface CancelMsg {
  type: 'cancel';
  requestId?: number;
}

type WorkerInMessage = LoadMsg | SynthMsg | CancelMsg;

let kokoroInstance: any = null;
let loadPromise: Promise<any> | null = null;
let loadedBackend = 'WASM (q8)';
const abortedIds = new Set<number>();
// Strictly serialize ONNX Runtime WASM inference — concurrent tts.generate() calls deadlock/corrupt the session!
let synthQueue: Promise<void> = Promise.resolve();

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function ensureKokoroLoaded() {
  if (kokoroInstance) {
    // Always re-emit ready status so clicking Load/Pre-warm or revisiting Settings never appears stuck/dead
    self.postMessage({
      type: 'status',
      engine: 'kokoro',
      state: 'ready',
      progress: 100,
      message: `Kokoro-82M ready (${loadedBackend})`,
      backend: loadedBackend
    });
    return kokoroInstance;
  }
  if (loadPromise) {
    self.postMessage({
      type: 'status',
      engine: 'kokoro',
      state: 'loading',
      progress: 25,
      message: 'Still loading Kokoro-82M in background...'
    });
    return loadPromise;
  }

  loadPromise = (async () => {
    self.postMessage({
      type: 'status',
      engine: 'kokoro',
      state: 'loading',
      progress: 3,
      message: 'Initializing Kokoro-82M (q8 · ~86 MB, cached locally)...'
    });

    const mod: any = await import('kokoro-js');
    const KokoroTTS = mod.KokoroTTS;
    if (!KokoroTTS?.from_pretrained) {
      throw new Error('kokoro-js package did not expose KokoroTTS.from_pretrained');
    }

    let lastEmit = 0;
    const progress_callback = (info: any) => {
      const now = Date.now();
      if (info?.status === 'progress') {
        const pct = typeof info.progress === 'number' ? Math.max(4, Math.min(98, Math.round(info.progress))) : 0;
        if (now - lastEmit < 160 && pct < 98) return;
        lastEmit = now;
        const file = String(info.file || 'model').split('/').pop() || 'model';
        const loaded = typeof info.loaded === 'number' ? info.loaded : 0;
        const total = typeof info.total === 'number' ? info.total : 0;
        const sizeLabel = total > 0 ? `${formatMb(loaded)} / ${formatMb(total)}` : formatMb(loaded);
        self.postMessage({
          type: 'status',
          engine: 'kokoro',
          state: 'loading',
          progress: pct,
          message: `Downloading ${file} (${sizeLabel} · ${pct}%)`
        });
      } else if (info?.status === 'download') {
        const file = String(info.file || 'model').split('/').pop() || 'model';
        self.postMessage({
          type: 'status',
          engine: 'kokoro',
          state: 'loading',
          progress: 6,
          message: `Fetching ${file}...`
        });
      } else if (info?.status === 'initiate') {
        const file = String(info.file || 'model').split('/').pop() || 'model';
        self.postMessage({
          type: 'status',
          engine: 'kokoro',
          state: 'loading',
          progress: 5,
          message: `Checking cache for ${file}...`
        });
      } else if (info?.status === 'done') {
        const file = String(info.file || 'model').split('/').pop() || 'model';
        self.postMessage({
          type: 'status',
          engine: 'kokoro',
          state: 'loading',
          progress: 96,
          message: `Warming up ${file}...`
        });
      }
    };

    // Always use quantized q8 on WASM (~86 MB, reliable across all browsers/GPUs) instead of
    // auto-selecting WebGPU fp32 (~326 MB!) which caused slow downloads and silent double-downloads on fallback.
    loadedBackend = 'WASM (q8)';
    kokoroInstance = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype: 'q8',
      device: 'wasm',
      progress_callback
    });

    self.postMessage({
      type: 'status',
      engine: 'kokoro',
      state: 'ready',
      progress: 100,
      message: `Kokoro-82M ready (${loadedBackend})`,
      backend: loadedBackend
    });

    return kokoroInstance;
  })();

  try {
    return await loadPromise;
  } catch (err) {
    loadPromise = null;
    throw err;
  }
}

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;

  if (msg.type === 'cancel') {
    if (typeof msg.requestId === 'number') abortedIds.add(msg.requestId);
    return;
  }

  if (msg.type === 'load') {
    try {
      await ensureKokoroLoaded();
    } catch (err: any) {
      self.postMessage({
        type: 'status',
        engine: 'kokoro',
        state: 'error',
        message: err?.message || 'Failed to load Kokoro-82M'
      });
    }
    return;
  }

  if (msg.type === 'synth') {
    const { requestId, text, voice, blend, speed } = msg;
    const runOne = async () => {
      if (abortedIds.has(requestId)) {
        abortedIds.delete(requestId);
        return;
      }
      try {
        const tts = await ensureKokoroLoaded();
        if (abortedIds.has(requestId)) {
          abortedIds.delete(requestId);
          return;
        }
        const safeText = (text || '').trim();
        if (!safeText) {
          self.postMessage({ type: 'error', requestId, error: 'Empty text' });
          return;
        }
        // Tell main thread model download/init finished and actual WASM inference is starting now
        self.postMessage({ type: 'generating', requestId });
        const primaryVoice = voice || 'am_michael';
        let genOpts: Record<string, any> = {
          voice: primaryVoice,
          speed: speed || 1.0
        };
        // Optional Kokoro weighted voice blending (e.g. "am_fenrir:0.35") when kokoro-js exposes voice tensors
        if (blend && blend.includes(':')) {
          const [secVoiceRaw, wRaw] = blend.split(':');
          const secVoice = (secVoiceRaw || '').trim();
          const secW = Math.max(0.05, Math.min(0.95, Number(wRaw) || 0.35));
          if (secVoice && secVoice !== primaryVoice && typeof tts.get_voice_style === 'function') {
            try {
              const sA = await tts.get_voice_style(primaryVoice);
              const sB = await tts.get_voice_style(secVoice);
              const dA = sA?.data;
              const dB = sB?.data;
              if (dA && dB && dA.length === dB.length) {
                const mixed = new Float32Array(dA.length);
                const wA = 1 - secW;
                for (let i = 0; i < dA.length; i++) mixed[i] = dA[i] * wA + dB[i] * secW;
                genOpts = { voice: mixed, speed: speed || 1.0 };
              }
            } catch {
              // Fall back cleanly to primary voice
            }
          }
        }
        const result = await tts.generate(safeText, genOpts);
        if (abortedIds.has(requestId)) {
          abortedIds.delete(requestId);
          return;
        }
        const raw: Float32Array =
          result?.audio instanceof Float32Array
            ? result.audio
            : new Float32Array(result?.audio || []);
        const rate: number = result?.sampling_rate || 24000;
        const copy = new Float32Array(raw);
        self.postMessage(
          { type: 'audio', requestId, sampleRate: rate, pcm: copy },
          { transfer: [copy.buffer] }
        );
      } catch (err: any) {
        self.postMessage({
          type: 'error',
          requestId,
          error: err?.message || 'Kokoro synthesis failed'
        });
      }
    };
    const next = synthQueue.then(runOne, runOne);
    synthQueue = next.then(() => undefined, () => undefined);
  }
};
