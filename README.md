<p align="center">
  <img src="docs/images/banner.svg" alt="AetherCast — Full-Cast EPUB Reader" width="100%" />
</p>

<p align="center">
  <img src="public/icons/icon-512.png" alt="AetherCast Ribbon Crest Icon" width="76" height="76" />
</p>

<h1 align="center">AetherCast</h1>

<p align="center">
  A <strong>100% static, client-side full-cast EPUB reader</strong> built for 1,000+ chapter web novels.<br />
  No backend server, no accounts, and no cloud database — your books, API keys, highlights, cast presets, and cached audio stay strictly in your browser.
</p>

<p align="center">
  <a href="https://aethercasts.vercel.app/"><strong>Live App → aethercasts.vercel.app</strong></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Tests-19_passing-16A34A" alt="Tests" />
  <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License: MIT" />
</p>

---

## Screenshots

<p align="center">
  <img src="docs/images/library.png" alt="AetherCast Home Library View" width="100%" />
</p>

<p align="center">
  <img src="docs/images/reader.png" alt="AetherCast Two-Page Book Spread Reader" width="49%" />
  <img src="docs/images/cast-studio.png" alt="AetherCast 4-Tab Cast and Voices Studio Drawer" width="49%" />
</p>

<p align="center">
  <img src="docs/images/themes.png" alt="AetherCast 5-Tab Settings — Appearance and Composable Theme Customizer" width="49%" />
  <img src="docs/images/settings-ai.png" alt="AetherCast 5-Tab Settings — External AI Full-Book Script Builder" width="49%" />
</p>

> **Composable Theme System:** **5 Surface Modes** (`Light`, `Warm`, `Soft`, `Dark`, `OLED`) × **10 Accent Colors** (+ custom hex picker) **+ 8 Quick Presets** (`Obsidian`, `Midnight`, `Catppuccin`, `Nord`, `Forest`, `Sepia`, `Paper`, `OLED Black`), with automatic WCAG-contrast button ink and unified CSS-variable theming across Library, Reader, Settings, and Cast Studio.

---

## Full-Cast Audio Pipeline

<p align="center">
  <img src="docs/images/audio-studio.svg" alt="AetherCast Client-Side Audio Pipeline" width="100%" />
</p>

---

## Key Features

### Full-Cast Audio & TTS
- **Multiple TTS engines** in a dedicated Web Worker / persistent `AudioContext` pipeline:
  - **Gradium Phonon 31M** (local, ~64 MB cached in browser, 26 English voices loaded on demand)
  - **Kokoro-82M ONNX** (local neural TTS Web Worker, ~86 MB cached, voice blending)
  - **Gemini Native AI TTS** (BYOK, Smart Splice 2-speaker batching, `per_speaker` mode for guaranteed distinct voices, dynamic `45s–115s` request timeouts, daily exhausted-key memory + backup key rotation on HTTP 429/timeout, live diagnostics chip, **shared Gemini API key pool** synced between AI Casting & Voice tabs, and **Hybrid Mode** routing 3rd-person narration to local Phonon/Kokoro)
  - **Groq Orpheus TTS** (BYOK expressive voices)
  - **Custom Edge TTS Proxy** & **Browser Web Speech API** fallback
- **Zero-API-call playback controls**:
  - **True instant Pause / Resume** via `AudioContext.suspend()` / `.resume()` and `<audio>` pause — keeps the exact waveform, mood, and voice with **0 extra API calls**.
  - **Rolling 45s rewind buffer** — pressing **`-10s`** (repeatedly back through the last ~45s) or in-buffer **`+10s`** seeks instantaneously with exact highlight sync and **0 extra API calls**.
  - **Cross-chapter prefetch** — pre-synthesizes Group 0 of the next chapter while the current chapter finishes to eliminate dead air at chapter transitions.
  - **Rolling lookahead prefetch** + **OPFS offline WAV caching** with chapter timestamps and OS Media Session controls.
