// Complete structured voice catalogs for Gemini Native TTS (30), Kokoro-82M English (28),
// and Gradium Phonon 31M English (26 US/UK voices). Used by both autoAssignVoices and AI voice casting.

export interface VoiceProfile {
  id: string;
  gender: 'M' | 'F' | 'U';
  age: 'child' | 'young' | 'adult' | 'elder';
  pitchBand: 'very-low' | 'low' | 'mid-low' | 'mid' | 'mid-high' | 'high';
  accent: 'US' | 'UK' | 'neutral';
  tone: string;
  description: string;
  tags: string[];
  quality?: number; // 1 (lowest) - 5 (flagship)
}

export const GEMINI_VOICE_CATALOG: VoiceProfile[] = [
  // Male voices (16)
  { id: 'Charon', gender: 'M', age: 'adult', pitchBand: 'low', accent: 'neutral', tone: 'Informative / Narrator', description: 'Calm, professional, lower-register male narrator', tags: ['narrator', 'calm', 'deep', 'low', 'measured', 'stoic', 'informative', 'steady', 'composed', 'serious', 'weary', 'mature'], quality: 5 },
  { id: 'Umbriel', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'neutral', tone: 'Easy-going / Relaxed', description: 'Relaxed, lower-middle easy-going male voice', tags: ['easy-going', 'relaxed', 'casual', 'warm', 'deep', 'calm', 'friendly', 'steady', 'gentle'], quality: 4 },
  { id: 'Algenib', gender: 'M', age: 'elder', pitchBand: 'very-low', accent: 'neutral', tone: 'Gravelly / Textured', description: 'Gravelly, deep, rugged male voice ideal for elders and hardened warriors', tags: ['gravelly', 'raspy', 'hoarse', 'rough', 'deep', 'low', 'old', 'elder', 'ancient', 'gruff', 'booming', 'scarred', 'villain', 'warrior', 'rugged'], quality: 5 },
  { id: 'Orus', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'neutral', tone: 'Firm / Authoritative', description: 'Grounded, firm, commanding male voice suited for leaders and system prompts', tags: ['firm', 'commanding', 'authoritative', 'stern', 'strict', 'system', 'cold', 'serious', 'leader', 'deep', 'noble', 'proud', 'arrogant'], quality: 5 },
  { id: 'Alnilam', gender: 'M', age: 'adult', pitchBand: 'low', accent: 'neutral', tone: 'Firm / Resolute', description: 'Solid, resolute, crisp lower-pitched male voice', tags: ['firm', 'strong', 'resolute', 'deep', 'cold', 'sharp', 'stoic', 'soldier', 'disciplined', 'stern', 'martial'], quality: 4 },
  { id: 'Algieba', gender: 'M', age: 'adult', pitchBand: 'low', accent: 'neutral', tone: 'Smooth / Refined', description: 'Smooth, silky, lower-register male voice suited for schemers and aristocrats', tags: ['smooth', 'silky', 'velvety', 'deep', 'calm', 'polite', 'refined', 'aristocratic', 'noble', 'cunning', 'sly', 'schemer', 'warm', 'seductive', 'sinister'], quality: 5 },
  { id: 'Sadaltager', gender: 'M', age: 'elder', pitchBand: 'mid-low', accent: 'neutral', tone: 'Knowledgeable / Scholar', description: 'Measured, wise, scholarly male voice for mentors and elders', tags: ['wise', 'knowledgeable', 'scholar', 'mentor', 'elder', 'old', 'ancient', 'calm', 'dignified', 'patient', 'narrator', 'professor', 'gentle'], quality: 4 },
  { id: 'Rasalgethi', gender: 'M', age: 'adult', pitchBand: 'mid', accent: 'neutral', tone: 'Composed / Informative', description: 'Composed, articulate, clear male voice for strategists and teachers', tags: ['composed', 'informative', 'articulate', 'calm', 'analytical', 'intelligent', 'scholar', 'clear', 'measured', 'neutral'], quality: 4 },
  { id: 'Schedar', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'neutral', tone: 'Even / Stoic', description: 'Even, unshakable, steady male voice with restrained emotion', tags: ['even', 'stoic', 'monotone', 'emotionless', 'calm', 'steady', 'cold', 'aloof', 'indifferent', 'controlled', 'quiet'], quality: 4 },
  { id: 'Iapetus', gender: 'M', age: 'young', pitchBand: 'mid', accent: 'neutral', tone: 'Clear / Earnest', description: 'Clear, clean, earnest male voice great for protagonists and young swordsmen', tags: ['clear', 'clean', 'earnest', 'sincere', 'young', 'adult', '20s', '25', 'hero', 'honest', 'upright', 'calm', 'bright', 'focused'], quality: 4 },
  { id: 'Enceladus', gender: 'M', age: 'young', pitchBand: 'mid-low', accent: 'neutral', tone: 'Breathy / Soft', description: 'Soft, breathy, gentle male voice for melancholic or quiet characters', tags: ['breathy', 'soft', 'quiet', 'gentle', 'melancholic', 'tired', 'weary', 'fragile', 'young', 'tender', 'sad', 'whisper', 'ethereal'], quality: 4 },
  { id: 'Fenrir', gender: 'M', age: 'young', pitchBand: 'mid-low', accent: 'neutral', tone: 'Excitable / Intense', description: 'Passionate, fiery, intense male voice for fierce fighters and eccentrics', tags: ['excitable', 'intense', 'fierce', 'passionate', 'fiery', 'loud', 'booming', 'mad', 'crazy', 'wild', 'angry', 'aggressive', 'energetic', 'dynamic', 'young'], quality: 5 },
  { id: 'Puck', gender: 'M', age: 'young', pitchBand: 'mid', accent: 'neutral', tone: 'Upbeat / Playful', description: 'Lively, nimble, mischievous male voice for youths and tricksters', tags: ['upbeat', 'playful', 'lively', 'energetic', 'mischievous', 'youthful', 'young', 'teen', 'boy', 'cheerful', 'cheeky', 'fast', 'witty'], quality: 5 },
  { id: 'Sadachbia', gender: 'M', age: 'young', pitchBand: 'mid-high', accent: 'neutral', tone: 'Lively / Expressive', description: 'Bright, expressive, energetic young male voice', tags: ['lively', 'expressive', 'energetic', 'bright', 'young', 'teen', 'boy', 'enthusiastic', 'eccentric', 'manic', 'dramatic'], quality: 4 },
  { id: 'Achird', gender: 'M', age: 'young', pitchBand: 'mid', accent: 'neutral', tone: 'Friendly / Warm', description: 'Warm, approachable, loyal male voice for allies and companions', tags: ['friendly', 'warm', 'kind', 'gentle', 'loyal', 'approachable', 'young', 'adult', 'brother', 'ordinary', 'earnest', 'humble'], quality: 4 },
  { id: 'Zubenelgenubi', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'neutral', tone: 'Casual / Dry', description: 'Relaxed, slightly dry, everyday casual male voice', tags: ['casual', 'dry', 'nonchalant', 'bored', 'lazy', 'ordinary', 'relaxed', 'sarcastic', 'wry', 'adult', 'grounded'], quality: 4 },

  // Female voices (14)
  { id: 'Kore', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'neutral', tone: 'Firm / Commanding', description: 'Strong, steady, authoritative female voice', tags: ['firm', 'strong', 'commanding', 'authoritative', 'cold', 'noble', 'fierce', 'proud', 'leader', 'warrior', 'serious', 'sharp', 'determined'], quality: 5 },
  { id: 'Gacrux', gender: 'F', age: 'elder', pitchBand: 'low', accent: 'neutral', tone: 'Mature / Regal', description: 'Mature, dignified, lower-pitched female voice for empresses and elders', tags: ['mature', 'older', 'elder', 'ancient', 'deep', 'low', 'regal', 'noble', 'dignified', 'commanding', 'empress', 'queen', 'mother', 'composed', 'wise'], quality: 5 },
  { id: 'Aoede', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'neutral', tone: 'Breezy / Natural', description: 'Natural, flowing, expressive female voice', tags: ['breezy', 'natural', 'flowing', 'relaxed', 'warm', 'adult', 'clear', 'expressive', 'confident', 'graceful'], quality: 5 },
  { id: 'Leda', gender: 'F', age: 'young', pitchBand: 'high', accent: 'neutral', tone: 'Youthful / Light', description: 'Youthful, bright, innocent female voice for girls and young heroines', tags: ['youthful', 'young', 'girl', 'teen', 'child', 'cute', 'innocent', 'sweet', 'bright', 'light', 'high', 'bubbly', 'cheerful'], quality: 5 },
  { id: 'Zephyr', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'neutral', tone: 'Bright / Crisp', description: 'Bright, crisp, energetic higher-pitched female voice', tags: ['bright', 'crisp', 'clear', 'energetic', 'young', 'high', 'cheerful', 'lively', 'smart', 'sharp', 'confident'], quality: 5 },
  { id: 'Autonoe', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'neutral', tone: 'Warm / Bright', description: 'Warm, articulate, radiant female voice', tags: ['warm', 'bright', 'radiant', 'kind', 'gentle', 'clear', 'cheerful', 'enthusiastic', 'devoted', 'sincere'], quality: 4 },
  { id: 'Callirrhoe', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'neutral', tone: 'Easy-going / Calm', description: 'Relaxed, approachable, easy-going female voice', tags: ['easy-going', 'relaxed', 'casual', 'calm', 'friendly', 'warm', 'natural', 'adult', 'sister', 'kind'], quality: 4 },
  { id: 'Despina', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'neutral', tone: 'Smooth / Bewitching', description: 'Smooth, silky, alluring female voice suited for poised or enigmatic women', tags: ['smooth', 'silky', 'velvety', 'seductive', 'bewitching', 'sinister', 'cold', 'elegant', 'noble', 'low', 'mature', 'mysterious', 'calm'], quality: 5 },
  { id: 'Erinome', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'neutral', tone: 'Clear / Icy', description: 'Clean, poised, crystal-clear female voice great for cool or stoic characters', tags: ['clear', 'crisp', 'cold', 'icy', 'stoic', 'aloof', 'calm', 'composed', 'elegant', 'precise', 'sharp', 'intelligent'], quality: 4 },
  { id: 'Pulcherrima', gender: 'F', age: 'adult', pitchBand: 'mid-high', accent: 'neutral', tone: 'Forward / Bold', description: 'Bold, expressive, assertive female voice with strong presence', tags: ['forward', 'bold', 'assertive', 'fierce', 'haughty', 'arrogant', 'proud', 'intense', 'mad', 'sharp', 'dramatic', 'confident'], quality: 4 },
  { id: 'Sulafat', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'neutral', tone: 'Warm / Maternal', description: 'Rich, comforting, deeply warm female voice', tags: ['warm', 'comforting', 'maternal', 'kind', 'gentle', 'loving', 'deep', 'rich', 'soft', 'wise', 'mature'], quality: 4 },
  { id: 'Vindemiatrix', gender: 'F', age: 'young', pitchBand: 'mid', accent: 'neutral', tone: 'Gentle / Soft', description: 'Gentle, tender, soothing female voice', tags: ['gentle', 'soft', 'tender', 'sweet', 'kind', 'shy', 'timid', 'quiet', 'calm', 'healer', 'young', 'fragile', 'polite'], quality: 4 },
  { id: 'Achernar', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'neutral', tone: 'Soft / Whispery', description: 'Delicate, soft, hushed female voice for quiet or ethereal speakers', tags: ['soft', 'quiet', 'whisper', 'delicate', 'ethereal', 'shy', 'meek', 'timid', 'melancholic', 'ghostly', 'fragile', 'young'], quality: 4 },
  { id: 'Laomedeia', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'neutral', tone: 'Upbeat / Cheerful', description: 'Spirited, upbeat, buoyant female voice', tags: ['upbeat', 'cheerful', 'bubbly', 'energetic', 'lively', 'playful', 'young', 'girl', 'enthusiastic', 'bright'], quality: 4 }
];

