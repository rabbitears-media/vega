// Search over the server's REST /search for Ada (101) of household 7, whose
// replica is the server's seeded fixture: movies 1-9, shows Tots (10) and Teen
// (14), and Tots' episodes (12, 13). The server may name what the replica
// lacks (200).
import {API_BASE, createApi} from '@rabbit-ears/core';
import {SearchModel, type Hit} from '../src/app/search';
import type {Db} from '../src/sync/db';
import {FakeServer, BASE} from './support/fake-server';
import {Fixture, sqlId, uid} from './support/fixture';

// A replica adopted from the server's snapshot takes seconds on a cold cache.
jest.setTimeout(30000);

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

const ADA = uid(0x65);
const BO = uid(0x66);

const item = (n: number, kind: string, title: string, extra: object = {}) => ({
  id: uid(n),
  libraryId: uid(100),
  kind,
  parsedTitle: title,
  addedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  modifiedAt: '2026-01-01T00:00:00Z',
  posterUrl: `/api/v2/artwork/${n}`,
  ...extra,
});

const EMPTY = {
  movies: [],
  shows: [],
  episodes: [],
  people: [],
  artists: [],
  albums: [],
  songs: [],
  channels: [],
  videos: [],
};

const FOUND = {
  ...EMPTY,
  movies: [item(2, 'movie', 'PG Movie', {parsedYear: 1999}), item(200, 'movie', 'Gone')],
  shows: [item(0x0e, 'show', 'Teen')],
  episodes: [
    item(0xc, 'episode', 'Pilot', {
      showTitle: 'Tots',
      metadata: {provider: 'tmdb', status: 'matched', title: 'Pilot', runtimeMinutes: 28},
    }),
  ],
  people: [{id: uid(300), name: 'Pat Person', headshotUrl: '/api/v2/artwork/300'}],
  artists: [{id: uid(301), name: 'The Band', albumCount: 1, songCount: 3, posterUrl: '/a/301'}],
  albums: [
    {
      id: uid(302),
      title: 'Record',
      artistName: 'The Band',
      artistId: uid(301),
      posterUrl: '/a/302',
    },
  ],
  songs: [
    {id: uid(303), title: 'Tune', artistName: 'The Band', albumTitle: 'Record', albumId: uid(302)},
  ],
  channels: [
    {id: uid(304), title: 'Chan', videoCount: 4, unwatchedCount: 4, posterUrl: '/a/304'},
    {id: uid(306), title: 'Done', videoCount: 2, unwatchedCount: 0},
  ],
  videos: [
    {
      id: uid(305),
      title: 'Clip',
      channelTitle: 'Chan',
      durationMs: 600000,
      watched: false,
      positionMs: 150000,
      posterUrl: '/a/305',
    },
  ],
};

const seeded = (more?: (db: Db) => Promise<void>) =>
  fixture.v1(async (db) => {
    await db.run(`UPDATE item SET parsed_year = 1999 WHERE id = ${sqlId(2)}`);
    await more?.(db);
  }, true);

const model = async (over: {profileId?: string; delay?: number} = {}, replica = seeded()) =>
  new SearchModel({
    api: server.api(),
    replica: await replica,
    base: BASE,
    profileId: over.profileId ?? ADA,
    delay: over.delay ?? 0,
  });

const titles = (hits: Hit[] | undefined) => hits?.map((h) => h.title);

test('the answer is laid out in the order Apple TV gives, and what the replica lacks is left out', async () => {
  server.queue('GET /search', {body: FOUND});
  const s = await model();
  await s.type('  ant  ');
  expect(s.sections).toEqual([
    'movies',
    'tv',
    'songs',
    'albums',
    'artists',
    'videos',
    'channels',
    'people',
  ]);
  expect(titles(s.hits.movies)).toEqual(['PG Movie']);
  expect(titles(s.hits.tv)).toEqual(['Pilot', 'Teen']);
  expect(server.sent[0].query.get('q')).toBe('ant');
  expect(server.sent[0].query.get('limit')).toBe('20');
});

