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
  { id: 'crowd', label: 'Market / Bazaar' },
  { id: 'sandstorm', label: 'Desert / Sandstorm' },
  { id: 'library', label: 'Library / Quiet Study' },
  { id: 'cafe', label: 'Cafe / Teahouse' },
  { id: 'medieval_city', label: 'Medieval City' },
  { id: 'tavern', label: 'Tavern / Inn' },
  { id: 'dungeon', label: 'Dungeon / Crypt' }
];

const ENV_PATTERNS: Array<{ id: Exclude<ResolvedAmbient, 'none'>; re: RegExp; weight: number }> = [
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
  { id: 'sandstorm', re: /\b(?:sandstorm|desert\s+storm|swirling\s+sand|blowing\s+sand|sand\s+dunes?|arid\s+desert|scorching\s+desert|wasteland\s+wind)\b/gi, weight: 2.3 },
  { id: 'library', re: /\b(?:library|archive|archives|bookshelves|scripture\s+pavilion|reading\s+room|quiet\s+study|turning\s+pages|dusty\s+tomes?)\b/gi, weight: 1.8 },
  { id: 'cafe', re: /\b(?:cafe|coffee\s+shop|teahouse|tea\s+house|tea\s+shop|espresso|bistro|bakery)\b/gi, weight: 1.8 },
  { id: 'tavern', re: /\b(?:tavern|alehouse|pub|innkeeper|clinking\s+mugs|boisterous\s+inn|wine\s+shop)\b/gi, weight: 1.8 },
  { id: 'medieval_city', re: /\b(?:medieval\s+(?:city|town)|cobblestone\s+streets?|city\s+gates?|castle\s+town|harbor|harbour|village\s+square|town\s+square)\b/gi, weight: 1.7 },
  { id: 'dungeon', re: /\b(?:dungeon|crypt|catacomb|catacombs|prison\s+cell|damp\s+stone|iron\s+bars|mausoleum|tomb)\b/gi, weight: 1.8 },
  { id: 'night', re: /\b(?:midnight|moonlight|starry\s+sky|deep\s+night|night\s+sky|late\s+at\s+night|crickets?|quiet\s+night)\b/gi, weight: 1.2 }
];

export function detectAmbientFromText(text: string): ResolvedAmbient {
  return detectAmbientMixFromText(text).primary;
}

export function detectAmbientMixFromText(text: string): {
  primary: ResolvedAmbient;
  secondary: ResolvedAmbient;
  secondaryRatio: number;
} {
  if (!text || text.length < 80) return { primary: 'none', secondary: 'none', secondaryRatio: 0 };
  const scored: Array<{ id: Exclude<ResolvedAmbient, 'none'>; score: number }> = [];
  for (const ep of ENV_PATTERNS) {
    const m = text.match(ep.re);
    if (!m) continue;
    const sc = m.length * ep.weight;
    if (sc > 2.4) scored.push({ id: ep.id, score: sc });
  }
  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { primary: 'none', secondary: 'none', secondaryRatio: 0 };
  const primary = scored[0].id;
  if (scored.length >= 2 && scored[1].score >= Math.max(2.6, scored[0].score * 0.42)) {
    const ratio = Math.max(0.28, Math.min(0.65, scored[1].score / scored[0].score));
    return { primary, secondary: scored[1].id, secondaryRatio: ratio };
  }
  // Natural complementary pairs when only one strong cue is present
  const COMPLEMENT: Partial<Record<Exclude<ResolvedAmbient, 'none'>, [Exclude<ResolvedAmbient, 'none'>, number]>> = {
    storm: ['wind', 0.36],
    rain: ['wind', 0.28],
    tavern: ['fire', 0.38],
    sandstorm: ['wind', 0.45],
    dungeon: ['cave', 0.34]
  };
  const pair = COMPLEMENT[primary];
  if (pair) return { primary, secondary: pair[0], secondaryRatio: pair[1] };
  return { primary, secondary: 'none', secondaryRatio: 0 };
}

