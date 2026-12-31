// Playlists and occasions as the profile sees them: read from the replica
// through the profile's views, so what a kid, or an adult hiding kids'
// content, may not browse never shows. A playlist's edits and its place are
// queued actions that change the replica at once.
import {API_BASE, type Schemas} from '@rabbit-ears/core';
import {hms, join, minutes, plural, runtime as runtimeText} from '@rabbit-ears/core/format';
import {season, startOfDay} from '@rabbit-ears/core/occasion-dates';
import {count} from '@rabbit-ears/core/playlists';
import {containerStep, titleStep, type WatchStep} from '@rabbit-ears/core/watched';
import {ID, uuid, type Db} from '../sync/db';
import type {ActionQueue} from '../sync/queue';
import type {Replica} from '../sync/replica';
import {COLLECTION_ORDER, readEditions} from './detail';
import {inView} from './in-view';
import {titleLine, yearOf} from './library';
import {ENTRY_KINDS, PLAYLIST_KINDS, known} from './known';
import {playOrder} from './play-order';
import {stepRuntime} from './watch';
import {videoDuration} from './youtube';

export type PlaylistKind = Schemas['PlaylistKind'];
export type EntryKind = Schemas['PlaylistEntryKind'];

/** The profile bound once for a whole statement; refer to it as `(SELECT id FROM me)`. */
export const WITH_ME = "WITH me AS (SELECT unhex(?, '-') AS id)";
const ME = '(SELECT id FROM me)';
/** Whether the item in `column` is one the profile may browse. */
export const seen = (column: string) => inView('profile_item', ME, column);

/** Sorts titles as the server's listings do. */
const NAME = "COALESCE(NULLIF(m.title, ''), i.parsed_title)";

export interface PlaylistSummary {
  id: string;
  name: string;
  kind: PlaylistKind;
  access: Schemas['PlaylistAccess'];
  /** Shared with others, or by someone else. */
  shared: boolean;
  smart: boolean;
  ownerName?: string;
  itemCount: number;
  durationMs: number;
  /** The poster of the first entry the profile may see. */
  posterUrl?: string;
  /** The custom image the owner set. */
  imageUrl?: string;
  /** How much of its play order the profile may browse is watched; none for music. */
  step?: WatchStep;
}

/** `3 movies · 6h 10m`; an empty total reads `0m`. */
export const summary = (p: Pick<PlaylistSummary, 'kind' | 'itemCount' | 'durationMs'>) =>
  `${count(p)} · ${minutes(p.durationMs) || '0m'}`;

/**
 * Playlists the profile owns or that reach it, by name, of one kind or any.
 * Counts cover only the play order's rows the profile may browse.
 */
export async function readPlaylists(
  replica: Replica,
  profileId: string,
  kind?: PlaylistKind,
  playlistId?: string,
): Promise<PlaylistSummary[]> {
  const rows = await replica.read((db) =>
    db.all(
      `${WITH_ME}
       SELECT ${uuid('p.id')} AS id, p.name, p.kind,
         CASE WHEN p.owner_id = ${ME} THEN 'owner'
           WHEN (SELECT MAX(ra.access = 'write') FROM playlist_reach ra
                 WHERE ra.playlist_id = p.id AND ra.account_id = ${ME})
             AND (SELECT kind FROM account WHERE id = ${ME}) <> 'kid' THEN 'write'
           ELSE 'read' END AS access,
         EXISTS (SELECT 1 FROM playlist_share s WHERE s.playlist_id = p.id)
           OR EXISTS (SELECT 1 FROM playlist_household_share s WHERE s.playlist_id = p.id) AS any_share,
         EXISTS (SELECT 1 FROM smart_list l WHERE l.playlist_id = p.id) AS smart,
         (SELECT json_array(COUNT(*), COALESCE(SUM(r.runtime_ms), 0), COALESCE(SUM(w.watched), 0),
             COALESCE(MAX(w.position_ms > 0), 0))
           FROM ${playOrder('p.id')} r
           LEFT JOIN watch_state w ON w.account_id = ${ME} AND w.item_id = r.item_id
           WHERE ${seen('r.item_id')}) AS totals,
         (SELECT a.poster_url FROM profile_art a WHERE a.account_id = ${ME} AND a.item_id =
           (SELECT t FROM (SELECT f.rank, f.id,
              COALESCE(CASE WHEN ${seen('f.item_id')} THEN f.item_id END,
                (SELECT item.id FROM collection_movie cm JOIN item ON item.id = cm.item_id
                  WHERE cm.collection_id = f.collection_id AND ${seen('item.id')}
                  ORDER BY ${COLLECTION_ORDER} LIMIT 1)) AS t
            FROM playlist_entry f WHERE f.playlist_id = p.id) WHERE t IS NOT NULL ORDER BY rank, id LIMIT 1)
         ) AS poster_url,
         (SELECT ${uuid('c.id')} FROM cover c WHERE c.playlist_id = p.id AND (c.item_id IS NULL
            OR EXISTS (SELECT 1 FROM playlist_entry ce WHERE ce.playlist_id = p.id AND ce.item_id = c.item_id)
              AND ${seen('c.item_id')})) AS cover_id,
         (SELECT o.name FROM account_card o WHERE o.id = p.owner_id) AS owner_name
       FROM playlist p
       WHERE (? IS NULL OR p.id = unhex(?, '-'))
         AND (p.owner_id = ${ME} OR p.id IN (SELECT playlist_id FROM profile_playlist WHERE account_id = ${ME}))
         AND (? IS NULL OR p.kind = ?)
       ORDER BY p.name COLLATE NOCASE, p.id`,
      [profileId, playlistId ?? null, playlistId ?? null, kind ?? null, kind ?? null],
    ),
  );
  // A playlist of a kind a newer server adds is one this build can't show or play.
  return rows.flatMap((r): PlaylistSummary[] => {
    const listKind = known(PLAYLIST_KINDS, r.kind);
    if (!listKind) return [];
    const owned = r.access === 'owner';
    const [total, ms, watched, started] = JSON.parse(String(r.totals)) as number[];
    return [
      {
        id: String(r.id),
        name: String(r.name),
        kind: listKind,
        access: r.access as Schemas['PlaylistAccess'],
        shared: !owned || Number(r.any_share) === 1,
        smart: Number(r.smart) === 1,
        ...(!owned && r.owner_name !== null && {ownerName: String(r.owner_name)}),
        itemCount: total,
        durationMs: ms,
        ...(r.kind !== 'music' && {
          step: containerStep({total, watched, started: started === 1}),
        }),
        ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
        ...(r.cover_id !== null && {
          imageUrl: `${API_BASE}/profiles/${profileId}/playlists/${r.id}/image?v=${r.cover_id}`,
        }),
      },
    ];
  });
}

