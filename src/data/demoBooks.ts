import type { BookRecord, ChapterMeta, SeriesRecord } from '../types';

const COVER_PALETTES: [string, string, string][] = [
  ['#1E293B', '#0F172A', '#F07178'],
  ['#2D1F2D', '#181018', '#E2B714'],
  ['#183030', '#0D1C1C', '#64DFDF'],
  ['#2A2438', '#15121E', '#C5B4E3'],
  ['#3B2621', '#1F1310', '#E07A5F']
];

export function generateCoverSvg(title: string, author: string, subtitle = ''): string {
  let hash = 0;
  for (let i = 0; i < (title || '').length; i++) hash = (hash << 5) - hash + title.charCodeAt(i);
  const [bg1, bg2, accent] = COVER_PALETTES[Math.abs(hash) % COVER_PALETTES.length];
  const esc = (s: string) =>
    (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const words = (title || 'Untitled').split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 15) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) lines.push(cur);
  const titleLines = lines.slice(0, 4);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 440">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>
    <rect width="300" height="440" fill="url(#g)"/>
    <rect x="0" y="0" width="16" height="440" fill="rgba(0,0,0,0.35)"/>
    <rect x="30" y="34" width="240" height="372" fill="none" stroke="${accent}" stroke-opacity="0.4" stroke-width="1.5"/>
    <circle cx="150" cy="96" r="24" fill="none" stroke="${accent}" stroke-opacity="0.55" stroke-width="1.5"/>
    <polygon points="150,76 164,108 136,108" fill="none" stroke="${accent}" stroke-width="1.5"/>
    ${titleLines.map((l, i) => `<text x="150" y="${172 + i * 32}" text-anchor="middle" fill="#F8FAFC" font-family="Georgia, serif" font-size="22" font-weight="bold">${esc(l)}</text>`).join('')}
    ${subtitle ? `<text x="150" y="316" text-anchor="middle" fill="#CBD5E1" font-family="Georgia, serif" font-size="13" font-style="italic">${esc(subtitle)}</text>` : ''}
    <line x1="110" y1="336" x2="190" y2="336" stroke="${accent}" stroke-width="1.5" stroke-opacity="0.6"/>
    <text x="150" y="370" text-anchor="middle" fill="${accent}" font-family="system-ui, sans-serif" font-size="12" letter-spacing="1.5">${esc((author || 'UNKNOWN').toUpperCase().slice(0, 24))}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const DEMO_ILLUS_SPIRE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" aria-label="The Obsidian Spire under the Crimson Moon">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="60%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#312e81"/></linearGradient>
    <radialGradient id="moon" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fde68a"/><stop offset="70%" stop-color="#f59e0b"/><stop offset="100%" stop-color="rgba(245,158,11,0)"/></radialGradient>
  </defs>
  <rect width="640" height="360" fill="url(#sky)"/>
  <circle cx="460" cy="95" r="56" fill="url(#moon)"/>
  <polygon points="0,360 120,220 260,360" fill="#1e293b"/>
  <polygon points="390,360 540,210 640,360" fill="#1e293b"/>
  <polygon points="275,360 320,58 365,360" fill="#090d16" stroke="#818cf8" stroke-width="1.5"/>
  <line x1="320" y1="58" x2="320" y2="360" stroke="#4f46e5" stroke-opacity="0.45" stroke-width="2"/>
  <circle cx="320" cy="145" r="8" fill="#f07178"/>
  <text x="320" y="340" text-anchor="middle" fill="#cbd5e1" font-family="Georgia, serif" font-size="13" letter-spacing="2">PLATE I — THE OBSIDIAN SPIRE AT ASHFALL</text>
