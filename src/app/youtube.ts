// The YouTube catalog for the active profile, read from the replica through
// the views that show it what it may browse, and its watch, favorite and
// audience changes.
import type {Api, Schemas} from '@rabbit-ears/core';
import {containerStep, titleStep} from '@rabbit-ears/core/watched';
import {ID, uuid, type Value} from '../sync/db';
import type {Replica} from '../sync/replica';
import type {ActionQueue} from '../sync/queue';
import {inView} from './in-view';
import {ITEM_FILE} from './item-file';
import {AUDIENCES, known} from './known';
import {reversed as reverseOrder} from './music';
import {readWatchStates, setAudience, setFavorite, setWatched} from './watch';

export type Video = Schemas['YouTubeVideo'];
export type Channel = Schemas['YouTubeChannel'];
export type Audience = Schemas['Audience'];
export type VideoSort = Schemas['YouTubeVideoSort'];
export type ChannelSort = Schemas['YouTubeChannelSort'];

export const VIDEO_SORTS: {sort: VideoSort; title: string}[] = [
  {sort: 'newest', title: 'Newest'},
  {sort: 'oldest', title: 'Oldest'},
  {sort: 'title', title: 'Title'},
  {sort: 'channel', title: 'Channel'},
  {sort: 'length', title: 'Length'},
  {sort: 'played', title: 'Recently played'},
];

export interface VideoQuery {
  channelId?: string;
  id?: string;
  unwatched?: boolean;
  /** Only those with a position, watched before or not. */
  inProgress?: boolean;
  sort?: VideoSort;
  reversed?: boolean;
  /** Default 100. */
  limit?: number;
  offset?: number;
  /** A listing goes by what the profile browses; one asked for by id, by what it may open. */
  open?: boolean;
}

export interface VideoPage {
  items: Video[];
  /** Where the next page starts; absent on the last. */
  next?: number;
}

export interface VideoDetail {
  video: Video;
  more: Video[];
  previous?: Video;
  next?: Video;
}

export interface ChannelDetail {
  channel: Channel;
  videos: Video[];
}

/** items with the watch state of each of ids it holds read again; the same items when it holds none. */
export async function patchVideos(
  replica: Replica,
  profileId: string,
  items: Video[],
  ids: string[],
): Promise<Video[]> {
  const held = new Set(items.map((v) => v.id));
  const changed = new Set(ids.filter((id) => held.has(id)));
  if (!changed.size) return items;
  const states = await readWatchStates(replica, profileId, [...changed]);
  return items.map((v) => {
    if (!changed.has(v.id)) return v;
    const state = states.get(v.id);
    const patched: Video = {
      ...v,
      watched: state?.watched ?? false,
      positionMs: state?.positionMs ?? 0,
    };
    if (state?.lastPlayedAt) patched.lastPlayedAt = state.lastPlayedAt;
    else delete patched.lastPlayedAt;
    return patched;
  });
}

type Term = [sql: string, desc?: boolean];

const NEWEST: Term[] = [
  ['m.published_at IS NULL'],
  ['m.published_at', true],
  ['v.added_at', true],
  ['v.id', true],
];
const OLDEST: Term[] = [['m.published_at IS NULL'], ['m.published_at'], ['v.added_at'], ['v.id']];
/** A video's duration: its first file's. */
export const videoDuration = (video: string) =>
  `(SELECT f.duration_ms FROM ${ITEM_FILE} x JOIN media_file f ON f.id = x.media_file_id ` +
  `WHERE x.item_id = ${video} ORDER BY f.id LIMIT 1)`;
const DURATION = videoDuration('v.id');
const SORTS: Record<VideoSort, Term[]> = {
  newest: NEWEST,
  oldest: OLDEST,
  title: [['v.parsed_title COLLATE NOCASE'], ['v.id']],
  channel: [['c.parsed_title COLLATE NOCASE'], ['c.id'], ...NEWEST],
  length: [[`${DURATION} IS NULL`], [DURATION, true], ['v.id']],
  played: [['w.last_played_at IS NULL'], ['w.last_played_at', true], ['v.id']],
};

