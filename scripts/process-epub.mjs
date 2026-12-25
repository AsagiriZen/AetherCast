import fs from 'node:fs';
import path from 'node:path';
import * as zip from '@zip.js/zip.js';

// Verified canonical cast for A Regressor's Tale of Cultivation (Tremendous)
// Genders, aliases, and voice clues were extracted & verified straight from the 888-chapter EPUB.
// Voices across Gemini (30), Kokoro (28 EN), and Phonon (26 EN) are assigned uniquely for top characters
// and subtly differentiated with canon-matched pitch/speed offsets beyond the pool sizes.
const RTOC_CAST = [
  // === PROTAGONIST & CORE HUMAN REGRESSORS ===
  {
    key: 'seo_eun_hyun',
    canonicalName: 'Seo Eun-hyun',
    aliases: ['Deputy Manager Seo', 'Eun-hyun', 'General Seo', 'Seo-eun', 'Daoist Seo', 'Cultivator Seo'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: '29yo→ancient regressor; earnest, calm, warm, slightly weary resolute baritone',
    geminiVoice: 'Iapetus',
    kokoroVoice: 'am_echo',
    phononVoice: 'Easton',
    pitch: 0.96,
    speed: 0.98
  },
  {
    key: 'kim_young_hoon',
    canonicalName: 'Kim Young-hoon',
    aliases: ['Director Kim', 'Director Kim Young-hoon', 'Young-hoon', 'Young-hoon Hyun-nim', 'Martial Pinnacle', 'Kim Hyung'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Disciplined, righteous martial fanatic; strong, resolute, deep honorable voice',
    geminiVoice: 'Alnilam',
    kokoroVoice: 'am_fenrir',
    phononVoice: 'Trevor',
    pitch: 0.93,
    speed: 0.99
  },
  {
    key: 'jeon_myeong_hoon',
    canonicalName: 'Jeon Myeong-hoon',
    aliases: ['Section Chief Jeon', 'Myeong-hoon', 'Golden Divine Heavenly Thunder Lord'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: '32yo proud, prickly section chief turned Thunder Lord; cold, sharp, commanding tone',
    geminiVoice: 'Orus',
    kokoroVoice: 'am_adam',
    phononVoice: 'Miles',
    pitch: 0.99,
    speed: 1.03
  },
  {
    key: 'kim_yeon',
    canonicalName: 'Kim Yeon',
    aliases: ['Manager Kim Yeon', 'Tridacna Vast Cold Heavenly King'],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Bright, devoted, expressive young woman with emotional depth and fierce resolve',
    geminiVoice: 'Autonoe',
    kokoroVoice: 'af_bella',
    phononVoice: 'Harper',
    pitch: 1.02,
    speed: 1.01
  },
  {
    key: 'kang_min_hee',
    canonicalName: 'Kang Min-hee',
    aliases: ['Min-hee'],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Canon: soft, quiet, lacking strength at first, later clear & steady across the battlefield',
    geminiVoice: 'Vindemiatrix',
    kokoroVoice: 'af_nicole',
    phononVoice: 'Delia',
    pitch: 1.01,
    speed: 0.97
  },
  {
    key: 'oh_hyun_seok',
    canonicalName: 'Oh Hyun-seok',
    aliases: ['Hyun-seok'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Loyal, warm, sturdy, earnest comrade with a low, grounded dependable voice',
    geminiVoice: 'Achird',
    kokoroVoice: 'am_liam',
    phononVoice: 'Micah',
    pitch: 0.97,
    speed: 1.00
  },
  {
    key: 'oh_hye_seo',
    canonicalName: 'Oh Hye-seo',
    aliases: ['Hye-seo'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Composed, practical, resilient older-sister figure with a warm steady alto',
    geminiVoice: 'Sulafat',
    kokoroVoice: 'af_sarah',
    phononVoice: 'Freya',
    pitch: 0.98,
    speed: 0.98
  },

  // === MAJOR ALLIES, MENTORS & RIVALS ===
  {
    key: 'seo_hweol',
    canonicalName: 'Seo Hweol',
    aliases: ['Young Hweol'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: warm, bright, gentle tone that feels chilling underneath; silky charming schemer',
    geminiVoice: 'Algieba',
    kokoroVoice: 'bm_fable',
    phononVoice: 'Spencer',
    pitch: 0.98,
    speed: 0.96
  },
  {
    key: 'hong_fan',
    canonicalName: 'Hong Fan',
    aliases: ['Hong Fan Gu Ju'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: low voice echoing quietly; stoic, calm, restrained, ancient-feeling retainer',
    geminiVoice: 'Schedar',
    kokoroVoice: 'bm_daniel',
    phononVoice: 'Teddy',
    pitch: 0.90,
    speed: 0.94
  },
  {
    key: 'jo_yeon',
    canonicalName: 'Jo Yeon',
    aliases: ['Mad Lord', 'Mad Lord Jo Yeon'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: thundering voice; manic, explosive, eccentric genius puppet master',
    geminiVoice: 'Fenrir',
    kokoroVoice: 'am_puck',
    phononVoice: 'Reuben',
    pitch: 1.02,
    speed: 1.08
  },
  {
    key: 'buk_hyang_hwa',
    canonicalName: 'Buk Hyang-hwa',
    aliases: ['Hyang-hwa', 'Cultivator Buk', 'Master Buk', 'Miss Buk', 'Miss Bulk'],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Canon: enthusiastic, lively, warm, devoted beloved with a bright loving voice',
    geminiVoice: 'Aoede',
    kokoroVoice: 'af_heart',
    phononVoice: 'Lottie',
    pitch: 1.04,
    speed: 1.02
  },
  {
    key: 'buk_joong_ho',
    canonicalName: 'Buk Joong-ho',
    aliases: ['Guest Elder Buk', 'Elder Buk'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Protective father of Buk Hyang-hwa; dignified, cautious clan guest elder',
    geminiVoice: 'Sadaltager',
    kokoroVoice: 'bm_george',
    phononVoice: 'Edwin',
    pitch: 0.90,
    speed: 0.95
  },
  {
    key: 'seo_ran',
    canonicalName: 'Seo Ran',
    aliases: ['Seo-ran'],
    traits: { gender: 'M', age: 'young' },
    voiceDescription: 'Young, earnest, vulnerable yet fiercely loyal; soft, slightly breathy heartfelt male voice',
    geminiVoice: 'Enceladus',
    kokoroVoice: 'am_eric',
    phononVoice: 'Toby',
    pitch: 1.04,
    speed: 1.00
  },
  {
    key: 'yuan_li',
    canonicalName: 'Yuan Li',
    aliases: ['Yu-an Li'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Canon: rough masked voice that bursts into laughter; gravelly, sinister, ancient villain',
    geminiVoice: 'Algenib',
    kokoroVoice: 'am_santa',
    phononVoice: 'Russell',
    pitch: 0.88,
    speed: 0.95
  },
  {
    key: 'cheongmun_ryeong',
    canonicalName: 'Cheongmun Ryeong',
    aliases: ['Senior Cheongmun Ryeong', 'Daoist Cheongmun'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Grave, stern, wise clan elder and mentor; measured dignified baritone',
    geminiVoice: 'Sadaltager',
    kokoroVoice: 'bm_lewis',
    phononVoice: 'Edwin',
    pitch: 0.91,
    speed: 0.93
  },
  {
    key: 'yang_su_jin',
    canonicalName: 'Yang Su-jin',
    aliases: ['Su-jin'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: echoing enigmatic voice; calm, analytical, composed scholar-cultivator',
    geminiVoice: 'Rasalgethi',
    kokoroVoice: 'bm_george',
    phononVoice: 'Preston',
    pitch: 0.94,
    speed: 0.96
  },
  {
    key: 'wol_ryeong',
    canonicalName: 'Wol Ryeong',
    aliases: ['Jin Wol-ryeong'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: nothing but ice cold; crisp, aloof, crystal-clear regal woman',
    geminiVoice: 'Erinome',
    kokoroVoice: 'bf_alice',
    phononVoice: 'Imogen',
    pitch: 0.97,
    speed: 0.97
  },
  {
    key: 'sword_spear_heavenly_lord',
    canonicalName: 'Sword Spear Heavenly Lord',
    aliases: ['Sword Spear Heavenly'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: cold, mad, fierce cutting tone; bold commanding warrior-empress voice',
    geminiVoice: 'Kore',
    kokoroVoice: 'af_kore',
    phononVoice: 'Everly',
    pitch: 0.95,
    speed: 1.03
  },
  {
    key: 'makli_hyun_ah',
    canonicalName: 'Makli Hyun-ah',
    aliases: ['Hyun-ah'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Deep, cold, weary, disciplined elder/commander tone with heavy gravity',
    geminiVoice: 'Umbriel',
    kokoroVoice: 'am_onyx',
    phononVoice: 'Easton',
    pitch: 0.87,
    speed: 0.94
  },
  {
    key: 'hyeon_mu',
    canonicalName: 'Hyeon Mu',
    aliases: ['Hyeon-mu'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: hollow, expressionless, quiet yet intense; hushed eerie ethereal voice',
    geminiVoice: 'Achernar',
    kokoroVoice: 'af_river',
    phononVoice: 'Bryony',
    pitch: 0.96,
    speed: 0.93
  },
  {
    key: 'yeon_wei',
    canonicalName: 'Yeon Wei',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: booming thunderous voice across the island; bold, forward, formidable woman',
    geminiVoice: 'Pulcherrima',
    kokoroVoice: 'af_nova',
    phononVoice: 'Maeve',
    pitch: 0.94,
    speed: 1.03
  },
  {
    key: 'baek_woon',
    canonicalName: 'Baek Woon',
    aliases: ['Sacred Master Baek Woon', 'Master Baek'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: clear voice resonating through the pavilion; poised, graceful, bright noblewoman',
    geminiVoice: 'Zephyr',
    kokoroVoice: 'bf_emma',
    phononVoice: 'Juniper',
    pitch: 1.01,
    speed: 0.99
  },
  {
    key: 'yuk_yo',
    canonicalName: 'Yuk Yo',
    aliases: ['koi demon beast'],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Resigned yet clever koi demon beast; melodic, nimble young woman voice',
    geminiVoice: 'Callirrhoe',
    kokoroVoice: 'af_jessica',
    phononVoice: 'Delia',
    pitch: 1.03,
    speed: 1.01
  },
  {
    key: 'hong_su_ryeong',
    canonicalName: 'Hong Su-ryeong',
    aliases: ['Grand Elder Hong Su-ryeong'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Fierce, quick-witted, battle-loving Grand Elder; bold confident alto',
    geminiVoice: 'Kore',
    kokoroVoice: 'af_kore',
    phononVoice: 'Everly',
    pitch: 0.95,
    speed: 1.02
  },
  {
    key: 'yeong_seung',
    canonicalName: 'Yeong Seung',
    aliases: ['Southern Polar Ritual Treasure'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Immortal Treasure of Time; echoing, ominous, cosmic transcendent resonance',
    geminiVoice: 'Charon',
    kokoroVoice: 'bm_daniel',
    phononVoice: 'Spencer',
    pitch: 0.84,
    speed: 0.90
  },
  {
    key: 'makli_hye_seo',
    canonicalName: 'Makli Hye-seo',
    aliases: ['Elder Makli Hye-seo'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Calm, perceptive librarian and Cultivation Elder; serene measured female voice',
    geminiVoice: 'Sulafat',
    kokoroVoice: 'bf_emma',
    phononVoice: 'Bryony',
    pitch: 0.97,
    speed: 0.96
  },
  {
    key: 'glass_peacock',
    canonicalName: 'Glass Peacock',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: shifts into a human woman speaking in a gentle voice; smooth, dignified, warm',
    geminiVoice: 'Callirrhoe',
    kokoroVoice: 'bf_isabella',
    phononVoice: 'Hadley',
    pitch: 0.99,
    speed: 0.97
  },
  {
    key: 'zhengli',
    canonicalName: 'Zhengli',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: bewitching, sinister, seductive whisper; silky alluring dark female voice',
    geminiVoice: 'Despina',
    kokoroVoice: 'af_nicole',
    phononVoice: 'Hadley',
    pitch: 0.93,
    speed: 0.94
  },
  {
    key: 'yu_hwa',
    canonicalName: 'Yu Hwa',
    aliases: [],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Canon: asks in a bright voice; cheerful, energetic, youthful maiden',
    geminiVoice: 'Laomedeia',
    kokoroVoice: 'af_sky',
    phononVoice: 'Zoey',
    pitch: 1.06,
    speed: 1.05
  },
  {
    key: 'ji_hwa',
    canonicalName: 'Ji Hwa',
    aliases: [],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Charming, youthful, soft-yet-playful female voice',
    geminiVoice: 'Leda',
    kokoroVoice: 'bf_lily',
    phononVoice: 'Pippa',
    pitch: 1.05,
    speed: 1.03
  },
  {
    key: 'gyu_ryeon',
    canonicalName: 'Gyu-ryeon',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Clear, composed, gentle yet stern when angered',
    geminiVoice: 'Gacrux',
    kokoroVoice: 'af_aoede',
    phononVoice: 'Elodie-Rose',
    pitch: 0.96,
    speed: 0.97
  },
  {
    key: 'heuk_sa',
    canonicalName: 'Heuk Sa',
    aliases: [],
    traits: { gender: 'M', age: 'young' },
    voiceDescription: 'Canon: his voice is so soft and kind; gentle, noble, calm young man',
    geminiVoice: 'Enceladus',
    kokoroVoice: 'am_liam',
    phononVoice: 'Teddy',
    pitch: 0.99,
    speed: 0.95
  },
  {
    key: 'ban_ta',
    canonicalName: 'Ban Ta',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: crazed eyes, booming voice transmission; manic, dramatic, booming villain',
    geminiVoice: 'Sadachbia',
    kokoroVoice: 'am_fenrir',
    phononVoice: 'Reuben',
    pitch: 1.05,
    speed: 1.07
  },
  {
    key: 'jin_byuk_ho',
    canonicalName: 'Jin Byuk-ho',
    aliases: ['Byuk-ho'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: speaks with a tone of understanding; calm, diplomatic, grounded leader',
    geminiVoice: 'Zubenelgenubi',
    kokoroVoice: 'am_eric',
    phononVoice: 'Preston',
    pitch: 0.94,
    speed: 0.98
  },
  {
    key: 'jang_ik',
    canonicalName: 'Jang Ik',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Direct, resolute, earnest warrior tone with steady intensity',
    geminiVoice: 'Iapetus',
    kokoroVoice: 'am_echo',
    phononVoice: 'Alfie',
    pitch: 0.92,
    speed: 1.02
  },
  {
    key: 'ham_jin',
    canonicalName: 'Ham Jin',
    aliases: [],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Canon: deep, exhausted, kind older cultivator; weathered warm bass',
    geminiVoice: 'Umbriel',
    kokoroVoice: 'bm_george',
    phononVoice: 'Hugh',
    pitch: 0.89,
    speed: 0.93
  },
  {
    key: 'song_jin',
    canonicalName: 'Song Jin',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Serious, driven, slightly manic martial-cultivation voice',
    geminiVoice: 'Puck',
    kokoroVoice: 'am_puck',
    phononVoice: 'Trevor',
    pitch: 0.96,
    speed: 1.04
  },
  {
    key: 'gwak_am',
    canonicalName: 'Gwak Am',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Clear, piercing, calm, incisive voice of a sharp observer',
    geminiVoice: 'Rasalgethi',
    kokoroVoice: 'bm_daniel',
    phononVoice: 'Miles',
    pitch: 0.97,
    speed: 1.01
  },
  {
    key: 'hon_won',
    canonicalName: 'Hon Won',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Stern, cold, proud authoritative male voice',
    geminiVoice: 'Orus',
    kokoroVoice: 'am_onyx',
    phononVoice: 'Spencer',
    pitch: 0.91,
    speed: 0.98
  },
  {
    key: 'azure_tiger_saint',
    canonicalName: 'Azure Tiger Saint',
    aliases: ['Azure Tiger'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Majestic, thunderous, ancient saintly beast lord; deep resonant rumble',
    geminiVoice: 'Algenib',
    kokoroVoice: 'am_fenrir',
    phononVoice: 'Russell',
    pitch: 0.84,
    speed: 0.92
  },
  {
    key: 'golden_shaking_bird',
    canonicalName: 'Golden Shaking Bird',
    aliases: ['Gold Shaking Bird'],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Trembling, bright, high-strung yet powerful divine bird sovereign',
    geminiVoice: 'Zephyr',
    kokoroVoice: 'af_jessica',
    phononVoice: 'Pippa',
    pitch: 1.05,
    speed: 1.06
  },
  {
    key: 'vast_cold',
    canonicalName: 'Vast Cold Heavenly Lord',
    aliases: ['Vast Cold'],
    traits: { gender: 'F', age: 'elder' },
    voiceDescription: 'Ancient, glacial, awe-inspiring celestial empress; deep icy calm',
    geminiVoice: 'Gacrux',
    kokoroVoice: 'bf_alice',
    phononVoice: 'Maeve',
    pitch: 0.89,
    speed: 0.91
  },
  {
    key: 'blood_yin',
    canonicalName: 'Blood Yin',
    aliases: ['Blood Yin Realm Lord'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Canon: grand and majestic voice spreading across the universe; booming deep sovereign',
    geminiVoice: 'Charon',
    kokoroVoice: 'am_adam',
    phononVoice: 'Reuben',
    pitch: 0.85,
    speed: 0.92
  },
  {
    key: 'future_king',
    canonicalName: 'Future King',
    aliases: [],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Canon: jade voice engraving through reality; serene, resonant, transcendent male',
    geminiVoice: 'Algieba',
    kokoroVoice: 'bm_lewis',
    phononVoice: 'Edwin',
    pitch: 0.92,
    speed: 0.91
  },
  {
    key: 'underworld',
    canonicalName: 'Underworld',
    aliases: ['Underworld Deity'],
    traits: { gender: 'F', age: 'elder' },
    voiceDescription: 'Canon: cold voice pulling him back; ancient, icy, resonant female sovereign',
    geminiVoice: 'Erinome',
    kokoroVoice: 'af_river',
    phononVoice: 'Imogen',
    pitch: 0.90,
    speed: 0.92
  },
  {
    key: 'ahn_geum',
    canonicalName: 'Ahn Geum',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: cold, heavy, serious dismissive voice; sharp no-nonsense authority',
    geminiVoice: 'Kore',
    kokoroVoice: 'af_alloy',
    phononVoice: 'Everly',
    pitch: 0.93,
    speed: 0.97
  },
  {
    key: 'yeo_hwi',
    canonicalName: 'Yeo Hwi',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: refined, deep, restrained voice with subtle tension',
    geminiVoice: 'Despina',
    kokoroVoice: 'bf_isabella',
    phononVoice: 'Freya',
    pitch: 0.96,
    speed: 0.95
  },
  {
    key: 'ha_eun',
    canonicalName: 'Ha-eun',
    aliases: ['Wol Ha-eun'],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Canon: muttered in a voice barely above a whisper; shy, gentle, soft young woman',
    geminiVoice: 'Achernar',
    kokoroVoice: 'af_sky',
    phononVoice: 'Elodie-Rose',
    pitch: 1.04,
    speed: 0.96
  },
  {
    key: 'wol_ah',
    canonicalName: 'Wol Ah',
    aliases: [],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Kind, bright, sharp young girl with lively spirit',
    geminiVoice: 'Laomedeia',
    kokoroVoice: 'bf_lily',
    phononVoice: 'Zoey',
    pitch: 1.08,
    speed: 1.04
  },
  {
    key: 'gyu_baek',
    canonicalName: 'Gyu-baek',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Cold, expressionless, calm restrained female tone',
    geminiVoice: 'Erinome',
    kokoroVoice: 'af_kore',
    phononVoice: 'Imogen',
    pitch: 1.00,
    speed: 0.95
  },
  {
    key: 'yuk_rin',
    canonicalName: 'Yuk Rin',
    aliases: [],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Ancient, cold, unsettling veteran male voice',
    geminiVoice: 'Sadaltager',
    kokoroVoice: 'bm_george',
    phononVoice: 'Edwin',
    pitch: 0.87,
    speed: 0.94
  },
  {
    key: 'cheongmun_jung_jin',
    canonicalName: 'Cheongmun Jung-jin',
    aliases: ['Jung-jin'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Canon: serious, solemn old elder; steady deep traditional voice',
    geminiVoice: 'Alnilam',
    kokoroVoice: 'am_santa',
    phononVoice: 'Hugh',
    pitch: 0.88,
    speed: 0.92
  },
  {
    key: 'makli_hweol',
    canonicalName: 'Makli Hweol',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Deep, ancient, mocking, serious male voice',
    geminiVoice: 'Algieba',
    kokoroVoice: 'am_onyx',
    phononVoice: 'Spencer',
    pitch: 0.89,
    speed: 0.95
  },
  {
    key: 'makli_cheon_sa',
    canonicalName: 'Makli Cheon-sa',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: cold, deep, clear female voice with calm command',
    geminiVoice: 'Gacrux',
    kokoroVoice: 'bf_emma',
    phononVoice: 'Maeve',
    pitch: 0.94,
    speed: 0.98
  },
  {
    key: 'bong_hwa',
    canonicalName: 'Bong Hwa',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: clear voice ringing out like golden flames; radiant confident female',
    geminiVoice: 'Autonoe',
    kokoroVoice: 'af_bella',
    phononVoice: 'Harper',
    pitch: 1.00,
    speed: 1.02
  },
  {
    key: 'bong_myeong',
    canonicalName: 'Bong Myeong',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Cold, calm, understated female voice',
    geminiVoice: 'Callirrhoe',
    kokoroVoice: 'af_aoede',
    phononVoice: 'Delia',
    pitch: 0.96,
    speed: 0.97
  },
  {
    key: 'ho_woon',
    canonicalName: 'Ho Woon',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: ice-cold intent in voice; crisp, calm, chilling male tone',
    geminiVoice: 'Schedar',
    kokoroVoice: 'bm_daniel',
    phononVoice: 'Miles',
    pitch: 0.93,
    speed: 0.96
  },
  {
    key: 'do_gon',
    canonicalName: 'Do Gon',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Quiet, cold, tense lower male voice',
    geminiVoice: 'Zubenelgenubi',
    kokoroVoice: 'am_adam',
    phononVoice: 'Easton',
    pitch: 0.92,
    speed: 0.95
  },
  {
    key: 'jin_ma_yeol',
    canonicalName: 'Jin Ma-yeol',
    aliases: ['Ma-yeol'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Canon: dragon roar domain; powerful, commanding deep elder',
    geminiVoice: 'Algenib',
    kokoroVoice: 'am_fenrir',
    phononVoice: 'Russell',
    pitch: 0.86,
    speed: 0.96
  },
  {
    key: 'jin_so_hae',
    canonicalName: 'Jin So-hae',
    aliases: ['So-hae'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Quiet, sharp, whispering strategist male voice',
    geminiVoice: 'Rasalgethi',
    kokoroVoice: 'am_echo',
    phononVoice: 'Teddy',
    pitch: 0.95,
    speed: 0.97
  },
  {
    key: 'jin_jin_chan',
    canonicalName: 'Jin Jin-chan',
    aliases: [],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Canon: trembling murmur; aged anxious scholar-elder',
    geminiVoice: 'Sadaltager',
    kokoroVoice: 'bm_lewis',
    phononVoice: 'Edwin',
    pitch: 0.98,
    speed: 0.94
  },
  {
    key: 'man_ho',
    canonicalName: 'Man-ho',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: shouted in a booming voice; fierce gruff martial senior',
    geminiVoice: 'Fenrir',
    kokoroVoice: 'am_fenrir',
    phononVoice: 'Reuben',
    pitch: 0.90,
    speed: 1.03
  },
  {
    key: 'seo_gyeong',
    canonicalName: 'Seo Gyeong',
    aliases: [],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Canon: youthful, cold, trembling young speaker',
    geminiVoice: 'Leda',
    kokoroVoice: 'af_jessica',
    phononVoice: 'Juniper',
    pitch: 1.03,
    speed: 0.99
  },
  {
    key: 'kim_hae_sol',
    canonicalName: 'Kim Hae-sol',
    aliases: ['Hae-sol'],
    traits: { gender: 'M', age: 'young' },
    voiceDescription: 'Canon: clear, soft, kind young man voice',
    geminiVoice: 'Achird',
    kokoroVoice: 'am_liam',
    phononVoice: 'Micah',
    pitch: 1.03,
    speed: 1.00
  },
  {
    key: 'kim_runi',
    canonicalName: 'Kim Runi',
    aliases: [],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Canon: calm voice with a subtle sinister edge',
    geminiVoice: 'Algieba',
    kokoroVoice: 'am_onyx',
    phononVoice: 'Spencer',
    pitch: 0.94,
    speed: 0.97
  },
  {
    key: 'lee_seo_ah',
    canonicalName: 'Lee Seo-ah',
    aliases: ['Seo-ah'],
    traits: { gender: 'F', age: 'young' },
    voiceDescription: 'Cheerful yet hollow/trembling young woman',
    geminiVoice: 'Vindemiatrix',
    kokoroVoice: 'af_nova',
    phononVoice: 'Lottie',
    pitch: 1.04,
    speed: 1.01
  },
  {
    key: 'silver_basket',
    canonicalName: 'Silver Basket',
    aliases: ['Silver Basket Heavenly Lord'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Cold, heavy, bright metallic presence',
    geminiVoice: 'Orus',
    kokoroVoice: 'am_adam',
    phononVoice: 'Miles',
    pitch: 0.92,
    speed: 0.97
  },
  {
    key: 'yu_oh',
    canonicalName: 'Yu Oh',
    aliases: [],
    traits: { gender: 'F', age: 'child' },
    voiceDescription: 'Clear, eerie, childlike delicate female voice',
    geminiVoice: 'Leda',
    kokoroVoice: 'af_sky',
    phononVoice: 'Zoey',
    pitch: 1.11,
    speed: 0.99
  },
  {
    key: 'baek_geom',
    canonicalName: 'Baek Geom',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Fierce, harsh yet kind sharp swordswoman',
    geminiVoice: 'Pulcherrima',
    kokoroVoice: 'af_kore',
    phononVoice: 'Everly',
    pitch: 0.97,
    speed: 1.04
  },
  {
    key: 'tae_yeol_jeon',
    canonicalName: 'Tae Yeol-jeon',
    aliases: [],
    traits: { gender: 'F', age: 'adult' },
    voiceDescription: 'Canon: clear, confident authoritative voice',
    geminiVoice: 'Aoede',
    kokoroVoice: 'bf_emma',
    phononVoice: 'Harper',
    pitch: 0.98,
    speed: 1.00
  },

  // === BEASTS, SPIRITS & BRACKET-BOX ENTITIES ===
  {
    key: 'three_tailed_fox',
    canonicalName: 'Three-Tailed Fox',
    aliases: ['monstrous fox', 'giant fox', 'owner of the forest', 'the fox'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Towering monstrous spirit fox; rough, deep, gravelly, menacing beast rumble',
    geminiVoice: 'Algenib',
    kokoroVoice: 'am_santa',
    phononVoice: 'Russell',
    pitch: 0.80,
    speed: 0.90,
    isGeneric: true
  },
  {
    key: 'red_scaled_snake',
    canonicalName: 'Red-Scaled Snake',
    aliases: ['two-headed red-scaled snake', 'two-headed snake', 'giant snake', 'the snake'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Giant two-headed red-scaled serpent; cold, raspy, sibilant, sly low tone',
    geminiVoice: 'Schedar',
    kokoroVoice: 'bm_lewis',
    phononVoice: 'Edwin',
    pitch: 0.85,
    speed: 0.92,
    isGeneric: true
  },
  {
    key: 'hunchbacked_old_man',
    canonicalName: 'Hunchbacked Old Man',
    aliases: ['old man with a hunchback', 'hunchbacked elder'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Sinister ancient puppet-master elder; raspy, cackling, hoarse menacing voice',
    geminiVoice: 'Algenib',
    kokoroVoice: 'am_santa',
    phononVoice: 'Reuben',
    pitch: 0.86,
    speed: 0.94,
    isGeneric: true
  },
  {
    key: 'black_dragon',
    canonicalName: 'Black Dragon',
    aliases: ['Sea Dragon', 'Dragon King', 'the dragon'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Ancient colossal dragon; booming, guttural, awe-inspiring deep rumble',
    geminiVoice: 'Charon',
    kokoroVoice: 'am_fenrir',
    phononVoice: 'Reuben',
    pitch: 0.78,
    speed: 0.88,
    isGeneric: true
  },
  {
    key: 'great_mountain',
    canonicalName: 'Great Mountain',
    aliases: ['Great Mountain Supreme Deity', 'mountain lord'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Primordial mountain sovereign; vast, tectonic, slow grinding bass',
    geminiVoice: 'Umbriel',
    kokoroVoice: 'am_onyx',
    phononVoice: 'Russell',
    pitch: 0.79,
    speed: 0.89,
    isGeneric: true
  },
  {
    key: 'nether_crossing_ship',
    canonicalName: 'Nether Crossing Ship',
    aliases: ['ghost ship', 'the ship'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Haunted ancient vessel; hollow, echoing, metallic resonant voice',
    geminiVoice: 'Rasalgethi',
    kokoroVoice: 'bm_george',
    phononVoice: 'Edwin',
    pitch: 0.84,
    speed: 0.90,
    isGeneric: true
  },
  {
    key: 'ghost_spirit',
    canonicalName: 'Ghost / Spirit',
    aliases: ['resentful spirit', 'evil spirit', 'wraith', 'the ghost'],
    traits: { gender: 'U', age: 'adult' },
    voiceDescription: 'Eerie, haunting, hollow spectral voice whispering from beyond',
    geminiVoice: 'Enceladus',
    kokoroVoice: 'af_river',
    phononVoice: 'Bryony',
    pitch: 0.92,
    speed: 0.91,
    isGeneric: true
  },
  {
    key: 'heavenly_venerable',
    canonicalName: 'Heavenly Venerable',
    aliases: ['Supreme Deity', 'Governing Immortal', 'True Immortal'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Transcendent celestial authority; resonant, stern, cosmic sovereign tone',
    geminiVoice: 'Orus',
    kokoroVoice: 'bm_daniel',
    phononVoice: 'Spencer',
    pitch: 0.87,
    speed: 0.92,
    isGeneric: true
  },
  {
    key: 'demon_beast',
    canonicalName: 'Demon Beast',
    aliases: ['immortal beast', 'demonic beast', 'spirit beast', 'the beast', 'the monster'],
    traits: { gender: 'M', age: 'adult' },
    voiceDescription: 'Fierce monstrous beast; rough, gravelly, snarling primal voice',
    geminiVoice: 'Fenrir',
    kokoroVoice: 'am_fenrir',
    phononVoice: 'Trevor',
    pitch: 0.82,
    speed: 0.92,
    isGeneric: true
  },
  {
    key: 'devil_fiend',
    canonicalName: 'Devil / Fiend',
    aliases: ['the devil', 'the demon'],
    traits: { gender: 'M', age: 'elder' },
    voiceDescription: 'Dark sinister fiend; deep, raspy, mocking demonic tone',
    geminiVoice: 'Algieba',
    kokoroVoice: 'am_onyx',
    phononVoice: 'Reuben',
    pitch: 0.85,
    speed: 0.94,
    isGeneric: true
  }
];

function decodeEntities(str) {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;/g, '’')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rdquo;/g, '”')
    .replace(/&ldquo;/g, '“')
    .replace(/&hellip;/g, '…')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseOpf(opfXml) {
  const titleMatch = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
  const authorMatch = opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/<[^>]+>/g, '').trim()) : 'Untitled';
  const author = authorMatch ? decodeEntities(authorMatch[1].replace(/<[^>]+>/g, '').trim()) : 'Unknown';

  const manifest = new Map();
  for (const m of opfXml.matchAll(/<item\b([^>]+?)\/?\s*>/gi)) {
    const id = m[1].match(/\bid="([^"]+)"/i)?.[1] || m[1].match(/\bid='([^']+)'/i)?.[1];
    const href = m[1].match(/\bhref="([^"]+)"/i)?.[1] || m[1].match(/\bhref='([^']+)'/i)?.[1];
    if (id && href) manifest.set(id, decodeURIComponent(href));
  }

  const spine = [];
  const spineBlock = opfXml.match(/<spine\b[^>]*>([\s\S]*?)<\/spine>/i)?.[1] || '';
  for (const m of spineBlock.matchAll(/<itemref\b([^>]+?)\/?\s*>/gi)) {
    const idref = m[1].match(/\bidref="([^"]+)"/i)?.[1] || m[1].match(/\bidref='([^']+)'/i)?.[1];
    if (idref && manifest.has(idref)) spine.push(manifest.get(idref));
  }
  return { title, author, spine };
}

function extractBlocks(xhtml, italicClasses) {
  const bodyMatch = xhtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let body = bodyMatch ? bodyMatch[1] : xhtml;
  body = body.replace(/<(script|style|link|meta|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  body = body.replace(/<aside\b[^>]*id="(?:fn|note|footnote|endnote)[^"]*"[^>]*>[\s\S]*?<\/aside>/gi, '');

  const blocks = [];
  const blockRe = /<(h[1-4]|p|li|blockquote|hr)\b([^>]*)>([\s\S]*?)<\/\1>|<hr\b[^>]*\/?>/gi;
  let m;
  let blockIndex = 0;
  let gapBeforeNext = false;
  while ((m = blockRe.exec(body)) !== null) {
    const full = m[0];
    const tag = (m[1] || 'hr').toLowerCase();
    const attrs = m[2] || '';
    const inner = m[3] || '';
    if (tag === 'hr' || full.toLowerCase().startsWith('<hr')) {
      blocks.push({ blockIndex: blockIndex++, type: 'hr', text: '', gapBefore: true });
      gapBeforeNext = true;
      continue;
    }
    const text = stripTags(inner);
    // Empty <p></p> / <p>&nbsp;</p> or separator lines (*** / --- / ◇) signal real POV / scene breaks in RToC!
    if (!text) {
      gapBeforeNext = true;
      continue;
    }
    const isSeparatorText =
      /separator/i.test(attrs) || /^(\*{2,}|[-–—]{2,}|~{2,}|#{2,}|◇+|◆+|◈+|○+|●+|※+|\.{3,}|…+)$/.test(text);
    if (isSeparatorText) {
      gapBeforeNext = true;
      blocks.push({ blockIndex: blockIndex++, type: 'paragraph', text, isPureItalic: false, isSeparator: true, gapBefore: true });
      continue;
    }
    if (/^h[1-4]$/.test(tag)) {
      blocks.push({ blockIndex: blockIndex++, type: 'heading', text, gapBefore: gapBeforeNext });
      gapBeforeNext = false;
      continue;
    }
    if (tag === 'blockquote') {
      blocks.push({ blockIndex: blockIndex++, type: 'blockquote', text, gapBefore: gapBeforeNext });
      gapBeforeNext = false;
      continue;
    }
    const trimmedInner = inner.trim();
    const pureEm = /^<(em|i)>[\s\S]*<\/\1>$/i.test(trimmedInner);
    const spanClass = trimmedInner.match(/^<span\s+class="([^"]+)"[^>]*>[\s\S]*<\/span>$/i)?.[1];
    const pureItalicClass = spanClass ? spanClass.split(/\s+/).some((cls) => italicClasses.has(cls)) : false;
    blocks.push({
      blockIndex: blockIndex++,
      type: 'paragraph',
      text,
      isPureItalic: (pureEm || pureItalicClass) && !/[“"]/.test(text),
      gapBefore: gapBeforeNext
    });
    gapBeforeNext = false;
  }
  return blocks;
}

function isTrueSystemBox(text) {
  if (!/^\[.+\]$/.test(text)) return false;
  const inner = text.slice(1, -1).trim();
  if (!inner) return true;
  // Explicit status / UI / system announcements
  if (/^(?:system|notice|warning|alert|status|notification|quest|skill|technique|realm|title|rank|reward|penalty|hp|mp|qi|level|lv\.|stats?|error|tip)\b\s*[:\-–—]/i.test(inner)) {
    return true;
  }
  // Short non-sentence labels/titles (e.g. [Heavenly Being], [Core Formation]) stay System;
  // full sentences spoken by beasts, cultivators, ghosts, or deities are real dialogue!
  return inner.length <= 35 && !/[.!?…]/.test(inner);
}

function blocksToSegments(blocks) {
  const segments = [];
  let speakIdx = 0;
  for (const blk of blocks) {
    if (blk.type === 'image' || blk.type === 'hr') continue;
    const text = blk.text || '';
    if (!text) continue;
    const gapBefore = !!blk.gapBefore;
    const isHeading = blk.type === 'heading';
    if (isHeading) {
      segments.push({ blockIndex: blk.blockIndex, speakIndex: null, text, isDialogue: false, isHeading: true, gapBefore, speakerId: 'N', mode: 'd' });
      continue;
    }
    if (/^\[.+\]$/.test(text)) {
      speakIdx += 1;
      const isSys = isTrueSystemBox(text);
      segments.push({
        blockIndex: blk.blockIndex,
        speakIndex: speakIdx,
        text,
        isDialogue: true,
        isBracketSpeech: !isSys,
        gapBefore,
        speakerId: isSys ? 'SYS' : 'N',
        mode: 'd'
      });
      continue;
    }
    if (blk.isPureItalic) {
      speakIdx += 1;
      segments.push({ blockIndex: blk.blockIndex, speakIndex: speakIdx, text, isDialogue: true, gapBefore, speakerId: 'N', mode: 't' });
      continue;
    }
    const quoteRegex = /([“"][^”"]+[”"])/g;
    let last = 0;
    let match;
    let found = false;
    let firstInBlk = true;
    while ((match = quoteRegex.exec(text)) !== null) {
      found = true;
      const before = text.slice(last, match.index).trim();
      if (before) {
        segments.push({ blockIndex: blk.blockIndex, speakIndex: null, text: before, isDialogue: false, gapBefore: firstInBlk && gapBefore, speakerId: 'N', mode: 'd' });
        firstInBlk = false;
      }
      speakIdx += 1;
      segments.push({ blockIndex: blk.blockIndex, speakIndex: speakIdx, text: match[1].trim(), isDialogue: true, gapBefore: firstInBlk && gapBefore, speakerId: 'N', mode: 'd' });
      firstInBlk = false;
      last = quoteRegex.lastIndex;
    }
    const after = text.slice(last).trim();
    if (after) segments.push({ blockIndex: blk.blockIndex, speakIndex: null, text: after, isDialogue: false, gapBefore: firstInBlk && gapBefore, speakerId: 'N', mode: 'd' });
    else if (!found) segments.push({ blockIndex: blk.blockIndex, speakIndex: null, text, isDialogue: false, gapBefore, isSeparator: !!blk.isSeparator, speakerId: 'N', mode: 'd' });
  }
  return segments;
}

const epubPath = process.argv[2];
if (!epubPath) {
  console.error('Usage: node scripts/process-epub.mjs <path-to-epub>');
  process.exit(1);
}

// Build fast regex lookup for all canonical names & aliases (longest first)
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const aliasPatterns = [];
for (let idx = 0; idx < RTOC_CAST.length; idx++) {
  const c = RTOC_CAST[idx];
  const terms = [c.canonicalName, ...(c.aliases || [])].filter((t) => t && t.length >= 3);
  for (const term of terms) {
    aliasPatterns.push({
      charIdx: idx,
      key: c.key,
      gender: c.traits.gender,
      isGeneric: !!c.isGeneric,
      term,
      len: term.length,
      re: new RegExp(`(?<![A-Za-z])${escapeRe(term)}(?![A-Za-z])`, 'i')
    });
  }
}
aliasPatterns.sort((a, b) => b.len - a.len);

const speechVerbRe = /\b(said|asked|replied|answered|muttered|murmured|whispered|shouted|yelled|roared|growled|laughed|chuckled|giggled|cackled|sighed|warned|interrupted|scoffed|snorted|grunted|called|cried|sneered|teased|mused|snarled|breathed|demanded|smiled|frowned|spoke|continued|added|declared|exclaimed|bellowed|hissed|sang|chanted|remarked|commented|groaned|sobbed|wept|gasped|blurted|stammered|spat|snapped|barked|boomed|echoed|resounded|greeted)\b/i;
const whisperRe = /\b(whispered|murmured|softly|quietly|breathed|barely above a whisper|muttered)\b/i;
const shoutRe = /\b(shouted|yelled|roared|snarled|boomed|cried|bellowed|screamed|thundered)\b/i;
const thoughtRe = /\b(thought|inwardly|mentally|voice transmission|telepathically)\b/i;

const buf = fs.readFileSync(epubPath);
const reader = new zip.ZipReader(new zip.Uint8ArrayReader(new Uint8Array(buf)));
const entries = await reader.getEntries();
const entryMap = new Map(entries.map((e) => [e.filename, e]));
const readText = async (p) => {
  const e = entryMap.get(p);
  return e && !e.directory ? await e.getData(new zip.TextWriter()) : null;
};

const containerXml = await readText('META-INF/container.xml');
const opfPath = containerXml.match(/full-path="([^"]+)"/i)?.[1] || 'OEBPS/content.opf';
const opfDir = path.posix.dirname(opfPath);
const opfXml = await readText(opfPath);
const { title, author, spine } = parseOpf(opfXml);

const italicClasses = new Set();
for (const [name] of entryMap) {
  if (/\.css$/i.test(name)) {
    const css = (await readText(name)) || '';
    for (const rm of css.matchAll(/\.([a-zA-Z0-9_-]+)\s*\{[^}]*font-style\s*:\s*italic/gi)) {
      italicClasses.add(rm[1]);
    }
  }
}

const lineCounts = new Array(RTOC_CAST.length).fill(0);
const lastSeen = new Array(RTOC_CAST.length).fill(-1);
const firstSeen = new Array(RTOC_CAST.length).fill(-1);
const seoIdx = RTOC_CAST.findIndex((c) => c.key === 'seo_eun_hyun');

// Compact speaker keys array: index 0 = 'N', 1 = 'SYS', 2.. = RTOC_CAST[i].key
const speakerKeys = ['N', 'SYS', ...RTOC_CAST.map((c) => c.key)];
const chapterScriptsCompact = {};
const chapterNarrationRle = {}; // Run-length encoded [keyIdx, count][] over non-dialogue segments (routes 1st-person Seo vs 3rd-person Narrator!)
const chapterEnvironments = {}; // Ambient soundscape per chapter (zero copyrighted text!)

const ENV_PATTERNS = [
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

function classifyChapterEnvironment(blocks) {
  const prose = blocks.filter((b) => b.type === 'paragraph').map((b) => b.text).join(' ');
  if (prose.length < 100) return 'none';
  let best = 'none';
  let bestScore = 2.8;
  for (const ep of ENV_PATTERNS) {
    const matches = prose.match(ep.re);
    if (!matches) continue;
    const score = matches.length * ep.weight;
    if (score > bestScore) {
      bestScore = score;
      best = ep.id;
    }
  }
  return best;
}

// First-person vs Third-person POV detectors for RToC narration routing
const firstPersonPronounRe = /\b(I|I['’]m|I['’]ve|I['’]d|I['’]ll|my|myself|mine)\b/;
const seo3pNameRe = /\b(?:Seo Eun-hyun|Deputy Manager Seo|General Seo)\b/;
const isStoryFile = (rel) => /(prologue|chapter_\d+|afterstory|side_story)/i.test(rel);

function classifyNarrationPov(segs, rel) {
  // Non-story pages (cover, foreword, TOC, author Q&A, notes) always stay 3rd-person Narrator ('N')
  const nonDlgIndices = [];
  for (let i = 0; i < segs.length; i++) {
    if (!segs[i].isDialogue) nonDlgIndices.push(i);
  }
  if (!nonDlgIndices.length) return { rle: [], seoLines: 0, thirdLines: 0, scenes: 0 };
  if (!isStoryFile(rel) || seoIdx < 0) {
    return { rle: [[0, nonDlgIndices.length]], seoLines: 0, thirdLines: nonDlgIndices.length, scenes: 1 };
  }

  // Group non-dialogue segments into scenes separated by blank <p></p>, <hr>, or *** separator lines
  const scenes = [];
  let cur = [];
  for (const si of nonDlgIndices) {
    const seg = segs[si];
    if (seg.gapBefore && cur.length > 0) {
      scenes.push(cur);
      cur = [];
    }
    cur.push(si);
  }
  if (cur.length > 0) scenes.push(cur);

  // Classify each scene: 1st-person (Seo Eun-hyun) vs 3rd-person (Narrator 'N')
  const perNonDlgKey = new Array(nonDlgIndices.length).fill(0);
  const posBySegIdx = new Map();
  nonDlgIndices.forEach((si, pos) => posBySegIdx.set(si, pos));

  const seoKeyIdx = seoIdx + 2;
  let seoLines = 0;
  let thirdLines = 0;
  let lastSceneWasSeo = true;

  for (const scene of scenes) {
    const proseSegs = scene.filter((si) => !segs[si].isHeading && !segs[si].isSeparator);
    let iHits = 0;
    let seo3pHits = 0;
    let otherNameHits = 0;

    for (const si of proseSegs) {
      const t = segs[si].text;
      if (firstPersonPronounRe.test(t)) iHits++;
      if (seo3pNameRe.test(t)) seo3pHits++;
      if (/\b(?:Cheongmun|Jeon Myeong-hoon|Kim Young-hoon|Kim Yeon|Kang Min-hee|Oh Hye-seo|Oh Hyun-seok|Seo Hweol|Seo Ran|Hong Fan|Makli|Yuan Li|Buk Hyang-hwa|Wol Ryeong|Hyeon Mu|Jo Yeon|Mad Lord)\b/.test(t)) {
        otherNameHits++;
      }
    }

    // Clear 1st-person scene: contains "I/my/myself" narration AND isn't dominated by 3rd-person "Seo Eun-hyun"
    let sceneIsSeo = false;
    if (proseSegs.length === 0) {
      sceneIsSeo = false; // Pure heading / separator stays Narrator
    } else if (iHits > 0 && (seo3pHits === 0 || iHits >= seo3pHits * 1.5)) {
      sceneIsSeo = true;
    } else if (seo3pHits > 0 && iHits === 0) {
      sceneIsSeo = false;
    } else if (proseSegs.length <= 2 && iHits === 0 && seo3pHits === 0 && otherNameHits === 0) {
      // Very short bridge line ("The next morning.", "50 years.") inherits prior scene POV
      sceneIsSeo = lastSceneWasSeo;
    } else if (iHits === 0 && proseSegs.length >= 3) {
      // Sustained scene with zero "I/my/myself" => 3rd-person narrator!
      sceneIsSeo = false;
    } else {
      sceneIsSeo = iHits > seo3pHits;
    }

    // Inside very long scenes without an explicit blank gap, check if POV flips mid-scene
    if (proseSegs.length >= 10 && iHits > 0 && seo3pHits >= 2) {
      let rollingSeo = sceneIsSeo;
      for (let k = 0; k < scene.length; k++) {
        const si = scene[k];
        const seg = segs[si];
        if (seg.isHeading || seg.isSeparator) {
          perNonDlgKey[posBySegIdx.get(si)] = 0;
          continue;
        }
        // Look at 5-paragraph window centered here
        const winStart = Math.max(0, k - 2);
        const winEnd = Math.min(scene.length - 1, k + 2);
        let wi = 0, ws = 0;
        for (let j = winStart; j <= winEnd; j++) {
          const wt = segs[scene[j]].text;
          if (firstPersonPronounRe.test(wt)) wi++;
          if (seo3pNameRe.test(wt)) ws++;
        }
        if (wi >= 2 && ws === 0) rollingSeo = true;
        else if (ws >= 1 && wi === 0) rollingSeo = false;
        const key = rollingSeo ? seoKeyIdx : 0;
        perNonDlgKey[posBySegIdx.get(si)] = key;
        if (key === seoKeyIdx) seoLines++;
        else thirdLines++;
      }
      lastSceneWasSeo = rollingSeo;
    } else {
      lastSceneWasSeo = sceneIsSeo;
      for (const si of scene) {
        const seg = segs[si];
        const key = seg.isHeading || seg.isSeparator ? 0 : sceneIsSeo ? seoKeyIdx : 0;
        perNonDlgKey[posBySegIdx.get(si)] = key;
        if (key === seoKeyIdx) seoLines++;
        else thirdLines++;
      }
    }
  }

  // Run-length encode perNonDlgKey
  const rle = [];
  for (const key of perNonDlgKey) {
    if (rle.length > 0 && rle[rle.length - 1][0] === key) rle[rle.length - 1][1]++;
    else rle.push([key, 1]);
  }
  return { rle, seoLines, thirdLines, scenes: scenes.length };
}

let totalSpeakSegs = 0;
let attributedNamed = 0;
let attributedThought = 0;
let attributedSys = 0;
let totalSeoNarr = 0;
let totalThirdNarr = 0;

const findMentionedChar = (ctx, excludedCharIdx = -1, excludeObjects = false, allowGeneric = false) => {
  if (!ctx) return -1;
  // Find all matching names with position; skip excluded addressee and indirect objects ("at X's", "to X", "toward X")
  const matches = [];
  const rejectedSpans = [];
  const overlapsRejected = (start, end) => rejectedSpans.some(([rs, re]) => start < re && end > rs);
  for (const p of aliasPatterns) {
    if (p.isGeneric && !allowGeneric) continue;
    const m = p.re.exec(ctx);
    if (!m) continue;
    const pos = m.index;
    const end = pos + m[0].length;
    if (overlapsRejected(pos, end)) continue;
    const before = ctx.slice(Math.max(0, pos - 16), pos).toLowerCase();
    const after = ctx.slice(end, end + 18).toLowerCase();
    if (excludeObjects) {
      if (/\b(?:at|to|toward|towards|from|against|with|before|after|by|of|for|approached|addressed|faced|confronted|watched|eyed|grabbed|lifted|held|kicked|hit|struck|bit|swallowed|ignored|noticed|followed|towards|onto|into)\s+(?:the\s+|manager\s+|director\s+|senior\s+|junior\s+|elder\s+|section\s+chief\s+|deputy\s+manager\s+)?$/i.test(before)) {
        rejectedSpans.push([pos, end]);
        continue;
      }
      if (/^['’]s\s+(?:shouting|shout|yelling|scream|voice|words?|question|tone|laughter|laugh|gaze|eyes?|face|attack|sword|palm|hand|aura|anger|rage)\b/.test(after)) {
        // Only treat "<Name>'s voice/words" as speaker when it is the subject ("X's voice echoes"), not after "at X's shouting"
        if (/^(?:['’]s\s+(?:voice|words?|tone))/.test(after) && !/\b(?:at|to|hearing|heard|from)\s+/.test(before)) {
          if (p.charIdx !== excludedCharIdx) {
            matches.push({ charIdx: p.charIdx, score: 100 - pos - (p.isGeneric ? 35 : 0) });
          }
          continue;
        }
        rejectedSpans.push([pos, end]);
        continue;
      }
    }
    if (p.charIdx === excludedCharIdx) continue;
    const isSubjectStart = pos <= 2 ? 40 : 0;
    const isVoiceOwner = /^['’]s\s+(?:voice|tone|words?|murmur|whisper|roar|laugh)/.test(after) ? 50 : 0;
    const hasVerbAfter = new RegExp(`^\\s+(?:[^.!?]{0,24})?${speechVerbRe.source}`, 'i').test(after) ? 35 : 0;
    const genericPenalty = p.isGeneric ? 35 : 0;
    matches.push({ charIdx: p.charIdx, score: isSubjectStart + isVoiceOwner + hasVerbAfter + (10 - Math.min(10, pos / 15)) - genericPenalty });
  }
  if (!matches.length) return -1;
  matches.sort((a, b) => b.score - a.score);
  return matches[0].charIdx;
};

// Detect if a quote is directly addressing a character ("Hey, Deputy Manager Seo", "Section Chief Jeon...", "Seo Eun-hyun, you...")
const detectAddressee = (quoteText) => {
  const inner = quoteText.replace(/^[“"]+|[”"]+$/g, '').trim();
  const sample = inner.slice(0, 96);
  // Check first vocative mention (skip if talking ABOUT someone in 3rd person: "Daoist Seo will", "is Kim Young-hoon")
  const hits = [];
  for (const p of aliasPatterns) {
    if (p.isGeneric) continue;
    const m = p.re.exec(sample);
    if (!m) continue;
    const before = sample.slice(0, m.index).toLowerCase();
    const after = sample.slice(m.index + m[0].length, m.index + m[0].length + 22);
    // Direct address at start of quote
    if (m.index === 0 && /^(?:[,!?.…—\s]|$|\s+you\b|\s+is\b|\s+isn|\s+was\b|\s+have\b|\s+has\b|\s+will\b|\s+here\b)/i.test(after)) {
      hits.push({ charIdx: p.charIdx, pos: m.index, score: 100 });
      continue;
    }
    // Vocative after greeting, profanity, pause, or comma: "...while, Daoist Cheongmun", "Damn it, Seo Eun-hyun, you...", "been, Daoist Seo,"
    if (/(?:,\s*|\s+(?:hey|ah|oh|uh|well|wait|listen|sorry|thank you|thanks|look|stop|yes|no|you|damn|damn it|ptui|please|senior|junior|brother|sister|master|elder|lord|lady|calm down|excuse me|good|goodbye|welcome|farewell|it's been a while|how have you been)[,!\s]*)$/i.test(before)) {
      if (/^(?:[,!?.…—]|$|\s+(?:you|here|there|that|have|are|is|do|don't|can|would|why|what|where|when|how)\b)/i.test(after)) {
        hits.push({ charIdx: p.charIdx, pos: m.index, score: 85 });
        continue;
      }
    }
    // Trailing vocative at end of clause/sentence: "...my lord, Kim Hyung!" / "...Sir Seo?"
    if (/[,\s]$/.test(before) && /^[,!.?…]*$/.test(after.trim())) {
      hits.push({ charIdx: p.charIdx, pos: m.index, score: 75 });
    }
  }
  if (!hits.length) return -1;
  hits.sort((a, b) => b.score - a.score || a.pos - b.pos);
  return hits[0].charIdx;
};

const firstPersonActionRe = /^(?:I\b|My\b)|(?:\.\s+I\s+)/;
const firstPersonDirectSpeakRe = /\bI\s+(?:said|asked|replied|answered|muttered|murmured|whispered|shouted|yelled|roared|sighed|spoke|called|cried|smiled|laughed|chuckled|thought|admitted|continued|added|warned|growled|mused|demanded|gasped|spat|snapped|breathed|stammered|shook my head|bowed|nodded|opened my mouth|closed my eyes|cleared my throat|forced a smile|bit my lip|swallowed|recalled|remembered|smile\s+wryly|sigh|sweat|cough|greet|convey|explain|introduce|thank|apologize|reply|answer|ask|tell|say|whisper|shout|mutter)\b|\b(?:said|asked|replied|muttered|whispered|shouted|thought|spoke)\s+I\b/i;
const firstPersonReactionOnlyRe = /\bI\s+(?:looked|stared|glanced|turned|flinched|froze|blinked|watched|listened|felt|heard|saw|noticed|realized|take\s+out|remember|was\s+shocked|am\s+startled)\b/i;
const continuingBeatRe = /(?:,\s*$|\b(?:continuing|continues|adds|added|goes\s+on|keeps\s+speaking|say|says|said|ask|asks|asked|reply|replies|replied|shout|shouts|shouted|mutter|mutters|muttered|laugh|laughs|laughed|sigh|sighs|sighed|whisper|whispers|whispered)\s*[,:：]\s*$)/i;
const sceneIntroLeadRe = /^(?:(?:Then|Now|Hearing\s+this|Seeing\s+this|At\s+that|At\s+this|At\s+my\s+words|Suddenly|Immediately|Soon|After\s+[^,.!?]{1,36}|Before\s+[^,.!?]{1,36}|While\s+[^,.!?]{1,36}|With\s+[^,.!?]{1,30}|In\s+response|Finally|Eventually|Meanwhile|Instead|However|Quickly|Slowly)[,!\s]+)/i;
const introTopicVerbRe = /\b(?:starts?|begins?|opens?|speaks?|continues?|scowls?|frowns?|sneers?|smirks?|grins?|smiles?|laughs?|chuckles?|sighs?|glares?|turns?|looks?|nods?|waves?|points?|thumps?|spits?|coughs?|clears? (?:his|her) throat|tilts?|shrugs?|bows?|asks?|says?|replies?|answers?|mutters?|whispers?|shouts?|yells?|roars?|interrupts?|adds?|calls?)\b/i;

for (let chIdx = 0; chIdx < spine.length; chIdx++) {
  const rel = spine[chIdx];
  const xhtml = await readText(path.posix.join(opfDir, rel));
  if (!xhtml) continue;

  const blocks = extractBlocks(xhtml, italicClasses);
  const segs = blocksToSegments(blocks);
  const chEnv = classifyChapterEnvironment(blocks);
  if (chEnv !== 'none') chapterEnvironments[chIdx] = chEnv;

  const speakList = [];
  let recentTwo = []; // last two distinct named speaker indices in active conversation
  let sceneCast = []; // ordered list (most recent last) of up to 5 named characters present in current scene
  let activePartner = -1; // most recent non-Seo speaking/acting partner in current 1st-person scene
  let lastBlockSeen = -10;
  let lastDialogueSpeaker = -1;
  let lastBracketSpeaker = -1;
  let lastBracketBlock = -20;

  const pushSceneChar = (ci) => {
    if (ci < 0) return;
    if (firstSeen[ci] < 0) firstSeen[ci] = chIdx;
    sceneCast = sceneCast.filter((x) => x !== ci);
    sceneCast.push(ci);
    if (sceneCast.length > 5) sceneCast.shift();
    if (ci !== seoIdx && !RTOC_CAST[ci]?.isGeneric) {
      activePartner = ci;
    }
  };

  const resetSceneState = () => {
    recentTwo = [];
    sceneCast = [];
    activePartner = -1;
    lastDialogueSpeaker = -1;
  };

  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si];
    if (!seg.isDialogue) {
      // Only reset scene state on REAL scene breaks (blank gap / separator / hr) or long silence (>45 blocks)
      if (seg.isSeparator || (seg.gapBefore && seg.blockIndex - lastBlockSeen > 6) || seg.blockIndex - lastBlockSeen > 45) {
        resetSceneState();
      } else if (!seg.isHeading) {
        // Track characters entering or acting in narration so unattributed dialogue remembers them!
        const narrMention = findMentionedChar(seg.text, -1, false, false);
        if (narrMention >= 0 && narrMention !== seoIdx) {
          pushSceneChar(narrMention);
        }
      }
      if (seg.isSeparator || seg.blockIndex - lastBracketBlock > 30 || (seg.gapBefore && seg.blockIndex - lastBracketBlock > 10)) {
        lastBracketSpeaker = -1;
      }
      continue;
    }

    totalSpeakSegs++;
    if (seg.speakerId === 'SYS') {
      attributedSys++;
      speakList.push([1, 'd']); // True short title/status/system box
      continue;
    }

    const isBracket = !!seg.isBracketSpeech;
    if (seg.gapBefore && seg.blockIndex - lastBlockSeen > 6) {
      resetSceneState();
    } else if (seg.blockIndex - lastBlockSeen > 45) {
      resetSceneState();
    }

    // Pure italic thought block => protagonist Seo Eun-hyun internal thought (mode 't')
    // Do NOT reset recentTwo or sceneCast — MC thoughts happen constantly mid-conversation!
    if (seg.mode === 't') {
      attributedThought++;
      const outIdx = seoIdx >= 0 ? seoIdx + 2 : 0;
      if (seoIdx >= 0) {
        lineCounts[seoIdx]++;
        lastSeen[seoIdx] = chIdx;
        if (firstSeen[seoIdx] < 0) firstSeen[seoIdx] = chIdx;
      }
      speakList.push([outIdx, 't']);
      continue;
    }

    // Separate same-block, prev-block, and next-block narration
    const sameBlockCtx = segs
      .filter((x, j) => j !== si && !x.isDialogue && x.blockIndex === seg.blockIndex)
      .map((x) => x.text)
      .join(' ');
    const prevNarr = segs
      .filter((x) => !x.isDialogue && x.blockIndex === seg.blockIndex - 1)
      .map((x) => x.text)
      .join(' ');
    const prevEndsWithIntro = /[,:：]\s*$/.test(prevNarr.trim()) || continuingBeatRe.test(prevNarr.trim());
    // Recognize explicit topic-opener / reaction-lead sentences right before THIS quote
    // (e.g. "Hearing this, Kim Young-hoon scowls again." or "Then, Cheongmun Ryeong starts the main topic.")
    const prevIsExplicitNextIntro =
      !isBracket &&
      prevNarr.length <= 160 &&
      (sceneIntroLeadRe.test(prevNarr.trim()) || /\b(?:starts? the main topic|opens? (?:his|her) mouth|looks? at (?:me|us) and says|scowls? again|turns? to (?:me|us))\b/i.test(prevNarr)) &&
      introTopicVerbRe.test(prevNarr);
    // Check if previous quote was a silence pause ("………") followed by "I sigh." -> Seo continues!
    const prevQuoteText = segs.find((x) => x.isDialogue && x.blockIndex === seg.blockIndex - 2)?.text || '';
    const prevWasSilenceBeat = /^[“"']\s*(?:…+|\.{2,})\s*[”"']$/.test(prevQuoteText.trim()) && /^\s*I\s+(?:sigh|sighs|sighed|cough|nod|smile|swallow|bow|shake)/i.test(prevNarr);
    // Skip prevNarr if it is actually the trailing speech/action tag of the previous quote (NOT a continuation or topic intro!)
    const prevTaggedPriorQuote =
      segs.some((x) => x.isDialogue && x.blockIndex === seg.blockIndex - 2) &&
      !prevEndsWithIntro &&
      !prevIsExplicitNextIntro &&
      !prevWasSilenceBeat &&
      !/…\s*$/.test(prevNarr.trim());
    const nextNarr = segs
      .filter((x) => !x.isDialogue && x.blockIndex === seg.blockIndex + 1)
      .map((x) => x.text)
      .join(' ');
    const nearCtx = [sameBlockCtx, nextNarr, prevTaggedPriorQuote ? '' : prevNarr].filter(Boolean).join(' ');

    // Delivery mode
    let mode = 'd';
    if (whisperRe.test(sameBlockCtx || nextNarr) || whisperRe.test(prevNarr)) mode = 'w';
    else if (shoutRe.test(sameBlockCtx || nextNarr) || /!{2,}/.test(seg.text) || /!$/.test(seg.text.replace(/[”"]$/, ''))) mode = 'y';
    else if (thoughtRe.test(sameBlockCtx)) mode = 't';

    const addresseeIdx = detectAddressee(seg.text);
    const isSilenceQuote = /^[“"']\s*(?:…+|\.{2,})\s*[”"']$/.test(seg.text.trim());

    let chosenCharIdx = -1;

    // 1) Same-block attribution (highest confidence!)
    if (sameBlockCtx) {
      if (firstPersonDirectSpeakRe.test(sameBlockCtx)) chosenCharIdx = seoIdx;
      else chosenCharIdx = findMentionedChar(sameBlockCtx, addresseeIdx, true, isBracket);
    }

    // Seed activePartner at the very start of a scene by looking ahead for the first non-Seo named character
    // (fixes openings like Ch. 107 where 14 lines of Seo <-> Buk dialogue appear before "Buk Hyang-hwa's workshop"!)
    if (!isBracket && activePartner < 0 && recentTwo.length === 0) {
      const lookAheadLimit = seg.blockIndex + 20;
      for (let lj = si + 1; lj < segs.length && segs[lj].blockIndex <= lookAheadLimit; lj++) {
        const ls = segs[lj];
        if (ls.gapBefore || ls.isSeparator) break;
        if (!ls.isDialogue && !ls.isHeading) {
          const foundAhead = findMentionedChar(ls.text, -1, false, false);
          if (foundAhead >= 0 && foundAhead !== seoIdx && !RTOC_CAST[foundAhead]?.isGeneric) {
            pushSceneChar(foundAhead);
            break;
          }
        } else if (ls.isDialogue) {
          const aheadAddr = detectAddressee(ls.text);
          if (aheadAddr >= 0 && aheadAddr !== seoIdx && !RTOC_CAST[aheadAddr]?.isGeneric) {
            pushSceneChar(aheadAddr);
            break;
          }
        }
      }
    }

    // 1b) Continuation intro right before THIS quote ("I smile wryly and say,\n'Quote'" OR "He thumps his chest, continuing,\n'Quote'")
    if (chosenCharIdx < 0 && prevNarr && prevEndsWithIntro) {
      if (!isBracket && (/^(?:I|My)\b|\bI\s+(?:say|says|said|ask|asked|smile|laugh|sigh|continue|reply|add)/i.test(prevNarr.trim()))) {
        chosenCharIdx = seoIdx;
      } else {
        const contNamed = findMentionedChar(prevNarr, addresseeIdx, true, isBracket);
        if (contNamed >= 0) {
          chosenCharIdx = contNamed;
        } else if (/^\s*(?:He|His)\b/i.test(prevNarr)) {
          const nonSeoM = [...sceneCast].reverse().find((ci) => ci !== seoIdx && RTOC_CAST[ci]?.traits.gender === 'M' && ci !== addresseeIdx);
          if (nonSeoM !== undefined) chosenCharIdx = nonSeoM;
          else if (lastDialogueSpeaker >= 0 && lastDialogueSpeaker !== seoIdx) chosenCharIdx = lastDialogueSpeaker;
        } else if (/^\s*(?:She|Her)\b/i.test(prevNarr)) {
          const nonSeoF = [...sceneCast].reverse().find((ci) => ci !== seoIdx && RTOC_CAST[ci]?.traits.gender === 'F' && ci !== addresseeIdx);
          if (nonSeoF !== undefined) chosenCharIdx = nonSeoF;
        } else if (lastDialogueSpeaker >= 0 && lastDialogueSpeaker !== addresseeIdx) {
          chosenCharIdx = lastDialogueSpeaker;
        }
      }
    }

    // 2) Next-block action/speech beat (Korean web novel standard: "Quote"\nName looks around / said / sighed)
    if (chosenCharIdx < 0 && nextNarr) {
      if (firstPersonDirectSpeakRe.test(nextNarr) && /\b(?:said|asked|replied|answered|muttered|murmured|whispered|shouted|yelled|roared|sighed|spoke|called|cried|smiled|laughed|chuckled|admitted|continued|added|warned|growled|mused|demanded|gasped|spat|snapped|breathed|stammered|smile\s+wryly|sigh|sweat|cough|greet|convey|explain|introduce|thank|apologize|reply|answer|ask|tell|say|whisper|shout|mutter)\b/i.test(nextNarr)) {
        chosenCharIdx = seoIdx;
      } else {
        const subjectInNext = findMentionedChar(nextNarr, addresseeIdx, true, isBracket);
        if (subjectInNext >= 0) {
          chosenCharIdx = subjectInNext;
        } else if (
          !isBracket &&
          firstPersonActionRe.test(nextNarr) &&
          !firstPersonReactionOnlyRe.test(nextNarr) &&
          !/\b(?:he|she|they)\s+(?:said|asked|replied|shouted|muttered|laughed|smiled|tilted|scowls?|spits?|thumps?|sighs?)\b/i.test(nextNarr)
        ) {
          chosenCharIdx = seoIdx;
        }
      }
    }

    // 2b) Pronoun gender cue in same/next block ("He spits out sand..." / "She brews tea..." / "He sighs.")
    // Only use nextNarr pronoun when it actually tags the CURRENT quote (not a brand-new action leading the NEXT quote!)
    if (chosenCharIdx < 0 && !isBracket) {
      const nextIsLeadForFollowing =
        nextNarr &&
        !sameBlockCtx &&
        segs.some((x) => x.isDialogue && x.blockIndex === seg.blockIndex + 2) &&
        /\b(?:spits?|brews?|walks?|enters?|stands?|sits?|lets? out a (?:hollow )?laugh|shakes? off|looks? up|turns?)\b/i.test(nextNarr) &&
        !/\b(?:said|asked|replied|muttered|whispered|shouted|laughed|smiled|answered|cried|groaned|sighed)\b/i.test(nextNarr);
      const checkTxt = sameBlockCtx || (nextIsLeadForFollowing ? '' : nextNarr);
      const wantsF = /\b(?:she|her)\s+(?:said|asked|replied|muttered|whispered|shouted|laughed|sighed|smiled|murmured|answered|tilt(?:ed|s)?|brews?|nods?|nodded|cries|cried|frowns?|frowned|giggles?|giggled)\b/i.test(checkTxt);
      const wantsM = /\b(?:he|him)\s+(?:said|asked|replied|muttered|whispered|shouted|laughed|sighed|smiled|murmured|answered|spits?|thumps?|scowls?|nods?|nodded|frowns?|frowned|grins?|grinned|shakes?|shook|waves?|waved)\b/i.test(checkTxt);
      const pool = [...new Set([...sceneCast].reverse().concat([...recentTwo].reverse()))];
      if (wantsF && !wantsM) {
        const matchF = pool.find((ci) => ci !== seoIdx && RTOC_CAST[ci]?.traits.gender === 'F' && ci !== addresseeIdx);
        if (matchF !== undefined) chosenCharIdx = matchF;
      } else if (wantsM && !wantsF) {
        const matchM = pool.find((ci) => ci !== seoIdx && RTOC_CAST[ci]?.traits.gender === 'M' && ci !== addresseeIdx);
        if (matchM !== undefined) chosenCharIdx = matchM;
      }
    }

    // 3) Prev-block narration introducing the quote (skip if it tagged the previous quote!)
    if (chosenCharIdx < 0 && prevNarr && !prevTaggedPriorQuote) {
      if (!isBracket && prevWasSilenceBeat) {
        chosenCharIdx = seoIdx;
      } else if (!isBracket && firstPersonDirectSpeakRe.test(prevNarr) && (speechVerbRe.test(prevNarr) || /\b(?:sigh|cough|smile|greet|convey)\b/i.test(prevNarr))) {
        chosenCharIdx = seoIdx;
      } else if (speechVerbRe.test(prevNarr) || introTopicVerbRe.test(prevNarr) || /[:：…]\s*$/.test(prevNarr.trim())) {
        chosenCharIdx = findMentionedChar(prevNarr, addresseeIdx, true, isBracket);
      } else {
        const candPrev = findMentionedChar(prevNarr, addresseeIdx, true, isBracket);
        const strippedPrev = prevNarr.trim().replace(sceneIntroLeadRe, '');
        const leadSubject =
          candPrev >= 0 &&
          candPrev !== addresseeIdx &&
          !/^(?:I|My|We|Our)\b/.test(prevNarr.trim()) &&
          prevNarr.length <= 160 &&
          (() => {
            const c = RTOC_CAST[candPrev];
            const terms = [c.canonicalName, ...(c.aliases || [])].filter((t) => t && t.length >= 3);
            return terms.some((t) => {
              const rx = new RegExp(`^(?:(?:Senior|Junior|Elder|Master|Lord|Lady|Director|Manager|Section Chief|Deputy Manager|General|Daoist|Cultivator)\\s+)?${escapeRe(t)}\\b`, 'i');
              return rx.test(prevNarr.trim()) || rx.test(strippedPrev);
            });
          })();
        if (candPrev >= 0 && candPrev !== addresseeIdx && (isBracket || leadSubject || recentTwo.length < 2)) {
          chosenCharIdx = candPrev;
        }
      }
    }

    // 4) For bracketed speech, scan 2-5 blocks back for the active beast/entity
    if (chosenCharIdx < 0 && isBracket) {
      const lookBackNarr = segs
        .filter((x) => !x.isDialogue && x.blockIndex >= seg.blockIndex - 5 && x.blockIndex < seg.blockIndex)
        .reverse()
        .map((x) => x.text);
      for (const line of lookBackNarr) {
        const found = findMentionedChar(line, addresseeIdx, false, true);
        if (found >= 0 && found !== seoIdx) {
          chosenCharIdx = found;
          break;
        }
      }
    }

    // 5) Addressee inversion! In dialogue, you never address yourself (e.g., "Calm down, Kim Hyung." => NOT Kim Young-hoon => Seo!)
    if (chosenCharIdx < 0 && addresseeIdx >= 0) {
      const other = [...recentTwo].reverse().find((ci) => ci !== addresseeIdx);
      if (other !== undefined) chosenCharIdx = other;
      else if (addresseeIdx !== seoIdx && !isBracket) chosenCharIdx = seoIdx;
      else if (addresseeIdx === seoIdx && activePartner >= 0) chosenCharIdx = activePartner;
    }

    // 6) Scene-level conversation partner alternation!
    // Keeps Kim Young-hoon / Buk Hyang-hwa / etc. alive across Seo's internal monologues!
    if (chosenCharIdx < 0 && !isBracket) {
      if (recentTwo.length >= 2) {
        const candidate = recentTwo[recentTwo.length - 2];
        if (candidate !== addresseeIdx && (seg.blockIndex - lastBlockSeen <= 18 || isSilenceQuote)) {
          chosenCharIdx = candidate;
        } else if (activePartner >= 0 && activePartner !== addresseeIdx && lastDialogueSpeaker === seoIdx) {
          chosenCharIdx = activePartner;
        }
      } else if (recentTwo.length === 1 && recentTwo[0] !== addresseeIdx) {
        if (seoIdx >= 0 && recentTwo[0] !== seoIdx && seg.blockIndex - lastBlockSeen >= 1) {
          chosenCharIdx = seoIdx;
        } else if (seoIdx >= 0 && recentTwo[0] === seoIdx && activePartner >= 0 && activePartner !== addresseeIdx) {
          chosenCharIdx = activePartner;
        }
      } else if (activePartner >= 0 && activePartner !== addresseeIdx && seg.blockIndex - lastBlockSeen <= 25) {
        chosenCharIdx = lastDialogueSpeaker === activePartner && seoIdx >= 0 ? seoIdx : activePartner;
      }
    } else if (chosenCharIdx < 0 && isBracket) {
      const nonSeoRecent = [...recentTwo].reverse().find((ci) => ci !== seoIdx && ci !== addresseeIdx);
      if (nonSeoRecent !== undefined && seg.blockIndex - lastBlockSeen <= 8) chosenCharIdx = nonSeoRecent;
    }

    // 7) For bracketed boxes, keep tracking active bracket speaker across a beast/entity monologue
    if (chosenCharIdx < 0 && isBracket && lastBracketSpeaker >= 0 && lastBracketSpeaker !== seoIdx && seg.blockIndex - lastBracketBlock <= 25) {
      chosenCharIdx = lastBracketSpeaker;
    }
    if (chosenCharIdx < 0 && isBracket && lastDialogueSpeaker >= 0 && lastDialogueSpeaker !== seoIdx && seg.blockIndex - lastBlockSeen <= 8) {
      chosenCharIdx = lastDialogueSpeaker;
    }

    // 8) Track addressee into recentTwo + sceneCast
    if (addresseeIdx >= 0) {
      pushSceneChar(addresseeIdx);
      if (!recentTwo.includes(addresseeIdx)) {
        recentTwo.push(addresseeIdx);
        if (recentTwo.length > 2) recentTwo.shift();
      }
    }

    if (isBracket && prevNarr) {
      const prevEntity = findMentionedChar(prevNarr, addresseeIdx, true, true);
      if (prevEntity >= 0 && (RTOC_CAST[prevEntity]?.isGeneric || speechVerbRe.test(prevNarr))) {
        chosenCharIdx = prevEntity;
      }
    }
    if (isBracket && chosenCharIdx >= 0 && !RTOC_CAST[chosenCharIdx]?.isGeneric && lastBracketSpeaker >= 0 && RTOC_CAST[lastBracketSpeaker]?.isGeneric && seg.blockIndex - lastBracketBlock <= 14) {
      const explicitHumanSpeech =
        (sameBlockCtx && speechVerbRe.test(sameBlockCtx)) ||
        (prevNarr && speechVerbRe.test(prevNarr) && findMentionedChar(prevNarr, addresseeIdx, true, false) === chosenCharIdx) ||
        (nextNarr && speechVerbRe.test(nextNarr) && findMentionedChar(nextNarr, addresseeIdx, true, false) === chosenCharIdx);
      if (!explicitHumanSpeech) {
        chosenCharIdx = lastBracketSpeaker;
      }
    }

    // Hard safety: never assign a quote directly addressing character X to character X!
    if (addresseeIdx >= 0 && chosenCharIdx === addresseeIdx) {
      const other = [...recentTwo].reverse().find((ci) => ci !== addresseeIdx);
      chosenCharIdx = other !== undefined ? other : (addresseeIdx !== seoIdx && seoIdx >= 0 ? seoIdx : activePartner);
    }

    const gapFromPrev = seg.blockIndex - lastBlockSeen;
    lastBlockSeen = seg.blockIndex;
    if (chosenCharIdx >= 0) {
      attributedNamed++;
      lastDialogueSpeaker = chosenCharIdx;
      pushSceneChar(chosenCharIdx);
      if (isBracket) {
        lastBracketSpeaker = chosenCharIdx;
        lastBracketBlock = seg.blockIndex;
      }
      lineCounts[chosenCharIdx]++;
      lastSeen[chosenCharIdx] = chIdx;
      if (firstSeen[chosenCharIdx] < 0) firstSeen[chosenCharIdx] = chIdx;
      if (recentTwo[recentTwo.length - 1] !== chosenCharIdx) {
        recentTwo.push(chosenCharIdx);
        if (recentTwo.length > 2) recentTwo.shift();
      }
      speakList.push([chosenCharIdx + 2, mode]);
    } else if (lastDialogueSpeaker >= 0 && lastDialogueSpeaker !== addresseeIdx && gapFromPrev <= 1) {
      speakList.push([lastDialogueSpeaker + 2, mode]);
    } else {
      speakList.push([0, mode]); // Narrator fallback
    }
  }

  if (speakList.length > 0) {
    chapterScriptsCompact[chIdx] = speakList;
  }

  const pov = classifyNarrationPov(segs, rel);
  if (pov.rle.length > 0) {
    chapterNarrationRle[chIdx] = pov.rle;
    totalSeoNarr += pov.seoLines;
    totalThirdNarr += pov.thirdLines;
  }
}

await reader.close();

// Print attribution summary
console.log(`\nProcessed: ${title} by ${author} (${spine.length} spine items)`);
console.log(`Total speakable segments: ${totalSpeakSegs.toLocaleString()}`);
console.log(`  Named character lines: ${attributedNamed.toLocaleString()} (${((attributedNamed / totalSpeakSegs) * 100).toFixed(1)}%)`);
console.log(`  Internal thoughts (t): ${attributedThought.toLocaleString()} (${((attributedThought / totalSpeakSegs) * 100).toFixed(1)}%)`);
console.log(`  System/Title boxes:    ${attributedSys.toLocaleString()} (${((attributedSys / totalSpeakSegs) * 100).toFixed(1)}%)`);
console.log(`  Narrator/unattributed: ${(totalSpeakSegs - attributedNamed - attributedThought - attributedSys).toLocaleString()}`);
console.log(`Narration POV routing:`);
console.log(`  1st-person (Seo Eun-hyun): ${totalSeoNarr.toLocaleString()} prose segments`);
console.log(`  3rd-person (Narrator 'N'): ${totalThirdNarr.toLocaleString()} prose segments`);

console.log('\n=== TOP 35 CAST ASSIGNMENTS ===');
const enriched = RTOC_CAST.map((c, idx) => ({
  ...c,
  lineCount: lineCounts[idx],
  firstSeenChapter: firstSeen[idx] >= 0 ? firstSeen[idx] : 0,
  lastSeenChapter: lastSeen[idx] >= 0 ? lastSeen[idx] : 0
})).sort((a, b) => b.lineCount - a.lineCount);

for (const c of enriched.slice(0, 35)) {
  console.log(
    `${c.canonicalName.padEnd(26)} ${c.traits.gender}/${c.traits.age.padEnd(5)} lines=${String(c.lineCount).padStart(5)} first=${String(c.firstSeenChapter).padStart(3)} G=${c.geminiVoice.padEnd(13)} K=${c.kokoroVoice.padEnd(11)} P=${c.phononVoice.padEnd(11)} pt=${c.pitch.toFixed(2)} sp=${c.speed.toFixed(2)}`
  );
}

// 1) Write compact zero-text speaker-tag index under public/presets/rtoc-scripts.json
fs.mkdirSync('public/presets', { recursive: true });
const compactPayload = {
  presetId: 'rtoc-tremendous-wetriedtl',
  totalChapters: spine.length,
  keys: speakerKeys,
  chapters: chapterScriptsCompact,
  narration: chapterNarrationRle,
  environments: chapterEnvironments
};
const compactJson = JSON.stringify(compactPayload);
fs.writeFileSync('public/presets/rtoc-scripts.json', compactJson);
console.log(`\nWrote public/presets/rtoc-scripts.json (${(compactJson.length / 1024).toFixed(1)} KB, zero novel text)`);
console.log(`Environments classified for ${Object.keys(chapterEnvironments).length} / ${spine.length} chapters`);

// 2) Write TypeScript CastPreset metadata module (only characters, aliases, voice descriptions, unique voices — NO novel text)
fs.mkdirSync('src/data/castPresets', { recursive: true });
const presetTs = `// Auto-generated curated cast preset for A Regressor's Tale of Cultivation (Tremendous)
// Generated by scripts/process-epub.mjs from all ${spine.length} spine chapters (${totalSpeakSegs.toLocaleString()} dialogue/thought segments).
// Contains ZERO copyrighted novel text — strictly character metadata & bespoke unique voice assignments.
import type { CastPreset } from '../../types';

export const RTOC_CAST_PRESET: CastPreset = {
  presetId: 'rtoc-tremendous-wetriedtl',
  titleMatch: 'regressor',
  authorMatch: 'tremendous',
  expectedChapters: ${spine.length},
  narrator: {
    geminiVoice: 'Charon',
    kokoroVoice: 'am_michael',
    phononVoice: 'Hugh'
  },
  compactScriptsUrl: '/presets/rtoc-scripts.json?v=6',
  characters: ${JSON.stringify(enriched.map(({ isGeneric, ...rest }) => rest), null, 2)}
};
`;
fs.writeFileSync('src/data/castPresets/rtocPreset.ts', presetTs);
console.log(`Wrote src/data/castPresets/rtocPreset.ts (${(presetTs.length / 1024).toFixed(1)} KB, ${enriched.length} characters)`);

// 3) Also write a ready-to-import AetherRead Cast JSON file under processed/ (gitignored)
fs.mkdirSync('processed', { recursive: true });
const castBackup = {
  version: 3,
  exportedAt: new Date().toISOString(),
  presetId: 'rtoc-tremendous-wetriedtl',
  title,
  author,
  totalChapters: spine.length,
  stats: {
    totalSpeakSegs,
    attributedNamed,
    attributedThought,
    attributedSys
  },
  characters: enriched.map((c) => ({
    characterId: `preset_rtoc_${c.key}`,
    bookId: 'PLACEHOLDER_MATCH_BY_TITLE',
    canonicalName: c.canonicalName,
    aliases: c.aliases,
    traits: c.traits,
    voiceDescription: c.voiceDescription,
    voiceId: '',
    geminiVoice: c.geminiVoice,
    phononVoice: c.phononVoice,
    kokoroVoice: c.kokoroVoice,
    pitch: c.pitch,
    speed: c.speed,
    isUserLocked: true,
    lastSeenChapter: c.lastSeenChapter,
    lineCount: c.lineCount
  }))
};
fs.writeFileSync('processed/rtoc-cast-report.json', JSON.stringify(castBackup, null, 2));
console.log('Wrote processed/rtoc-cast-report.json');
