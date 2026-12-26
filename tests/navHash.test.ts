import test from 'node:test';
import assert from 'node:assert/strict';
import { formatNavHash, parseNavHash } from '../src/utils/navHash.ts';

test('parseNavHash handles library, shelf, series, shelf+series, reader, and settings', () => {
  assert.deepEqual(parseNavHash(''), {
    view: 'library',
    bookId: null,
    shelfId: null,
    seriesId: null,
    settingsTab: null
  });
  assert.deepEqual(parseNavHash('#shelf/shelf_fav'), {
    view: 'library',
    bookId: null,
    shelfId: 'shelf_fav',
    seriesId: null,
    settingsTab: null
  });
  assert.deepEqual(parseNavHash('#series/ser_1'), {
    view: 'library',
    bookId: null,
    shelfId: null,
    seriesId: 'ser_1',
    settingsTab: null
  });
  assert.deepEqual(parseNavHash('#shelf/shelf_fav/series/ser_1'), {
    view: 'library',
    bookId: null,
    shelfId: 'shelf_fav',
    seriesId: 'ser_1',
    settingsTab: null
  });
  assert.deepEqual(parseNavHash('#reader/epub_123'), {
    view: 'reader',
    bookId: 'epub_123',
    shelfId: null,
    seriesId: null,
    settingsTab: null
  });
  assert.deepEqual(parseNavHash('#settings/sound'), {
    view: 'settings',
    bookId: null,
    shelfId: null,
    seriesId: null,
    settingsTab: 'sound'
  });
});

test('formatNavHash round-trips cleanly with special characters', () => {
  const hash = formatNavHash({
    view: 'library',
    shelfId: 'my shelf',
    seriesId: 'series:1'
  });
  assert.equal(hash, '#shelf/my%20shelf/series/series%3A1');
  assert.deepEqual(parseNavHash(hash), {
    view: 'library',
    bookId: null,
    shelfId: 'my shelf',
    seriesId: 'series:1',
    settingsTab: null
  });
});
