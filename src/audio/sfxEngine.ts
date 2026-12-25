// Real CC0 Foley SFX engine backed by 83 curated Public Domain / CC0 samples in /sfx/.
// Zero synthetic noise math — every sound is a real recorded clip decoded & cached once
// via AudioContext.decodeAudioData().
//
// Features:
// 1) Surrounding-sentence context checks (so "kugugugu" near "laugh" stays with TTS,
//    "clang/clack" near "sword/blade" plays a layered sword-fight combo, "thump" near
//    "heart/chest" plays a heartbeat, "step" near "water/blood/rain" plays wet footsteps,
//    "crackle" near "ice/frost" plays freezing ice cracks, etc.).
// 2) Natural multi-take repeats ("Cough! Cough!" alternates cough_2 -> cough_1 -> cough_3
//    tightly with slight pitch jitter so it mimics a real double-cough, never robotic).
// 3) Multi-clip combat layering ("Clang! Clang!" mixes sword_clash + blade + metal + slash).
// 4) Graceful fallback: if a browser fails to decode a clip (e.g. .ogg on old iOS Safari),
//    returns null so TTS speaks the line cleanly with zero errors.

export type SfxKind =
  | 'cough'
  | 'scream'
  | 'hurt'
  | 'gasp'
  | 'sword_clash'
  | 'sword_draw'
  | 'slash'
  | 'arrow'
  | 'hit_heavy'
  | 'whoosh'
  | 'crack'
  | 'debris'
  | 'knock'
  | 'door_open'
  | 'door_close'
  | 'creak'
  | 'step'
  | 'step_wet'
  | 'thud'
  | 'heartbeat'
  | 'boom'
  | 'rumble'
  | 'thunder'
  | 'lightning'
  | 'fire'
  | 'ice'
  | 'rain'
  | 'wind'
  | 'splash'
  | 'drip'
  | 'bubble'
  | 'slime'
  | 'bell'
  | 'gong'
  | 'chain'
  | 'cloth'
  | 'glass'
  | 'snap'
  | 'clap'
  | 'rip'
  | 'page'
  | 'coin'
  | 'flap'
  | 'roar'
  | 'growl'
  | 'breath'
  | 'grunt';

export interface SfxMatch {
  kind: SfxKind;
  repeats: number;
}

const SAMPLE_POOLS: Record<SfxKind, string[]> = {
  cough: ['cough_2.ogg', 'cough_1.ogg', 'cough_3.ogg'],
  scream: ['hurt_1.ogg', 'hurt_2.ogg', 'hurt_3.ogg'],
  hurt: ['hurt_1.ogg', 'hurt_2.ogg', 'hurt_3.ogg'],
  gasp: ['gasp_1.ogg'],
  sword_clash: ['sword_clash_1.ogg', 'sword_clash_2.ogg', 'blade_1.ogg', 'blade_2.ogg', 'blade_3.ogg', 'metal_1.ogg', 'metal_2.ogg', 'metal_hit_1.ogg'],
  sword_draw: ['sword_draw_1.ogg', 'sword_draw_2.ogg'],
  slash: ['slash.wav', 'swish_hard.wav'],
  arrow: ['arrow_hit_1.ogg', 'arrow_hit_2.ogg'],
  hit_heavy: ['hit_heavy_1.ogg', 'thud_1.ogg', 'thud_2.ogg'],
  whoosh: ['whoosh_1.ogg', 'swish_hard.wav'],
  crack: ['crack_1.ogg', 'crack_2.ogg', 'crack_3.ogg', 'crack_4.ogg'],
  debris: ['debris_1.ogg', 'rock_hit_1.ogg'],
  knock: ['knock_1.wav'],
  door_open: ['door_open_1.ogg'],
  door_close: ['door_close_1.ogg'],
  creak: ['creak_1.ogg'],
  step: ['step_wood_1.wav', 'step_wood_2.wav'],
  step_wet: ['step_wet_1.ogg', 'step_wet_2.ogg'],
  thud: ['thud_1.ogg', 'thud_2.ogg', 'rock_hit_1.ogg'],
  heartbeat: ['heartbeat_1.ogg', 'heartbeat_2.ogg'],
  boom: ['boom_1.ogg'],
  rumble: ['rumble_1.ogg', 'rumble_2.ogg'],
  thunder: ['thunder_1.ogg', 'thunder_2.ogg'],
  lightning: ['lightning_1.ogg', 'lightning_2.ogg'],
  fire: ['fire_1.ogg', 'fire_2.ogg'],
  ice: ['ice_1.ogg', 'ice_2.ogg'],
  rain: ['rain_1.ogg'],
  wind: ['wind_1.ogg', 'wind_2.ogg'],
  splash: ['splash_1.ogg'],
  drip: ['drip_1.wav'],
  bubble: ['bubble_1.ogg'],
  slime: ['slime_1.ogg'],
  bell: ['bell_1.ogg', 'bell_2.ogg'],
  gong: ['gong_1.ogg', 'gong_2.ogg'],
  chain: ['chain_1.ogg', 'chain_2.ogg'],
  cloth: ['cloth_1.ogg', 'cloth_2.ogg'],
  glass: ['glass_1.ogg', 'glass_2.ogg'],
  snap: ['snap_1.wav'],
  clap: ['clap_1.wav'],
  rip: ['rip_1.wav'],
  page: ['page_1.ogg'],
  coin: ['coin_1.ogg'],
  flap: ['flap_1.ogg', 'flap_2.ogg'],
  roar: ['roar_1.ogg'],
  growl: ['growl_1.ogg', 'growl_2.ogg'],
  breath: ['breath_1.ogg'],
  grunt: ['grunt_1.ogg']
};