const SAMPLE_BY_ENV: Partial<Record<ResolvedAmbient, string>> = {
  battle: 'eerie_wind.ogg',
  library: 'room_tone.ogg',
  dungeon: 'water_drops.ogg',
  cave: 'ominous.ogg',
  river: 'loop_water_02.ogg'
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
  night: { freq: 240, q: 1.4, type: 'lowpass', gain: 0.16, lfoHz: 0.07, lfoDepth: 40 },
  battle: { freq: 110, q: 0.9, type: 'lowpass', gain: 0.34, lfoHz: 0.28, lfoDepth: 55 },
  temple: { freq: 180, q: 2.4, type: 'bandpass', gain: 0.14, lfoHz: 0.06, lfoDepth: 30 },
  crowd: { freq: 440, q: 0.85, type: 'bandpass', gain: 0.18, lfoHz: 0.6, lfoDepth: 110 },
  sandstorm: { freq: 620, q: 1.1, type: 'bandpass', gain: 0.34, lfoHz: 0.19, lfoDepth: 280 },
  library: { freq: 190, q: 0.9, type: 'lowpass', gain: 0.12, lfoHz: 0.05, lfoDepth: 25 },
  cafe: { freq: 520, q: 0.75, type: 'bandpass', gain: 0.16, lfoHz: 0.45, lfoDepth: 95 },
  medieval_city: { freq: 380, q: 0.8, type: 'bandpass', gain: 0.17, lfoHz: 0.22, lfoDepth: 85 },
  tavern: { freq: 360, q: 0.8, type: 'bandpass', gain: 0.18, lfoHz: 0.75, lfoDepth: 110 },
  dungeon: { freq: 145, q: 1.2, type: 'lowpass', gain: 0.30, lfoHz: 0.06, lfoDepth: 32 }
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

class AmbientLayer {
  private ctx: AudioContext | null = null;
  private currentEnv: ResolvedAmbient = 'none';
  private volume = 0.14;
  private ducked = false;
  private masterGain: GainNode | null = null;
  private activeNodes: AudioNode[] = [];
  private activeSource: AudioBufferSourceNode | null = null;
  private lfoOsc: OscillatorNode | null = null;
  private sampleCache: Map<string, AudioBuffer>;
  private token = 0;

  constructor(sampleCache: Map<string, AudioBuffer>) {
    this.sampleCache = sampleCache;
  }

  private effectiveGain(): number {
    const safeBase = Math.min(0.18, Math.max(0, this.volume) * 0.48);
    return this.ducked ? safeBase * 0.42 : safeBase;
  }

  public setDucking(active: boolean) {
    if (this.ducked === active) return;
    this.ducked = active;
    if (this.masterGain && this.ctx) {
      const tc = active ? 0.16 : 0.65;
      this.masterGain.gain.setTargetAtTime(this.effectiveGain(), this.ctx.currentTime, tc);
    }
  }

  public setTarget(ctx: AudioContext, env: ResolvedAmbient, volume: number, dest?: AudioNode) {
    this.ctx = ctx;
    this.volume = Math.max(0, Math.min(0.45, volume));

    if (env === this.currentEnv) {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.effectiveGain(), this.ctx.currentTime, 0.25);
      }
      return;
    }
    this.stop();
    if (env === 'none' || volume <= 0.001) return;
    this.currentEnv = env;
    this.startLoop(ctx, env, dest);
  }

  private async startLoop(ctx: AudioContext, env: Exclude<ResolvedAmbient, 'none'>, dest?: AudioNode) {
    const myToken = ++this.token;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(this.effectiveGain(), ctx.currentTime + 1.1);
    // Carve a vocal presence pocket (-7.5 dB @ 2.1 kHz) + gentle top rolloff so speech always stays clear on top!
    const voiceCarve = ctx.createBiquadFilter();
    voiceCarve.type = 'peaking';
    voiceCarve.frequency.value = 2100;
    voiceCarve.Q.value = 0.85;
    voiceCarve.gain.value = -7.5;
    const airShelf = ctx.createBiquadFilter();
    airShelf.type = 'highshelf';
    airShelf.frequency.value = 4600;
    airShelf.gain.value = -4.5;
    gain.connect(voiceCarve);
    voiceCarve.connect(airShelf);
    airShelf.connect(dest || ctx.destination);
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
        lp.frequency.value =
          env === 'cave' ? 550 :
          env === 'library' ? 1100 :
          env === 'battle' ? 1200 :
          env === 'dungeon' ? 2200 :
          env === 'river' ? 1900 : 1700;
        const subGain = ctx.createGain();
        subGain.gain.value =
          env === 'library' ? 0.52 :
          env === 'cave' ? 0.38 :
          env === 'battle' ? 0.36 :
          env === 'dungeon' ? 0.38 :
          env === 'river' ? 0.40 : 0.36;
        src.connect(lp);
        lp.connect(subGain);
        subGain.connect(gain);
        src.start();
        this.activeSource = src;
        this.activeNodes = [src, lp, subGain, gain, voiceCarve, airShelf];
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
    this.activeNodes.push(src, filter, subGain, gain, voiceCarve, airShelf);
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

export class AmbientSoundscapeEngine {
  private sampleCache = new Map<string, AudioBuffer>();
  private layer1: AmbientLayer;
  private layer2: AmbientLayer;

  constructor() {
    this.layer1 = new AmbientLayer(this.sampleCache);
    this.layer2 = new AmbientLayer(this.sampleCache);
  }

  public setDucking(active: boolean) {
    this.layer1.setDucking(active);
    this.layer2.setDucking(active);
  }

  public setTarget(ctx: AudioContext, env: ResolvedAmbient, volume: number, dest?: AudioNode) {
    this.layer1.setTarget(ctx, env, volume, dest);
    this.layer2.stop();
  }

  public setDualTarget(
    ctx: AudioContext,
    env1: ResolvedAmbient,
    env2: ResolvedAmbient,
    vol1: number,
    vol2: number,
    dest?: AudioNode
  ) {
    this.layer1.setTarget(ctx, env1, vol1, dest);
    if (env2 !== 'none' && env2 !== env1 && vol2 > 0.001) {
      this.layer2.setTarget(ctx, env2, vol2, dest);
    } else {
      this.layer2.stop();
    }
  }

  public stop() {
    this.layer1.stop();
    this.layer2.stop();
  }
}
