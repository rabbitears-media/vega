// What a title's, season's, person's and collection's pages show: read from
// the replica as the server decides it for the profile, with editions, the
// related titles and a collection's place asked of the server. A server out
// of reach leaves those out and is no error to the viewer.
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {title as itemTitle} from '@rabbit-ears/core/data';
import {formatParts, join, language, resolution} from '@rabbit-ears/core/format';
import {getProgress} from '@rabbit-ears/core/progress';
import {mbps, resolutionLabel} from '@rabbit-ears/core/quality';
import {uuid, type Db} from '../sync/db';
import {ReplicaEmpty, type Replica} from '../sync/replica';
import {inView} from './in-view';
import {ITEM_FILE} from './item-file';
import {AUDIENCES, known} from './known';
import {
  defaultEdition,
  isFavorite,
  patchStates,
  readWatchStates,
  runtimeOf,
  type WatchState,
} from './watch';

export type Item = Schemas['Item'];
export type Edition = Schemas['Edition'];
export type Credit = Schemas['Credit'];
export type Collection = Schemas['Collection'];
export type Person = Schemas['Person'];
export type Related = Schemas['ItemRelated'];
export type Track = Schemas['Track'];
export type Verdict = Schemas['Verdict'];
export type Snapshot = Schemas['CapabilitySnapshot'];

/** A media file as the details page describes it: its tracks and what the file itself says. */
export interface Media {
  tracks: Track[];
  bitrate?: number;
  sizeBytes?: number;
}

// The profile, bound once and named by number in every query here.
const ME = "unhex(?1, '-')";
const opens = (item: string) => inView('profile_item_open', ME, item);
const browses = (item: string) => inView('profile_item', ME, item);
/** Whether the server shows remote metadata, which collections and TMDB's people need. */
const USE_REMOTE = `(SELECT NOT (COALESCE(s.metadata_source, 'local') = 'local'
  AND COALESCE(s.metadata_mode, 'only') = 'only') FROM (SELECT 1) LEFT JOIN server_info s ON s.id = 1)`;
/** The credits the server's metadata settings show. */
const CREDITS = 'credit c JOIN shown_credit sc ON sc.credit_id = c.id';

const art = (column: string) =>
  `(SELECT ${column} FROM profile_art WHERE account_id = ${ME} AND item_id = i.id)`;

/** Movies, shows, seasons and episodes as listItems answers them, over `item i`, its art bound to the profile at ?1. */
const ITEM_SQL = `
  SELECT ${art('poster_url')} AS poster_url, ${art('backdrop_url')} AS backdrop_url,
    ${uuid('i.id')} AS id, ${uuid('i.library_id')} AS library_id, ${uuid(
  'i.parent_id',
)} AS parent_id,
    i.kind, i.parsed_title, i.sort_title, i.parsed_year, i.season_number, i.episode_number, i.added_at,
    i.audience, i.shown_audience, m.item_id IS NOT NULL AS described, m.provider, m.provider_id, m.status,
    m.title, m.overview, m.release_date, m.runtime_minutes, m.content_rating, m.poster_path,
    m.backdrop_path, ${uuid('sh.id')} AS show_id,
    COALESCE(NULLIF(sm.title, ''), sh.parsed_title) AS show_title,
    (SELECT COUNT(*) > 0 AND COUNT(*) = COUNT(uf.missing_at) FROM ${ITEM_FILE} ux
      JOIN media_file uf ON uf.id = ux.media_file_id WHERE ux.item_id = i.id) AS unavailable
  FROM item i LEFT JOIN shown_metadata m ON m.item_id = i.id
    LEFT JOIN item sp ON sp.id = i.parent_id AND i.kind = 'episode'
    LEFT JOIN item sh ON sh.id = CASE i.kind WHEN 'season' THEN i.parent_id WHEN 'episode' THEN sp.parent_id END
    LEFT JOIN shown_metadata sm ON sm.item_id = sh.id
  WHERE i.kind IN ('movie', 'show', 'season', 'episode')`;

