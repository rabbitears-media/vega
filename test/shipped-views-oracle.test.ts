// Item files, occasions, music, Home rows and play order are computed here
// from the replica's tables. The server's views of them still ship, so each
// result must equal its view's on the server's snapshot of its test fixture
// and on fixtures that reach what that snapshot does not. The app reads none of
// the views the server deprecated.
import fs from 'node:fs';
import path from 'node:path';
import {readSettings} from '../src/app/home';
import {ITEM_FILE} from '../src/app/item-file';
import {OCCASION_MEMBERS, TITLE_COLUMNS, readOccasionTitles} from '../src/app/lists';
import {ALL, MusicCatalog} from '../src/app/music';
import {playOrder} from '../src/app/play-order';
import {ID, uuid, type Db} from '../src/sync/db';
import type {Replica} from '../src/sync/replica';
import {FakeServer} from './support/fake-server';
import {Fixture, account, sqlId, uid} from './support/fixture';
import {musicReplica} from './music-support';

/** The views the server's docs/deprecations.md names, and `shown_credit`, which it retires: a later sync schema drops each. */
const DEPRECATED = [
  'item_shown',
  'item_genre_shown',
  'credit_shown',
  'shown_credit',
  'item_keyword_shown',
  'metadata_setting',
  'item_file',
  'profile_home_row',
  'occasion_member',
  'music_artist',
  'music_album',
  'music_song',
  'playlist_row',
];

test('no model or screen names a view the server deprecated', () => {
  const sources = (dir: string): string[] =>
    fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
      const p = path.join(dir, e.name);
      return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : [];
    });
  const src = path.join(__dirname, '..', 'src');
  const files = ['app', 'ui', 'player'].flatMap((d) => sources(path.join(src, d)));
  expect(files.length).toBeGreaterThan(50);
  const named = new RegExp(`\\b(${DEPRECATED.join('|')})\\b`);
  expect(
    files.flatMap((f) => {
      const m = named.exec(fs.readFileSync(f, 'utf8'));
      return m ? [`${path.relative(src, f)}: ${m[1]}`] : [];
    }),
  ).toEqual([]);
});

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

const snapshot = async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  return replica;
};

const all = (replica: Replica, sql: string, args: (string | number)[] = []) =>
  replica.read((db) => db.all(sql, args));

const column = async (replica: Replica, sql: string, args: (string | number)[] = []) =>
  (await all(replica, sql, args)).map((r) => String(Object.values(r)[0]));

/** The household's own profiles, each the active profile in turn. */
const profiles = (replica: Replica) => {
  replica.profile = undefined;
  return column(replica, `SELECT ${uuid('id')} FROM account ORDER BY id`);
};

test('an item’s files are those item_file holds', async () => {
  const replica = await snapshot();
  const files = (from: string) =>
    all(
      replica,
      `SELECT ${uuid('item_id')} AS i, ${uuid('edition_id')} AS e, ${uuid('media_file_id')} AS f ` +
        `FROM ${from} ORDER BY 1, 2, 3`,
    );
  const shipped = await files('item_file');
  expect(shipped.length).toBeGreaterThan(5);
  expect(await files(ITEM_FILE)).toEqual(shipped);
});

const ROW = (r: string) =>
  `${uuid(`${r}.playlist_id`)} AS playlist, ${r}.seq, ${uuid(`${r}.entry_id`)} AS entry, ` +
  `${uuid(`${r}.item_id`)} AS item, ${uuid(`${r}.edition_id`)} AS edition, ${r}.runtime_ms`;

async function samePlayOrder(replica: Replica) {
  let rows = 0;
  for (const playlist of await column(replica, `SELECT ${uuid('id')} FROM playlist`)) {
    const shipped = await all(
      replica,
      `SELECT ${ROW('r')} FROM playlist_row r WHERE r.playlist_id = ${ID} ORDER BY r.seq`,
      [playlist],
    );
    expect([
      playlist,
      await all(replica, `SELECT ${ROW('r')} FROM ${playOrder(ID)} r ORDER BY r.seq`, [playlist]),
    ]).toEqual([playlist, shipped]);
    rows += shipped.length;
  }
  return rows;
}

