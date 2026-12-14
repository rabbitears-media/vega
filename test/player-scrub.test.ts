// Chapters, seek-preview frames and the held-key scan, as the Apple TV player
// has them.
import {
  chapterAt,
  chapterLabel,
  chapterLine,
  chapterList,
  previewFrame,
  scanStep,
} from '../src/player/scrub';

const ch = (position: number, startMs: number, title?: string) => ({
  id: String(position),
  position,
  startMs,
  endMs: startMs + 1,
  title,
});

test('fewer than two chapters are none; the rest sort by start', () => {
  expect(chapterList([ch(0, 0)])).toEqual([]);
  expect(chapterList([ch(1, 90_000, 'B'), ch(0, 0, 'A')]).map((c) => c.title)).toEqual(['A', 'B']);
});

test('the chapter at a position is the last to start by then; labels number from one', () => {
  const list = chapterList([ch(0, 5_000, ' '), ch(1, 60_000, 'Lighthouse Keeper'), ch(2, 120_000)]);
  expect(chapterAt(list, 1_000)).toBeUndefined();
  expect(chapterAt(list, 60_000)).toBe(1);
  expect(chapterAt(list, 119_999)).toBe(1);
  expect(chapterLabel(list, 0)).toBe('Chapter 1');
  expect(chapterLabel(list, 1)).toBe('2 · Lighthouse Keeper');
  expect(chapterLine(list, 1_000)).toBe('Chapters');
  expect(chapterLine(list, 130_000)).toBe('Chapter 3');
});

test('the preview frame is the nearest interval, never past the last', () => {
  const previews = {
    intervalMs: 10_000,
    count: 5,
    width: 320,
    height: 180,
    frameUrl: '/api/v2/streams/k/0/previews/{n}.jpg',
    bifUrl: '/b.bif',
  };
  expect(previewFrame(previews, 14_000)).toBe('/api/v2/streams/k/0/previews/1.jpg');
  expect(previewFrame(previews, 16_000)).toBe('/api/v2/streams/k/0/previews/2.jpg');
  expect(previewFrame(previews, 900_000)).toBe('/api/v2/streams/k/0/previews/4.jpg');
  expect(previewFrame(undefined, 0)).toBeUndefined();
});

test('a held key scans further the longer it is held', () => {
  expect([500, 1_999, 2_000, 4_000, 8_000, 20_000].map(scanStep)).toEqual([
    10_000, 10_000, 30_000, 60_000, 150_000, 150_000,
  ]);
});