const SORT_TITLE = (alias: string) => `CASE WHEN ${alias}.kind IN ('movie', 'show')
  THEN COALESCE(${alias}.sort_title, (SELECT st.title FROM shown_metadata st WHERE st.item_id = ${alias}.id),
    ${alias}.parsed_title) ELSE ${alias}.parsed_title END`;

/** collection.Order: by release date, a bare year before full dates of that year, undated last, then sort title. */
const RELEASED = `COALESCE((SELECT md.release_date FROM shown_metadata md WHERE md.item_id = item.id),
  CAST(item.parsed_year AS TEXT))`;
const COLLECTION_ORDER = `${RELEASED} IS NULL, ${RELEASED}, ${SORT_TITLE(
  'item',
)} COLLATE NOCASE, item.id`;

const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
const iso = (ms: unknown) => new Date(Number(ms)).toISOString();

/** An image path as the server shows it to all but an admin: TMDB's whole, a stored one by its file name. */
const shown = (path?: string) => (path && !path.startsWith('/') ? path.split('/').pop() : path);

function toItem(r: Record<string, unknown>, genres: Schemas['Genre'][]): Item {
  const added = iso(r.added_at);
  const item: Item = {
    id: String(r.id),
    libraryId: String(r.library_id),
    kind: r.kind as Item['kind'],
    parsedTitle: String(r.parsed_title),
    addedAt: added,
    createdAt: added,
    modifiedAt: added,
    genres,
    ...(r.parent_id !== null && {parentId: String(r.parent_id)}),
    ...(r.show_id !== null && {showId: String(r.show_id)}),
    ...(r.show_title !== null && {showTitle: String(r.show_title)}),
    ...(r.parsed_year !== null && {parsedYear: Number(r.parsed_year)}),
    ...(r.season_number !== null && {seasonNumber: Number(r.season_number)}),
    ...(r.episode_number !== null && {episodeNumber: Number(r.episode_number)}),
    ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
    ...(r.backdrop_url !== null && {backdropUrl: String(r.backdrop_url)}),
    ...(r.sort_title !== null && {sortTitle: String(r.sort_title)}),
    ...(known(AUDIENCES, r.audience) && {audience: known(AUDIENCES, r.audience)}),
    ...(known(AUDIENCES, r.shown_audience) && {
      shownAudience: known(AUDIENCES, r.shown_audience),
    }),
    ...(Number(r.unavailable) === 1 && {unavailable: true}),
  };
  if (Number(r.described) === 1)
    item.metadata = {
      provider: text(r.provider) as 'tmdb',
      status: (r.status as 'matched' | 'unmatched') ?? 'unmatched',
      providerId: num(r.provider_id),
      title: text(r.title),
      overview: text(r.overview),
      releaseDate: text(r.release_date),
      runtimeMinutes: num(r.runtime_minutes),
      contentRating: text(r.content_rating),
      posterPath: shown(text(r.poster_path)),
      backdropPath: shown(text(r.backdrop_path)),
    };
  return item;
}

/** The catalog items `condition` keeps over `item i`, with the genres and the art the profile is shown. */
export async function readItems(
  db: Db,
  profileId: string,
  condition: string,
  args: (string | number)[] = [],
): Promise<Item[]> {
  const rows = await db.all(`${ITEM_SQL} AND ${condition}`, [profileId, ...args]);
  const genres = new Map<string, Schemas['Genre'][]>();
  if (rows.length) {
    const found = await db.all(
      `SELECT ${uuid('ig.item_id')} AS item_id, ${uuid('g.id')} AS id, g.name, g.tmdb_id
       FROM genre g JOIN shown_genre ig ON ig.genre_id = g.id
       WHERE ig.item_id IN (SELECT unhex(value, '-') FROM json_each(?1)) ORDER BY g.name`,
      [JSON.stringify(rows.map((r) => String(r.id)))],
    );
    for (const g of found) {
      const list = genres.get(String(g.item_id)) ?? [];
      list.push({
        id: String(g.id),
        name: String(g.name),
        ...(g.tmdb_id !== null && {tmdbId: Number(g.tmdb_id)}),
      });
      genres.set(String(g.item_id), list);
    }
  }
  return rows.map((r) => toItem(r, genres.get(String(r.id)) ?? []));
}

