// A music queue played through a fake output against a fake server: each song
// its own playback session, started when it starts, reported every 10
// seconds and ended when it stops.
import type {Song} from '../src/app/music';
import {caption} from '@rabbit-ears/core/stations';
import {MusicPlayer} from '../src/app/music-player';
import {FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {FakeAudio} from './music-support';

const song = (n: number, title: string): Song => ({
  id: uid(n),
  libraryId: uid(100),
  albumId: uid(30),
  albumTitle: 'Zed',
  albumArtistId: uid(20),
  artistId: uid(20),
  artistName: 'Beta Band',
  title,
  durationMs: 60000,
  lossless: false,
});
const SONGS = [song(40, 'One'), song(41, 'Two'), song(42, 'Three')];
const ME = uid(1);

let server: FakeServer;
let audio: FakeAudio;
let sessions: number;
/** Songs the server cannot start, by id. */
let refuse: Set<string>;

const made: MusicPlayer[] = [];
afterEach(async () => {
  for (const p of made.splice(0)) await p.stop();
});

function player(o: Partial<ConstructorParameters<typeof MusicPlayer>[0]> = {}) {
  const made1 = new MusicPlayer({
    api: server.api(),
    profileId: ME,
    output: audio,
    snapshot: async () => ({} as never),
    base: 'http://server.test',
    random: () => 0,
    ...o,
  });
  made.push(made1);
  return made1;
}

beforeEach(() => {
  server = new FakeServer();
  audio = new FakeAudio();
  sessions = 0;
  refuse = new Set();
  server.on('POST /playback/sessions', (_, body) => {
    const itemId = (body as {itemId: string}).itemId;
    if (refuse.has(itemId)) return {status: 409, body: {code: 'conflict', message: 'no'}};
    const n = ++sessions;
    return {
      status: 201,
      body: {sessionId: uid(900 + n), streamUrl: `/stream/${itemId}`, positionMs: 0},
    };
  });
  for (let n = 1; n < 30; n++) {
    server.on(`DELETE /playback/sessions/${uid(900 + n)}`, () => ({status: 204}));
    server.on(`PUT /playback/sessions/${uid(900 + n)}/position`, () => ({status: 204}));
    server.on(`POST /playback/sessions/${uid(900 + n)}/events`, () => ({
      body: {
        action: 'restart',
        stream: {sessionId: uid(900 + n), streamUrl: '/stream/again', positionMs: 5000},
      },
    }));
  }
});

const titles = (p: MusicPlayer) => [p.state.song?.title, ...p.state.upNext.map((s) => s.title)];
const sent = (method: string, path: RegExp | string) =>
  server.sent.filter(
    (s) => s.method === method && (typeof path === 'string' ? s.path === path : path.test(s.path)),
  );

test('play starts a session for the song and plays its stream from where it says', async () => {
  const p = player();
  await p.play(SONGS, {start: 1, from: 'Zed', playlistId: uid(77)});
  expect(sent('POST', '/playback/sessions')[0].body).toMatchObject({
    profileId: ME,
    itemId: uid(41),
    positionMs: 0,
    playlistId: uid(77),
    snapshot: {},
  });
  expect(audio.loaded).toEqual([{url: `http://server.test/stream/${uid(41)}`, startMs: 0}]);
  expect(audio.calls).toEqual(['load', 'play']);
  expect(p.state).toMatchObject({active: true, playing: true, from: 'Zed'});
  expect(titles(p)).toEqual(['Two', 'Three']);
});

test('the output’s position and length reach the state; a pause there shows as paused', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  audio.emit({kind: 'playing', positionMs: 1500, durationMs: 60000});
  expect(p.state).toMatchObject({
    positionMs: 1500,
    durationMs: 60000,
    playing: true,
    loading: false,
  });
  audio.emit({kind: 'paused', positionMs: 2500, durationMs: 60000});
  expect(p.state).toMatchObject({positionMs: 2500, playing: false});
  audio.emit({kind: 'loading'});
  expect(p.state.loading).toBe(true);
});

