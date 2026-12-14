// The video player against the server's playback API: Avery (1) plays movie
// 11 and its file 500, whose sidecars the server serves at /subs/.
import {PlayerController, type Params} from '../src/player/controller';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {FakeOutput, fakeEnv, item, settle, stream} from './player-support';

const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello\n';
const FORCED = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<i>Bonjour</i>\n';

function setup(
  params: Params,
  profile: Record<string, unknown> = {},
  more: Partial<ConstructorParameters<typeof PlayerController>[0]> = {},
) {
  const server = new FakeServer();
  const output = new FakeOutput();
  const fetched: string[] = [];
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11)}));
  server.on(`GET /media-files/${uid(500)}`, () => ({
    body: {
      tracks: [
        {id: uid(601), kind: 'subtitle', language: 'eng', isForced: false},
        {id: uid(602), kind: 'subtitle', language: 'fre', isForced: true},
        {id: uid(603), kind: 'audio', language: 'eng', isForced: false},
      ],
    },
  }));
  server.on('DELETE /playback/sessions/' + uid(201), () => ({status: 204}));
  const c = new PlayerController({
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), ...profile} as never,
    output,
    env: fakeEnv,
    params: {id: uid(11), ...params},
    fetchText: async (url) => {
      fetched.push(url);
      return url.endsWith('602.vtt') ? FORCED : VTT;
    },
    ...more,
  });
  return {server, output, c, fetched};
}

const body = (server: FakeServer, method: string, path: string) =>
  server.sent.filter((s) => s.method === method && s.path === path).map((s) => s.body as any);

afterEach(() => jest.useRealTimers());

test('starts the session the route asks for and plays its stream from where the server says', async () => {
  const {server, output, c} = setup({startMs: '0', edition: uid(31), audio: uid(603)});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {positionMs: 0})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  await settle();
  const [sent] = body(server, 'POST', '/playback/sessions');
  expect(sent).toMatchObject({
    profileId: uid(1),
    itemId: uid(11),
    editionId: uid(31),
    audioTrackId: uid(603),
    positionMs: 0,
  });
  expect(sent.snapshot.decoder.videoCodecs[0].codec).toBe('h264');
  expect(sent.snapshot.decoder.segmentFormats).toEqual(['fmp4']);
  expect(sent.snapshot.network).toMatchObject({discoveredLocally: true, auto: true});
  expect(output.loads).toEqual([
    {
      source: {url: `${BASE}/stream/201/master.m3u8`, kind: 'hls', startMs: 0, live: undefined},
      paused: false,
    },
  ]);
  expect(c.title).toBe('Movie 11');
  expect(c.phase).toBe('playing');
  // The menu lists the file's own subtitle tracks, not its forced one.
  expect(c.subtitleTracks.map((t) => t.id)).toEqual([uid(601)]);
  c.close();
});

test('resumes from watch state when the route names no position', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({
    status: 201,
    body: stream(201, {positionMs: 754_000}),
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  expect(body(server, 'POST', '/playback/sessions')[0].positionMs).toBeUndefined();
  expect(output.loads[0].source.startMs).toBe(754_000);
  c.close();
});

test('an episode is titled by its show with its code and name under it', async () => {
  const {server, c} = setup({});
  server.on(`GET /items/${uid(11)}`, () => ({
    body: item(11, {
      kind: 'episode',
      showTitle: 'Planes',
      seasonNumber: 2,
      episodeNumber: 5,
      parsedTitle: 'Takeoff',
    }),
  }));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  expect([c.title, c.line]).toEqual(['Planes', 'S2 E5 · Takeoff']);
  c.close();
});

test('shows the forced sidecar by default, and a picked track once the server takes the pick', async () => {
  const sidecars = [{trackId: uid(602), format: 'webvtt', forced: true, url: '/subs/602.vtt'}];
  const {server, c, fetched} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {sidecars})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/position`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/tracks`, () => ({
    body: {
      action: 'continue',
      stream: stream(201, {
        sidecars: [
          ...sidecars,
          {trackId: uid(601), format: 'srt', forced: false, url: '/subs/601.srt'},
        ],
      }),
    },
  }));
  await c.open();
  expect(c.cue(2000)).toBe('Bonjour');
  expect(c.cue(3000)).toBeUndefined();
  await c.selectSubtitles(uid(601));
  expect(body(server, 'PUT', `/playback/sessions/${uid(201)}/tracks`)).toEqual([
    {subtitleTrackId: uid(601)},
  ]);
  expect(fetched).toEqual([`${BASE}/subs/602.vtt`, `${BASE}/subs/601.srt`]);
  expect(c.cue(2000)).toBe('Hello');
  await c.selectSubtitles('off');
  expect(body(server, 'PUT', `/playback/sessions/${uid(201)}/tracks`)[1]).toEqual({});
  expect(c.cue(2000)).toBeUndefined();
  c.close();
});