const IDS = `i.id IN (SELECT unhex(value, '-') FROM json_each(?2))`;

/** The items ids name, in that order, each once. */
export async function itemsByIds(db: Db, profileId: string, ids: string[]): Promise<Item[]> {
  const found = new Map(
    (await readItems(db, profileId, IDS, [JSON.stringify(ids)])).map((i) => [i.id, i]),
  );
  return ids.flatMap((id) => (found.has(id) ? [found.get(id)!] : []));
}

/** Seasons and episodes by number, specials (season 0) last. */
export const numberOrder = (a: Item, b: Item) => {
  const key = (i: Item) =>
    i.kind === 'season' && i.seasonNumber === 0 ? Infinity : i.seasonNumber ?? 0;
  if (a.kind === 'episode' && b.kind === 'episode' && a.seasonNumber !== b.seasonNumber)
    return (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0);
  return (
    key(a) - key(b) ||
    (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0) ||
    itemTitle(a).localeCompare(itemTitle(b))
  );
};

/** `Season 2`; a season without a number (Specials) keeps its own name. */
export const seasonTitle = (s: Item) =>
  s.seasonNumber && s.seasonNumber > 0 ? `Season ${s.seasonNumber}` : itemTitle(s);

/** The episode's title, or undefined when it is only the code the server gives an untitled episode (S01E05). */
export function episodeTitle(e: Item): string | undefined {
  const t = itemTitle(e);
  const m = /^\s*s\s*(\d+)\s*e\s*(\d+)\s*$/i.exec(t);
  return m && Number(m[1]) === (e.seasonNumber ?? 0) && Number(m[2]) === (e.episodeNumber ?? 0)
    ? undefined
    : t;
}

export const episodeCode = (e: Item) => `S${e.seasonNumber ?? 0} E${e.episodeNumber ?? 0}`;

export const year = (i: Item) =>
  i.parsedYear ??
  (i.metadata?.releaseDate ? Number(i.metadata.releaseDate.slice(0, 4)) || undefined : undefined);

export interface Credits {
  cast: Credit[];
  crew: Credit[];
}

async function readCredits(db: Db, profileId: string, id: string): Promise<Credits> {
  const credits: Credits = {cast: [], crew: []};
  const [seen] = await db.all(
    `SELECT 1 AS x FROM item i WHERE i.id = unhex(?2, '-') AND ${opens('i.id')}`,
    [profileId, id],
  );
  if (!seen) return credits;
  const rows = await db.all(
    `SELECT ${uuid('c.person_id')} AS person_id, p.name, p.profile_path, p.headshot_url, c.kind,
       c.character, c.job, c.department
     FROM ${CREDITS} JOIN person p ON p.id = c.person_id
     WHERE c.item_id = unhex(?1, '-') ORDER BY c.kind, c.position`,
    [id],
  );
  for (const r of rows) {
    const credit: Credit = {
      personId: String(r.person_id),
      name: String(r.name),
      profilePath: text(r.profile_path),
      headshotUrl: text(r.headshot_url),
      character: text(r.character),
      job: text(r.job),
      department: text(r.department),
    };
    (r.kind === 'cast' ? credits.cast : credits.crew).push(credit);
  }
  return credits;
}

const toCollection = (r: Record<string, unknown>): Collection => ({
  id: String(r.id),
  name: String(r.name),
  tmdbId: Number(r.tmdb_id),
  movieCount: Number(r.movie_count ?? 0),
  unwatchedCount: Number(r.unwatched_count ?? 0),
  inProgress: Number(r.in_progress ?? 0) === 1,
  ...(text(r.overview) && {overview: String(r.overview)}),
  ...(r.poster_url !== null && r.poster_url !== undefined && {posterUrl: String(r.poster_url)}),
  ...(r.backdrop_url !== null &&
    r.backdrop_url !== undefined && {backdropUrl: String(r.backdrop_url)}),
  createdAt: iso(r.created_at),
  modifiedAt: iso(r.modified_at),
});

