import { BlobReader, BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { listBookAudioCache, loadChapterAudioFromOpfs } from '../db';
import type { BookRecord, HighlightRecord } from '../types';

// Export all cached chapter WAVs for a book as a single .zip audiobook pack (+ chapters manifest.json)
export async function exportBookAudiobookZip(book: BookRecord): Promise<{ count: number; sizeBytes: number }> {
  const entries = (await listBookAudioCache(book.bookId)).sort((a, b) => a.chapterIndex - b.chapterIndex);
  if (entries.length === 0) return { count: 0, sizeBytes: 0 };

  const zipWriter = new ZipWriter(new BlobWriter('application/zip'));
  const manifestChapters: Array<{ index: number; title: string; file: string; durationMs: number; engine: string }> = [];
  let added = 0;

  for (const entry of entries) {
    const loaded = await loadChapterAudioFromOpfs(book.bookId, entry.chapterIndex);
    if (!loaded || loaded.blob.size <= 44) continue;
    const chMeta = book.chapters?.[entry.chapterIndex];
    const safeTitle = (chMeta?.title || `Chapter_${entry.chapterIndex + 1}`)
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
      .slice(0, 56);
    const num = String(entry.chapterIndex + 1).padStart(4, '0');
    const fileName = `${num}_${safeTitle}.wav`;
    await zipWriter.add(fileName, new BlobReader(loaded.blob));
    manifestChapters.push({
      index: entry.chapterIndex,
      title: chMeta?.title || `Chapter ${entry.chapterIndex + 1}`,
      file: fileName,
      durationMs: loaded.meta.durationMs || 0,
      engine: loaded.meta.engine
    });
    added++;
  }

  if (added === 0) {
    await zipWriter.close();
    return { count: 0, sizeBytes: 0 };
  }

  const manifest = JSON.stringify(
    {
      title: book.title,
      author: book.author,
      exportedAt: new Date().toISOString(),
      chapterCount: added,
      chapters: manifestChapters
    },
    null,
    2
  );
  await zipWriter.add('manifest.json', new TextReader(manifest));

  const zipBlob = await zipWriter.close();
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  const safeBook = book.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'audiobook';
  a.href = url;
  a.download = `${safeBook}_audio_${added}ch.zip`;
  a.click();
  URL.revokeObjectURL(url);
  return { count: added, sizeBytes: zipBlob.size };
}

// Export highlights & notes for a book as clean Obsidian/Markdown grouped by chapter
export function exportHighlightsToMarkdown(book: BookRecord, highlights: HighlightRecord[]): boolean {
  if (!highlights.length) return false;
  const sorted = [...highlights].sort((a, b) => a.chapterIndex - b.chapterIndex || a.createdAt - b.createdAt);
  const byCh = new Map<number, HighlightRecord[]>();
  for (const h of sorted) {
    const arr = byCh.get(h.chapterIndex) || [];
    arr.push(h);
    byCh.set(h.chapterIndex, arr);
  }

  const lines: string[] = [
    `# ${book.title}`,
    `*${book.author}*`,
    '',
    `> Exported ${sorted.length} highlight(s) from AetherReads on ${new Date().toLocaleDateString()}`,
    ''
  ];

  for (const [chIdx, list] of byCh.entries()) {
    const title = list[0]?.chapterTitle || book.chapters?.[chIdx]?.title || `Chapter ${chIdx + 1}`;
    lines.push(`## ${title}`, '');
    for (const h of list) {
      lines.push(`> ${h.text.replace(/\r?\n/g, '\n> ')}`);
      if (h.note?.trim()) lines.push('', `- **Note:** ${h.note.trim()}`);
      lines.push('');
    }
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeBook = book.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'highlights';
  a.href = url;
  a.download = `${safeBook}_highlights.md`;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