test('each hit opens where Apple TV opens it, with its line and art', async () => {
  server.queue('GET /search', {body: FOUND});
  const s = await model();
  await s.type('x');
  const route = (section: keyof typeof s.hits) =>
    s.hits[section]!.map((h) => [h.route.name, h.route.params.id]);
  expect(route('movies')).toEqual([['detail', uid(2)]]);
  expect(route('tv')).toEqual([
    ['detail', uid(0xc)],
    ['detail', uid(0x0e)],
  ]);
  expect(route('people')).toEqual([['person', uid(300)]]);
  expect(route('artists')).toEqual([['artist', uid(301)]]);
  expect(route('albums')).toEqual([['album', uid(302)]]);
  // Songs open their album until the player plays them in place.
  expect(route('songs')).toEqual([['album', uid(302)]]);
  expect(route('channels')).toEqual([
    ['channel', uid(304)],
    ['channel', uid(306)],
  ]);
  expect(route('videos')).toEqual([['video', uid(305)]]);
  const line = (section: keyof typeof s.hits) => s.hits[section]!.map((h) => h.line);
  expect(line('movies')).toEqual(['1999']);
  expect(line('tv')).toEqual(['28m · Tots', '1 season']);
  expect(line('artists')).toEqual(['1 album']);
  expect(line('albums')).toEqual(['The Band']);
  expect(line('songs')).toEqual(['The Band · Record']);
  expect(line('channels')).toEqual(['4 videos', '2 videos']);
  expect(line('videos')).toEqual(['10m · Chan']);
  expect(s.hits.movies![0].art).toBe('/api/v2/artwork/2');
  expect(s.hits.people![0].art).toBe('/api/v2/artwork/300');
});

test('a title carries the replica’s watch state, a channel and a video their own', async () => {
  server.queue('GET /search', {body: FOUND});
  const s = await model(
    {},
    seeded(async (db) => {
      await db.run(`UPDATE item_metadata SET runtime_minutes = 100 WHERE item_id = ${sqlId(2)}`);
      await db.run(
        'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
          `changed_at) VALUES (${sqlId(0x65)}, ${sqlId(2)}, 3000000, 0, 0, 1), ` +
          `(${sqlId(0x65)}, ${sqlId(0xc)}, 0, 1, 1, 1)`,
      );
    }),
  );
  await s.type('x');
  // Item 2 has no edition with a file, so its runtime is unknown to its step.
  expect(s.hits.movies![0]).toMatchObject({step: 5, progress: 0.5});
  expect(s.hits.tv![0]).toMatchObject({step: 100});
  expect(s.hits.tv![1]).toMatchObject({step: 0});
  expect(s.hits.channels!.map((h) => h.step)).toEqual([0, 100]);
  expect(s.hits.videos![0]).toMatchObject({step: 25, progress: 0.25});
});

test('a video watched before and partly watched again keeps its progress, as on Apple', async () => {
  server.queue('GET /search', {
    body: {...FOUND, videos: [{...FOUND.videos[0], watched: true, positionMs: 300000}]},
  });
  const s = await model();
  await s.type('x');
  expect(s.hits.videos![0]).toMatchObject({step: 100, progress: 0.5});
});

test('nothing matching leaves no sections, and a blank query asks nothing and clears', async () => {
  server.queue('GET /search', {body: EMPTY});
  const s = await model();
  await s.type('zzz');
  expect(s.sections).toEqual([]);
  expect(s.answered).toBe(true);
  await s.type('   ');
  expect(server.sent).toHaveLength(1);
  expect(s.answered).toBe(false);
  expect(s.query).toBe('   ');
});

test('a long query is cut to 200 characters', async () => {
  server.queue('GET /search', {body: EMPTY});
  const s = await model();
  await s.type('x'.repeat(300));
  expect(server.sent[0].query.get('q')).toBe('x'.repeat(200));
});

test('typing in a burst asks once, for the last text', async () => {
  server.queue('GET /search', {body: EMPTY});
  const s = await model({delay: 30});
  s.type('a');
  s.type('ab');
  await s.type('abc');
  expect(server.sent.map((x) => x.query.get('q'))).toEqual(['abc']);
});

test('the pause before asking is 300 ms unless told otherwise', async () => {
  server.queue('GET /search', {body: EMPTY});
  const s = new SearchModel({
    api: server.api(),
    replica: await seeded(),
    base: BASE,
    profileId: ADA,
  });
  const timers = jest.spyOn(global, 'setTimeout');
  await s.type('abc');
  expect(timers.mock.calls.map((c) => c[1])).toContain(300);
  timers.mockRestore();
});

