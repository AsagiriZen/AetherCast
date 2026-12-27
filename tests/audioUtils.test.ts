import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignSubSegmentsToPcmSilence,
  buildGeminiLegacyTranscript,
  buildGeminiMultiSpeakerParts,
  buildMergedPlaybackGroups,
  findSilenceSplitPoints,
  modeToGeminiStyle,
  pickDistinctGeminiVoice,
  remapRebuiltTailGroup
} from '../src/audio/audioUtils.ts';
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

test('narratorAliasId merges prose and thoughts into MC without hijacking unattributed dialogue', () => {
  const segments: TextSegment[] = [
    { segmentId: 'p0', blockIndex: 0, text: 'I gripped my sword.', speakerId: 'N', isDialogue: false, mode: 's' },
    { segmentId: 'p1', blockIndex: 1, text: 'This is bad.', speakerId: 'N', isDialogue: true, mode: 't' },
    { segmentId: 'p2', blockIndex: 2, text: '“Ah, Orabeoni. Everything went according to plan.”', speakerId: 'N', isDialogue: true, mode: 'd' }
  ];
  const groups = buildMergedPlaybackGroups(segments, true, 4200, true, false, {
    narratorAliasId: 'seo_eun_hyun',
    smartSplice: true,
    includeSfx: true
  });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].speakerId, 'seo_eun_hyun');
  assert.equal(groups[0].secondarySpeakerId, 'N');
  assert.deepEqual(
    groups[0].embeddedItems!.map((it) => it.speakerId),
    ['seo_eun_hyun', 'seo_eun_hyun', 'N']
  );
  assert.equal(groups[0].embeddedItems![0].isNarration, true);
  assert.equal(groups[0].embeddedItems![2].isNarration, false);
});

test('findSilenceSplitPoints uses monotonic DP to snap to real sentence pauses despite uneven pacing', () => {
  const sr = 8000;
  // Build 4 speech bursts separated by real 300ms pauses, with unequal speech lengths vs naive ratios:
  // Burst 0: 1.8s (0..1.8s), Pause: 1.8..2.1s (center 1.95s)
  // Burst 1: 2.9s (2.1..5.0s, includes a 50ms fake comma dip at 3.5s), Pause: 5.0..5.3s (center 5.15s)
  // Burst 2: 1.2s (5.3..6.5s), Pause: 6.5..6.8s (center 6.65s)
  // Burst 3: 2.2s (6.8..9.0s)
  const totalSec = 9.0;
  const pcm = new Float32Array(Math.round(sr * totalSec));
  const fillBurst = (t0: number, t1: number) => {
    const a = Math.round(t0 * sr);
    const b = Math.round(t1 * sr);
    for (let i = a; i < b; i++) {
      pcm[i] = 0.25 * Math.sin((2 * Math.PI * 220 * i) / sr);
    }
  };
  fillBurst(0.0, 1.8);
  fillBurst(2.1, 3.475);
  fillBurst(3.525, 5.0);
  fillBurst(5.3, 6.5);
  fillBurst(6.8, 9.0);

  // Deliberately skewed target ratios (off by ~0.5-0.8s from actual pauses!)
  const splits = findSilenceSplitPoints(pcm, sr, [2.3 / 9.0, 4.4 / 9.0, 6.2 / 9.0]);
  assert.equal(splits.length, 3);
  const secs = splits.map((s) => s / sr);
  assert.ok(Math.abs(secs[0] - 1.95) < 0.12, `split 0 was ${secs[0]}s, expected ~1.95s`);
  assert.ok(Math.abs(secs[1] - 5.15) < 0.12, `split 1 was ${secs[1]}s, expected ~5.15s`);
  assert.ok(Math.abs(secs[2] - 6.65) < 0.12, `split 2 was ${secs[2]}s, expected ~6.65s`);

  const aligned = alignSubSegmentsToPcmSilence(pcm, sr, [
    { segmentIndex: 0, segmentId: 'a', startRatio: 0, endRatio: 2.3 / 9.0 },
    { segmentIndex: 1, segmentId: 'b', startRatio: 2.3 / 9.0, endRatio: 4.4 / 9.0 },
    { segmentIndex: 2, segmentId: 'c', startRatio: 4.4 / 9.0, endRatio: 6.2 / 9.0 },
    { segmentIndex: 3, segmentId: 'd', startRatio: 6.2 / 9.0, endRatio: 1 }
  ]);
  assert.ok(Math.abs(aligned[0].endRatio * totalSec - 1.95) < 0.12);
  assert.equal(aligned[0].endRatio, aligned[1].startRatio);
  assert.equal(aligned[2].endRatio, aligned[3].startRatio);
  assert.equal(aligned[3].endRatio, 1);
});

