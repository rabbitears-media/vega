// Item files, occasions, music and Home rows are computed here from the
// replica's tables. The server's views of them still ship, so each result must
// equal its view's on the server's snapshot of its test fixture and on fixtures
// that reach what that snapshot does not.
import {readSettings} from '../src/app/home';
import {ITEM_FILE} from '../src/app/item-file';
import {OCCASION_MEMBERS, TITLE_COLUMNS, readOccasionTitles} from '../src/app/lists';
import {ALL, MusicCatalog} from '../src/app/music';
import {ID, uuid, type Db} from '../src/sync/db';
import type {Replica} from '../src/sync/replica';
import {FakeServer} from './support/fake-server';
import {Fixture, account, sqlId, uid} from './support/fixture';
import {musicReplica} from './music-support';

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
         LEFT JOIN item_shown m ON m.item_id = i.id) t ON t.id = i.id`,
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
