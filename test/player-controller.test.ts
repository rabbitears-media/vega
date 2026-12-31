// The video player against the server's playback API: Avery (1) plays movie
// 11 and its file 500, whose sidecars the server serves at /subs/.
import {PlayerController, type Params} from '../src/player/controller';
import type {Group, Scope} from '../src/sync/replica';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, poke, uid} from './support/fixture';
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
        {id: uid(601), kind: 'subtitle', language: 'eng', forced: false},
        {id: uid(602), kind: 'subtitle', language: 'fre', forced: true},
        {id: uid(603), kind: 'audio', language: 'eng', forced: false},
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

test('shows the full track the server picked by the profile’s subtitle language, checked', async () => {
  const sidecars = [{trackId: uid(601), format: 'webvtt', forced: false, url: '/subs/601.vtt'}];
  const {server, c, fetched} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {sidecars})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  expect(c.subtitle).toBe(uid(601));
  expect(fetched).toEqual([`${BASE}/subs/601.vtt`]);
  expect(c.cue(2000)).toBe('Hello');
  c.close();
});

test('a picked track stays picked when the server starts the title again', async () => {
  const sidecars = [
    {trackId: uid(602), format: 'webvtt', forced: true, url: '/subs/602.vtt'},
    {trackId: uid(601), format: 'webvtt', forced: false, url: '/subs/601.vtt'},
  ];
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/tracks`, () => ({
    body: {action: 'restart', stream: stream(201, {sidecars})},
  }));
  await c.open();
  await c.selectSubtitles(uid(601));
  expect(output.loads).toHaveLength(2);
  expect(c.subtitle).toBe(uid(601));
  expect(c.cue(2000)).toBe('Hello');
  c.close();
});

test('a title Next plays shows its own server-picked subtitles, whatever was picked before', async () => {
  const {server, c} = setup({});
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {
      status: 201,
      body: stream(202, {
        mediaFileId: uid(501),
        sidecars: [{trackId: uid(702), format: 'webvtt', forced: true, url: '/subs/702.vtt'}],
      }),
    },
  );
  server.on('DELETE /playback/sessions/' + uid(202), () => ({status: 204}));
  server.on(`GET /items/${uid(12)}`, () => ({body: item(12)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/tracks`, () => ({
    body: {action: 'continue', stream: stream(201)},
  }));
  await c.open();
  await settle();
  await c.selectSubtitles(uid(601));
  await c.playNext();
  await settle();
  expect(c.subtitle).toBe('forced');
  expect(c.cue(2000)).toBe('Hello');
  c.close();
});

test('a reload of the same file and track keeps its subtitles without fetching them again', async () => {
  const sidecars = [{trackId: uid(602), format: 'webvtt', forced: true, url: '/subs/602.vtt'}];
  const {server, output, c, fetched} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {sidecars})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/position`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/network`, () => ({
    body: {
      action: 'restart',
      stream: stream(201, {sidecars, streamUrl: '/stream/720/master.m3u8'}),
    },
  }));
  await c.open();
  await c.selectQuality(1);
  expect(output.loads).toHaveLength(2);
  expect(fetched).toEqual([`${BASE}/subs/602.vtt`]);
  expect(c.cue(2000)).toBe('Bonjour');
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
  expect(c.error).toBe('This title can’t play on this Fire TV.');
  c.close();
});

const OFF_SERVER = [
  'https://evil.com/stream/x.m3u8',
  '//evil.com/x',
  '@evil.com/x',
  '/\\evil.com/x',
];

test.each(OFF_SERVER)(
  'a stream at %s is never loaded; it is reported and the next entry plays',
  async (streamUrl) => {
    const {server, output, c} = setup({});
    server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {streamUrl})}));
    server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
    server.queue(
      `POST /playback/sessions/${uid(201)}/events`,
      {body: {action: 'restart', stream: stream(201, {streamUrl: '/stream/201b/master.m3u8'})}},
      {status: 409, body: {code: 'conflict', message: 'No entry left'}},
    );
    await c.open();
    await settle();
    expect(body(server, 'POST', `/playback/sessions/${uid(201)}/events`)[0]).toMatchObject({
      kind: 'client_failure',
      reason: 'The stream is not on this server.',
    });
    expect(output.loads.map((l) => l.source.url)).toEqual([`${BASE}/stream/201b/master.m3u8`]);
    c.close();
  },
);

