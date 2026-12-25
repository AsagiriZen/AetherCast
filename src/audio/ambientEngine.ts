// Ambient Background Soundscape Engine (zero extra API cost!)
// Loops subtle Web Audio soundscapes matched to chapter/scene environment (rain, storm, snow, wind,
// fire, cave, forest, river, night, battle, temple, crowd) on a dedicated GainNode under TTS audio.
import type { AmbientSoundscapeId } from '../types';

export type ResolvedAmbient = Exclude<AmbientSoundscapeId, 'auto'>;

export const AMBIENT_OPTIONS: Array<{ id: AmbientSoundscapeId; label: string }> = [
  { id: 'auto', label: 'Auto (Scene Context)' },
  { id: 'none', label: 'Off' },
  { id: 'rain', label: 'Rain' },
  { id: 'storm', label: 'Thunderstorm' },
  { id: 'snow', label: 'Snow / Winter Wind' },
  { id: 'wind', label: 'Mountain Wind' },
  { id: 'fire', label: 'Campfire / Hearth' },
  { id: 'cave', label: 'Deep Cave' },
  { id: 'forest', label: 'Bamboo Forest' },
  { id: 'river', label: 'Sea / River' },
  { id: 'night', label: 'Quiet Night' },
  { id: 'battle', label: 'Battlefield Rumble' },
  { id: 'temple', label: 'Temple / Hall' },
  { id: 'crowd', label: 'City / Market' }
];

const ENV_PATTERNS: Array<{ id: ResolvedAmbient; re: RegExp; weight: number }> = [
  { id: 'storm', re: /\b(?:thunderstorm|lightning\s+(?:bolt|strike|strikes|crack|cracks|flashes)|thunder\s+(?:roars|rumbles|claps|strikes)|tempest|tribulation\s+lightning)\b/gi, weight: 2.2 },
  { id: 'rain', re: /\b(?:heavy\s+rain|pouring\s+rain|it\s+is\s+raining|it\s+rains|raindrops?|downpour|drizzle|drenched\s+in\s+rain|sound\s+of\s+rain|umbrellas?)\b/gi, weight: 2.4 },
  { id: 'snow', re: /\b(?:snowing|snowfall|blizzard|snowflakes?|snow-covered|heavy\s+snow|freezing\s+snow|bitter\s+winter)\b/gi, weight: 2.6 },
  { id: 'cave', re: /\b(?:cave|cavern|underground\s+(?:chamber|tunnel|palace|cave)|subterranean|secret\s+chamber|secluded\s+cave)\b/gi, weight: 1.8 },
  { id: 'forest', re: /\b(?:forest|deep\s+woods|bamboo\s+grove|jungle|thick\s+trees|dense\s+trees|wooden\s+grove)\b/gi, weight: 1.7 },
  { id: 'fire', re: /\b(?:campfire|bonfire|blazing\s+flames?|raging\s+fire|inferno|crackling\s+fire|hearth|furnace)\b/gi, weight: 1.9 },
  { id: 'river', re: /\b(?:ocean|sea\s+waves|black\s+wind\s+sea|waterfall|riverbank|riverside|shore|waves\s+crash|sailing|on\s+the\s+ship|lake)\b/gi, weight: 1.4 },
  { id: 'wind', re: /\b(?:howling\s+wind|cold\s+wind|fierce\s+wind|gusts?\s+of\s+wind|gale|desert\s+wind|breeze\s+blows|wind\s+howls)\b/gi, weight: 1.6 },
  { id: 'temple', re: /\b(?:temple|monastery|shrine|incense|altar|sect\s+hall|dharma\s+hall|pavilion|conference\s+room|tea)\b/gi, weight: 1.2 },
  { id: 'crowd', re: /\b(?:marketplace|market|tavern|inn|festival|bustling\s+street|crowd\s+murmurs|busy\s+city|auction\s+hall)\b/gi, weight: 1.7 },
  { id: 'battle', re: /\b(?:battlefield|swords?\s+clash|army\s+charges|warriors?\s+clash|blood\s+splatters|explosion\s+shakes|duel|sparring|formless\s+sword)\b/gi, weight: 1.3 },
  { id: 'night', re: /\b(?:midnight|moonlight|starry\s+sky|deep\s+night|night\s+sky|late\s+at\s+night|crickets?|quiet\s+night)\b/gi, weight: 1.2 }
];

export function detectAmbientFromText(text: string): ResolvedAmbient {
  if (!text || text.length < 80) return 'none';
  let best: ResolvedAmbient = 'none';
  let bestScore = 2.6;
  for (const ep of ENV_PATTERNS) {
    const m = text.match(ep.re);
    if (!m) continue;
    const sc = m.length * ep.weight;
    if (sc > bestScore) {
      bestScore = sc;
      best = ep.id;
    }
  }
  return best;
}

const SAMPLE_BY_ENV: Partial<Record<ResolvedAmbient, string>> = {
  rain: 'rain_1.ogg',
  storm: 'rain_1.ogg',
  snow: 'wind_2.ogg',
  wind: 'wind_1.ogg',
  fire: 'fire_1.ogg',
  forest: 'wind_2.ogg',
  river: 'wind_1.ogg',
  battle: 'rumble_1.ogg',
  cave: 'rumble_2.ogg'
};

interface NoiseProfile {
  freq: number;
  q: number;
  type: BiquadFilterType;
  gain: number;
  lfoHz?: number;
  lfoDepth?: number;
}

