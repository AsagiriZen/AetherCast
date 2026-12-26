import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanSeriesName,
  extractFolderSeriesAndSectionFromPath,
  inferSeriesNameFromPair,
  inferVolumeNumberFromText,
  normalizeBookTitle
} from '../src/utils/seriesHelpers.ts';

test('cleanSeriesName strips volume/book suffixes cleanly', () => {
  assert.equal(cleanSeriesName('Nano Machine Vol. 02.epub'), 'Nano Machine');
  assert.equal(cleanSeriesName('Absolute Sword Sense Book 3'), 'Absolute Sword Sense');
  assert.equal(cleanSeriesName('Shadow Slave - 12'), 'Shadow Slave');
});

test('inferSeriesNameFromPair derives shared series title', () => {
  assert.equal(inferSeriesNameFromPair('Nano Machine 1', 'Nano Machine 02'), 'Nano Machine');
  assert.equal(inferSeriesNameFromPair('TBATE Vol. 1', 'TBATE Vol. 2'), 'TBATE');
});

test('inferVolumeNumberFromText extracts numeric volumes', () => {
  assert.equal(inferVolumeNumberFromText('Nano Machine Vol. 07.epub'), 7);
  assert.equal(inferVolumeNumberFromText('Series #12'), 12);
  assert.equal(inferVolumeNumberFromText('Standalone Book'), null);
});

test('extractFolderSeriesAndSectionFromPath handles 2, 3, and 4 level paths', () => {
  assert.deepEqual(
    extractFolderSeriesAndSectionFromPath('Nano Machine/01.epub', false),
    { seriesName: 'Nano Machine', sectionName: null }
  );
  assert.deepEqual(
    extractFolderSeriesAndSectionFromPath('WebNovels/loose.epub', true),
    { seriesName: null, sectionName: null }
  );
  assert.deepEqual(
    extractFolderSeriesAndSectionFromPath('WebNovels/Nano Machine/01.epub', true),
    { seriesName: 'Nano Machine', sectionName: null }
  );
  assert.deepEqual(
    extractFolderSeriesAndSectionFromPath('WebNovels/Nano Machine/Season 2/05.epub', true),
    { seriesName: 'Nano Machine', sectionName: 'Season 2' }
  );
});

test('normalizeBookTitle ignores punctuation and case', () => {
  assert.equal(
    normalizeBookTitle("A Regressor's Tale of Cultivation.epub"),
    'a regressor s tale of cultivation'
  );
});