test.each(OFF_SERVER)('subtitles at %s are never fetched', async (url) => {
  const report = jest.fn();
  const sidecars = [{trackId: uid(602), format: 'webvtt', forced: true, url}];
  const {server, c, fetched} = setup({}, {}, {report});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {sidecars})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  await settle();
  expect(fetched).toEqual([]);
  expect(c.cue(2000)).toBeUndefined();
  expect(report).toHaveBeenCalledWith('player.subtitles', expect.any(Error));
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

test('a session started again in place asks for the picked rung’s cap again', async () => {
  const {server, output, c} = setup({});
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {status: 201, body: stream(202, {positionMs: 20_000})},
  );
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/network`, () => ({
    body: {action: 'continue', stream: stream(201)},
  }));
  let gone = false;
  server.on(`PUT /playback/sessions/${uid(201)}/position`, (_, b) =>
    gone && !(b as {paused: boolean}).paused
      ? {status: 404, body: {code: 'not_found', message: 'gone'}}
      : {status: 204},
  );
  await c.open();
  output.emit('playing');
  await c.selectQuality(1);
  output.position = 20_000;
  c.togglePlay();
  output.emit('paused');
  await settle();
  gone = true;
  c.togglePlay();
  output.emit('playing');
  await settle();
  expect(body(server, 'POST', '/playback/sessions')[1].snapshot.network).toMatchObject({
    auto: false,
    maxBitrate: 3_000_000,
  });
  expect(c.pick).toBe(1);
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
      stallCount: 2,
      positionMs: 12_345,
    },
  ]);
  c.close();
});

test('a pause is reported once and nothing is sent while paused; playing again reports on', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/position`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/throughput`, () => ({
    body: {action: 'continue', stream: stream(201)},
  }));
  const position = () => body(server, 'PUT', `/playback/sessions/${uid(201)}/position`);
  const throughput = () => body(server, 'PUT', `/playback/sessions/${uid(201)}/throughput`);
  await c.open();
  output.emit('playing');
  output.position = 20_000;
  c.togglePlay();
  output.emit('paused');
  await settle();
  expect(position()).toEqual([{positionMs: 20_000, paused: true}]);
  jest.advanceTimersByTime(60_000);
  await settle();
  expect(throughput()).toHaveLength(0);
  expect(position()).toHaveLength(1);
  c.togglePlay();
  output.emit('playing');
  await settle();
  expect(position()).toEqual([
    {positionMs: 20_000, paused: true},
    {positionMs: 20_000, paused: false},
  ]);
  expect(server.paths('POST').filter((p) => p === '/playback/sessions')).toHaveLength(1);
  jest.advanceTimersByTime(10_000);
  await settle();
  expect(throughput()).toHaveLength(1);
  c.close();
});

test('a player held paused, as a Watch together loads, is not reported until it plays', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  output.isPaused = true;
  output.emit('paused');
  jest.advanceTimersByTime(30_000);
  await settle();
  expect(
    server.sent.filter((s) => s.path.includes('/position') || s.path.includes('/throughput')),
  ).toEqual([]);
  c.close();
});

test('playing on after the server ended the session starts a new one at the paused position', async () => {
  const {server, output, c} = setup({});
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {status: 201, body: stream(202, {positionMs: 20_000})},
  );
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/position`, (_, b) =>
    (b as {paused: boolean}).paused
      ? {status: 204}
      : {status: 404, body: {code: 'not_found', message: 'gone'}},
  );
  await c.open();
  output.emit('playing');
  output.position = 20_000;
  c.togglePlay();
  output.emit('paused');
  await settle();
  c.togglePlay();
  output.emit('playing');
  await settle();
  expect(body(server, 'POST', '/playback/sessions')[1]).toMatchObject({
    itemId: uid(11),
    positionMs: 20_000,
  });
  expect(output.loads[1]).toMatchObject({
    source: {url: `${BASE}/stream/202/master.m3u8`, startMs: 20_000},
    paused: false,
  });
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

test('the title Next plays after a quality pick is asked for Auto, as on Apple TV', async () => {
  const {server, c} = setup({});
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {status: 201, body: stream(202)},
  );
  server.on(`GET /items/${uid(12)}`, () => ({body: item(12)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/position`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(201)}/network`, () => ({
    body: {action: 'continue', stream: stream(201)},
  }));
  await c.open();
  await settle();
  await c.selectQuality(1);
  await c.playNext();
  await settle();
  const network = body(server, 'POST', '/playback/sessions')[1].snapshot.network;
  expect(network.auto).toBe(true);
  expect(network.maxBitrate).toBeUndefined();
  expect(c.pick).toBe(0);
  c.close();
});

test.each([
  [
    'a playlist',
    {playlist: uid(70), index: '3'},
    {index: 4},
    {[`GET /profiles/${uid(1)}/playlists/${uid(70)}`]: {name: 'MCU Chronological', itemCount: 27}},
    '5 of 27 in MCU Chronological',
  ],
  [
    'a collection',
    {collection: uid(80)},
    {collectionId: uid(80)},
    {
      [`GET /collections/${uid(80)}`]: {name: 'Alien Collection'},
      [`GET /collections/${uid(80)}/movies`]: {items: [item(11), item(12), item(13)]},
    },
    '2 of 3 in Alien Collection',
  ],
])(
  'Up next in %s says the next title’s place in it',
  async (_, params, next, answers: Record<string, object>, line) => {
    const {server, output, c} = setup(params);
    server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
    server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
      body: {itemId: uid(12), kind: 'movie', title: 'Movie 12', ...next},
    }));
    for (const [route, answer] of Object.entries(answers)) server.on(route, () => ({body: answer}));
    await c.open();
    await settle();
    output.emit('ended');
    await settle();
    expect(c.upNext).toMatchObject({title: 'Movie 12', line});
    c.close();
  },
);

test('Up next outside a playlist or collection names only the title', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  await c.open();
  await settle();
  output.emit('ended');
  await settle();
  expect(c.upNext?.line).toBeUndefined();
  expect(
    server.paths('GET').some((p) => p.includes('playlists') || p.includes('collections')),
  ).toBe(false);
  c.close();
});