test('a playlist’s play order is the rows playlist_row holds, in its order', async () => {
  expect(await samePlayOrder(await snapshot())).toBeGreaterThan(20);
});

test('play order of every kind of entry and edition matches playlist_row', async () => {
  // A movie of two editions, one tagged; a show of seasons; a season; an album;
  // an artist guesting on another's album; a channel; and a collection.
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await db.run(`INSERT INTO library VALUES (${sqlId(100)}, 'All', 'movies')`);
    const item = (
      n: number,
      kind: string,
      title: string,
      o: {parent?: number; artist?: number} & Record<string, number | undefined> = {},
    ) =>
      db.run(
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at, season_number, ' +
          'episode_number, disc_number, track_number, artist_id, parsed_year) VALUES ' +
          `(${sqlId(n)}, ${sqlId(100)}, ${
            o.parent ? sqlId(o.parent) : 'NULL'
          }, ?, ?, ?, ?, ?, ?, ?, ` +
          `${o.artist ? sqlId(o.artist) : 'NULL'}, ?)`,
        [
          kind,
          title,
          n,
          o.season ?? null,
          o.episode ?? null,
          o.disc ?? null,
          o.track ?? null,
          o.year ?? null,
        ],
      );
    const file = async (edition: number, itemN: number, tag: string | null, missing = false) => {
      await db.run(
        `INSERT INTO edition(id, item_id, tag) VALUES (${sqlId(edition)}, ${sqlId(itemN)}, ?)`,
        [tag],
      );
      await db.run(
        'INSERT INTO media_file(id, size_bytes, duration_ms, missing_at) ' +
          `VALUES (${sqlId(edition + 1000)}, ?, ?, ?)`,
        [edition, edition * 10, missing ? 1 : null],
      );
      await db.run(`INSERT INTO edition_file VALUES (${sqlId(edition)}, ${sqlId(edition + 1000)})`);
    };
    await item(10, 'movie', 'Film');
    await file(510, 10, 'Extended');
    await file(511, 10, null, true);
    await file(512, 10, null);
    await item(20, 'show', 'Show');
    await item(21, 'season', 'S0', {parent: 20, season: 0});
    await item(22, 'season', 'S1', {parent: 20, season: 1});
    await item(23, 'episode', 'E2', {parent: 22, episode: 2});
    await item(24, 'episode', 'E1', {parent: 22, episode: 1});
    await item(25, 'episode', 'Special', {parent: 21, episode: 1});
    await file(523, 23, null);
    await item(30, 'artist', 'Band');
    await item(31, 'album', 'Old', {parent: 30, year: 1990});
    await item(32, 'album', 'Undated', {parent: 30});
    await item(33, 'song', 'b', {parent: 31, disc: 2, track: 1});
    await item(34, 'song', 'a', {parent: 31, disc: 1});
    await item(35, 'song', 'c', {parent: 32, track: 1});
    await item(40, 'artist', 'Other');
    await item(41, 'album', 'Theirs', {parent: 40, year: 2000});
    await item(42, 'song', 'Guest', {parent: 41, track: 3, artist: 30});
    await item(50, 'channel', 'Channel');
    await item(51, 'video', 'New', {parent: 50});
    await item(52, 'video', 'Old', {parent: 50});
    await item(53, 'video', 'Undated', {parent: 50});
    for (const [n, at] of [
      [51, 2000],
      [52, 1000],
    ])
      await db.run(
        `INSERT INTO item_metadata(item_id, source, published_at) VALUES (${sqlId(n)}, 'local', ?)`,
        [at],
      );
    await item(60, 'movie', 'Later', {year: 2005});
    await item(61, 'movie', 'Earlier', {year: 2001});
    await item(62, 'movie', 'Undated');
    await db.run(`INSERT INTO collection(id, name) VALUES (${sqlId(70)}, 'Saga')`);
    for (const n of [60, 61, 62])
      await db.run(`INSERT INTO collection_movie VALUES (${sqlId(70)}, ${sqlId(n)})`);
    await db.run(
      'INSERT INTO playlist(id, account_id, owner_id, name, kind, created_at, modified_at, station_owned) ' +
        `VALUES (${sqlId(90)}, ${sqlId(1)}, ${sqlId(1)}, 'All', 'movies', 0, 0, 0)`,
    );
    const entries: [number | null, number | null, number | null, number][] = [
      [10, null, null, 1],
      [10, null, 510, 2],
      [20, null, null, 3],
      [22, null, null, 4],
      [30, null, null, 5],
      [31, null, null, 6],
      [50, null, null, 7],
      [null, 70, null, 8],
      [42, null, null, 8],
    ];
    for (const [i, [itemN, collection, edition, rank]] of entries.entries())
      await db.run(
        'INSERT INTO playlist_entry(id, playlist_id, item_id, collection_id, edition_id, rank) VALUES ' +
          `(${sqlId(800 + i)}, ${sqlId(90)}, ${itemN ? sqlId(itemN) : 'NULL'}, ` +
          `${collection ? sqlId(collection) : 'NULL'}, ${edition ? sqlId(edition) : 'NULL'}, ?)`,
        [String(rank)],
      );
  });
  expect(await samePlayOrder(replica)).toBeGreaterThan(15);
});

