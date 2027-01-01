import fs from 'node:fs';
import {ID} from '../src/sync/db';
import {SyncEngine} from '../src/sync/engine';
import {ActionQueue} from '../src/sync/queue';
import {Changes, type Group, type Replica, type Scope} from '../src/sync/replica';
import {BASE, FakeServer, RANGES} from './support/fake-server';
import {Fixture, poke, uid} from './support/fixture';

const me = uid(0x67);
const item = uid(2);
const WATCH = [
  'account_id',
  'item_id',
  'position_ms',
  'watched',
  'play_count',
  'last_played_at',
  'changed_at',
  'edition_id',
];

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

type Heard = [Group, Scope][];

async function opened(): Promise<{replica: Replica; heard: Heard}> {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  replica.profile = me;
  const heard: Heard = [];
  replica.subscribe((g, s) => heard.push([g, s]));
  return {replica, heard};
}

function engine(replica: Replica, flush = async () => {}) {
  return new SyncEngine({
    base: BASE,
    replica,
    api: server.api(),
    flush,
    signOut: async () => {},
    snapshot: async (_schema, name) => {
      fs.renameSync(fixture.folder.path(fixture.served()), fixture.folder.path(name));
    },
    sleep: async () => {},
  });
}

const page = (version: number, more: object = {}) => ({
  body: {mode: 'diff', ranges: RANGES, version, tables: [], tombstones: [], ...more},
});

const watch = (...rows: unknown[][]) => ({name: 'watch_state', columns: WATCH, rows});

test('an identical synced row emits nothing', async () => {
  const {replica, heard} = await opened();
  server.queue(
    'GET /sync/changes',
    page(500, {tables: [watch([me, item, 7, 0, 0, null, 0, null])]}),
  );
  await engine(replica).catchUp();
  expect(heard).toEqual([]);
});

test('a committed page emits exactly the keys it changed, tombstones included', async () => {
  const {replica, heard} = await opened();
  server.queue(
    'GET /sync/changes',
    page(500, {
      tables: [watch([me, item, 9, 0, 0, null, 0, null], [me, uid(3), 1, 0, 0, null, 0, null])],
      tombstones: [{table: 'watch_state', keys: [[me, uid(77)]]}],
    }),
  );
  await engine(replica).catchUp();
  expect(heard).toEqual([
    [
      'watched',
      {
        rows: {
          watch_state: [
            [me, item],
            [me, uid(3)],
          ],
        },
      },
    ],
  ]);
  heard.length = 0;
  server.queue(
    'GET /sync/changes',
    page(502, {tombstones: [{table: 'watch_state', keys: [[me, item]]}]}),
  );
  await engine(replica).catchUp();
  expect(heard).toEqual([['watched', {rows: {watch_state: [[me, item]]}}]]);
});

test("another profile's watch state reaches no listener", async () => {
  const {replica, heard} = await opened();
  server.queue(
    'GET /sync/changes',
    page(500, {tables: [watch([uid(0x68), item, 9, 0, 0, null, 0, null])]}),
  );
  await engine(replica).catchUp();
  expect(heard).toEqual([]);
});

test('a page deferred for queued changes emits nothing', async () => {
  const {replica, heard} = await opened();
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  await queue.act(
    'putWatchState',
    me,
    [{table: 'watch_state', key: [me, item]}],
    (api) =>
      api.PUT('/profiles/{profileId}/watch-state/{itemId}', {
        params: {path: {profileId: me, itemId: item}},
        body: {watched: true, positionMs: 0},
      }),
    async () => {},
  );
  heard.length = 0;
  server.queue(
    'GET /sync/changes',
    page(500, {tables: [watch([me, item, 9, 0, 0, null, 0, null])]}),
  );
  let flushes = 0;
  await expect(
    engine(replica, async () => {
      if (++flushes > 1) throw new Error('stop');
    }).catchUp(),
  ).rejects.toThrow('stop');
  expect(heard).toEqual([]);
});

test('a rolled back write emits nothing', async () => {
  const {replica, heard} = await opened();
  await expect(
    replica.write(async (db) => {
      await db.run('UPDATE watch_state SET position_ms = 99');
      throw new Error('no');
    }),
  ).rejects.toThrow('no');
  expect(heard).toEqual([]);
});