const LAUGH_CTX_RE = /\b(?:laugh|laughed|laughing|laughs|chuckle|chuckled|grin|grinned|grinning|smile|smiled|smirk|smirked|snicker|cackle|cackled|mock|mocking|amused|evil\s+laugh|voice)\b/i;
const SWORD_CTX_RE = /\b(?:sword|swords|blade|blades|saber|sabers|spear|spears|dagger|daggers|weapon|weapons|steel|iron|parry|parried|slash|slashed|clash|clashed|duel|strike|struck|cut|cutting|swing|swung|martial|qi\s+sword|flying\s+sword|edge|sheath|scabbard|draw|drew)\b/i;
const EARTH_CTX_RE = /\b(?:ground|earth|sky|heaven|heavens|mountain|mountains|cliff|floor|wall|walls|cave|hall|chamber|shake|shakes|shook|shaking|quake|tremble|trembling|collapse|collapsing|crumble|crumbling|rumble|rumbling|pressure|aura|shockwave|explosion|impact|power)\b/i;
const DOOR_CTX_RE = /\b(?:door|doors|gate|gates|wood|wooden|table|desk|window|box|chest|knock|knocked|knocking)\b/i;
const BONE_CTX_RE = /\b(?:bone|bones|jaw|teeth|tooth|skull|spine|joint|joints|arm|leg|bite|bit|bites|chew|chewing|crushed|crush|wood|branch|stone|rock)\b/i;
const HEART_CTX_RE = /\b(?:heart|hearts|chest|pulse|beat|beating|pound|pounding|ba-dump|dugeun)\b/i;
const ICE_CTX_RE = /\b(?:ice|icy|frost|freeze|freezing|frozen|glacier|crystal|cold|snow)\b/i;
const WET_CTX_RE = /\b(?:water|puddle|rain|wet|mud|swamp|river|lake|ocean|sea|blood|pool)\b/i;
const CHAIN_CTX_RE = /\b(?:chain|chains|shackle|shackles|fetter|fetters|iron|armor|armour|metal|collar)\b/i;

const PAIN_WORD_RE = /^(?:a+h+|a+r+g+h+|u+r+g+h+|g+a+h+|o+w+|o+u+c+h+|k+u+a+h*|k+e+u+k+|g+u+h+|h+n+g+h+|n+o+)$/i;