</svg>`;

const DEMO_ILLUS_LOTUS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 340" aria-label="The Glass Lotus Conservatory">
  <defs><linearGradient id="bg2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#064e3b"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs>
  <rect width="640" height="340" fill="url(#bg2)"/>
  <ellipse cx="320" cy="240" rx="180" ry="38" fill="none" stroke="#6ee7b7" stroke-opacity="0.4" stroke-width="2"/>
  <path d="M320 220 C280 160 250 130 320 85 C390 130 360 160 320 220 Z" fill="#10b981" fill-opacity="0.35" stroke="#a7f3d0" stroke-width="2"/>
  <path d="M320 220 C245 190 205 160 245 115 C285 145 295 180 320 220 Z" fill="#34d399" fill-opacity="0.25" stroke="#a7f3d0" stroke-width="1.5"/>
  <path d="M320 220 C395 190 435 160 395 115 C355 145 345 180 320 220 Z" fill="#34d399" fill-opacity="0.25" stroke="#a7f3d0" stroke-width="1.5"/>
  <text x="320" y="315" text-anchor="middle" fill="#d1fae5" font-family="Georgia, serif" font-size="13" letter-spacing="2">PLATE II — THE GLASS LOTUS OF FLOOR TWO</text>
</svg>`;

export const DEMO_SERIES_ID = 'series_obsidian_spire';
export const DEMO_BOOK_1_ID = 'demo-obsidian-book-1';
export const DEMO_BOOK_2_ID = 'demo-obsidian-book-2';