/** Whether readPlaylists would list any playlist of kind: one the profile owns or that reaches it. */
export async function hasPlaylists(
  replica: Replica,
  profileId: string,
  kind: PlaylistKind,
): Promise<boolean> {
  const [row] = await replica.read((db) =>
    db.all(
      `${WITH_ME}
       SELECT EXISTS (SELECT 1 FROM playlist p WHERE p.kind = ? AND (p.owner_id = ${ME}
         OR p.id IN (SELECT playlist_id FROM profile_playlist WHERE account_id = ${ME}))) AS found`,
      [profileId, kind],
    ),
  );
  return Number(row?.found) === 1;
}

export async function readPlaylist(
  replica: Replica,
  profileId: string,
  playlistId: string,
): Promise<PlaylistSummary | undefined> {
  return (await readPlaylists(replica, profileId, undefined, playlistId))[0];
}

/** Shared by playlist entries, play-order rows and station programs: a title's own line. */
export const TITLE_COLUMNS = `
  ${NAME} AS title, i.parsed_year AS year, substr(m.release_date, 1, 4) AS released,
  m.runtime_minutes AS runtime_minutes, i.season_number AS season, i.episode_number AS episode,
  i.kind AS kind, i.parsed_title AS parsed,
  (SELECT COALESCE(NULLIF(sm.title, ''), s.parsed_title) FROM item s
     LEFT JOIN shown_metadata sm ON sm.item_id = s.id
     WHERE i.kind IN ('season', 'episode')
       AND s.id = CASE WHEN i.kind = 'season' THEN i.parent_id
                       ELSE COALESCE((SELECT p.parent_id FROM item p WHERE p.id = i.parent_id AND p.kind = 'season'), i.parent_id) END
  ) AS show_title,
  (SELECT COALESCE(pa.parsed_title, ar.parsed_title) FROM item al JOIN item ar ON ar.id = al.parent_id
     LEFT JOIN item pa ON pa.id = i.artist_id WHERE al.id = i.parent_id AND i.kind = 'song') AS artist_name,
  (SELECT al.parsed_title FROM item al JOIN item ar ON ar.id = al.parent_id
     WHERE al.id = i.parent_id AND i.kind = 'song') AS album_title,
  (SELECT ar.parsed_title FROM item ar WHERE ar.id = i.parent_id AND i.kind = 'album') AS album_artist,
  (SELECT p.parsed_title FROM item p WHERE p.id = i.parent_id AND i.kind = 'video') AS channel_title`;

/** What the titles read for a row of a list: its title and its subline. */
export interface TitleFields {
  title: string;
  detail: string;
}

const rowTitle = (r: Record<string, unknown>): string => {
  const title = String(r.title ?? '');
  return r.kind === 'episode' && r.show_title
    ? `${r.show_title} · S${r.season ?? 0} E${r.episode ?? 0}`
    : title;
};

const runtimeOf = (ms: number | null | undefined, min: unknown) =>
  ms ? hms(ms) : min ? runtimeText(Number(min)) : undefined;

/** An entry's subline: what it stands for, by kind. */
function detailOf(kind: EntryKind, r: Record<string, unknown>, n: number, ms: number): string {
  const year = yearOf(r.year, r.released);
  switch (kind) {
    case 'movie':
      return join(runtimeOf(ms, r.runtime_minutes), year);
    case 'show':
      return join(runtimeOf(undefined, r.runtime_minutes), plural(Number(r.seasons), 'season'));
    case 'season':
      return join(
        runtimeOf(undefined, r.runtime_minutes ?? r.show_minutes),
        plural(n, 'episode'),
        year,
      );
    case 'episode':
      return join(runtimeOf(ms, r.runtime_minutes), r.show_title as string);
    case 'artist':
      return plural(n, 'song');
    case 'album':
      return join(r.album_artist as string, plural(n, 'song'));
    case 'song':
      return join(r.artist_name as string, r.album_title as string);
    case 'collection':
      return plural(n, 'movie');
    case 'video':
      return join(runtimeOf(ms, undefined), r.channel_title as string);
    case 'channel':
      return plural(n, 'video');
  }
}

