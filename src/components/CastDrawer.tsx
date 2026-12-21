import { useState } from 'react';
import { Download, GitMerge, HardDriveDownload, Lock, RefreshCw, Unlock, Users, X } from 'lucide-react';
import type {
  AiSettings,
  AudioCacheIndexRecord,
  BookRecord,
  CharacterRecord,
  PendingMerge,
  VoiceSettings
} from '../types';
import {
  GEMINI_VOICE_POOL,
  KOKORO_DEFAULT_VOICES,
  PHONON_DEFAULT_VOICES
} from '../audio/audioUtils';

interface CastDrawerProps {
  open: boolean;
  onClose: () => void;
  activeBook: BookRecord;
  chapterIndex: number;
  characters: CharacterRecord[];
  pendingMerges: PendingMerge[];
  aiSettings: AiSettings;
  voiceSettings: VoiceSettings;
  activeModelId: string;
  availableVoices: SpeechSynthesisVoice[];
  phononVoices: string[];
  batchStatus: { running: boolean; current: number; total: number; message: string };
  audioCacheEntries: AudioCacheIndexRecord[];
  audioDownloadStatus: {
    running: boolean;
    current: number;
    total: number;
    chunkDone: number;
    chunkTotal: number;
    message: string;
  };
  onRunBatch: (startCh: number, count: number, force?: boolean) => void;
  onPauseBatch: () => void;
  onDownloadAudioBatch: (startCh: number, count: number) => void;
  onCancelAudioDownload: () => void;
  onExportChapterWav: (chapterIdx: number) => void;
  onUpdateCharacter: (charId: string, patch: Partial<CharacterRecord>) => void;
  onMergeCharacters: (fromId: string, toId: string) => void;
  onDismissMerge: (m: PendingMerge) => void;
}

