import { BookCopy, X } from 'lucide-react';
import type { BookRecord } from '../types';

export type DuplicateChoice = 'skip' | 'replace' | 'keep_both';

interface DuplicateEpubModalProps {
  open: boolean;
  incomingTitle: string;
  incomingChapters: number;
  existingBook: BookRecord | null;
  remainingCount?: number;
  onChoose: (choice: DuplicateChoice) => void;
}

export default function DuplicateEpubModal({
  open,
  incomingTitle,
  incomingChapters,
  existingBook,
  remainingCount = 0,
  onChoose
}: DuplicateEpubModalProps) {
  if (!open || !existingBook) return null;

  return (
    <div
      className="fixed inset-0 z-[125] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
      onClick={() => onChoose('skip')}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl ar-surface-elevated text-[var(--text)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]">
            <BookCopy className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold">Duplicate EPUB Detected</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text)]">"{incomingTitle}"</span> ({incomingChapters} ch.) matches{' '}
              <span className="font-medium text-[var(--text)]">"{existingBook.title}"</span> ({existingBook.totalChapters} ch.) already in your library.
              {remainingCount > 0 && ` (+${remainingCount} more pending)`}
            </p>
          </div>
          <button
            onClick={() => onChoose('skip')}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--chip-hover)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2">
          <button
            onClick={() => onChoose('skip')}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--chip-hover)]"
          >
            Skip
          </button>
          <button
            onClick={() => onChoose('replace')}
            className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-[13px] font-medium text-amber-300 hover:bg-amber-500/20"
          >
            Replace
          </button>
          <button
            onClick={() => onChoose('keep_both')}
            className="rounded-xl ar-btn-accent px-3 py-2 text-[13px] font-medium"
          >
            Keep Both
          </button>
        </div>
      </div>
    </div>
  );
}