export interface EntryRow extends TitleFields {
  /** The playlist entry, which a remove or a move names. */
  id: string;
  position: number;
  kind: EntryKind;
  itemId?: string;
  collectionId?: string;
  editionId?: string;
  /** Rows of the play order it stands for. */
  itemCount: number;
  durationMs: number;
  /** The poster to draw. */
  posterUrl?: string;
  /** How much is watched; none for music. */
  step?: WatchStep;
  /** How far through a movie or episode the profile is, 0 to 1. */
  progress?: number;
}

/** The page Select opens for an entry; a song has none, and plays instead. */
export function entryRoute(
  entry: Pick<EntryRow, 'kind' | 'itemId' | 'collectionId'>,
): {name: string; params: {id: string}} | undefined {
  switch (entry.kind) {
    case 'song':
      return undefined;
    case 'collection':
      return {name: 'collection', params: {id: entry.collectionId!}};
    case 'movie':
    case 'show':
    case 'episode':
      return {name: 'detail', params: {id: entry.itemId!}};
    default:
      return {name: entry.kind, params: {id: entry.itemId!}};
  }
}

const MUSIC: EntryKind[] = ['song', 'album', 'artist'];
const TITLES: EntryKind[] = ['movie', 'episode', 'video'];

/**
 * The playlist's entries top to bottom. A kid, or an adult hiding kids'
 * content, gets only those that stand for a play-order row they may see.
 */
export async function readEntries(
  replica: Replica,
  profileId: string,
  playlistId: string,
): Promise<EntryRow[]> {
  return replica.read(async (db) => {
    const totals = new Map(
      (
        await db.all(
          `${WITH_ME}
           SELECT ${uuid(
             'r.entry_id',
           )} AS entry, COUNT(*) AS n, COALESCE(SUM(r.runtime_ms), 0) AS ms,
             COALESCE(SUM(w.watched), 0) AS watched, COALESCE(MAX(w.position_ms > 0), 0) AS started,
             COALESCE(MAX(w.position_ms), 0) AS furthest, MAX(${stepRuntime(
               'w',
               'r.item_id',
             )}) AS runtime
           FROM ${playOrder("unhex(?, '-')")} r
           LEFT JOIN watch_state w ON w.account_id = ${ME} AND w.item_id = r.item_id
           WHERE ${seen('r.item_id')}
           GROUP BY r.entry_id`,
          [profileId, playlistId],
        )
      ).map((r) => [String(r.entry), r]),
    );
    const [audience] = await db.all(
      `SELECT browse_mode FROM profile_audience WHERE account_id = ${ID}`,
      [profileId],
    );
    const narrowed = Number(audience?.browse_mode ?? 0) !== 0;
    const rows = await db.all(
      `${WITH_ME}
       SELECT ${uuid('e.id')} AS id, ${uuid('e.item_id')} AS item_id,
         ${uuid('e.collection_id')} AS collection_id, ${uuid('e.edition_id')} AS edition_id,
         ROW_NUMBER() OVER (ORDER BY e.rank, e.id) - 1 AS position,
         ${TITLE_COLUMNS},
         (SELECT a.poster_url FROM profile_art a WHERE a.account_id = ${ME} AND a.item_id = e.item_id) AS poster_url,
         (SELECT c.poster_url FROM profile_collection_art c
            WHERE c.account_id = ${ME} AND c.collection_id = e.collection_id) AS collection_poster,
         (SELECT c.name FROM collection c WHERE c.id = e.collection_id) AS collection_name,
         (SELECT COUNT(*) FROM item s WHERE i.kind = 'show' AND s.parent_id = i.id AND s.kind = 'season'
            AND s.season_number IS NOT 0 AND ${seen('s.id')}) AS seasons,
         (SELECT sm.runtime_minutes FROM shown_metadata sm WHERE i.kind = 'season' AND sm.item_id = i.parent_id)
           AS show_minutes,
         CASE WHEN i.kind = 'video' THEN ${videoDuration('e.item_id')} END AS video_ms,
         (SELECT w.position_ms FROM watch_state w WHERE w.account_id = ${ME} AND w.item_id = e.item_id
            AND (e.edition_id IS NULL OR w.edition_id = e.edition_id)) AS position_ms
       FROM playlist_entry e
       LEFT JOIN item i ON i.id = e.item_id
       LEFT JOIN shown_metadata m ON m.item_id = i.id
       WHERE e.playlist_id = unhex(?, '-')
       ORDER BY e.rank, e.id`,
      [profileId, playlistId],
    );
    const editionNames = new Map<string, string>();
    for (const r of rows)
      if (r.edition_id !== null && r.item_id !== null) {
        // As the server's editionName: none while the title has fewer than two editions with files.
        const editions = await readEditions(db, String(r.item_id));
        const name = editions.length > 1 && editions.find((e) => e.id === r.edition_id)?.name;
        if (name) editionNames.set(String(r.id), name);
      }
    return rows.flatMap((r): EntryRow[] => {
      const total = totals.get(String(r.id));
      if (narrowed && !total) return [];
      const n = Number(total?.n ?? 0);
      const ms = Number(total?.ms ?? 0);
      const collection = r.collection_id !== null;
      // An entry whose title or collection the replica no longer holds is gone with the server's
      // cascade; one of a kind a newer server adds is left out.
      const kind = collection ? 'collection' : known(ENTRY_KINDS, r.kind);
      if (!kind) return [];
      const runtime = Number(r.runtime_minutes ?? 0) * 60000;
      // None where the entry names an edition the place is not in: its play starts that edition at the top.
      const position = Number(r.position_ms ?? 0);
      // As the server's entryStep: a title's own, a container's over its rows, 100 for no row.
      const watched = Number(total?.watched ?? 0);
      const step = MUSIC.includes(kind)
        ? undefined
        : TITLES.includes(kind) && n > 0
        ? titleStep(
            watched > 0,
            Number(total!.furthest),
            total!.runtime === null ? null : Number(total!.runtime),
          )
        : containerStep({total: n, watched, started: Number(total?.started ?? 0) === 1});
      const videoMs = Number(r.video_ms ?? 0);
      const progress =
        (kind === 'movie' || kind === 'episode') && position && runtime
          ? Math.min(1, position / runtime)
          : kind === 'video' && position > 0 && videoMs > 0
          ? Math.min(1, position / videoMs)
          : undefined;
      const edition = editionNames.get(String(r.id));
      return [
        {
          id: String(r.id),
          position: Number(r.position),
          kind,
          ...(r.item_id !== null && {itemId: String(r.item_id)}),
          ...(collection && {collectionId: String(r.collection_id)}),
          ...(r.edition_id !== null && {editionId: String(r.edition_id)}),
          title: collection
            ? String(r.collection_name ?? '')
            : join(String(r.title ?? ''), edition),
          detail: detailOf(kind, r, n, ms),
          itemCount: n,
          durationMs: ms,
          ...((r.poster_url ?? r.collection_poster) !== null && {
            posterUrl: String(r.poster_url ?? r.collection_poster),
          }),
          ...(step !== undefined && {step}),
          ...(progress !== undefined && {progress}),
        },
      ];
    });
  });
}