export const DEMO_BOOK_1_CHAPTERS = [
  {
    title: 'Chapter 1: The Ashfall Gate',
    html: `<h2>CHAPTER 1</h2><h3>THE ASHFALL GATE</h3>
    ${DEMO_ILLUS_SPIRE}
    <p>Ash drifted across the cobblestones of the lower ward, glowing faintly like dying embers. At the edge of the courtyard, a cloaked figure leaned against a cracked pillar, watching the slow turn of the bronze streetlamps as mist crept down from the upper tiers.</p>
    <p>"You're late," Elena said without looking up from the glowing compass in her palm.</p>
    <p>"Guards doubled the watch at the south bridge," the Hooded Man muttered, pulling his cloak tighter. "And I wasn't the only one watching the gates."<sup data-footnote="The South Bridge connects the Lower Ward to the Outer Spire Ring, patrolled by Captain Marcus's 3rd Division.">1</sup></p>
    <p><em>If Marcus spotted me crossing the canal, this whole run is compromised,</em> the Hooded Man thought, his hand resting on the hilt of his dagger.</p>
    <p>[System: Entering Restricted Zone — The Obsidian Spire Perimeter. Threat Level: Moderate.]</p>
    <p>"Did you hear that chime?" Elena whispered, her eyes narrowing at the looming black tower.</p>
    <p>"Every climber hears it," the Hooded Man replied. "Stay close and keep your lantern dimmed. Once we cross the arch, the Spire measures every heartbeat and every lie."</p>
    <p>The compass needle trembled once, then snapped north toward the iron doors. Somewhere high above the cloudline, a single silver bell tolled—answering their arrival with a note cold enough to freeze the breath between their teeth.</p>
    <p>"Then let's give it something worth remembering," Elena said softly, tucking the compass inside her coat as she stepped toward the gate.</p>`
  },
  {
    title: 'Chapter 2: Iron and Lanterns',
    html: `<h2>CHAPTER 2</h2><h3>IRON AND LANTERNS</h3>
    <p>Heavy boots clanged against the iron grating just beyond the archway. A broad-shouldered man in a scorched breastplate stepped into the fog, blue runic sparks dancing across the blade of his weapon.</p>
    <p>"Halt!" Captain Marcus shouted, raising a runic halberd. "The Spire is sealed by decree of the Council!"</p>
    <p>"Easy, Marcus," Elena said calmly, stepping into the amber light. "You know who I am."</p>
    <p>"Lady Vance," Marcus growled, though his grip loosened slightly. "And who is the shadow standing behind you?"</p>
    <p>"Just a guide," the Hooded Man said softly. "One who knows the lower vaults better than your patrols."</p>
    <p><em>He's hiding his stance like a trained duelist,</em> Marcus thought, studying the stranger's boots and the quiet precision in his shoulders.</p>
    <p>"If you cross that threshold, I won't be able to pull you back out," Marcus warned.</p>
    <p>"Then don't follow us," Elena answered, pushing open the obsidian door.</p>`
  },
  {
    title: 'Chapter 3: The Whispering Stair',
    html: `<h2>CHAPTER 3</h2><h3>THE WHISPERING STAIR</h3>
    <p>Inside the Spire, the air tasted of ozone and ancient parchment. Spiral stairs descended into a violet haze where floating runes drifted like moths.</p>
    <p>[System: Floor 1 Active — The Whispering Stair. Objective: Reach the Archivist's Landing.]</p>
    <p>"Watch the third step," the Hooded Man whispered. "The pressure plate resets every twelve seconds."</p>
    <p>"How do you know the timing?" Elena asked, leaping neatly over the carved stone.</p>
    <p>"Because I bled on it three years ago," he said quietly.</p>
    <p>"Guests?" Lyra called out from the balcony, adjusting her brass spectacles. "And one of them still remembers my traps!"</p>`
  },
  {
    title: 'Chapter 4: The Archivist of Floor One',
    html: `<h2>CHAPTER 4</h2><h3>THE ARCHIVIST OF FLOOR ONE</h3>
    <p>Lyra descended the floating bridge, her ink-stained coat trailing sparks of silver dust. She peered closely at the Hooded Man's veiled face.</p>
    <p>"We need the key to the second seal, Lyra," Elena interrupted. "Lord Malakor's scouts are already probing the outer ward."</p>
    <p>"Malakor?" Lyra scoffed. "That pompous relic couldn't solve a children's cipher without burning half a library."</p>
    <p>"He doesn't need to solve it if he shatters the lock," the Hooded Man warned.</p>
    <p>"Fine," Lyra sighed, tossing a hexagonal crystal through the air. "Take the key. Just promise you'll bring back the ledger from Floor Three."</p>`
  },
  {
    title: 'Chapter 5: Ambush in the Nave',
    html: `<h2>CHAPTER 5</h2><h3>AMBUSH IN THE NAVE</h3>
    <p>Before the crystal even settled in Elena's palm, the stained-glass windows shattered inward. Shadows coalesced into armored figures bearing crimson sigils.</p>
    <p>"Surrender the key!" Lord Malakor's voice boomed from the upper gallery, echoing like thunder.</p>
    <p>"Duck!" the Hooded Man yelled, lunging forward to deflect a bolt of crimson lightning.</p>
    <p>[System: Warning! Hostile Skill Detected — Crimson Lance (Tier 3).]</p>
    <p>"Marcus, behind you!" Elena shouted as Captain Marcus burst through the main doors, his halberd blazing with blue flame.</p>
    <p>"I told you I wouldn't follow," Marcus grunted, parrying two blades at once. "I lied."</p>`
  },
  {
    title: 'Chapter 6: The Mask Falls',
    html: `<h2>CHAPTER 6</h2><h3>THE MASK FALLS</h3>
    <p>A shockwave from Malakor's staff tore across the nave, ripping the cloak from the Hooded Man's shoulders and sending his hood tumbling back.</p>
    <p>Marcus froze mid-swing. "By the saints... Arthur?"</p>
    <p>"Hello, Captain," Arthur said, offering a wry smile as silver light flared along his blade. "I am Arthur, yes. The Hooded Man is retired."</p>
    <p>"You're supposed to be dead!" Elena gasped, staring at him in disbelief.</p>
    <p>"Save the reunion for the graveyard!" Lord Malakor roared, summoning a storm of obsidian shards.</p>`
  },
  {
    title: 'Chapter 7: Breaking the Second Seal',
    html: `<h2>CHAPTER 7</h2><h3>BREAKING THE SECOND SEAL</h3>
    <p>Arthur vaulted over a shattered pew, sliding beneath the hail of obsidian shards. He caught Elena's eye and nodded toward the glowing archway.</p>
    <p>"Open the seal, Lady Vance!" Arthur shouted over the roar of magic. "Marcus and I will hold the center!"</p>
    <p>"Don't call me that when we're about to die, Art!" Elena yelled back, slamming the hexagonal crystal into the slot.</p>
    <p>[System: Second Seal Breached. Ascent to Floor 2 Available.]</p>`
  },
  {
    title: 'Chapter 8: The Glass Garden',
    html: `<h2>CHAPTER 8</h2><h3>THE GLASS GARDEN</h3>
    ${DEMO_ILLUS_LOTUS}
    <p>The portal snapped shut behind them, leaving the roar of battle muted to a distant hum. Around them stretched a silent conservatory of crystalline trees.</p>
    <p>Elena spun around and shoved Arthur's shoulder. "Three years, Arthur! Three years we thought the Spire swallowed you whole!"</p>
    <p>"If the Council knew I survived Floor Four, they would have hunted my sister too," Arthur whispered, looking down at the glass grass.</p>
    <p>"How touching," Lyra murmured, peering at a crystal blossom. "Now, would someone mind explaining why the garden's guardians are waking up?"</p>`
  },
  {
    title: 'Chapter 9: Prism Sentinels',
    html: `<h2>CHAPTER 9</h2><h3>PRISM SENTINELS</h3>
    <p>Four towering constructs of refracted light detached themselves from the orchard, their footsteps chiming like cathedral bells.</p>
    <p>"Don't use direct fire!" Lyra warned. "Their shells split elemental spells and bounce them back!"</p>
    <p>"Aim for the ankles!" Arthur shouted, dashing through a beam of blinding prism light.</p>`
  },
  {
    title: 'Chapter 10: The Quiet Between Storms',
    html: `<h2>CHAPTER 10</h2><h3>THE QUIET BETWEEN STORMS</h3>
    <p>The last sentinel collapsed into a cascade of harmless glass chimes. Silence returned to the conservatory.</p>
    <p>"Not bad for a ghost," Marcus chuckled, leaning against a crystal trunk.</p>
    <p>"Look at the fountain," Lyra whispered, pointing toward the center of the garden. "Someone left a message in the water."</p>`
  },
  {
    title: 'Chapter 11: Echoes in the Fountain',
    html: `<h2>CHAPTER 11</h2><h3>ECHOES IN THE FOUNTAIN</h3>
    <p>"It's my father's handwriting," Elena whispered, her fingers hovering over the water.</p>
    <p>"It says the ledger isn't a list of debts," Elena read softly. "It's a map of the Spire's true core."</p>`
  },
  {
    title: 'Chapter 12: The Clockwork Bridge',
    html: `<h2>CHAPTER 12</h2><h3>THE CLOCKWORK BRIDGE</h3>
    <p>[System: Floor 3 Active — The Clockwork Bridge. Gravity Flux: 85%.]</p>
    <p>"Keep your eyes on the teeth of the gears!" Lyra shouted over the grinding machinery.</p>
    <p>"Got you," Arthur whispered, catching Elena's hand as a gear lurched beneath them.</p>`
  },
  {
    title: 'Chapter 13: The Ledger Vault',
    html: `<h2>CHAPTER 13</h2><h3>THE LEDGER VAULT</h3>
    <p>"Splendid work, Archivist," Lord Malakor purred, stepping forward with a fractured obsidian staff.</p>
    <p>"When you own half the Council, Captain, you don't use the front stairs," Malakor smiled coldly.</p>`
  },
  {
    title: 'Chapter 14: Starlight and Obsidian',
    html: `<h2>CHAPTER 14</h2><h3>STARLIGHT AND OBSIDIAN</h3>
    <p>[System: Warning! Boss Encounter — Lord Malakor (Ascended).]</p>
    <p>"Now, Arthur!" Elena shouted, channeling her compass's light into Arthur's blade.</p>
    <p>With a blinding flash, the obsidian staff split in two, throwing Malakor back into the emergency teleportation ring.</p>`
  },
  {
    title: 'Chapter 15: Dawn Over the Spire',
    html: `<h2>CHAPTER 15</h2><h3>DAWN OVER THE SPIRE</h3>
    <p>"He'll be back," Marcus said grimly. "And next time he won't come alone."</p>
    <p>"Rest up, everyone," Arthur said quietly. "Tomorrow, we climb higher."</p>`
  }
];