test('the screens under the player hear its titles’ watch changes once each, as each ends', async () => {
  const fixture = new Fixture();
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  replica.profile = uid(1);
  const heard: [Group, Scope][] = [];
  replica.subscribe((g, s) => heard.push([g, s]));
  const {server, output, c} = setup(
    {playlist: uid(70), index: '3'},
    {},
    {hold: (id) => replica.hold(id)},
  );
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {status: 201, body: stream(202)},
  );
  server.on('DELETE /playback/sessions/' + uid(202), () => ({status: 204}));
  server.on(`GET /items/${uid(12)}`, () => ({body: item(12)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12', index: 4},
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
  const reported = (...rows: [string, ...string[]][]) =>
    poke(
      replica,
      async () => 0,
      ...rows.map(([t, ...k]) => [t, uid(1), ...k] as [string, string, string]),
    );
  try {
    await c.open();
    await settle();
    await reported(['watch_state', uid(11)], ['playlist_progress', uid(70)]);
    await reported(['watch_state', uid(11)], ['watch_state', uid(13)]);
    expect(heard).toEqual([['watched', {rows: {watch_state: [[uid(1), uid(13)]]}}]]);
    heard.length = 0;
    output.emit('ended');
    await settle();
    expect(c.phase).toBe('up-next');
    expect(heard).toEqual([
      ['watched', {rows: {watch_state: [[uid(1), uid(11)]]}}],
      ['progress', {rows: {playlist_progress: [[uid(1), uid(70)]]}}],
    ]);
    heard.length = 0;
    await c.playNext();
    await settle();
    await reported(['watch_state', uid(12)], ['playlist_progress', uid(70)]);
    expect(heard).toEqual([]);
    await c.close();
    expect(heard).toEqual([
      ['watched', {rows: {watch_state: [[uid(1), uid(12)]]}}],
      ['progress', {rows: {playlist_progress: [[uid(1), uid(70)]]}}],
    ]);
  } finally {
    await fixture.remove();
  }
});

test('a title that fails to play lets its watch changes through', async () => {
  const held: string[] = [];
  const {server, c} = setup(
    {},
    {},
    {
      hold: (id) => {
        held.push(id);
        return () => held.splice(held.indexOf(id), 1);
      },
    },
  );
  server.on('POST /playback/sessions', () => ({
    status: 409,
    body: {code: 'conflict', message: 'No entry'},
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  await settle();
  expect(c.phase).toBe('failed');
  expect(held).toEqual([]);
  await c.close();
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

test('an Up next the server fails to answer at the end closes the player, reported', async () => {
  const reported: string[] = [];
  const {server, output, c} = setup({}, {}, {report: (context) => reported.push(context)});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    status: 500,
    body: {code: 'internal', message: 'Down'},
  }));
  await c.open();
  await settle();
  output.emit('ended');
  await settle();
  expect(c.upNext).toBeUndefined();
  expect(c.done).toBe(true);
  expect(reported).toEqual(['player.up-next']);
});

// As Search plays a result: no Next, no Up next, never what the server would play after it.
test('a title played alone offers nothing next and closes at its end', async () => {
  const {server, output, c} = setup({alone: '1'});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'episode', title: 'Episode 12'},
  }));
  await c.open();
  await settle();
  expect(c.next).toBeUndefined();
  output.emit('ended');
  await settle();
  expect(c.upNext).toBeUndefined();
  expect(c.done).toBe(true);
  expect(server.paths('GET').some((p) => p.includes('up-next'))).toBe(false);
});

test('the picture rolls once the player plays, and not while it waits for data', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  await c.open();
  await settle();
  expect(c.phase).toBe('playing');
  expect(c.rolling).toBe(false);
  output.emit('playing');
  expect(c.rolling).toBe(true);
  output.emit('buffering');
  expect(c.rolling).toBe(false);
  output.emit('paused');
  expect(c.rolling).toBe(true);
  c.close();
});

test('only a wait the output calls a stall posts a stall event, not a seek’s', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`POST /playback/sessions/${uid(201)}/events`, () => ({status: 204}));
  await c.open();
  await settle();
  output.emit('playing');
  output.position = 30_000;
  output.emit('buffering');
  await settle();
  expect(body(server, 'POST', `/playback/sessions/${uid(201)}/events`)).toEqual([]);
  output.emit('playing');
  output.emit('buffering', undefined, true);
  await settle();
  expect(body(server, 'POST', `/playback/sessions/${uid(201)}/events`)).toEqual([
    {kind: 'stall', positionMs: 30_000},
  ]);
  c.close();
});

