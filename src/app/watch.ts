// Watched and favorite marks, written to the replica at once and queued for
// the server, as the server's repositories store them: a write over a state
// that changed later than it is dropped. Also what play hands the player, and
// the Up next card's countdown.
import type {Schemas} from '@rabbit-ears/core';
import {titleStep, type WatchStep} from '@rabbit-ears/core/watched';
import {uuid, type Db} from '../sync/db';
import type {ActionQueue, Touched} from '../sync/queue';
import type {Replica} from '../sync/replica';
import {inView} from './in-view';

export type WatchState = Schemas['WatchState'];

/** A write the person should hear the refusal of; its message is theirs to read. */
export class WatchRefusal extends Error {}

/** The most items a batch mark sends in one action. */
const ITEMS_LIMIT = 2000;

// The profile at ?1, bound once and named by number.
const ME = "unhex(?1, '-')";
const seen = (item: string) => inView('profile_item_open', ME, item);

const iso = (ms: number) => new Date(ms).toISOString();
const touch = (table: string, ...key: string[]): Touched => ({table, key});

/** edition.DefaultOf: the first untagged edition with a file on disk, else the first with one; NULL when none has a file. */
export const defaultEdition = (
  item: string,
) => `(SELECT de.id FROM edition de WHERE de.item_id = ${item}
  AND EXISTS (SELECT 1 FROM edition_file def WHERE def.edition_id = de.id)
  ORDER BY NOT EXISTS (SELECT 1 FROM edition_file dp JOIN media_file dpf ON dpf.id = dp.media_file_id
    WHERE dp.edition_id = de.id AND dpf.missing_at IS NULL), de.tag IS NOT NULL, de.id LIMIT 1)`;

/** edition.RuntimeOf: the runtime of the edition whose id is the SQL `edition`, else of its largest file; NULL when unknown. */
export const runtimeOf = (edition: string) => `(SELECT COALESCE(re.runtime_ms,
    (SELECT f.duration_ms FROM edition_file rf JOIN media_file f ON f.id = rf.media_file_id
      WHERE rf.edition_id = re.id ORDER BY f.size_bytes DESC, f.id LIMIT 1))
  FROM edition re WHERE re.id = ${edition})`;

/**
 * The runtime watch_state `w` of title `item` is a share of, as its step
 * counts it: the edition it resumes in, else the title's default; read only
 * while the title is part watched.
 */
export const stepRuntime = (w: string, item: string) =>
  `CASE WHEN ${w}.position_ms > 0 AND NOT ${w}.watched
    THEN ${runtimeOf(`COALESCE(${w}.edition_id, ${defaultEdition(item)})`)} END`;

/** A title's watch step from its state, which the replica's carry; 0 with none. */
export const stepOf = (w?: WatchState): WatchStep =>
  w ? w.watchStep ?? titleStep(w.watched, w.positionMs) : 0;

/** A row of WATCH_COLUMNS as a watch state, with its step. */
export function watchState(r: Record<string, unknown>): WatchState {
  const at = (ms: unknown) => iso(Number(ms));
  const positionMs = Number(r.position_ms);
  const watched = Number(r.watched) === 1;
  return {
    itemId: String(r.item_id),
    positionMs,
    watched,
    watchStep: titleStep(
      watched,
      positionMs,
      r.duration_ms === null || r.duration_ms === undefined ? null : Number(r.duration_ms),
    ),
    playCount: Number(r.play_count ?? 0),
    changedAt: at(r.changed_at),
    ...(r.last_played_at !== null && {lastPlayedAt: at(r.last_played_at)}),
    ...(r.edition_id !== null && {editionId: String(r.edition_id)}),
  };
}

/** The columns of watch_state that watchState reads, over the table unaliased. */
export const WATCH_COLUMNS = `${uuid('item_id')} AS item_id, position_ms, watched, play_count,
  last_played_at, changed_at, ${uuid('edition_id')} AS edition_id,
  ${stepRuntime('watch_state', 'watch_state.item_id')} AS duration_ms`;

