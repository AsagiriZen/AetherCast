import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMergedPlaybackGroups, remapRebuiltTailGroup } from '../src/audio/audioUtils.ts';
import type { TextSegment } from '../src/types.ts';

function makeSeg(i: number, text: string, speakerId = 'N', blockIndex = i): TextSegment {
  return {
    segmentId: `s${i}`,
    blockIndex,
    text,
    speakerId,
    isDialogue: speakerId !== 'N',
    mode: 's'
  };
}

test('remapRebuiltTailGroup preserves global segment indices across Smart Splice embeddedItems', () => {
  const segments: TextSegment[] = [
    makeSeg(0, 'Opening paragraph of the chapter.'),
    makeSeg(1, 'Second paragraph of the chapter.'),
    makeSeg(2, 'Third paragraph of the chapter.'),
    makeSeg(3, 'Kwang, kwang, kwang!'),
    makeSeg(4, 'Fourth paragraph after the strike.', 'C1'),
    makeSeg(5, '[Argh...!]', 'C1')
  ];

  const fromIdx = 2;
  const tailIndices = [2, 3, 4, 5];
  const tailSegs = tailIndices.map((i) => segments[i]);

  const rebuilt = buildMergedPlaybackGroups(tailSegs, true, 4200, true, false, {
    smartSplice: true,
    includeSfx: true
  }).map((g) => remapRebuiltTailGroup(g, tailIndices, segments));

  assert.equal(rebuilt.length, 1);
  const first = rebuilt[0];
  assert.equal(first.primarySegmentIndex, fromIdx);
  assert.deepEqual(first.segmentIndices, [2, 3, 4, 5]);
  assert.deepEqual(
    first.subSegments.map((s) => s.segmentIndex),
    [2, 3, 4, 5]
  );
  assert.ok(first.embeddedItems && first.embeddedItems.length === 4);
  assert.deepEqual(
    first.embeddedItems!.map((it) => it.segmentIndex),
    [2, 3, 4, 5]
  );
  assert.deepEqual(
    first.embeddedItems!.map((it) => it.segmentId),
    ['s2', 's3', 's4', 's5']
  );
});

test('remapRebuiltTailGroup remaps multi-group tail splits', () => {
  const segments: TextSegment[] = [
    makeSeg(0, 'Intro.'),
    makeSeg(1, 'Line one.', 'N'),
    makeSeg(2, 'Line two.', 'C1'),
    makeSeg(3, 'Line three.', 'C2')
  ];
  const tailIndices = [1, 2, 3];
  const rebuilt = buildMergedPlaybackGroups(
    tailIndices.map((i) => segments[i]),
    true,
    4200,
    true,
    false,
    { smartSplice: true, includeSfx: true }
  ).map((g) => remapRebuiltTailGroup(g, tailIndices, segments));

  assert.equal(rebuilt.length, 2);
  assert.deepEqual(rebuilt[0].embeddedItems!.map((it) => it.segmentIndex), [1, 2]);
  assert.deepEqual(rebuilt[1].embeddedItems!.map((it) => it.segmentIndex), [3]);
  assert.equal(rebuilt[1].primarySegmentIndex, 3);
});