export default function CastDrawer({
  open,
  onClose,
  activeBook,
  chapterIndex,
  characters,
  pendingMerges,
  aiSettings,
  voiceSettings,
  activeModelId,
  availableVoices,
  phononVoices,
  batchStatus,
  audioCacheEntries,
  audioDownloadStatus,
  onRunBatch,
  onPauseBatch,
  onDownloadAudioBatch,
  onCancelAudioDownload,
  onExportChapterWav,
  onUpdateCharacter,
  onMergeCharacters,
  onDismissMerge
}: CastDrawerProps) {
  const [mergeFromId, setMergeFromId] = useState('');
  const [mergeToId, setMergeToId] = useState('');
  const [dlCount, setDlCount] = useState(25);

  if (!open) return null;

  const phononList =
    phononVoices.length > 0
      ? phononVoices.map((id) => {
          const preset = PHONON_DEFAULT_VOICES.find((p) => p.id.toLowerCase() === id.toLowerCase());
          return preset || { id, gender: 'U' as const, tone: 'Catalog' };
        })
      : PHONON_DEFAULT_VOICES;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Cast and Batch Queue"
    >
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <aside className="relative z-10 w-96 max-w-[92vw] h-full bg-[#212121] text-[#ECECEC] p-4 flex flex-col shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <span className="font-semibold flex items-center gap-2">
            <Users className="w-5 h-5 text-[#F07178]" />
            Cast & Batch Pipeline
          </span>
          <button
            onClick={onClose}
            aria-label="Close cast drawer"
            className="p-1.5 rounded-full hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Rolling Batch Status Card */}
        <div className="p-3 rounded-xl bg-[#303030] mb-3 text-xs space-y-2 border border-white/5">
          <div className="flex justify-between items-center gap-2">
            <span className="font-semibold">{aiSettings.batchSize || 10}-Chapter Rolling Batch</span>
            <span className="px-2 py-0.5 rounded bg-[#F07178]/20 text-[#F07178] font-mono text-[10px] truncate max-w-[165px]">
              {activeModelId || (aiSettings.provider === 'local' ? 'Local Heuristics' : aiSettings.provider)}
            </span>
          </div>
          <p className="text-white/70">
            {batchStatus.running
              ? batchStatus.message
              : `Analyzed up to Ch. ${(activeBook.highestAnalyzedChapter ?? -1) + 1} / ${activeBook.totalChapters}`}
          </p>
          {batchStatus.running && batchStatus.total > 0 && (
            <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
              <div
                className="h-full bg-[#F07178] transition-all"
                style={{ width: `${Math.round((batchStatus.current / batchStatus.total) * 100)}%` }}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {!batchStatus.running ? (
              <>
                <button
                  onClick={() =>
                    onRunBatch((activeBook.highestAnalyzedChapter ?? -1) + 1, aiSettings.batchSize || 10, false)
                  }
                  disabled={(activeBook.highestAnalyzedChapter ?? -1) >= activeBook.totalChapters - 1}
                  className="px-3 py-1.5 rounded-lg bg-[#F07178] hover:bg-[#e56068] disabled:opacity-40 text-white font-medium"
                >
                  Run Next {aiSettings.batchSize || 10} Ch.
                </button>
                <button
                  onClick={() => onRunBatch(chapterIndex, 1, true)}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1"
                  title="Re-analyze current chapter"
                >
                  <RefreshCw className="w-3 h-3" /> Re-tag Ch. {chapterIndex + 1}
                </button>
              </>
            ) : (
              <button
                onClick={onPauseBatch}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-medium"
              >
                Pause
              </button>
            )}
          </div>
        </div>

        {/* Offline Audio Downloader (Pin stitched WAV chapters in OPFS) */}
        {(() => {
          const pinnedEntries = audioCacheEntries.filter((e) => e.pinned);
          const pinnedMb = (
            pinnedEntries.reduce((s, e) => s + (e.sizeBytes || 0), 0) /
            (1024 * 1024)
          ).toFixed(1);
          const curCached = audioCacheEntries.find((e) => e.chapterIndex === chapterIndex);
          const chPct =
            audioDownloadStatus.total > 0
              ? Math.round(
                  (((audioDownloadStatus.current - 1) +
                    (audioDownloadStatus.chunkTotal > 0
                      ? audioDownloadStatus.chunkDone / audioDownloadStatus.chunkTotal
                      : 0)) /
                    audioDownloadStatus.total) *
                    100
                )
              : 0;
          return (
            <div className="p-3 rounded-xl bg-[#2B2B2B] mb-3 text-xs space-y-2 border border-white/10">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5">
                  <HardDriveDownload className="w-3.5 h-3.5 text-[#5C9CE6]" />
                  Offline Audio Download
                </span>
                <span className="text-[10px] text-white/55 font-mono">
                  {pinnedEntries.length} saved · {pinnedMb} MB
                </span>
              </div>

              {audioDownloadStatus.running ? (
                <div className="space-y-1.5">
                  <p className="text-white/80 text-[11px]">{audioDownloadStatus.message}</p>
                  <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                    <div
                      className="h-full bg-[#5C9CE6] transition-all"
                      style={{ width: `${Math.max(4, Math.min(100, chPct))}%` }}
                    />
                  </div>
                  <button
                    onClick={onCancelAudioDownload}
                    className="px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-medium"
                  >
                    Cancel Download
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Chapters to download"
                    value={dlCount}
                    onChange={(e) => setDlCount(Number(e.target.value))}
                    className="bg-[#212121] border border-white/10 px-2 py-1.5 rounded-lg outline-none"
                  >
                    <option value={1}>This ch. (1)</option>
                    <option value={5}>Next 5 ch.</option>
                    <option value={10}>Next 10 ch.</option>
                    <option value={25}>Next 25 ch.</option>
                  </select>
                  <button
                    onClick={() => onDownloadAudioBatch(chapterIndex, dlCount)}
                    className="px-3 py-1.5 rounded-lg bg-[#5C9CE6] hover:bg-[#4b8bd5] text-white font-medium"
                  >
                    Save Offline
                  </button>
                  {curCached && (
                    <button
                      onClick={() => onExportChapterWav(chapterIndex)}
                      title="Export current chapter WAV to device"
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> .wav
                    </button>
                  )}
                </div>
              )}
              {voiceSettings.engine === 'webspeech' && (
                <p className="text-[10px] text-amber-300/85">
                  Tip: Select Phonon 31M or Kokoro-82M in Settings for fast unlimited offline downloads.
                </p>
              )}
            </div>
          );
        })()}

        {/* Safe Merge Gating Banners */}
        {pendingMerges.map((m) => (
          <div
            key={`${m.fromId}_${m.toId}`}
            className="mb-3 p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs"
          >
            <p className="font-semibold text-amber-300 flex items-center gap-1.5">
              <GitMerge className="w-3.5 h-3.5" />
              Possible Same Character: Merge?
            </p>
            <p className="mt-1 text-white/85">
              Merge <strong>"{m.fromName}"</strong> → <strong>"{m.toName}"</strong>
            </p>
            {m.reason && <p className="text-[11px] text-amber-200/75 mt-0.5">{m.reason}</p>}
            <div className="mt-2 flex gap-2">
              <button
                onClick={() => onMergeCharacters(m.fromId, m.toId)}
                className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium"
              >
                Approve Merge
              </button>
              <button
                onClick={() => onDismissMerge(m)}
                className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15"
              >
                Dismiss
              </button>
            </div>
          </div>
        ))}

        {/* Character Roster */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden space-y-2 pr-1">
          {characters.length === 0 && (
            <p className="text-xs text-white/50 text-center py-8">
              Characters appear automatically as chapters are analyzed.
            </p>
          )}
          {characters.map((c) => (
            <div key={c.characterId} className="p-3 rounded-xl bg-[#2B2B2B] text-xs space-y-2 border border-white/5">
              <div className="flex justify-between items-center gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-sm truncate block">
                    {c.canonicalName}{' '}
                    <span className="text-[11px] text-white/45 font-normal">
                      ({c.traits?.gender || 'U'} · {c.lineCount || 0} lines)
                    </span>
                  </span>
                  {c.aliases && c.aliases.length > 0 && (
                    <span className="text-[10px] text-white/45 truncate block">
                      aka {c.aliases.join(', ')}
                    </span>
                  )}
                </div>
                <button
                  onClick={() => onUpdateCharacter(c.characterId, { isUserLocked: !c.isUserLocked })}
                  aria-label={c.isUserLocked ? 'Unlock character voice' : 'Lock character voice'}
                  title={c.isUserLocked ? 'Locked (protected from auto-overwrite)' : 'Click to lock voice'}
                  className={`p-1.5 rounded-lg hover:bg-white/10 ${c.isUserLocked ? 'text-[#F07178]' : 'text-white/40'}`}
                >
                  {c.isUserLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                </button>
              </div>

              {voiceSettings.engine === 'gemini_tts' && (
                <select
                  aria-label={`Gemini voice for ${c.canonicalName}`}
                  value={c.geminiVoice || 'Puck'}
                  onChange={(e) => onUpdateCharacter(c.characterId, { geminiVoice: e.target.value, isUserLocked: true })}
                  className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
                >
                  {GEMINI_VOICE_POOL.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.id} ({g.gender} · {g.tone})
                    </option>
                  ))}
                </select>
              )}

              {voiceSettings.engine === 'phonon' && (
                <select
                  aria-label={`Phonon 31M voice for ${c.canonicalName}`}
                  value={c.phononVoice || 'Harper'}
                  onChange={(e) => onUpdateCharacter(c.characterId, { phononVoice: e.target.value, isUserLocked: true })}
                  className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
                >
                  {phononList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id} {p.tone ? `(${p.tone})` : ''}
                    </option>
                  ))}
                </select>
              )}

              {voiceSettings.engine === 'kokoro' && (
                <select
                  aria-label={`Kokoro voice for ${c.canonicalName}`}
                  value={c.kokoroVoice || 'af_heart'}
                  onChange={(e) => onUpdateCharacter(c.characterId, { kokoroVoice: e.target.value, isUserLocked: true })}
                  className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
                >
                  {KOKORO_DEFAULT_VOICES.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.id} ({k.tone})
                    </option>
                  ))}
                </select>
              )}

              {(voiceSettings.engine === 'webspeech' || voiceSettings.engine === 'edge') && (
                <select
                  aria-label={`Voice for ${c.canonicalName}`}
                  value={c.voiceId || ''}
                  onChange={(e) => onUpdateCharacter(c.characterId, { voiceId: e.target.value, isUserLocked: true })}
                  className="w-full px-2 py-1.5 rounded bg-[#212121] border border-white/10 outline-none"
                >
                  <option value="">Default Voice</option>
                  {availableVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name}
                    </option>
                  ))}
                </select>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1 text-[10px] text-white/65">
                <label className="min-w-0 space-y-1 block">
                  <div className="flex items-center justify-between">
                    <span>Speed</span>
                    <span className="font-mono text-white/85">{(c.speed || 1).toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.7"
                    max="1.5"
                    step="0.05"
                    value={c.speed || 1.0}
                    onChange={(e) => onUpdateCharacter(c.characterId, { speed: Number(e.target.value) })}
                    className="w-full min-w-0 block accent-[#F07178]"
                  />
                </label>
                <label className="min-w-0 space-y-1 block">
                  <div className="flex items-center justify-between">
                    <span>Pitch</span>
                    <span className="font-mono text-white/85">{(c.pitch || 1).toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min="0.7"
                    max="1.4"
                    step="0.05"
                    value={c.pitch || 1.0}
                    onChange={(e) => onUpdateCharacter(c.characterId, { pitch: Number(e.target.value) })}
                    className="w-full min-w-0 block accent-[#F07178]"
                  />
                </label>
              </div>
            </div>
          ))}
        </div>

        {/* Manual Character Merge Bar */}
        {characters.length >= 2 && (
          <div className="pt-3 mt-2 border-t border-white/10 text-xs flex gap-1.5">
            <select
              aria-label="Merge from character"
              value={mergeFromId}
              onChange={(e) => setMergeFromId(e.target.value)}
              className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#303030] outline-none"
            >
              <option value="">From...</option>
              {characters.map((c) => (
                <option key={c.characterId} value={c.characterId}>
                  {c.canonicalName}
                </option>
              ))}
            </select>
            <select
              aria-label="Merge into character"
              value={mergeToId}
              onChange={(e) => setMergeToId(e.target.value)}
              className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#303030] outline-none"
            >
              <option value="">Into...</option>
              {characters.map((c) => (
                <option key={c.characterId} value={c.characterId}>
                  {c.canonicalName}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                if (mergeFromId && mergeToId && mergeFromId !== mergeToId) {
                  onMergeCharacters(mergeFromId, mergeToId);
                  setMergeFromId('');
                  setMergeToId('');
                }
              }}
              className="px-3 py-1.5 rounded bg-[#F07178] hover:bg-[#e56068] text-white font-medium"
            >
              Merge
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