/** The profile's watch states of ids, or of everything it has one for when ids is undefined. */
export async function readWatchStates(
  replica: Replica,
  profileId: string,
  ids?: string[],
): Promise<Map<string, WatchState>> {
  const rows = await replica.read((db) =>
    ids
      ? db.all(
          `SELECT ${WATCH_COLUMNS} FROM watch_state WHERE account_id = ${ME} ` +
            `AND item_id IN (SELECT unhex(value, '-') FROM json_each(?2))`,
          [profileId, JSON.stringify(ids)],
        )
      : db.all(`SELECT ${WATCH_COLUMNS} FROM watch_state WHERE account_id = ${ME}`, [profileId]),
  );
  return new Map(rows.map((r) => [String(r.item_id), watchState(r)]));
}

/** held with the watch state of each of ids read again; one with none is dropped. */
export async function patchStates(
  replica: Replica,
  profileId: string,
  held: Map<string, WatchState>,
  ids: string[],
): Promise<Map<string, WatchState>> {
  const fresh = await readWatchStates(replica, profileId, ids);
  const next = new Map(held);
  for (const id of ids) {
    const state = fresh.get(id);
    if (state) next.set(id, state);
    else next.delete(id);
  }
  return next;
}

/** What the toggle sets: watched below step 100, unwatched at 100. */
export const toggled = (step: WatchStep) => step < 100;

/**
 * The movies, episodes and videos ids stand for, each once: a show or season
 * as the episodes the profile may see, a channel as its videos.
 */
async function leaves(db: Db, ids: string[], profileId: string): Promise<string[]> {
  const out: string[] = [];
  for (const id of ids) {
    const [item] = await db.all(
      `SELECT kind FROM item WHERE id = unhex(?2, '-') AND ${seen('item.id')}`,
      [profileId, id],
    );
    if (!item) throw new WatchRefusal('That title is no longer available.');
    if (item.kind === 'movie' || item.kind === 'episode' || item.kind === 'video') out.push(id);
    else if (item.kind === 'channel') {
      const rows = await db.all(
        `SELECT ${uuid('v.id')} AS id FROM item v WHERE v.parent_id = unhex(?2, '-') ` +
          `AND v.kind = 'video' AND ${seen('v.id')} ORDER BY v.id`,
        [profileId, id],
      );
      out.push(...rows.map((r) => String(r.id)));
    } else if (item.kind === 'show' || item.kind === 'season') {
      const parent = item.kind === 'show' ? 's.parent_id' : 'e.parent_id';
      const rows = await db.all(
        `SELECT ${uuid('e.id')} AS id FROM item e JOIN item s ON s.id = e.parent_id ` +
          `WHERE ${parent} = unhex(?2, '-') AND e.kind = 'episode' AND ${seen('e.id')} ` +
          'ORDER BY s.season_number, e.episode_number, e.id',
        [profileId, id],
      );
      out.push(...rows.map((r) => String(r.id)));
    } else throw new WatchRefusal('Only movies, shows, episodes and videos are watched.');
  }
  return [...new Set(out)];
}

/** watchstate.Mark(watched, 0) of each item: the cut kept, a play counted when it becomes watched. */
async function mark(db: Db, profileId: string, items: string[], watched: boolean, at: number) {
  const rows = items.map((i) => [profileId, i, watched ? 1 : 0, at]);
  await db.runEach(
    `UPDATE watch_state SET position_ms = 0, watched = ?3, play_count = play_count + (?3 AND NOT watched),
       last_played_at = ?4, changed_at = ?4
     WHERE account_id = ${ME} AND item_id = unhex(?2, '-') AND changed_at <= ?4`,
    rows,
  );
  await db.runEach(
    `INSERT OR IGNORE INTO watch_state (account_id, item_id, position_ms, watched, play_count,
       last_played_at, changed_at, edition_id)
     VALUES (${ME}, unhex(?2, '-'), 0, ?3, ?3, ?4, ?4, NULL)`,
    rows,
  );
}

/**
 * Marks ids watched or unwatched; a show or season marks each episode of it
 * the profile may see. A lone title is sent as itself, the rest in batches.
 */
