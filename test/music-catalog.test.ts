// Music as Avery (1) hears it: Beta Band's albums Zed and Abe, the Alpha's Moon
// with Beta Band guesting on Solo, and an explicit song Kit (2, a kid) never hears.
import {MusicCatalog, Pager, reversed} from '../src/app/music';
import {setFavorite} from '../src/app/watch';
import {ActionQueue} from '../src/sync/queue';
import {FakeServer} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {ids, musicReplica} from './music-support';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

async function catalog(profileId = ids.me, popularWaitMs = 50) {
  const replica = await musicReplica(fixture);
  replica.profile = profileId;
  return new MusicCatalog({api: server.api(), replica, profileId, popularWaitMs});
}

test('albums sort by title, artist, year and added, and run backwards on ask', async () => {
  const c = await catalog();
  const titles = async (f: Parameters<MusicCatalog['albums']>[0]) =>
    (await c.albums(f)).items.map((a) => a.title);
  expect(await titles({})).toEqual(['Abe', 'Moon', 'Zed']);
  // The Alpha files under A, ahead of Beta Band.
  expect(await titles({sort: 'artist'})).toEqual(['Moon', 'Abe', 'Zed']);
  expect(await titles({sort: 'year'})).toEqual(['Moon', 'Zed', 'Abe']);
  expect(await titles({sort: 'added'})).toEqual(['Zed', 'Moon', 'Abe']);
  expect(await titles({reversed: true})).toEqual(['Zed', 'Moon', 'Abe']);
});

test('an album carries its artist, year, songs, length and genre', async () => {
  const c = await catalog();
  const [zed] = (await c.albums({query: 'zed'})).items;
  expect(zed).toMatchObject({
    id: ids.zed,
    artistId: ids.beta,
    artistName: 'Beta Band',
    year: 2001,
    songCount: 3,
    durationMs: 210000,
    lossless: false,
    genres: [{id: ids.rock, name: 'Rock'}],
  });
  expect(await c.genres()).toMatchObject([{id: ids.rock, name: 'Rock'}]);
  expect((await c.albums({genreId: ids.rock})).items.map((a) => a.title)).toEqual(['Zed']);
});

test('an artist counts its albums and the songs on them and the one it guests on', async () => {
  const c = await catalog();
  const page = await c.artists();
  expect(page.items.map((a) => [a.name, a.albumCount, a.songCount])).toEqual([
    ['The Alpha', 1, 1],
    ['Beta Band', 2, 5],
  ]);
  expect(page.total).toBe(2);
});

test('songs of an album run by disc then track and the album names its discs', async () => {
  const c = await catalog();
  const {songs, discs} = await c.album(ids.zed);
  expect(songs.map((s) => [s.title, s.discNumber ?? 1, s.trackNumber])).toEqual([
    ['One', 1, 1],
    ['Two', 1, 2],
    ['Disc Two Opener', 2, 1],
  ]);
  expect(discs).toEqual([1, 2]);
  expect(songs[1]).toMatchObject({
    albumId: ids.zed,
    albumTitle: 'Zed',
    artistId: ids.beta,
    artistName: 'Beta Band',
    durationMs: 120000,
  });
});

test('a song a guest performs shows under both artists, with the guest as its artist', async () => {
  const c = await catalog();
  const solo = (await c.songsByArtist(ids.beta)).find((s) => s.id === ids.solo)!;
  expect(solo).toMatchObject({
    artistId: ids.beta,
    artistName: 'Beta Band',
    albumArtistId: ids.alpha,
  });
  expect((await c.songsByArtist(ids.alpha)).map((s) => s.title)).toEqual(['Solo']);
});

// An artist's Play: albums oldest to newest, a guest spot on another's album by that album's year.
test('an artist’s songs go album by album, oldest first, in disc and track order', async () => {
  const c = await catalog();
  expect((await c.songsByArtist(ids.beta)).map((s) => s.title)).toEqual([
    'Rude',
    'One',
    'Two',
    'Disc Two Opener',
    'Solo',
  ]);
});

test('an artist’s songs are those of its albums and those it performs, each once, as each profile hears them', async () => {
  const replica = await musicReplica(fixture);
  // Beta Band performs Two on its own album Zed too.
  await poke(replica, (db) =>
    db.run(`UPDATE item SET artist_id = ${sqlId(20)} WHERE id = ${sqlId(41)}`),
  );
  const titles = async (profileId: string) => {
    replica.profile = profileId;
    const c = new MusicCatalog({api: server.api(), replica, profileId});
    const page = await c.songs({artistId: ids.beta, sort: 'album'});
    expect(page.total).toBe(page.items.length);
    return page.items.map((s) => s.title);
  };
  expect(await titles(ids.me)).toEqual(['Rude', 'Solo', 'One', 'Two', 'Disc Two Opener']);
  expect(await titles(ids.kid)).toEqual(['Solo', 'One', 'Two', 'Disc Two Opener']);
});

