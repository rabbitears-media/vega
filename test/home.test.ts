// Avery (1) of household 7 has Antenna (11) and Bunny (12) in the replica;
// the server's Home also names Comet (13), which the replica no longer has.
import {HomeModel, arranged, type HomeRow} from '../src/app/home';
import {FakeServer, BASE} from './support/fake-server';
import {Fixture, account, sqlId, uid} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

const item = (n: number, title: string) => ({
  id: uid(n),
  libraryId: uid(100),
  kind: 'movie' as const,
  parsedTitle: title,
  addedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  modifiedAt: '2026-01-01T00:00:00Z',
});

const state = (n: number, positionMs: number, changedAt: string) => ({
  itemId: uid(n),
  positionMs,
  watched: false,
  playCount: 0,
  changedAt,
});

const HOME: {rows: HomeRow[]} = {
  rows: [
    {
      kind: 'continue_watching',
      entries: [{item: item(11, 'Antenna'), watchState: state(11, 1000, '2026-01-01T00:00:00Z')}],
    },
    {kind: 'next_up', entries: [{item: item(12, 'Bunny')}]},
    {kind: 'recently_added', entries: [{item: item(12, 'Bunny')}, {item: item(13, 'Comet')}]},
  ],
};

const household = () =>
  fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    for (const [n, title] of [
      [11, 'Antenna'],
      [12, 'Bunny'],
    ] as const)
      await db.run(
        `INSERT INTO item(id, library_id, kind, parsed_title, added_at) VALUES (${sqlId(
          n,
        )}, ${sqlId(100)}, 'movie', ?, 0)`,
        [title],
      );
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
        `VALUES (${sqlId(1)}, ${sqlId(11)}, 5000, 0, 0, ?)`,
      [Date.parse('2026-02-01T00:00:00Z')],
    );
    await db.run(`INSERT INTO home_row VALUES (${sqlId(1)}, 'recently_added', 0, 1)`);
    await db.run(`INSERT INTO home_row VALUES (${sqlId(1)}, 'next_up', 1, 0)`);
  });

const model = async (replica = household()) =>
  new HomeModel({
    api: server.api(),
    replica: await replica,
    base: BASE,
    profileId: uid(1),
    today: () => '2026-03-01',
  });

const shown = (rows: HomeRow[]) =>
  rows.map((r) => [r.kind, r.entries.map((e) => [e.item?.parsedTitle, e.watchState?.positionMs])]);

test('the server’s rows show in the profile’s order, with the replica’s items and newer watch states', async () => {
  server.queue('GET /profiles/{profileId}/home'.replace('{profileId}', uid(1)), {body: HOME});
  const home = await model();
  expect(await home.load()).toBe(true);
  expect(shown(home.rows)).toEqual([
    ['continue_watching', [['Antenna', 5000]]],
    ['recently_added', [['Bunny', undefined]]],
  ]);
  expect(server.sent[0].query.get('date')).toBe('2026-03-01');
});

test('a row of a kind a newer server adds is left out, with or without a replica', async () => {
  const newer = {rows: [...HOME.rows, {kind: 'trending', entries: [{item: item(11, 'Antenna')}]}]};
  server.on(`GET /profiles/${uid(1)}/home`, () => ({body: newer}));
  const home = await model();
  expect(await home.load()).toBe(true);
  expect(shown(home.rows).map((r) => r[0])).toEqual(['continue_watching', 'recently_added']);

  const none = new Fixture();
  const empty = await model(none.open());
  expect(await empty.load()).toBe(true);
  expect(shown(empty.rows).map((r) => r[0])).toEqual([
    'continue_watching',
    'next_up',
    'recently_added',
  ]);
  await none.remove();
});

test('a server out of reach shows the answer kept from the last load', async () => {
  const replica = household();
  server.queue(`GET /profiles/${uid(1)}/home`, {body: HOME});
  await (await model(replica)).load();
  server.queue(`GET /profiles/${uid(1)}/home`, {
    status: 503,
    body: {code: 'unavailable', message: 'down'},
  });
  const again = await model(replica);
  expect(await again.load()).toBe(false);
  expect(again.loaded).toBe(true);
  expect(shown(again.rows).map((r) => r[0])).toEqual(['continue_watching', 'recently_added']);
});

test('a watch-state change asks for the watch rows alone and keeps the rest in place', async () => {
  const replica = household();
  server.queue(
    `GET /profiles/${uid(1)}/home`,
    {body: HOME},
    {
      body: {rows: [{kind: 'continue_watching', entries: [{item: item(12, 'Bunny')}]}]},
    },
  );
  const home = await model(replica);
  await home.load();
  await home.reloadWatchRows();
  expect(server.sent[1].query.getAll('rows')).toEqual(['continue_watching', 'next_up', 'on_now']);
  expect(shown(home.rows)).toEqual([
    ['continue_watching', [['Bunny', undefined]]],
    ['recently_added', [['Bunny', undefined]]],
  ]);
});