const cArt = (column: string) =>
  `(SELECT ${column} FROM profile_collection_art WHERE account_id = ${ME} AND collection_id = c.id)`;

/**
 * The collections the profile browses that hold two or more movies while
 * metadata comes from TMDB, as listCollections answers; `only` keeps one,
 * `holding` those holding that movie.
 */
async function readCollections(
  db: Db,
  profileId: string,
  only?: string,
  holding?: string,
): Promise<Collection[]> {
  const browsed = browses('cm.item_id');
  const seen = `(SELECT COUNT(*) FROM collection_movie cm WHERE cm.collection_id = c.id AND ${browsed})`;
  const rows = await db.all(
    `SELECT ${uuid('c.id')} AS id, c.tmdb_id, c.name, c.overview, c.created_at, c.modified_at,
       ${seen} AS movie_count,
       (SELECT COUNT(*) FROM collection_movie cm WHERE cm.collection_id = c.id AND ${browsed}
         AND NOT EXISTS (SELECT 1 FROM watch_state w WHERE w.account_id = ${ME} AND w.item_id = cm.item_id
           AND w.watched)) AS unwatched_count,
       EXISTS (SELECT 1 FROM collection_movie cm JOIN watch_state w ON w.item_id = cm.item_id
         AND w.account_id = ${ME} WHERE cm.collection_id = c.id AND ${browsed}
         AND w.position_ms > 0) AS in_progress,
       ${cArt('poster_url')} AS poster_url, ${cArt('backdrop_url')} AS backdrop_url
     FROM collection c, (SELECT browse_mode AS mode FROM profile_audience WHERE account_id = ${ME}) a
     WHERE ${USE_REMOTE}
       AND (SELECT COUNT(*) FROM collection_movie n WHERE n.collection_id = c.id) >= 2
       AND (a.mode = 0 OR ${seen} > 0)
       AND (?2 IS NULL OR c.id = unhex(?2, '-'))
       AND (?3 IS NULL OR EXISTS (SELECT 1 FROM collection_movie x WHERE x.collection_id = c.id
             AND x.item_id = unhex(?3, '-'))
         AND EXISTS (SELECT 1 FROM profile_item_open o JOIN item om ON om.id = o.item_id
           WHERE o.account_id = ${ME} AND o.item_id = unhex(?3, '-') AND om.kind = 'movie'))
     ORDER BY c.name COLLATE NOCASE, c.id`,
    [profileId, only ?? null, holding ?? null],
  );
  return rows.map(toCollection);
}

/** The Movies tab's Collections view, by name; none before the first snapshot. */
export function listCollections(replica: Replica, profileId: string): Promise<Collection[]> {
  return replica
    .read((db) => readCollections(db, profileId))
    .catch((e) => {
      if (e instanceof ReplicaEmpty) return [];
      throw e;
    });
}