async function sameMusic(replica: Replica) {
  const server = new FakeServer();
  let seen = 0;
  for (const profile of await profiles(replica)) {
    replica.profile = profile;
    const c = new MusicCatalog({api: server.api(), replica, profileId: profile});
    const by = async (sql: string, args = [profile]) =>
      new Map((await all(replica, sql, args)).map((r) => [String(r.id), r]));
    const artists = await by(
      `SELECT ${uuid(
        'm.item_id',
      )} AS id, CASE WHEN k.mode THEN clean_album_count ELSE album_count END AS a, ` +
        `CASE WHEN k.mode THEN clean_song_count ELSE song_count END AS s ` +
        `FROM music_artist m JOIN profile_audience k ON k.account_id = ${ID}`,
    );
    for (const a of (await c.artists({limit: ALL})).items) {
      const r = artists.get(a.id)!;
      expect([a.id, a.albumCount, a.songCount]).toEqual([a.id, r.a, r.s]);
      seen++;
    }
    const albums = await by(
      `SELECT ${uuid('m.item_id')} AS id, artist_name, lossless, ` +
        'CASE WHEN k.mode THEN clean_song_count ELSE song_count END AS s, ' +
        'CASE WHEN k.mode THEN clean_duration_ms ELSE duration_ms END AS d ' +
        `FROM music_album m JOIN profile_audience k ON k.account_id = ${ID}`,
    );
    for (const a of (await c.albums({limit: ALL})).items) {
      const r = albums.get(a.id)!;
      expect([a.id, a.artistName, a.songCount, a.durationMs, a.lossless]).toEqual([
        a.id,
        r.artist_name,
        r.s,
        r.d,
        r.lossless === 1,
      ]);
      seen++;
    }
    const songs = await by(
      `SELECT ${uuid('item_id')} AS id, album_title, ${uuid('album_artist_id')} AS album_artist, ` +
        `${uuid(
          'performer_id',
        )} AS performer, artist_name, duration_ms, year, codec, unavailable ` +
        'FROM music_song',
      [],
    );
    for (const s of (await c.songs({limit: ALL})).items) {
      const r = songs.get(s.id)!;
      expect([
        s.id,
        s.albumTitle,
        s.albumArtistId,
        s.artistId,
        s.artistName,
        s.durationMs ?? null,
        s.year ?? null,
        s.codec ?? null,
        s.unavailable ?? false,
      ]).toEqual([
        s.id,
        r.album_title,
        r.album_artist,
        r.performer,
        r.artist_name,
        r.duration_ms,
        r.year,
        r.codec || null,
        r.unavailable === 1,
      ]);
      seen++;
    }
  }
  return seen;
}