export interface PlayRow extends TitleFields {
  entryId: string;
  itemId: string;
  kind: EntryKind;
  editionId?: string;
  durationMs?: number;
}

/** What playing the playlist plays to the profile, in order. */
export async function readPlayOrder(
  replica: Replica,
  profileId: string,
  playlistId: string,
): Promise<PlayRow[]> {
  const rows = await replica.read((db) =>
    db.all(
      `${WITH_ME}
       SELECT ${uuid('r.entry_id')} AS entry_id, ${uuid('r.item_id')} AS item_id,
         ${uuid('r.edition_id')} AS edition_id, r.runtime_ms AS runtime_ms, ${TITLE_COLUMNS}
       FROM ${playOrder("unhex(?, '-')")} r
       JOIN item i ON i.id = r.item_id
       LEFT JOIN shown_metadata m ON m.item_id = i.id
       WHERE ${seen('r.item_id')}
       ORDER BY r.seq`,
      [profileId, playlistId],
    ),
  );
  // A title of a kind a newer server adds is one this build can't play.
  return rows.flatMap((r): PlayRow[] => {
    const kind = known(ENTRY_KINDS, r.kind);
    if (!kind) return [];
    return [
      {
        entryId: String(r.entry_id),
        itemId: String(r.item_id),
        kind,
        ...(r.edition_id !== null && {editionId: String(r.edition_id)}),
        ...(r.runtime_ms !== null && {durationMs: Number(r.runtime_ms)}),
        title: rowTitle(r),
        detail: detailOf(kind, r, 1, Number(r.runtime_ms ?? 0)),
      },
    ];
  });
}

/** The profile's place in a playlist: the current row and what Play does. */
export interface Place {
  status: 'resuming' | 'next' | 'complete';
  /** The current row of the play order, from 0; `count` when complete. */
  index: number;
  count: number;
  itemId?: string;
  /** Being played and not finished: Play reads Resume and the menu offers the place's actions. */
  resumes: boolean;
}

/**
 * The replica's anchor, current until the server says otherwise: its row
 * while that row still holds its item, else the item's first row, else the
 * rows from its place on; resuming while that item has a position. Undefined
 * when the profile has no place.
 */
export async function readPlace(
  replica: Replica,
  profileId: string,
  playlistId: string,
  items: string[],
): Promise<Place | undefined> {
  const stored = await replica.read(async (db) => {
    const [row] = await db.all(
      `SELECT seq, ${uuid('item_id')} AS item_id FROM playlist_progress
       WHERE account_id = ${ID} AND playlist_id = ${ID}`,
      [profileId, playlistId],
    );
    if (!row) return undefined;
    const seq = Number(row.seq);
    const item = row.item_id === null ? undefined : String(row.item_id);
    const index =
      item && items[seq] === item
        ? seq
        : item && items.includes(item)
        ? items.indexOf(item)
        : Math.min(seq, items.length);
    if (index >= items.length) return {index, position: 0};
    const [w] = await db.all(
      `SELECT position_ms FROM watch_state WHERE account_id = ${ID} AND item_id = ${ID}`,
      [profileId, items[index]],
    );
    return {index, position: Number(w?.position_ms ?? 0)};
  });
  if (!stored) return undefined;
  const {index} = stored;
  if (index >= items.length)
    return {status: 'complete', index: items.length, count: items.length, resumes: false};
  return {
    status: stored.position > 0 ? 'resuming' : 'next',
    index,
    count: items.length,
    itemId: items[index],
    resumes: true,
  };
}