const order = (terms: Term[], backwards = false) => {
  const by = terms.map(([sql, desc]) => (desc ? `${sql} DESC` : sql)).join(', ');
  return backwards ? reverseOrder(by) : by;
};

const day = (ms: unknown) => new Date(Number(ms)).toISOString().slice(0, 10);
const instant = (ms: unknown) => new Date(Number(ms)).toISOString();
const text = (v: unknown) => (v === null || v === undefined || v === '' ? undefined : String(v));
const art = (item: string) =>
  `(SELECT poster_url FROM profile_art WHERE account_id = ${ID} AND item_id = ${item})`;

export interface YouTubeOptions {
  api: Api;
  replica: Replica;
  queue: ActionQueue;
  profileId: string;
}

export class YouTubeModel {
  constructor(private o: YouTubeOptions) {}

  private get me() {
    return this.o.profileId;
  }

  async videos(q: VideoQuery = {}): Promise<VideoPage> {
    const limit = q.limit ?? 100;
    const where: string[] = [];
    const args: Value[] = [this.me, this.me, this.me, this.me, this.me];
    const view = q.open ? 'profile_item_open' : 'profile_item';
    if (q.channelId) {
      where.push(`v.parent_id = ${ID}`);
      args.push(q.channelId);
    }
    if (q.id) {
      where.push(`v.id = ${ID}`);
      args.push(q.id);
    }
    if (q.unwatched) where.push('COALESCE(w.watched, 0) = 0');
    if (q.inProgress) where.push('w.position_ms > 0');
    const from =
      'FROM item v JOIN item c ON c.id = v.parent_id ' +
      "LEFT JOIN item_metadata m ON m.item_id = v.id AND m.source = 'local' " +
      `LEFT JOIN watch_state w ON w.item_id = v.id AND w.account_id = ${ID} `;
    const by = order(SORTS[q.sort ?? 'newest'], q.reversed);
    // The page's ids are sorted and cut first, so each column below is worked
    // out for the page alone and not for every video.
    const rows = await this.o.replica.read((db) =>
      db.all(
        `SELECT ${uuid('v.id')} AS id, ${uuid('v.library_id')} AS library_id, ` +
          `${uuid('v.parent_id')} AS channel_id, c.parsed_title AS channel_title, ` +
          `v.parsed_title, v.added_at, m.published_at, ` +
          `${art('v.id')} AS poster_url, ${art('c.id')} AS channel_poster_url, ` +
          `(SELECT ms.overview FROM shown_metadata ms WHERE ms.item_id = v.id) AS overview, ` +
          `(SELECT ms.external_id FROM shown_metadata ms WHERE ms.item_id = v.id) AS external_id, ` +
          `${DURATION} AS dur, ` +
          `COALESCE(w.watched, 0) AS watched, COALESCE(w.position_ms, 0) AS position_ms, ` +
          `w.last_played_at, ` +
          `(SELECT COUNT(*) > 0 AND COUNT(*) = COUNT(uf.missing_at) FROM ${ITEM_FILE} ux ` +
          `JOIN media_file uf ON uf.id = ux.media_file_id WHERE ux.item_id = v.id) AS unavailable ` +
          `${from}WHERE v.id IN (SELECT v.id ${from}WHERE v.kind = 'video' AND ` +
          `${inView(view, ID, 'v.id')} ` +
          where.map((w) => `AND ${w} `).join('') +
          `ORDER BY ${by} LIMIT ${limit + 1} OFFSET ${q.offset ?? 0}) ORDER BY ${by}`,
        // Bound in statement order: the two art ids, the watch join, then the page's watch join,
        // view and filters.
        args,
      ),
    );
    const items = rows.slice(0, limit).map(
      (r): Video => ({
        id: String(r.id),
        libraryId: String(r.library_id),
        channelId: String(r.channel_id),
        channelTitle: String(r.channel_title),
        title: String(r.parsed_title),
        ...(text(r.overview) && {overview: text(r.overview)}),
        ...(r.dur !== null && {durationMs: Number(r.dur)}),
        ...(r.published_at !== null && {publishedOn: day(r.published_at)}),
        watched: Number(r.watched) === 1,
        positionMs: Number(r.position_ms),
        // As the server's: over the video's own duration.
        watchStep: titleStep(
          Number(r.watched) === 1,
          Number(r.position_ms),
          r.dur === null ? null : Number(r.dur),
        ),
        ...(r.last_played_at !== null && {lastPlayedAt: instant(r.last_played_at)}),
        ...(text(r.external_id) && {externalId: text(r.external_id)}),
        addedAt: instant(r.added_at),
        ...(Number(r.unavailable) === 1 && {unavailable: true}),
        ...(text(r.poster_url) && {posterUrl: text(r.poster_url)}),
        ...(text(r.channel_poster_url) && {channelPosterUrl: text(r.channel_poster_url)}),
      }),
    );
    return {items, ...(rows.length > limit && {next: (q.offset ?? 0) + limit})};
  }

