// Household 7's Avery (1), an adult, with a small catalog: the movie Antenna
// (11) in two editions, with a cast and crew, and Bunny (12) and Comet (13)
// in the collection Trilogy (60); the show Orbit (20) with Season 1 (21) of
// episodes 22 (watched) and 23 (half watched), Season 2 (24) of episode 25,
// and Specials (26) of episode 27.
import type {Db} from '../src/sync/db';
import {account, sqlId, uid} from './support/fixture';

export {uid};

export const item = (
  db: Db,
  n: number,
  kind: string,
  title: string,
  more: {parent?: number; season?: number; episode?: number; year?: number; library?: number} = {},
) =>
  db.run(
    'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, parsed_year, season_number, ' +
      `episode_number, sort_title, added_at) VALUES (${sqlId(n)}, ${sqlId(more.library ?? 100)}, ` +
      `${more.parent ? sqlId(more.parent) : 'NULL'}, ?, ?, ?, ?, ?, ?, ?)`,
    [kind, title, more.year ?? null, more.season ?? null, more.episode ?? null, title, n * 1000],
  );

export const described = (
  db: Db,
  n: number,
  more: {title?: string; overview?: string; minutes?: number; rating?: string; date?: string} = {},
) =>
  db.run(
    'INSERT INTO item_metadata(item_id, source, provider, status, title, overview, release_date, ' +
      `runtime_minutes, content_rating) VALUES (${sqlId(
        n,
      )}, 'remote', 'tmdb', 'matched', ?, ?, ?, ?, ?)`,
    [
      more.title ?? null,
      more.overview ?? null,
      more.date ?? null,
      more.minutes ?? null,
      more.rating ?? null,
    ],
  );

export const watch = (db: Db, id: number, positionMs: number, watched: boolean, at: number) =>
  db.run(
    'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, last_played_at, ' +
      `changed_at) VALUES (${sqlId(1)}, ${sqlId(id)}, ?, ?, ?, ?, ?)`,
    [positionMs, watched ? 1 : 0, watched ? 1 : 0, at, at],
  );

export async function world(db: Db) {
  await account(db, 1, 'Avery');
  await db.run(`INSERT INTO library VALUES (${sqlId(100)}, 'Movies', 'movies')`);
  await db.run(`INSERT INTO library VALUES (${sqlId(101)}, 'TV', 'tv')`);
  await item(db, 11, 'movie', 'Antenna', {year: 2020});
  await described(db, 11, {overview: 'A signal.', minutes: 100, rating: 'PG', date: '2020-05-01'});
  await item(db, 12, 'movie', 'Bunny', {year: 2021});
  await item(db, 13, 'movie', 'Comet', {year: 2022});
  await db.run(
    `INSERT INTO collection(id, tmdb_id, name, overview, created_at, modified_at) VALUES (${sqlId(
      60,
    )}, 5, 'Trilogy', 'Three.', 0, 0)`,
  );
  for (const n of [11, 12, 13])
    await db.run(`INSERT INTO collection_movie VALUES (${sqlId(60)}, ${sqlId(n)})`);
  await item(db, 20, 'show', 'Orbit', {library: 101});
  await described(db, 20, {overview: 'Round and round.', minutes: 45, rating: 'TV-14'});
  await item(db, 21, 'season', 'Season 1', {parent: 20, season: 1, library: 101});
  await item(db, 22, 'episode', 'Launch', {parent: 21, season: 1, episode: 1, library: 101});
  await item(db, 23, 'episode', 'Burn', {parent: 21, season: 1, episode: 2, library: 101});
  await described(db, 23, {minutes: 40, date: '2024-02-07'});
  await item(db, 24, 'season', 'Season 2', {parent: 20, season: 2, library: 101});
  await item(db, 25, 'episode', 'Return', {parent: 24, season: 2, episode: 1, library: 101});
  await item(db, 26, 'season', 'Specials', {parent: 20, season: 0, library: 101});
  await item(db, 27, 'episode', 'Outtakes', {parent: 26, season: 0, episode: 1, library: 101});
  await db.run(`INSERT INTO person(id, name, tmdb_id) VALUES (${sqlId(70)}, 'Pat Actor', 1)`);
  await db.run(`INSERT INTO person(id, name, tmdb_id) VALUES (${sqlId(71)}, 'Quinn Maker', 2)`);
  const credit = (n: number, person: number, kind: string, job: string | null, position: number) =>
    db.run(
      `INSERT INTO credit(id, item_id, person_id, kind, character, job, position) VALUES (${sqlId(
        n,
      )}, ${sqlId(11)}, ${sqlId(person)}, ?, ?, ?, ?)`,
      [kind, kind === 'cast' ? 'Lead' : null, job, position],
    );
  await credit(80, 70, 'cast', null, 0);
  await credit(81, 71, 'crew', 'Director', 0);
  await credit(82, 71, 'crew', 'Writer', 1);
  await watch(db, 22, 0, true, Date.parse('2026-01-01T00:00:00Z'));
  await watch(db, 23, 600000, false, Date.parse('2026-01-02T00:00:00Z'));
  // Antenna's two editions, each with one file.
  for (const [e, file, tag] of [
    [111, 211, null],
    [112, 212, 'Extended'],
  ] as const) {
    await db.run(
      `INSERT INTO media_file(id, size_bytes, container, duration_ms, bitrate) VALUES (${sqlId(
        file,
      )}, 100, 'mkv', 6000000, 8000000)`,
    );
    await db.run(
      `INSERT INTO edition(id, item_id, tag, runtime_ms) VALUES (${sqlId(e)}, ${sqlId(
        11,
      )}, ?, 6000000)`,
      [tag],
    );
    await db.run(`INSERT INTO edition_file VALUES (${sqlId(e)}, ${sqlId(file)})`);
  }
  await db.run(
    `INSERT INTO track(id, media_file_id, stream_index, kind, codec, width, height, is_default, is_forced) VALUES (${sqlId(
      300,
    )}, ${sqlId(211)}, 0, 'video', 'h264', 1920, 1080, 1, 0)`,
  );
  await db.run(
    `INSERT INTO track(id, media_file_id, stream_index, kind, codec, language, channels, is_default, is_forced) VALUES (${sqlId(
      301,
    )}, ${sqlId(211)}, 1, 'audio', 'eac3', 'en', 6, 1, 0)`,
  );
}
