// A server older than the core package this build pins still syncs: the same
// rows in a replica of server 0.58.0's schema, which lacks the shown_* tables,
// read as they do in one of the pinned server's schema.
import fs from 'node:fs';
import {DetailModel, listCollections, readCollection, readPerson} from '../src/app/detail';
import {HomeModel, type HomeRow} from '../src/app/home';
import {readTitles} from '../src/app/library';
import {readEntries, readOccasionTitles, readPlayOrder, readPlaylists} from '../src/app/lists';
import {MusicCatalog} from '../src/app/music';
import {SearchModel} from '../src/app/search';
import {ID, uuid, type Db} from '../src/sync/db';
import {SyncEngine} from '../src/sync/engine';
import type {Replica} from '../src/sync/replica';
import {SyncSession} from '../src/sync/session';
import {REPLAY_VERSION} from '../src/sync/version';
import {world} from './detail-world';
import {household} from './lists-support';
import {ids as music, musicReplica} from './music-support';
import {BASE, FakeServer, RANGES} from './support/fake-server';
import {Fixture, poke, sqlId, uid, type Release} from './support/fixture';
import {build as youtube} from './support/youtube-fixture';

// A replica adopted from the server's snapshot takes seconds on a cold cache.
jest.setTimeout(60000);

const RELEASES: (Release | undefined)[] = [undefined, '0.58.0'];
const OLD_RANGES = {...RANGES, apiMax: '0.58.0'};
const REPLAY_RANGES = {...RANGES, apiMax: REPLAY_VERSION};
/** A server older than REPLAY_VERSION, which replays no batch this build sends. */
const OLDER_RANGES = {...RANGES, apiMax: '0.57.0'};

let fixtures: Fixture[] = [];
const fixture = (release?: Release) => {
  const f = new Fixture(release);
  fixtures.push(f);
  return f;
};
afterEach(async () => {
  for (const f of fixtures) await f.remove();
  fixtures = [];
});

/** What read answers against the same rows in either schema, which must be alike and not empty. */
async function alike<T>(read: (release?: Release) => Promise<T>): Promise<T> {
  const answers: T[] = [];
  for (const release of RELEASES) answers.push(await read(release));
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[0]).not.toEqual([]);
  return answers[0];
}

const kinds = (replica: Replica) =>
  replica.read((db) => db.all('SELECT DISTINCT kind FROM library ORDER BY kind'));

const detailReplica = async (release?: Release) => {
  const replica = await fixture(release).v1(world);
  replica.profile = uid(1);
  return replica;
};

test('the tabs, Movies and TV read alike', async () => {
  await alike(async (r) => kinds(await detailReplica(r)));
  await alike(async (r) => readTitles(await detailReplica(r), uid(1), {kind: 'movie'}));
  await alike(async (r) => readTitles(await detailReplica(r), uid(1), {kind: 'show'}));
});

test('a title’s page, a collection and a person read alike', async () => {
  const unavailable = () => ({status: 503, body: {code: 'unavailable', message: ''}});
  const page = (n: number) => async (r?: Release) => {
    const server = new FakeServer();
    server.on(`GET /items/${uid(n)}`, unavailable);
    server.on(`GET /items/${uid(n)}/related`, unavailable);
    const m = new DetailModel({
      api: server.api(),
      replica: await detailReplica(r),
      profileId: uid(1),
      itemId: uid(n),
    });
    await m.load();
    return [m.item, m.show, m.season, m.children, m.episodes, m.credits, m.collections];
  };
  const movie = await alike(page(11));
  expect(movie[5]).toMatchObject({cast: [expect.anything()], crew: expect.any(Array)});
  await alike(page(20));
  await alike(page(22));
  await alike(async (r) => listCollections(await detailReplica(r), uid(1)));
  await alike(async (r) => readCollection(await detailReplica(r), uid(1), uid(60)));
  await alike(async (r) => readPerson(await detailReplica(r), uid(1), uid(70)));
});

test('playlists and an occasion, by title and by keyword, read alike', async () => {
  const lists = async (r?: Release) => {
    const replica = await fixture(r).v1(async (db: Db) => {
      await household(db);
      await db.run(
        'INSERT INTO occasion(id, name, days_before, days_after) ' +
          `VALUES (${sqlId(81)}, 'Halloween', 7, 1)`,
      );
      await db.run(`INSERT INTO occasion_item VALUES (${sqlId(81)}, ${sqlId(23)})`);
      await db.run(`INSERT INTO occasion_keyword VALUES (${sqlId(81)}, 7)`);
      await db.run(`INSERT INTO item_keyword VALUES (${sqlId(21)}, 7)`);
    });
    replica.profile = uid(1);
    return replica;
  };
  await alike(async (r) => readPlaylists(await lists(r), uid(1)));
  await alike(async (r) => readEntries(await lists(r), uid(1), uid(31)));
  await alike(async (r) => readPlayOrder(await lists(r), uid(1), uid(31)));
  const titles = await alike(async (r) =>
    readOccasionTitles(await lists(r), uid(1), uid(81), 10, 0),
  );
  expect(titles.map((t) => t.title)).toEqual(['Antenna', 'Comet']);
});