const CHANNELS: Record<number, string> = {1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1'};

/** "English · 5.1"; a track with no language shows only its sound. */
export function audioLabel(t: Track): string {
  const sound = t.channels ? CHANNELS[t.channels] ?? `${t.channels} ch` : t.codec.toUpperCase();
  return /^(und)?([-_]|$)/i.test(t.language ?? '') ? sound : `${language(t.language)} · ${sound}`;
}

/** The tracks of a media file, in stream order. */
async function readTracks(db: Db, mediaFileId: string): Promise<Track[]> {
  const rows = await db.all(
    `SELECT ${uuid(
      'id',
    )} AS id, stream_index, kind, codec, profile, language, title, is_default, is_forced,
       width, height, hdr_format, channels, channel_layout FROM track WHERE media_file_id = unhex(?1, '-') ORDER BY stream_index`,
    [mediaFileId],
  );
  return rows.map(
    (r) =>
      ({
        id: String(r.id),
        streamIndex: Number(r.stream_index),
        kind: r.kind,
        codec: String(r.codec ?? ''),
        isDefault: Number(r.is_default) === 1,
        forced: Number(r.is_forced) === 1,
        ...(text(r.profile) && {profile: String(r.profile)}),
        ...(text(r.language) && {language: String(r.language)}),
        ...(text(r.title) && {title: String(r.title)}),
        ...(r.width !== null && {width: Number(r.width)}),
        ...(r.height !== null && {height: Number(r.height)}),
        ...(r.channels !== null && {channels: Number(r.channels)}),
        ...(text(r.channel_layout) && {channelLayout: String(r.channel_layout)}),
        ...(text(r.hdr_format) && {hdrFormat: String(r.hdr_format)}),
      } as unknown as Track),
  );
}

async function readMedia(db: Db, mediaFileId: string): Promise<Media> {
  const [file] = await db.all(
    "SELECT size_bytes, bitrate FROM media_file WHERE id = unhex(?1, '-')",
    [mediaFileId],
  );
  return {
    tracks: await readTracks(db, mediaFileId),
    ...(file && {sizeBytes: Number(file.size_bytes)}),
    ...(file && file.bitrate !== null && {bitrate: Number(file.bitrate)}),
  };
}

/** `4K HDR10 · HEVC · 38 Mb/s`: what the Video row says of a file; none without a video track. */
export function videoLine(m: Media): string | undefined {
  const video = m.tracks.find((t) => t.kind === 'video');
  if (!video) return undefined;
  const hdr = formatParts([video]).find((p) => p.icon === 'sun')?.text;
  return join(
    [resolutionLabel(video.width ?? 0, video.height ?? 0), hdr].filter(Boolean).join(' '),
    video.codec.toUpperCase(),
    m.bitrate && mbps(m.bitrate),
  );
}

/** Decimal units to one place: `110.6 MB`. */
export function fileSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  for (; n >= 1000 && i < units.length - 1; i++) n /= 1000;
  return i === 0 ? `${bytes} B` : `${n.toFixed(1)} ${units[i]}`;
}

/** The item's largest file, which Play uses when its editions are not known. */
async function firstFile(db: Db, itemId: string): Promise<string | undefined> {
  const [row] = await db.all(
    `SELECT ${uuid('f.id')} AS id FROM ${ITEM_FILE} x JOIN media_file f ON f.id = x.media_file_id
     WHERE x.item_id = unhex(?1, '-') ORDER BY f.size_bytes DESC, f.id LIMIT 1`,
    [itemId],
  );
  return row ? String(row.id) : undefined;
}

/** A show's seasons and every episode under them in viewing order, or a season's episodes as both; none for other kinds. */
export async function readContents(
  db: Db,
  profileId: string,
  item: Item,
): Promise<{children: Item[]; episodes: Item[]}> {
  const seen = opens('i.id');
  if (item.kind !== 'show' && item.kind !== 'season') return {children: [], episodes: []};
  const children = (
    await readItems(db, profileId, `i.parent_id = unhex(?2, '-') AND ${seen}`, [item.id])
  ).sort(numberOrder);
  if (item.kind === 'season')
    return {children, episodes: children.filter((c) => c.kind === 'episode')};
  const all = await readItems(
    db,
    profileId,
    `i.kind = 'episode' AND i.parent_id IN (SELECT id FROM item WHERE parent_id = unhex(?2, '-')) AND ${seen}`,
    [item.id],
  );
  // Season by season, so specials come last.
  return {
    children,
    episodes: children.flatMap((s) => all.filter((e) => e.parentId === s.id).sort(numberOrder)),
  };
}

export interface DetailOptions {
  api: Api;
  replica: Replica;
  profileId: string;
  itemId: string;
  /** What this device decodes and shows, for the verdict on how play would go; without it there is none. */
  snapshot?: () => Promise<Snapshot>;
}

/**
 * One title's page. The replica's reads arrive first and show at once; the
 * editions and the related titles follow from the server.
 */
export class DetailModel {
  loaded = false;
  item: Item | undefined;
  /** A season's or episode's parents, for the eyebrow. */
  show: Item | undefined;
  season: Item | undefined;
  /** A show's seasons; a season's episodes. */
  children: Item[] = [];
  /** Every episode under a show or season, in viewing order. */
  episodes: Item[] = [];
  states = new Map<string, WatchState>();
  credits: Credits = {cast: [], crew: []};
  /** The collections holding a movie. */
  collections: Collection[] = [];
  favorite = false;
  /** The item's editions, default first; empty until the server answers. */
  editions: Edition[] = [];
  related: Related | undefined;
  /** How play would go on this device; undefined until the server says. */
  verdict: Verdict | undefined;
  /** The files Play may use, by media file id: each edition's first copy, else the item's first file. */
  private media = new Map<string, Media>();
  private fileOf = new Map<string, string>();
  private listeners = new Set<() => void>();
  private asked = false;

