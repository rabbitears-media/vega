// Avery's playlists as the replica holds them, and as Kit, a kid with a G
// ceiling, is shown the one shared with them.
import {
  PlaylistWrites,
  entryRoute,
  hasPlaylists,
  playFrom,
  playlistPlace,
  rankAfter,
  readEntries,
  readPlace,
  readPlayOrder,
  readPlaylist,
  readPlaylists,
  summary,
} from '../src/app/lists';
import {ActionQueue} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import {household} from './lists-support';
import {FakeServer} from './support/fake-server';
import {Fixture, sqlId, uid, poke} from './support/fixture';

let fixture: Fixture;
let replica: Replica;
beforeEach(async () => {
  fixture = new Fixture();
  replica = await fixture.v1(household);
  replica.profile = uid(1);
});
afterEach(() => fixture.remove());

test('playlists list by name with what the profile may play counted', async () => {
  const lists = await readPlaylists(replica, uid(1));
  expect(lists.map((p) => [p.name, p.itemCount, p.access, p.shared])).toEqual([
    ['Alpha', 0, 'owner', false],
    ['weekend', 4, 'owner', true],
  ]);
  const [, weekend] = lists;
  expect(weekend.durationMs).toBe((90 + 120 + 40 + 45) * 60000);
  expect(summary(weekend)).toBe('4 movies · 4h 55m');
  expect(weekend.posterUrl).toMatch(/^\/api\/v2\/artwork\//);
  expect((await readPlaylists(replica, uid(1), 'music')).length).toBe(0);
  expect((await readPlaylist(replica, uid(1), uid(31)))?.name).toBe('weekend');
  expect(await readPlaylist(replica, uid(1), uid(99))).toBeUndefined();
});

test('a collection entry’s poster is its first movie the profile may see in collection order', async () => {
  // Trilogy (60) holds Antenna (2020), Bunny (2021) and Comet (2019), its first.
  await poke(replica, async (db) => {
    await db.run(`INSERT INTO collection(id, name) VALUES (${sqlId(60)}, 'Trilogy')`);
    for (const n of [21, 22, 23])
      await db.run(`INSERT INTO collection_movie VALUES (${sqlId(60)}, ${sqlId(n)})`);
    await db.run(
      'INSERT INTO playlist_entry(id, playlist_id, collection_id, rank, added_at, created_at, ' +
        `modified_at) VALUES (${sqlId(44)}, ${sqlId(32)}, ${sqlId(60)}, 'a0', 0, 0, 0)`,
    );
  });
  const posters = await replica.read((db) =>
    db.all(
      `SELECT poster_url FROM profile_art WHERE account_id = ${sqlId(1)} AND item_id = ${sqlId(
        23,
      )}`,
    ),
  );
  expect((await readPlaylist(replica, uid(1), uid(32)))?.posterUrl).toBe(posters[0].poster_url);
});

test('a profile has playlists of a kind when it owns one or one is shared with it', async () => {
  expect(await hasPlaylists(replica, uid(1), 'movies')).toBe(true);
  expect(await hasPlaylists(replica, uid(1), 'tv')).toBe(false);
  replica.profile = uid(2);
  expect(await hasPlaylists(replica, uid(2), 'movies')).toBe(true);
  expect(await hasPlaylists(replica, uid(2), 'music')).toBe(false);
});

test('a playlist’s step counts its play order the profile may see; a music one has none', async () => {
  await poke(replica, (db) =>
    db.run(
      'INSERT INTO playlist(id, account_id, owner_id, name, kind, station_owned, created_at, ' +
        `modified_at) VALUES (${sqlId(33)}, ${sqlId(1)}, ${sqlId(1)}, 'Tunes', 'music', 0, 0, 0)`,
    ),
  );
  const steps = (await readPlaylists(replica, uid(1))).map((p) => [p.name, p.step]);
  // weekend: Pilot of 4 rows watched; Alpha: empty, so nothing left to watch.
  expect(steps).toEqual([
    ['Alpha', 100],
    ['Tunes', undefined],
    ['weekend', 25],
  ]);
  // Avery's states are not Kit's.
  replica.profile = uid(2);
  expect((await readPlaylist(replica, uid(2), uid(31)))?.step).toBe(0);
});

test('a summary groups thousands and reads an empty total as 0m, as tvOS does', () => {
  expect(summary({kind: 'music', itemCount: 1234, durationMs: 0})).toBe('1,234 songs · 0m');
  expect(summary({kind: 'tv', itemCount: 1, durationMs: 29_000})).toBe('1 episode · 0m');
  expect(summary({kind: 'youtube', itemCount: 2, durationMs: 3_630_000})).toBe('2 videos · 1h 1m');
});

test('an entry’s file runtime shows its seconds, as tvOS does', async () => {
  await poke(replica, (db) =>
    db.run(`UPDATE edition SET runtime_ms = ? WHERE item_id = ${sqlId(21)}`, [90 * 60000 + 12000]),
  );
  const [antenna] = await readEntries(replica, uid(1), uid(31));
  expect(antenna.detail).toBe('1h 30m 12s · 2020');
});

test('a kid sees a shared playlist narrowed to what they may watch, by whom it is shared', async () => {
  replica.profile = uid(2);
  const [shared, ...rest] = await readPlaylists(replica, uid(2));
  expect(rest).toEqual([]);
  expect(shared).toMatchObject({
    name: 'weekend',
    access: 'read',
    shared: true,
    ownerName: 'Avery',
    itemCount: 3,
  });
  const entries = await readEntries(replica, uid(2), uid(31));
  expect(entries.map((e) => e.title)).toEqual(['Antenna', 'Saga']);
});

test('entries read in rank order with their titles, sublines and marks', async () => {
  const entries = await readEntries(replica, uid(1), uid(31));
  expect(entries.map((e) => [e.position, e.kind, e.title, e.detail])).toEqual([
    [0, 'movie', 'Antenna', '1h 30m · 2020'],
    [1, 'movie', 'Bunny', '2h · 2021'],
    [2, 'show', 'Saga', '40m · 1 season'],
  ]);
  // Antenna is half watched, Bunny untouched, Saga one episode of two watched.
  expect(entries.map((e) => e.step)).toEqual([50, 0, 50]);
  expect(entries[0].progress).toBe(0.5);
  expect(entries[1].progress).toBeUndefined();
  expect(entries[2]).toMatchObject({itemCount: 2});
});

test('a rewatched entry draws its bar from the place it is at, as tvOS does', async () => {
  await poke(replica, (db) =>
    db.run(`UPDATE watch_state SET watched = 1 WHERE item_id = ${sqlId(21)}`),
  );
  const [antenna] = await readEntries(replica, uid(1), uid(31));
  expect([antenna.step, antenna.progress]).toEqual([100, 0.5]);
});

test('an entry’s year is its parsed year before its release date’s, as tvOS does', async () => {
  await poke(replica, (db) =>
    db.run(`UPDATE shown_metadata SET release_date = '2022-03-04' WHERE item_id = ${sqlId(22)}`),
  );
  const entries = await readEntries(replica, uid(1), uid(31));
  expect(entries[1].detail).toBe('2h · 2021');
});

test('entry rows read as tvOS draws them: own titles, edition names, sublines and bars', async () => {
  const MIN = 60000;
  await poke(replica, async (db) => {
    // Comet (23) gains an Extended cut (700), Avery's place in it 65 of its 100 minutes.
    await db.run(
      `INSERT INTO edition(id, item_id, tag, runtime_ms) VALUES (${sqlId(700)}, ${sqlId(23)}, ` +
        `'Extended', ?)`,
      [130 * MIN],
    );
    await db.run(
      `INSERT INTO media_file(id, size_bytes, duration_ms) VALUES (${sqlId(701)}, 1, 1)`,
    );
    await db.run(`INSERT INTO edition_file VALUES (${sqlId(700)}, ${sqlId(701)})`);
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at, ' +
        `edition_id) VALUES (${sqlId(1)}, ${sqlId(23)}, ?, 0, 0, 0, ${sqlId(700)})`,
      [65 * MIN],
    );
    // Workbench (61), a channel, and its video Dovetails (62), 10 minutes, a quarter watched.
    await db.run(`INSERT INTO library VALUES (${sqlId(101)}, 'Tube', 'youtube')`);
    for (const [n, parent, kind, name] of [
      [61, null, 'channel', 'Workbench'],
      [62, 61, 'video', 'Dovetails'],
    ] as const)
      await db.run(
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at, shown_audience) ' +
          `VALUES (${sqlId(n)}, ${sqlId(101)}, ${
            parent ? sqlId(parent) : 'NULL'
          }, ?, ?, 0, 'everyone')`,
        [kind, name],
      );
    await db.run(`INSERT INTO edition(id, item_id) VALUES (${sqlId(562)}, ${sqlId(62)})`);
    await db.run(
      `INSERT INTO media_file(id, size_bytes, duration_ms) VALUES (${sqlId(662)}, 1, ?)`,
      [10 * MIN],
    );
    await db.run(`INSERT INTO edition_file VALUES (${sqlId(562)}, ${sqlId(662)})`);
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
        `VALUES (${sqlId(1)}, ${sqlId(62)}, ?, 0, 0, 0)`,
      [2.5 * MIN],
    );
    const entry = (n: number, item: number, rank: string, edition?: number) =>
      db.run(
        'INSERT INTO playlist_entry(id, playlist_id, item_id, edition_id, rank, added_at, ' +
          `created_at, modified_at) VALUES (${sqlId(n)}, ${sqlId(32)}, ${sqlId(item)}, ${
            edition ? sqlId(edition) : 'NULL'
          }, ?, 0, 0, 0)`,
        [rank],
      );
    await entry(51, 27, 'a0');
    await entry(52, 26, 'a1');
    await entry(53, 25, 'a2');
    await entry(54, 23, 'a3', 700);
    // Antenna's only edition (521), which Avery's place, in no edition, is not in.
    await entry(55, 21, 'a4', 521);
    await entry(56, 62, 'a5');
  });
  const entries = await readEntries(replica, uid(1), uid(32));
  expect(entries.map((e) => [e.kind, e.title, e.detail, e.progress])).toEqual([
    ['episode', 'Pilot', '40m · Saga', undefined],
    ['season', 'Season 1', '40m · 2 episodes', undefined],
    ['show', 'Saga', '40m · 1 season', undefined],
    ['movie', 'Comet · Extended', '2h 10m · 2019', 0.65],
    ['movie', 'Antenna', '1h 30m · 2020', undefined],
    ['video', 'Dovetails', '10m · Workbench', 0.25],
  ]);
});