test('Music reads alike', async () => {
  const catalog = async (r?: Release) => {
    const replica = await musicReplica(fixture(r));
    replica.profile = music.me;
    return new MusicCatalog({
      api: new FakeServer().api(),
      replica,
      profileId: music.me,
      popularWaitMs: 1,
    });
  };
  await alike(async (r) => (await (await catalog(r)).albums()).items);
  await alike(async (r) => (await (await catalog(r)).artists()).items);
  await alike(async (r) => (await (await catalog(r)).songs()).items);
  await alike(async (r) => (await catalog(r)).genres());
  await alike(async (r) => (await catalog(r)).album(music.zed));
  await alike(async (r) => (await catalog(r)).artist(music.beta));
});

test('YouTube reads alike', async () => {
  const model = async (r?: Release) => (await youtube(fixture(r))).model;
  await alike(async (r) => (await (await model(r)).videos()).items);
  await alike(async (r) => (await model(r)).channels());
  await alike(async (r) => (await model(r)).channel(uid(11)));
  await alike(async (r) => (await model(r)).video(uid(21)));
});

test('Search and Home read alike', async () => {
  const movie = (n: number, title: string) => ({
    id: uid(n),
    libraryId: uid(100),
    kind: 'movie' as const,
    parsedTitle: title,
    addedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    modifiedAt: '2026-01-01T00:00:00Z',
  });
  const found = {
    movies: [movie(11, 'Antenna')],
    shows: [{...movie(20, 'Orbit'), kind: 'show'}],
    episodes: [],
    people: [],
    artists: [],
    albums: [],
    songs: [],
    channels: [],
    videos: [],
  };
  await alike(async (r) => {
    const server = new FakeServer();
    server.queue('GET /search', {body: found});
    const s = new SearchModel({
      api: server.api(),
      replica: await detailReplica(r),
      base: BASE,
      profileId: uid(1),
      delay: 0,
    });
    await s.type('o');
    return s.sections;
  });
  const home: {rows: HomeRow[]} = {
    rows: [
      {kind: 'continue_watching', entries: [{item: movie(11, 'Antenna')}]},
      {kind: 'recently_added', entries: [{item: movie(12, 'Bunny')}]},
    ],
  };
  await alike(async (r) => {
    const server = new FakeServer();
    server.queue(`GET /profiles/${uid(1)}/home`, {body: home});
    const m = new HomeModel({
      api: server.api(),
      replica: await detailReplica(r),
      base: BASE,
      profileId: uid(1),
      today: () => '2026-03-01',
    });
    expect(await m.load()).toBe(true);
    return m.rows;
  });
});

describe('the server’s own snapshot', () => {
  const libraries = (replica: Replica) =>
    replica.read((db) => db.all(`SELECT ${uuid('id')} AS id, kind FROM library ORDER BY kind`));

  test('of 0.58.0 is kept at the next launch and reads its titles', async () => {
    const f = fixture('0.58.0');
    const replica = await f.open();
    await replica.adopt(f.served());
    await replica.close();
    const again = await f.open();
    expect(await again.dropOutdated()).toBe(false);
    expect(again.isEmpty).toBe(false);
    expect((await libraries(again)).map((l) => l.kind)).toEqual([
      'movies',
      'music',
      'tv',
      'youtube',
    ]);
    const titles = await readTitles(again, uid(0x65), {kind: 'movie'});
    expect(titles.length).toBeGreaterThan(0);
    // What it lacks for Skip Intro reads as a server with the setting off sends it.
    expect(
      await again.read((db) => db.all('SELECT DISTINCT intro_skip, credits_skip FROM account')),
    ).toEqual([{intro_skip: null, credits_skip: null}]);
    expect(await again.read((db) => db.all('SELECT * FROM media_segment'))).toEqual([]);
  });

  test('of each release in turn replaces the other, and both read', async () => {
    const old = fixture('0.58.0');
    const pinned = fixture();
    const replica = await old.open();
    for (const part of [
      () => old.served(),
      () => {
        const name = pinned.served();
        fs.renameSync(pinned.folder.path(name), old.folder.path(name));
        return name;
      },
      () => old.served(),
    ]) {
      await replica.adopt(part());
      expect((await libraries(replica)).length).toBe(4);
      expect((await readTitles(replica, uid(0x65), {kind: 'movie'})).length).toBeGreaterThan(0);
    }
  });
});

