<p align="center">
  <img src="docs/images/banner.jpg" alt="AetherReads — Full-Cast EPUB Reader" width="100%" />
</p>

<h1 align="center">AetherReads</h1>

<p align="center">
  A <strong>100% static, client-side full-cast EPUB reader</strong> built for 1,000+ chapter web novels.<br />
  No backend server, no accounts, and no cloud database — your books, API keys, highlights, cast presets, and cached audio stay strictly in your browser.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License: MIT" />
</p>

---

## Preview

<p align="center">
  <img src="docs/images/reader-showcase.jpg" alt="AetherReads Desktop Book Spread and Mobile Scrolled Reader Showcase" width="100%" />
</p>

---

## Full-Cast Audio Pipeline

<p align="center">
  <img src="docs/images/audio-studio.jpg" alt="AetherReads Full-Cast Audio Pipeline — EPUB to Multi-Voice TTS, Foley SFX, Ambient Soundscapes, and Master Audio" width="100%" />
</p>

```mermaid
flowchart LR
    A["EPUB File (OPFS)"] --> B["foliate-js + @zip.js/zip.js"]
    B --> C["Chapter Segments"]
    C --> D["BYOK LLM / Local Heuristic<br/>(ACTIVE_PAIR + Scene Memory)"]
    D --> E["Character Voice Cast<br/>(IndexedDB / Dexie)"]
    D --> F["Scene Environment<br/>(12 Ambient Profiles)"]
    E --> G["TTS Worker / Gemini TTS<br/>(Phonon / Kokoro / Orpheus)"]
    F --> H["Ambient Soundscapes"]
    C --> I["CC0 Foley SFX Engine"]
    G --> J["Acoustic FX + OfflineAudioContext<br/>(Thought Echo / Box & Deity Reverb)"]
    H --> K["AudioContext / OPFS WAV"]
    I --> K
    J --> K
```

---

## Key Features

### Full-Cast Audio & TTS
- **Multiple TTS engines** in a dedicated Web Worker / persistent `AudioContext` pipeline:
  - **Gradium Phonon 31M** (local, ~64 MB cached in browser, 26 English voices loaded on demand)
  - **Kokoro-82M ONNX** (local neural TTS Web Worker, ~86 MB cached)
  - **Gemini Native AI TTS** (BYOK, multi-speaker 2-voice batching, `per_speaker` mode for guaranteed distinct voices, backup key rotation on HTTP 429, live diagnostics chip, and **Hybrid Mode** routing 3rd-person narration to local Phonon/Kokoro)
  - **Groq Orpheus TTS** (BYOK expressive voices)
  - **Custom Edge TTS Proxy** & **Browser Web Speech API** fallback
- **Rolling lookahead prefetch** + **OPFS offline WAV caching** with chapter timestamps and OS Media Session controls.
- **Acoustic FX** with configurable **FX Intensity** slider (20%–200%):
  - Internal thoughts / telepathy: airy band-limiting + slapback echo
  - Boxed dialogue (`[...]`, `SYS`) & ancient / celestial / spirit speakers: hall reverb
  - Whispers: subtle softening
  - FX are applied live **and** baked into newly cached/downloaded offline WAV files via `OfflineAudioContext`.
- **Real CC0 Foley SFX engine** (cough, sword clash, thunder, rumble, explosion, `swoosh`/`whoosh`/`fwoosh`, Korean onomatopoeia) with surrounding-sentence context checks (e.g., skips `kugugugu` near laughter).
- **Ambient Scene Soundscapes** (12 environments: `rain`, `storm`, `snow`, `wind`, `fire`, `cave`, `forest`, `river`, `night`, `battle`, `temple`, `crowd`) with automatic scene detection, manual override, and volume control.
- **Player conveniences**: Live playback speed pill (`0.85x`–`2.0x` + `+`/`-` shortcuts), sleep timer / end-of-chapter pause with 5s fade-out (fading voices and ambience together), and Wi-Fi background auto-caching (strictly local Phonon/Kokoro).