const NOISE_PROFILES: Record<Exclude<ResolvedAmbient, 'none'>, NoiseProfile> = {
  rain: { freq: 1100, q: 0.7, type: 'bandpass', gain: 0.45, lfoHz: 0.12, lfoDepth: 250 },
  storm: { freq: 720, q: 0.6, type: 'lowpass', gain: 0.6, lfoHz: 0.08, lfoDepth: 320 },
  snow: { freq: 520, q: 1.6, type: 'bandpass', gain: 0.35, lfoHz: 0.18, lfoDepth: 190 },
  wind: { freq: 420, q: 2.0, type: 'bandpass', gain: 0.4, lfoHz: 0.14, lfoDepth: 210 },
  fire: { freq: 240, q: 0.8, type: 'lowpass', gain: 0.42, lfoHz: 2.1, lfoDepth: 90 },
  cave: { freq: 130, q: 1.1, type: 'lowpass', gain: 0.55, lfoHz: 0.05, lfoDepth: 35 },
  forest: { freq: 920, q: 1.2, type: 'bandpass', gain: 0.25, lfoHz: 0.15, lfoDepth: 220 },
  river: { freq: 640, q: 0.9, type: 'lowpass', gain: 0.42, lfoHz: 0.22, lfoDepth: 180 },
  night: { freq: 240, q: 1.4, type: 'lowpass', gain: 0.18, lfoHz: 0.07, lfoDepth: 40 },
  battle: { freq: 110, q: 0.9, type: 'lowpass', gain: 0.45, lfoHz: 0.28, lfoDepth: 55 },
  temple: { freq: 180, q: 2.4, type: 'bandpass', gain: 0.16, lfoHz: 0.06, lfoDepth: 30 },
  crowd: { freq: 460, q: 0.8, type: 'bandpass', gain: 0.24, lfoHz: 0.6, lfoDepth: 130 }
};

function createPinkNoiseBuffer(ctx: AudioContext, seconds = 4): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
    b6 = white * 0.115926;
  }
  return buf;
}

export class AmbientSoundscapeEngine {
  private ctx: AudioContext | null = null;
  private currentEnv: ResolvedAmbient = 'none';
  private volume = 0.14;
  private masterGain: GainNode | null = null;
  private activeNodes: AudioNode[] = [];
  private activeSource: AudioBufferSourceNode | null = null;
  private lfoOsc: OscillatorNode | null = null;
  private sampleCache = new Map<string, AudioBuffer>();
  private token = 0;

  public setTarget(ctx: AudioContext, env: ResolvedAmbient, volume: number, dest?: AudioNode) {
    this.ctx = ctx;
    this.volume = Math.max(0, Math.min(0.5, volume));

    if (env === this.currentEnv) {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.25);
      }
      return;
    }
    this.stop();
    if (env === 'none') return;
    this.currentEnv = env;
    this.startLoop(ctx, env, dest);
  }

  private async startLoop(ctx: AudioContext, env: Exclude<ResolvedAmbient, 'none'>, dest?: AudioNode) {
    const myToken = ++this.token;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(this.volume, ctx.currentTime + 1.1);
    gain.connect(dest || ctx.destination);
    this.masterGain = gain;

    const sampleFile = SAMPLE_BY_ENV[env];
    if (sampleFile) {
      try {
        let buf = this.sampleCache.get(sampleFile);
        if (!buf) {
          const res = await fetch(`/sfx/${sampleFile}`);
          if (res.ok) {
            buf = await ctx.decodeAudioData(await res.arrayBuffer());
            this.sampleCache.set(sampleFile, buf);
          }
        }
        if (myToken !== this.token || !buf) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = env === 'cave' || env === 'battle' ? 420 : env === 'rain' || env === 'storm' ? 2800 : 1800;
        const subGain = ctx.createGain();
        subGain.gain.value = env === 'cave' ? 0.55 : env === 'storm' ? 0.72 : 0.6;
        src.connect(lp);
        lp.connect(subGain);
        subGain.connect(gain);
        src.start();
        this.activeSource = src;
        this.activeNodes = [src, lp, subGain, gain];
        return;
      } catch {
        // Fall through to gentle procedural soundscape
      }
    }

    if (myToken !== this.token) return;
    const profile = NOISE_PROFILES[env];
    const src = ctx.createBufferSource();
    src.buffer = createPinkNoiseBuffer(ctx, 5);
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = profile.type;
    filter.frequency.value = profile.freq;
    filter.Q.value = profile.q;

    const subGain = ctx.createGain();
    subGain.gain.value = profile.gain;

    if (profile.lfoHz && profile.lfoDepth) {
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = profile.lfoHz;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = profile.lfoDepth;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();
      this.lfoOsc = lfo;
      this.activeNodes.push(lfo, lfoGain);
    }

    src.connect(filter);
    filter.connect(subGain);
    subGain.connect(gain);
    src.start();
    this.activeSource = src;
    this.activeNodes.push(src, filter, subGain, gain);
  }

  public stop() {
    this.token++;
    this.currentEnv = 'none';
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // Ignore
      }
      this.activeSource = null;
    }
    if (this.lfoOsc) {
      try {
        this.lfoOsc.stop();
      } catch {
        // Ignore
      }
      this.lfoOsc = null;
    }
    for (const n of this.activeNodes) {
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeNodes = [];
    this.masterGain = null;
  }
}