describe('a server older than this build', () => {
  /** An engine whose snapshot is the server's snapshot of f's release. */
  const engine = (f: Fixture, replica: Replica, server: FakeServer) =>
    new SyncEngine({
      replica,
      api: server.api(),
      flush: async () => {},
      signOut: async () => {},
      snapshot: async (_schema, name) => {
        fs.renameSync(f.folder.path(f.served()), replica.folder.path(name));
      },
      sleep: async () => {},
    });

  test('is synced with: its snapshot is taken and its diffs are applied', async () => {
    const f = fixture('0.58.0');
    const replica = await f.open();
    const server = new FakeServer();
    server.queue(
      'GET /sync/changes',
      {body: {mode: 'snapshot', ranges: OLD_RANGES}},
      {
        body: {
          mode: 'diff',
          ranges: OLD_RANGES,
          version: 900,
          tables: [
            {
              name: 'item_metadata',
              columns: ['item_id', 'source', 'status', 'title'],
              rows: [[uid(2), 'remote', 'matched', 'Retitled']],
            },
          ],
          tombstones: [],
        },
      },
    );
    const heard: string[] = [];
    replica.subscribe((group) => heard.push(group));
    const e = engine(f, replica, server);
    await e.catchUp();
    expect(e.unsupported).toBe(false);
    expect((await kinds(replica)).length).toBe(4);
    expect(heard.filter((g) => g === 'library')).toHaveLength(2);
    const titles = await readTitles(replica, uid(0x65), {ids: [uid(2)]});
    expect(titles.map((t) => t.title)).toEqual(['Retitled']);
  });

  test('as new as the replay version, takes the changes made here and goes on syncing', async () => {
    const f = fixture();
    const replica = await f.open();
    await replica.adopt(f.served());
    await poke(replica, (db) =>
      db.run(
        'INSERT INTO queue.action(uuid, operation_id, method, path, body, profile_id, at) ' +
          `VALUES ('a', 'putWatchState', 'PUT', '/x', NULL, ${ID}, 0)`,
        [uid(1)],
      ),
    );
    await replica.close();
    const server = new FakeServer();
    server.on('GET /sync/changes', () => ({
      body: {
        mode: 'diff',
        ranges: REPLAY_RANGES,
        version: 900,
        tables: [
          {name: 'library', columns: ['id', 'name', 'kind'], rows: [[uid(1), 'Films', 'movies']]},
        ],
        tombstones: [],
      },
    }));
    // As a server of the replay version answers: a batch of an API it knows is run, any other refused.
    server.on('POST /sync/actions', (_url, body) => {
      const batch = body as {apiVersion: string; actions: {id: string}[]};
      const known = batch.apiVersion === REPLAY_RANGES.apiMax;
      return {
        body: {
          results: batch.actions.map((a) =>
            known
              ? {id: a.id, result: 'accepted'}
              : {id: a.id, result: 'rejected', code: 'unsupported_version'},
          ),
        },
      };
    });
    const notices: string[] = [];
    const session = await SyncSession.open({
      folder: f.folder,
      api: server.api(),
      base: BASE,
      token: 'token',
      signOut: async () => {},
      notice: (m) => notices.push(m),
      report: () => {},
    });
    await session.engine.catchUp();
    const left = await session.replica.read((db) => db.all('SELECT uuid FROM queue.action'));
    const movies = await session.replica.read((db) =>
      db.all("SELECT name FROM library WHERE kind = 'movies'"),
    );
    await session.end(false);
    expect(left).toEqual([]);
    expect(notices).toEqual([]);
    expect(movies).toEqual([{name: 'Films'}]);
  });

  test('older than the replay version, refuses the changes made here, which wait in the queue, and says to update it', async () => {
    const f = fixture('0.58.0');
    const replica = await f.open();
    await replica.adopt(f.served());
    await poke(replica, (db) =>
      db.run(
        'INSERT INTO queue.action(uuid, operation_id, method, path, body, profile_id, at) ' +
          `VALUES ('a', 'putWatchState', 'PUT', '/x', NULL, ${ID}, 0)`,
        [uid(1)],
      ),
    );
    await replica.close();
    const server = new FakeServer();
    server.on('GET /sync/changes', () => ({
      body: {mode: 'diff', ranges: OLDER_RANGES, version: 1, tables: [], tombstones: []},
    }));
    // As a server answers a batch of a newer API: every action refused, none run.
    server.on('POST /sync/actions', (_url, body) => ({
      body: {
        results: (body as {actions: {id: string}[]}).actions.map((a) => ({
          id: a.id,
          result: 'rejected',
          code: 'unsupported_version',
        })),
      },
    }));
    const notices: string[] = [];
    const session = await SyncSession.open({
      folder: f.folder,
      api: server.api(),
      base: BASE,
      token: 'token',
      signOut: async () => {},
      notice: (m) => notices.push(m),
      report: () => {},
    });
    await expect(session.engine.catchUp()).rejects.toThrow('Actions wait unsent.');
    const left = await session.replica.read((db) => db.all('SELECT uuid FROM queue.action'));
    const titles = await readTitles(session.replica, uid(0x65), {kind: 'movie'});
    await session.end(false);
    expect(left).toEqual([{uuid: 'a'}]);
    expect(titles.length).toBeGreaterThan(0);
    expect(session.engine.unsupported).toBe(false);
    expect(notices).toEqual([
      `Update the Rabbit Ears server to keep this device in sync. The server runs Rabbit Ears 0.57.0; this app needs ${REPLAY_VERSION} or later.`,
    ]);
    const batches = server.sent.filter((s) => s.path === '/sync/actions');
    expect(batches.map((b) => (b.body as {apiVersion: string}).apiVersion)).toEqual([
      REPLAY_VERSION,
    ]);
  });
});
