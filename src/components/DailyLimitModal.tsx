import { Clock, Headphones, Lock, Settings } from 'lucide-react';
import { getTimeUntilLocalMidnight } from '../utils/dailyLimits';

interface DailyLimitModalProps {
  kind: 'read' | 'audio' | null;
  limitMin: number;
  onClose: () => void;
  onOpenSettings: () => void;
}

export default function DailyLimitModal({
  kind,
  limitMin,
  onClose,
  onOpenSettings
}: DailyLimitModalProps) {
  if (!kind) return null;
  const resetIn = getTimeUntilLocalMidnight();
  const isAudio = kind === 'audio';

  return (
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        className="w-full max-w-sm rounded-2xl ar-surface-elevated text-[var(--text)] p-6 text-center space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/10 text-amber-400">
          {isAudio ? <Headphones className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
        </div>

        <div className="space-y-1.5">
          <h3 className="text-base font-semibold">
            {isAudio ? 'Daily Audiobook Limit Reached' : 'Daily Reading Limit Reached'}
          </h3>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {isAudio
              ? `You've hit your ${limitMin}-minute daily audiobook listening limit. Playback is paused until tomorrow.`
              : `You've hit your ${limitMin}-minute daily reading limit. Books and series are locked until tomorrow.`}
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-[11px] font-mono text-[var(--text-muted)]">
          <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
          Resets at local midnight (in {resetIn})
        </div>

        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            onClick={onOpenSettings}
            className="px-3.5 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--chip-hover)] text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Settings className="w-3.5 h-3.5" /> Settings
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl ar-btn-accent text-xs font-semibold"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
}