export async function setWatched(
  queue: ActionQueue,
  replica: Replica,
  profileId: string,
  ids: string[],
  watched: boolean,
): Promise<void> {
  const targets = await replica.read((db) => leaves(db, ids, profileId));
  if (ids.length === 1 && targets.length === 1 && targets[0] === ids[0]) {
    const [item] = targets;
    await queue.act(
      'putWatchState',
      profileId,
      [touch('watch_state', profileId, item)],
      (api, at) =>
        api.PUT('/profiles/{profileId}/watch-state/{itemId}', {
          params: {path: {profileId, itemId: item}},
          body: {watched, positionMs: 0, at: iso(at)},
        }),
      async (db, at) => {
        const args = [profileId, item, 0, watched ? 1 : 0, at];
        // A mark with no position plays the default edition, as the server stores it.
        await db.run(
          `UPDATE watch_state SET position_ms = ?3, watched = ?4,
             play_count = play_count + (?4 AND NOT watched), last_played_at = ?5, changed_at = ?5,
             edition_id = ${defaultEdition("unhex(?2, '-')")}
           WHERE account_id = ${ME} AND item_id = unhex(?2, '-') AND changed_at <= ?5`,
          args,
        );
        await db.run(
          `INSERT OR IGNORE INTO watch_state (account_id, item_id, position_ms, watched, play_count,
             last_played_at, changed_at, edition_id)
           VALUES (${ME}, unhex(?2, '-'), ?3, ?4, ?4, ?5, ?5, ${defaultEdition("unhex(?2, '-')")})`,
          args,
        );
      },
    );
    return;
  }
  for (let start = 0; start < targets.length; start += ITEMS_LIMIT) {
    const chunk = targets.slice(start, start + ITEMS_LIMIT);
    await queue.act(
      'putWatchStates',
      profileId,
      chunk.map((i) => touch('watch_state', profileId, i)),
      (api, at) =>
        api.PUT('/profiles/{profileId}/watch-state/batch', {
          params: {path: {profileId}},
          body: {itemIds: chunk, watched, at: iso(at)},
        }),
      (db, at) => mark(db, profileId, chunk, watched, at),
    );
  }
}

/** Takes a movie or episode out of progress, keeping whether it was watched, unless its state changed later. */
export function dismiss(queue: ActionQueue, profileId: string, itemId: string): Promise<void> {
  return queue.act(
    'dismissWatchState',
    profileId,
    [touch('watch_state', profileId, itemId)],
    (api, at) =>
      api.DELETE('/profiles/{profileId}/watch-state/{itemId}/position', {
        params: {path: {profileId, itemId}, query: {at: iso(at)}},
      }),
    (db, at) =>
      db.run(
        `UPDATE watch_state SET position_ms = 0, changed_at = ?3
         WHERE account_id = ${ME} AND item_id = unhex(?2, '-') AND position_ms > 0 AND changed_at <= ?3`,
        [profileId, itemId, at],
      ),
  );
}

/** Whether the profile starred id: an item it may open, or a collection or playlist it favorited. */
export async function isFavorite(
  replica: Replica,
  profileId: string,
  id: string,
): Promise<boolean> {
  const [row] = await replica.read((db) =>
    db.all(
      `SELECT EXISTS (SELECT 1 FROM favorite f WHERE f.account_id = ${ME}
           AND f.item_id = unhex(?2, '-') AND ${seen('f.item_id')})
         OR EXISTS (SELECT 1 FROM favorite_playlist WHERE account_id = ${ME}
           AND playlist_id = unhex(?2, '-'))
         OR EXISTS (SELECT 1 FROM favorite_collection WHERE account_id = ${ME}
           AND collection_id = unhex(?2, '-')) AS starred`,
      [profileId, id],
    ),
  );
  return Number(row?.starred) === 1;
}

/** The table a star on id lands in: a playlist's, a collection's, else an item's. */
async function favoriteTable(replica: Replica, id: string) {
  return replica.read(async (db) => {
    const [pl] = await db.all(`SELECT 1 AS x FROM playlist WHERE id = unhex(?1, '-')`, [id]);
    if (pl) return {table: 'favorite_playlist', column: 'playlist_id'};
    const [co] = await db.all(`SELECT 1 AS x FROM collection WHERE id = unhex(?1, '-')`, [id]);
    return co
      ? {table: 'favorite_collection', column: 'collection_id'}
      : {table: 'favorite', column: 'item_id'};
  });
}