test('a stream the player refuses is reported, and the next entry the server answers plays', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.queue(
    `POST /playback/sessions/${uid(201)}/events`,
    {
      body: {
        action: 'restart',
        stream: stream(201, {streamUrl: '/stream/201b/master.m3u8', positionMs: 42_000}),
      },
    },
    {status: 409, body: {code: 'conflict', message: 'No entry left'}},
  );
  await c.open();
  output.position = 41_500;
  output.emit('failed', 'Decoder error 3');
  await settle();
  expect(body(server, 'POST', `/playback/sessions/${uid(201)}/events`)[0]).toEqual({
    kind: 'client_failure',
    positionMs: 41_500,
    reason: 'Decoder error 3',
  });
  expect(output.loads[1].source).toMatchObject({
    url: `${BASE}/stream/201b/master.m3u8`,
    startMs: 42_000,
  });
  output.emit('failed', 'Decoder error 3');
  await settle();
  expect(c.phase).toBe('failed');
  expect(c.error).toBe("This title can't play on this Fire TV.");
  c.close();
});

test('a quality pick sends the network group with that rung’s cap, and a paused restart stays paused', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/position`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/network`, () => ({
    body: {
      action: 'restart',
      stream: stream(201, {streamUrl: '/stream/720/master.m3u8', positionMs: 90_000}),
    },
  }));
  await c.open();
  expect(c.pick).toBe(0);
  output.position = 90_000;
  c.togglePlay();
  await c.selectQuality(1);
  expect(body(server, 'PUT', `/playback/sessions/${uid(201)}/position`)).toEqual([
    {positionMs: 90_000, paused: false},
  ]);
  expect(body(server, 'PUT', `/playback/sessions/${uid(201)}/network`)[0]).toMatchObject({
    auto: false,
    maxBitrate: 3_000_000,
  });
  expect(output.loads[1]).toMatchObject({
    source: {url: `${BASE}/stream/720/master.m3u8`},
    paused: true,
  });
  c.close();
});

test('reports throughput with the position every ten seconds', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/throughput`, () => ({
    body: {action: 'continue', stream: stream(201)},
  }));
  await c.open();
  output.position = 12_345;
  jest.advanceTimersByTime(10_000);
  await settle();
  expect(body(server, 'PUT', `/playback/sessions/${uid(201)}/throughput`)).toEqual([
    {
      measuredBitrate: 8_000_000,
      bufferMs: 12_001,
      rungHeight: 1080,
      rungBitrate: 8_000_000,
      stallCount: 0,
      positionMs: 12_345,
    },
  ]);
  c.close();
});

test('at the end Up next offers what the server named, and Play now plays it from the start', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const {server, output, c} = setup({playlist: uid(70), index: '3'});
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {status: 201, body: stream(202)},
  );
  server.on(`GET /items/${uid(12)}`, () => ({body: item(12)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12', index: 4, editionId: uid(32)},
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
  await c.open();
  await settle();
  expect(c.next?.itemId).toBe(uid(12));
  output.position = 5_400_000;
  output.emit('ended');
  await settle();
  expect(c.phase).toBe('up-next');
  expect(c.upNext?.title).toBe('Movie 12');
  expect(server.sent.find((s) => s.method === 'DELETE')?.query.get('positionMs')).toBe('5400000');
  await c.playNext();
  await settle();
  expect(body(server, 'POST', '/playback/sessions')[1]).toMatchObject({
    itemId: uid(12),
    editionId: uid(32),
    positionMs: 0,
    playlistId: uid(70),
    index: 4,
  });
  expect(c.phase).toBe('playing');
  expect(c.title).toBe('Movie 12');
  c.close();
});

test('Cancel on Up next closes the player', async () => {
  const {server, output, c} = setup({}, {autoplay: false});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  await c.open();
  await settle();
  output.emit('ended');
  await settle();
  expect(c.upNext?.title).toBe('Movie 12');
  expect(c.done).toBe(false);
  c.cancelUpNext();
  expect(c.done).toBe(true);
});

test('with nothing next the player closes at the end', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  output.emit('ended');
  await settle();
  expect(c.upNext).toBeUndefined();
  expect(c.done).toBe(true);
});

test('a Shuffle plays its own next row, never the server’s', async () => {
  const {server, output, c} = setup({run: [uid(11), uid(14), uid(12)].join(',')});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /items/${uid(14)}`, () => ({body: item(14)}));
  await c.open();
  await settle();
  expect(c.next?.itemId).toBe(uid(14));
  output.emit('ended');
  await settle();
  expect(c.upNext?.title).toBe('Movie 14');
  expect(server.paths('GET').some((p) => p.includes('up-next'))).toBe(false);
  c.close();
});

test('Back ends the session at its position and releases the player', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  output.position = 61_000;
  await c.close();
  const end = server.sent.find((s) => s.method === 'DELETE');
  expect(end?.path).toBe(`/playback/sessions/${uid(201)}`);
  expect(end?.query.get('positionMs')).toBe('61000');
  expect(output.stopped).toBe(true);
});

