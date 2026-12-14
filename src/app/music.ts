// The music catalog as the active profile may hear it, read from the replica
// the way the server's Artists, Albums and Songs listings answer, and the
// stars the profile puts on it.
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {ID, id, uuid, type Db, type Row, type Value} from '../sync/db';
import type {ActionQueue} from '../sync/queue';
import type {Replica} from '../sync/replica';

export type Artist = Schemas['MusicArtist'];
export type Album = Schemas['MusicAlbum'];
export type Song = Schemas['MusicSong'];
export type Genre = Schemas['Genre'];
export type AlbumSort = Schemas['MusicAlbumSort'];
export type SongSort = Schemas['MusicSongSort'];

export interface Page<T> {
  items: T[];
  nextOffset?: number;
  total: number;
}

/** A listing's filter; an absent field is no constraint. */
export interface Filter {
  artistId?: string;
  albumId?: string;
  genreId?: string;
  id?: string;
  query?: string;
  sort?: string;
  reversed?: boolean;
  limit?: number;
  offset?: number;
  /** Only what the profile has starred itself. */
  favorites?: boolean;
  /** Only these ids. */
  ids?: string[];
}

/** A limit that reads every row. */
export const ALL = Number.MAX_SAFE_INTEGER - 1;

/** Popular is the five songs most played. */
export const POPULAR = 5;

class Sql {
  text = '';
  args: Value[] = [];
  add(text: string, ...args: Value[]) {
    this.text += text;
    this.args.push(...args);
    return this;
  }
}

const sortKey = (a: string) => `COALESCE(${a}.sort_title, ${a}.parsed_title) COLLATE NOCASE`;

const letterOf = (a: string) => {
  const first = `upper(substr(COALESCE(${a}.sort_title, ${a}.parsed_title), 1, 1))`;
  return `CASE WHEN ${first} BETWEEN 'A' AND 'Z' THEN ${first} ELSE '#' END`;
};

