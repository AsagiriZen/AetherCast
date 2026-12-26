import { useEffect, useRef, useState } from 'react';
import { ImagePlus, ListPlus, RotateCcw, X } from 'lucide-react';
import type { BookRecord } from '../types';

interface BookEditModalProps {
  book: BookRecord | null;
  onClose: () => void;
  onSave: (
    book: BookRecord,
    patch: Partial<Pick<BookRecord, 'title' | 'author' | 'status' | 'coverDataUrl' | 'queuedAt'>>
  ) => void;
}

async function resizeCoverToJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = url;
    });
    const maxW = 480;
    const maxH = 720;
    const scale = Math.min(1, maxW / img.width, maxH / img.height);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#111114';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.84);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function BookEditModal({ book, onClose, onSave }: BookEditModalProps) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [status, setStatus] = useState<'unread' | 'reading' | 'finished'>('unread');
  const [coverDataUrl, setCoverDataUrl] = useState('');
  const [queued, setQueued] = useState(false);
  const [coverError, setCoverError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!book) return;
    setTitle(book.title);
    setAuthor(book.author);
    setStatus(book.status);
    setCoverDataUrl(book.coverDataUrl || '');
    setQueued(!!book.queuedAt);
    setCoverError('');
  }, [book]);

  useEffect(() => {
    if (!book) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [book, onClose]);

  if (!book) return null;

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      setCoverError('');
      const resized = await resizeCoverToJpeg(f);
      setCoverDataUrl(resized);
    } catch {
      setCoverError('Could not load that image. Try a PNG, JPEG, or WebP.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim() || book.title;
    const trimmedAuthor = author.trim() || 'Unknown Author';
    onSave(book, {
      title: trimmedTitle,
      author: trimmedAuthor,
      status,
      coverDataUrl,
      queuedAt: queued ? (book.queuedAt || Date.now()) : null
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[115] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl ar-surface-elevated text-[var(--text)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[15px] font-semibold">Edit Book Info</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--chip-hover)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-4 mb-4">
          <div className="relative h-32 w-22 shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-2)]">
            {coverDataUrl ? (
              <img src={coverDataUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center p-2 text-center text-[10px] text-[var(--text-muted)]">
                No cover
              </div>
            )}
          </div>
          <div className="flex flex-col justify-center gap-2 min-w-0 flex-1">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFile}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-[12px] font-medium hover:bg-[var(--chip-hover)]"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              Upload Cover
            </button>
            {coverDataUrl && (
              <button
                type="button"
                onClick={() => setCoverDataUrl('')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-3 py-1.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--chip-hover)]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Cover
              </button>
            )}
            {coverError && <p className="text-[11px] text-rose-400">{coverError}</p>}
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Title
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full ar-input rounded-xl px-3 py-2 text-[13px]"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Author
            </label>
            <input
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              className="w-full ar-input rounded-xl px-3 py-2 text-[13px]"
            />
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
            <div className="flex items-center gap-1.5">
              {(['unread', 'reading', 'finished'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatus(s)}
                  className={`rounded-lg border px-2.5 py-1.5 text-[12px] capitalize transition-colors ${
                    status === s
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setQueued((q) => !q)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors ${
                queued
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
              title="Add or remove from Up Next reading queue"
            >
              <ListPlus className="h-3.5 w-3.5" />
              {queued ? 'In Queue' : 'Queue'}
            </button>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2 text-[13px] text-[var(--text)] hover:bg-[var(--chip-hover)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-xl ar-btn-accent px-4 py-2 text-[13px] font-medium"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