test('the play order expands containers into the rows Play plays', async () => {
  const rows = await readPlayOrder(replica, uid(1), uid(31));
  expect(rows.map((r) => r.title)).toEqual(['Antenna', 'Bunny', 'Saga · S1 E1', 'Saga · S1 E2']);
  expect(rows.map((r) => r.entryId)).toEqual([uid(41), uid(42), uid(43), uid(43)]);
});

// Select opens an entry's page; a song has none, so Select plays it.
test('an entry opens its own page by kind, and a song has none', () => {
  for (const kind of ['movie', 'show', 'episode'] as const)
    expect(entryRoute({kind, itemId: 'i'})).toEqual({name: 'detail', params: {id: 'i'}});
  for (const kind of ['season', 'album', 'artist', 'video', 'channel'] as const)
    expect(entryRoute({kind, itemId: 'i'})).toEqual({name: kind, params: {id: 'i'}});
  expect(entryRoute({kind: 'collection', collectionId: 'c'})).toEqual({
    name: 'collection',
    params: {id: 'c'},
  });
  expect(entryRoute({kind: 'song', itemId: 'i'})).toBeUndefined();
});

test('Play resumes from the profile’s place and starts at the top without one', async () => {
  const titles = (await readPlayOrder(replica, uid(1), uid(31))).map((r) => r.title);
  const items = (await readPlayOrder(replica, uid(1), uid(31))).map((r) => r.itemId);
  expect(await readPlace(replica, uid(1), uid(31), items)).toBeUndefined();
  expect(playFrom(undefined, titles)).toEqual({label: 'Play', index: 0, span: '1 of 4 · Antenna'});
  await poke(replica, (db) =>
    db.run(
      `INSERT INTO playlist_progress VALUES (${sqlId(1)}, ${sqlId(31)}, ${sqlId(41)}, ${sqlId(
        21,
      )}, 0, 1, 1)`,
    ),
  );
  const place = await readPlace(replica, uid(1), uid(31), items);
  // Antenna has a position, so the place resumes.
  expect(place).toMatchObject({status: 'resuming', index: 0, count: 4, resumes: true});
  expect(playFrom(place, titles).label).toBe('Resume');
  // The list changed under the anchor: its item is now second.
  const moved = [items[1], items[0], ...items.slice(2)];
  expect((await readPlace(replica, uid(1), uid(31), moved))?.index).toBe(1);
  // Past the last row it is complete.
  await poke(replica, (db) => db.run('UPDATE playlist_progress SET item_id = NULL, seq = 4'));
  expect(await readPlace(replica, uid(1), uid(31), items)).toMatchObject({
    status: 'complete',
    index: 4,
    resumes: false,
  });
});