// The output tells the position twice a second; a queue of thousands must not be copied each time.
test('the play state and position change Up next nothing, and a queue change makes it anew', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  const upNext = p.state.upNext;
  audio.emit({kind: 'playing', positionMs: 500, durationMs: 60000});
  audio.emit({kind: 'loading'});
  audio.emit({kind: 'playing', positionMs: 1000, durationMs: 60000});
  await p.pause();
  await p.resume();
  expect(p.state).toMatchObject({positionMs: 1000, durationMs: 60000, playing: true});
  expect(p.state.upNext).toBe(upNext);
  p.removeFromUpNext(upNext[1]);
  expect(titles(p)).toEqual(['One', 'Two']);
});

test('a song that ends ends its session at its position and the next song starts', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  audio.emit({kind: 'playing', positionMs: 59000, durationMs: 60000});
  audio.emit({kind: 'ended'});
  await flush();
  const end = sent('DELETE', /sessions\//)[0];
  expect(end.path).toBe(`/playback/sessions/${uid(901)}`);
  expect(end.query.get('positionMs')).toBe('59000');
  expect(
    sent('POST', '/playback/sessions').map((s) => (s.body as {itemId: string}).itemId),
  ).toEqual([uid(40), uid(41)]);
  expect(p.state.song?.title).toBe('Two');
});