test('the playhead is read for the views showing it only while the picture plays', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on('GET /events', () => new Promise(() => {}));
  let reads = 0;
  const read = async () => {
    reads = 0;
    jest.advanceTimersByTime(1000);
    await settle();
    return reads;
  };
  const release = holdLoad(output);
  const opened = c.open();
  const off = c.onPlayhead(() => reads++);
  await settle();
  expect(await read()).toBe(0);
  release();
  await opened;
  await settle();
  expect(await read()).toBe(4);
  c.togglePlay();
  output.emit('paused');
  expect(await read()).toBe(0);
  c.togglePlay();
  output.emit('playing');
  expect(await read()).toBe(4);
  // With no segments in the file, the clock runs only for a view.
  const running = jest.getTimerCount();
  off();
  expect(jest.getTimerCount()).toBe(running - 1);
  expect(await read()).toBe(0);
  c.onPlayhead(() => reads++);
  await c.close();
  expect(await read()).toBe(0);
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

test('Back stops the player at once, before the server answers the session’s end', async () => {
  const {server, output, c} = setup({});
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  let answer!: () => void;
  server.on(
    'DELETE /playback/sessions/' + uid(201),
    () => new Promise((r) => (answer = () => r({status: 204}))),
  );
  await c.open();
  output.position = 61_000;
  const closed = c.close();
  await settle();
  expect(output.stopped).toBe(true);
  expect(server.sent.find((s) => s.method === 'DELETE')?.query.get('positionMs')).toBe('61000');
  answer();
  await closed;
});

test('Back in a Watch Together stops the player before leaving it', async () => {
  let leave!: () => void;
  const shared = {
    current: together({playing: false}) as never,
    ending: undefined,
    attach: () => ({local() {}, ready() {}, stop() {}} as never),
    detach() {},
    leave: () => new Promise<void>((r) => (leave = r)),
    endForAll: async () => {},
    subscribe: () => () => {},
  };
  const {server, output, c} = setup({together: uid(90)}, {}, {shared});
  server.on(`GET /watch-together/${uid(90)}`, () => ({body: together({playing: false})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  await c.open();
  await settle();
  const closed = c.close();
  await settle();
  expect(output.stopped).toBe(true);
  leave();
  await closed;
});

test('Back in a Watch Together names every other member in it, present or not, as Apple TV does', async () => {
  const wt = together({
    playing: false,
    title: 'Dune',
    members: [
      {accountId: uid(1), name: 'Avery', thisDevice: true, present: true},
      {accountId: uid(2), name: 'Helga', present: false},
      {accountId: uid(3), name: 'Jason', present: true},
    ],
  });
  const shared = {
    current: wt as never,
    ending: undefined,
    attach: () => ({local() {}, ready() {}, stop() {}} as never),
    detach() {},
    leave: async () => {},
    endForAll: async () => {},
    subscribe: () => () => {},
  };
  const {server, c} = setup({together: uid(90)}, {}, {shared});
  server.on(`GET /watch-together/${uid(90)}`, () => ({body: wt}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  await c.open();
  await settle();
  expect(c.stillWatching).toBe('Helga and Jason are still watching Dune.');
  await c.close();
  expect(c.stillWatching).toBeUndefined();
});

test('closed while the stream loads, a Watch Together starts no report, clock or sync', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const ports: unknown[] = [];
  const shared = {
    current: undefined,
    ending: undefined,
    attach: (port: unknown) => {
      ports.push(port);
      return {local() {}, ready() {}, stop() {}} as never;
    },
    detach() {},
    leave: async () => {},
    endForAll: async () => {},
    subscribe: () => () => {},
  };
  const {server, output, c} = setup({together: uid(90)}, {}, {shared});
  server.on(`GET /watch-together/${uid(90)}`, () => ({body: together({playing: false})}));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: [], segments: [INTRO]}}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  const release = holdLoad(output);
  const opened = c.open();
  await settle();
  expect(output.loads).toHaveLength(1);
  await c.close();
  release();
  await opened;
  await settle();
  expect(ports).toEqual([]);
  jest.advanceTimersByTime(60_000);
  await settle();
  expect(jest.getTimerCount()).toBe(0);
});

test('closed while a station’s stream loads, the player reports nothing after', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const {server, output, c} = setup({station: uid(80)});
  const onAir = {
    status: 'on_air',
    positionMs: 0,
    upNext: [],
    now: {itemId: uid(11), kind: 'movie'},
  };
  server.on(`GET /stations/${uid(80)}`, () => ({
    body: {name: 'Late Movies', kind: 'movies', onAir},
  }));
  server.on(`POST /stations/${uid(80)}/playback`, () => ({
    status: 201,
    body: {stream: stream(201, {live: true}), onAir},
  }));
  const release = holdLoad(output);
  const opened = c.open();
  await settle();
  expect(output.loads).toHaveLength(1);
  await c.close();
  release();
  await opened;
  await settle();
  jest.advanceTimersByTime(60_000);
  await settle();
  expect(jest.getTimerCount()).toBe(0);
});

test('a station plays its live stream, and off the air says when it is back', async () => {
  jest.useFakeTimers({
    doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'],
    now: new Date('2026-12-14T20:10:00Z'),
  });
  const onAir = {
    status: 'on_air',
    now: {
      itemId: uid(11),
      editionId: uid(31),
      kind: 'movie',
      startsAt: '2026-12-14T20:00:00Z',
      endsAt: '2026-12-14T22:00:00Z',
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
  // The stream runs ahead of the schedule: it asks again once the program is over by it.
  jest.advanceTimersByTime(6_600_000);
  await settle();
  expect(c.phase).toBe('off-air');
  expect(c.offAir.length).toBeGreaterThan(0);
  c.close();
});

test('a station tuned off the air waits on one timer, to tune again, and a close clears it', async () => {
  jest.useFakeTimers({
    doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'],
    now: new Date('2026-12-14T20:10:00Z'),
  });
  const startsAt = '2026-12-14T21:00:00Z';
  const {server, c} = setup({station: uid(80)});
  server.on(`GET /stations/${uid(80)}`, () => ({
    body: {
      name: 'Late Movies',
      kind: 'movies',
      onAir: {
        status: 'off_schedule',
        next: {itemId: uid(11), kind: 'movie', startsAt, endsAt: '2026-12-14T23:00:00Z'},
        upNext: [],
      },
    },
  }));
  server.on(`POST /stations/${uid(80)}/playback`, () => ({
    status: 409,
    body: {code: 'off_air', message: 'Off the air', resumesAt: startsAt},
  }));
  await c.open();
  expect(c.phase).toBe('off-air');
  expect(jest.getTimerCount()).toBe(1);
  await c.close();
  expect(jest.getTimerCount()).toBe(0);
});

test('a station stream that ends between programs is asked for again no sooner than a second later', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const ident = {status: 'between_programs', upNext: []};
  const {server, output, c} = setup({station: uid(80)});
  server.on(`GET /stations/${uid(80)}`, () => ({
    body: {name: 'Late Movies', kind: 'movies', onAir: ident},
  }));
  server.on(`POST /stations/${uid(80)}/playback`, () => ({
    status: 201,
    body: {stream: stream(201, {live: true}), onAir: ident},
  }));
  const posts = () => body(server, 'POST', `/stations/${uid(80)}/playback`).length;
  await c.open();
  expect(posts()).toBe(1);
  output.emit('ended');
  await settle();
  jest.advanceTimersByTime(999);
  await settle();
  expect(posts()).toBe(1);
  jest.advanceTimersByTime(1);
  await settle();
  expect(posts()).toBe(2);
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

test('a Watch Together loads held at the shared position for its sync to start', async () => {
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

test('the details’ Watch Together keeps the player in step: its end closes it with who ended it', async () => {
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

/** A hold that records the ids it keeps until released. */
function holds() {
  const held: string[] = [];
  const hold = (id: string) => {
    held.push(id);
    return () => {
      held.splice(held.indexOf(id), 1);
    };
  };
  return {held, hold};
}

test('closed while it reads the Watch Together it joins, the player starts and holds nothing', async () => {
  const {held, hold} = holds();
  const {server, c} = setup({together: uid(90)}, {}, {hold});
  let answer!: () => void;
  server.on(
    `GET /watch-together/${uid(90)}`,
    () => new Promise((r) => (answer = () => r({body: together()}))),
  );
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  const opened = c.open();
  await settle();
  await c.close();
  answer();
  await opened;
  await settle();
  expect(held).toEqual([]);
  expect(server.paths('GET')).not.toContain('/events');
  expect(server.paths('POST')).toEqual([]);
});

test('closed while Next ends the session before it, the player starts nothing more', async () => {
  const {held, hold} = holds();
  const {server, c} = setup({}, {}, {hold});
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {status: 201, body: stream(202)},
  );
  server.on('DELETE /playback/sessions/' + uid(202), () => ({status: 204}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  let ended!: () => void;
  server.on(
    'DELETE /playback/sessions/' + uid(201),
    () => new Promise((r) => (ended = () => r({status: 204}))),
  );
  await c.open();
  await settle();
  expect(c.next?.itemId).toBe(uid(12));
  const next = c.playNext();
  await settle();
  await c.close();
  ended();
  await next;
  await settle();
  expect(c.phase).toBe('closed');
  expect(held).toEqual([]);
  expect(server.paths('POST')).toEqual(['/playback/sessions']);
});

// Handoff -----------------------------------------------------------------

const there = {
  id: uid(301),
  itemId: uid(11),
  deviceId: uid(77),
  deviceName: 'Living Room',
  platform: 'web',
  thisDevice: false,
  positionMs: 2_472_000,
  createdAt: '2026-12-14T20:00:00Z',
  modifiedAt: '2026-12-14T20:41:12Z',
};
const together = (over: Record<string, unknown> = {}) => ({
  id: uid(90),
  itemId: uid(11),
  status: 'started',
  started: true,
  members: [],
  playing: true,
  positionMs: 2_472_000,
  effectivePositionMs: 2_472_000,
  version: 3,
  serverTimeMs: Date.now(),
  effectiveAtMs: Date.now(),
  ...over,
});

/** The open player stops at the handoff question; answers the question. */
async function asked(c: PlayerController) {
  for (let i = 0; i < 50 && c.phase !== 'asking'; i++) await settle();
  return c.asking;
}

function playing(server: FakeServer) {
  server.on('GET /playback/sessions', () => ({
    body: {items: [{...there, id: uid(300), thisDevice: true}, there]},
  }));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
}

test('a title playing on another device asks first; Move here plays it here from where it was', async () => {
  const {server, output, c} = setup({});
  playing(server);
  server.on(`POST /playback/sessions/${uid(301)}/move`, () => ({
    body: {...there, positionMs: 2_473_000, endedAt: '2026-12-14T20:41:13Z'},
  }));
  const opening = c.open();
  expect(await asked(c)).toBe('Playing on Living Room at 41:12');
  expect(server.paths('POST')).toEqual([]);
  expect(output.loads).toEqual([]);
  c.answer('move');
  await opening;
  expect(server.sent.find((s) => s.path === '/playback/sessions')?.query.get('itemId')).toBe(
    uid(11),
  );
  expect(body(server, 'POST', '/playback/sessions')[0].positionMs).toBe(2_473_000);
  expect(c.phase).toBe('playing');
  await c.close();
});

test('Cancel on the handoff question closes the player without playing', async () => {
  const {server, c} = setup({});
  playing(server);
  const opening = c.open();
  await asked(c);
  c.answer(undefined);
  await opening;
  expect(c.done).toBe(true);
  expect(server.paths('POST')).toEqual([]);
  await c.close();
});

test('Watch Together on the handoff question opens one from that session and plays in it', async () => {
  const {server, output, c} = setup({});
  playing(server);
  server.on('POST /watch-together', () => ({status: 201, body: together()}));
  server.on(`GET /watch-together/${uid(90)}`, () => ({body: together()}));
  const opening = c.open();
  await asked(c);
  c.answer('together');
  await opening;
  expect(body(server, 'POST', '/watch-together')).toEqual([
    {itemId: uid(11), fromSessionId: uid(301)},
  ]);
  expect(c.together?.id).toBe(uid(90));
  expect(body(server, 'POST', '/playback/sessions')[0].positionMs).toBe(2_472_000);
  expect(output.loads[0].paused).toBe(true);
  await c.close();
});

test.each([`POST /watch-together`, `GET /watch-together/${uid(90)}`])(
  'closed during the handoff’s %s, the player leaves the Watch Together it opened',
  async (route) => {
    const {server, c} = setup({});
    playing(server);
    server.on('POST /watch-together', () => ({status: 201, body: together()}));
    server.on(`GET /watch-together/${uid(90)}`, () => ({body: together()}));
    server.on(`DELETE /watch-together/${uid(90)}`, () => ({status: 204}));
    let answer!: () => void;
    server.on(route, () => new Promise((r) => (answer = () => r({status: 201, body: together()}))));
    const opening = c.open();
    await asked(c);
    c.answer('together');
    for (let i = 0; i < 20 && !answer; i++) await settle();
    await c.close();
    answer();
    await opening;
    await settle();
    expect(server.paths('DELETE')).toContain(`/watch-together/${uid(90)}`);
    expect(server.paths('POST')).not.toContain('/playback/sessions');
    expect(c.together).toBeUndefined();
  },
);

test('a route that says where to start, and a Watch Together, never ask', async () => {
  const {server, c} = setup({startMs: '0'});
  playing(server);
  await c.open();
  expect(server.paths('GET')).not.toContain('/playback/sessions');
  expect(c.phase).toBe('playing');
  await c.close();
});

test('the live poll asks a server that lists events-exact-kinds only for the kinds the player reads', async () => {
  const {server, c} = setup({startMs: '0'});
  playing(server);
  server.on('GET /health', () => ({body: {status: 'ok', features: ['events-exact-kinds']}}));
  server.on('GET /events', () => new Promise(() => {}));
  await c.open();
  await settle();
  const ask = server.sent.find((s) => s.path === '/events');
  expect(ask?.query.getAll('kinds')).toEqual(['playback', 'watch_together']);
  expect(ask?.query.get('exact')).toBe('true');
  await c.close();
});

test('a session another device moved closes the player saying where it went', async () => {
  const {server, output, c} = setup({startMs: '0'});
  playing(server);
  let tell: (a: {status?: number; body?: unknown}) => void = () => {};
  server.queue('GET /events', {body: {cursor: '1', resync: false, events: []}});
  server.on('GET /events', () => new Promise((r) => (tell = r)));
  server.on(`GET /playback/sessions/${uid(201)}`, () => ({
    body: {...there, id: uid(201), movedToDeviceName: 'Kitchen iPad'},
  }));
  await c.open();
  await settle();
  tell({
    body: {
      cursor: '2',
      resync: false,
      events: [
        {kind: 'playback', change: 'moved', sessionId: uid(999)},
        {kind: 'playback', change: 'moved', sessionId: uid(201)},
      ],
    },
  });
  for (let i = 0; i < 20 && !c.done; i++) await settle();
  expect(c.done).toBe(true);
  expect(c.notice).toBe('Moved to Kitchen iPad');
  await c.close();
  // Its session already ended there; closing never ends it again at this position.
  expect(server.paths('DELETE')).toEqual([]);
  expect(output.stopped).toBe(true);
});

test('a Watch Together another device opened from this session is joined, playing from here', async () => {
  const {server, output, c} = setup({startMs: '0'});
  playing(server);
  let tell: (a: {status?: number; body?: unknown}) => void = () => {};
  server.on('GET /events', () => new Promise((r) => (tell = r)));
  server.on(`POST /watch-together/${uid(90)}/join`, () => ({body: together()}));
  server.on(`PUT /watch-together/${uid(90)}/state`, () => ({body: together({version: 4})}));
  await c.open();
  await settle();
  output.position = 61_000;
  tell({
    body: {
      cursor: '2',
      resync: false,
      events: [
        {kind: 'watch_together', change: 'opened', sessionId: uid(201), watchTogetherId: uid(90)},
      ],
    },
  });
  for (let i = 0; i < 20 && !c.together; i++) await settle();
  expect(c.together?.version).toBe(4);
  expect(body(server, 'PUT', `/watch-together/${uid(90)}/state`)).toEqual([
    {playing: true, positionMs: 61_000},
  ]);
  expect(c.next).toBeUndefined();
  await c.close();
});

test('closed while it joins a Watch Together opened from its session, the player leaves it', async () => {
  const {server, c} = setup({startMs: '0'});
  playing(server);
  let tell: (a: {status?: number; body?: unknown}) => void = () => {};
  server.on('GET /events', () => new Promise((r) => (tell = r)));
  let joined!: () => void;
  server.on(
    `POST /watch-together/${uid(90)}/join`,
    () => new Promise((r) => (joined = () => r({body: together()}))),
  );
  server.on(`PUT /watch-together/${uid(90)}/state`, () => ({body: together({version: 4})}));
  server.on(`DELETE /watch-together/${uid(90)}`, () => ({status: 204}));
  await c.open();
  await settle();
  tell({
    body: {
      cursor: '2',
      resync: false,
      events: [
        {kind: 'watch_together', change: 'opened', sessionId: uid(201), watchTogetherId: uid(90)},
      ],
    },
  });
  for (let i = 0; i < 20 && !joined; i++) await settle();
  await c.close();
  joined();
  await settle();
  expect(server.paths('DELETE')).toContain(`/watch-together/${uid(90)}`);
  expect(body(server, 'PUT', `/watch-together/${uid(90)}/state`)).toEqual([]);
  expect(c.together).toBeUndefined();
});

/** A player that has not yet loaded: it reports no duration and the pre-seek 0 until released. */
function holdLoad(output: FakeOutput) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  output.load = async (source, paused = false) => {
    output.loads.push({source, paused});
    output.duration = undefined;
    output.position = 0;
    await gate;
    output.position = source.startMs + 500;
    output.duration = 7_000_000;
  };
  return release;
}

const editions = [
  {id: uid(31), name: 'Standard', isDefault: true, runtimeMs: 6_000_000, copies: []},
  {id: uid(32), name: 'Extended', isDefault: false, runtimeMs: 8_000_000, copies: []},
];

test('until the player has the media, the bar shows the stream’s start and the played edition’s runtime', async () => {
  const {server, output, c} = setup({edition: uid(32)});
  server.on(`GET /items/${uid(11)}`, () => ({
    body: item(11, {editions, metadata: {runtimeMinutes: 99}}),
  }));
  server.on('POST /playback/sessions', () => ({
    status: 201,
    body: stream(201, {positionMs: 754_000}),
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  const release = holdLoad(output);
  const opened = c.open();
  await settle();
  expect(c.phase).toBe('playing');
  expect(c.positionMs).toBe(754_000);
  expect(c.durationMs).toBe(8_000_000);
  release();
  await opened;
  expect(c.positionMs).toBe(754_500);
  expect(c.durationMs).toBe(7_000_000);
  c.close();
});

test.each([
  [
    'the default edition’s runtime when none is requested',
    {},
    {editions, metadata: {runtimeMinutes: 99}},
    6_000_000,
  ],
  [
    'the title’s runtime when the edition has none',
    {},
    {editions: [{...editions[0], runtimeMs: undefined}], metadata: {runtimeMinutes: 99}},
    5_940_000,
  ],
  ['nothing when the title has no runtime', {}, {}, undefined],
])(
  'before the player has the media, the bar’s duration is %s',
  async (_, params, over, expected) => {
    const {server, output, c} = setup(params);
    server.on(`GET /items/${uid(11)}`, () => ({body: item(11, over)}));
    server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
    server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
    const release = holdLoad(output);
    const opened = c.open();
    await settle();
    expect(c.durationMs).toBe(expected);
    release();
    await opened;
    c.close();
  },
);

test('a Watch Together’s bar is the player’s own, never a guess', async () => {
  const {server, output, c} = setup({together: uid(90)});
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {editions})}));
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
  const release = holdLoad(output);
  const opened = c.open();
  await settle();
  expect(c.positionMs).toBe(0);
  expect(c.durationMs).toBeUndefined();
  release();
  await opened;
  await c.close();
});

// Skip Intro and Skip Credits ---------------------------------------------

const INTRO = {id: uid(801), kind: 'intro', startMs: 0, endMs: 60_000, source: 'audio'};
// Ending 2 s before the file's 3_600_000.
const CREDITS = {
  id: uid(802),
  kind: 'credits',
  startMs: 3_500_000,
  endMs: 3_598_000,
  source: 'audio',
};
const MIDDLE = {
  id: uid(803),
  kind: 'credits',
  startMs: 1_000_000,
  endMs: 1_100_000,
  source: 'chapter',
};

/** The player on a file with segments, by the profile's modes, its clock faked. */
async function segmented(
  segments: object[] | undefined,
  profile: Record<string, unknown> = {},
  more: Partial<ConstructorParameters<typeof PlayerController>[0]> = {},
  params: Params = {},
) {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const s = setup(params, profile, more);
  s.server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: [], segments}}));
  s.server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  s.server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  await s.c.open();
  await settle();
  return s;
}

/** The playhead moves to ms and the player looks, as it does a few times a second. */
const playTo = async (s: {output: FakeOutput}, ms: number) => {
  s.output.position = ms;
  jest.advanceTimersByTime(250);
  await settle();
};

test('in a segment the player offers its Skip control, which skips to its end', async () => {
  const s = await segmented([INTRO, MIDDLE, CREDITS]);
  const {output, c} = s;
  await playTo(s, 5_000);
  expect(c.segment).toMatchObject({kind: 'intro'});
  c.skipSegment();
  expect(output.seeks.at(-1)).toBe(60_000);
  expect(c.segment).toBeUndefined();
  await playTo(s, 1_050_000);
  expect(c.segment).toMatchObject({kind: 'credits'});
  c.skipSegment();
  expect(output.seeks.at(-1)).toBe(1_100_000);
  await playTo(s, 1_100_000);
  expect(c.segment).toBeUndefined();
  await c.close();
});

test('skipping credits that run to the end ends playback, so Up next follows', async () => {
  const s = await segmented([CREDITS]);
  const {output, c} = s;
  await playTo(s, 3_550_000);
  expect(c.segment).toMatchObject({kind: 'credits'});
  c.skipSegment();
  expect(output.seeks.at(-1)).toBe(3_600_000);
  output.emit('ended');
  await settle();
  expect(c.phase).toBe('up-next');
  expect(c.upNext?.title).toBe('Movie 12');
  // What plays next is a playback of its own, with its own file's segments.
  s.server.on(`GET /items/${uid(12)}`, () => ({body: item(12)}));
  s.server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
  s.server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: [], segments: [INTRO]}}));
  await c.playNext();
  await settle();
  await playTo(s, 5_000);
  expect(c.segment).toMatchObject({kind: 'intro'});
  await c.close();
});

