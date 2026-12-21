import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  context: 'library' | 'reader' | 'settings';
}

const READER_GROUPS = [
  {
    title: 'Reading & Pages',
    items: [
      { keys: '← / →', desc: 'Previous / Next page spread (or chapter in Infinite Scroll)' },
      { keys: '[ / ] or Shift+←/→', desc: 'Jump directly to Previous / Next chapter' },
      { keys: '↑ / ↓ or J / K', desc: 'Scroll up / down (Infinite Scroll) or turn page (Spread)' },
      { keys: 'PgUp / PgDn', desc: 'Jump one viewport or page spread' },
      { keys: 'Home / End', desc: 'Jump to start / end of chapter' },
      { keys: 'Space / Shift+Space', desc: 'Play/Pause TTS or Auto-Scroll, else next/prev page' }
    ]
  },
  {
    title: 'Audio, Layout & Controls',
    items: [
      { keys: 'P', desc: 'Toggle Full-Cast Audio (Read Aloud) Play / Pause' },
      { keys: 'A', desc: 'Toggle smooth Auto-Scroll' },
      { keys: '+ / -', desc: 'Adjust Auto-Scroll speed (or TTS speed when active)' },
      { keys: 'L', desc: 'Toggle Book Spread (Paginated) ↔ Infinite Scroll' },
      { keys: 'F', desc: 'Toggle Fullscreen' },
      { keys: 'H', desc: 'Show / Hide reader bars' },
      { keys: 'D', desc: 'Open Aa Display Settings' },
      { keys: 'T', desc: 'Open TOC / Highlights / Bookmarks (1 / 2 / 3 tabs)' },
      { keys: 'C', desc: 'Open Cast & 10-Chapter Batch Drawer' },
      { keys: 'B', desc: 'Add Bookmark at current position' },
      { keys: '/ or Ctrl+K', desc: 'Search inside book' },
      { keys: 'S / G', desc: 'Open Settings / Return to Library' },
      { keys: 'Esc', desc: 'Close active overlay, popover, or Lightbox' }
    ]
  }
];

const LIBRARY_GROUPS = [
  {
    title: 'Library Navigation',
    items: [
      { keys: '← / → / ↑ / ↓', desc: 'Move keyboard focus across books & series' },
      { keys: 'Enter', desc: 'Open focused book or series' },
      { keys: 'Backspace / Alt+←', desc: 'Exit series back to All Books' },
      { keys: 'C', desc: 'Resume Continue Reading book' },
      { keys: '/ or Ctrl+K', desc: 'Focus library search bar' },
      { keys: 'V', desc: 'Toggle Grid / List view' },
      { keys: 'G', desc: 'Toggle Group by Series' },
      { keys: 'I', desc: 'Import .epub files' },
      { keys: 'M', desc: 'Open Library drawer' },
      { keys: 'S', desc: 'Open Settings' },
      { keys: '?', desc: 'Toggle this shortcuts guide' }
    ]
  }
];

export default function ShortcutsModal({ open, onClose, context }: ShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const groups = context === 'library' ? LIBRARY_GROUPS : READER_GROUPS;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
    >
      <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[#2B2B2B] text-[#ECECEC] border border-white/10 shadow-2xl p-5">
        <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/10">
          <div className="flex items-center gap-2 font-semibold text-base">
            <Keyboard className="w-5 h-5 text-[#F07178]" />
            <span>Keyboard Shortcuts</span>
          </div>
          <button
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="p-1.5 rounded-full hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-5">
          {groups.map((grp) => (
            <div key={grp.title}>
              <h3 className="text-[11px] uppercase tracking-wider font-semibold text-[#F07178] mb-2">
                {grp.title}
              </h3>
              <div className="divide-y divide-white/5 rounded-xl bg-[#212121]/70">
                {grp.items.map((it) => (
                  <div key={it.keys} className="px-3.5 py-2 flex items-center justify-between gap-4 text-xs">
                    <span className="text-white/80">{it.desc}</span>
                    <kbd className="px-2 py-0.5 rounded bg-[#383838] border border-white/15 font-mono text-[11px] whitespace-nowrap text-white">
                      {it.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <p className="mt-4 text-[11px] text-white/45 text-center">
          Press <kbd className="px-1.5 py-0.5 rounded bg-[#383838] font-mono">?</kbd> anytime to open or close this guide.
        </p>
      </div>
    </div>
  );
}