- **Monotonic DP (Viterbi) silence-aligned highlighting**:
  - Globally optimal silence-valley alignment prevents drift across long Gemini TTS chunks, ignoring brief comma dips and enforcing realistic per-line durations.
  - **`60ms` sync clock** with `outputLatency + baseLatency` compensation, pre-trimmed `exactSubSegments`, exact mid-chapter Smart Splice tail remapping (`remapRebuiltTailGroup`), and no early jump-ahead during inter-chunk gaps.
- **Acoustic FX, EQ & Voice Stability**:
  - **Locked narration style**: prevents action words (`roared`, `laughs`, `Boom!`) and chapter-level emotion tags from shifting the narrator's voice mid-scene.
  - **Per-character Volume Trim (`±6 dB`) & Stereo Pan**, **Master Voice EQ Presets** (`Flat`, `Warm Night`, `Crisp Speech`, `Vocal Boost`), **FX Intensity** slider (`20%–200%`), **independent SFX Volume** (`0%–150%`), **chapter transition stingers**, and an **Interactive FX Audition strip** (0 API calls using 30 bundled offline Gemini preview WAVs).
  - Internal thoughts / telepathy: airy band-limiting + slapback echo; boxed dialogue (`[...]`, `SYS`) & ancient / celestial / spirit speakers: hall reverb; whispers: subtle softening; 1st-person MC narration vs. spoken dialogue: subtle close-mic warmth vs. open-air projection.
  - FX are applied live **and** baked into newly cached/downloaded offline WAV files via `OfflineAudioContext`.
- **Real CC0 Foley SFX engine** (47+ kinds / 91 clips) including `cough`, `sword_clash`, `thunder`, `rumble`, `explosion`, `whoosh`, `flick`, `sizzle`, `kuduk`/`kudukuduk`, flexible `creak`/`creaaaak`, and fuzzy `kugugu`/`ku-gu-gu-gu` with surrounding-sentence context checks (e.g., skips `kugugugu` near laughter).
- **Ambient Scene Soundscapes** (**18 environments**: `rain`, `storm`, `snow`, `wind`, `fire`, `cave`, `forest`, `river`, `night`, `battle`, `temple`, `crowd`, `sandstorm`, `library`, `cafe`, `medieval_city`, `tavern`, `dungeon`) with a **dual-bed Ambient Mixer**, **automatic scene mix detection** (`detectAmbientMixFromText`), mid-chapter crossfades, voice-activity ducking, and speech-frequency EQ carve.
- **Balanced Mini-Player & Full Mobile Parity**:
  - Compact solid mini-player with live playback speed (`0.5x`–`3.0x` in `0.25x` steps preserving `0.85x`, **mouse-wheel** + `+`/`-`), **centered refocus button** (`LocateFixed` / `R`, works even when `autoPageTurn` is off or browsing another chapter), **`-10s` / Play-Pause / `+10s` / Stop**, and full audio tools (`Fix Speaker` `E`, `Ambient`, `Sleep`, `Focus Mode` `W`) inside `⋯` on both desktop and phone.
  - **Per-chapter progress bar by default** (toggleable to entire-book in Settings).

### AI Speaker Attribution & Cast Studio
- **BYOK free LLM providers** (Google AI Studio Gemini, Groq, OpenRouter) stored strictly in `localStorage`, plus a deterministic local JS heuristic fallback for offline use.
- **Smart Dialogue & Quote Parsing**:
  - **Multi-paragraph quote tracking** (`“…”`, `"…"`, `「…」`, `『…』`) so unclosed opening quotes stay tagged as dialogue across paragraph breaks.
  - **Voice-cue & action-beat attribution** (`with a seductive voice…`, `Jinlu Yeon-cheon strokes Cheongmun Jung-jin’s body…`), present-tense object filtering, and unlisted speaker discovery.
  - **Narrator-merge isolation**: merging the Narrator with the 1st-person MC only maps prose narration (`!isDialogue`) and internal thoughts (`mode === 't'`) — never hijacking unattributed spoken dialogue.
  - **RToC curated preset auto-upgrade** (`preset-rtoc-v8`) appends newly curated characters (including `Jinlu Yeon-cheon` & `Makli Hwang-cheon`) into existing books without overwriting user edits.
