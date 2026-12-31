// The music catalog as the active profile may hear it, read from the replica
// the way the server's Artists, Albums and Songs listings answer, and the
// stars the profile puts on it.
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {ID, id, uuid, type Db, type Row, type Value} from '../sync/db';
import type {Replica} from '../sync/replica';
import {inView} from './in-view';
import {ITEM_FILE} from './item-file';

export type Artist = Schemas['MusicArtist'];
export type Album = Schemas['MusicAlbum'];
export type Song = Schemas['MusicSong'];
export type Genre = Schemas['Genre'];
export type AlbumSort = Schemas['MusicAlbumSort'];
export type SongSort = Schemas['MusicSongSort'];

export interface Page<T> {
  items: T[];
  nextOffset?: number;
  /** How many the whole listing holds, counted with its first page alone. */
  total?: number;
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

/** The condition that keeps only songs `s` that are not explicit, when clean. */
const cleanOnly = (clean: boolean) => (clean ? ' AND s.explicit = 0' : '');

/** The albums of artist `a`, when clean only those with a song that is not explicit. */
const artistAlbums = (a: string, clean: boolean) =>
  `(SELECT COUNT(*) FROM item al WHERE al.parent_id = ${a}.id AND al.kind = 'album'` +
  (clean
    ? ' AND EXISTS (SELECT 1 FROM item vs WHERE vs.parent_id = al.id AND vs.explicit = 0)'
    : '') +
  ')';

/** The songs on artist `a`'s albums and those it performs on others', each once. */
function artistSongs(a: string, clean: boolean) {
  const c = cleanOnly(clean);
  return (
    `((SELECT COUNT(*) FROM item al JOIN item s ON s.parent_id = al.id WHERE al.parent_id = ${a}.id ` +
    `AND +s.kind = 'song'${c}) + (SELECT COUNT(*) FROM item s JOIN item al ON al.id = s.parent_id ` +
    `WHERE s.artist_id = ${a}.id AND +s.kind = 'song' AND al.parent_id IS NOT ${a}.id${c}))`
  );
}

const albumSongs = (al: string, clean: boolean) =>
  `(SELECT COUNT(*) FROM item s WHERE s.parent_id = ${al}.id${cleanOnly(clean)})`;

const albumDuration = (al: string, clean: boolean) =>
  `(SELECT COALESCE(SUM(f.duration_ms), 0) FROM item s JOIN ${ITEM_FILE} x ON x.item_id = s.id ` +
  `JOIN media_file f ON f.id = x.media_file_id WHERE s.parent_id = ${al}.id${cleanOnly(clean)})`;

/** Whether album `al` has songs and each has a lossless audio track. */
const albumLossless = (al: string) =>
  `(EXISTS (SELECT 1 FROM item s WHERE s.parent_id = ${al}.id) AND NOT EXISTS (SELECT 1 FROM item s ` +
  `WHERE s.parent_id = ${al}.id AND NOT EXISTS (SELECT 1 FROM ${ITEM_FILE} x JOIN track t ON ` +
  "t.media_file_id = x.media_file_id WHERE x.item_id = s.id AND t.kind = 'audio' AND " +
  "(t.codec IN ('flac','alac','wavpack') OR substr(t.codec, 1, 4) = 'pcm_'))))";

/** The clean or full count, by whether profile_audience `k` is a kid's. */
const byMode = (counted: (clean: boolean) => string) =>
  `CASE WHEN k.mode THEN ${counted(true)} ELSE ${counted(false)} END`;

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
  q.add(inView('profile_item', ID, `${alias}.id`), me);
  if (f.genreId)
    q.add(
      ` AND EXISTS (SELECT 1 FROM shown_genre ig WHERE ig.item_id IN (${alias}.id, ${album}.id) AND ig.genre_id = ${ID})`,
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
      return {items, nextOffset, total: f.offset ? undefined : await count(db, albumsFrom(f, me))};
    });
  }

  artists(f: Filter = {}): Promise<Page<Artist>> {
    return this.read(async (db, me) => {
      const {items, nextOffset} = await artists(db, me, f);
      return {items, nextOffset, total: f.offset ? undefined : await count(db, artistsFrom(f, me))};
    });
  }

  songs(f: Filter = {}): Promise<Page<Song>> {
    return this.read(async (db, me) => {
      const {items, nextOffset} = await songs(db, me, f);
      return {items, nextOffset, total: f.offset ? undefined : await count(db, songsFrom(f, me))};
    });
  }

  /** How many the profile hears before any filter, for the count's "of 412". */
  total(tab: 'albums' | 'artists' | 'songs'): Promise<number> {
    return this.read((db, me) =>
      count(
        db,
        (tab === 'albums' ? albumsFrom : tab === 'artists' ? artistsFrom : songsFrom)({}, me),
      ),
    );
  }

  /** The genres the profile hears something of in a music library. */
  genres(): Promise<Genre[]> {
    return this.read(async (db, me) =>
      (
        await db.all(
          `SELECT DISTINCT ${uuid('g.id')} AS id, g.name, g.tmdb_id FROM library l ` +
            'CROSS JOIN item i ON i.library_id = l.id CROSS JOIN shown_genre ig ON ig.item_id = i.id ' +
            "JOIN genre g ON g.id = ig.genre_id WHERE l.kind = 'music' AND " +
            `${inView('profile_item', ID, 'i.id')} ORDER BY g.name`,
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

  /** Every song an artist plays, album by album from the oldest, for Play and Shuffle on Artist. */
  songsByArtist(artistId: string): Promise<Song[]> {
    return this.read(
      async (db, me) => (await songs(db, me, {artistId, sort: 'released', limit: ALL})).items,
    );
  }

  /** A play order's rows the profile hears a song for, and those songs, in its order. */
  async inOrder<R extends {itemId: string}>(rows: R[]): Promise<{rows: R[]; songs: Song[]}> {
    const found = await this.songs({ids: rows.map((r) => r.itemId), limit: ALL});
    const byId = new Map(found.items.map((s) => [s.id, s]));
    const heard = rows.filter((r) => byId.has(r.itemId));
    return {rows: heard, songs: heard.map((r) => byId.get(r.itemId)!)};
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

/** A listing read on a page at a time, keeping what it has read as it reads on. */
export class Pager<T> {
  items: T[] = [];
  total = 0;
  private next: number | undefined = 0;
  private reading: Promise<void> | undefined;
  private epoch = 0;

  constructor(private fetch: (offset: number) => Promise<Page<T>>) {}

  get done() {
    return this.next === undefined;
  }

  /** Reads the next page; asked while a page is read, it waits for that one. */
  loadMore(): Promise<void> {
    this.reading ??= this.readNext().finally(() => (this.reading = undefined));
    return this.reading;
  }

  private async readNext(): Promise<void> {
    if (this.next === undefined) return;
    const epoch = this.epoch;
    const page = await this.fetch(this.next);
    if (epoch !== this.epoch) return; // a refresh replaced the rows while this page was read
    this.items = this.next === 0 ? page.items : [...this.items, ...page.items];
    this.total = page.total ?? this.total;
    this.next = page.nextOffset;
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
    this.epoch++;
  }
}

/**
 * A page of q's columns over joins, for the rows of from sorted by by. The page's ids are sorted
 * and cut first, so the per-row columns are read for its rows alone; the outer WHERE holds only
 * the ids, as any other term leads the planner to drive it from an index over every row.
 */
async function pageOf(
  db: Db,
  q: Sql,
  joins: Sql,
  from: Sql,
  alias: string,
  f: Filter,
  by: [string, Value[]],
  map: (r: Row) => unknown,
): Promise<{items: any[]; nextOffset?: number}> {
  const limit = f.limit ?? 100;
  const offset = f.offset ?? 0;
  q.add(joins.text, ...joins.args)
    .add(`WHERE ${alias}.id IN (SELECT ${alias}.id ${from.text}`, ...from.args)
    .add(` ORDER BY ${by[0]}`, ...by[1])
    .add(' LIMIT ? OFFSET ?)', limit + 1, offset)
    .add(` ORDER BY ${by[0]}`, ...by[1]);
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

const artistJoins = (me: string) =>
  new Sql().add(`FROM item a JOIN profile_audience k ON k.account_id = ${ID} `, me);

function artistsFrom(f: Filter, me: string): Sql {
  const q = artistJoins(me).add("WHERE a.kind = 'artist' AND ");
  common(q, f, me, 'a', 'a');
  return q;
}

const albumJoins = (me: string) =>
  new Sql().add(
    'FROM item al JOIN item ar ON ar.id = al.parent_id ' +
      `JOIN profile_audience k ON k.account_id = ${ID} `,
    me,
  );

function albumsFrom(f: Filter, me: string): Sql {
  const q = albumJoins(me).add("WHERE al.kind = 'album' ");
  if (f.artistId) q.add(`AND al.parent_id = ${ID} `, f.artistId);
  q.add('AND ');
  common(q, f, me, 'al', 'al');
  return q;
}

const songJoins = () =>
  new Sql().add(
    'FROM item s JOIN item al ON al.id = s.parent_id ' +
      'JOIN item ar ON ar.id = al.parent_id LEFT JOIN item pa ON pa.id = s.artist_id ',
  );

function songsFrom(f: Filter, me: string): Sql {
  // An artist's songs seek its albums' and its own by index, and listed songs
  // their ids; the unary + keeps the planner off the kind index, which reads
  // every song.
  const q = songJoins().add(`WHERE ${f.artistId || f.ids ? '+' : ''}s.kind = 'song' `);
  if (f.artistId)
    q.add(
      `AND (s.parent_id IN (SELECT id FROM item WHERE parent_id = ${ID}) OR s.artist_id = ${ID}) `,
      f.artistId,
      f.artistId,
    );
  if (f.albumId) q.add(`AND s.parent_id = ${ID} `, f.albumId);
  q.add('AND ');
  common(q, f, me, 's', 'al');
  return q;
}

async function artists(db: Db, me: string, f: Filter) {
  const q = new Sql().add(
    `SELECT ${uuid('a.id')} AS id, ${uuid(
      'a.library_id',
    )} AS library_id, a.parsed_title, a.sort_title, a.added_at, `,
  );
  art(q, 'a.id', me).add(
    ` AS poster_url, ${byMode((c) => artistAlbums('a', c))} AS album_count, ` +
      `${byMode((c) => artistSongs('a', c))} AS song_count `,
  );
  const by = order(f, 'a', `${sortKey('a')}, a.id`);
  const result = await pageOf(db, q, artistJoins(me), artistsFrom(f, me), 'a', f, by, (r) => ({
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
    `SELECT ${uuid('al.id')} AS id, ${uuid('al.library_id')} AS library_id, ${uuid(
      'al.parent_id',
    )} AS parent_id, ` +
      'al.parsed_title, al.parsed_year, al.added_at, ar.parsed_title AS artist_name, ',
  );
  art(q, 'al.id', me).add(
    ` AS poster_url, ${byMode((c) => albumSongs('al', c))} AS song_count, ` +
      `${byMode((c) => albumDuration('al', c))} AS duration_ms, ${albumLossless(
        'al',
      )} AS lossless `,
  );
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
  const result = await pageOf(db, q, albumJoins(me), albumsFrom(f, me), 'al', f, by, (r) => ({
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

/** With an album and no sort, in disc then track order. "popular" counts the plays of the profiles the active profile sees. */
async function songs(db: Db, me: string, f: Filter) {
  const track = `COALESCE(s.disc_number, 1), s.track_number IS NULL, s.track_number, ${sortKey(
    's',
  )}, s.id`;
  const q = new Sql().add('SELECT ');
  art(q, 's.id', me).add(
    ` AS poster_url, ${uuid('s.id')} AS id, ${uuid('s.library_id')} AS library_id, ` +
      `${uuid(
        's.parent_id',
      )} AS parent_id, s.parsed_title, s.disc_number, s.track_number, al.parsed_title AS album_title, ` +
      `${uuid('al.parent_id')} AS album_artist_id, ${uuid(
        'COALESCE(s.artist_id, al.parent_id)',
      )} AS performer_id, ` +
      'COALESCE(pa.parsed_title, ar.parsed_title) AS artist_name, ' +
      `(SELECT f.duration_ms FROM ${ITEM_FILE} x JOIN media_file f ON f.id = x.media_file_id ` +
      'WHERE x.item_id = s.id ORDER BY f.id LIMIT 1) AS duration_ms, ' +
      'COALESCE(s.parsed_year, al.parsed_year) AS year, ' +
      `(SELECT t.codec FROM ${ITEM_FILE} x JOIN track t ON t.media_file_id = x.media_file_id ` +
      "WHERE x.item_id = s.id AND t.kind = 'audio' ORDER BY x.media_file_id, t.stream_index LIMIT 1) AS codec, " +
      `(SELECT COUNT(*) > 0 AND COUNT(*) = COUNT(uf.missing_at) FROM ${ITEM_FILE} ux ` +
      'JOIN media_file uf ON uf.id = ux.media_file_id WHERE ux.item_id = s.id) AS unavailable ',
  );
  const by: Record<string, string> = {
    title: `${sortKey('s')}, s.id`,
    artist:
      `COALESCE(pa.sort_title, pa.parsed_title, ar.sort_title, ar.parsed_title) COLLATE NOCASE, ` +
      `${sortKey('al')}, al.id, ${track}`,
    album: `${sortKey('al')}, al.id, ${track}`,
    // An album without a year goes after those with one.
    released: `al.parsed_year IS NULL, al.parsed_year, ${sortKey('al')}, al.id, ${track}`,
    added: 's.added_at DESC, s.id DESC',
    popular:
      '(SELECT COALESCE(SUM(w.play_count), 0) FROM watch_state w WHERE w.item_id = s.id) DESC, ' +
      `${sortKey('s')}, s.id`,
  };
  const chosen = by[f.sort ?? ''] ?? (f.albumId ? track : `${sortKey('s')}, s.id`);
  return (await pageOf(db, q, songJoins(), songsFrom(f, me), 's', f, order(f, 's', chosen), (r) => {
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
    `SELECT ${uuid('item_id')} AS id, overview, status, external_id FROM shown_metadata ` +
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
    `SELECT ${uuid('ig.item_id')} AS item_id, ${uuid(
      'g.id',
    )} AS id, g.name, g.tmdb_id FROM genre g ` +
      'JOIN shown_genre ig ON ig.genre_id = g.id ' +
      "WHERE ig.item_id IN (SELECT unhex(value, '-') FROM json_each(?)) ORDER BY g.name",
    [ids],
  ))
    byId.get(String(r.item_id))?.genres.push({
      id: String(r.id),
      name: String(r.name),
      ...(r.tmdb_id !== null && {tmdbId: Number(r.tmdb_id)}),
    });
}