// Context-aware detector for standalone SFX-only lines ("Cough! Cough!", "Clang! Clang!", "Kugugugugu!", etc.)
// Also allows short pain-groan cues ("Ah... Argh... Ahh..."), while leaving long screams to TTS
// so creature shriek clips don't sound unnatural for human characters.
export function detectContextualSfx(rawText: string, surroundingContext = ''): SfxMatch | null {
  const cleaned = (rawText || '').trim();
  if (!cleaned || cleaned.length > 56) return null;
  if (/^\[/.test(cleaned)) return null;

  const isQuoted = /^[“"]/.test(cleaned);
  const inner = cleaned.replace(/^[“"]+|[”"]+$/g, '').trim();
  const words = inner
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > 6) return null;

  const ctx = surroundingContext || '';
  const allMatch = (re: RegExp) => words.every((w) => re.test(w));

  // Pure pain vocalizations: skip creature screams (let TTS perform long screams naturally),
  // use crisp human hurt/grunt SFX only for short pain grunts ("Argh!", "Urgh!", "Gah!").
  if (allMatch(PAIN_WORD_RE) && !words.every((w) => w === 'no' || w === 'ah')) {
    const hasLongScream = words.some((w) => w.length >= 5) || /!/.test(inner);
    if (hasLongScream && words.some((w) => /^(?:a{3,}h+|a+r+g+h+|k+u+a+h*)$/i.test(w))) {
      return null;
    }
    return { kind: 'hurt', repeats: Math.min(2, words.length) };
  }

  // Ordinary quoted dialogue never triggers Foley SFX (only inline cues handle coughs inside quotes)
  if (isQuoted) return null;

  // Reject single ordinary words lacking SFX punctuation ("Step.", "Flash") — allow unambiguous KR/EN onomatopoeia!
  const hasSfxPunct = /[!…~]|\.{2,}/.test(inner);
  const unambiguousSfxWord = /^(?:ku(?:gu)+g?u*n?g?|kwa?(?:ru)+r?u*n?g?|ku(?:ru)+r?u*n?g?|kwa(?:gwa)+g?wa*n?g?|kwa+n?g|kwa-?(?:ji)+j?i*k|kwachi(?:ji)*j?i*k|kwa(?:du)+d?u*k|kwaching|pa{2,}t+|chwa+(?:r[au])+r?[au]*k?|chwa+k?|tsua+t+|shukwa?k|pukwak|puhwak|h[uw]a?(?:ru)+r?u*k|f+w+o+s+h|wh+o{2,}s+h|wo{2,}s+h|s+w+o{2,}s+h|wo{2,}ng|k+i{3,}n?g|ki(?:ri)+r?i*k|zz+t|bzz+)$/i;
  if (words.length === 1 && !hasSfxPunct && !unambiguousSfxWord.test(words[0])) return null;

  const repeats = Math.min(4, Math.max(1, words.length));

  // Body / vocal cues
  if (allMatch(/^(?:cough(?:s|ed|ing)?|hack|ahem|koff)$/i)) {
    return { kind: 'cough', repeats: Math.min(3, repeats) };
  }
  if (allMatch(/^(?:roar(?:s|ed|ing)?|raaa*r)$/i)) return { kind: 'roar', repeats: 1 };
  if (allMatch(/^(?:growl(?:s|ed|ing)?|grr+|snarl)$/i)) return { kind: 'growl', repeats: 1 };
  if (allMatch(/^(?:gasp|gasps)$/i)) return { kind: 'gasp', repeats: 1 };
  if (allMatch(/^(?:screech|shriek)$/i)) return { kind: 'scream', repeats: 1 };
  if (allMatch(/^(?:huff|pant|wheeze|inhale|exhale)$/i)) return { kind: 'breath', repeats: Math.min(2, repeats) };
  if (allMatch(/^(?:grunt|ugh|hngh|argh|aargh|urgh|gah)$/i)) return { kind: 'hurt', repeats: Math.min(2, repeats) };
  if (allMatch(/^(?:badump|ba-dump|dugeun|throb)$/i)) return { kind: 'heartbeat', repeats: Math.min(3, Math.max(2, repeats)) };

  // Korean "kugugugu" / "kururung" — SKIP if evil laugh context so TTS performs the laugh!
  if (allMatch(/^(?:ku(?:gu)+g?u*n?g?|ku(?:ru)+r?u*n?g?|kug+u+n?g?|rumble|grumble)$/i)) {
    if (LAUGH_CTX_RE.test(ctx)) return null;
    return { kind: 'rumble', repeats: 1 };
  }

  // Thunder / explosion / boom / kwaaaang / kwagwagwang / tukwang
  if (allMatch(/^(?:kwa(?:ru)+r?u*n?g?|ku(?:ru)+r?u*n?g?|thunder)$/i)) return { kind: 'thunder', repeats: 1 };
  if (allMatch(/^(?:boom|bang|kaboom|ku(?:gwa)+g?wa*n?g?|kwa+(?:gwa)*g?wa*n?g?|kwa+n?g|kwa+k|ku+ng|tukwang|crash|smash|blast)$/i)) {
    return { kind: 'boom', repeats: 1 };
  }

  // Lightning / ice crackle / flame / flash / energy hum / weather
  if (allMatch(/^(?:crackle|kwa-?(?:ji)+j?i*k|kwa-?chi(?:ji)*j?i*k|ch+i{3,}|zz+t|bzz+|z+a+p+)$/i)) {
    if (ICE_CTX_RE.test(ctx)) return { kind: 'ice', repeats: 1 };
    return { kind: 'lightning', repeats: Math.min(2, repeats) };
  }
  if (allMatch(/^(?:ki(?:ri)+r?i*k|whirr?|buzz)$/i)) {
    if (CHAIN_CTX_RE.test(ctx)) return { kind: 'chain', repeats: 1 };
    return { kind: 'lightning', repeats: 1 };
  }
  if (allMatch(/^(?:wo+ng|wung|k+i{3,}n?g)$/i)) {
    return { kind: SWORD_CTX_RE.test(ctx) ? 'bell' : 'gong', repeats: 1 };
  }
  if (allMatch(/^(?:pa{2,}t+|flash)$/i)) {
    if (/\b(?:lightning|thunder|bolt|spark|electric)\b/i.test(ctx)) return { kind: 'lightning', repeats: 1 };
    if (/\b(?:fire|flame|blaze|burn)\b/i.test(ctx)) return { kind: 'fire', repeats: 1 };
    return { kind: 'whoosh', repeats: 1 };
  }
  if (allMatch(/^(?:freeze|frost|crackle)$/i) && ICE_CTX_RE.test(ctx)) return { kind: 'ice', repeats: 1 };
  if (allMatch(/^(?:h[uw]a?(?:ru)+r?u*k|blaze)$/i)) return { kind: 'fire', repeats: 1 };
  if (allMatch(/^(?:pitter|patter|drizzle|rain)$/i)) return { kind: 'rain', repeats: 1 };
  if (allMatch(/^(?:howl|gust|breeze|sh{3,})$/i)) return { kind: 'wind', repeats: 1 };

  // Sword draw / clash / clang / clack / kwaching / chain (context-sensitive!)
  if (allMatch(/^(?:shing|srng|ching|unsheath|schwing)$/i)) {
    return { kind: 'sword_draw', repeats: 1 };
  }
  if (allMatch(/^(?:clang|clink|cheok|kwaching)$/i)) {
    if (CHAIN_CTX_RE.test(ctx) && !SWORD_CTX_RE.test(ctx)) return { kind: 'chain', repeats: Math.min(3, repeats) };
    if (words.every((w) => /^clink$/i.test(w)) && /\b(?:coin|coins|gold|silver|pouch|money|glass|cup)\b/i.test(ctx)) {
      return { kind: 'coin', repeats: Math.min(2, repeats) };
    }
    return { kind: 'sword_clash', repeats: Math.min(4, Math.max(1, repeats)) };
  }
  if (allMatch(/^(?:clack|clatter|clank|rattle)$/i)) {
    if (SWORD_CTX_RE.test(ctx)) return { kind: 'sword_clash', repeats: Math.min(4, repeats) };
    if (CHAIN_CTX_RE.test(ctx)) return { kind: 'chain', repeats: Math.min(3, repeats) };
    if (DOOR_CTX_RE.test(ctx)) return { kind: 'knock', repeats: Math.min(3, repeats) };
    if (BONE_CTX_RE.test(ctx)) return { kind: 'crack', repeats: Math.min(3, repeats) };
    return { kind: 'snap', repeats: Math.min(3, repeats) };
  }
  if (allMatch(/^(?:jingle)$/i)) {
    return { kind: CHAIN_CTX_RE.test(ctx) ? 'chain' : 'coin', repeats: Math.min(2, repeats) };
  }
  if (allMatch(/^(?:thwack|twang|fletch)$/i)) return { kind: 'arrow', repeats: Math.min(2, repeats) };

  // Door / wood knock / creak
  if (allMatch(/^(?:knock|rap)$/i)) return { kind: 'knock', repeats: Math.min(3, repeats) };
  if (allMatch(/^(?:creak|squeak)$/i)) return { kind: 'creak', repeats: 1 };
  if (allMatch(/^(?:slam)$/i)) return { kind: 'door_close', repeats: 1 };
  if (allMatch(/^(?:latch|unlatch)$/i)) return { kind: 'door_open', repeats: 1 };

  // Slash / swish / fwoosh / fwwoosh / whoosh / chwarararak / tsuaaaat / cloth / flap
  if (allMatch(/^(?:slash|slice|tsua+t+|shukwa?k|shuk|shukak)$/i)) return { kind: 'slash', repeats: Math.min(3, repeats) };
  if (allMatch(/^(?:chwa+(?:r[au])+r?[au]*k?|chwa+k?|chwa{4,})$/i)) {
    if (WET_CTX_RE.test(ctx)) return { kind: 'splash', repeats: 1 };
    if (SWORD_CTX_RE.test(ctx)) return { kind: 'slash', repeats: 1 };
    return { kind: 'rip', repeats: 1 };
  }
  if (allMatch(/^(?:f+w+o+s+h|wh+o+s+h|wo{2,}s+h|s+w+o+s+h|swish|whi+z+|su(?:ru)+r?u*k|hwirik)$/i)) {
    if (/\b(?:fire|flame|flames|blaze|inferno|burn|heat|torch)\b/i.test(ctx) && /^f/i.test(words[0])) {
      return { kind: 'fire', repeats: 1 };
    }
    if (SWORD_CTX_RE.test(ctx)) return { kind: 'slash', repeats: Math.min(2, repeats) };
    if (/\b(?:robe|robes|cloak|sleeve|sleeves|cloth|fabric|garment|skirt)\b/i.test(ctx)) {
      return { kind: 'cloth', repeats: Math.min(2, repeats) };
    }
    return { kind: 'whoosh', repeats: Math.min(2, repeats) };
  }
  if (allMatch(/^(?:rustle|flutter)$/i)) {
    return { kind: /\b(?:paper|page|book|scroll|letter)\b/i.test(ctx) ? 'page' : 'cloth', repeats: Math.min(2, repeats) };
  }
  if (allMatch(/^(?:flap|flaps)$/i)) return { kind: 'flap', repeats: Math.min(3, repeats) };
  if (allMatch(/^(?:flip|turn)$/i) && /\b(?:page|pages|book|scroll|tome)\b/i.test(ctx)) return { kind: 'page', repeats: 1 };

  // Crunch / crack / kwaduduk / debris / shatter / snap / clap / rip
  if (allMatch(/^(?:crunch(?:es|ed|ing)?|chomp|crack|cracking|kwa(?:du)+d?u*k)$/i)) {
    if (ICE_CTX_RE.test(ctx)) return { kind: 'ice', repeats: 1 };
    return { kind: 'crack', repeats: Math.min(3, repeats) };
  }
  if (allMatch(/^(?:crumble|tumble|clatter)$/i)) return { kind: 'debris', repeats: 1 };
  if (allMatch(/^(?:shatter|tinkle)$/i)) return { kind: 'glass', repeats: 1 };
  if (allMatch(/^(?:snap|click|pop)$/i)) return { kind: 'snap', repeats: Math.min(3, repeats) };
  if (allMatch(/^(?:clap|slap|smack)$/i)) return { kind: 'clap', repeats: Math.min(3, repeats) };
  if (allMatch(/^(?:rip|tear|shred)$/i)) return { kind: 'rip', repeats: 1 };

  // Footsteps / thuds / heartbeat
  if (allMatch(/^(?:step|steps|tap)$/i)) {
    return { kind: WET_CTX_RE.test(ctx) ? 'step_wet' : 'step', repeats: Math.min(4, repeats) };
  }
  if (allMatch(/^(?:thump)$/i) && HEART_CTX_RE.test(ctx)) {
    return { kind: 'heartbeat', repeats: Math.min(3, Math.max(2, repeats)) };
  }
  if (allMatch(/^(?:thud|thump|stomp|bam|wham|pow|whomp)$/i)) {
    return { kind: /\b(?:punch|kick|hit|fist|palm|blow|body|chest)\b/i.test(ctx) ? 'hit_heavy' : 'thud', repeats: Math.min(3, repeats) };
  }

  // Water / liquid / bell / gong
  if (allMatch(/^(?:squelch|slurp|splurch|goo|ooze)$/i)) return { kind: 'slime', repeats: 1 };
  if (allMatch(/^(?:bubble|blub|glug|gurgle)$/i)) return { kind: 'bubble', repeats: Math.min(2, repeats) };
  if (allMatch(/^(?:splash|splat|pukwak|puhwak|gush|sploosh)$/i)) {
    if (/\b(?:punch|hit|struck|fist|body|head)\b/i.test(ctx) && !WET_CTX_RE.test(ctx)) {
      return { kind: 'hit_heavy', repeats: 1 };
    }
    return { kind: 'splash', repeats: 1 };
  }
  if (allMatch(/^(?:drip|plop|drop)$/i)) return { kind: 'drip', repeats: Math.min(2, repeats) };
  if (allMatch(/^(?:ding|chime|toll|bell)$/i)) return { kind: 'bell', repeats: Math.min(2, repeats) };
  if (allMatch(/^(?:gong|dong|bong)$/i)) return { kind: 'gong', repeats: 1 };

  return null;
}

// Inline cue inside dialogue (e.g. "I am from a civilized society, cough cough!")
export function detectInlineSfx(rawText: string, surroundingContext = ''): { match: SfxMatch; cleanedText: string } | null {
  if (!rawText) return null;
  const inlineCoughRe = /(?:,\s*|\s+)(?:cough(?:,\s*|\s+)cough|cough!?\s*cough!?|\*cough\*)/i;
  if (inlineCoughRe.test(rawText)) {
    return {
      match: { kind: 'cough', repeats: 2 },
      cleanedText: rawText.replace(inlineCoughRe, ' ').replace(/\s+([,.!?…”"])/g, '$1').replace(/\s{2,}/g, ' ').trim()
    };
  }
  const inlineTapRe = /(?:,\s*|\s+)(?:clack(?:,\s*|\s+)clack|clang(?:,\s*|\s+)clang|knock(?:,\s*|\s+)knock|clap(?:,\s*|\s+)clap)/i;
  if (inlineTapRe.test(rawText)) {
    const hit = rawText.match(inlineTapRe)?.[0].toLowerCase() || '';
    let kind: SfxKind = 'snap';
    if (hit.includes('clang') || (hit.includes('clack') && SWORD_CTX_RE.test(surroundingContext))) kind = 'sword_clash';
    else if (hit.includes('knock') || (hit.includes('clack') && DOOR_CTX_RE.test(surroundingContext))) kind = 'knock';
    else if (hit.includes('clap')) kind = 'clap';
    return {
      match: { kind, repeats: 2 },
      cleanedText: rawText.replace(inlineTapRe, ' ').replace(/\s+([,.!?…”"])/g, '$1').replace(/\s{2,}/g, ' ').trim()
    };
  }
  return null;
}

// --- Lazy Sample Fetch, Decode & Cache ---
const decodedCache = new Map<string, AudioBuffer | null>();
const inflightLoads = new Map<string, Promise<AudioBuffer | null>>();

async function loadDecodedSample(file: string, ctx: AudioContext): Promise<AudioBuffer | null> {
  if (decodedCache.has(file)) return decodedCache.get(file) || null;
  const existing = inflightLoads.get(file);
  if (existing) return existing;

  const p = (async () => {
    try {
      const res = await fetch(`/sfx/${file}`);
      if (!res.ok) {
        decodedCache.set(file, null);
        return null;
      }
      const arr = await res.arrayBuffer();
      const buf = await ctx.decodeAudioData(arr);
      decodedCache.set(file, buf);
      return buf;
    } catch {
      decodedCache.set(file, null);
      return null;
    } finally {
      inflightLoads.delete(file);
    }
  })();

  inflightLoads.set(file, p);
  return p;
}

function resampleMono(buf: AudioBuffer, targetRate: number, playbackRate = 1.0): Float32Array {
  const chCount = buf.numberOfChannels;
  const srcLen = buf.length;
  const ratio = (buf.sampleRate / targetRate) * playbackRate;
  const outLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(outLen);
  const channels: Float32Array[] = [];
  for (let c = 0; c < chCount; c++) channels.push(buf.getChannelData(c));

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    let s = 0;
    for (let c = 0; c < chCount; c++) {
      const ch = channels[c];
      const a = ch[Math.min(srcLen - 1, idx)] || 0;
      const b = ch[Math.min(srcLen - 1, idx + 1)] || a;
      s += a + (b - a) * frac;
    }
    out[i] = s / chCount;
  }
  return out;
}

function mixInto(dest: Float32Array, src: Float32Array, offsetSamples: number, gain = 1.0) {
  for (let i = 0; i < src.length && offsetSamples + i < dest.length; i++) {
    if (offsetSamples + i < 0) continue;
    dest[offsetSamples + i] += src[i] * gain;
  }
}

function normalizePeak(pcm: Float32Array, peak = 0.86): Float32Array {
  let max = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (a > max) max = a;
  }
  if (max > peak && max > 0) {
    const g = peak / max;
    for (let i = 0; i < pcm.length; i++) pcm[i] *= g;
  }
  return pcm;
}

// Render real CC0 clips into one mono Float32Array (multi-take double-coughs, layered sword fights, booms, etc.)
export async function renderRealSfxPcm(
  match: SfxMatch,
  ctx: AudioContext,
  sampleRate = 24000
): Promise<{ pcm: Float32Array; sampleRate: number } | null> {
  const pool = SAMPLE_POOLS[match.kind] || [];
  if (!pool.length) return null;

  const layers: Array<{ pcm: Float32Array; startSec: number; gain: number }> = [];

  if (match.kind === 'cough') {
    const order = ['cough_2.ogg', 'cough_1.ogg', 'cough_3.ogg'];
    let t = 0;
    for (let r = 0; r < Math.min(3, Math.max(1, match.repeats)); r++) {
      const buf = await loadDecodedSample(order[r % order.length], ctx);
      if (!buf) continue;
      const rate = 0.96 + Math.random() * 0.08;
      layers.push({ pcm: resampleMono(buf, sampleRate, rate), startSec: t, gain: r === 0 ? 0.95 : 0.88 });
      t += Math.min(0.36, Math.max(0.24, (buf.duration / rate) * 0.82));
    }
  } else if (match.kind === 'sword_clash') {
    // Combat mixer: alternate sword_clash + blade + metal clashes with leading slash/swish swings!
    const clashes = SAMPLE_POOLS.sword_clash;
    const motions = ['slash.wav', 'swish_hard.wav', 'whoosh_1.ogg'];
    const count = Math.min(4, Math.max(1, match.repeats));
    let t = 0;
    for (let r = 0; r < count; r++) {
      const motionFile = motions[(r + Math.floor(Math.random() * motions.length)) % motions.length];
      const mBuf = await loadDecodedSample(motionFile, ctx);
      if (mBuf) {
        layers.push({ pcm: resampleMono(mBuf, sampleRate, 0.95 + Math.random() * 0.14), startSec: Math.max(0, t), gain: 0.36 });
        t += 0.065;
      }
      const clashFile = clashes[(r * 3 + Math.floor(Math.random() * clashes.length)) % clashes.length];
      const cBuf = await loadDecodedSample(clashFile, ctx);
      if (cBuf) {
        layers.push({ pcm: resampleMono(cBuf, sampleRate, 0.93 + Math.random() * 0.15), startSec: t, gain: 0.92 - r * 0.04 });
      }
      t += 0.21 + Math.random() * 0.10;
    }
  } else if (match.kind === 'boom') {
    const [bBuf, dBuf, rBuf] = await Promise.all([
      loadDecodedSample('boom_1.ogg', ctx),
      loadDecodedSample('debris_1.ogg', ctx),
      loadDecodedSample('rumble_1.ogg', ctx)
    ]);
    if (bBuf) layers.push({ pcm: resampleMono(bBuf, sampleRate, 0.95), startSec: 0, gain: 0.92 });
    if (dBuf) layers.push({ pcm: resampleMono(dBuf, sampleRate, 0.98), startSec: 0.12, gain: 0.45 });
    if (rBuf) layers.push({ pcm: resampleMono(rBuf, sampleRate, 0.88), startSec: 0.08, gain: 0.55 });
  } else if (match.kind === 'thunder') {
    const tFile = pool[Math.floor(Math.random() * pool.length)];
    const [tBuf, lBuf] = await Promise.all([
      loadDecodedSample(tFile, ctx),
      loadDecodedSample('lightning_1.ogg', ctx)
    ]);
    if (lBuf) layers.push({ pcm: resampleMono(lBuf, sampleRate, 1.0), startSec: 0, gain: 0.42 });
    if (tBuf) layers.push({ pcm: resampleMono(tBuf, sampleRate, 0.96), startSec: 0.04, gain: 0.90 });
  } else if (match.kind === 'heartbeat') {
    // Classic lub-dub tight pair spacing
    let t = 0;
    for (let r = 0; r < Math.min(4, Math.max(2, match.repeats)); r++) {
      const buf = await loadDecodedSample(pool[r % pool.length], ctx);
      if (!buf) continue;
      layers.push({ pcm: resampleMono(buf, sampleRate, r % 2 === 0 ? 0.96 : 1.04), startSec: t, gain: r % 2 === 0 ? 0.92 : 0.72 });
      t += r % 2 === 0 ? 0.24 : 0.52;
    }
  } else {
    const gapSec =
      match.kind === 'step' || match.kind === 'step_wet' ? 0.34 :
      match.kind === 'knock' ? 0.24 :
      match.kind === 'drip' ? 0.55 :
      match.kind === 'crack' ? 0.22 :
      match.kind === 'lightning' ? 0.28 :
      match.kind === 'flap' ? 0.22 :
      0.26;
    let t = 0;
    for (let r = 0; r < match.repeats; r++) {
      const file = pool[r % pool.length];
      const buf = await loadDecodedSample(file, ctx);
      if (!buf) continue;
      const rate = 0.95 + Math.random() * 0.10;
      layers.push({ pcm: resampleMono(buf, sampleRate, rate), startSec: t, gain: 0.88 });
      t += gapSec + Math.random() * 0.05;
    }
  }

  if (!layers.length) return null;

  let totalSamples = 0;
  for (const l of layers) {
    totalSamples = Math.max(totalSamples, Math.floor(l.startSec * sampleRate) + l.pcm.length);
  }
  if (totalSamples === 0) return null;

  const out = new Float32Array(totalSamples);
  for (const l of layers) {
    mixInto(out, l.pcm, Math.floor(l.startSec * sampleRate), l.gain);
  }
  return { pcm: normalizePeak(out, 0.86), sampleRate };
}

export const detectStandaloneSfx = detectContextualSfx;