export const DEMO_BOOK_2_CHAPTERS = [
  {
    title: 'Chapter 1: The Starlit Foundry',
    html: `<h2>CHAPTER 1</h2><h3>THE STARLIT FOUNDRY</h3>
    ${DEMO_ILLUS_SPIRE}
    <p>Floor Four greeted them with the scent of molten starlight and ringing anvils. Suspended walkways arched above a sea of pale blue fire.</p>
    <p>"The map was right," Elena breathed, tracing the glowing sigils on the ledger. "This is where the original Climbers forged their relics."</p>
    <p>[System: Floor 4 Active — The Starlit Foundry. Environmental Buff: Spirit Clarity +15%.]</p>
    <p>"Stay sharp," Arthur murmured. "Nothing in this tower stays abandoned for long."</p>`
  },
  {
    title: 'Chapter 2: The Forge Master',
    html: `<h2>CHAPTER 2</h2><h3>THE FORGE MASTER</h3><p>"Who dares wake the fourth furnace?" a resonant voice echoed from the anvil.</p><p>"We carry the Archivist's seal," Lyra replied, holding the ledger high.</p>`
  },
  {
    title: 'Chapter 3: Trial of Quenching',
    html: `<h2>CHAPTER 3</h2><h3>TRIAL OF QUENCHING</h3><p>Blue flames surged across the walkway as Arthur stepped forward to meet the construct's hammer.</p>`
  },
  {
    title: 'Chapter 4: A Blade Reforged',
    html: `<h2>CHAPTER 4</h2><h3>A BLADE REFORGED</h3><p>[System: Weapon Evolved — Formless Silver Blade (Tier 4).]</p><p>"Not bad," Marcus admitted, nodding in approval.</p>`
  },
  {
    title: 'Chapter 5: Beyond the Clouds',
    html: `<h2>CHAPTER 5</h2><h3>BEYOND THE CLOUDS</h3><p>The upper gate unsealed with a chime that echoed across the entire Spire. Floor Five awaited.</p>`
  }
];

