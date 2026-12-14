// The music player's output over a platform Output: its states become the
// music player's, carrying the position, told every half second while playing.
import {serverUrl} from '@rabbit-ears/core';
import type {AudioState} from '../src/app/music-player';
import {TICK_MS, audioOutput} from '../src/player/audio';
import {FakeOutput} from './player-support';

function setup() {
  const out = new FakeOutput();
  const audio = audioOutput(out);
  const heard: AudioState[] = [];
  audio.subscribe((s) => heard.push(s));
  return {out, audio, heard};
}

test('loads a song as a file stream that plays at once, or as the stream kind given', async () => {
  const {out, audio} = setup();
  await audio.load(serverUrl('http://s', '/song.flac')!, 1200);
  await audio.load(serverUrl('http://s', '/live.m3u8')!, 0, {kind: 'hls', live: true});
  expect(out.loads).toEqual([
    {
      source: {url: 'http://s/song.flac', startMs: 1200, kind: 'file', live: undefined},
      paused: false,
    },
    {source: {url: 'http://s/live.m3u8', startMs: 0, kind: 'hls', live: true}, paused: false},
  ]);
});

test('states carry the position and length; playing tells them again every half second', () => {
  jest.useFakeTimers();
  try {
    const {out, heard} = setup();
    out.position = 3000;
    out.duration = 60000;
    out.emit('playing');
    out.position = 3500;
    jest.advanceTimersByTime(TICK_MS);
    out.emit('paused');
    jest.advanceTimersByTime(TICK_MS * 4);
    out.emit('buffering');
    out.emit('ended');
    out.emit('failed', 'Media error 4');
    expect(heard).toEqual([
      {kind: 'playing', positionMs: 3000, durationMs: 60000},
      {kind: 'playing', positionMs: 3500, durationMs: 60000},
      {kind: 'paused', positionMs: 3500, durationMs: 60000},
      {kind: 'loading'},
      {kind: 'ended'},
      {kind: 'failed', message: 'Media error 4'},
    ]);
  } finally {
    jest.useRealTimers();
  }
});

test('transport goes straight to the output', async () => {
  const {out, audio} = setup();
  audio.pause();
  expect(out.isPaused).toBe(true);
  audio.play();
  expect(out.isPaused).toBe(false);
  audio.seek(9000);
  expect(out.seeks).toEqual([9000]);
  await audio.stop();
  expect(out.stopped).toBe(true);
});