test('music listings count and describe as music_artist, music_album and music_song do', async () => {
  expect(await sameMusic(await snapshot())).toBeGreaterThan(10);
  expect(await sameMusic(await musicReplica(fixture))).toBeGreaterThan(10);
});

test('a play-order row names its song’s artist and album, and its album’s artist, as the music views do', async () => {
  for (const replica of [await snapshot(), await musicReplica(fixture)]) {
    const rows = await all(
      replica,
      `SELECT ${uuid('i.id')} AS id, t.artist_name, t.album_title, t.album_artist,
         (SELECT artist_name FROM music_song WHERE item_id = i.id) AS song_artist,
         (SELECT album_title FROM music_song WHERE item_id = i.id) AS song_album,
         (SELECT artist_name FROM music_album WHERE item_id = i.id) AS album_artist_shipped
       FROM item i JOIN (SELECT i.id, ${TITLE_COLUMNS} FROM item i
         LEFT JOIN shown_metadata m ON m.item_id = i.id) t ON t.id = i.id`,
    );
    expect(rows.filter((r) => r.artist_name !== null).length).toBeGreaterThan(3);
    for (const r of rows)
      expect([r.id, r.artist_name, r.album_title, r.album_artist]).toEqual([
        r.id,
        r.song_artist,
        r.song_album,
        r.album_artist_shipped,
      ]);
  }
});

test('an occasion’s titles are those occasion_member holds', async () => {
  const replica = await snapshot();
  const occasions = await column(replica, `SELECT ${uuid('id')} FROM occasion`);
  let members = 0;
  for (const occasion of [...occasions, uid(4040)]) {
    const shipped = await column(
      replica,
      `SELECT ${uuid('item_id')} FROM occasion_member WHERE occasion_id = ${ID} ORDER BY item_id`,
      [occasion],
    );
    expect([
      occasion,
      await column(
        replica,
        `WITH o AS (SELECT id FROM occasion WHERE id = ${ID}) SELECT ${uuid(
          'id',
        )} FROM (${OCCASION_MEMBERS}) ORDER BY id`,
        [occasion],
      ),
    ]).toEqual([occasion, shipped]);
    members += shipped.length;
    for (const profile of await profiles(replica)) {
      replica.profile = profile;
      const titles = await readOccasionTitles(replica, profile, occasion, 1000, 0);
      expect(titles.map((t) => t.id).sort()).toEqual(
        await column(
          replica,
          `SELECT ${uuid(
            'item_id',
          )} AS id FROM occasion_member WHERE occasion_id = ${ID} AND item_id IN ` +
            `(SELECT item_id FROM profile_item WHERE account_id = ${ID}) ORDER BY id`,
          [occasion, profile],
        ),
      );
    }
  }
  expect(members).toBeGreaterThan(3);
});

const settings = (db: Db, profile: number) =>
  db.run(
    `INSERT INTO home_row(account_id, kind, position, enabled) VALUES ` +
      `(${sqlId(profile)}, 'recently_added', 101, 1), (${sqlId(profile)}, 'on_now', 1, 0), ` +
      `(${sqlId(profile)}, 'next_up', NULL, NULL)`,
  );

test('the Home row settings are those profile_home_row holds', async () => {
  for (const replica of [
    await snapshot(),
    await fixture.v1(async (db) => {
      await account(db, 1, 'Avery');
      await account(db, 2, 'Blake');
      await settings(db, 1);
    }),
  ]) {
    for (const profile of [...(await profiles(replica)), uid(4040)]) {
      replica.profile = profile;
      const shipped = (
        await all(
          replica,
          `SELECT kind, enabled FROM profile_home_row WHERE account_id = ${ID} ORDER BY position`,
          [profile],
        )
      ).map((r) => ({kind: r.kind, enabled: r.enabled === 1}));
      expect([profile, await readSettings(replica, profile)]).toEqual([profile, shipped]);
    }
  }
});