  /** Channels with videos, by title or newest video, or with an id that one, as the profile may open it. */
  async channels(sort: ChannelSort = 'title', reversed = false, id?: string): Promise<Channel[]> {
    const title: Term[] = [['c.parsed_title COLLATE NOCASE'], ['c.id']];
    const terms: Term[] = sort === 'latest' ? [['last IS NULL'], ['last', true], ...title] : title;
    // Bound in statement order: the art id, the unwatched count, the started, the view, then the id.
    const args: Value[] = [this.me, this.me, this.me, this.me];
    if (id) args.push(id);
    const view = id ? 'profile_item_open' : 'profile_item';
    const rows = await this.o.replica.read((db) =>
      db.all(
        `SELECT ${uuid('c.id')} AS id, ${uuid('c.library_id')} AS library_id, c.parsed_title, ` +
          `c.added_at, c.audience, c.shown_audience, ${art('c.id')} AS poster_url, ` +
          `(SELECT m.overview FROM shown_metadata m WHERE m.item_id = c.id) AS overview, ` +
          `(SELECT m.external_id FROM shown_metadata m WHERE m.item_id = c.id) AS external_id, ` +
          `(SELECT COUNT(*) FROM item v WHERE v.parent_id = c.id) AS video_count, ` +
          `(SELECT COUNT(*) FROM item v WHERE v.parent_id = c.id AND NOT EXISTS ` +
          `(SELECT 1 FROM watch_state w WHERE w.item_id = v.id AND w.account_id = ${ID} AND w.watched = 1)) ` +
          `AS unwatched_count, ` +
          `EXISTS (SELECT 1 FROM item v JOIN watch_state w ON w.item_id = v.id AND w.account_id = ${ID} ` +
          `WHERE v.parent_id = c.id AND w.position_ms > 0) AS started, ` +
          `(SELECT MAX(vm.published_at) FROM item v JOIN item_metadata vm ON vm.item_id = v.id ` +
          `AND vm.source = 'local' WHERE v.parent_id = c.id) AS last ` +
          `FROM item c WHERE c.kind = 'channel' AND ` +
          `${inView(view, ID, 'c.id')} AND ` +
          (id ? `c.id = ${ID} ` : `EXISTS (SELECT 1 FROM item v WHERE v.parent_id = c.id) `) +
          `ORDER BY ${order(terms, reversed)}`,
        args,
      ),
    );
    return rows.map(
      (r): Channel => ({
        id: String(r.id),
        libraryId: String(r.library_id),
        title: String(r.parsed_title),
        ...(text(r.overview) && {overview: text(r.overview)}),
        videoCount: Number(r.video_count),
        unwatchedCount: Number(r.unwatched_count),
        watchStep: containerStep({
          total: Number(r.video_count),
          watched: Number(r.video_count) - Number(r.unwatched_count),
          started: Number(r.started) === 1,
        }),
        ...(r.last !== null && {lastVideoOn: day(r.last)}),
        ...(text(r.external_id) && {externalId: text(r.external_id)}),
        ...(known(AUDIENCES, r.audience) && {audience: known(AUDIENCES, r.audience)}),
        shownAudience: known(AUDIENCES, r.shown_audience) ?? 'adults',
        addedAt: instant(r.added_at),
        ...(text(r.poster_url) && {posterUrl: text(r.poster_url)}),
      }),
    );
  }

