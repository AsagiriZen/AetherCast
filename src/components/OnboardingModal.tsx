import { useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Headphones, Keyboard, Sparkles, X } from 'lucide-react';

interface OnboardingModalProps {
  open: boolean;
  onClose: () => void;
  onOpenShortcuts?: () => void;
}

const STEPS = [
  {
    icon: BookOpen,
    title: 'Welcome to AetherReads',
    body: 'A 100% local, private full-cast EPUB reader built for 1,000+ chapter web novels. No accounts, no servers — your books, casts, highlights, and cached audio stay strictly in your browser.'
  },
  {
    icon: Headphones,
    title: 'Full-Cast Audio & Voices',
    body: 'Tap the speaker button in any chapter to listen with distinct character voices (local Phonon 31M, Kokoro-82M, or BYOK Gemini TTS), ambient soundscapes, real CC0 SFX, and 1st-person close-mic narration vs. projected dialogue contrast.'
  },
  {
    icon: Sparkles,
    title: 'Cast Studio & AI Bundles',
    body: 'Open Cast & Voices (C) to tweak speed, pitch, bass depth, acting profiles, QA dialogue lines, or copy our Full-EPUB Prompt to analyze an entire book externally into one shareable .json bundle with zero API cost.'
  },
  {
    icon: Keyboard,
    title: 'Fast Controls & Free Browsing',
    body: 'Scroll freely or check other chapters anytime while audio keeps playing — press Jump to Narration on the mini-player (or R) to snap back. Scroll your mouse wheel over the speed pill for 0.5x–3x playback. Press ? anytime to reopen this guide or shortcuts.'
  }
];

export const ONBOARDING_STORAGE_KEY = 'aether_onboarding_seen_v1';

export default function OnboardingModal({ open, onClose, onOpenShortcuts }: OnboardingModalProps) {
  const [step, setStep] = useState(0);
  if (!open) return null;

  const cur = STEPS[step];
  const Icon = cur.icon;
  const isLast = step === STEPS.length - 1;

  const finish = () => {
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // Ignore
    }
    setStep(0);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quick Start Guide"
    >
      <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px]" onClick={finish} />
      <div className="relative z-10 w-full max-w-md rounded-2xl ar-surface-elevated p-6 space-y-5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-mono text-[var(--text-dim)] uppercase tracking-wider">
            Quick Start · {step + 1} / {STEPS.length}
          </span>
          <button
            onClick={finish}
            aria-label="Close guide"
            className="p-1.5 rounded-lg hover:bg-[var(--chip-hover)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center text-[var(--text)]">
            <Icon className="w-5 h-5" />
          </div>
          <h2 className="text-lg font-semibold tracking-tight">{cur.title}</h2>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">{cur.body}</p>
        </div>

        <div className="flex items-center gap-1.5">
          {STEPS.map((_, i) => (
            <button
              key={i}
              aria-label={`Go to step ${i + 1}`}
              onClick={() => setStep(i)}
              className={`h-1 rounded-full transition-all ${
                i === step ? 'w-6 bg-[var(--accent)]' : 'w-2 bg-[var(--chip-hover)]'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[var(--border)]">
          <button
            onClick={() => {
              finish();
              onOpenShortcuts?.();
            }}
            className="text-xs text-[var(--text-dim)] hover:text-[var(--text)]"
          >
            Keyboard shortcuts
          </button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                className="px-3 py-1.5 rounded-lg border border-[var(--border)] hover:bg-[var(--chip-bg)] text-xs font-medium inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Back
              </button>
            )}
            <button
              onClick={() => (isLast ? finish() : setStep((s) => s + 1))}
              className="px-4 py-1.5 rounded-lg ar-btn-accent text-xs font-semibold inline-flex items-center gap-1"
            >
              {isLast ? 'Get Started' : 'Next'}
              {!isLast && <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