describe('a playlist’s place asked of the server', () => {
  const anchor = (item: number, seq: number) =>
    poke(replica, (db) =>
      db.run(
        `INSERT INTO playlist_progress VALUES (${sqlId(1)}, ${sqlId(31)}, ${sqlId(item)}, ${sqlId(
          21,
        )}, ${seq}, 1, 1)`,
      ),
    );
  const progress = `GET /profiles/${uid(1)}/playlists/${uid(31)}/progress`;
  const place = async (server: FakeServer) => {
    const items = (await readPlayOrder(replica, uid(1), uid(31))).map((r) => r.itemId);
    return playlistPlace(server.api(), replica, uid(1), uid(31), items);
  };

  test('is the server’s, which moves past a row finished since the replica’s anchor', async () => {
    await anchor(41, 0);
    const server = new FakeServer().on(progress, () => ({
      body: {status: 'next', index: 1, count: 4, itemId: uid(22)},
    }));
    expect(await place(server)).toEqual({
      status: 'next',
      index: 1,
      count: 4,
      itemId: uid(22),
      resumes: true,
    });
    server.on(progress, () => ({body: {status: 'complete', index: 4, count: 4}}));
    expect(await place(server)).toMatchObject({status: 'complete', index: 4, resumes: false});
  });

  test('is none when the server has none, whatever the replica holds', async () => {
    await anchor(41, 0);
    expect(await place(new FakeServer())).toBeUndefined();
  });

  test('is the replica’s anchor while the server cannot answer, or answers what is not known', async () => {
    await anchor(41, 0);
    for (const answer of [
      {status: 500, body: {code: 'internal', message: 'down'}},
      {body: {status: 'paused', index: 2, count: 4, itemId: uid(27)}},
    ])
      expect(await place(new FakeServer().on(progress, () => answer))).toMatchObject({
        status: 'resuming',
        index: 0,
      });
  });

  test('is the replica’s anchor, unasked, while changes wait to be sent', async () => {
    await anchor(41, 0);
    const queue = new ActionQueue({
      replica,
      api: new FakeServer().api(),
      debounce: () => new Promise(() => {}),
    });
    await new PlaylistWrites(queue, replica, uid(1)).moveTo(uid(31), 1, uid(22));
    const server = new FakeServer().on(progress, () => ({
      body: {status: 'next', index: 2, count: 4, itemId: uid(27)},
    }));
    expect(await place(server)).toMatchObject({index: 1});
    expect(server.sent).toEqual([]);
  });
});