export const KOKORO_VOICE_CATALOG: VoiceProfile[] = [
  // American Female (11)
  { id: 'af_heart', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Female · Flagship Warm', description: 'Flagship Grade-A natural, warm, expressive American female voice', tags: ['warm', 'natural', 'expressive', 'flagship', 'clear', 'kind', 'heroine', 'gentle', 'narrator'], quality: 5 },
  { id: 'af_bella', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'US', tone: 'US Female · Expressive Bright', description: 'Grade A- fiery, expressive, friendly American female voice', tags: ['expressive', 'friendly', 'bright', 'energetic', 'warm', 'young', 'lively', 'confident', 'fierce'], quality: 5 },
  { id: 'af_nicole', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'US', tone: 'US Female · Soft Whispery', description: 'Grade B- soft, intimate, slightly breathy American female voice', tags: ['soft', 'whisper', 'breathy', 'calm', 'quiet', 'intimate', 'gentle', 'low', 'mysterious', 'seductive'], quality: 4 },
  { id: 'af_aoede', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Female · Smooth Clear', description: 'Smooth, clear, literary American female narration voice', tags: ['smooth', 'clear', 'calm', 'literary', 'graceful', 'composed', 'noble', 'adult'], quality: 4 },
  { id: 'af_kore', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Female · Firm Steady', description: 'Steady, confident, authoritative American female voice', tags: ['firm', 'steady', 'strong', 'authoritative', 'cold', 'professional', 'serious', 'leader'], quality: 4 },
  { id: 'af_sarah', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Female · Warm Poised', description: 'Warm, poised, articulate American female voice', tags: ['warm', 'poised', 'articulate', 'kind', 'mature', 'gentle', 'scholar', 'calm'], quality: 4 },
  { id: 'af_alloy', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Female · Crisp Balanced', description: 'Crisp, balanced, neutral American female voice', tags: ['crisp', 'balanced', 'neutral', 'clear', 'aloof', 'cool', 'precise', 'system'], quality: 3 },
  { id: 'af_jessica', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'US', tone: 'US Female · Natural Articulate', description: 'Natural, conversational young American female voice', tags: ['natural', 'conversational', 'young', 'clear', 'casual', 'friendly'], quality: 3 },
  { id: 'af_nova', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'US', tone: 'US Female · Bright Energetic', description: 'Bright, lively, assertive American female voice', tags: ['bright', 'energetic', 'bold', 'young', 'sharp', 'lively', 'confident'], quality: 3 },
  { id: 'af_river', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'US', tone: 'US Female · Soft Relaxed', description: 'Soft, relaxed, fluid, slightly melancholic American female voice', tags: ['soft', 'relaxed', 'fluid', 'calm', 'melancholic', 'quiet', 'low', 'mature'], quality: 3 },
  { id: 'af_sky', gender: 'F', age: 'young', pitchBand: 'high', accent: 'US', tone: 'US Female · Airy Light', description: 'Light, airy, youthful American female voice', tags: ['airy', 'light', 'youthful', 'young', 'girl', 'child', 'cute', 'innocent', 'sweet', 'shy', 'high'], quality: 3 },

  // American Male (9)
  { id: 'am_michael', gender: 'M', age: 'adult', pitchBand: 'low', accent: 'US', tone: 'US Male · Deep Narrator', description: 'Grade C+ deep, calm, steady American male narrator voice', tags: ['narrator', 'deep', 'low', 'calm', 'steady', 'serious', 'authoritative', 'stoic', 'measured', 'mature', '25', '30s'], quality: 5 },
  { id: 'am_fenrir', gender: 'M', age: 'adult', pitchBand: 'very-low', accent: 'US', tone: 'US Male · Deep Powerful', description: 'Grade C+ deep, powerful, intense American male voice', tags: ['deep', 'very-low', 'powerful', 'fierce', 'intense', 'booming', 'warrior', 'commanding', 'strong', 'angry', 'bold', 'gravelly'], quality: 5 },
  { id: 'am_puck', gender: 'M', age: 'young', pitchBand: 'mid', accent: 'US', tone: 'US Male · Lively Playful', description: 'Grade C+ upbeat, lively, mischievous American male voice', tags: ['playful', 'lively', 'upbeat', 'energetic', 'young', 'teen', 'boy', 'mischievous', 'cheerful', 'mad', 'eccentric', 'expressive'], quality: 5 },
  { id: 'am_onyx', gender: 'M', age: 'adult', pitchBand: 'very-low', accent: 'US', tone: 'US Male · Rich Deep', description: 'Rich, low, sophisticated American male voice', tags: ['rich', 'deep', 'low', 'smooth', 'sophisticated', 'noble', 'cold', 'villain', 'calm', 'baritone', '25', 'mature', 'sinister'], quality: 4 },
  { id: 'am_echo', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'US', tone: 'US Male · Resonant Clear', description: 'Resonant, clear, focused American male voice', tags: ['resonant', 'clear', 'focused', 'calm', 'stoic', '25', 'young', 'adult', 'hero', 'earnest'], quality: 4 },
  { id: 'am_eric', gender: 'M', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Male · Clean Standard', description: 'Clean, composed, conversational American male voice', tags: ['clean', 'composed', 'conversational', 'clear', 'neutral', 'ordinary', 'adult', 'calm', 'polite'], quality: 3 },
  { id: 'am_liam', gender: 'M', age: 'young', pitchBand: 'mid', accent: 'US', tone: 'US Male · Casual Approachable', description: 'Natural, warm, youthful American male voice', tags: ['natural', 'casual', 'warm', 'friendly', 'young', 'earnest', 'humble', 'approachable', 'brother'], quality: 3 },
  { id: 'am_adam', gender: 'M', age: 'adult', pitchBand: 'low', accent: 'US', tone: 'US Male · Bold Firm', description: 'Confident, firm, grounded American male voice (great for short system boxes)', tags: ['firm', 'bold', 'confident', 'deep', 'low', 'system', 'commanding', 'stern'], quality: 2 },
  { id: 'am_santa', gender: 'M', age: 'elder', pitchBand: 'very-low', accent: 'US', tone: 'US Male · Elder Booming', description: 'Deep, gravelly, aged elder character voice', tags: ['elder', 'old', 'ancient', 'deep', 'gravelly', 'booming', 'jolly', 'grandfather', 'aged', 'hoarse'], quality: 3 },

  // British Female (4)
  { id: 'bf_emma', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'UK', tone: 'UK Female · Articulate Warm', description: 'Grade B- articulate, warm, dignified British female voice', tags: ['british', 'uk', 'articulate', 'warm', 'dignified', 'noble', 'refined', 'mature', 'elegant', 'composed'], quality: 5 },
  { id: 'bf_isabella', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'UK', tone: 'UK Female · Soft Polished', description: 'Soft, polished, aristocratic British female voice', tags: ['british', 'uk', 'soft', 'polished', 'aristocratic', 'noble', 'elegant', 'graceful', 'gentle', 'refined'], quality: 4 },
  { id: 'bf_alice', gender: 'F', age: 'adult', pitchBand: 'mid-high', accent: 'UK', tone: 'UK Female · Crisp Proper', description: 'Proper, crisp, icy British RP female voice', tags: ['british', 'uk', 'proper', 'crisp', 'cold', 'icy', 'aloof', 'strict', 'proud', 'noble', 'sharp'], quality: 3 },
  { id: 'bf_lily', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'UK', tone: 'UK Female · Gentle Melodic', description: 'Gentle, melodic, expressive young British female voice', tags: ['british', 'uk', 'gentle', 'melodic', 'expressive', 'young', 'soft', 'sweet', 'tender', 'kind'], quality: 3 },

  // British Male (4)
  { id: 'bm_george', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'UK', tone: 'UK Male · Steady Dignified', description: 'Grade C steady, dignified, classic British male voice', tags: ['british', 'uk', 'steady', 'dignified', 'noble', 'calm', 'serious', 'scholar', 'mature', 'composed', 'authoritative'], quality: 4 },
  { id: 'bm_fable', gender: 'M', age: 'adult', pitchBand: 'mid', accent: 'UK', tone: 'UK Male · Storyteller', description: 'Expressive, theatrical British storyteller voice for eccentrics and sages', tags: ['british', 'uk', 'storyteller', 'expressive', 'theatrical', 'smooth', 'cunning', 'sly', 'eccentric', 'charming', 'narrator', 'wise'], quality: 4 },
  { id: 'bm_lewis', gender: 'M', age: 'elder', pitchBand: 'low', accent: 'UK', tone: 'UK Male · Rich Crisp', description: 'Rich, crisp, deeper British male voice suited for mentors and ancients', tags: ['british', 'uk', 'rich', 'crisp', 'deep', 'low', 'elder', 'old', 'ancient', 'wise', 'stern', 'noble', 'refined'], quality: 3 },
  { id: 'bm_daniel', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'UK', tone: 'UK Male · Classic Poised', description: 'Poised, calm, restrained British male voice', tags: ['british', 'uk', 'poised', 'calm', 'polite', 'cold', 'aloof', 'stoic', 'refined', 'quiet', 'smooth'], quality: 3 }
];

// Full 26 US/UK voice catalog for gradium/phonon-31m-en
export const PHONON_VOICE_CATALOG: VoiceProfile[] = [
  // US Male (6)
  { id: 'Easton', gender: 'M', age: 'adult', pitchBand: 'low', accent: 'US', tone: 'US Male · Calm Deep', description: 'Calm, grounded, lower-register US male voice', tags: ['calm', 'deep', 'low', 'stoic', 'steady', '25', 'adult', 'hero', 'serious'], quality: 5 },
  { id: 'Miles', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'US', tone: 'US Male · Crisp Firm', description: 'Crisp, controlled, authoritative US male voice', tags: ['crisp', 'firm', 'authoritative', 'system', 'sharp', 'cold', 'composed', 'leader'], quality: 5 },
  { id: 'Micah', gender: 'M', age: 'young', pitchBand: 'mid', accent: 'US', tone: 'US Male · Earnest Warm', description: 'Earnest, warm, youthful US male voice', tags: ['earnest', 'warm', 'young', 'friendly', 'gentle', 'sincere', 'brother', '25'], quality: 4 },
  { id: 'Trevor', gender: 'M', age: 'adult', pitchBand: 'mid-low', accent: 'US', tone: 'US Male · Intense Bold', description: 'Direct, confident, energetic US male voice', tags: ['bold', 'intense', 'fierce', 'strong', 'confident', 'loud', 'warrior', 'proud'], quality: 4 },
  { id: 'Russell', gender: 'M', age: 'elder', pitchBand: 'very-low', accent: 'US', tone: 'US Male · Deep Gruff', description: 'Deep, weathered, commanding US male voice for elders', tags: ['elder', 'old', 'ancient', 'deep', 'gruff', 'gravelly', 'rough', 'booming', 'veteran'], quality: 4 },
  { id: 'Preston', gender: 'M', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Male · Smooth Polished', description: 'Smooth, articulate, polished US male voice', tags: ['smooth', 'polished', 'refined', 'noble', 'polite', 'cunning', 'sly', 'scholar'], quality: 4 },

  // UK Male (7)
  { id: 'Hugh', gender: 'M', age: 'adult', pitchBand: 'low', accent: 'UK', tone: 'UK Male · Warm Narrator', description: 'Warm, deep, literary British male narrator voice', tags: ['narrator', 'british', 'uk', 'warm', 'deep', 'calm', 'wise', 'measured', 'mature'], quality: 5 },
  { id: 'Edwin', gender: 'M', age: 'elder', pitchBand: 'low', accent: 'UK', tone: 'UK Male · Ancient Sage', description: 'Dignified, elderly, scholarly British male voice', tags: ['elder', 'old', 'ancient', 'british', 'uk', 'sage', 'wise', 'dignified', 'solemn', 'grave'], quality: 4 },
  { id: 'Spencer', gender: 'M', age: 'adult', pitchBand: 'mid', accent: 'UK', tone: 'UK Male · Cool Aristocrat', description: 'Composed, aloof, refined British male voice', tags: ['british', 'uk', 'cold', 'aloof', 'noble', 'aristocratic', 'calm', 'smooth', 'sinister'], quality: 4 },
  { id: 'Alfie', gender: 'M', age: 'young', pitchBand: 'mid-high', accent: 'UK', tone: 'UK Male · Youthful Lively', description: 'Bright, energetic, cheeky young British male voice', tags: ['british', 'uk', 'young', 'youthful', 'teen', 'boy', 'playful', 'lively', 'energetic', 'cheerful'], quality: 4 },
  { id: 'Toby', gender: 'M', age: 'young', pitchBand: 'mid', accent: 'UK', tone: 'UK Male · Friendly Crisp', description: 'Friendly, earnest young British male voice', tags: ['british', 'uk', 'friendly', 'young', 'warm', 'casual', 'bright'], quality: 4 },
  { id: 'Teddy', gender: 'M', age: 'young', pitchBand: 'mid-low', accent: 'UK', tone: 'UK Male · Soft Gentle', description: 'Soft, gentle, understated British male voice', tags: ['british', 'uk', 'soft', 'gentle', 'quiet', 'kind', 'shy', 'weary', 'melancholic'], quality: 4 },
  { id: 'Reuben', gender: 'M', age: 'adult', pitchBand: 'very-low', accent: 'UK', tone: 'UK Male · Resonant Heavy', description: 'Heavy, gravelly, booming British male voice', tags: ['british', 'uk', 'deep', 'very-low', 'heavy', 'booming', 'gruff', 'mad', 'crazy', 'intense', 'fierce'], quality: 4 },

  // US Female (6)
  { id: 'Harper', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Female · Clear Expressive', description: 'Clear, expressive, confident US female voice', tags: ['clear', 'expressive', 'confident', 'warm', 'strong', 'heroine', 'adult'], quality: 5 },
  { id: 'Zoey', gender: 'F', age: 'young', pitchBand: 'high', accent: 'US', tone: 'US Female · Bright Youthful', description: 'Bright, energetic, youthful US female voice', tags: ['bright', 'youthful', 'young', 'girl', 'child', 'cheerful', 'bubbly', 'energetic', 'lively', 'cute'], quality: 5 },
  { id: 'Delia', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'US', tone: 'US Female · Gentle Soft', description: 'Gentle, calm, tender US female voice', tags: ['gentle', 'soft', 'calm', 'quiet', 'kind', 'shy', 'warm', 'healer', 'melancholic'], quality: 4 },
  { id: 'Juniper', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'US', tone: 'US Female · Fresh Sweet', description: 'Fresh, sweet, sincere young US female voice', tags: ['fresh', 'sweet', 'young', 'kind', 'sincere', 'playful', 'light', 'bright'], quality: 4 },
  { id: 'Everly', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'US', tone: 'US Female · Firm Poised', description: 'Poised, firm, sharp US female voice', tags: ['firm', 'poised', 'sharp', 'cold', 'strong', 'leader', 'proud', 'fierce'], quality: 4 },
  { id: 'Hadley', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'US', tone: 'US Female · Smooth Cool', description: 'Smooth, cool, alluring lower US female voice', tags: ['smooth', 'cool', 'cold', 'low', 'seductive', 'bewitching', 'mysterious', 'calm'], quality: 4 },

  // UK Female (7)
  { id: 'Freya', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'UK', tone: 'UK Female · Smooth Refined', description: 'Smooth, refined, expressive British female voice', tags: ['british', 'uk', 'smooth', 'refined', 'noble', 'graceful', 'warm', 'elegant'], quality: 5 },
  { id: 'Maeve', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'UK', tone: 'UK Female · Regal Mature', description: 'Mature, dignified, commanding British female voice', tags: ['british', 'uk', 'mature', 'elder', 'regal', 'commanding', 'deep', 'low', 'empress', 'cold', 'proud'], quality: 4 },
  { id: 'Pippa', gender: 'F', age: 'young', pitchBand: 'high', accent: 'UK', tone: 'UK Female · Spirited Bright', description: 'Spirited, bright, bubbly young British female voice', tags: ['british', 'uk', 'young', 'girl', 'bright', 'cheerful', 'bubbly', 'playful', 'lively'], quality: 4 },
  { id: 'Elodie-Rose', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'UK', tone: 'UK Female · Delicate Sweet', description: 'Delicate, ethereal, melodic British female voice', tags: ['british', 'uk', 'delicate', 'ethereal', 'sweet', 'soft', 'gentle', 'innocent', 'young'], quality: 4 },
  { id: 'Imogen', gender: 'F', age: 'adult', pitchBand: 'mid', accent: 'UK', tone: 'UK Female · Crisp Icy', description: 'Crisp, aloof, crystal-clear British female voice', tags: ['british', 'uk', 'crisp', 'icy', 'cold', 'aloof', 'sharp', 'intelligent', 'composed'], quality: 4 },
  { id: 'Lottie', gender: 'F', age: 'young', pitchBand: 'mid-high', accent: 'UK', tone: 'UK Female · Warm Cheerful', description: 'Warm, expressive, enthusiastic British female voice', tags: ['british', 'uk', 'warm', 'cheerful', 'enthusiastic', 'young', 'devoted', 'friendly'], quality: 4 },
  { id: 'Bryony', gender: 'F', age: 'adult', pitchBand: 'mid-low', accent: 'UK', tone: 'UK Female · Soft Quiet', description: 'Soft, hushed, serene British female voice', tags: ['british', 'uk', 'soft', 'quiet', 'serene', 'whisper', 'gentle', 'mature', 'wise'], quality: 4 }
];

// Verified Hugging Face voice IDs in gradium/phonon-voices (voices/<id>.safetensors)
// Used for lazy on-demand registration via PhononTTS.addVoice() since gradium/phonon-31m-en
// only bundles a single "default" voice inside the base model repo.
export const PHONON_VOICE_REPO_BASE = 'https://huggingface.co/gradium/phonon-voices/resolve/main';

export const PHONON_VOICE_IDS: Record<string, string> = {
  // English (US) Female
  Zoey: 'NbpkqMVS3CJeq2j8',
  Juniper: 'NIWIOv5vTi5eRMj8',
  Everly: 'vjFyp2BcCyTlUmYb',
  Harper: '4SZHfMpw-p46Ywgs',
  Hadley: 'bXwrkHhURL1VFJdG',
  Delia: 'nGzMHMPAWGaJFHOo',
  // English (US) Male
  Easton: 'LMDIYE0Oa377Qh6Z',
  Micah: '40QrMVgAxFiUnP9f',
  Trevor: '0zLApsZfVLLNaEGl',
  Russell: '_6Aslh2DxfmnRLmP',
  Preston: 'qIxlZ7Ei8KvWlyQH',
  Miles: 'd9XCyhjo4JhkHF1d',
  // English (UK) Female
  Maeve: '6PWnV0Nq4wu7RVBT',
  Freya: 'GgfEkEJtxZR7gnpy',
  Pippa: 'uem82D50GRv2Dwma',
  'Elodie-Rose': 'y9bQqIDnyxwqK01t',
  Imogen: 'gDT1nz7Ie36ZhL-C',
  Lottie: 'm9MxpY6IUGXtWp76',
  Bryony: 'gfP44RlHwr2kEwk7',
  // English (UK) Male
  Alfie: 'X6NceqF285Gr04gb',
  Hugh: 'YyKcxPG7iIgS3jsK',
  Edwin: 'zUCxzrOrugTSis03',
  Spencer: 'JOW0vchyswkQUMDS',
  Toby: 'dME3IWyZBvmh1n1q',
  Teddy: 'Zn7g6NxLqXlJb7Qi',
  Reuben: 'CF0NgaMwHMMrHZn0'
};
