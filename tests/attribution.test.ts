import test from 'node:test';
import assert from 'node:assert/strict';
import { refineDialogueSpeakers, runLocalHeuristicAttribution } from '../src/ai/attribution.ts';
import type { CharacterRecord, TextSegment } from '../src/types.ts';

function makeChar(id: string, name: string, gender: 'M' | 'F' = 'M'): CharacterRecord {
  return {
    bookId: 'rtoc',
    characterId: id,
    canonicalName: name,
    aliases: [],
    traits: { gender, age: 'adult' },
    voiceId: '',
    pitch: 1,
    speed: 1,
    firstSeenChapter: 0,
    lastSeenChapter: 0,
    lineCount: 10
  };
}

test('refineDialogueSpeakers attributes "with a seductive voice" intro to Jinlu Yeon-cheon instead of Cheongmun or N', () => {
  const chars = [
    makeChar('rtoc_seo_eun_hyun', 'Seo Eun-hyun', 'M'),
    makeChar('rtoc_cheongmun_jung_jin', 'Cheongmun Jung-jin', 'M'),
    makeChar('rtoc_jinlu_yeon_cheon', 'Jinlu Yeon-cheon', 'F'),
    makeChar('rtoc_makli_hwang_cheon', 'Makli Hwang-cheon', 'M')
  ];
  const segments: TextSegment[] = [
    {
      segmentId: 'b0',
      blockIndex: 0,
      text: 'Jinlu Yeon-cheon approaches the chained Cheongmun Jung-jin, caressing his neck with a seductive voice.',
      speakerId: 'N',
      isDialogue: false,
      mode: 's'
    },
    {
      segmentId: 'b1',
      blockIndex: 1,
      text: '“Ah, Orabeoni. Everything went according to plan. Sir Bloodwood has won.”',
      speakerId: 'N',
      isDialogue: true,
      mode: 'd'
    },
    {
      segmentId: 'b2',
      blockIndex: 2,
      text: 'Makli Hwang-cheon, manipulating the jiangshi, approaches the chained clan head of the Jin Clan, kicks him down, and tramples on him.',
      speakerId: 'N',
      isDialogue: false,
      mode: 's'
    }
  ];

  const out = refineDialogueSpeakers(segments, chars);
  assert.equal(out[1].speakerId, 'rtoc_jinlu_yeon_cheon');
});

test('runLocalHeuristicAttribution discovers unlisted speaker introduced with a seductive voice', () => {
  const chars = [
    makeChar('rtoc_seo_eun_hyun', 'Seo Eun-hyun', 'M'),
    makeChar('rtoc_cheongmun_jung_jin', 'Cheongmun Jung-jin', 'M')
  ];
  const segments: TextSegment[] = [
    {
      segmentId: 'b0',
      blockIndex: 0,
      text: 'Jinlu Yeon-cheon approaches the chained Cheongmun Jung-jin, caressing his neck with a seductive voice.',
      speakerId: 'N',
      isDialogue: false,
      mode: 's'
    },
    {
      segmentId: 'b1',
      blockIndex: 1,
      text: '“Ah, Orabeoni. Everything went according to plan. Sir Bloodwood has won.”',
      speakerId: 'N',
      isDialogue: true,
      mode: 'd'
    }
  ];

  const res = runLocalHeuristicAttribution('rtoc', segments, chars, 125);
  assert.notEqual(res.segments[1].speakerId, 'N');
  assert.notEqual(res.segments[1].speakerId, 'rtoc_seo_eun_hyun');
  assert.notEqual(res.segments[1].speakerId, 'rtoc_cheongmun_jung_jin');
  const created = res.characters.find((c) => c.characterId === res.segments[1].speakerId);
  assert.ok(created);
  assert.match(created!.canonicalName, /Jinlu/i);
});

test('refineDialogueSpeakers attributes action-beat intro + unclosed multi-paragraph monologue to Jinlu Yeon-cheon', () => {
  const chars = [
    makeChar('rtoc_seo_eun_hyun', 'Seo Eun-hyun', 'M'),
    makeChar('rtoc_cheongmun_jung_jin', 'Cheongmun Jung-jin', 'M'),
    makeChar('rtoc_jinlu_yeon_cheon', 'Jinlu Yeon-cheon', 'F')
  ];
  const segments: TextSegment[] = [
    {
      segmentId: 'b0',
      blockIndex: 0,
      text: 'Jinlu Yeon-cheon strokes Cheongmun Jung-jin’s body, who is tightly bound by the secret dharma treasure of the Jinlu clan due to the sudden betrayal.',
      speakerId: 'N',
      isDialogue: false,
      mode: 'd'
    },
    {
      segmentId: 'b1',
      blockIndex: 1,
      text: '“Ah, Orabeoni. Finally, this day has come. So I’ll give all their lands to you, Orabeoni.',
      speakerId: 'N',
      isDialogue: true,
      mode: 'd'
    },
    {
      segmentId: 'b2',
      blockIndex: 2,
      text: 'For how long the Jinlu Clan was forced to share with these scums. Together, we’ll reach the Nascent Soul stage together.”',
      speakerId: 'N',
      isDialogue: true,
      mode: 'd'
    }
  ];

  const out = refineDialogueSpeakers(segments, chars);
  assert.equal(out[1].speakerId, 'rtoc_jinlu_yeon_cheon');
  assert.equal(out[2].speakerId, 'rtoc_jinlu_yeon_cheon');
});