test('a rank after the last sorts past it as the server makes them', () => {
  expect(rankAfter(undefined)).toBe('a0');
  expect(rankAfter('a0')).toBe('a1');
  expect(rankAfter('a0V')).toBe('a1');
  expect(rankAfter('Zz')).toBe('a0');
  expect(rankAfter('z' + 'z'.repeat(26))).toBe('z' + 'z'.repeat(26) + 'V');
});

describe('edits', () => {
  let server: FakeServer;
  let queue: ActionQueue;
  let writes: PlaylistWrites;
  beforeEach(() => {
    server = new FakeServer();
    server.on('POST /sync/actions', (_u, body) => ({
      body: {
        results: (body as {actions: {id: string}[]}).actions.map((a) => ({
          id: a.id,
          result: 'accepted',
        })),
      },
    }));
    queue = new ActionQueue({
      replica,
      api: server.api(),
      debounce: () => new Promise(() => {}),
      now: () => Date.UTC(2026, 0, 2),
    });
    writes = new PlaylistWrites(queue, replica, uid(1));
  });

  test('a new playlist shows at once under its own id and reaches the server', async () => {
    const id = await writes.create('Road trip', 'movies');
    expect((await readPlaylist(replica, uid(1), id))?.name).toBe('Road trip');
    expect(await queue.flush()).toEqual({kind: 'done'});
    const [batch] = server.sent.filter((s) => s.path === '/sync/actions');
    const [action] = (batch.body as {actions: Record<string, unknown>[]}).actions;
    expect(action).toMatchObject({
      operationId: 'createPlaylist',
      method: 'POST',
      path: `/profiles/${uid(1)}/playlists`,
      body: {id, name: 'Road trip', kind: 'movies'},
      touched: [{table: 'playlist', key: [id]}],
    });
  });

  test('an added title lands last and reaches the server', async () => {
    const order = async () => (await readEntries(replica, uid(1), uid(31))).map((e) => e.title);
    expect(await order()).toEqual(['Antenna', 'Bunny', 'Saga']);
    await writes.add(uid(31), {itemId: uid(23)});
    expect(await order()).toEqual(['Antenna', 'Bunny', 'Saga', 'Comet']);
    expect(await queue.flush()).toEqual({kind: 'done'});
    const sent = server.sent.find((s) => s.path === '/sync/actions')!;
    const [action] = (sent.body as {actions: {operationId: string}[]}).actions;
    expect(action.operationId).toBe('addPlaylistEntry');
  });

  test('the place moves, skips past a row, starts over and clears', async () => {
    const rows = await readPlayOrder(replica, uid(1), uid(31));
    const items = rows.map((r) => r.itemId);
    await writes.moveTo(uid(31), 0, items[0], {restart: true});
    expect(await readPlace(replica, uid(1), uid(31), items)).toMatchObject({index: 0});
    await writes.moveTo(uid(31), 0, items[0], {skip: true, landing: {index: 1, itemId: items[1]}});
    expect(await readPlace(replica, uid(1), uid(31), items)).toMatchObject({index: 1});
    await writes.moveTo(uid(31), 3, items[3], {skip: true});
    expect((await readPlace(replica, uid(1), uid(31), items))?.status).toBe('complete');
    await writes.clearPlace(uid(31));
    expect(await readPlace(replica, uid(1), uid(31), items)).toBeUndefined();
    expect(await queue.flush()).toEqual({kind: 'done'});
    const sent = server.sent.find((s) => s.path === '/sync/actions')!;
    const [first, , third, fourth] = (sent.body as {actions: Record<string, unknown>[]}).actions;
    expect(first).toMatchObject({
      operationId: 'putPlaylistProgress',
      method: 'PUT',
      body: {index: 0, itemId: items[0], restart: true, skip: false},
    });
    expect(third).toMatchObject({body: {index: 3, itemId: items[3], skip: true}});
    expect(fourth).toMatchObject({operationId: 'deletePlaylistProgress', method: 'DELETE'});
  });
});