test('the queue running out stops it and empties the queue', async () => {
  const p = player();
  await p.play(SONGS, {start: 2, from: 'Zed'});
  audio.emit({kind: 'ended'});
  await flush();
  expect(p.state).toMatchObject({song: undefined, active: false, playing: false, upNext: []});
  expect(audio.calls).toContain('stop');
  expect(sent('DELETE', /sessions\//)).toHaveLength(1);
});

test('repeat all wraps to the first song; repeat one holds the song when it ends but not on next', async () => {
  const p = player();
  p.setRepeat('all');
  await p.play(SONGS, {start: 2, from: 'Zed'});
  audio.emit({kind: 'ended'});
  await flush();
  expect(p.state.song?.title).toBe('One');
  p.setRepeat('one');
  audio.emit({kind: 'ended'});
  await flush();
  expect(p.state.song?.title).toBe('One');
  expect(sent('POST', '/playback/sessions')).toHaveLength(3);
  await p.next();
  expect(p.state.song?.title).toBe('Two');
  expect(p.state.repeat).toBe('one');
});

test('repeat cycles off, all, one and keeps its mode across a new play', async () => {
  const p = player();
  expect(p.cycleRepeat()).toBe('all');
  expect(p.cycleRepeat()).toBe('one');
  expect(p.cycleRepeat()).toBe('off');
  p.setRepeat('all');
  await p.play(SONGS, {from: 'Zed'});
  expect(p.state.repeat).toBe('all');
});

test('previous restarts a song past three seconds, else steps back, wrapping only on repeat', async () => {
  const p = player();
  await p.play(SONGS, {start: 1, from: 'Zed'});
  audio.emit({kind: 'playing', positionMs: 4000, durationMs: 60000});
  await p.previous();
  expect(audio.calls).toContain('seek 0');
  expect(p.state.song?.title).toBe('Two');
  audio.emit({kind: 'playing', positionMs: 1000, durationMs: 60000});
  await p.previous();
  expect(p.state.song?.title).toBe('One');
  audio.emit({kind: 'playing', positionMs: 1000, durationMs: 60000});
  audio.calls.length = 0;
  await p.previous();
  expect(audio.calls).toEqual(['seek 0']);
  expect(p.state.song?.title).toBe('One');
  p.setRepeat('all');
  await p.previous();
  expect(p.state.song?.title).toBe('Three');
});

test('next at the end of a queue that does not repeat stops', async () => {
  const p = player();
  await p.play(SONGS, {start: 2, from: 'Zed'});
  await p.next();
  expect(p.state.song).toBeUndefined();
});

test('shuffle keeps the playing song first and deals the rest; off restores the order around it', async () => {
  let r = 0.99;
  const p = player({random: () => r});
  await p.play([...SONGS, song(43, 'Four')], {start: 2, from: 'Zed'});
  p.setShuffle(true);
  expect(p.state.shuffle).toBe(true);
  expect(p.state.song?.title).toBe('Three');
  expect(new Set(p.state.upNext.map((s) => s.title))).toEqual(new Set(['One', 'Two', 'Four']));
  // r near 1 never swaps, so the deal keeps the order it started from: nothing is lost.
  r = 0;
  p.setShuffle(true);
  expect(titles(p)).not.toEqual(['Three', 'One', 'Two', 'Four']);
  p.setShuffle(false);
  expect(p.state.shuffle).toBe(false);
  expect(titles(p)).toEqual(['Three', 'Four']);
});

test('Shuffle on a play starts at a random song and every song stays in the queue', async () => {
  const p = player({random: () => 0.5});
  await p.play([...SONGS, song(43, 'Four')], {from: 'Zed', shuffled: true});
  expect(p.state.song?.title).toBe('Three');
  expect(p.state.shuffle).toBe(true);
  expect([...titles(p)].sort()).toEqual(['Four', 'One', 'Three', 'Two']);
});

test('a plain play after a shuffled one is not shuffled', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed', shuffled: true});
  await p.play(SONGS, {from: 'Zed'});
  expect(p.state.shuffle).toBe(false);
  expect(titles(p)).toEqual(['One', 'Two', 'Three']);
});

test('Up next plays an entry, removes one or clears them, and the same song can queue twice', async () => {
  const p = player();
  await p.play([...SONGS, SONGS[0]], {from: 'Zed'});
  expect(titles(p)).toEqual(['One', 'Two', 'Three', 'One']);
  p.removeFromUpNext(p.state.upNext[0]);
  expect(titles(p)).toEqual(['One', 'Three', 'One']);
  await p.jump(p.state.upNext[1]);
  expect(titles(p)).toEqual(['One']);
  expect(p.state.upNext).toEqual([]);
  await p.play(SONGS, {from: 'Zed'});
  p.clearUpNext();
  expect(titles(p)).toEqual(['One']);
});

test('a chosen song that cannot start is told once and leaves the one playing', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  refuse.add(uid(41));
  await p.jump(p.state.upNext[0]);
  expect(p.state.alert).toBe('“Two” can’t be played');
  expect(p.state.song?.title).toBe('One');
  expect(p.state.active).toBe(true);
  p.dismissAlert();
  expect(p.state.alert).toBeUndefined();
});

test('a queued song that cannot start is skipped, and three in a row stop it with one alert', async () => {
  const p = player();
  await p.play([...SONGS, song(43, 'Four'), song(44, 'Five'), song(45, 'Six')], {from: 'Zed'});
  refuse.add(uid(41));
  audio.emit({kind: 'ended'});
  await flush();
  expect(p.state.song?.title).toBe('Three');
  expect(p.state.alert).toBeUndefined();
  refuse.add(uid(43)).add(uid(44)).add(uid(45));
  audio.emit({kind: 'ended'});
  await flush();
  expect(p.state.alert).toBe('These songs can’t be played');
  expect(p.state.active).toBe(false);
});

test('a stream the output refuses is reported and the server’s new stream plays', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  audio.emit({kind: 'playing', positionMs: 3000, durationMs: 60000});
  audio.emit({kind: 'failed', message: 'codec'});
  await flush();
  expect(sent('POST', /events$/)[0].body).toEqual({
    kind: 'client_failure',
    positionMs: 3000,
    reason: 'codec',
  });
  expect(audio.loaded.at(-1)).toEqual({url: 'http://server.test/stream/again', startMs: 5000});
});