test('the On now row alone is asked for again, every other row kept as it was', async () => {
  const replica = household();
  const station = {id: uid(51), name: 'Movie night', kind: 'movies', onAir: {status: 'on_air'}};
  server.queue(
    `GET /profiles/${uid(1)}/home`,
    {body: HOME},
    {
      body: {
        rows: [
          {kind: 'continue_watching', entries: [{item: item(12, 'Bunny')}]},
          {kind: 'on_now', entries: [{station}]},
        ],
      },
    },
  );
  const home = await model(replica);
  await home.load();
  await home.reloadWatchRows(['on_now']);
  expect(server.sent[1].query.getAll('rows')).toEqual(['on_now']);
  expect(shown(home.rows)).toEqual([
    ['continue_watching', [['Antenna', 5000]]],
    ['recently_added', [['Bunny', undefined]]],
    ['on_now', [[undefined, undefined]]],
  ]);
});

/** Home answered whole with what answer last set, its watch rows alone with HOME's; hold keeps the next of a kind waiting. */
function slowServer() {
  let whole = HOME;
  const held: {whole?: Promise<void>; rows?: Promise<void>} = {};
  server.on(`GET /profiles/${uid(1)}/home`, async (url) => {
    const kind = url.searchParams.has('rows') ? 'rows' : 'whole';
    const body = kind === 'rows' ? {rows: [HOME.rows[0]]} : whole;
    const wait = held[kind];
    held[kind] = undefined;
    await wait;
    return {body};
  });
  return {
    answer: (home: {rows: HomeRow[]}) => (whole = home),
    hold(kind: 'whole' | 'rows') {
      let go!: () => void;
      held[kind] = new Promise((r) => (go = r));
      return go;
    },
  };
}

const NEWER: {rows: HomeRow[]} = {
  rows: [HOME.rows[0], {kind: 'recently_added', entries: [{item: item(11, 'Antenna')}]}],
};
const AS_NEWER = [
  ['continue_watching', [['Antenna', 5000]]],
  ['recently_added', [['Antenna', 5000]]],
];

const asked = async (n: number) => {
  for (let i = 0; i < 500 && server.sent.length < n; i++) await new Promise((r) => setImmediate(r));
};

test('a watch change during a whole load reads Home whole, so that load’s rows stand', async () => {
  const slow = slowServer();
  const home = await model();
  await home.load();
  slow.answer(NEWER);
  const go = slow.hold('whole');
  const loading = home.load();
  await asked(2);
  await home.reloadWatchRows();
  go();
  await loading;
  expect(shown(home.rows)).toEqual(AS_NEWER);
});

test('a watch-row reload a whole load overtakes keeps nothing over that load’s answer', async () => {
  const slow = slowServer();
  const home = await model();
  await home.load();
  const go = slow.hold('rows');
  const reloading = home.reloadWatchRows();
  await asked(2);
  slow.answer(NEWER);
  await home.load();
  go();
  await reloading;
  await home.reloadWatchRows();
  expect(shown(home.rows)).toEqual(AS_NEWER);
});

test('an answer the same as the one kept is not kept again', async () => {
  slowServer();
  const replica = household();
  const home = await model(replica);
  const keep = jest.spyOn(await replica, 'keep');
  await home.load();
  await home.load();
  expect(keep).toHaveBeenCalledTimes(1);
  await home.reloadWatchRows();
  await home.reloadWatchRows();
  expect(keep).toHaveBeenCalledTimes(2);
  expect(JSON.parse(keep.mock.calls[1][1]).rows.map((r: HomeRow) => r.kind)).toEqual([
    'continue_watching',
    'recently_added',
  ]);
  await (await model(replica)).load();
  await (await model(replica)).load();
  expect(keep).toHaveBeenCalledTimes(3);
});

test('home shows the items of the rows it holds, and none else', async () => {
  server.queue(`GET /profiles/${uid(1)}/home`, {body: HOME});
  const home = await model();
  expect(home.shows(uid(11))).toBe(false);
  await home.load();
  expect([11, 12, 13, 99].map((n) => home.shows(uid(n)))).toEqual([true, true, false, false]);
});

test('with no settings the rows keep the server’s order; occasions keep theirs', () => {
  const rows = (...kinds: HomeRow['kind'][]) => kinds.map((kind) => ({kind, entries: []}));
  expect(arranged(rows('next_up', 'occasion'), [])).toEqual(rows('next_up', 'occasion'));
  const two = [
    {kind: 'occasion' as const, entries: [], occasion: {name: 'A'} as never},
    {kind: 'occasion' as const, entries: [], occasion: {name: 'B'} as never},
  ];
  expect(
    arranged(
      [...rows('next_up'), ...two],
      [
        {kind: 'occasion', enabled: true},
        {kind: 'next_up', enabled: true},
      ],
    ).map((r) => r.occasion?.name ?? r.kind),
  ).toEqual(['A', 'B', 'next_up']);
});