- **Built for 1,000+ chapter web novels**: Rolling 10-chapter batches, 1 chapter per API call, polite pacing + exponential backoff on HTTP 429, index-only JSON Schema tagging, sliding cast window, `sceneCast` + `activePartner` memory, and `ACTIVE_PAIR` cross-chapter tracking.
- **External AI Full-Book Script Builder (`.zip` / `.json` / `.json.gz`)**:
  - One-click **Copy Full-EPUB Prompt** pre-filled with title, author, chapter list, live 30 Gemini / 28 Kokoro / 26 Phonon voice catalogs, 18 ambient scenes, SFX kinds, POV/narrator merge rules, **per-character `actingProfile`**, **per-chapter `chapterEmotions`**, and chunking instructions asking the chatbot to output **numbered parts in a single downloadable `.zip`**.
  - Uploading the `.zip` automatically scans, merges all parts, shows a **Bundle Import Preview & Diff Modal**, and stores lazily in **OPFS**.
- **Cast & Voices Studio (`Cast | Script | QA | Glossary`)**:
  - Clean monochrome character cards with inline voice selectors, quick Play / AI / Lock controls, expandable tuning sliders (Speed, Pitch, Voice Depth `-8..+4 st`, Volume Trim, Stereo Pan, Beast preset, aliases), and First/Last-Appearance chapter jump links.
  - **Script**, **QA** (unattributed lines & 6+ same-speaker streaks + one-click **AI Re-analyze This Chapter**), and **Glossary** tabs with a 10-step global Undo stack, spoiler-safe cast filter, collapsible manual merge bar, and zero-text Cast Preset Export/Import JSON.

### Library, Organization & Reader
- **Minimalist Home Library & Drag-and-Drop Organization**:
  - Flat hairline *Continue Reading* card, **Home Screen Reading Stats strip**, **unified `Import ▾` popover** (multi-EPUB & multi-folder), **expanded Sort dropdown** (`Recent`, `Title`, `Author`, `Date Added`, `Volumes`, `Chapters`), and grid/list views.
  - **Series & Sections/Seasons**: drag a book onto another to auto-create an editable series, drag series onto another to merge, drag to reorder volumes, organize into **Sections/Seasons**, and **4-level recursive folder import** (`Root / Shelf / Series / Section / *.epub`).
  - **Full Shelves parity**: create, rename, delete, edit contained books, drag series onto shelves, **desktop right-click context menus** & **mobile long-press touch context menus**, **Up Next Queue + Next-Volume prompt**, and **opt-in Shared Series Cast**.
  - **In-app modals everywhere** (`ConfirmModal`, `BookEditModal`, `DuplicateEpubModal`, `PassphraseModal` — zero browser `alert`/`confirm`/`prompt`).
- **Navigation, Reload Persistence & Focus**:
  - **URL hash routing** (`#library`, `#shelf/<id>`, `#series/<id>`, `#settings/<tab>`, `#reader/<id>`) with **full reload persistence** and global **`ArrowLeft` / `ArrowRight`** Back/Forward history outside the reader.
  - Clickable **AetherCast** header logo → home, **non-intrusive PWA Install button** (auto-hides when installed), and **Daily Reading & Audiobook Time Limits (Hard Lock)** resetting at local midnight in your timezone.
  - **Daily Reading Goal**, **Quick Start onboarding guide (`O` / `?`)**, and full keyboard shortcuts (`?`, `1–5` Settings, `1–4` Cast, `1–3` TOC, `P` play from visible line, `R` refocus, `E` fix speaker, `W` focus mode).