test.each(['https://evil.com/stream/x', '//evil.com/x', '@evil.com/x', '/\\evil.com/x'])(
  'a stream at %s is not loaded; it is reported and the server’s new stream plays',
  async (streamUrl) => {
    server.on('POST /playback/sessions', () => ({
      status: 201,
      body: {sessionId: uid(901), streamUrl, positionMs: 0},
    }));
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    await flush();
    expect(sent('POST', /events$/)[0].body).toEqual({
      kind: 'client_failure',
      positionMs: 0,
      reason: 'The stream is not on this server.',
    });
    expect(audio.loaded).toEqual([{url: 'http://server.test/stream/again', startMs: 5000}]);
  },
);

test('a failure the server has no answer to ends the session and tells the person', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  server.on(`POST /playback/sessions/${uid(901)}/events`, () => ({
    status: 409,
    body: {code: 'conflict', message: 'none left'},
  }));
  audio.emit({kind: 'failed', message: 'codec'});
  await flush();
  expect(p.state.alert).toBe('“One” can’t be played');
  expect(p.state.active).toBe(false);
  expect(p.state.song?.title).toBe('One');
});

test('pausing reports the position; resuming plays on, or starts a new session where the server ended it', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  audio.emit({kind: 'playing', positionMs: 8000, durationMs: 60000});
  await p.pause();
  expect(p.state.playing).toBe(false);
  expect(sent('PUT', /position$/).at(-1)!.body).toEqual({positionMs: 8000, paused: true});
  await p.resume();
  expect(p.state.playing).toBe(true);
  expect(sent('PUT', /position$/).at(-1)!.body).toEqual({positionMs: 8000, paused: false});
  expect(sent('POST', '/playback/sessions')).toHaveLength(1);
  await p.pause();
  server.on(`PUT /playback/sessions/${uid(901)}/position`, () => ({
    status: 404,
    body: {code: 'not_found', message: 'gone'},
  }));
  await p.resume();
  const starts = sent('POST', '/playback/sessions');
  expect(starts).toHaveLength(2);
  expect(starts[1].body).toMatchObject({itemId: uid(40), positionMs: 8000});
});

// As when the app goes to the background while a song is still loading.
test('a pause while the stream loads keeps it from playing once loaded', async () => {
  const p = player();
  let loaded!: () => void;
  audio.load = async () => {
    audio.calls.push('load');
    await new Promise<void>((r) => (loaded = r));
  };
  await p.play(SONGS, {from: 'Zed'});
  await p.pause();
  loaded();
  await flush();
  expect(audio.calls).toEqual(['load', 'pause']);
  expect(p.state.playing).toBe(false);
});

test('a pause while the song’s session starts loads it paused; play then plays it', async () => {
  const p = player();
  let answer!: () => void;
  server.on(
    'POST /playback/sessions',
    () =>
      new Promise(
        (r) =>
          (answer = () =>
            r({status: 201, body: {sessionId: uid(901), streamUrl: '/x', positionMs: 0}})),
      ),
  );
  const starting = p.play(SONGS, {from: 'Zed'});
  await flush();
  await p.pause();
  answer();
  await starting;
  await flush();
  expect(audio.calls).toEqual(['load']);
  expect(p.state).toMatchObject({active: true, playing: false});
  expect(sent('PUT', /position$/).map((s) => s.body)).toEqual([{positionMs: 0, paused: true}]);
  await p.resume();
  expect(audio.calls).toEqual(['load', 'play']);
  expect(p.state.playing).toBe(true);
});