  async channel(id: string): Promise<ChannelDetail | undefined> {
    const [channel] = await this.channels('title', false, id);
    if (!channel) return undefined;
    const {items} = await this.videos({channelId: id, limit: 100_000});
    return {channel, videos: items};
  }

  /**
   * The channel with its counts and the watch states of ids' videos read again, in
   * place of every video. Its videos go newest first with no filter, so a watch
   * change never moves or drops one.
   */
  async patchChannel(detail: ChannelDetail, ids: string[]): Promise<ChannelDetail> {
    const [channel] = await this.channels('title', false, detail.channel.id);
    if (!channel) return detail;
    const videos = await patchVideos(this.o.replica, this.me, detail.videos, ids);
    return {channel, videos};
  }

  async video(id: string): Promise<VideoDetail | undefined> {
    const [video] = (await this.videos({id, open: true, limit: 1})).items;
    if (!video) return undefined;
    const more = (await this.videos({channelId: video.channelId, limit: 13})).items;
    const around = await this.neighbors(video);
    const one = async (n?: string) =>
      n ? (await this.videos({id: n, limit: 1})).items[0] : undefined;
    return {
      video,
      more: more.filter((v) => v.id !== id).slice(0, 12),
      previous: await one(around.previous),
      next: await one(around.next),
    };
  }

  /** The channel's videos the profile browses just before and after video, oldest first. */
  private async neighbors(video: Video): Promise<{previous?: string; next?: string}> {
    const [row] = await this.o.replica.read((db) =>
      db.all(
        `WITH o AS (SELECT ${uuid('v.id')} AS id, ` +
          `LAG(${uuid('v.id')}) OVER w AS prev, LEAD(${uuid('v.id')}) OVER w AS next ` +
          `FROM item v LEFT JOIN item_metadata m ON m.item_id = v.id AND m.source = 'local' ` +
          `WHERE v.kind = 'video' AND v.parent_id = ${ID} AND (v.id = ${ID} OR ` +
          `${inView('profile_item', ID, 'v.id')}) ` +
          `WINDOW w AS (ORDER BY ${order(OLDEST)})) SELECT prev, next FROM o WHERE id = ?`,
        [video.channelId, video.id, this.me, video.id],
      ),
    );
    return {previous: text(row?.prev), next: text(row?.next)};
  }

  /** Marks a video, in the replica at once and on the server when it can be reached. */
  setWatched(video: Pick<Video, 'id'>, watched: boolean): Promise<void> {
    return setWatched(this.o.queue, this.o.replica, this.me, [video.id], watched);
  }

  /** Marks each video of the channel the profile may see, as the server does. */
  setChannelWatched(channelId: string, watched: boolean): Promise<void> {
    return setWatched(this.o.queue, this.o.replica, this.me, [channelId], watched);
  }

  async isFavorite(id: string): Promise<boolean> {
    const rows = await this.o.replica.read((db) =>
      db.all(`SELECT 1 AS x FROM favorite WHERE account_id = ${ID} AND item_id = ${ID}`, [
        this.me,
        id,
      ]),
    );
    return rows.length > 0;
  }

  setFavorite(id: string, on: boolean): Promise<void> {
    return setFavorite(this.o.queue, this.o.replica, this.me, id, on);
  }

  /** Any adult marks whom a channel is for. */
  setAudience(channelId: string, audience: Audience): Promise<void> {
    return setAudience(this.o.queue, this.me, channelId, audience);
  }
}