### AI Speaker Attribution & Cast Studio
- **BYOK free LLM providers** (Google AI Studio Gemini, Groq, OpenRouter) stored strictly in `localStorage`, plus a deterministic local JS heuristic fallback for offline use.
- **Built for 1,000+ chapter web novels**: Rolling 10-chapter batches, 1 chapter per API call, polite pacing + exponential backoff on HTTP 429, index-only JSON Schema tagging, sliding cast window, and `ACTIVE_PAIR` cross-chapter conversation memory.
- **Scene-level conversation memory**: Tracks `sceneCast` + `activePartner` across inner monologues and silence beats, resetting only on explicit scene breaks or long gaps, and classifies chapter ambient environment (`env`) directly from context.
- **Cast Drawer (`Cast | QA Review | Glossary`)**:
  - Dialogue QA Review flags unattributed lines and 6+ same-speaker streaks with quick dropdown reassignment.
  - One-click **AI Re-analyze This Chapter** (`llm-override`, works even on preset books).
  - 10-step undo stack for speaker edits & character merges.
  - **Pronunciation Dictionary (Glossary)** applied strictly before TTS (display text is untouched), with RToC cultivation defaults.
  - Spoiler-safe cast filter (`firstSeenChapter`), First/Last-Appearance chapter jump pills, and zero-text Cast Preset Export/Import JSON.

### Reader & Storage
- **Lazy random-access EPUB loading** via `foliate-js` + `@zip.js/zip.js` (never loads the entire book into memory).
- **Responsive layouts**: Auto (2-page Book Spread on desktop, Infinite Scroll on mobile), custom themes, Bionic Reading, TTS Focus Dim, auto-scroll, footnotes, highlights & notes, bookmarks, illustration lightbox, and full keyboard shortcuts (`?`).
- **Full-EPUB lazy search** across all unloaded chapters with progress bar & cancel.
- **Reading stats** (word count, est. time left, daily streak, total reading minutes).
- **Importable custom fonts** (`.woff2` / `.ttf` / `.otf`) stored in IndexedDB and loaded via `FontFace` API.
- **Storage split**:
  - **IndexedDB (Dexie)**: `books`, `characters`, `chapterScripts`, `audioCacheIndex`, `series`, `shelves`, `bookmarks`, `highlights`, `glossary`, `customFonts`, `readingStats`.
  - **OPFS**: Raw EPUB binaries and stitched chapter WAV files, with TOC `WAV` badges, per-chapter delete, and bulk cleanup (`Keep last 5`, `Unpin finished`, `Clear before Ch. X`).
- **Selective & compressed backups** (`all` / `cast` / `glossary` / `notes`, optional `.json.gz` via `CompressionStream`).

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons
- **EPUB Engine:** `foliate-js` + `@zip.js/zip.js`
- **Storage:** Dexie (IndexedDB) + Origin Private File System (OPFS)
- **Local Neural TTS:** `phonon-tts` + `kokoro-js` (Web Worker / ONNX WASM)

---

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

Type-check only:

```bash
npm run typecheck
```

---

## Generating a Zero-Text Cast Preset

To pre-analyze your own DRM-free EPUB locally and generate a compact, zero-text speaker-tag index:

```bash
node scripts/process-epub.mjs path/to/your-book.epub
```

---

## Privacy & Licensing Notes

- **Zero server telemetry or storage:** All user data and BYOK API keys live strictly in browser storage (`localStorage`, IndexedDB, OPFS).
- **No copyrighted novel text** is stored in this repository. Curated preset scripts contain only numeric speaker indices, delivery modes, run-length narration counts, and ambient environment labels.
- Sound effect clips under `public/sfx/` are CC0 / Public Domain audio samples.

---

## License

This project is licensed under the [MIT License](LICENSE).