test('songs page with a next offset and the total of the whole', async () => {
  const c = await catalog();
  const first = await c.songs({limit: 2});
  expect(first.items).toHaveLength(2);
  expect(first).toMatchObject({nextOffset: 2, total: 5});
  const last = await c.songs({limit: 2, offset: 4});
  expect(last.items).toHaveLength(1);
  expect(last.nextOffset).toBeUndefined();
});

test('pages cut from a listing keep its order, ties by id, forwards and backwards', async () => {
  const replica = await musicReplica(fixture);
  // Two more albums titled Abe and two more songs titled One, each added with its namesake.
  await poke(replica, (db) =>
    db.run(
      'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at) ' +
        `SELECT ${sqlId(
          0x52,
        )}, library_id, parent_id, kind, parsed_title, added_at FROM item WHERE id = ${sqlId(
          31,
        )} UNION ALL ` +
        `SELECT ${sqlId(
          0x51,
        )}, library_id, parent_id, kind, parsed_title, added_at FROM item WHERE id = ${sqlId(
          31,
        )} UNION ALL ` +
        `SELECT ${sqlId(
          0x54,
        )}, library_id, parent_id, kind, parsed_title, added_at FROM item WHERE id = ${sqlId(
          40,
        )} UNION ALL ` +
        `SELECT ${sqlId(
          0x53,
        )}, library_id, parent_id, kind, parsed_title, added_at FROM item WHERE id = ${sqlId(40)}`,
    ),
  );
  replica.profile = ids.me;
  const c = new MusicCatalog({api: server.api(), replica, profileId: ids.me});
  const paged = async (read: (offset: number) => Promise<{items: {id: string}[]}>) => {
    const pager = new Pager(read);
    while (!pager.done) await pager.loadMore();
    return pager.items.map((i) => i.id);
  };
  const [abe, abe2, abe3] = [ids.abe, uid(0x51), uid(0x52)];
  expect(await paged((offset) => c.albums({limit: 2, offset}))).toEqual([
    abe,
    abe2,
    abe3,
    ids.moon,
    ids.zed,
  ]);
  expect(await paged((offset) => c.albums({reversed: true, limit: 2, offset}))).toEqual([
    ids.zed,
    ids.moon,
    abe3,
    abe2,
    abe,
  ]);
  expect(await paged((offset) => c.albums({sort: 'added', limit: 1, offset}))).toEqual(
    (await c.albums({sort: 'added'})).items.map((a) => a.id),
  );
  const songs = await paged((offset) => c.songs({limit: 2, offset}));
  expect(songs.slice(1, 4)).toEqual([ids.one, uid(0x53), uid(0x54)]);
  expect(await paged((offset) => c.songs({reversed: true, limit: 3, offset}))).toEqual(
    [...songs].reverse(),
  );
});

test('a kid hears neither an explicit song nor counts it', async () => {
  const c = await catalog(ids.kid);
  expect((await c.songs()).items.map((s) => s.title)).not.toContain('Rude');
  expect((await c.songs()).total).toBe(4);
  const adult = await catalog(ids.me);
  expect((await adult.songs()).items.map((s) => s.title)).toContain('Rude');
  expect((await adult.songs()).total).toBe(5);
});

test('Popular is the server’s when it answers in time', async () => {
  const c = await catalog();
  server.on('GET /music/songs', () => ({
    body: {items: [{id: ids.solo, title: 'Served'}], total: 1},
  }));
  const detail = await c.artist(ids.beta);
  expect(detail.popular.map((s) => s.title)).toEqual(['Served']);
  expect(server.sent[0].query.get('sort')).toBe('popular');
  expect(server.sent[0].query.get('artistId')).toBe(ids.beta);
  expect(server.sent[0].query.get('limit')).toBe('5');
});

test('Popular ranks by the plays the replica holds when the server fails or is slow', async () => {
  const c = await catalog();
  // Unanswered routes are 404s, so the server has failed.
  expect((await c.artist(ids.beta)).popular.slice(0, 2).map((s) => s.title)).toEqual([
    'Two',
    'One',
  ]);
  server.on('GET /music/songs', () => new Promise(() => {}));
  expect((await c.artist(ids.beta)).popular[0].title).toBe('Two');
});