/** An ORDER BY list run backwards; a term `… IS NULL` keeps its place, so rows lacking the value stay last. */
export function reversed(order: string): string {
  const terms: string[] = [];
  let term = '';
  let depth = 0;
  for (const c of order) {
    if (c === ',' && depth === 0) {
      terms.push(term);
      term = '';
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    term += c;
  }
  return [...terms, term]
    .map((t) => t.trim())
    .map((t) => (t.endsWith(' IS NULL') ? t : t.endsWith(' DESC') ? t.slice(0, -5) : `${t} DESC`))
    .join(', ');
}

/** What the profile hears, narrowed by the filter, over `alias`'s item and its album's. */
function common(q: Sql, f: Filter, me: string, alias: string, album: string) {
  q.add(`${alias}.id IN (SELECT item_id FROM profile_item WHERE account_id = ${ID})`, me);
  if (f.genreId)
    q.add(
      ` AND EXISTS (SELECT 1 FROM item_genre_shown ig WHERE ig.item_id IN (${alias}.id, ${album}.id) AND ig.genre_id = ${ID})`,
      f.genreId,
    );
  if (f.query) q.add(` AND instr(lower(${alias}.parsed_title), lower(?)) > 0`, f.query);
  if (f.id) q.add(` AND ${alias}.id = ${ID}`, f.id);
  if (f.favorites)
    q.add(` AND ${alias}.id IN (SELECT item_id FROM favorite WHERE account_id = ${ID})`, me);
  if (f.ids)
    q.add(
      ` AND ${alias}.id IN (SELECT unhex(value, '-') FROM json_each(?))`,
      JSON.stringify(f.ids),
    );
}

const art = (q: Sql, key: string, me: string) =>
  q.add(`(SELECT poster_url FROM profile_art WHERE account_id = ${ID} AND item_id = ${key})`, me);

/** A query's prefix matches first unless a sort was asked for. */
const order = (f: Filter, alias: string, by: string): [string, Value[]] => {
  const sorted = f.reversed ? reversed(by) : by;
  return f.query && !f.sort
    ? [`instr(lower(${alias}.parsed_title), lower(?)) != 1, ${sorted}`, [f.query]]
    : [sorted, []];
};

const instant = (ms: unknown) => new Date(Number(ms)).toISOString();
const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** mediafile.Lossless. */
const lossless = (codec: string) =>
  ['flac', 'alac', 'wavpack'].includes(codec) || codec.startsWith('pcm_');

export interface ArtistDetail {
  artist: Artist;
  popular: Song[];
  albums: Album[];
}

export interface AlbumDetail {
  album: Album;
  songs: Song[];
  /** Track numbers restart per disc, so the list groups by disc. */
  discs: number[];
}

export interface CatalogOptions {
  api: Api;
  replica: Replica;
  profileId: string;
  /** How long an artist page waits on the server's Popular before ranking by the plays held here. */
  popularWaitMs?: number;
}

export class MusicCatalog {
  constructor(private o: CatalogOptions) {}

  private read<T>(body: (db: Db, me: string) => Promise<T>): Promise<T> {
    return this.o.replica.read((db) => body(db, id(this.o.profileId)));
  }

  albums(f: Filter = {}): Promise<Page<Album>> {
    return this.read(async (db, me) => {
      const {items, nextOffset} = await albums(db, me, f);
      return {items, nextOffset, total: await count(db, albumsFrom(f, me))};
    });
  }

  artists(f: Filter = {}): Promise<Page<Artist>> {
    return this.read(async (db, me) => {
      const {items, nextOffset} = await artists(db, me, f);
      return {items, nextOffset, total: await count(db, artistsFrom(f, me))};
    });
  }

  songs(f: Filter = {}): Promise<Page<Song>> {
    return this.read(async (db, me) => {
      const {items, nextOffset} = await songs(db, me, f);
      return {items, nextOffset, total: await count(db, songsFrom(f, me))};
    });
  }

  /** How many the profile hears before any filter, for the count's "of 412". */
  total(tab: 'albums' | 'artists' | 'songs'): Promise<number> {
    return this.read((db, me) =>
      count(db, (tab === 'albums' ? albumsFrom : tab === 'artists' ? artistsFrom : songsFrom)({}, me)),
    );
  }

  /** The genres the profile hears something of in a music library. */
  genres(): Promise<Genre[]> {
    return this.read(async (db, me) =>
      (
        await db.all(
          `SELECT DISTINCT ${uuid('g.id')} AS id, g.name, g.tmdb_id FROM genre g ` +
            'JOIN item_genre_shown ig ON ig.genre_id = g.id JOIN item i ON i.id = ig.item_id ' +
            "JOIN library l ON l.id = i.library_id WHERE l.kind = 'music' AND i.id IN " +
            `(SELECT item_id FROM profile_item WHERE account_id = ${ID}) ORDER BY g.name`,
          [me],
        )
      ).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        ...(r.tmdb_id !== null && {tmdbId: Number(r.tmdb_id)}),
      })),
    );
  }

  /**
   * Popular is the server's most played across every profile. A server that
   * has not answered within the wait leaves it to the plays the replica holds,
   * so the page opens offline and never reorders once shown.
   */
  async artist(artistId: string): Promise<ArtistDetail> {
    const held = await this.read(async (db, me) => {
      const [artist] = (await artists(db, me, {id: artistId})).items;
      if (!artist) throw new NotFound();
      return {
        artist,
        popular: (await songs(db, me, {artistId, sort: 'popular', limit: POPULAR})).items,
        albums: (await albums(db, me, {artistId, sort: 'year', limit: ALL})).items,
      };
    });
    const served = await this.servedPopular(artistId);
    return served ? {...held, popular: served} : held;
  }

  async album(albumId: string): Promise<AlbumDetail> {
    return this.read(async (db, me) => {
      const [album] = (await albums(db, me, {id: albumId})).items;
      if (!album) throw new NotFound();
      const list = (await songs(db, me, {albumId, limit: ALL})).items;
      return {
        album,
        songs: list,
        discs: [...new Set(list.map((s) => s.discNumber ?? 1))].sort((a, b) => a - b),
      };
    });
  }

  /** Every song an artist plays, album by album, for Play and Shuffle on Artist. */
  songsByArtist(artistId: string): Promise<Song[]> {
    return this.read(
      async (db, me) => (await songs(db, me, {artistId, sort: 'album', limit: ALL})).items,
    );
  }

  /** Ids the profile has starred. */
  favorites(): Promise<Set<string>> {
    return this.read(
      async (db, me) =>
        new Set(
          (
            await db.all(`SELECT ${uuid('item_id')} AS id FROM favorite WHERE account_id = ${ID}`, [
              me,
            ])
          ).map((r) => String(r.id)),
        ),
    );
  }

  private async servedPopular(artistId: string): Promise<Song[] | undefined> {
    const ask = ok(
      this.o.api.GET('/music/songs', {
        params: {query: {artistId, sort: 'popular', limit: POPULAR}},
      }),
    ).then(
      (page) => page.items,
      () => undefined,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<undefined>((r) => {
      timer = setTimeout(() => r(undefined), this.o.popularWaitMs ?? 2000);
    });
    try {
      return await Promise.race([ask, wait]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export class NotFound extends Error {
  constructor() {
    super('Not available');
  }
}

/**
 * Stars or unstars an item, at once in the replica and queued for the server
 * with the action's instant. A title already starred keeps its first instant;
 * a star made later than an unstar's action stays.
 */
export async function setFavorite(
  queue: ActionQueue,
  profileId: string,
  itemId: string,
  on: boolean,
): Promise<void> {
  const path = {profileId, itemId};
  await queue.act(
    on ? 'putFavorite' : 'deleteFavorite',
    profileId,
    [{table: 'favorite', key: [profileId, itemId]}],
    (api, at) => {
      const params = {path, query: {at: new Date(at).toISOString()}};
      return on
        ? api.PUT('/profiles/{profileId}/favorites/{itemId}', {params})
        : api.DELETE('/profiles/{profileId}/favorites/{itemId}', {params});
    },
    (db, at) =>
      on
        ? db.run(
            `INSERT OR IGNORE INTO favorite (account_id, item_id, created_at) VALUES (${ID}, ${ID}, ?)`,
            [profileId, itemId, at],
          )
        : db.run(
            `DELETE FROM favorite WHERE account_id = ${ID} AND item_id = ${ID} AND created_at <= ?`,
            [profileId, itemId, at],
          ),
  );
}

/** A listing read on a page at a time, keeping what it has read as it reads on. */
export class Pager<T> {
  items: T[] = [];
  total = 0;
  private next: number | undefined = 0;

  constructor(private fetch: (offset: number) => Promise<Page<T>>) {}

  get done() {
    return this.next === undefined;
  }

  async loadMore(): Promise<void> {
    if (this.next === undefined) return;
    const page = await this.fetch(this.next);
    this.items = this.next === 0 ? page.items : [...this.items, ...page.items];
    this.total = page.total;
    this.next = page.nextOffset;
  }

  async loadAll(): Promise<void> {
    while (!this.done) await this.loadMore();
  }

  /** Reads again as far as it had read, keeping the rows in view until the new ones are in. */
  async refresh(): Promise<void> {
    const had = this.items.length;
    const fresh = new Pager(this.fetch);
    do await fresh.loadMore();
    while (!fresh.done && fresh.items.length < had);
    this.items = fresh.items;
    this.total = fresh.total;
    this.next = fresh.next;
  }
}

async function page(
  db: Db,
  q: Sql,
  f: Filter,
  by: [string, Value[]],
  map: (r: Row) => unknown,
): Promise<{items: any[]; nextOffset?: number}> {
  const limit = f.limit ?? 100;
  const offset = f.offset ?? 0;
  q.add(` ORDER BY ${by[0]}`, ...by[1]).add(' LIMIT ? OFFSET ?', limit + 1, offset);
  const rows = await db.all(q.text, q.args);
  return {
    items: rows.slice(0, limit).map(map),
    nextOffset: rows.length > limit ? offset + limit : undefined,
  };
}

async function count(db: Db, from: Sql): Promise<number> {
  const [row] = await db.all(`SELECT COUNT(*) AS n ${from.text}`, from.args);
  return Number(row.n);
}

function artistsFrom(f: Filter, me: string): Sql {
  const q = new Sql().add(
    'FROM item a JOIN music_artist m ON m.item_id = a.id ' +
      `JOIN profile_audience k ON k.account_id = ${ID} WHERE a.kind = 'artist' AND `,
    me,
  );
  common(q, f, me, 'a', 'a');
  return q;
}

function albumsFrom(f: Filter, me: string): Sql {
  const q = new Sql().add(
    'FROM item al JOIN music_album m ON m.item_id = al.id JOIN item ar ON ar.id = al.parent_id ' +
      `JOIN profile_audience k ON k.account_id = ${ID} WHERE al.kind = 'album' `,
    me,
  );
  if (f.artistId) q.add(`AND al.parent_id = ${ID} `, f.artistId);
  q.add('AND ');
  common(q, f, me, 'al', 'al');
  return q;
}

function songsFrom(f: Filter, me: string): Sql {
  const q = new Sql().add(
    'FROM item s JOIN music_song m ON m.item_id = s.id JOIN item al ON al.id = s.parent_id ' +
      "JOIN item ar ON ar.id = al.parent_id LEFT JOIN item pa ON pa.id = s.artist_id WHERE s.kind = 'song' ",
  );
  if (f.artistId)
    q.add(`AND (al.parent_id = ${ID} OR s.artist_id = ${ID}) `, f.artistId, f.artistId);
  if (f.albumId) q.add(`AND s.parent_id = ${ID} `, f.albumId);
  q.add('AND ');
  common(q, f, me, 's', 'al');
  return q;
}

async function artists(db: Db, me: string, f: Filter) {
  const q = new Sql().add(
    `SELECT ${uuid('a.id')} AS id, ${uuid('a.library_id')} AS library_id, a.parsed_title, a.sort_title, a.added_at, `,
  );
  art(q, 'a.id', me).add(
    ' AS poster_url, CASE WHEN k.mode THEN m.clean_album_count ELSE m.album_count END AS album_count, ' +
      'CASE WHEN k.mode THEN m.clean_song_count ELSE m.song_count END AS song_count ',
  );
  const from = artistsFrom(f, me);
  q.add(from.text, ...from.args);
  const by = order(f, 'a', `${sortKey('a')}, a.id`);
  const result = await page(db, q, f, by, (r) => ({
    id: String(r.id),
    libraryId: String(r.library_id),
    name: String(r.parsed_title),
    sortName: text(r.sort_title) ?? String(r.parsed_title),
    albumCount: Number(r.album_count),
    songCount: Number(r.song_count),
    genres: [] as Genre[],
    addedAt: instant(r.added_at),
    ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
  }));
  await extras(db, result.items);
  return result as {items: Artist[]; nextOffset?: number};
}

async function albums(db: Db, me: string, f: Filter) {
  const q = new Sql().add(
    `SELECT ${uuid('al.id')} AS id, ${uuid('al.library_id')} AS library_id, ${uuid('al.parent_id')} AS parent_id, ` +
      'al.parsed_title, al.parsed_year, al.added_at, m.artist_name, ',
  );
  art(q, 'al.id', me).add(
    ' AS poster_url, CASE WHEN k.mode THEN m.clean_song_count ELSE m.song_count END AS song_count, ' +
      'CASE WHEN k.mode THEN m.clean_duration_ms ELSE m.duration_ms END AS duration_ms, m.lossless ',
  );
  const from = albumsFrom(f, me);
  q.add(from.text, ...from.args);
  const by = order(
    f,
    'al',
    f.sort === 'artist'
      ? `${sortKey('ar')}, al.parsed_year, ${sortKey('al')}, al.id`
      : f.sort === 'year'
        ? `al.parsed_year IS NULL, al.parsed_year DESC, ${sortKey('al')}, al.id`
        : f.sort === 'added'
          ? 'al.added_at DESC, al.id DESC'
          : `${sortKey('al')}, al.id`,
  );
  const result = await page(db, q, f, by, (r) => ({
    id: String(r.id),
    libraryId: String(r.library_id),
    artistId: String(r.parent_id),
    artistName: String(r.artist_name),
    title: String(r.parsed_title),
    ...(r.parsed_year !== null && {year: Number(r.parsed_year)}),
    songCount: Number(r.song_count),
    durationMs: Number(r.duration_ms),
    lossless: Number(r.lossless) === 1,
    genres: [] as Genre[],
    addedAt: instant(r.added_at),
    ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
  }));
  await extras(db, result.items);
  return result as {items: Album[]; nextOffset?: number};
}

/** With an album and no sort, in disc then track order. "popular" counts the plays of the profiles the replica holds. */
async function songs(db: Db, me: string, f: Filter) {
  const track = `COALESCE(s.disc_number, 1), s.track_number IS NULL, s.track_number, ${sortKey('s')}, s.id`;
  const q = new Sql().add('SELECT ');
  art(q, 's.id', me).add(
    ` AS poster_url, ${uuid('s.id')} AS id, ${uuid('s.library_id')} AS library_id, ` +
      `${uuid('s.parent_id')} AS parent_id, s.parsed_title, s.disc_number, s.track_number, m.album_title, ` +
      `${uuid('m.album_artist_id')} AS album_artist_id, ${uuid('m.performer_id')} AS performer_id, ` +
      'm.artist_name, m.duration_ms, m.year, m.codec, m.unavailable ',
  );
  const from = songsFrom(f, me);
  q.add(from.text, ...from.args);
  const by: Record<string, string> = {
    title: `${sortKey('s')}, s.id`,
    artist:
      `COALESCE(pa.sort_title, pa.parsed_title, ar.sort_title, ar.parsed_title) COLLATE NOCASE, ` +
      `${sortKey('al')}, al.id, ${track}`,
    album: `${sortKey('al')}, al.id, ${track}`,
    added: 's.added_at DESC, s.id DESC',
    popular:
      '(SELECT COALESCE(SUM(w.play_count), 0) FROM watch_state w WHERE w.item_id = s.id) DESC, ' +
      `${sortKey('s')}, s.id`,
  };
  const chosen =
    by[f.sort ?? ''] ?? (f.albumId ? track : `${sortKey('s')}, s.id`);
  return (await page(db, q, f, order(f, 's', chosen), (r) => {
    const codec = text(r.codec);
    return {
      id: String(r.id),
      libraryId: String(r.library_id),
      albumId: String(r.parent_id),
      albumTitle: String(r.album_title),
      albumArtistId: String(r.album_artist_id),
      artistId: String(r.performer_id),
      artistName: String(r.artist_name),
      title: String(r.parsed_title),
      ...(r.disc_number !== null && {discNumber: Number(r.disc_number)}),
      ...(r.track_number !== null && {trackNumber: Number(r.track_number)}),
      ...(r.duration_ms !== null && {durationMs: Number(r.duration_ms)}),
      ...(r.year !== null && {year: Number(r.year)}),
      ...(codec && {codec}),
      lossless: lossless(codec ?? ''),
      ...(Number(r.unavailable) === 1 && {unavailable: true}),
      ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
    };
  })) as {items: Song[]; nextOffset?: number};
}

/** The overview and genres the server adds to artists and albums, set on each. */
async function extras(db: Db, items: (Artist | Album)[]) {
  if (!items.length) return;
  const ids = JSON.stringify(items.map((i) => i.id));
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const r of await db.all(
    `SELECT ${uuid('item_id')} AS id, overview, status, external_id FROM item_shown ` +
      "WHERE item_id IN (SELECT unhex(value, '-') FROM json_each(?))",
    [ids],
  )) {
    const item = byId.get(String(r.id));
    if (!item) continue;
    const overview = text(r.overview);
    if (overview) item.overview = overview;
    const mbid = text(r.external_id);
    if (r.status === 'matched' && mbid) item.musicBrainzId = mbid;
  }
  for (const r of await db.all(
    `SELECT ${uuid('ig.item_id')} AS item_id, ${uuid('g.id')} AS id, g.name, g.tmdb_id FROM genre g ` +
      'JOIN item_genre_shown ig ON ig.genre_id = g.id ' +
      "WHERE ig.item_id IN (SELECT unhex(value, '-') FROM json_each(?)) ORDER BY g.name",
    [ids],
  ))
    byId.get(String(r.item_id))?.genres.push({
      id: String(r.id),
      name: String(r.name),
      ...(r.tmdb_id !== null && {tmdbId: Number(r.tmdb_id)}),
    });
}
