import test from 'node:test';
import assert from 'node:assert/strict';
import { detectContextualSfx } from '../src/audio/sfxEngine.ts';

test('detectContextualSfx matches flick, sizzle, kuduk, creak, and fuzzy kugugu', () => {
  assert.deepEqual(detectContextualSfx('Flick, flick!'), { kind: 'flick', repeats: 2 });
  assert.deepEqual(detectContextualSfx('Flick.'), { kind: 'flick', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Sizzle...'), { kind: 'sizzle', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Sizzling!'), { kind: 'sizzle', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Fsssh!'), { kind: 'sizzle', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Kudukuduk!'), { kind: 'crack', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Kudukudk!'), { kind: 'crack', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Kududududuk', 'The ground began to shake violently.'), { kind: 'rumble', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Creak.'), { kind: 'creak', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Creaaaak!'), { kind: 'creak', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Creeeeak...'), { kind: 'creak', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Kugugu'), { kind: 'rumble', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Kugugugugu!'), { kind: 'rumble', repeats: 1 });
  assert.deepEqual(detectContextualSfx('Ku-gu-gu-gu!'), { kind: 'rumble', repeats: 1 });
  // Still skips laugh context!
  assert.equal(detectContextualSfx('Kugugugu!', 'He let out a sinister laugh.'), null);
});
