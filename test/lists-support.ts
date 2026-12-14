// A household of Avery (1, adult) and Kit (2, kid with a G ceiling) holding
// movies Antenna (21, G), Bunny (22, R), Comet (23, G), the show Saga (25)
// with episodes 27 and 28, and the playlists the lists tests read.
import type {Db} from '../src/sync/db';
import {account, sqlId} from './support/fixture';

const MIN = 60000;

export async function title(
  db: Db,
  n: number,
  kind: string,
  name: string,
  o: Record<string, unknown> = {},
) {
  await db.run(
    'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, parsed_year, season_number, ' +
      'episode_number, added_at, sort_title) ' +
      `VALUES (${sqlId(n)}, ${sqlId(100)}, ${
        o.parent ? sqlId(Number(o.parent)) : 'NULL'
      }, ?, ?, ?, ?, ?, 0, ?)`,
    [
      kind,
      name,
      (o.year as number) ?? null,
      (o.season as number) ?? null,
      (o.episode as number) ?? null,
      name,
    ],
  );
  await db.run(
    'INSERT INTO item_metadata(item_id, source, provider, status, title, release_date, ' +
      `runtime_minutes, content_rating, poster_path) VALUES (${sqlId(
        n,
      )}, 'remote', 'tmdb', 'matched', ?, ?, ?, ?, ?)`,
    [
      name,
      o.year ? `${o.year}-01-01` : null,
      (o.minutes as number) ?? null,
      (o.rating as string) ?? null,
      `/p${n}.jpg`,
    ],
  );
  if (o.minutes && kind !== 'show' && kind !== 'season') {
    await db.run(
      `INSERT INTO edition(id, item_id, runtime_ms) VALUES (${sqlId(n + 500)}, ${sqlId(n)}, ?)`,
      [Number(o.minutes) * MIN],
    );
    await db.run(
      `INSERT INTO media_file(id, size_bytes, duration_ms) VALUES (${sqlId(n + 600)}, 1, ?)`,
      [Number(o.minutes) * MIN],
    );
    await db.run(`INSERT INTO edition_file VALUES (${sqlId(n + 500)}, ${sqlId(n + 600)})`);
  }
}

export async function entry(
  db: Db,
  n: number,
  playlist: number,
  o: {item?: number; collection?: number; rank: string},
) {
  await db.run(
    'INSERT INTO playlist_entry(id, playlist_id, item_id, collection_id, rank, added_at, created_at, modified_at) ' +
      `VALUES (${sqlId(n)}, ${sqlId(playlist)}, ${o.item ? sqlId(o.item) : 'NULL'}, ${
        o.collection ? sqlId(o.collection) : 'NULL'
      }, ?, 0, 0, 0)`,
    [o.rank],
  );
}

export const playlist = (db: Db, n: number, name: string, owner = 1, kind = 'movies') =>
  db.run(
    'INSERT INTO playlist(id, account_id, owner_id, name, kind, station_owned, created_at, modified_at) ' +
      `VALUES (${sqlId(n)}, ${sqlId(owner)}, ${sqlId(owner)}, ?, ?, 0, 0, 0)`,
    [name, kind],
  );

export async function household(db: Db) {
  await account(db, 1, 'Avery');
  await account(db, 2, 'Kit', 'kid');
  await db.run("UPDATE account SET movie_ceiling = 'G', tv_ceiling = 'TV-G' WHERE kind = 'kid'");
  for (const n of [1, 2]) {
    await db.run(
      `INSERT INTO account_card(id, name, kind, household_id, pending) VALUES (${sqlId(
        n,
      )}, ?, ?, ${sqlId(7)}, 0)`,
      [n === 1 ? 'Avery' : 'Kit', n === 1 ? 'adult' : 'kid'],
    );
    for (const m of [1, 2])
      await db.run(`INSERT INTO account_visible VALUES (${sqlId(n)}, ${sqlId(m)})`);
  }
  await db.run(`INSERT INTO library VALUES (${sqlId(100)}, 'Movies', 'movies')`);
  await title(db, 21, 'movie', 'Antenna', {minutes: 90, rating: 'G', year: 2020});
  await title(db, 22, 'movie', 'Bunny', {minutes: 120, rating: 'R', year: 2021});
  await title(db, 23, 'movie', 'Comet', {minutes: 100, rating: 'G', year: 2019});
  await title(db, 25, 'show', 'Saga', {minutes: 40, rating: 'TV-G'});
  await title(db, 26, 'season', 'Season 1', {parent: 25, season: 1});
  await title(db, 27, 'episode', 'Pilot', {parent: 26, season: 1, episode: 1, minutes: 40});
  await title(db, 28, 'episode', 'Second', {parent: 26, season: 1, episode: 2, minutes: 45});
  await playlist(db, 31, 'weekend');
  await entry(db, 41, 31, {item: 21, rank: 'a0'});
  await entry(db, 42, 31, {item: 22, rank: 'a1'});
  await entry(db, 43, 31, {item: 25, rank: 'a2'});
  await playlist(db, 32, 'Alpha');
  await db.run(`INSERT INTO playlist_share VALUES (${sqlId(31)}, ${sqlId(2)}, 'read', 0)`);
  await db.run(
    'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
      `VALUES (${sqlId(1)}, ${sqlId(27)}, 0, 1, 1, 0), (${sqlId(1)}, ${sqlId(21)}, ${
        45 * MIN
      }, 0, 0, 0)`,
  );
}