test('an artist page lists albums newest first, and one not heard is not found', async () => {
  const c = await catalog();
  expect((await c.artist(ids.beta)).albums.map((a) => a.title)).toEqual(['Zed', 'Abe']);
  await expect(c.artist(ids.zed)).rejects.toThrow('Not available');
  await expect(c.album(ids.beta)).rejects.toThrow('Not available');
});

test('stars show in the replica at once, queue for the server and come off again', async () => {
  const replica = await musicReplica(fixture);
  replica.profile = ids.me;
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
    now: () => Date.UTC(2026, 0, 2),
  });
  const c = new MusicCatalog({api: server.api(), replica, profileId: ids.me});
  await setFavorite(queue, replica, ids.me, ids.zed, true);
  expect([...(await c.favorites())]).toEqual([ids.zed]);
  expect((await c.albums({favorites: true})).items.map((a) => a.title)).toEqual(['Zed']);
  server.on('POST /sync/actions', (_, body) => ({
    body: {
      results: (body as {actions: {seq: number}[]}).actions.map((a) => ({
        seq: a.seq,
        status: 'ok',
      })),
    },
  }));
  await setFavorite(queue, replica, ids.me, ids.zed, false);
  expect((await c.favorites()).size).toBe(0);
  await queue.flush();
  const actions = (server.sent.find((s) => s.path === '/sync/actions')!.body as {actions: any[]})
    .actions;
  expect(actions.map((a) => [a.operationId, a.method, a.path])).toEqual([
    [
      'putFavorite',
      'PUT',
      `/profiles/${ids.me}/favorites/${ids.zed}?at=2026-01-02T00%3A00%3A00.000Z`,
    ],
    [
      'deleteFavorite',
      'DELETE',
      `/profiles/${ids.me}/favorites/${ids.zed}?at=2026-01-02T00%3A00%3A00.000Z`,
    ],
  ]);
});

test('a pager reads on and refreshes as far as it had read', async () => {
  const c = await catalog();
  const pager = new Pager((offset) => c.songs({limit: 2, offset}));
  await pager.loadMore();
  expect(pager.items).toHaveLength(2);
  expect(pager.done).toBe(false);
  while (!pager.done) await pager.loadMore();
  expect(pager.items).toHaveLength(5);
  expect(pager.total).toBe(5);
  await pager.refresh();
  expect(pager.items).toHaveLength(5);
  expect(pager.done).toBe(true);
});

test('a pager asked to read on while it reads reads each page once', async () => {
  const c = await catalog();
  const pager = new Pager((offset) => c.songs({limit: 2, offset}));
  await pager.loadMore();
  await Promise.all([pager.loadMore(), pager.loadMore()]);
  const read = pager.items.map((s) => s.id);
  expect(read).toHaveLength(4);
  expect(new Set(read).size).toBe(4);
});

test('a pager refreshed while a page is read keeps its rows unique and complete', async () => {
  const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  let open = () => {};
  let held = false;
  const pager = new Pager<number>(async (offset) => {
    const page = {
      items: rows.slice(offset, offset + 3),
      total: rows.length,
      nextOffset: offset + 3 < rows.length ? offset + 3 : undefined,
    };
    if (offset === 3 && !held) {
      held = true;
      await new Promise<void>((resolve) => (open = resolve));
    }
    return page;
  });
  await pager.loadMore();
  const reading = pager.loadMore();
  rows.unshift(0);
  await pager.refresh();
  open();
  await reading;
  while (!pager.done) await pager.loadMore();
  expect(pager.items).toEqual(rows);
});

test('a listing counts the whole with its first page alone, and a pager keeps that count as it reads on', async () => {
  const c = await catalog();
  expect((await c.albums({limit: 1})).total).toBe(3);
  expect((await c.albums({limit: 1, offset: 1})).total).toBeUndefined();
  const pager = new Pager((offset) => c.albums({limit: 1, offset}));
  await pager.loadMore();
  await pager.loadMore();
  expect([pager.items.length, pager.total, pager.done]).toEqual([2, 3, false]);
  await pager.refresh();
  expect([pager.items.length, pager.total, pager.done]).toEqual([2, 3, false]);
});

test('reversing an order flips every term but one on a null, keeping what lacks a value last', () => {
  expect(reversed('a COLLATE NOCASE, p IS NULL, p DESC, (SELECT x, y) DESC, id')).toBe(
    'a COLLATE NOCASE DESC, p IS NULL, p, (SELECT x, y), id DESC',
  );
});
