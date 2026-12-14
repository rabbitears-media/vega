import {cueAt, parseCues} from '../src/player/cues';

test('WebVTT cues lose their markup and settings, keep their line breaks, and end exclusively', () => {
  const cues = parseCues(
    'WEBVTT\nKind: captions\n\nNOTE a note\n\n1\n00:00:01.500 --> 00:00:04.000 align:start\n<i>Hello</i>\nthere\n\n' +
      '01:02:03.004 --> 01:02:05.000\nLater\n',
  );
  expect(cues).toEqual([
    {startMs: 1500, endMs: 4000, text: 'Hello\nthere'},
    {startMs: 3_723_004, endMs: 3_725_000, text: 'Later'},
  ]);
  expect(cueAt(cues, 1499)).toBeUndefined();
  expect(cueAt(cues, 1500)).toBe('Hello\nthere');
  expect(cueAt(cues, 4000)).toBeUndefined();
});

test('SRT with commas and CRLF parses, and overlapping cues show together in start order', () => {
  const cues = parseCues(
    '2\r\n00:00:02,000 --> 00:00:05,000\r\nSecond\r\n\r\n1\r\n00:00:01,000 --> 00:00:03,000\r\nFirst\r\n',
  );
  expect(cues.map((c) => c.startMs)).toEqual([1000, 2000]);
  expect(cueAt(cues, 2500)).toBe('First\nSecond');
});