/** Play's label and the row it starts, from the place or the first row. */
export function playFrom(place: Place | undefined, titles: string[]) {
  const resume = place?.resumes === true && titles.length > 0;
  const index = place?.resumes ? Math.min(place.index, Math.max(0, titles.length - 1)) : 0;
  return {
    label: resume ? 'Resume' : 'Play',
    index,
    span:
      titles[index] === undefined
        ? undefined
        : `${index + 1} of ${titles.length} · ${titles[index]}`,
  };
}

// Writes. Each is the API call it makes, queued, with the change it makes to the replica.

/** A UUIDv7 as the server makes ids: a millisecond clock, then random bits. */
export function newId(now = Date.now(), random: () => number = Math.random): string {
  const hex = (n: number) =>
    Array.from({length: n}, () => Math.floor(random() * 16).toString(16)).join('');
  const t = now.toString(16).padStart(12, '0');
  return `${t.slice(0, 8)}-${t.slice(8)}-7${hex(3)}-${'89ab'[Math.floor(random() * 4)]}${hex(
    3,
  )}-${hex(12)}`;
}

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const HEADS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const headLength = (head: string) => {
  const i = HEADS.indexOf(head);
  if (i < 0) throw new Error(`Not a rank: ${head}`);
  return i < 26 ? 26 - i + 1 : i - 26 + 2;
};

/** The midpoint of fractions a (maybe empty) and b (maybe undefined), neither ending in a zero digit. */
function midpoint(a: string, b: string | undefined): string {
  if (b !== undefined) {
    let n = 0;
    while (n < b.length && (a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? DIGITS.indexOf(a[0]) : 0;
  const db = b !== undefined ? DIGITS.indexOf(b[0]) : DIGITS.length;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b !== undefined && b.length > 1) return b[0];
  return DIGITS[da] + midpoint(a.slice(1), undefined);
}

function increment(integer: string): string | undefined {
  const digits = integer.slice(1).split('');
  let carry = true;
  for (let i = digits.length - 1; carry && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i]) + 1;
    if (d === DIGITS.length) digits[i] = '0';
    else {
      digits[i] = DIGITS[d];
      carry = false;
    }
  }
  if (!carry) return integer[0] + digits.join('');
  if (integer[0] === 'Z') return 'a0';
  if (integer[0] === 'z') return undefined;
  const head = HEADS[HEADS.indexOf(integer[0]) + 1];
  if (head > 'a') digits.push('0');
  else digits.pop();
  return head + digits.join('');
}

function decrement(integer: string): string | undefined {
  const digits = integer.slice(1).split('');
  let borrow = true;
  for (let i = digits.length - 1; borrow && i >= 0; i--) {
    const d = DIGITS.indexOf(digits[i]) - 1;
    if (d === -1) digits[i] = DIGITS[DIGITS.length - 1];
    else {
      digits[i] = DIGITS[d];
      borrow = false;
    }
  }
  if (!borrow) return integer[0] + digits.join('');
  if (integer[0] === 'a') return 'Zz';
  if (integer[0] === 'A') return undefined;
  const head = HEADS[HEADS.indexOf(integer[0]) - 1];
  if (head < 'Z') digits.push(DIGITS[DIGITS.length - 1]);
  else digits.pop();
  return head + digits.join('');
}

/** A rank between a and b (each maybe undefined for an end), as rocicorp/fractional-indexing makes it. */
export function rankBetween(a: string | undefined, b: string | undefined): string {
  const integerOf = (k: string) => k.slice(0, headLength(k[0]));
  if (a === undefined && b === undefined) return 'a0';
  if (a === undefined) {
    const ib = integerOf(b!);
    const fb = b!.slice(ib.length);
    if (ib === 'A' + '0'.repeat(26)) return ib + midpoint('', fb);
    if (ib < b!) return ib;
    const res = decrement(ib);
    if (res === undefined) throw new Error('Out of ranks');
    return res;
  }
  if (b === undefined) {
    const ia = integerOf(a);
    const i = increment(ia);
    return i === undefined ? ia + midpoint(a.slice(ia.length), undefined) : i;
  }
  const ia = integerOf(a);
  const fa = a.slice(ia.length);
  const ib = integerOf(b);
  const fb = b.slice(ib.length);
  if (ia === ib) return ia + midpoint(fa, fb);
  const i = increment(ia);
  if (i === undefined) throw new Error('Out of ranks');
  return i < b ? i : ia + midpoint(fa, undefined);
}

/** A rank for position `at` among the playlist's entries other than `except`; past the end is last. */
async function rankAt(db: Db, playlistId: string, except: string | undefined, at: number) {
  const ranks = (
    await db.all(
      `SELECT rank FROM playlist_entry WHERE playlist_id = ${ID}
       AND (? IS NULL OR id <> ${ID}) ORDER BY rank, id`,
      [playlistId, except ?? null, except ?? playlistId],
    )
  ).map((r) => String(r.rank));
  const i = Math.min(Math.max(0, at), ranks.length);
  const lower = i > 0 ? ranks[i - 1] : undefined;
  return rankBetween(
    lower,
    ranks.slice(i).find((r) => r !== lower),
  );
}

const row = (table: string, ...key: string[]) => ({table, key});

export class PlaylistWrites {
  constructor(private queue: ActionQueue, private replica: Replica, private profileId: string) {}