test('an answer that comes after a newer question is dropped', async () => {
  let release: () => void = () => {};
  const slow = new Promise<void>((r) => (release = r));
  server.on('GET /search', async (url) => {
    if (url.searchParams.get('q') === 'old') await slow;
    return {
      body: {
        ...EMPTY,
        movies: [
          item(url.searchParams.get('q') === 'old' ? 3 : 2, 'movie', url.searchParams.get('q')!),
        ],
      },
    };
  });
  const s = await model();
  const first = s.type('old');
  await new Promise((r) => setTimeout(r, 20));
  await s.type('new');
  release();
  await first;
  expect(titles(s.hits.movies)).toEqual(['new']);
});

test('an answer that lands while newer text waits out the pause is dropped unread', async () => {
  let release: () => void = () => {};
  const slow = new Promise<void>((r) => (release = r));
  server.on('GET /search', async (url) => {
    const q = url.searchParams.get('q')!;
    if (q === 'old') await slow;
    return {body: {...EMPTY, movies: [item(q === 'old' ? 3 : 2, 'movie', q)]}};
  });
  const replica = seeded();
  const s = await model({delay: 30}, replica);
  const first = s.type('old');
  await new Promise((r) => setTimeout(r, 80));
  const second = s.type('new');
  const reads = jest.spyOn(await replica, 'read');
  const keeps = jest.spyOn(await replica, 'keep');
  release();
  await first;
  expect(reads).not.toHaveBeenCalled();
  expect(keeps).not.toHaveBeenCalled();
  expect(s.answered).toBe(false);
  await second;
  expect(titles(s.hits.movies)).toEqual(['new']);
});

test('typing aborts the request in flight', async () => {
  let release: () => void = () => {};
  const slow = new Promise<void>((r) => (release = r));
  server.on('GET /search', async (url) => {
    if (url.searchParams.get('q') === 'old') await slow;
    return {body: EMPTY};
  });
  const signals: AbortSignal[] = [];
  const api = createApi({
    baseUrl: BASE + API_BASE,
    fetch: (req) => {
      signals.push(req.signal);
      return server.fetch(req);
    },
  });
  const s = new SearchModel({api, replica: await seeded(), base: BASE, profileId: ADA, delay: 30});
  const first = s.type('old');
  await new Promise((r) => setTimeout(r, 80));
  expect(signals.map((x) => x.aborted)).toEqual([false]);
  const second = s.type('new');
  expect(signals[0].aborted).toBe(true);
  release();
  await first;
  await second;
  expect(signals.map((x) => x.aborted)).toEqual([true, false]);
});

test('each keystroke tells its listeners, so the field draws the text typed', async () => {
  server.queue('GET /search', {body: EMPTY});
  const s = await model({delay: 30});
  const heard = jest.fn();
  s.subscribe(heard);
  s.type('a');
  expect(heard).toHaveBeenCalledTimes(1);
  s.type('ab');
  expect(heard).toHaveBeenCalledTimes(2);
  await s.type('abc');
  expect(heard.mock.calls.length).toBeGreaterThan(3);
});

test('the last answer is kept for the profile and comes back with the screen', async () => {
  server.queue('GET /search', {body: FOUND});
  const replica = seeded();
  const first = await model({}, replica);
  await first.type('ant');
  const again = await model({}, replica);
  expect(again.sections).toEqual([]);
  await again.restore();
  expect(again.query).toBe('ant');
  expect(titles(again.hits.movies)).toEqual(['PG Movie']);
  const other = await model({profileId: BO}, replica);
  await other.restore();
  expect(other.query).toBe('');
  expect(other.sections).toEqual([]);
});

test('a server out of reach says so, and shows the kept answer only for the same query', async () => {
  server.queue(
    'GET /search',
    {body: FOUND},
    {status: 503, body: {code: 'unavailable', message: 'down'}},
  );
  const replica = seeded();
  const s = await model({}, replica);
  await s.type('ant');
  await s.type('ant');
  expect(s.error).toBe('Search isn’t available right now.');
  expect(titles(s.hits.movies)).toEqual(['PG Movie']);
  await s.type('other');
  expect(s.error).toBeDefined();
  expect(s.hits.movies).toBeUndefined();
  expect(s.sections).toEqual([]);
  expect(s.answered).toBe(false);
});

test('before the first snapshot the server’s answer shows whole', async () => {
  server.queue('GET /search', {body: FOUND});
  const s = await model({}, fixture.open());
  await s.type('x');
  expect(titles(s.hits.movies)).toEqual(['PG Movie', 'Gone']);
});

test('the title last opened is taken once', async () => {
  const s = await model();
  s.opened(uid(2));
  expect(s.takeFocus()).toBe(uid(2));
  expect(s.takeFocus()).toBeUndefined();
});