/** Stars id, or takes its star away; a star made later than the action stays. */
export async function setFavorite(
  queue: ActionQueue,
  replica: Replica,
  profileId: string,
  id: string,
  on: boolean,
): Promise<void> {
  const {table, column} = await favoriteTable(replica, id);
  const params = {path: {profileId, itemId: id}};
  await queue.act(
    on ? 'putFavorite' : 'deleteFavorite',
    profileId,
    [touch(table, profileId, id)],
    (api, at) =>
      on
        ? api.PUT('/profiles/{profileId}/favorites/{itemId}', {
            params: {...params, query: {at: iso(at)}},
          })
        : api.DELETE('/profiles/{profileId}/favorites/{itemId}', {
            params: {...params, query: {at: iso(at)}},
          }),
    (db, at) =>
      on
        ? db.run(
            `INSERT OR IGNORE INTO ${table} (account_id, ${column}, created_at) VALUES (${ME}, unhex(?2, '-'), ?3)`,
            [profileId, id, at],
          )
        : db.run(
            `DELETE FROM ${table} WHERE account_id = ${ME} AND ${column} = unhex(?2, '-') AND created_at <= ?3`,
            [profileId, id, at],
          ),
  );
}

export type Audience = Schemas['Audience'];

/**
 * Who a movie or show is for, undefined to clear the mark so it goes by its
 * rating; its seasons and episodes follow it through the replica's views.
 */
export function setAudience(
  queue: ActionQueue,
  profileId: string,
  itemId: string,
  audience?: Audience,
): Promise<void> {
  const params = {path: {itemId}};
  return queue.act(
    audience ? 'setAudience' : 'clearAudience',
    profileId,
    [touch('item', itemId)],
    (api) =>
      audience
        ? api.PUT('/items/{itemId}/audience', {params, body: {audience}})
        : api.DELETE('/items/{itemId}/audience', {params}),
    // shown_audience is what the server's projection will say; until then a cleared mark falls back to the rating.
    (db) =>
      db.run(
        `UPDATE item SET audience = ?2, shown_audience = COALESCE(?2,
           (SELECT CASE WHEN s.content_rating IN ('G', 'TV-Y', 'TV-Y7', 'TV-G') THEN 'kids'
              WHEN s.content_rating IN ('PG', 'PG-13', 'TV-PG', 'TV-14') THEN 'everyone'
              ELSE 'adults' END FROM shown_metadata s WHERE s.item_id = item.id))
         WHERE id = unhex(?1, '-')`,
        [itemId, audience ?? null],
      ),
  );
}

/** What the player route is given: every value a string, every part but `id` optional. */
export interface PlayRequest {
  id: string;
  /** Where to resume; 0 starts over, none resumes from the profile's watch state. */
  positionMs?: number;
  /** The edition to play; none plays the default, or the saved position's own. */
  editionId?: string;
  audioTrackId?: string;
  /** A playlist played on from its play-order row `index`. */
  playlistId?: string;
  /** A collection played on through its movies, from its row `index`. */
  collectionId?: string;
  index?: number;
  /** A Shuffle's order, whose first is `id`. */
  run?: string[];
  /** The Watch Together it plays in. */
  together?: string;
  /** Played from Search: nothing follows it, neither Next nor Up next. */
  alone?: boolean;
}

/**
 * The player's route, the one shape every caller pushes: a title by
 * PlayRequest's parts, or a station's live stream by `station`.
 */
export function playRoute(r: PlayRequest | {stationId: string}) {
  if ('stationId' in r) return {name: 'player', params: {station: r.stationId}};
  const params: Record<string, string> = {id: r.id};
  if (r.positionMs !== undefined) params.startMs = String(Math.round(r.positionMs));
  if (r.editionId) params.edition = r.editionId;
  if (r.audioTrackId) params.audio = r.audioTrackId;
  if (r.playlistId) params.playlist = r.playlistId;
  if (r.collectionId) params.collection = r.collectionId;
  if (r.index !== undefined) params.index = String(r.index);
  if (r.run) params.run = r.run.join(',');
  if (r.together) params.together = r.together;
  if (r.alone) params.alone = '1';
  return {name: 'player', params};
}

/** Seconds the Up next card waits before playing by itself. */
export const COUNTDOWN_SECONDS = 10;

/**
 * Counts down a second at a time while autoplay is on, calling onTick with
 * the seconds left. True once it reaches zero; false when autoplay is off or
 * cancel returns true.
 */
export async function countdown(
  autoplay: () => boolean,
  onTick: (left: number | undefined) => void,
  wait: () => Promise<void>,
  cancelled: () => boolean = () => false,
): Promise<boolean> {
  let left = autoplay() ? COUNTDOWN_SECONDS : undefined;
  onTick(left);
  while (autoplay() && left !== undefined && left > 0) {
    await wait();
    if (!autoplay() || cancelled()) return false;
    left -= 1;
    onTick(left);
  }
  return autoplay() && !cancelled();
}
