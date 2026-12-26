import { CloudRain, Pause, Play, Repeat, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react';
import type { SpeakerVoiceInfo } from '../audio/ttsEngine';
import type { TextSegment } from '../types';

const SPEED_STEPS = [0.5, 0.75, 0.85, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0];

function stepSpeed(cur: number, delta: 1 | -1): number {
  if (delta > 0) {
    return SPEED_STEPS.find((s) => s > cur + 0.01) ?? SPEED_STEPS[SPEED_STEPS.length - 1];
  }
  for (let i = SPEED_STEPS.length - 1; i >= 0; i--) {
    if (SPEED_STEPS[i] < cur - 0.01) return SPEED_STEPS[i];
  }
  return SPEED_STEPS[0];
}

interface ListenFocusOverlayProps {
  open: boolean;
  onClose: () => void;
  bookTitle: string;
  chapterTitle: string;
  segments: TextSegment[];
  activeSegmentIdx: number;
  ttsPlaying: boolean;
  globalRate: number;
  environmentLabel: string;
  getSpeakerInfo: (speakerId: string) => SpeakerVoiceInfo;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRewind10?: () => void;
  loopA?: number | null;
  loopB?: number | null;
  onToggleLoop?: () => void;
  onSpeedChange: (rate: number) => void;
}

export default function ListenFocusOverlay({
  open,
  onClose,
  bookTitle,
  chapterTitle,
  segments,
  activeSegmentIdx,
  ttsPlaying,
  globalRate,
  environmentLabel,
  getSpeakerInfo,
  onPlayPause,
  onPrev,
  onNext,
  onRewind10,
  loopA = null,
  loopB = null,
  onToggleLoop,
  onSpeedChange
}: ListenFocusOverlayProps) {
  if (!open) return null;

  const safeIdx = Math.max(0, Math.min(activeSegmentIdx, Math.max(0, segments.length - 1)));
  const prevSeg = safeIdx > 0 ? segments[safeIdx - 1] : null;
  const curSeg = segments[safeIdx] || null;
  const nextSeg = safeIdx < segments.length - 1 ? segments[safeIdx + 1] : null;
  const spk = getSpeakerInfo(curSeg?.speakerId || 'N');

  return (
    <div
      className="fixed inset-0 z-[75] bg-[var(--bg)] text-[var(--text)] flex flex-col justify-between p-5 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Listen and Follow Focus Mode"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[var(--text-muted)] truncate">{bookTitle}</p>
          <p className="text-[11px] text-[var(--text-dim)] truncate">{chapterTitle}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {environmentLabel && environmentLabel !== 'none' && (
            <span className="px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[10px] text-[var(--text-muted)] inline-flex items-center gap-1 capitalize">
              <CloudRain className="w-3 h-3" /> {environmentLabel}
            </span>
          )}
          <button
            onClick={onClose}
            aria-label="Exit focus mode"
            className="p-2 rounded-xl border border-[var(--border)] hover:bg-[var(--chip-bg)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Centered Lyrics-Style Text Stage */}
      <div className="flex-1 flex flex-col items-center justify-center max-w-2xl w-full mx-auto text-center space-y-6 py-6 overflow-hidden">
        {prevSeg && (
          <p className="text-sm sm:text-base text-[var(--text-dim)] line-clamp-2 max-w-xl leading-relaxed opacity-55">
            {prevSeg.text}
          </p>
        )}

        <div className="space-y-4">
          <span className="inline-block px-3 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[11px] font-medium text-[var(--text-muted)]">
            {spk.name}
          </span>
          <p className="text-xl sm:text-3xl font-serif leading-relaxed tracking-tight text-[var(--text)]">
            {curSeg?.text || 'Ready to listen.'}
          </p>
        </div>

        {nextSeg && (
          <p className="text-sm sm:text-base text-[var(--text-dim)] line-clamp-2 max-w-xl leading-relaxed opacity-55">
            {nextSeg.text}
          </p>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="max-w-md w-full mx-auto space-y-4 pb-[env(safe-area-inset-bottom)]">
        <div
          className="flex items-center justify-center gap-3"
          onWheel={(e) => {
            e.preventDefault();
            onSpeedChange(stepSpeed(globalRate || 1.0, e.deltaY < 0 ? 1 : -1));
          }}
        >
          <span className="text-[11px] text-[var(--text-dim)] font-mono w-10 text-right">
            {(globalRate || 1.0).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}x
          </span>
          <input
            type="range"
            aria-label="Focus mode playback speed"
            min={0}
            max={SPEED_STEPS.length - 1}
            step={1}
            value={(() => {
              let best = 0;
              let bestDist = Infinity;
              SPEED_STEPS.forEach((s, i) => {
                const d = Math.abs(s - (globalRate || 1.0));
                if (d < bestDist) { bestDist = d; best = i; }
              });
              return best;
            })()}
            onChange={(e) => onSpeedChange(SPEED_STEPS[Number(e.target.value)] ?? 1.0)}
            className="flex-1 accent-[var(--accent)]"
          />
          <span className="text-[10px] text-[var(--text-dim)] w-10">3x</span>
        </div>

        <div className="flex items-center justify-center gap-4 sm:gap-5">
          {onToggleLoop && (
            <button
              onClick={onToggleLoop}
              aria-label="Toggle A-B loop"
              title={loopA !== null && loopB !== null ? `Looping #${loopA + 1}–#${loopB + 1} (click to clear)` : loopA !== null ? `Loop A=#${loopA + 1} (click to set B)` : 'Set A-B loop start'}
              className={`px-2.5 py-2 rounded-full border text-[10px] font-mono inline-flex items-center gap-1 transition ${
                loopA !== null
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:bg-[var(--chip-hover)]'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              {loopA !== null && loopB !== null ? 'A-B' : loopA !== null ? 'A…' : 'AB'}
            </button>
          )}
          {onRewind10 && (
            <button
              onClick={onRewind10}
              aria-label="Rewind 10 seconds"
              title="Rewind 10s"
              className="p-2.5 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)] text-[var(--text-muted)]"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={onPrev}
            aria-label="Previous line"
            className="p-3 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)]"
          >
            <SkipBack className="w-5 h-5" />
          </button>
          <button
            onClick={onPlayPause}
            aria-label={ttsPlaying ? 'Pause' : 'Play'}
            className="p-5 rounded-full ar-btn-accent"
          >
            {ttsPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 fill-current ml-0.5" />}
          </button>
          <button
            onClick={onNext}
            aria-label="Next line"
            className="p-3 rounded-full border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--chip-hover)]"
          >
            <SkipForward className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
