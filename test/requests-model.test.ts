// Requests' models against a server answering as 0.64.0 does: rows and search, a title's page and
// its asks, the profile's own requests and the events that keep them current.
import {NEEDS_CONNECTION} from '../src/app/account';
import {
  ALREADY_AVAILABLE,
  BrowseModel,
  DECLINED,
  MineModel,
  REQUESTS_OFF,
  SEARCH_UNAVAILABLE,
  TitleModel,
  entryOf,
  followRequests,
  rowsOf,
  seasonsLine,
  stateOf,
  titleRoute,
  type MediaRequest,
} from '../src/app/requests';
import {FEATURES} from '../src/app/features';
import {FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

const title = (tmdbId: number, o: object = {}) => ({
  kind: 'movie',
  tmdbId,
  title: `Title ${tmdbId}`,
  releaseDate: '2026-05-01',
  ...o,
});
const show = (tmdbId: number, o: object = {}) => title(tmdbId, {kind: 'show', ...o});
const request = (id: number, o: object = {}): MediaRequest =>
  ({
    id: uid(id),
    kind: 'movie',
    tmdbId: id,
    title: `Request ${id}`,
    status: 'pending',
    seasons: [],
    mine: true,
    createdAt: '2027-01-01T00:00:00Z',
    modifiedAt: '2027-01-01T00:00:00Z',
    ...o,
  } as MediaRequest);
const fail = (status: number, code: string, message = code) => ({
  status,
  body: {code, message},
});

/** The replica of the seeded household holds item uid(2), a movie Ada may see; uid(0x7f) is in none. */
async function held() {
  const replica = await fixture.v1(undefined, true);
  replica.profile = uid(0x65);
  return {replica, profileId: uid(0x65)};
}

test('Requests is offered while Me says requests are on and the server lists request-withdraw', () => {
  const on = {requests: true};
  const has = {features: ['request-withdraw']};
  expect(entryOf(on, has, true)).toBe('open');
  expect(entryOf({requests: false}, has, true)).toBe('hidden');
  expect(entryOf(undefined, has, true)).toBe('hidden');
  expect(entryOf(on, {features: ['events-exact-kinds']}, true)).toBe('hidden');
  expect(entryOf(on, {}, true)).toBe('hidden');
  // A server that does not answer leaves it disabled, whatever its Health said before.
  expect(entryOf(on, has, false)).toBe('offline');
  expect(entryOf(on, undefined, false)).toBe('offline');
});

test('request-withdraw is declared with the release that introduced it', () => {
  expect(FEATURES['request-withdraw']).toBe('0.64.0');
});

test('rows show in their own words, empty ones left out, unknown ids by id and unknown kinds dropped', () => {
  const rows = rowsOf([
    {id: 'trending', titles: [title(1), title(2, {kind: 'podcast'})]},
    {id: 'popular_movies', titles: []},
    {id: 'popular_shows', titles: [show(3)]},
    {id: 'upcoming_movies', titles: [title(4)]},
    {id: 'upcoming_shows', titles: [show(5)]},
    {id: 'new_and_noteworthy', titles: [title(6)]},
    {id: 'only_podcasts', titles: [title(7, {kind: 'podcast'})]},
  ] as never);
  expect(rows.map((r) => [r.label, r.titles.map((t) => t.tmdbId)])).toEqual([
    ['Trending', [1]],
    ['Popular shows', [3]],
    ['Upcoming movies', [4]],
    ['Upcoming shows', [5]],
    ['new_and_noteworthy', [6]],
  ]);
});

test('a title’s state is the library’s before its request’s, and a status a newer server adds is none', () => {
  expect(stateOf({itemId: uid(1), request: {status: 'pending'}})).toBe('available');
  expect(stateOf({request: {status: 'processing'}})).toBe('processing');
  expect(stateOf({request: {status: 'on_hold'}})).toBeUndefined();
  expect(stateOf({})).toBeUndefined();
});

test('Browse reads the rows, and opens a title in the library only when the replica holds it', async () => {
  const {replica, profileId} = await held();
  server.on('GET /discover', () => ({
    body: {
      rows: [
        {
          id: 'trending',
          titles: [
            title(10, {itemId: uid(2)}),
            title(11, {itemId: uid(0x7f)}),
            title(12, {request: {id: uid(5), status: 'pending', mine: true}}),
          ],
        },
      ],
    },
  }));
  const m = new BrowseModel({api: server.api(), replica, profileId});
  await m.refresh();
  expect(m.rows?.[0].titles.map((t) => t.tmdbId)).toEqual([10, 11, 12]);
  const [inLibrary, missing, plain] = m.rows![0].titles;
  expect(titleRoute(inLibrary, m.inLibrary)).toEqual({name: 'detail', params: {id: uid(2)}});
  // An item the replica lacks yet opens the request page, which says Available.
  expect(titleRoute(missing, m.inLibrary)).toEqual({
    name: 'request-title',
    params: {kind: 'movie', id: '11'},
  });
  expect(titleRoute(plain, m.inLibrary).name).toBe('request-title');
});

test('Browse says so when the rows cannot be read, and leaves the rows it has when a read fails', async () => {
  server.on('GET /discover', () => fail(503, 'upstream_unavailable', 'TMDB is down.'));
  const m = new BrowseModel({api: server.api()});
  await m.refresh();
  expect([m.rows, m.error, m.offline]).toEqual([undefined, 'TMDB is down.', false]);
  server.on('GET /discover', () => ({body: {rows: [{id: 'trending', titles: [title(1)]}]}}));
  await m.refresh();
  server.on('GET /discover', () => fail(500, 'internal', 'Broken.'));
  await m.refresh();
  expect(m.rows?.[0].titles).toHaveLength(1);
});

test('a search asks after the pause, groups Movies then TV, and a cleared box returns to the rows', async () => {
  server.on('GET /discover', () => ({body: {rows: [{id: 'trending', titles: [title(1)]}]}}));
  server.on('GET /discover/search', () => ({
    body: {titles: [show(2), title(3), show(4), title(5)], page: 1, pages: 1},
  }));
  const m = new BrowseModel({api: server.api(), delay: 5});
  await m.refresh();
  const asked = m.type('  lan ');
  expect(server.paths()).toEqual(['/discover']);
  await asked;
  const sent = server.sent.filter((s) => s.path === '/discover/search');
  expect(sent.map((s) => s.query.get('q'))).toEqual(['lan']);
  expect(m.found).toMatchObject({q: 'lan'});
  expect(m.found?.movies.map((t) => t.tmdbId)).toEqual([3, 5]);
  expect(m.found?.shows.map((t) => t.tmdbId)).toEqual([2, 4]);
  await m.type('');
  expect([m.found, m.searching, m.rows?.length]).toEqual([undefined, false, 1]);
});

test('a keystroke before the pause ends asks once, and a stale answer never replaces a newer one', async () => {
  const answers = new Map<string, (titles: object[]) => void>();
  server.on('GET /discover/search', (url) => {
    const q = url.searchParams.get('q')!;
    return new Promise((resolve) => answers.set(q, (titles) => resolve({body: {titles}})));
  });
  const m = new BrowseModel({api: server.api(), delay: 5});
  m.type('a');
  const second = m.type('ab');
  await new Promise((r) => setTimeout(r, 40));
  expect([...answers.keys()]).toEqual(['ab']);
  const third = m.type('abc');
  await new Promise((r) => setTimeout(r, 40));
  expect([...answers.keys()]).toEqual(['ab', 'abc']);
  // The newer text answers first; the older answer comes after and lands nowhere.
  answers.get('abc')!([title(3)]);
  await third;
  answers.get('ab')!([title(2)]);
  await second;
  expect(m.found?.movies.map((t) => t.tmdbId)).toEqual([3]);
  expect(m.found?.q).toBe('abc');
});

test('a search says when TMDB cannot be asked, and with the server out of reach says it needs the connection', async () => {
  server.on('GET /discover/search', () => fail(503, 'upstream_unavailable'));
  const m = new BrowseModel({api: server.api(), delay: 1});
  await m.type('x');
  expect([m.error, m.found, m.searching, m.offline]).toEqual([
    SEARCH_UNAVAILABLE,
    undefined,
    false,
    false,
  ]);
  const down = new BrowseModel({
    api: new FakeServer().api(),
    delay: 1,
  });
  (down as unknown as {o: {api: {GET: unknown}}}).o.api.GET = () =>
    Promise.reject(new TypeError('x'));
  await down.type('x');
  expect([down.error, down.offline]).toEqual([NEEDS_CONNECTION, true]);
});

test('a quiet refresh keeps the search results drawn until the new answer lands', async () => {
  let n = 0;
  server.on('GET /discover/search', () => ({body: {titles: [title(++n)]}}));
  const m = new BrowseModel({api: server.api(), delay: 1});
  await m.type('x');
  await m.refresh();
  expect(m.found?.movies.map((t) => t.tmdbId)).toEqual([2]);
  expect(m.searching).toBe(false);
});

test('a movie’s page reads its reason for a declined or failed request only', async () => {
  server.on('GET /discover/movies/7', () => ({
    body: {
      ...title(7),
      genres: [],
      seasons: [],
      request: {id: uid(5), status: 'declined', mine: true},
    },
  }));
  server.on(`GET /requests/${uid(5)}`, () => ({
    body: {...request(5), reason: 'Not for this house.'},
  }));
  const m = new TitleModel({api: server.api()}, 'movie', 7);
  await m.load();
  expect(m.d?.reason).toBe('Not for this house.');
  expect(m.lead).toBe('declined');
  expect(server.paths('GET')).toEqual(['/discover/movies/7', `/requests/${uid(5)}`]);

  server.on('GET /discover/movies/8', () => ({
    body: {
      ...title(8),
      genres: [],
      seasons: [],
      request: {id: uid(6), status: 'pending', mine: true},
    },
  }));
  const pending = new TitleModel({api: server.api()}, 'movie', 8);
  await pending.load();
  expect([pending.d?.reason, pending.lead]).toEqual([undefined, 'pending']);
  expect(server.paths('GET')).not.toContain(`/requests/${uid(6)}`);
});

test('a reason the profile may not read leaves the page without it', async () => {
  server.on('GET /discover/movies/7', () => ({
    body: {
      ...title(7),
      genres: [],
      seasons: [],
      request: {id: uid(5), status: 'failed', mine: true},
    },
  }));
  server.on(`GET /requests/${uid(5)}`, () => fail(404, 'not_found'));
  const m = new TitleModel({api: server.api()}, 'movie', 7);
  await m.load();
  expect([m.d?.reason, m.lead, m.error]).toEqual([undefined, 'failed', undefined]);
});

test('Request asks for the movie once however often it is pressed, and the page shows the state at once', async () => {
  server.on('GET /discover/movies/7', () => ({body: {...title(7), genres: [], seasons: []}}));
  let release!: () => void;
  server.on(
    'POST /requests',
    () => new Promise((resolve) => (release = () => resolve({status: 201, body: request(7)}))),
  );
  const m = new TitleModel({api: server.api()}, 'movie', 7);
  await m.load();
  expect(m.lead).toBe('ask');
  const first = m.send();
  m.send();
  m.send();
  await new Promise((r) => setTimeout(r, 20));
  release();
  await first;
  expect(server.sent.filter((s) => s.method === 'POST').map((s) => s.body)).toEqual([
    {kind: 'movie', tmdbId: 7},
  ]);
  expect([m.lead, m.sending]).toEqual(['pending', false]);
});

test('a refused ask says why in the page’s words, and a conflict reads the page again', async () => {
  let reads = 0;
  server.on('GET /discover/movies/7', () => ({
    body: {...title(7), genres: [], seasons: [], ...(++reads > 1 && {itemId: uid(2)})},
  }));
  server.on('POST /requests', () => fail(409, 'available', 'Raw.'));
  const m = new TitleModel({api: server.api()}, 'movie', 7);
  await m.load();
  await m.send();
  expect(m.sendError).toBe(ALREADY_AVAILABLE);
  await new Promise((r) => setTimeout(r, 20));
  expect(reads).toBe(2);
  expect(m.lead).toBe('available');

  server.on('POST /requests', () => fail(409, 'request_declined', 'Raw.'));
  await m.send();
  expect(m.sendError).toBe(DECLINED);
});

test('with the server out of reach an ask says it needs the connection, and holds until a read lands', async () => {
  server.on('GET /discover/movies/7', () => ({body: {...title(7), genres: [], seasons: []}}));
  const m = new TitleModel({api: server.api()}, 'movie', 7);
  await m.load();
  server.on('POST /requests', () => {
    throw new TypeError('Network request failed');
  });
  await m.send();
  expect([m.sendError, m.offline, m.sending]).toEqual([NEEDS_CONNECTION, true, false]);
  await m.load();
  expect(m.offline).toBe(false);
});

test('a refusal of requests as off tells the app, in words of the page’s own', async () => {
  const off = jest.fn();
  server.on('GET /discover/movies/7', () => ({body: {...title(7), genres: [], seasons: []}}));
  server.on('POST /requests', () => fail(403, 'requests_off', 'Raw.'));
  const m = new TitleModel({api: server.api(), off}, 'movie', 7);
  await m.load();
  await m.send();
  expect([m.sendError, off.mock.calls.length]).toEqual([REQUESTS_OFF, 1]);
});

const SEASONS = [
  {number: 1, name: 'Season 1', episodes: 8, available: true, requested: false},
  {number: 2, name: 'Season 2', episodes: 8, available: false, requested: true},
  {number: 3, name: 'Season 3', episodes: 8, available: false, requested: false},
  {number: 4, name: '', episodes: 6, available: false, requested: false},
];

test('a show’s seasons lock when the library or a request holds them, and only new ones are sent', async () => {
  server.on('GET /discover/shows/9', () => ({
    body: {
      ...show(9),
      genres: ['Drama'],
      seasons: SEASONS,
      request: {id: uid(9), status: 'pending', mine: true},
    },
  }));
  server.on('POST /requests', (_, body) => ({
    status: 200,
    body: request(9, {
      kind: 'show',
      seasons: [{number: 2}, ...(body as {seasons: number[]}).seasons.map((number) => ({number}))],
    }),
  }));
  const m = new TitleModel({api: server.api()}, 'show', 9);
  await m.load();
  expect(m.openSeasons.map((s) => s.number)).toEqual([3, 4]);
  await m.send();
  expect(server.sent.filter((s) => s.method === 'POST')).toHaveLength(0);
  m.toggle(4);
  m.selectSeasons(true);
  expect([...m.picked]).toEqual([3, 4]);
  m.selectSeasons(false);
  expect(m.fresh).toEqual([]);
  m.toggle(4);
  await m.send();
  expect(server.sent.find((s) => s.method === 'POST')?.body).toEqual({
    kind: 'show',
    tmdbId: 9,
    seasons: [4],
  });
  expect(m.openSeasons.map((s) => s.number)).toEqual([3]);
  expect(m.d?.seasons.find((s) => s.number === 4)?.requested).toBe(true);
});

test('a declined show closes its list, and shows its state only for a dead end', async () => {
  const page = (status: string) => ({
    body: {...show(9), genres: [], seasons: SEASONS, request: {id: uid(9), status, mine: true}},
  });
  server.on(`GET /requests/${uid(9)}`, () => ({body: request(9)}));
  for (const [status, closed, lead] of [
    ['declined', true, 'declined'],
    ['failed', false, 'failed'],
    ['pending', false, undefined],
    ['available', false, undefined],
  ] as const) {
    server.on('GET /discover/shows/9', () => page(status));
    const m = new TitleModel({api: server.api()}, 'show', 9);
    await m.load();
    expect([status, m.closed, m.lead]).toEqual([status, closed, lead]);
  }
});

const PARTS = [
  title(20, {request: {id: uid(20), status: 'pending', mine: true}}),
  title(21),
  title(22),
  title(23),
  title(24, {itemId: uid(2)}),
  title(25, {request: {id: uid(25), status: 'available', mine: true}}),
];

test('a collection holds the movies its library or requests have, and a movie that left the library is open again', async () => {
  server.on('GET /discover/movies/21', () => ({
    body: {
      ...title(21),
      genres: [],
      seasons: [],
      collection: {id: 1, name: 'Trilogy', parts: PARTS},
    },
  }));
  const m = new TitleModel({api: server.api()}, 'movie', 21);
  await m.load();
  expect(m.openParts.map((p) => p.tmdbId)).toEqual([21, 22, 23, 25]);
  m.selectParts(true);
  expect(m.freshParts.map((p) => p.tmdbId)).toEqual([21, 22, 23, 25]);
  m.selectParts(false);
  expect(m.freshParts).toEqual([]);
});

test('each picked movie is asked for in turn and shows at once; the first refusal is said after the rest are tried', async () => {
  server.on('GET /discover/movies/21', () => ({
    body: {
      ...title(21),
      genres: [],
      seasons: [],
      collection: {id: 1, name: 'Trilogy', parts: PARTS},
    },
  }));
  const order: number[] = [];
  server.on('POST /requests', (_, body) => {
    const id = (body as {tmdbId: number}).tmdbId;
    order.push(id);
    if (id === 22) return fail(409, 'request_declined');
    if (id === 23) return fail(409, 'available');
    return {status: 201, body: request(id)};
  });
  const m = new TitleModel({api: server.api()}, 'movie', 21);
  await m.load();
  m.togglePart(21);
  m.togglePart(22);
  m.togglePart(23);
  const sent = m.sendParts();
  m.sendParts();
  await sent;
  expect(order).toEqual([21, 22, 23]);
  // The first refusal, not the last; the success stays shown; the page reads again after a conflict.
  expect(m.partsError).toBe(DECLINED);
  expect(m.parts.find((p) => p.tmdbId === 21)?.request?.status).toBe('pending');
  expect(m.lead).toBe('pending');
  expect(m.sendingParts).toBe(false);
  expect(m.openParts.map((p) => p.tmdbId)).toEqual([22, 23, 25]);
});

test('every picked movie asked for clears the picks, and none picked sends nothing', async () => {
  server.on('GET /discover/movies/21', () => ({
    body: {
      ...title(21),
      genres: [],
      seasons: [],
      collection: {id: 1, name: 'Trilogy', parts: PARTS},
    },
  }));
  server.on('POST /requests', (_, body) => ({
    status: 201,
    body: request((body as {tmdbId: number}).tmdbId),
  }));
  const m = new TitleModel({api: server.api()}, 'movie', 21);
  await m.load();
  await m.sendParts();
  expect(server.sent.filter((s) => s.method === 'POST')).toHaveLength(0);
  m.togglePart(22);
  await m.sendParts();
  expect([m.pickedParts.size, m.partsError]).toEqual([0, undefined]);
});

test('a library item the replica lacks leaves the page saying Available, never empty; one it holds links', async () => {
  const {replica, profileId} = await held();
  const page = (itemId: string) => ({body: {...title(7, {itemId}), genres: [], seasons: []}});
  server.on('GET /discover/movies/7', () => page(uid(0x7f)));
  const missing = new TitleModel({api: server.api(), replica, profileId}, 'movie', 7);
  await missing.load();
  expect([missing.lead, missing.inLibrary]).toEqual(['available', false]);
  server.on('GET /discover/movies/7', () => page(uid(2)));
  const present = new TitleModel({api: server.api(), replica, profileId}, 'movie', 7);
  await present.load();
  expect([present.lead, present.inLibrary]).toEqual(['library', true]);
});

test('a page that cannot be read says why, and an unread one is not empty', async () => {
  server.on('GET /discover/movies/7', () => fail(404, 'not_found', 'TMDB does not know it.'));
  const m = new TitleModel({api: server.api()}, 'movie', 7);
  await m.load();
  expect([m.d, m.error, m.loaded]).toEqual([undefined, 'TMDB does not know it.', true]);
});

test('My requests lists the profile’s own, as the server orders them, and opens an available one in the library when the replica has it', async () => {
  const {replica, profileId} = await held();
  server.on('GET /requests', () => ({
    body: {
      items: [
        request(3, {status: 'available', itemId: uid(2)}),
        request(2, {status: 'available', itemId: uid(0x7f)}),
        request(1, {status: 'declined', itemId: uid(2)}),
        request(4, {kind: 'podcast'}),
      ],
    },
  }));
  const m = new MineModel({api: server.api(), replica, profileId});
  await m.load();
  expect(server.sent[0].query.get('mine')).toBe('true');
  expect(m.items?.map((r) => r.tmdbId)).toEqual([3, 2, 1]);
  expect(m.items!.map((r) => m.route(r).name)).toEqual([
    'detail',
    'request-title',
    'request-title',
  ]);
});

test('Withdraw deletes the profile’s own ask and removes the row, once however often it is pressed', async () => {
  server.on('GET /requests', () => ({body: {items: [request(1), request(2)]}}));
  let release!: () => void;
  server.on(
    `DELETE /requests/${uid(1)}`,
    () => new Promise((resolve) => (release = () => resolve({status: 204}))),
  );
  const m = new MineModel({api: server.api()});
  await m.load();
  const first = m.withdraw(uid(1));
  m.withdraw(uid(1));
  await new Promise((r) => setTimeout(r, 20));
  release();
  await first;
  const sent = server.sent.filter((s) => s.method === 'DELETE');
  expect(sent.map((s) => [s.path, s.query.get('withdraw')])).toEqual([
    [`/requests/${uid(1)}`, 'true'],
  ]);
  expect(m.items?.map((r) => r.tmdbId)).toEqual([2]);
});

test('a refused withdraw says why and reads the list again; out of reach it says it needs the connection', async () => {
  let reads = 0;
  server.on('GET /requests', () => ({body: {items: ++reads > 1 ? [] : [request(1)]}}));
  server.on(`DELETE /requests/${uid(1)}`, () => fail(404, 'not_found', 'Gone already.'));
  const m = new MineModel({api: server.api()});
  await m.load();
  await m.withdraw(uid(1));
  expect(m.error).toBe('Gone already.');
  await new Promise((r) => setTimeout(r, 20));
  expect(m.items).toEqual([]);

  const down = new MineModel({api: server.api()});
  server.on('GET /requests', () => {
    throw new TypeError('Network request failed');
  });
  await down.load();
  expect([down.items, down.error, down.offline]).toEqual([undefined, NEEDS_CONNECTION, true]);
});

test('seasons available read as the web client’s line does', () => {
  expect(seasonsLine(request(1))).toBeUndefined();
  expect(
    seasonsLine(
      request(1, {
        seasons: [
          {number: 1, available: true},
          {number: 2, available: false},
        ],
      }),
    ),
  ).toBe('1 of 2 seasons available');
  expect(seasonsLine(request(1, {seasons: [{number: 1, available: true}]}))).toBe(
    '1 of 1 season available',
  );
});

/** A server holding request events back until told, then quiet. */
function events(...batches: object[][]) {
  const asked: URL[] = [];
  server.on('GET /health', () => ({body: {version: '0.64.0', features: ['events-exact-kinds']}}));
  server.on('GET /events', (url) => {
    asked.push(url);
    const next = batches.shift();
    return next
      ? {body: {cursor: String(asked.length), resync: false, events: next}}
      : new Promise(() => {});
  });
  return asked;
}

test('request events are followed by their own kind, and every change, withdrawn and deleted included, reads again', async () => {
  const asked = events(
    [{kind: 'request', change: 'withdrawn'}],
    [{kind: 'request', change: 'deleted'}],
    [{kind: 'request', change: 'a change a newer server adds'}],
  );
  let reads = 0;
  const stop = followRequests(server.api(), () => reads++);
  await new Promise((r) => setTimeout(r, 100));
  stop();
  expect(reads).toBe(3);
  expect(asked[0].searchParams.getAll('kinds')).toEqual(['request']);
  expect(asked[0].searchParams.get('exact')).toBe('true');
});

test('a resync reads again, and an event of another kind does not', async () => {
  events([{kind: 'playback', change: 'started'}]);
  let reads = 0;
  const stop = followRequests(server.api(), () => reads++);
  await new Promise((r) => setTimeout(r, 60));
  expect(reads).toBe(0);
  stop();
  server.on('GET /events', (url) =>
    url.searchParams.has('after')
      ? new Promise(() => {})
      : {body: {cursor: '1', resync: true, events: []}},
  );
  const again = followRequests(server.api(), () => reads++);
  await new Promise((r) => setTimeout(r, 60));
  again();
  expect(reads).toBe(1);
});