  constructor(private o: DetailOptions) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** An edition's first copy, or the item's first file where editions are not known. */
  mediaOf(editionId?: string): Media {
    const copy = this.editions.find((e) => e.id === editionId)?.copies[0]?.mediaFileId;
    return this.media.get(copy ?? this.fileOf.get(this.o.itemId) ?? '') ?? {tracks: []};
  }

  tracksOf(editionId?: string): Track[] {
    return this.mediaOf(editionId).tracks;
  }

  /** Reads the replica, then asks the server once for the editions and related titles. */
  async load(): Promise<void> {
    await this.read();
    if (!this.item) return;
    this.set();
    if (this.asked) return;
    this.asked = true;
    await this.ask();
  }

  /** Reads the replica again, as after its watch states or favorites change. */
  async reload(): Promise<void> {
    await this.read();
    this.set();
  }

  /** Reads the star again, and nothing else, as after the profile's favorites change. */
  async readFavorite(): Promise<void> {
    const {replica, profileId, itemId} = this.o;
    this.favorite = await isFavorite(replica, profileId, itemId);
    this.set();
  }

  /** Whether the page shows the watch state of id: its own, its seasons' and its episodes'. */
  shows(id: string): boolean {
    return (
      id === this.o.itemId ||
      this.episodes.some((e) => e.id === id) ||
      this.children.some((c) => c.id === id)
    );
  }

  /** Reads the watch states of those of ids the page shows again, and no others; every one when ids is undefined. */
  async patchWatch(ids: string[] | undefined): Promise<void> {
    if (!ids) return this.reload();
    const mine = ids.filter((id) => this.shows(id));
    if (!mine.length) return;
    this.states = await patchStates(this.o.replica, this.o.profileId, this.states, mine);
    this.set();
  }

  private set() {
    this.loaded = true;
    this.listeners.forEach((l) => l());
  }

  private async read() {
    const {replica, profileId, itemId} = this.o;
    try {
      const got = await replica.read(async (db) => {
        const [item] = await itemsByIds(db, profileId, [itemId]);
        if (!item) return undefined;
        const out = {
          item,
          show: undefined as Item | undefined,
          season: undefined as Item | undefined,
          children: [] as Item[],
          episodes: [] as Item[],
          credits: {cast: [], crew: []} as Credits,
          collections: [] as Collection[],
          file: undefined as string | undefined,
          media: undefined as Media | undefined,
        };
        if (item.kind === 'show' || item.kind === 'season')
          Object.assign(out, await readContents(db, profileId, item));
        if (item.kind === 'season')
          [out.show] = item.parentId ? await itemsByIds(db, profileId, [item.parentId]) : [];
        else if (item.kind === 'episode') {
          [out.season] = item.parentId ? await itemsByIds(db, profileId, [item.parentId]) : [];
          [out.show] = item.showId ? await itemsByIds(db, profileId, [item.showId]) : [];
        }
        out.credits = await readCredits(db, profileId, itemId);
        if (item.kind === 'movie')
          out.collections = await readCollections(db, profileId, undefined, itemId);
        if (item.kind === 'movie' || item.kind === 'episode') {
          out.file = await firstFile(db, itemId);
          if (out.file) out.media = await readMedia(db, out.file);
        }
        return out;
      });
      if (!got) {
        this.item = undefined;
        return;
      }
      Object.assign(this, {
        item: got.item,
        show: got.show,
        season: got.season,
        children: got.children,
        episodes: got.episodes,
        credits: got.credits,
        collections: got.collections,
      });
      if (got.file && got.media) {
        this.fileOf.set(itemId, got.file);
        this.media.set(got.file, got.media);
      }
      const ids = [itemId, ...got.episodes.map((e) => e.id), ...got.children.map((c) => c.id)];
      this.states = await readWatchStates(replica, profileId, ids);
      this.favorite = await isFavorite(replica, profileId, itemId);
    } catch (e) {
      if (!(e instanceof ReplicaEmpty)) throw e;
    }
  }

