# Project Rules: Client-Side Full-Cast EPUB Reader

## Hard Constraints
- 100% static client-side web app (Vite + React + TypeScript + Tailwind CSS). No backend server, no user accounts, no cloud database.
- EPUB engine: Use `foliate-js` + `@zip.js/zip.js` for lazy random-access chapter loading. NEVER use `epub.js`.
- Storage split:
  - IndexedDB (via Dexie): `books`, `characters`, `chapterScripts`, `audioCacheIndex` (plus `series`, `shelves`, `bookmarks`, `highlights`).
  - OPFS (Origin Private File System): raw EPUB binaries and temporary stitched chapter audio files.
- Built for 1,000+ chapter web novels: never load all chapters into memory or analyze the whole book at once.

## AI & Audio Rules
- BYOK free LLM providers (Google AI Studio Gemini, Groq, OpenRouter) stored strictly in browser storage, with local JS heuristic fallback.
- Process in rolling 10-chapter batches, 1 chapter per API call, 4-6s pacing + exponential backoff on HTTP 429.
- Index-only speaker tagging: split dialogue locally, send compact short IDs (`c1`, `c2`) and a sliding cast (main + last 15-20 chapters), return compact JSON only with native JSON Schema enforcement.
- Prioritize low-latency Gemini Flash models (`flash-lite` > non-thinking `flash` > `flash` > `pro`), disable thinking (`thinkingBudget: 0`) where supported for attribution, and avoid discontinued models (`gemini-2.0-flash`).
- TTS runs in a dedicated Web Worker (`phonon-tts` / `kokoro-js` local neural engines, plus Gemini Native AI TTS, Edge proxy, and Web Speech API fallback), using a single persistent `AudioContext` + rolling 2-3 segment lookahead prefetch queue to eliminate character-switch delay, stitching chapter audio + segment timestamps into OPFS played via `<audio>` / Web Audio + Media Session API.