test('a station plays its live stream, and off the air says when it is back', async () => {
  const onAir = {
    status: 'on_air',
    now: {
      itemId: uid(11),
      editionId: uid(31),
      kind: 'movie',
      startsAt: '2026-12-14T20:00:00Z',
      endsAt: '2099-12-14T22:00:00Z',
      durationMs: 7_200_000,
      item: item(11, {parsedTitle: 'Antenna'}),
    },
    positionMs: 600_000,
    upNext: [],
  };
  const {server, output, c} = setup({station: uid(80)});
  server.on(`GET /stations/${uid(80)}`, () => ({
    body: {name: 'Late Movies', kind: 'movies', onAir},
  }));
  server.queue(
    `POST /stations/${uid(80)}/playback`,
    {status: 201, body: {stream: stream(201, {live: true}), onAir}},
    {status: 409, body: {code: 'off_air', message: 'Off the air'}},
  );
  await c.open();
  expect(body(server, 'POST', `/stations/${uid(80)}/playback`)[0].live).toBe(true);
  expect(output.loads[0].source.live).toBe(true);
  expect([c.title, c.line, c.live]).toEqual(['Late Movies', 'Antenna', true]);
  c.togglePlay();
  expect(output.isPaused).toBe(false);
  server.on(`GET /stations/${uid(80)}`, () => ({
    body: {name: 'Late Movies', kind: 'movies', onAir: {status: 'off_schedule', upNext: []}},
  }));
  output.emit('ended');
  await settle();
  expect(c.phase).toBe('off-air');
  expect(c.offAir.length).toBeGreaterThan(0);
  c.close();
});

test('a station the tune screen tuned plays the session it started, starting none of its own', async () => {
  const onAir = {status: 'on_air', positionMs: 0, upNext: []};
  const {server, output, c} = setup(
    {station: uid(80)},
    {},
    {tuned: {state: 'on_air', session: {stream: stream(201, {live: true}), onAir}, onAir} as never},
  );
  server.on(`GET /stations/${uid(80)}`, () => ({
    body: {name: 'Late Movies', kind: 'movies', onAir},
  }));
  await c.open();
  expect(body(server, 'POST', `/stations/${uid(80)}/playback`)).toHaveLength(0);
  expect(output.loads[0].source.url).toBe(`${BASE}/stream/201/master.m3u8`);
  output.position = 5000;
  await c.close();
  expect(server.sent.find((s) => s.method === 'DELETE')?.path).toBe(
    `/playback/sessions/${uid(201)}`,
  );
});

test('a Watch together loads held at the shared position for its sync to start', async () => {
  const {server, output, c} = setup({together: uid(90)});
  server.on(`GET /watch-together/${uid(90)}`, () => ({
    body: {
      id: uid(90),
      itemId: uid(11),
      status: 'started',
      started: true,
      members: [],
      playing: false,
      positionMs: 300_000,
      effectivePositionMs: 300_000,
      version: 3,
      serverTimeMs: Date.now(),
      effectiveAtMs: Date.now(),
    },
  }));
  server.on('POST /playback/sessions', () => ({
    status: 201,
    body: stream(201, {positionMs: 300_000}),
  }));
  await c.open();
  expect(body(server, 'POST', '/playback/sessions')[0].positionMs).toBe(300_000);
  expect(output.loads[0].paused).toBe(true);
  expect(c.next).toBeUndefined();
  await c.close();
});

test('the details’ Watch together keeps the player in step: its end closes it with who ended it', async () => {
  const wt = {
    id: uid(90),
    itemId: uid(11),
    status: 'started',
    started: true,
    members: [],
    playing: false,
    positionMs: 0,
    effectivePositionMs: 0,
    version: 3,
    serverTimeMs: Date.now(),
    effectiveAtMs: Date.now(),
  };
  const listeners = new Set<() => void>();
  const ports: unknown[] = [];
  const left: string[] = [];
  const shared = {
    current: wt as never,
    ending: undefined as {notice?: string} | undefined,
    attach: (port: unknown) => {
      ports.push(port);
      return {local() {}, ready() {}, stop() {}} as never;
    },
    detach: () => left.push('detach'),
    leave: async () => {
      left.push('leave');
    },
    endForAll: async () => {
      left.push('everyone');
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const {server, c} = setup({together: uid(90)}, {}, {shared});
  server.on(`GET /watch-together/${uid(90)}`, () => ({body: wt}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  await c.open();
  await settle();
  expect(ports).toHaveLength(1);
  expect(server.sent.filter((x) => x.path.startsWith('/watch-together'))).toHaveLength(1);
  shared.current = undefined as never;
  shared.ending = {notice: 'Helga ended Watch Together'};
  listeners.forEach((l) => l());
  expect(c.done).toBe(true);
  expect(c.notice).toBe('Helga ended Watch Together');
  await c.close('everyone');
  expect(left).toEqual(['everyone', 'detach']);
  expect(listeners.size).toBe(0);
});