test('while paused no position goes to the server but the one report of the pause', async () => {
  jest.useFakeTimers();
  try {
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    audio.emit({kind: 'playing', positionMs: 10000, durationMs: 60000});
    await p.pause();
    audio.emit({kind: 'paused', positionMs: 10000, durationMs: 60000});
    await jest.advanceTimersByTimeAsync(60000);
    expect(sent('PUT', /position$/).map((s) => s.body)).toEqual([
      {positionMs: 10000, paused: true},
    ]);
    await p.resume();
    audio.emit({kind: 'playing', positionMs: 10000, durationMs: 60000});
    await jest.advanceTimersByTimeAsync(10000);
    expect(sent('PUT', /position$/).map((s) => s.body)).toEqual([
      {positionMs: 10000, paused: true},
      {positionMs: 10000, paused: false},
      {positionMs: 10000, paused: false},
    ]);
  } finally {
    jest.useRealTimers();
  }
});

test('a pause the output reports itself is reported once, and stays quiet', async () => {
  jest.useFakeTimers();
  try {
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    audio.emit({kind: 'playing', positionMs: 3000, durationMs: 60000});
    audio.emit({kind: 'paused', positionMs: 3000, durationMs: 60000});
    audio.emit({kind: 'paused', positionMs: 3000, durationMs: 60000});
    await jest.advanceTimersByTimeAsync(60000);
    expect(sent('PUT', /position$/).map((s) => s.body)).toEqual([{positionMs: 3000, paused: true}]);
  } finally {
    jest.useRealTimers();
  }
});

test('every ten seconds the position goes to the server', async () => {
  jest.useFakeTimers();
  try {
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    audio.emit({kind: 'playing', positionMs: 10000, durationMs: 60000});
    await jest.advanceTimersByTimeAsync(10000);
    expect(sent('PUT', /position$/)).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(10000);
    expect(sent('PUT', /position$/)).toHaveLength(2);
    await p.stop();
    await jest.advanceTimersByTimeAsync(30000);
    expect(sent('PUT', /position$/)).toHaveLength(2);
  } finally {
    jest.useRealTimers();
  }
});