test('a local action emits the keys it touched, and the write sees them committed', async () => {
  const {replica, heard} = await opened();
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  const read: unknown[] = [];
  replica.subscribe(() => {
    replica.read((db) => db.all('SELECT position_ms FROM watch_state')).then((r) => read.push(r));
  });
  await queue.act(
    'putWatchState',
    me,
    [{table: 'watch_state', key: [me, item]}],
    (api) =>
      api.PUT('/profiles/{profileId}/watch-state/{itemId}', {
        params: {path: {profileId: me, itemId: item}},
        body: {watched: false, positionMs: 55},
      }),
    (db) => db.run('UPDATE watch_state SET position_ms = 55'),
  );
  expect(heard).toEqual([['watched', {rows: {watch_state: [[me, item]]}}]]);
  await replica.read(async () => {});
  expect(read).toEqual([[{position_ms: 55}]]);
});

test('an action touching another profile reaches no listener; the people tables report to their group', async () => {
  const {replica, heard} = await opened();
  await replica.write(async () => [
    undefined,
    new Changes().add('watch_state', [uid(0x68), item]).add('account', [me]),
  ]);
  expect(heard).toEqual([['household', {rows: {account: [[me]]}}]]);
});

test('adopting a snapshot and changing the profile report everything', async () => {
  const {replica, heard} = await opened();
  heard.length = 0;
  replica.profile = uid(0x68);
  expect(heard.map(([g]) => g).sort()).toEqual(
    ['favorites', 'household', 'library', 'playlists', 'progress', 'stations', 'watched'].sort(),
  );
  expect(heard.every(([, s]) => s === 'all')).toBe(true);
  heard.length = 0;
  replica.profile = uid(0x68);
  expect(heard).toEqual([]);
  await replica.adopt(fixture.served());
  expect(heard).toHaveLength(7);
  expect(heard.every(([, s]) => s === 'all')).toBe(true);
});

test('what the metadata settings show reports to the library group, but for shown_credit, which nothing reads', async () => {
  const {replica, heard} = await opened();
  const shown = (name: string, columns: string[], ...rows: unknown[][]) => ({name, columns, rows});
  server.queue(
    'GET /sync/changes',
    page(500, {
      tables: [
        shown(
          'shown_metadata',
          ['item_id', 'provider', 'status', 'title'],
          [item, '', 'unmatched', 'Antenna'],
        ),
        shown('shown_genre', ['item_id', 'genre_id'], [item, uid(90)]),
        shown('shown_credit', ['credit_id'], [uid(91)]),
        shown('shown_keyword', ['item_id', 'keyword_id'], [item, 92]),
      ],
    }),
  );
  await engine(replica).catchUp();
  expect(heard).toEqual([
    [
      'library',
      {
        rows: {
          shown_metadata: [[item]],
          shown_genre: [[item, uid(90)]],
          shown_keyword: [[item, 92]],
        },
      },
    ],
  ]);
  const taken = `SELECT 1 AS x FROM shown_credit WHERE credit_id = ${ID}`;
  expect(await replica.read((db) => db.all(taken, [uid(91)]))).toEqual([{x: 1}]);
});

test('a held id’s watch changes wait for its release, which tells them once', async () => {
  const {replica, heard} = await opened();
  const release = replica.hold(item);
  await poke(replica, async () => 0, ['watch_state', me, item]);
  await poke(replica, async () => 0, ['watch_state', me, item], ['watch_state', me, uid(3)]);
  await poke(replica, async () => 0, ['item', item]);
  expect(heard).toEqual([
    ['watched', {rows: {watch_state: [[me, uid(3)]]}}],
    ['library', {rows: {item: [[item]]}}],
  ]);
  heard.length = 0;
  release();
  expect(heard).toEqual([['watched', {rows: {watch_state: [[me, item]]}}]]);
  heard.length = 0;
  release();
  expect(heard).toEqual([]);
  await poke(replica, async () => 0, ['watch_state', me, item]);
  expect(heard).toEqual([['watched', {rows: {watch_state: [[me, item]]}}]]);
});

test('holds of one id nest, holds of others overlap, and a release with nothing held tells nothing', async () => {
  const {replica, heard} = await opened();
  const playlist = uid(40);
  const outer = replica.hold(playlist);
  const inner = replica.hold(playlist);
  const other = replica.hold(item);
  await poke(
    replica,
    async () => 0,
    ['playlist_progress', me, playlist],
    ['collection_progress', me, uid(41)],
    ['watch_state', uid(0x68), item],
  );
  expect(heard).toEqual([['progress', {rows: {collection_progress: [[me, uid(41)]]}}]]);
  heard.length = 0;
  inner();
  other();
  expect(heard).toEqual([]);
  outer();
  expect(heard).toEqual([['progress', {rows: {playlist_progress: [[me, playlist]]}}]]);
});