- **Reader Experience**:
  - Lazy random-access EPUB loading via `foliate-js` + `@zip.js/zip.js` (never loads the entire book into memory).
  - Auto layout (2-page Book Spread on desktop, Infinite Scroll on mobile), **decluttered top bar** (`⋯` menu for Search/Bookmark/Highlights/Fullscreen), **dual-color dialogue highlighting**, **Chapter Mini-Map Dots** (Scroll & Spread), Bionic Reading, TTS Focus Dim, **spoiler-safe "Who Is This?" lookup** (`userNote` + Last Seen), glossary tooltips, **smart Wake Lock** (default ON only during auto-scroll, auto-hiding pill), footnotes, highlights & notes (**Markdown / Obsidian export**), ghost-free selection toolbar, illustration lightbox, and **full-EPUB lazy search** with progress & cancel.
  - **Importable custom fonts** (`.woff2` / `.ttf` / `.otf`) stored in IndexedDB and loaded via `FontFace` API.

### Backups, Storage & Resilience
- **Full Library Organized `.zip` Backup & Restore**:
  - Packs `backup.json` (metadata, series, sections, shelves, characters, bookmarks, highlights, glossary, stats, optional AES-GCM-256 encrypted API keys, `epubManifest`), `scripts/<bookId>.json`, and **all EPUBs organized into readable folders** (`epubs/<Shelf>/<Series>/<Title>.epub`, stored at `level: 0` for fast export/import).
  - Importing the `.zip` automatically restores every EPUB back into OPFS/IndexedDB inside its exact **Series, Sections, and Shelves** with reading progress intact (while `.zip` files without `backup.json` route straight to the AI script bundle merger).
  - Also supports selective `.json` / `.json.gz` backups (`all` / `cast` / `glossary` / `notes`) and multi-chapter audiobook `.zip` export (`manifest.json` + cached chapter WAVs).
- **Storage split**:
  - **IndexedDB (Dexie)**: `books`, `characters`, `chapterScripts`, `audioCacheIndex`, `series`, `shelves`, `bookmarks`, `highlights`, `glossary`, `customFonts`, `readingStats`.
  - **OPFS**: Raw EPUB binaries, script bundles, and stitched chapter WAV files with TOC `WAV` badges, per-chapter delete, and bulk cleanup (`Keep last 5`, `Unpin finished`, `Clear before Ch. X`).
- **Performance & Reliability**:
  - `React.lazy` + `<Suspense>` with `manualChunks` splitting (`engine-audio`, `engine-epub`, `data-presets`), `lazyWithRetry` chunk-mismatch recovery, `ErrorBoundary`, non-blocking Google Fonts, immutable Vercel cache headers, and Service Worker `v16`.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons
- **EPUB Engine:** `foliate-js` + `@zip.js/zip.js`
- **Storage:** Dexie (IndexedDB) + Origin Private File System (OPFS)
- **Local Neural TTS:** `phonon-tts` + `kokoro-js` (Web Worker / ONNX WASM)
- **Analytics:** `@vercel/analytics` + `@vercel/speed-insights`

---

## Local Development

```bash
npm install
npm run dev
```

Build & preview for production:

```bash
npm run build
npm run preview
```

Type-check and run unit tests:

```bash
npm run typecheck
npm test
```

---

## Generating a Zero-Text Cast Preset

To pre-analyze your own DRM-free EPUB locally and generate a compact, zero-text speaker-tag index:

```bash
node scripts/process-epub.mjs path/to/your-book.epub
```

---

## Privacy & Licensing Notes

- **Zero server telemetry or data storage:** All user data, books, and BYOK API keys live strictly in browser storage (`localStorage`, IndexedDB, OPFS).
- **No copyrighted novel text** is stored in this repository. Curated preset scripts contain only numeric speaker indices, delivery modes, run-length narration counts, and ambient environment labels.
- Sound effect clips under `public/sfx/` are CC0 / Public Domain audio samples.

---

## License

This project is licensed under the [MIT License](LICENSE).
