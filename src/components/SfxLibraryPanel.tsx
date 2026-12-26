import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Play, Search, Square, Volume2 } from 'lucide-react';
import {
  EXTRA_SFX_FILES,
  SFX_CATALOG,
  playSfxFilePreview,
  playSfxPreview,
  stopSfxPreview,
  type SfxCategory,
  type SfxKind
} from '../audio/sfxEngine';
import type { VoiceSettings } from '../types';

type KwangStyle = NonNullable<VoiceSettings['kwangStyle']>;

const KWANG_KIND_MAP: Partial<Record<SfxKind, KwangStyle>> = {
  metal_hit: 'metal_hit',
  anvil: 'anvil',
  sword_clash: 'clash',
  gong: 'gong',
  boom: 'boom'
};

interface SfxLibraryPanelProps {
  kwangStyle: KwangStyle;
  onSelectKwangStyle: (style: KwangStyle) => void;
}

const CATEGORIES: Array<{ id: 'all' | SfxCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'combat', label: 'Combat' },
  { id: 'elements', label: 'Elements' },
  { id: 'objects', label: 'Objects' },
  { id: 'vocals', label: 'Vocals' }
];

export default function SfxLibraryPanel({ kwangStyle, onSelectKwangStyle }: SfxLibraryPanelProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | SfxCategory>('all');
  const [playingId, setPlayingId] = useState<string | null>(null);

  useEffect(() => () => stopSfxPreview(), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SFX_CATALOG.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.kind.toLowerCase().includes(q) ||
        entry.label.toLowerCase().includes(q) ||
        entry.triggers.toLowerCase().includes(q) ||
        (entry.contextNote || '').toLowerCase().includes(q) ||
        entry.files.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [query, category]);

  const totalUniqueFiles = useMemo(() => {
    const s = new Set<string>(EXTRA_SFX_FILES);
    for (const e of SFX_CATALOG) for (const f of e.files) s.add(f);
    return s.size;
  }, []);

  const togglePlayKind = async (kind: SfxKind, repeats = 1) => {
    const id = `kind:${kind}`;
    if (playingId === id) {
      stopSfxPreview();
      setPlayingId(null);
      return;
    }
    setPlayingId(id);
    const ok = await playSfxPreview(kind, repeats, () => {
      setPlayingId((cur) => (cur === id ? null : cur));
    });
    if (!ok) setPlayingId((cur) => (cur === id ? null : cur));
  };

  const togglePlayFile = (file: string) => {
    const id = `file:${file}`;
    if (playingId === id) {
      stopSfxPreview();
      setPlayingId(null);
      return;
    }
    setPlayingId(id);
    const ok = playSfxFilePreview(file, () => {
      setPlayingId((cur) => (cur === id ? null : cur));
    });
    if (!ok) setPlayingId((cur) => (cur === id ? null : cur));
  };

  return (
    <div className="rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] overflow-hidden text-xs">
      <button
        type="button"
        onClick={() => {
          if (open) {
            stopSfxPreview();
            setPlayingId(null);
          }
          setOpen((v) => !v);
        }}
        className="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/5 transition-colors text-left"
      >
        <span className="flex items-center gap-2 font-medium text-white/90">
          <Volume2 className="w-4 h-4 text-[var(--accent)]" />
          SFX Library & Sound Tester
          <span className="text-[10px] font-mono text-white/50">
            ({SFX_CATALOG.length} sounds · {totalUniqueFiles} files)
          </span>
        </span>
        <span className="flex items-center gap-1.5 text-[11px] text-white/55">
          {open ? 'Hide' : 'Audition'}
          {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </span>
      </button>

      {open && (
        <div className="border-t border-white/10 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by word (kwang, cough, kugugugu, chalalak)..."
                aria-label="Filter SFX library"
                className="w-full pl-8 pr-2.5 py-1.5 rounded bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-[11px] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {CATEGORIES.map((c) => {
                const active = category === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`px-2 py-1 rounded text-[10px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto space-y-1.5 pr-1">
            {filtered.map((entry) => {
              const kindId = `kind:${entry.kind}`;
              const isKindPlaying = playingId === kindId;
              const kwangOption = KWANG_KIND_MAP[entry.kind];
              const isCurrentKwang = kwangOption && kwangStyle === kwangOption;

              return (
                <div
                  key={entry.kind}
                  className="p-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] flex flex-col gap-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => togglePlayKind(entry.kind, entry.previewRepeats || 1)}
                        aria-label={`${isKindPlaying ? 'Stop' : 'Play'} ${entry.label}`}
                        className={`shrink-0 w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                          isKindPlaying
                            ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                            : 'bg-white/10 hover:bg-white/20 text-white'
                        }`}
                      >
                        {isKindPlaying ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-white/95">{entry.label}</span>
                          <span className="text-[10px] font-mono text-white/40">{entry.kind}</span>
                          <span className="px-1.5 py-0.5 rounded bg-white/5 text-[9px] uppercase tracking-wide text-white/50">
                            {entry.category}
                          </span>
                        </div>
                        <p className="text-[10px] text-white/60 leading-snug mt-0.5">
                          <span className="text-white/40">Words:</span> {entry.triggers}
                        </p>
                        {entry.contextNote && (
                          <p className="text-[10px] text-white/45 leading-snug">{entry.contextNote}</p>
                        )}
                      </div>
                    </div>

                    {kwangOption && (
                      <button
                        type="button"
                        onClick={() => onSelectKwangStyle(kwangOption)}
                        className={`shrink-0 px-2 py-1 rounded text-[10px] font-medium transition-colors ${
                          isCurrentKwang
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40'
                            : 'bg-white/5 text-white/65 hover:bg-white/10 border border-white/10'
                        }`}
                      >
                        {isCurrentKwang ? 'Active Kwang' : 'Use for Kwang'}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1 pl-9">
                    {entry.files.map((file) => {
                      const fileId = `file:${file}`;
                      const isFilePlaying = playingId === fileId;
                      return (
                        <button
                          key={file}
                          type="button"
                          onClick={() => togglePlayFile(file)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono flex items-center gap-1 transition-colors ${
                            isFilePlaying
                              ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                              : 'bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] border border-[var(--border)]'
                          }`}
                        >
                          {isFilePlaying ? (
                            <Square className="w-2.5 h-2.5 fill-current" />
                          ) : (
                            <Play className="w-2.5 h-2.5 fill-current" />
                          )}
                          {file}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {filtered.length === 0 && (
              <p className="text-center text-white/45 py-4 text-[11px]">No matching SFX found.</p>
            )}
          </div>

          <div className="pt-1.5 border-t border-white/5 flex flex-wrap items-center gap-1.5 text-[10px] text-white/45">
            <span>Unused bundled clips (screams, pain & grunts kept on TTS):</span>
            {EXTRA_SFX_FILES.map((file) => {
              const fileId = `file:${file}`;
              const isFilePlaying = playingId === fileId;
              return (
                <button
                  key={file}
                  type="button"
                  onClick={() => togglePlayFile(file)}
                  className={`px-1.5 py-0.5 rounded font-mono flex items-center gap-1 ${
                    isFilePlaying
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {isFilePlaying ? <Square className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current" />}
                  {file}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
