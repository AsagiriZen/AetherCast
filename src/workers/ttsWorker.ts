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
  speed?: number;
}

interface CancelMsg {
  type: 'cancel';
  requestId?: number;
}

type WorkerInMessage = LoadMsg | SynthMsg | CancelMsg;

let kokoroInstance: any = null;
const abortedIds = new Set<number>();

async function ensureKokoroLoaded() {
  if (kokoroInstance) return kokoroInstance;
  self.postMessage({
    type: 'status',
    engine: 'kokoro',
    state: 'loading',
    progress: 12,
    message: 'Loading Kokoro-82M (~86 MB, cached locally)...'
  });

  const mod: any = await import('kokoro-js');
  const KokoroTTS = mod.KokoroTTS;
  if (!KokoroTTS?.from_pretrained) {
    throw new Error('kokoro-js package did not expose KokoroTTS.from_pretrained');
  }

  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  let backend = 'WASM (q8)';
  try {
    kokoroInstance = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype: hasWebGpu ? 'fp32' : 'q8',
      device: hasWebGpu ? 'webgpu' : 'wasm'
    });
    backend = hasWebGpu ? 'WebGPU (fp32)' : 'WASM (q8)';
  } catch {
    kokoroInstance = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', {
      dtype: 'q8',
      device: 'wasm'
    });
    backend = 'WASM (q8)';
  }

  self.postMessage({
    type: 'status',
    engine: 'kokoro',
    state: 'ready',
    progress: 100,
    message: `Kokoro-82M ready (${backend})`,
    backend
  });

  return kokoroInstance;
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
    const { requestId, text, voice, speed } = msg;
    try {
      const tts = await ensureKokoroLoaded();
      if (abortedIds.has(requestId)) {
        abortedIds.delete(requestId);
        return;
      }
      const result = await tts.generate(text, {
        voice: voice || 'am_michael',
        speed: speed || 1.0
      });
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
  }
};
