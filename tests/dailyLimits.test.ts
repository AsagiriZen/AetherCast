import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMinutesCompact,
  getLocalDateKey,
  getTimeUntilLocalMidnight
} from '../src/utils/dailyLimits.ts';

test('getLocalDateKey formats YYYY-MM-DD in local time', () => {
  const dt = new Date(2026, 0, 5, 23, 55, 0);
  assert.equal(getLocalDateKey(dt), '2026-01-05');
});

test('getTimeUntilLocalMidnight returns remaining hours/minutes', () => {
  const dt = new Date(2026, 0, 5, 22, 30, 0);
  assert.equal(getTimeUntilLocalMidnight(dt), '1h 30m');
  const almostMidnight = new Date(2026, 0, 5, 23, 45, 0);
  assert.equal(getTimeUntilLocalMidnight(almostMidnight), '15m');
});

test('formatMinutesCompact formats minutes and hours cleanly', () => {
  assert.equal(formatMinutesCompact(0), '0m');
  assert.equal(formatMinutesCompact(12 * 60000), '12m');
  assert.equal(formatMinutesCompact(95 * 60000), '1h 35m');
  assert.equal(formatMinutesCompact(120 * 60000), '2h');
});