  /** The new playlist's id; it shows at once and the server keeps the id made here. */
  async create(name: string, kind: PlaylistKind): Promise<string> {
    const playlist = newId();
    const profileId = this.profileId;
    await this.queue.act(
      'createPlaylist',
      profileId,
      [row('playlist', playlist)],
      (api) =>
        api.POST('/profiles/{profileId}/playlists', {
          params: {path: {profileId}},
          body: {id: playlist, name, kind},
        }),
      (db, at) =>
        db.run(
          `INSERT INTO playlist(id, account_id, owner_id, name, kind, station_owned, created_at,
             modified_at, created_by, modified_by)
           VALUES (${ID}, ${ID}, ${ID}, ?, ?, 0, ?, ?, ${ID}, ${ID})`,
          [playlist, profileId, profileId, name, kind, at, at, profileId, profileId],
        ),
    );
    return playlist;
  }

  rename(playlist: PlaylistSummary, name: string) {
    const profileId = this.profileId;
    return this.queue.act(
      'replacePlaylist',
      profileId,
      [row('playlist', playlist.id)],
      (api) =>
        api.PUT('/profiles/{profileId}/playlists/{playlistId}', {
          params: {path: {profileId, playlistId: playlist.id}},
          body: {name, kind: playlist.kind},
        }),
      (db, at) =>
        db.run(
          `UPDATE playlist SET name = ?, modified_at = ?, modified_by = ${ID} WHERE id = ${ID}`,
          [name, at, profileId, playlist.id],
        ),
    );
  }

  /** Refused at once while one of the owner's stations plays it, as the server refuses. */
  delete(playlistId: string) {
    const profileId = this.profileId;
    return this.queue.act(
      'deletePlaylist',
      profileId,
      [row('playlist', playlistId)],
      (api) =>
        api.DELETE('/profiles/{profileId}/playlists/{playlistId}', {
          params: {path: {profileId, playlistId}},
        }),
      async (db) => {
        const [played] = await db.all(
          `SELECT 1 AS played FROM station s JOIN playlist p ON p.id = s.playlist_id
           WHERE p.id = ${ID} AND s.owner_id = p.owner_id`,
          [playlistId],
        );
        if (played)
          throw new Error(
            'A station plays this playlist. Delete the station or give it another playlist first.',
          );
        await db.run(`DELETE FROM playlist WHERE id = ${ID}`, [playlistId]);
      },
    );
  }

  /** Adds a title or a collection at `position`, or last, taking the edition given. */
  async add(
    playlistId: string,
    what: {itemId: string; editionId?: string} | {collectionId: string},
    position?: number,
  ) {
    const profileId = this.profileId;
    const entry = newId();
    const rank = await this.replica.read((db) =>
      rankAt(db, playlistId, undefined, position ?? 1e9),
    );
    const itemId = 'itemId' in what ? what.itemId : undefined;
    const collectionId = 'collectionId' in what ? what.collectionId : undefined;
    const editionId = 'editionId' in what ? what.editionId : undefined;
    await this.queue.act(
      'addPlaylistEntry',
      profileId,
      [row('playlist_entry', entry)],
      (api) =>
        api.POST('/profiles/{profileId}/playlists/{playlistId}/entries', {
          params: {path: {profileId, playlistId}},
          body: {id: entry, itemId, collectionId, editionId, rank},
        }),
      (db, at) =>
        insertEntry(db, entry, playlistId, {itemId, collectionId, editionId, rank}, profileId, at),
    );
    return entry;
  }

  remove(entryId: string, playlistId: string) {
    const profileId = this.profileId;
    return this.queue.act(
      'removePlaylistEntry',
      profileId,
      [row('playlist_entry', entryId)],
      (api) =>
        api.DELETE('/profiles/{profileId}/playlists/{playlistId}/entries/{entryId}', {
          params: {path: {profileId, playlistId, entryId}},
        }),
      (db) => db.run(`DELETE FROM playlist_entry WHERE id = ${ID}`, [entryId]),
    );
  }

  /** Moves the entry to `position`, counted from 0 at the top. */
  async move(
    entry: Pick<EntryRow, 'id' | 'itemId' | 'collectionId'>,
    playlistId: string,
    position: number,
  ) {
    const profileId = this.profileId;
    const rank = await this.replica.read((db) => rankAt(db, playlistId, entry.id, position));
    await this.queue.act(
      'replacePlaylistEntry',
      profileId,
      [row('playlist_entry', entry.id)],
      (api) =>
        api.PUT('/profiles/{profileId}/playlists/{playlistId}/entries/{entryId}', {
          params: {path: {profileId, playlistId, entryId: entry.id}},
          body: {itemId: entry.itemId, collectionId: entry.collectionId, rank},
        }),
      (db, at) =>
        db.run(
          `UPDATE playlist_entry SET rank = ?, modified_at = ?, modified_by = ${ID} WHERE id = ${ID}`,
          [rank, at, profileId, entry.id],
        ),
    );
  }

