import { AlertTriangle, Check, FileJson, X } from 'lucide-react';
import type { BundleDiffSummary } from '../utils/aiBundle';

interface BundleDiffModalProps {
  open: boolean;
  title?: string;
  diff: BundleDiffSummary | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function BundleDiffModal({ open, title, diff, onCancel, onConfirm }: BundleDiffModalProps) {
  if (!open || !diff) return null;

  return (
    <div
      className="fixed inset-0 z-[92] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Preview Bundle Import"
    >
      <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px]" onClick={onCancel} />
      <div className="relative z-10 w-full max-w-md rounded-2xl ar-surface-elevated p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileJson className="w-5 h-5 text-[var(--text-muted)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold truncate">Review Script Bundle</h2>
              {title && <p className="text-[11px] text-[var(--text-dim)] truncate">{title}</p>}
            </div>
          </div>
          <button
            onClick={onCancel}
            aria-label="Cancel import"
            className="p-1.5 rounded-lg hover:bg-[var(--chip-hover)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          {[
            { label: 'New Characters', val: diff.newChars },
            { label: 'Updated Characters', val: diff.updatedChars },
            { label: 'Chapter Scripts', val: diff.chaptersCount },
            { label: 'Scene Emotions', val: diff.emotionChaptersCount },
            { label: 'Ambient Scenes', val: diff.environmentsCount },
            { label: 'Glossary / SFX Cues', val: `${diff.glossaryCount} / ${diff.sfxCuesCount}` }
          ].map((it) => (
            <div
              key={it.label}
              className="p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-between"
            >
              <span className="text-[var(--text-muted)]">{it.label}</span>
              <span className="font-mono font-semibold text-[var(--text)]">{it.val}</span>
            </div>
          ))}
        </div>

        {diff.warnings.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1 text-[11px] text-amber-300">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Notes before importing
            </p>
            {diff.warnings.map((w, i) => (
              <p key={i} className="text-[var(--text-muted)]">{w}</p>
            ))}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)]">
          <button
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg border border-[var(--border)] hover:bg-[var(--chip-bg)] text-xs font-medium"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="px-4 py-2 rounded-lg ar-btn-accent text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" /> Apply Bundle
          </button>
        </div>
      </div>
    </div>
  );
}