test('SFX-promoted group keeps isNarration true and narration style stays stable', () => {
  const segments: TextSegment[] = [
    { segmentId: 's0', blockIndex: 0, text: 'Boom!', speakerId: 'N', isDialogue: false, mode: 'd' },
    { segmentId: 's1', blockIndex: 1, text: 'But.', speakerId: 'N', isDialogue: false, mode: 'd' },
    { segmentId: 's2', blockIndex: 2, text: 'Ping, ping!', speakerId: 'N', isDialogue: false, mode: 'd' },
    { segmentId: 's3', blockIndex: 3, text: 'Yuan Li laughs and roars!!', speakerId: 'N', isDialogue: false, mode: 'd' }
  ];
  const groups = buildMergedPlaybackGroups(segments, true, 4200, true, false, {
    narratorAliasId: 'seo_eun_hyun',
    smartSplice: true,
    includeSfx: true
  });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].isNarration, true);
  assert.equal(groups[0].turns?.[0]?.isNarration, true);
  assert.equal(
    modeToGeminiStyle('d', 'Yuan Li laughs and roars!!', 'agony pain tears!!', true),
    'steady, consistent, natural literary narration'
  );
  // Dialogue ignores surroundingCtx leakage
  assert.equal(
    modeToGeminiStyle('d', 'Let us go.', 'Yuan Li roared furiously in agony!!', false),
    'steady, natural, consistent literary delivery'
  );
});

test('buildGeminiMultiSpeakerParts re-anchors Speaker1/Speaker2 per paragraph and caps part count', () => {
  const longNarr = Array.from({ length: 6 }, (_, i) => `Paragraph ${i + 1}: ${'x'.repeat(240)}`).join('\n\n');
  const parts = buildGeminiMultiSpeakerParts(
    [
      { speakerId: 'seo', mode: 'd', text: longNarr, isNarration: true },
      { speakerId: 'yuan', mode: 'd', text: 'Foolish insect!\n\nKneel before me!', isNarration: false }
    ],
    'seo',
    (t) => t,
    (t) => (t.speakerId === 'yuan' ? 'monster' : 'narr'),
    true,
    450,
    28
  );
  assert.ok(parts.length >= 4, `expected re-anchored sub-parts, got ${parts.length}`);
  assert.equal(parts[0].speechMetadata.speaker, 'Speaker1');
  assert.equal(parts[0].speechMetadata.style, 'narr');
  assert.equal(parts[parts.length - 1].speechMetadata.speaker, 'Speaker2');
  assert.equal(parts[parts.length - 1].speechMetadata.style, 'monster');

  // Legacy transcript prefixes EVERY paragraph line (never drops speaker after blank line!)
  const legacy = buildGeminiLegacyTranscript(
    [
      { speakerId: 'seo', mode: 'd', text: 'One.\n\nTwo.' },
      { speakerId: 'yuan', mode: 'd', text: 'Three.\n\nFour.' }
    ],
    'seo',
    (t) => t
  );
  assert.equal(legacy, 'Speaker1: One.\nSpeaker1: Two.\nSpeaker2: Three.\nSpeaker2: Four.');

  // Distinct voice fallback guarantees collision never collapses to single-speaker Seo
  assert.notEqual(pickDistinctGeminiVoice('Iapetus', false).toLowerCase(), 'iapetus');
  assert.notEqual(pickDistinctGeminiVoice('Despina', true).toLowerCase(), 'despina');
});