test('a title Next plays reads its own file’s subtitle tracks, chapters and segments', async () => {
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const s = setup({});
  const {server, c} = s;
  server.queue(
    'POST /playback/sessions',
    {status: 201, body: stream(201)},
    {status: 201, body: stream(202, {mediaFileId: uid(501)})},
  );
  server.on('DELETE /playback/sessions/' + uid(202), () => ({status: 204}));
  server.on(`GET /items/${uid(12)}`, () => ({body: item(12)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(501)}`, () => ({
    body: {
      tracks: [{id: uid(701), kind: 'subtitle', language: 'spa', forced: false}],
      chapters: [
        {id: uid(711), position: 0, startMs: 0, endMs: 600_000},
        {id: uid(712), position: 1, startMs: 600_000, endMs: 3_600_000},
      ],
      segments: [INTRO],
    },
  }));
  await c.open();
  await settle();
  expect(c.subtitleTracks.map((t) => t.id)).toEqual([uid(601)]);
  await c.playNext();
  await settle();
  expect(server.paths('GET')).toContain(`/media-files/${uid(501)}`);
  expect(c.subtitleTracks.map((t) => t.id)).toEqual([uid(701)]);
  expect(c.chapters.map((ch) => ch.id)).toEqual([uid(711), uid(712)]);
  await playTo(s, 5_000);
  expect(c.segment).toMatchObject({kind: 'intro'});
  await c.close();
});

test('credits left to run take their Skip control away as playback ends', async () => {
  const s = await segmented([CREDITS]);
  await playTo(s, 3_590_000);
  expect(s.c.segment).toMatchObject({kind: 'credits'});
  s.output.emit('ended');
  await settle();
  expect(s.c.segment).toBeUndefined();
  await s.c.close();
});

test('auto skips a segment once by itself; one the viewer seeks into shows its Skip control', async () => {
  const s = await segmented([INTRO, MIDDLE, CREDITS], {introSkip: 'auto', creditsSkip: 'auto'});
  const {output, c} = s;
  // Play starts in the intro.
  await playTo(s, 0);
  expect(output.seeks).toEqual([60_000]);
  expect(c.segment).toBeUndefined();
  c.seek(20_000);
  expect(c.segment).toMatchObject({kind: 'intro'});
  await playTo(s, 21_000);
  expect(output.seeks).toEqual([60_000, 20_000]);
  // Credits it plays into are skipped, once.
  await playTo(s, 1_000_500);
  expect(output.seeks.at(-1)).toBe(1_100_000);
  output.position = 1_050_000;
  await playTo(s, 1_050_000);
  expect(output.seeks.at(-1)).toBe(1_100_000);
  expect(c.segment).toMatchObject({kind: 'credits'});
  // Credits the viewer seeks into before play reaches them are theirs too.
  c.seek(3_550_000);
  await playTo(s, 3_551_000);
  expect(output.seeks.at(-1)).toBe(3_550_000);
  expect(c.segment).toMatchObject({id: CREDITS.id});
  await c.close();
});

test('a paused player looks for no segment until it plays', async () => {
  const s = await segmented([INTRO], {introSkip: 'auto'});
  await playTo(s, 90_000);
  s.c.togglePlay();
  s.output.emit('paused');
  await playTo(s, 5_000);
  expect(s.c.segment).toBeUndefined();
  expect(s.output.seeks).toEqual([]);
  s.c.togglePlay();
  s.output.emit('playing');
  await playTo(s, 5_000);
  expect(s.output.seeks).toEqual([60_000]);
  await s.c.close();
});

test('off shows nothing and skips nothing, each kind by its own setting', async () => {
  const s = await segmented([INTRO, MIDDLE], {introSkip: 'off'});
  await playTo(s, 5_000);
  expect(s.c.segment).toBeUndefined();
  await playTo(s, 1_050_000);
  expect(s.c.segment).toMatchObject({kind: 'credits'});
  expect(s.output.seeks).toEqual([]);
  await s.c.close();
});

test('a file without segments, as while the server setting is off, offers no skip', async () => {
  const s = await segmented(undefined, {introSkip: 'auto'});
  await playTo(s, 5_000);
  expect(s.c.segment).toBeUndefined();
  expect(s.output.seeks).toEqual([]);
  await s.c.close();
});

test('a profile’s change of mode applies to the playback under way', async () => {
  const profile: Record<string, unknown> = {};
  const s = await segmented([INTRO], profile);
  await playTo(s, 5_000);
  expect(s.c.segment).toMatchObject({kind: 'intro'});
  // As savePreferences changes the model's profile.
  const p = (s.c as unknown as {o: {profile: Record<string, unknown>}}).o.profile;
  p.introSkip = 'off';
  await playTo(s, 6_000);
  expect(s.c.segment).toBeUndefined();
  await s.c.close();
});

test('in a Watch Together auto shows the Skip control instead, and a skip moves everyone', async () => {
  const wt = {
    id: uid(90),
    itemId: uid(11),
    status: 'started',
    started: true,
    members: [],
    playing: true,
    positionMs: 0,
    effectivePositionMs: 0,
    version: 3,
    serverTimeMs: Date.now(),
    effectiveAtMs: Date.now(),
  };
  const sent: string[] = [];
  const shared = {
    current: wt as never,
    ending: undefined,
    attach: () => ({local: () => sent.push('local'), ready() {}, stop() {}} as never),
    detach() {},
    leave: async () => {},
    endForAll: async () => {},
    subscribe: () => () => {},
  };
  jest.useFakeTimers({doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick']});
  const s = setup({together: uid(90)}, {creditsSkip: 'auto'}, {shared});
  s.server.on(`GET /watch-together/${uid(90)}`, () => ({body: wt}));
  s.server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: [], segments: [CREDITS]}}));
  s.server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  await s.c.open();
  await settle();
  // Loaded held, it plays as the shared state starts it.
  s.output.play();
  s.output.emit('playing');
  await playTo(s, 3_550_000);
  expect(s.output.seeks).toEqual([]);
  expect(s.c.segment).toMatchObject({kind: 'credits'});
  sent.length = 0;
  s.c.skipSegment();
  // A second short of the end, so each member's player reaches the end itself.
  expect(s.output.seeks).toEqual([3_599_000]);
  expect(sent).toEqual(['local']);
  await s.c.close();
});

test('a restart is the same playback: its stream reads nothing as it loads, and auto skips nothing again', async () => {
  const s = await segmented([INTRO], {introSkip: 'auto'});
  const {server, output, c} = s;
  await playTo(s, 0);
  expect(output.seeks).toEqual([60_000]);
  await playTo(s, 90_000);
  server.on(`PUT /playback/sessions/${uid(201)}/network`, () => ({
    body: {action: 'restart', stream: stream(201, {positionMs: 90_000})},
  }));
  const release = holdLoad(output);
  const picked = c.selectQuality(1);
  await settle();
  // The new stream reads 0, in the intro, until it has moved to where it starts.
  jest.advanceTimersByTime(1000);
  await settle();
  expect(c.segment).toBeUndefined();
  release();
  await picked;
  await playTo(s, 30_000);
  expect(output.seeks).toEqual([60_000]);
  expect(c.segment).toMatchObject({kind: 'intro'});
  await c.close();
});