function makeDemoChapters(arr: { title: string; html: string }[]): ChapterMeta[] {
  let running = 1;
  return arr.map((c, idx) => {
    const estPages = Math.max(2, Math.round(c.html.length / 320));
    const startPage = running;
    running += estPages;
    return { index: idx, title: c.title, path: `demo_${idx}`, estPages, startPage };
  });
}

export function createDemoSeed(): { series: SeriesRecord; books: BookRecord[] } {
  const series: SeriesRecord = {
    id: DEMO_SERIES_ID,
    name: 'Chronicles of the Obsidian Spire',
    createdAt: Date.now()
  };
  const chs1 = makeDemoChapters(DEMO_BOOK_1_CHAPTERS);
  const chs2 = makeDemoChapters(DEMO_BOOK_2_CHAPTERS);

  const b1: BookRecord = {
    bookId: DEMO_BOOK_1_ID,
    title: 'The Lotus Path',
    author: 'AetherCast Original',
    coverDataUrl: generateCoverSvg('The Lotus Path', 'AetherCast Original', 'Vol. 1 • Obsidian Spire'),
    isDemo: true,
    demoKey: 1,
    seriesId: DEMO_SERIES_ID,
    volumeNumber: 1,
    totalChapters: chs1.length,
    totalVirtualPages: chs1[chs1.length - 1].startPage + chs1[chs1.length - 1].estPages,
    chapters: chs1,
    currentChapterIndex: 0,
    currentSpreadIndex: 0,
    scrollRatio: 0,
    scrollTop: 0,
    highestAnalyzedChapter: -1,
    status: 'reading',
    shelfIds: ['shelf_cultivation'],
    lastReadAt: Date.now(),
    sizeBytes: 58000,
    storageBackend: 'demo'
  };

  const b2: BookRecord = {
    bookId: DEMO_BOOK_2_ID,
    title: 'The Astral Ascent',
    author: 'AetherCast Original',
    coverDataUrl: generateCoverSvg('The Astral Ascent', 'AetherCast Original', 'Vol. 2 • Obsidian Spire'),
    isDemo: true,
    demoKey: 2,
    seriesId: DEMO_SERIES_ID,
    volumeNumber: 2,
    totalChapters: chs2.length,
    totalVirtualPages: chs2[chs2.length - 1].startPage + chs2[chs2.length - 1].estPages,
    chapters: chs2,
    currentChapterIndex: 0,
    currentSpreadIndex: 0,
    scrollRatio: 0,
    scrollTop: 0,
    highestAnalyzedChapter: -1,
    status: 'unread',
    shelfIds: ['shelf_cultivation'],
    lastReadAt: Date.now() - 1000,
    sizeBytes: 24000,
    storageBackend: 'demo'
  };

  return { series, books: [b1, b2] };
}