  /**
   * Moves the place to row `index`, which holds `itemId`: restart begins a
   * new run, skip moves on to `landing`, the next row, or after the last row
   * completes the run. A move over a place that changed later is dropped, as
   * on the server.
   */
  moveTo(
    playlistId: string,
    index: number,
    itemId: string,
    o: {restart?: boolean; skip?: boolean; landing?: {index: number; itemId: string}} = {},
  ) {
    const profileId = this.profileId;
    const [seq, item] = o.skip
      ? [o.landing?.index ?? index + 1, o.landing?.itemId]
      : [index, itemId];
    return this.queue.act(
      'putPlaylistProgress',
      profileId,
      [row('playlist_progress', profileId, playlistId)],
      (api, at) =>
        api.PUT('/profiles/{profileId}/playlists/{playlistId}/progress', {
          params: {path: {profileId, playlistId}},
          body: {
            index,
            itemId,
            restart: o.restart ?? false,
            skip: o.skip ?? false,
            at: new Date(at).toISOString(),
          },
        }),
      async (db, at) => {
        const [stored] = await db.all(
          `SELECT started_at, changed_at FROM playlist_progress
           WHERE account_id = ${ID} AND playlist_id = ${ID}`,
          [profileId, playlistId],
        );
        if (stored && Number(stored.changed_at) > at) return;
        const fresh = o.restart || !stored;
        await db.run(
          `INSERT OR REPLACE INTO playlist_progress
             (account_id, playlist_id, item_id, seq, started_at, changed_at)
           VALUES (${ID}, ${ID}, ${item ? ID : 'NULL'}, ?, ?, ?)`,
          [
            profileId,
            playlistId,
            ...(item ? [item] : []),
            seq,
            fresh ? at : Number(stored.started_at),
            at,
          ],
        );
      },
    );
  }

  clearPlace(playlistId: string) {
    const profileId = this.profileId;
    return this.queue.act(
      'deletePlaylistProgress',
      profileId,
      [row('playlist_progress', profileId, playlistId)],
      (api, at) =>
        api.DELETE('/profiles/{profileId}/playlists/{playlistId}/progress', {
          params: {
            path: {profileId, playlistId},
            query: {at: new Date(at).toISOString()},
          },
        }),
      (db, at) =>
        db.run(
          `DELETE FROM playlist_progress WHERE account_id = ${ID} AND playlist_id = ${ID} AND changed_at <= ?`,
          [profileId, playlistId, at],
        ),
    );
  }
}

async function insertEntry(
  db: Db,
  entry: string,
  playlistId: string,
  e: {itemId?: string; collectionId?: string; editionId?: string; rank: string},
  profileId: string,
  at: number,
) {
  const blob = (v?: string) => (v === undefined ? 'NULL' : ID);
  await db.run(
    `INSERT INTO playlist_entry(id, playlist_id, item_id, collection_id, edition_id, rank, added_at,
       created_at, modified_at, created_by, modified_by)
     VALUES (${ID}, ${ID}, ${blob(e.itemId)}, ${blob(e.collectionId)}, ${blob(
      e.editionId,
    )}, ?, ?, ?, ?, ${ID}, ${ID})`,
    [
      entry,
      playlistId,
      ...[e.itemId, e.collectionId, e.editionId].filter((v): v is string => v !== undefined),
      e.rank,
      at,
      at,
      at,
      profileId,
      profileId,
    ],
  );
}

/** Whether the profile starred the playlist. */
export async function readFavorite(replica: Replica, profileId: string, playlistId: string) {
  const rows = await replica.read((db) =>
    db.all(
      `SELECT 1 AS n FROM favorite_playlist WHERE account_id = ${ID} AND playlist_id = ${ID}`,
      [profileId, playlistId],
    ),
  );
  return rows.length > 0;
}

// Occasions

export interface Occasion {
  id: string;
  name: string;
  /** Three colors for the wash behind the screen; empty keeps the plain ground. */
  colors: string[];
}

