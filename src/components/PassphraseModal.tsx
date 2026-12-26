import { useEffect, useState } from 'react';
import { KeyRound, X } from 'lucide-react';

interface PassphraseModalProps {
  open: boolean;
  title?: string;
  message?: string;
  onSubmit: (passphrase: string | null) => void;
}

export default function PassphraseModal({
  open,
  title = 'Encrypted API Keys',
  message = 'This backup includes encrypted API keys. Enter your passphrase to restore them, or skip to restore books and casts only.',
  onSubmit
}: PassphraseModalProps) {
  const [value, setValue] = useState('');

  useEffect(() => {
    if (open) setValue('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onSubmit(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onSubmit]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[125] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
      onClick={() => onSubmit(null)}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(value.trim() || null);
        }}
        className="w-full max-w-sm rounded-2xl ar-surface-elevated text-[var(--text)] p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]">
            <KeyRound className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold">{title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{message}</p>
          </div>
          <button
            type="button"
            onClick={() => onSubmit(null)}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--chip-hover)] hover:text-[var(--text)]"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <input
          autoFocus
          type="password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Passphrase…"
          className="w-full ar-input rounded-xl px-3 py-2 text-xs"
        />

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onSubmit(null)}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--chip-hover)]"
          >
            Skip Keys
          </button>
          <button
            type="submit"
            className="rounded-xl ar-btn-accent px-4 py-2 text-xs font-semibold"
          >
            Unlock &amp; Restore
          </button>
        </div>
      </form>
    </div>
  );
}
