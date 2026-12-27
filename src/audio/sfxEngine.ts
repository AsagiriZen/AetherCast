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
  | 'metal_hit'
  | 'anvil'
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
  | 'flick'
  | 'sizzle'
  | 'clap'
  | 'rip'
  | 'page'
  | 'coin'
  | 'flap'
  | 'roar'
  | 'growl'
  | 'breath'
  | 'grunt'
  | 'magic';

export interface SfxMatch {
  kind: SfxKind;
  repeats: number;
}

export interface SfxOptions {
  kwangStyle?: 'metal_hit' | 'anvil' | 'boom' | 'gong' | 'clash';
}

const SAMPLE_POOLS: Record<SfxKind, string[]> = {
  cough: ['cough_3.ogg', 'cough_2.ogg'],
  scream: [], // Disabled: retro game hurt clips sounded cartoonish — let TTS perform screams/shrieks!
  hurt: [],   // Disabled: retro game hurt clips sounded cartoonish — let TTS perform pain/grunts!
  gasp: ['gasp_1.ogg'],
  sword_clash: ['sword_clash_1.ogg', 'sword_clash_2.ogg', 'blade_1.ogg', 'blade_2.ogg', 'blade_3.ogg', 'metal_1.ogg', 'metal_2.ogg', 'metal_hit_1.ogg'],
  sword_draw: ['sword_draw_2.ogg'],
  metal_hit: ['metal_1.ogg'],
  anvil: ['metal_2.ogg'],
  slash: ['swish_hard.wav'],
  arrow: ['arrow_hit_1.ogg', 'arrow_hit_2.ogg'],
  hit_heavy: ['thud_2.ogg'],
  whoosh: ['swish_hard.wav'],
  crack: ['crack_2.ogg'],
  debris: ['debris_1.ogg', 'rock_hit_1.ogg'],
  knock: ['knock_1.wav'],
  door_open: ['door_open_1.ogg'],
  door_close: ['door_close_1.ogg'],
  creak: ['creak_1.ogg'],
  step: ['step_wood_1.wav', 'step_wood_2.wav'],
  step_wet: ['step_wet_1.ogg', 'step_wet_2.ogg'],
  thud: ['thud_2.ogg'],
  heartbeat: ['heartbeat_1.ogg', 'heartbeat_2.ogg'],
  boom: ['boom_1.ogg'],
  rumble: ['muffled_sub_drop.wav'],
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
  bell: ['bell_1.ogg'],
  gong: ['gong_2.ogg'],
  chain: ['chain_1.ogg', 'chain_2.ogg'],
  cloth: ['cloth_1.ogg', 'cloth_2.ogg'],
  glass: ['glass_2.ogg'],
  snap: ['snap_1.wav'],
  flick: ['snap_1.wav'],
  sizzle: ['fire_2.ogg', 'fire_1.ogg'],
  clap: ['clap_1.wav'],
  rip: ['rip_1.wav'],
  page: ['page_1.ogg'],
  coin: ['coin_1.ogg'],
  flap: ['flap_1.ogg', 'flap_2.ogg'],
  roar: ['roar_1.ogg'],
  growl: ['growl_1.ogg', 'growl_2.ogg'],
  breath: ['breath_1.ogg'],
  grunt: [], // Disabled: let TTS perform grunts naturally
  magic: ['summon_1.ogg']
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
export function detectContextualSfx(rawText: string, surroundingContext = '', options?: SfxOptions): SfxMatch | null {
  const cleaned = (rawText || '').trim();
  if (!cleaned || cleaned.length > 56) return null;
  if (/^\[/.test(cleaned)) return null;

  const isQuoted = /^[“"]/.test(cleaned);
  const inner = cleaned.replace(/^[“"]+|[”"]+$/g, '').trim();
  const words = inner
    .toLowerCase()
    .replace(/[-–—]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > 6) return null;

  const ctx = surroundingContext || '';
  const allMatch = (re: RegExp) => words.every((w) => re.test(w));

  // Pure pain vocalizations ("Ah!", "Argh!", "Urgh!", "Gah!"): always let TTS act them naturally
  // instead of playing retro game-hurt clips.
  if (allMatch(PAIN_WORD_RE)) {
    return null;
  }

  // Ordinary quoted dialogue never triggers Foley SFX (only inline cues handle coughs inside quotes)
  if (isQuoted) return null;

  // Reject single ordinary words lacking SFX punctuation ("Step.", "Flash") — allow unambiguous KR/EN onomatopoeia!
  const hasSfxPunct = /[!…~]|\.{2,}/.test(inner);
  const unambiguousSfxWord = /^(?:k?u+(?:g+u+)+g*u*n*g*|kwa+(?:r+u+)+r*u*n*g*|ku+(?:r+u+)+r*u*n*g*|kwa+(?:g+w?a+)+g*w*a*n*g*|ku+w?a+n*g|kwa+n+g|kwa+j+(?:i+j*)+i*k*|kwach+(?:i+j*)+i*k*|k+u+d+(?:u+d*)+k*|kwa+d+(?:u+d*)+k*|kwaching|pa{2,}t+|chwa+(?:r+[au])+r*[au]*k*|chwa+k*|cha+(?:[lr]+a+)+(?:[lr]+a*)*k*|j+a+(?:r+a+)+r*a*k*|tsua+t+|shukwa?k|pukwak|puhwak|h[uw]a+(?:r+u+)+r*u*k*|f+w+o+s+h|wh+o{2,}s+h|wo{2,}s+h|s+w+o{2,}s+h|wo{2,}ng|k+i{3,}n?g|ki+(?:r+i+)+r*i*k*|zz+t+|bzz+|f+s{2,}h+|t+s{3,}h*|cr+e+a+k+(?:s|ed|ing)?|sq+u+e+a+k+(?:s|ed|ing)?|s+i+z+l+e*(?:s|d|ing)?|f+l+i+c+k+(?:s|ed|ing)?|squirm|wriggle|squish|squelch|slither)$/i;
  if (words.length === 1 && !hasSfxPunct && !unambiguousSfxWord.test(words[0])) return null;

  const repeats = Math.min(4, Math.max(1, words.length));

  // Body / vocal cues (pain/grunt/scream/screech/shriek left to TTS so they sound natural!)
  if (allMatch(/^(?:cough(?:s|ed|ing)?|hack|ahem|koff)$/i)) {
    return { kind: 'cough', repeats: Math.min(3, repeats) };
  }
  if (allMatch(/^(?:roar(?:s|ed|ing)?|raaa*r)$/i)) return { kind: 'roar', repeats: 1 };
  if (allMatch(/^(?:growl(?:s|ed|ing)?|grr+|snarl)$/i)) return { kind: 'growl', repeats: 1 };
  if (allMatch(/^(?:gasp|gasps)$/i)) return { kind: 'gasp', repeats: 1 };
  if (allMatch(/^(?:huff|pant|wheeze|inhale|exhale)$/i)) return { kind: 'breath', repeats: Math.min(2, repeats) };
  if (allMatch(/^(?:badump|ba-dump|dugeun|throb)$/i)) return { kind: 'heartbeat', repeats: Math.min(3, Math.max(2, repeats)) };

  // Korean "kugugu" / "kugugugu" / "kugugung" / "gugugu" / "kururung" — flexible repeat count!
  // SKIP if evil laugh context so TTS performs the laugh!
  if (allMatch(/^(?:k?u+(?:g+u+)+g*u*n*g*|k?u+(?:r+u+)+r*u*n*g*|kug+u+n*g*|rumble|grumble)$/i)) {
    if (LAUGH_CTX_RE.test(ctx)) return null;
    return { kind: 'rumble', repeats: 1 };
  }

  // Kuduk / kudukuduk / kudududuk / kudkud / kududk / gududuk (flexible crunch/grinding/rumble!)
  if (allMatch(/^(?:[kg]+u+d+(?:[uk]*d+)*u*k*|[kg]udkud)$/i)) {
    if (ICE_CTX_RE.test(ctx)) return { kind: 'ice', repeats: 1 };
    if (EARTH_CTX_RE.test(ctx)) return { kind: 'rumble', repeats: 1 };
    return { kind: 'crack', repeats: Math.min(3, repeats) };
  }

  // Sizzle / sizzling / fsssh / tsss / chiiiik (acid, fire, heat, steam, burning!)
  if (allMatch(/^(?:s+i+z+l+(?:e|es|ed|ing)?|f+s{2,}h*|t+s{2,}z*h*|ch+i{3,}k*)$/i)) {
    return { kind: 'sizzle', repeats: Math.min(2, repeats) };
  }

  // Thunder / explosion / kwang / kuwa kwang kwang / kwaang / kwagwagwang / tukwang
  if (allMatch(/^(?:kwa(?:ru)+r?u*n?g?|ku(?:ru)+r?u*n?g?|thunder)$/i)) return { kind: 'thunder', repeats: 1 };
  const kwangCoreRe = /^(?:ku+w?a+n?g|kwa+n?g)$/i;
  const kwangPrefixRe = /^(?:ku+w?a+|kwa+|tu+|ku+gwa+)$/i;
  if (
    words.some((w) => kwangCoreRe.test(w)) &&
    words.every((w) => kwangCoreRe.test(w) || kwangPrefixRe.test(w))
  ) {
    const kwangCount = words.filter((w) => kwangCoreRe.test(w)).length;
    const style = options?.kwangStyle || 'metal_hit';
    const mapped: SfxKind =
      style === 'boom' ? 'boom' :
      style === 'gong' ? 'gong' :
      style === 'anvil' ? 'anvil' :
      style === 'clash' ? 'sword_clash' :
      SWORD_CTX_RE.test(ctx) ? 'sword_clash' :
      'metal_hit';
    return { kind: mapped, repeats: Math.min(3, Math.max(1, kwangCount)) };
  }
  if (allMatch(/^(?:boom|bang|kaboom|ku(?:gwa)+g?wa*n?g?|kwa+(?:gwa)*g?wa*n?g?|kwa+k|ku+ng|tukwang|crash|smash|blast)$/i)) {
    return { kind: 'boom', repeats: 1 };
  }

  // Lightning / ice crackle / flame / flash / energy hum / magic summon / weather
  if (allMatch(/^(?:summon|conjure|enchant|shimmer|humm?)$/i) && hasSfxPunct) {
    return { kind: 'magic', repeats: 1 };
  }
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

  // Chalalalalak! / chalarak / chararak / jararak (rattling glass swords, blades, chains, crystals)
  if (allMatch(/^(?:cha(?:la|ra)+(?:la|ra)*k?|j+a(?:ra)+r?a*k?)$/i)) {
    if (CHAIN_CTX_RE.test(ctx) && !SWORD_CTX_RE.test(ctx)) return { kind: 'chain', repeats: 1 };
    if (/\b(?:glass|crystal|ice|mirror|jade)\b/i.test(ctx)) return { kind: 'glass', repeats: 1 };
    return { kind: 'sword_clash', repeats: Math.min(3, Math.max(2, repeats)) };
  }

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

  // Door / wood knock / creak (flexible repeated vowels: creak, creeak, creaaaak, creeeeak!)
  if (allMatch(/^(?:knock|rap)$/i)) return { kind: 'knock', repeats: Math.min(3, repeats) };
  if (allMatch(/^(?:cr+e+a+k+(?:s|ed|ing)?|sq+u+e+a+k+(?:s|ed|ing)?)$/i)) return { kind: 'creak', repeats: Math.min(2, repeats) };
  if (allMatch(/^(?:flick(?:s|ed|ing)?|fl+i+c+k+)$/i)) return { kind: 'flick', repeats: Math.min(3, repeats) };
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

  // Water / liquid / squirm / bell / gong
  if (allMatch(/^(?:squirm(?:s|ed|ing)?|wriggle(?:s|d|ing)?|slither(?:s|ed|ing)?|squish(?:y|ed)?|squelch|slurp|splurch|goo|ooze)$/i)) {
    return { kind: 'slime', repeats: Math.min(2, repeats) };
  }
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
    const ac = new AbortController();
    const fetchTimer = setTimeout(() => ac.abort('timeout'), 4000);
    let timedOut = false;
    try {
      const res = await fetch(`/sfx/${file}`, { signal: ac.signal });
      if (!res.ok) {
        decodedCache.set(file, null);
        return null;
      }
      const arr = await res.arrayBuffer();
      const buf = await Promise.race<AudioBuffer | null>([
        ctx.decodeAudioData(arr),
        new Promise<null>((resolve) =>
          setTimeout(() => {
            timedOut = true;
            resolve(null);
          }, 4000)
        )
      ]);
      if (buf) decodedCache.set(file, buf);
      else if (!timedOut) decodedCache.set(file, null);
      return buf;
    } catch {
      if (!ac.signal.aborted) decodedCache.set(file, null);
      return null;
    } finally {
      clearTimeout(fetchTimer);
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
let sfxMasterVolume = 1.0;

export function setSfxMasterVolume(vol: number) {
  sfxMasterVolume = Math.max(0, Math.min(1.5, Number.isFinite(vol) ? vol : 1.0));
}

export function getSfxMasterVolume(): number {
  return sfxMasterVolume;
}

export async function renderRealSfxPcm(
  match: SfxMatch,
  ctx: AudioContext,
  sampleRate = 24000
): Promise<{ pcm: Float32Array; sampleRate: number } | null> {
  const pool = SAMPLE_POOLS[match.kind] || [];
  if (!pool.length) return null;

  const layers: Array<{ pcm: Float32Array; startSec: number; gain: number }> = [];

  if (match.kind === 'cough') {
    // Custom layered cough mix tuned in SFX Studio: cough_3 @ 0s + cough_2 @ 1.06s
    const customCough = [
      { file: 'cough_3.ogg', delaySec: 0, gain: 0.95, rate: 0.99 },
      { file: 'cough_2.ogg', delaySec: 1.06, gain: 0.88, rate: 1.03 }
    ];
    const takeCount = Math.min(customCough.length, Math.max(1, match.repeats));
    for (let r = 0; r < takeCount; r++) {
      const layer = customCough[r];
      const buf = await loadDecodedSample(layer.file, ctx);
      if (!buf) continue;
      layers.push({ pcm: resampleMono(buf, sampleRate, layer.rate), startSec: layer.delaySec, gain: layer.gain });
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
  const scaled = normalizePeak(out, 0.86);
  if (Math.abs(sfxMasterVolume - 1.0) > 0.01) {
    for (let i = 0; i < scaled.length; i++) {
      scaled[i] = Math.max(-0.98, Math.min(0.98, scaled[i] * sfxMasterVolume));
    }
  }
  return { pcm: scaled, sampleRate };
}

export const detectStandaloneSfx = detectContextualSfx;

// --- Auditionable SFX Catalog & Browser Preview Helpers ---
export type SfxCategory = 'combat' | 'elements' | 'objects' | 'vocals';

export interface SfxCatalogEntry {
  kind: SfxKind;
  category: SfxCategory;
  label: string;
  triggers: string;
  contextNote?: string;
  files: string[];
  previewRepeats?: number;
}

export const EXTRA_SFX_FILES = ['scream_1.ogg', 'scream_2.ogg', 'hurt_1.ogg', 'hurt_2.ogg', 'hurt_3.ogg', 'grunt_1.ogg'];

export const SFX_CATALOG: SfxCatalogEntry[] = [
  // Combat, Weapons & Impacts
  { kind: 'metal_hit', category: 'combat', label: 'Metal Hit', triggers: 'kwang, kwaang (default kwangStyle)', contextNote: 'Heavy metallic clang', files: SAMPLE_POOLS.metal_hit },
  { kind: 'anvil', category: 'combat', label: 'Anvil / Blade Strike', triggers: 'kwang, kwaang (when kwangStyle = anvil)', contextNote: 'Ringing steel impact', files: SAMPLE_POOLS.anvil },
  { kind: 'sword_clash', category: 'combat', label: 'Sword Clash (Layered)', triggers: 'clang, clink, cheok, kwaching, chalalalalak, clack/rattle (sword), kwang (clash)', contextNote: 'Mixes swish/slash + blade clashes', files: SAMPLE_POOLS.sword_clash, previewRepeats: 2 },
  { kind: 'sword_draw', category: 'combat', label: 'Sword Draw', triggers: 'shing, srng, ching, unsheath, schwing', files: SAMPLE_POOLS.sword_draw },
  { kind: 'slash', category: 'combat', label: 'Slash', triggers: 'slash, slice, tsuaat, shuk, shukwak, chwararak (sword), whoosh (sword)', files: SAMPLE_POOLS.slash },
  { kind: 'arrow', category: 'combat', label: 'Arrow Hit', triggers: 'thwack, twang, fletch', files: SAMPLE_POOLS.arrow },
  { kind: 'hit_heavy', category: 'combat', label: 'Heavy Hit', triggers: 'thud, thump, bam, wham, pow, pukwak (punch/fist/kick)', contextNote: 'Used near combat blow keywords', files: SAMPLE_POOLS.hit_heavy },
  { kind: 'whoosh', category: 'combat', label: 'Whoosh', triggers: 'fwoosh, fwwoosh, whoosh, swoosh, swish, whiz, sururuk, hwirik, paat, flash', contextNote: 'Default air movement cue', files: SAMPLE_POOLS.whoosh },
  { kind: 'boom', category: 'combat', label: 'Boom (Layered)', triggers: 'boom, bang, kaboom, kugwagwang, kwagwagwang, kwak, kung, tukwang, crash, smash, blast, kwang (boom)', contextNote: 'Layers boom + debris + rumble', files: SAMPLE_POOLS.boom },
  { kind: 'crack', category: 'combat', label: 'Crack / Crunch / Kuduk', triggers: 'crunch, chomp, crack, kuduk, kudukuduk, kudududuk, kudkud, kwaduduk, clack/rattle (bone/teeth/wood)', files: SAMPLE_POOLS.crack },
  { kind: 'debris', category: 'combat', label: 'Debris', triggers: 'crumble, tumble, clatter', files: SAMPLE_POOLS.debris },
  { kind: 'thud', category: 'combat', label: 'Thud', triggers: 'thud, thump, stomp, bam, wham, pow, whomp', contextNote: 'Default when not heart/punch', files: SAMPLE_POOLS.thud },

  // Environment, Magic & Elements
  { kind: 'rumble', category: 'elements', label: 'Rumble (Muffled Sub Drop)', triggers: 'kugugu, kugugugu, kugugung, gugugu, kururung, kugung, rumble, grumble, kuduk (earth)', contextNote: 'Flexible repeat matching; skipped near laugh/chuckle/cackle so TTS performs laughs', files: SAMPLE_POOLS.rumble },
  { kind: 'thunder', category: 'elements', label: 'Thunder (Layered)', triggers: 'kwarurung, kururung, thunder', contextNote: 'Layers lightning crack + thunder roll', files: SAMPLE_POOLS.thunder },
  { kind: 'lightning', category: 'elements', label: 'Lightning / Spark', triggers: 'crackle, kwajijik, kwachijik, chiii, zzt, bzz, zap, kiririk, whirr, buzz, paat/flash (bolt)', files: SAMPLE_POOLS.lightning },
  { kind: 'magic', category: 'elements', label: 'Magic / Summon', triggers: 'summon!, conjure!, enchant!, shimmer!, hum! (standalone cue)', files: SAMPLE_POOLS.magic },
  { kind: 'fire', category: 'elements', label: 'Fire / Flame', triggers: 'hwaruruk, hururuk, blaze, fwoosh/paat/flash (fire/flame)', files: SAMPLE_POOLS.fire },
  { kind: 'sizzle', category: 'elements', label: 'Sizzle / Burn / Steam', triggers: 'sizzle, sizzling, fsssh, tsss, chiiiik', contextNote: 'Uses recorded fire/steam clips', files: SAMPLE_POOLS.sizzle },
  { kind: 'ice', category: 'elements', label: 'Ice Crack', triggers: 'freeze, frost, crackle/kwajijik/kwaduduk (ice/frost)', files: SAMPLE_POOLS.ice },
  { kind: 'rain', category: 'elements', label: 'Rain', triggers: 'pitter, patter, drizzle, rain', files: SAMPLE_POOLS.rain },
  { kind: 'wind', category: 'elements', label: 'Wind', triggers: 'howl, gust, breeze, shhh', files: SAMPLE_POOLS.wind },
  { kind: 'splash', category: 'elements', label: 'Splash', triggers: 'splash, splat, pukwak, puhwak, gush, sploosh, chwararak (water/blood)', files: SAMPLE_POOLS.splash },
  { kind: 'drip', category: 'elements', label: 'Drip', triggers: 'drip, plop, drop', files: SAMPLE_POOLS.drip },
  { kind: 'bubble', category: 'elements', label: 'Bubble', triggers: 'bubble, blub, glug, gurgle', files: SAMPLE_POOLS.bubble },
  { kind: 'slime', category: 'elements', label: 'Slime / Goo', triggers: 'squelch, slurp, splurch, goo, ooze', files: SAMPLE_POOLS.slime },

  // Metals, Objects, Doors & Movement
  { kind: 'bell', category: 'objects', label: 'Bell / Sword Ring', triggers: 'ding, chime, toll, bell, woong/kiiing (sword)', files: SAMPLE_POOLS.bell },
  { kind: 'gong', category: 'objects', label: 'War Gong', triggers: 'gong, dong, bong, woong, wung, kiiing, kwang (gong)', files: SAMPLE_POOLS.gong },
  { kind: 'chain', category: 'objects', label: 'Chains', triggers: 'clang/clink/clack/rattle/jingle/kiririk/chalalak (chain/armor/iron)', files: SAMPLE_POOLS.chain },
  { kind: 'glass', category: 'objects', label: 'Glass / Crystal', triggers: 'shatter, tinkle, chalalalalak/chalarak/jararak (glass/crystal/ice/jade)', files: SAMPLE_POOLS.glass },
  { kind: 'coin', category: 'objects', label: 'Coins', triggers: 'clink, jingle (gold/silver/coin/pouch)', files: SAMPLE_POOLS.coin },
  { kind: 'knock', category: 'objects', label: 'Knock', triggers: 'knock, rap, clack/rattle (door/gate/wood)', contextNote: 'Also triggers inline "knock knock"', files: SAMPLE_POOLS.knock, previewRepeats: 2 },
  { kind: 'door_open', category: 'objects', label: 'Door Open', triggers: 'latch, unlatch', files: SAMPLE_POOLS.door_open },
  { kind: 'door_close', category: 'objects', label: 'Door Slam', triggers: 'slam', files: SAMPLE_POOLS.door_close },
  { kind: 'creak', category: 'objects', label: 'Creak', triggers: 'creak, creeak, creaaaak, creaking, squeak, squeeeak', files: SAMPLE_POOLS.creak },
  { kind: 'step', category: 'objects', label: 'Footstep (Wood)', triggers: 'step, steps, tap', files: SAMPLE_POOLS.step, previewRepeats: 2 },
  { kind: 'step_wet', category: 'objects', label: 'Footstep (Wet)', triggers: 'step, steps, tap (water/rain/mud/blood)', files: SAMPLE_POOLS.step_wet, previewRepeats: 2 },
  { kind: 'cloth', category: 'objects', label: 'Cloth / Robe', triggers: 'rustle, flutter, fwoosh/swish (robe/cloak/sleeve)', files: SAMPLE_POOLS.cloth },
  { kind: 'page', category: 'objects', label: 'Page Turn', triggers: 'flip, turn, rustle, flutter (page/book/scroll)', files: SAMPLE_POOLS.page },
  { kind: 'flap', category: 'objects', label: 'Wing Flap', triggers: 'flap, flaps', files: SAMPLE_POOLS.flap, previewRepeats: 2 },
  { kind: 'snap', category: 'objects', label: 'Snap / Click', triggers: 'snap, click, pop, clack/rattle (fallback)', files: SAMPLE_POOLS.snap },
  { kind: 'flick', category: 'objects', label: 'Flick', triggers: 'flick, flick flick, flicks', contextNote: 'Crisp finger/talisman flick (snap_1.wav)', files: SAMPLE_POOLS.flick, previewRepeats: 2 },
  { kind: 'clap', category: 'objects', label: 'Clap / Slap', triggers: 'clap, slap, smack', contextNote: 'Also triggers inline "clap clap"', files: SAMPLE_POOLS.clap },
  { kind: 'rip', category: 'objects', label: 'Rip / Tear', triggers: 'rip, tear, shred, chwararak (fallback)', files: SAMPLE_POOLS.rip },

  // Human, Pain & Creature Vocal Cues
  { kind: 'cough', category: 'vocals', label: 'Cough (Custom Layered)', triggers: 'cough, hack, ahem, koff', contextNote: 'cough_3 @ 0s + cough_2 @ 1.06s; also inline "cough cough"', files: SAMPLE_POOLS.cough, previewRepeats: 2 },
  { kind: 'gasp', category: 'vocals', label: 'Gasp', triggers: 'gasp, gasps', files: SAMPLE_POOLS.gasp },
  { kind: 'breath', category: 'vocals', label: 'Breath / Pant', triggers: 'huff, pant, wheeze, inhale, exhale', files: SAMPLE_POOLS.breath },
  { kind: 'heartbeat', category: 'vocals', label: 'Heartbeat (Lub-dub)', triggers: 'badump, ba-dump, dugeun, throb, thump (heart/chest)', files: SAMPLE_POOLS.heartbeat, previewRepeats: 2 },
  { kind: 'roar', category: 'vocals', label: 'Roar', triggers: 'roar, raaar', files: SAMPLE_POOLS.roar },
  { kind: 'growl', category: 'vocals', label: 'Growl', triggers: 'growl, grr, snarl', files: SAMPLE_POOLS.growl }
];

let previewCtx: AudioContext | null = null;
let previewSource: AudioBufferSourceNode | null = null;
let previewHtmlAudio: HTMLAudioElement | null = null;

export function stopSfxPreview() {
  if (previewSource) {
    try {
      previewSource.onended = null;
      previewSource.stop();
      previewSource.disconnect();
    } catch {
      // Ignore
    }
    previewSource = null;
  }
  if (previewHtmlAudio) {
    try {
      previewHtmlAudio.pause();
      previewHtmlAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    previewHtmlAudio = null;
  }
}

export async function playSfxPreview(
  kind: SfxKind,
  repeats = 1,
  onEnded?: () => void
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  stopSfxPreview();
  const AC = window.AudioContext || (window as any).webkitAudioContext;
  if (!AC) return false;
  if (!previewCtx || previewCtx.state === 'closed') {
    previewCtx = new AC({ sampleRate: 24000 });
  }
  if (previewCtx.state === 'suspended') {
    await previewCtx.resume().catch(() => {});
  }
  const rendered = await renderRealSfxPcm({ kind, repeats }, previewCtx, previewCtx.sampleRate || 24000);
  if (!rendered || rendered.pcm.length === 0) {
    onEnded?.();
    return false;
  }
  const buf = previewCtx.createBuffer(1, rendered.pcm.length, rendered.sampleRate);
  buf.getChannelData(0).set(rendered.pcm);
  const src = previewCtx.createBufferSource();
  src.buffer = buf;
  src.connect(previewCtx.destination);
  src.onended = () => {
    if (previewSource === src) previewSource = null;
    onEnded?.();
  };
  previewSource = src;
  src.start();
  return true;
}

export function playSfxFilePreview(file: string, onEnded?: () => void): boolean {
  if (typeof window === 'undefined') return false;
  stopSfxPreview();
  const audio = new Audio(`/sfx/${file}`);
  previewHtmlAudio = audio;
  const finish = () => {
    if (previewHtmlAudio === audio) previewHtmlAudio = null;
    onEnded?.();
  };
  audio.onended = finish;
  audio.onerror = finish;
  audio.play().catch(finish);
  return true;
}