  private async ask() {
    const {api, itemId, replica} = this.o;
    const kind = this.item?.kind;
    if (kind !== 'movie' && kind !== 'episode') return;
    const [item, related] = await Promise.allSettled([
      ok(api.GET('/items/{itemId}', {params: {path: {itemId}}})),
      ok(api.GET('/items/{itemId}/related', {params: {path: {itemId}}})),
    ]);
    if (item.status === 'fulfilled') this.editions = item.value.editions ?? [];
    if (related.status === 'fulfilled') this.related = related.value;
    const copy = this.editions.find((e) => e.isDefault)?.copies[0]?.mediaFileId;
    const files = this.editions.flatMap((e) => e.copies.slice(0, 1).map((c) => c.mediaFileId));
    for (const id of new Set(copy ? [copy, ...files] : files))
      if (!this.media.has(id))
        this.media.set(
          id,
          await replica.read((db) => readMedia(db, id)).catch(() => ({tracks: []})),
        );
    this.set();
    await this.judge();
  }

  /** The server's verdict on playing this title on this device, which the details page names; none out of reach. */
  private async judge() {
    const {api, itemId, snapshot} = this.o;
    if (!snapshot) return;
    try {
      const {verdict} = await ok(
        api.POST('/items/{itemId}/playability', {
          params: {path: {itemId}},
          body: await snapshot(),
        }),
      );
      this.verdict = verdict;
      this.set();
    } catch {
      // Without a verdict the Video row names the file alone.
    }
  }
}

/** A person and the titles crediting them that the profile browses, by title. */
export async function readPerson(
  replica: Replica,
  profileId: string,
  personId: string,
): Promise<{person: Person; items: Item[]} | undefined> {
  return replica
    .read(async (db) => {
      // As the server's person.seen: an adult meets whom TMDB names, anyone those credited on what they browse.
      const [row] = await db.all(
        `SELECT ${uuid(
          'p.id',
        )} AS id, p.name, p.tmdb_id, p.profile_path, p.headshot_url FROM person p
           JOIN profile_audience a ON a.account_id = ${ME}
         WHERE p.id = unhex(?2, '-') AND (a.browse_mode = 0 AND (p.tmdb_id IS NULL OR ${USE_REMOTE})
           OR EXISTS (SELECT 1 FROM ${CREDITS} JOIN profile_item v ON v.item_id = c.item_id
             AND v.account_id = a.account_id WHERE c.person_id = p.id))`,
        [profileId, personId],
      );
      if (!row) return undefined;
      const items = await readItems(
        db,
        profileId,
        `EXISTS (SELECT 1 FROM ${CREDITS} WHERE c.item_id = i.id AND c.person_id = unhex(?2, '-'))
         AND ${browses('i.id')} ORDER BY ${SORT_TITLE(
          'i',
        )} COLLATE NOCASE, i.season_number, i.episode_number, i.id`,
        [personId],
      );
      return {
        person: {
          id: String(row.id),
          name: String(row.name),
          ...(row.tmdb_id !== null && {tmdbId: Number(row.tmdb_id)}),
          ...(text(row.profile_path) && {profilePath: String(row.profile_path)}),
          ...(text(row.headshot_url) && {headshotUrl: String(row.headshot_url)}),
        },
        items,
      };
    })
    .catch((e) => {
      if (e instanceof ReplicaEmpty) return undefined;
      throw e;
    });
}

export interface CollectionPage {
  collection: Collection;
  movies: Item[];
}