test('stop ends the session and empties the queue; a start that finishes after it is ended unplayed', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  await p.stop();
  expect(p.state).toMatchObject({song: undefined, active: false, upNext: []});
  expect(sent('DELETE', /sessions\//)).toHaveLength(1);
  let release!: () => void;
  server.on(
    'POST /playback/sessions',
    () =>
      new Promise(
        (r) =>
          (release = () =>
            r({status: 201, body: {sessionId: uid(950), streamUrl: '/x', positionMs: 0}})),
      ),
  );
  server.on(`DELETE /playback/sessions/${uid(950)}`, () => ({status: 204}));
  const starting = p.play(SONGS, {from: 'Zed'});
  await flush();
  await p.stop();
  release();
  await starting;
  await flush();
  expect(audio.loaded).toHaveLength(1);
  expect(sent('DELETE', `/playback/sessions/${uid(950)}`)).toHaveLength(1);
});

test('stop silences the song before the server answers its session end, ending it where it was', async () => {
  const p = player();
  await p.play(SONGS, {from: 'Zed'});
  audio.emit({kind: 'playing', positionMs: 7000, durationMs: 60000});
  let answer!: () => void;
  server.on(
    `DELETE /playback/sessions/${uid(901)}`,
    () => new Promise((r) => (answer = () => r({status: 204}))),
  );
  const stopping = p.stop();
  await flush();
  expect(audio.calls.at(-1)).toBe('stop');
  answer();
  await stopping;
  expect(sent('DELETE', /sessions\//)[0].query.get('positionMs')).toBe('7000');
  expect(p.state).toMatchObject({song: undefined, active: false, playing: false});
});

// The server writes the song's watch state on each report; the screens hear it once, at its end.
test('a song holds its watch changes from its start until its session ends', async () => {
  const log: string[] = [];
  const p = player({
    hold: (id) => {
      log.push(`hold ${id}`);
      return () => log.push(`release ${id}`);
    },
  });
  await p.play(SONGS, {from: 'Zed'});
  expect(log).toEqual([`hold ${uid(40)}`]);
  audio.emit({kind: 'ended'});
  await flush();
  expect(log).toEqual([`hold ${uid(40)}`, `release ${uid(40)}`, `hold ${uid(41)}`]);
  server.on(`POST /playback/sessions/${uid(902)}/events`, () => ({
    status: 409,
    body: {code: 'conflict', message: 'none left'},
  }));
  refuse.add(uid(42));
  audio.emit({kind: 'failed', message: 'codec'});
  await flush();
  expect(log.slice(3)).toEqual([`release ${uid(41)}`]);
  await p.play(SONGS, {from: 'Zed'});
  await p.stop();
  expect(log.slice(4)).toEqual([`hold ${uid(40)}`, `release ${uid(40)}`]);
});

test('subscribers hear each change until they let go', async () => {
  const p = player();
  const heard: string[] = [];
  const off = p.subscribe(() => heard.push(p.state.song?.title ?? '-'));
  await p.play(SONGS, {from: 'Zed'});
  expect(heard).toContain('One');
  off();
  const count = heard.length;
  await p.stop();
  expect(heard).toHaveLength(count);
});

/** Lets the promises a player has in flight settle. */
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('a music station', () => {
  const STATION = uid(80);
  const program = (n: number, title: string, startsAt: string, endsAt: string) => ({
    itemId: uid(n),
    editionId: uid(300 + n),
    kind: 'song',
    startsAt,
    endsAt,
    durationMs: 60000,
    song: song(n, title),
  });
  const onAir = (title: string, endsAt = '2099-01-01T00:00:00Z', upNext: string[] = []) => ({
    status: 'on_air',
    positionMs: 1000,
    now: program(40, title, '2026-01-01T00:00:00Z', endsAt),
    upNext: upNext.map((t, i) => program(41 + i, t, endsAt, '2099-01-01T00:00:00Z')),
  });
  const live = (n: number, title: string, endsAt?: string) => ({
    status: 201,
    body: {
      stream: {
        sessionId: uid(900 + n),
        streamUrl: `/live/${n}.m3u8`,
        streamKind: 'hls',
        positionMs: 0,
        live: true,
      },
      onAir: onAir(title, endsAt),
    },
  });
  /** A minute after the song on began, by the server's clock that tuning in learns. */
  const MINUTE_IN = '2026-01-01T00:01:00Z';

  test('plays its live stream with what is on as the song, takes only Stop, and the queue waits', async () => {
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    server.queue(`POST /stations/${STATION}/playback`, live(20, 'Tuned'));
    await p.tune(STATION, 'Late Songs');
    expect(audio.loaded.at(-1)).toEqual({url: 'http://server.test/live/20.m3u8', startMs: 0});
    expect(p.state).toMatchObject({
      station: 'Late Songs',
      from: 'Late Songs',
      active: true,
      upNext: [],
    });
    expect(p.state.song?.title).toBe('Tuned');
    const before = sent('POST', '/playback/sessions').length;
    await p.next();
    await p.previous();
    expect(sent('POST', '/playback/sessions')).toHaveLength(before);
    expect(p.state.song?.title).toBe('Tuned');
    await p.stop();
    expect(sent('DELETE', `/playback/sessions/${uid(920)}`)[0].query.get('positionMs')).toBeNull();
    expect(p.state.station).toBeUndefined();
    expect(p.state.active).toBe(false);
  });

  test('a pause leaves it: its session ends and the queue’s song is current again, not playing', async () => {
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    server.queue(`POST /stations/${STATION}/playback`, live(24, 'Tuned'));
    await p.tune(STATION, 'Late Songs');
    const started = sent('POST', '/playback/sessions').length;
    await p.pause();
    expect(sent('DELETE', `/playback/sessions/${uid(924)}`)).toHaveLength(1);
    expect(audio.calls.at(-1)).toBe('stop');
    expect(p.state).toMatchObject({station: undefined, active: false, playing: false, from: 'Zed'});
    expect(titles(p)).toEqual(['One', 'Two', 'Three']);
    expect(sent('POST', '/playback/sessions')).toHaveLength(started);
    await p.resume();
    expect(sent('POST', '/playback/sessions')).toHaveLength(started + 1);
    expect(p.state).toMatchObject({song: {title: 'One'}, active: true, playing: true});
  });

  test('a tuning that fails leaves it with an alert and keeps the queue', async () => {
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    server.queue(`POST /stations/${STATION}/playback`, {
      status: 503,
      body: {code: 'unavailable', message: 'down'},
    });
    await p.tune(STATION, 'Late Songs');
    expect(p.state).toMatchObject({
      station: undefined,
      alert: '“Late Songs” can’t be played',
      active: false,
    });
    expect(titles(p)).toEqual(['One', 'Two', 'Three']);
  });

  test('a stop while the song before it is ending wins: the station is ended unplayed', async () => {
    const p = player();
    await p.play(SONGS, {from: 'Zed'});
    let answer!: () => void;
    server.on(
      `DELETE /playback/sessions/${uid(901)}`,
      () => new Promise((r) => (answer = () => r({status: 204}))),
    );
    server.queue(`POST /stations/${STATION}/playback`, live(23, 'Tuned'));
    const tuning = p.tune(STATION, 'Late Songs');
    await flush();
    const stopping = p.stop();
    answer();
    await expect(tuning).resolves.toBeUndefined();
    await stopping;
    expect(audio.loaded).toHaveLength(1);
    expect(sent('DELETE', `/playback/sessions/${uid(923)}`)).toHaveLength(1);
    expect(p.state).toMatchObject({station: undefined, active: false});
  });

  test('a stream that ends tunes in again; one off the air plays nothing', async () => {
    const p = player();
    server.queue(`POST /stations/${STATION}/playback`, live(21, 'First'), live(22, 'Second'), {
      status: 409,
      body: {code: 'off_air', message: 'Off'},
    });
    await p.tune(STATION, 'Late Songs');
    const songs: (string | undefined)[] = [];
    const off = p.subscribe(() => songs.push(p.state.song?.title));
    audio.emit({kind: 'ended'});
    await flush();
    off();
    // Between the two, what was on stays the song: Now playing never sees nothing playing.
    expect(songs).not.toContain(undefined);
    expect(p.state.song?.title).toBe('Second');
    server.on(`GET /stations/${STATION}`, () => ({
      body: {name: 'Late Songs', kind: 'music', onAir: {status: 'off_schedule', upNext: []}},
    }));
    audio.emit({kind: 'ended'});
    await flush();
    expect(p.state).toMatchObject({station: 'Late Songs', active: false, playing: false});
  });

  test('a station whose stream fails with no way on is read no more', async () => {
    jest.useFakeTimers();
    try {
      const p = player();
      server.queue(`POST /stations/${STATION}/playback`, live(30, 'On', MINUTE_IN));
      server.on(`GET /stations/${STATION}`, () => ({
        body: {name: 'Late Songs', kind: 'music', onAir: onAir('Next', '2026-01-01T00:02:00Z')},
      }));
      server.on(`POST /playback/sessions/${uid(930)}/events`, () => ({
        status: 409,
        body: {code: 'conflict', message: 'none left'},
      }));
      await p.tune(STATION, 'Late Songs');
      audio.emit({kind: 'failed', message: 'codec'});
      await jest.advanceTimersByTimeAsync(0);
      expect(p.state).toMatchObject({
        alert: '“Late Songs” can’t be played',
        active: false,
        station: undefined,
      });
      await jest.advanceTimersByTimeAsync(5 * 60000);
      expect(sent('GET', `/stations/${STATION}`)).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test('a station that cannot be read is read again in a minute, not every second', async () => {
    jest.useFakeTimers();
    try {
      const p = player();
      server.queue(`POST /stations/${STATION}/playback`, live(31, 'On', MINUTE_IN));
      server.on(`GET /stations/${STATION}`, () => ({
        status: 503,
        body: {code: 'unavailable', message: 'down'},
      }));
      await p.tune(STATION, 'Late Songs');
      const heard = jest.fn();
      p.subscribe(heard);
      const reads = () => sent('GET', `/stations/${STATION}`).length;
      // The song on ends 59 seconds in: tuning in answered a second into it.
      await jest.advanceTimersByTimeAsync(59000);
      expect(reads()).toBe(1);
      await jest.advanceTimersByTimeAsync(59000);
      expect(reads()).toBe(1);
      await jest.advanceTimersByTimeAsync(1000);
      expect(reads()).toBe(2);
      expect(heard).not.toHaveBeenCalled();
      server.on(`GET /stations/${STATION}`, () => ({
        body: {name: 'Late Songs', kind: 'music', onAir: onAir('Next', '2026-01-01T00:04:00Z')},
      }));
      await jest.advanceTimersByTimeAsync(60000);
      expect(p.state.song?.title).toBe('Next');
    } finally {
      jest.useRealTimers();
    }
  });

  test('Up next is the station’s songs to come, in its order', async () => {
    const p = player();
    server.queue(`POST /stations/${STATION}/playback`, {
      status: 201,
      body: {...live(32, 'On').body, onAir: onAir('On', MINUTE_IN, ['Two', 'Three'])},
    });
    await p.tune(STATION, 'Late Songs');
    expect(titles(p)).toEqual(['On', 'Two', 'Three']);
  });

  test('off the air it stays tuned saying what is next, and tunes in again as it resumes', async () => {
    jest.useFakeTimers();
    try {
      const p = player();
      const resumes = '2026-01-01T00:03:00Z';
      const off = {
        status: 'between_programs',
        next: program(41, 'Two', resumes, '2026-01-01T00:04:00Z'),
        upNext: [program(41, 'Two', resumes, '2026-01-01T00:04:00Z')],
      };
      server.queue(
        `POST /stations/${STATION}/playback`,
        live(33, 'First', MINUTE_IN),
        {status: 409, body: {code: 'off_air', message: 'Off', resumesAt: resumes}},
        live(34, 'Back'),
      );
      server.on(`GET /stations/${STATION}`, () => ({
        body: {name: 'Late Songs', kind: 'music', onAir: off},
      }));
      await p.tune(STATION, 'Late Songs');
      audio.emit({kind: 'ended'});
      await jest.advanceTimersByTimeAsync(0);
      expect(p.state).toMatchObject({station: 'Late Songs', song: undefined, active: false});
      expect(p.state.waiting).toEqual(caption({kind: 'music', onAir: off as never}));
      expect(titles(p)).toEqual([undefined, 'Two']);
      // Tuned in a second into the song on: the station is back two minutes and 59 seconds on.
      await jest.advanceTimersByTimeAsync(178000);
      expect(sent('POST', `/stations/${STATION}/playback`)).toHaveLength(2);
      await jest.advanceTimersByTimeAsync(1000);
      expect(sent('POST', `/stations/${STATION}/playback`)).toHaveLength(3);
      expect(p.state).toMatchObject({song: {title: 'Back'}, active: true, waiting: undefined});
    } finally {
      jest.useRealTimers();
    }
  });

  test('a tuning another screen made plays without starting a session', async () => {
    const p = player();
    const t = live(23, 'Handed').body;
    await p.tune(STATION, 'Late Songs', {
      state: 'on_air',
      session: t as never,
      onAir: t.onAir as never,
    });
    expect(sent('POST', `/stations/${STATION}/playback`)).toHaveLength(0);
    expect(p.state.song?.title).toBe('Handed');
  });
});