/** The occasion, if the replica holds it; `id` is where the screen was opened from. */
export async function readOccasion(replica: Replica, id: string): Promise<Occasion | undefined> {
  const [r] = await replica.read((db) =>
    db.all(`SELECT name, color1, color2, color3 FROM occasion WHERE id = ${ID}`, [id]),
  );
  if (!r) return undefined;
  const colors = [r.color1, r.color2, r.color3].map((c) => String(c ?? ''));
  return {
    id,
    name: String(r.name),
    colors: colors.every((c) => /^#[0-9a-fA-F]{6}$/.test(c)) ? colors : [],
  };
}

export interface OccasionTitle {
  id: string;
  kind: string;
  title: string;
  posterUrl?: string;
  /** What other grids say under its title, as `titleLine`. */
  line: string;
  step: WatchStep;
  progress?: number;
}

/**
 * The movies and shows of the occasion a one-row `o (id)` holds: those it
 * names and those of its keywords, less those it excludes.
 */
export const OCCASION_MEMBERS = `SELECT om.id FROM o CROSS JOIN item om
  WHERE om.id IN (SELECT oa.item_id FROM occasion_item oa WHERE oa.occasion_id = o.id
      UNION SELECT ik.item_id FROM occasion_keyword ok
        JOIN shown_keyword ik ON ik.keyword_id = ok.keyword_id WHERE ok.occasion_id = o.id)
    AND +om.kind IN ('movie','show')
    AND om.id NOT IN (SELECT ox.item_id FROM occasion_exclusion ox WHERE ox.occasion_id = o.id)`;

/** Every title the profile may browse in the occasion, by title, a page from `offset`. */
export async function readOccasionTitles(
  replica: Replica,
  profileId: string,
  occasionId: string,
  limit: number,
  offset: number,
): Promise<OccasionTitle[]> {
  const rows = await replica.read((db) =>
    db.all(
      `${WITH_ME}, o AS (SELECT id FROM occasion WHERE id = unhex(?, '-'))
       SELECT ${uuid('i.id')} AS id, i.kind, ${NAME} AS title,
         (SELECT a.poster_url FROM profile_art a WHERE a.account_id = ${ME} AND a.item_id = i.id) AS poster_url,
         w.watched AS watched, w.position_ms AS position_ms, m.runtime_minutes AS runtime_minutes,
         i.parsed_year, m.release_date,
         (SELECT COUNT(*) FROM item s WHERE i.kind = 'show' AND s.parent_id = i.id AND s.kind = 'season'
            AND s.season_number IS NOT 0 AND ${seen('s.id')}) AS seasons,
         ${stepRuntime('w', 'i.id')} AS duration_ms,
         (SELECT json_array(COUNT(*), COALESCE(SUM(ew.watched), 0), COALESCE(MAX(ew.position_ms > 0), 0))
            FROM item es JOIN item e ON e.parent_id = es.id
            LEFT JOIN watch_state ew ON ew.account_id = ${ME} AND ew.item_id = e.id
            WHERE i.kind = 'show' AND es.parent_id = i.id AND +e.kind = 'episode'
              AND ${seen('e.id')}
         ) AS episodes
       FROM item i
       LEFT JOIN shown_metadata m ON m.item_id = i.id
       LEFT JOIN watch_state w ON w.account_id = ${ME} AND w.item_id = i.id
       WHERE i.id IN (${OCCASION_MEMBERS}) AND ${seen('i.id')}
       ORDER BY COALESCE(NULLIF(i.sort_title, ''), ${NAME}) COLLATE NOCASE, i.id
       LIMIT ? OFFSET ?`,
      [profileId, occasionId, limit, offset],
    ),
  );
  return rows.map((r) => {
    const runtime = Number(r.runtime_minutes ?? 0) * 60000;
    const position = Number(r.position_ms ?? 0);
    const watched = Number(r.watched ?? 0) === 1;
    const [total, watchedEpisodes, started] = JSON.parse(String(r.episodes)) as number[];
    return {
      id: String(r.id),
      kind: String(r.kind),
      title: String(r.title ?? ''),
      ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
      line: titleLine(
        String(r.kind),
        r.runtime_minutes === null ? undefined : Number(r.runtime_minutes),
        yearOf(r.parsed_year, r.release_date),
        Number(r.seasons),
      ),
      // A show's over the episodes the profile may see, a movie's its own.
      step:
        r.kind === 'show'
          ? containerStep({total, watched: watchedEpisodes, started: started === 1})
          : titleStep(watched, position, r.duration_ms === null ? null : Number(r.duration_ms)),
      ...(position && runtime && {progress: Math.min(1, position / runtime)}),
    };
  });
}

/** An occasion in season holding a title, with its other titles, as a shelf of the title's page. */
export interface OccasionShelf {
  id: string;
  name: string;
  titles: OccasionTitle[];
}

const SHELF = 20;
const DAY_MS = 86400000;

/**
 * Each occasion in season on today's date holding itemId, which the profile may browse,
 * nearest its anchor first, then by name, with its first titles but itemId; one left with
 * none is left out.
 */
export async function readOccasionShelves(
  replica: Replica,
  profileId: string,
  itemId: string,
  today = new Date(),
): Promise<OccasionShelf[]> {
  const rows = await replica.read((db) =>
    db.all(
      `${WITH_ME}, x AS (SELECT unhex(?, '-') AS id)
       SELECT ${uuid('o.id')} AS id, o.name, o.holiday, o.month, o.day, o.days_before, o.days_after,
         (SELECT json_group_array(h.day) FROM holiday_date h WHERE h.key = o.holiday) AS dates
       FROM occasion o CROSS JOIN x
       WHERE (x.id IN (SELECT oa.item_id FROM occasion_item oa WHERE oa.occasion_id = o.id)
           OR x.id IN (SELECT ik.item_id FROM occasion_keyword ok
             JOIN shown_keyword ik ON ik.keyword_id = ok.keyword_id WHERE ok.occasion_id = o.id))
         AND x.id NOT IN (SELECT ox.item_id FROM occasion_exclusion ox WHERE ox.occasion_id = o.id)
         AND ${seen('x.id')}
       ORDER BY o.name, o.id`,
      [profileId, itemId],
    ),
  );
  const start = startOfDay(today).getTime();
  const near = rows.flatMap((r) => {
    // A holiday's anchors are its dates; another's, its month and day.
    const {window, inSeason} = season(
      {
        ...(r.holiday !== null
          ? {dates: JSON.parse(String(r.dates)) as string[]}
          : {month: Number(r.month), day: Number(r.day)}),
        daysBefore: Number(r.days_before),
        daysAfter: Number(r.days_after),
      },
      today,
    );
    if (!inSeason || !window) return [];
    return [
      {
        id: String(r.id),
        name: String(r.name),
        days: Math.round(Math.abs(window.anchor.getTime() - start) / DAY_MS),
      },
    ];
  });
  const shelves: OccasionShelf[] = [];
  for (const o of near.sort((a, b) => a.days - b.days)) {
    const titles = (await readOccasionTitles(replica, profileId, o.id, SHELF + 1, 0))
      .filter((t) => t.id !== itemId)
      .slice(0, SHELF);
    if (titles.length) shelves.push({id: o.id, name: o.name, titles});
  }
  return shelves;
}