/** A collection and its movies the profile browses, in release order, as listCollectionMovies answers. */
export async function readCollection(
  replica: Replica,
  profileId: string,
  collectionId: string,
): Promise<CollectionPage | undefined> {
  return replica
    .read(async (db) => {
      const [collection] = await readCollections(db, profileId, collectionId);
      if (!collection) return undefined;
      const rows = await db.all(
        `SELECT ${uuid('item.id')} AS id FROM collection_movie cm JOIN item ON item.id = cm.item_id
         WHERE cm.collection_id = unhex(?2, '-') AND ${browses('item.id')}
         ORDER BY ${COLLECTION_ORDER}`,
        [profileId, collectionId],
      );
      return {
        collection,
        movies: await itemsByIds(
          db,
          profileId,
          rows.map((r) => String(r.id)),
        ),
      };
    })
    .catch((e) => {
      if (e instanceof ReplicaEmpty) return undefined;
      throw e;
    });
}

/** The profile's place in a collection, which only the server keeps; undefined for none or out of reach. */
export async function collectionPlace(
  api: Api,
  profileId: string,
  collectionId: string,
): Promise<Schemas['CollectionProgress'] | undefined> {
  return getProgress({api, profile: {id: profileId}}, {kind: 'collection', id: collectionId}).catch(
    () => undefined,
  ) as Promise<Schemas['CollectionProgress'] | undefined>;
}

export type PlaylistKind = Schemas['PlaylistKind'];

/** The playlist kind a title goes in. */
export const playlistKind = (kind: Item['kind'] | 'collection'): PlaylistKind =>
  kind === 'movie' || kind === 'collection' ? 'movies' : 'tv';

/**
 * A title's editions that have files, as getItem answers them: the default
 * first, then by name, each with its copies, the tallest picture first. An
 * untagged cut is "Standard", or "N-minute cut" while several have files.
 */
export async function readEditions(db: Db, itemId: string): Promise<Edition[]> {
  const cuts = await db.all(
    `SELECT ${uuid('e.id')} AS id, COALESCE(e.tag, '') AS tag, ${runtimeOf('e.id')} AS runtime_ms,
       e.id = ${defaultEdition("unhex(?1, '-')")} AS is_default
     FROM edition e WHERE e.item_id = unhex(?1, '-')
       AND EXISTS (SELECT 1 FROM edition_file ef WHERE ef.edition_id = e.id)
     ORDER BY e.id`,
    [itemId],
  );
  const untagged = cuts.filter((c) => !c.tag).length;
  const editions: Edition[] = [];
  for (const c of cuts) {
    const runtimeMs = num(c.runtime_ms);
    const copies = await db.all(
      `SELECT ${uuid('f.id')} AS id, t.width, t.height, f.missing_at IS NOT NULL AS missing
       FROM edition_file ef JOIN media_file f ON f.id = ef.media_file_id
         LEFT JOIN track t ON t.id = (SELECT v.id FROM track v
           WHERE v.media_file_id = f.id AND v.kind = 'video' ORDER BY v.stream_index LIMIT 1)
       WHERE ef.edition_id = unhex(?1, '-')
       ORDER BY COALESCE(t.height, 0) DESC, COALESCE(t.width, 0) DESC, f.size_bytes DESC, f.id`,
      [String(c.id)],
    );
    editions.push({
      id: String(c.id),
      name: c.tag
        ? String(c.tag)
        : untagged > 1 && runtimeMs !== undefined
        ? `${Math.floor((runtimeMs + 30000) / 60000)}-minute cut`
        : 'Standard',
      isDefault: Number(c.is_default) === 1,
      ...(runtimeMs !== undefined && {runtimeMs}),
      copies: copies.map((f) => {
        const width = num(f.width);
        const height = num(f.height);
        return {
          mediaFileId: String(f.id),
          ...((width || height) && {quality: resolution(width ?? 0, height ?? 0)}),
          ...(width !== undefined && {width}),
          ...(height !== undefined && {height}),
          ...(Number(f.missing) === 1 && {unavailable: true}),
        };
      }),
    });
  }
  return editions
    .map((e, i) => ({e, i}))
    .sort(
      (a, b) =>
        Number(b.e.isDefault) - Number(a.e.isDefault) ||
        a.e.name.toLowerCase().localeCompare(b.e.name.toLowerCase()) ||
        a.i - b.i,
    )
    .map(({e}) => e);
}
