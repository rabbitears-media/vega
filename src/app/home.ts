// Home's rows as the server decides them for the profile: its last answer,
// kept in the replica's queue, at once, and then its next answer, kept in its
// place. The replica's watch states stand over either where newer, and its
// Home rows arrange either, so a change made offline shows at once.
import {CONTINUE_WATCHING, NEXT_UP} from '@rabbit-ears/core/copy';
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {artKey} from '@rabbit-ears/core/artwork';
import {epCode, epTitle, inProgress, resumeFraction, title} from '@rabbit-ears/core/data';
import {
  episodeSubOut,
  join,
  left,
  movieSub,
  runtime,
  showSub,
  videoSub,
} from '@rabbit-ears/core/format';
import {placeIn} from '@rabbit-ears/core/progress';
import {containerStep, titleStep, type WatchStep} from '@rabbit-ears/core/watched';
import {ID, uuid} from '../sync/db';
import {ReplicaEmpty, type Replica} from '../sync/replica';
import {WATCH_COLUMNS, stepOf, watchState, type PlayRequest} from './watch';

export type HomeRow = Schemas['HomeRow'];
type Kind = Schemas['HomeRowKind'];
export interface RowSetting {
  kind: Kind;
  enabled: boolean;
}

/** The rows a watch-state change moves. */
export const WATCH_ROWS: Kind[] = ['continue_watching', 'next_up', 'on_now'];

/** Every kind this build knows, in the server's order, for placing a row the profile has no setting for. */
export const KINDS: Kind[] = [
  'continue_watching',
  'next_up',
  'on_now',
  'occasion',
  'recently_added',
  'new_videos',
];

export const rowLabel = (kind: Kind): string =>
  ({
    continue_watching: CONTINUE_WATCHING,
    next_up: NEXT_UP,
    on_now: 'On now',
    occasion: 'Occasions',
    recently_added: 'Recently added',
    new_videos: 'New from your channels',
  }[kind]);

export const rowName = (row: HomeRow): string =>
  row.kind === 'occasion' && row.occasion
    ? row.occasion.headline || row.occasion.name
    : rowLabel(row.kind);

/**
 * Every kind of the profile's rows but Continue watching, in its order; a kind
 * it has no setting for is on, at 100 plus its place among them. None for a
 * profile the replica does not show.
 */
export async function readSettings(replica: Replica, profileId: string): Promise<RowSetting[]> {
  return replica.read(async (db) => {
    const [profile] = await db.all(`SELECT 1 FROM account WHERE id = ${ID}`, [profileId]);
    if (!profile) return [];
    const set = new Map(
      (
        await db.all(`SELECT kind, position, enabled FROM home_row WHERE account_id = ${ID}`, [
          profileId,
        ])
      ).map((r) => [r.kind, r]),
    );
    return KINDS.filter((kind) => kind !== 'continue_watching')
      .map((kind, rank) => ({
        kind,
        position: Number(set.get(kind)?.position ?? 100 + rank),
        enabled: Number(set.get(kind)?.enabled ?? 1) === 1,
      }))
      .sort((a, b) => a.position - b.position)
      .map(({kind, enabled}) => ({kind, enabled}));
  });
}

/**
 * rows in the order settings give, without those they turn off; Continue
 * watching stays first, and occasion rows move together keeping their own
 * order. With no settings, rows as they are.
 */
export function arranged(rows: HomeRow[], settings: RowSetting[]): HomeRow[] {
  if (!settings.length) return rows;
  const place = new Map(settings.map((s, i) => [s.kind, i]));
  const off = new Set(settings.filter((s) => !s.enabled).map((s) => s.kind));
  const at = (r: HomeRow) =>
    r.kind === 'continue_watching' ? -1 : place.get(r.kind) ?? Number.MAX_SAFE_INTEGER;
  return rows
    .filter((r) => !off.has(r.kind))
    .map((r, i) => ({r, i}))
    .sort((a, b) => at(a.r) - at(b.r) || a.i - b.i)
    .map((x) => x.r);
}

type Entry = Schemas['HomeEntry'];

const entryId = (e: Entry) => e.item?.id ?? e.video?.id;

/** A season or an episode out of its show is named by its show. */
export const entryTitle = (e: Entry): string =>
  e.item
    ? (e.item.kind === 'episode' || e.item.kind === 'season' ? e.item.showTitle : undefined) ??
      title(e.item)
    : e.video?.title ?? e.playlist?.name ?? e.collection?.name ?? e.station?.name ?? '';

/** A video's step over its own duration. */
const videoStep = (v: Schemas['YouTubeVideo']) => titleStep(v.watched, v.positionMs, v.durationMs);

/**
 * The watch step of an entry's tile; none for what carries no watch state. A
 * show the progress omits, as a kid's an adult hides, is 100, unmarked.
 */
export function entryStep(e: Entry): WatchStep | undefined {
  if (e.video) return videoStep(e.video);
  if (e.item?.kind === 'show') {
    const p = e.showProgress;
    return p
      ? containerStep({total: p.episodes, watched: p.episodes - p.unwatched, started: p.inProgress})
      : 100;
  }
  if (e.item?.kind === 'movie' || e.item?.kind === 'episode') return stepOf(e.watchState);
  return undefined;
}

/** What a tile of the entry says under its title, as a movie's `1h 20m · 1964`. */
export function entrySub(e: Entry): string {
  const {item, video} = e;
  if (video) return videoSub(video, true);
  if (!item) return '';
  const where = containerOf(e);
  if (where) return placeIn(where.progress, where.name);
  if (item.kind === 'movie') return movieSub(item);
  if (item.kind === 'show') return showSub(item, e.showProgress?.seasons);
  if (item.kind === 'episode') return episodeSubOut(item, item.showTitle);
  return runtime(item.metadata?.runtimeMinutes);
}

/** The playlist or collection an entry is the current row of, with its progress. */
const containerOf = (e: Entry) =>
  e.playlist && e.playlistProgress
    ? {name: e.playlist.name, progress: e.playlistProgress}
    : e.collection && e.collectionProgress
    ? {name: e.collection.name, progress: e.collectionProgress}
    : undefined;

/** A movie, episode or video in progress as the hero and Also in progress draw it. */
export interface Progressing {
  id: string;
  title: string;
  /** What is left, as `S1 E5 · 18m left`; the hero adds the episode's title. */
  line: string;
  /** Where its playlist or collection has got to, as `4 of 27 in Mix`. */
  place?: string;
  /** Server-relative. */
  art?: string;
  fraction?: number;
  step: WatchStep;
  play: PlayRequest;
  open: {name: 'detail' | 'video'; params: {id: string}};
}

/** The entry as it is drawn in progress; undefined for one that holds neither title nor video. */
export function progressing(e: Entry, named: boolean): Progressing | undefined {
  const {item, video, watchState: w} = e;
  if (video) {
    return {
      id: video.id,
      title: video.title,
      line: join(
        video.channelTitle,
        left(video.durationMs && video.durationMs / 60000, video.positionMs),
      ),
      art: video.posterUrl,
      fraction: resumeFraction(video, video.durationMs),
      step: videoStep(video),
      play: {id: video.id},
      open: {name: 'video', params: {id: video.id}},
    };
  }
  if (!item) return undefined;
  const k = containerOf(e);
  const runtimeMin = item.metadata?.runtimeMinutes;
  // A playlist's row leaves its edition to the player; a collection's movie resumes in its own.
  const edition = inProgress(w) ? w!.editionId : undefined;
  const play: PlayRequest =
    e.playlist && e.playlistProgress
      ? {id: item.id, playlistId: e.playlist.id, index: e.playlistProgress.index}
      : e.collection && e.collectionProgress
      ? {id: item.id, collectionId: e.collection.id, editionId: edition}
      : {id: item.id, editionId: edition};
  return {
    id: item.id,
    title: entryTitle(e),
    line: join(
      item.kind === 'episode' && epCode(item),
      item.kind === 'episode' && named && epTitle(item),
      left(runtimeMin, w?.positionMs ?? 0),
    ),
    place: k && placeIn(k.progress, k.name),
    art: artKey(item, true),
    fraction: resumeFraction(w, (runtimeMin ?? 0) * 60000),
    step: stepOf(w),
    play,
    open: {name: 'detail', params: {id: item.id}},
  };
}

export interface HomeOptions {
  api: Api;
  replica: Replica;
  /** The server's origin, which keys the kept answer with the profile. */
  base: string;
  profileId: string;
  /** Today in the viewer's time zone, as `2026-12-13`. */
  today?: () => string;
}

export class HomeModel {
  rows: HomeRow[] = [];
  /** The kept answer was drawn or the server was asked; with no rows, Home is empty. */
  loaded = false;
  private loads = 0;
  /**
   * Until a whole load's answer shows, a watch change loads Home whole too, so
   * no patch of an older answer stands over it.
   */
  private whole = true;
  /** The answer as last read from or written to the replica's queue. */
  private keptText: string | undefined;
  private listeners = new Set<() => void>();

  constructor(private o: HomeOptions) {}

  private get key() {
    return `home:${this.o.base}:${this.o.profileId}`;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Draws the kept answer, then asks the server. A server that fails or
   * refuses leaves the kept rows and is no error to the viewer. True once the
   * server's answer shows.
   */
  async load(): Promise<boolean> {
    const mine = ++this.loads;
    this.whole = true;
    const kept = await this.kept();
    if (kept) await this.show(mine, kept);
    let fresh: Schemas['Home'];
    try {
      fresh = await this.fetch();
    } catch {
      if (mine === this.loads) this.set(this.rows, true);
      return false;
    }
    await this.keep(fresh);
    if (!(await this.show(mine, fresh))) return false;
    this.whole = false;
    return true;
  }

  /** Whether a row shows the item or video id. */
  shows(id: string): boolean {
    return this.rows.some((r) => r.entries.some((e) => entryId(e) === id));
  }

  /**
   * Asks again for the watch rows alone and puts them in place of those kept;
   * with nothing kept, or before a whole load's answer shows, a whole load.
   */
  async reloadWatchRows(): Promise<boolean> {
    const kept = await this.kept();
    if (!kept || this.whole) return this.load();
    const mine = ++this.loads;
    let fresh: Schemas['Home'];
    try {
      fresh = await this.fetch(WATCH_ROWS);
    } catch {
      return false;
    }
    if (mine !== this.loads) return false;
    const patched = kept.rows.filter((r) => !WATCH_ROWS.includes(r.kind));
    for (const row of fresh.rows.filter((r) => WATCH_ROWS.includes(r.kind))) {
      const at = patched.findIndex((p) => KINDS.indexOf(p.kind) > KINDS.indexOf(row.kind));
      patched.splice(at === -1 ? patched.length : at, 0, row);
    }
    const home = {...kept, rows: patched};
    await this.keep(home);
    return this.show(mine, home);
  }

  private fetch(rows?: Kind[]) {
    return ok(
      this.o.api.GET('/profiles/{profileId}/home', {
        params: {
          path: {profileId: this.o.profileId},
          query: {date: (this.o.today ?? localDay)(), ...(rows && {rows})},
        },
      }),
    );
  }

  private async kept(): Promise<Schemas['Home'] | undefined> {
    const text = (this.keptText = await this.o.replica.kept(this.key));
    try {
      return text ? JSON.parse(text) : undefined;
    } catch {
      return undefined;
    }
  }

  private async keep(home: Schemas['Home']) {
    const text = JSON.stringify(home);
    if (text === this.keptText) return;
    this.keptText = text;
    await this.o.replica.keep(this.key, text);
  }

  private async show(mine: number, home: Schemas['Home']): Promise<boolean> {
    const shown = await this.local(home);
    if (mine !== this.loads) return false;
    this.set(shown, true);
    return true;
  }

  private set(rows: HomeRow[], loaded: boolean) {
    this.rows = rows;
    this.loaded = loaded;
    this.listeners.forEach((l) => l());
  }

  /**
   * home in the replica's order of rows without those turned off or of a kind
   * this build doesn't know, each entry whose item or video the replica no
   * longer has dropped, a row left empty with it, and the replica's watch
   * state where newer. Before the first snapshot, home's known rows as they are.
   */
  private async local(home: Schemas['Home']): Promise<HomeRow[]> {
    // A kind a newer server adds is one this build can't name or draw.
    const knownRows = home.rows.filter((r) => KINDS.includes(r.kind));
    const ids = [...new Set(knownRows.flatMap((r) => r.entries.map(entryId)))].filter(
      (x): x is string => !!x,
    );
    const list = JSON.stringify(ids);
    const inList = `IN (SELECT unhex(value, '-') FROM json_each(?))`;
    let held: Set<string>;
    let states: Map<string, Schemas['WatchState']>;
    let settings: RowSetting[];
    try {
      [held, states] = await this.o.replica.read(async (db) => {
        const items = await db.all(`SELECT ${uuid('id')} AS id FROM item WHERE id ${inList}`, [
          list,
        ]);
        const rows = await db.all(
          `SELECT ${WATCH_COLUMNS} FROM watch_state WHERE account_id = ${ID} AND item_id ${inList}`,
          [this.o.profileId, list],
        );
        return [
          new Set(items.map((r) => String(r.id))),
          new Map(rows.map((r) => [String(r.item_id), watchState(r)])),
        ] as const;
      });
      settings = await readSettings(this.o.replica, this.o.profileId);
    } catch (e) {
      if (e instanceof ReplicaEmpty) return knownRows;
      throw e;
    }
    return arranged(knownRows, settings)
      .map((row) => ({
        ...row,
        entries: row.entries.flatMap((entry) => {
          const {item, video} = entry;
          if (item) {
            if (!held.has(item.id)) return [];
            const state = states.get(item.id);
            const kept = entry.watchState;
            return state && (!kept || Date.parse(state.changedAt) > Date.parse(kept.changedAt))
              ? [{...entry, watchState: state}]
              : [entry];
          }
          if (video) {
            if (!held.has(video.id)) return [];
            // A video carries no instant of its state, so the replica's stands.
            const state = states.get(video.id);
            if (!state) return [entry];
            return [
              {
                ...entry,
                video: {
                  ...video,
                  watched: state.watched,
                  positionMs: state.positionMs,
                  lastPlayedAt: state.lastPlayedAt,
                },
              },
            ];
          }
          return [entry];
        }),
      }))
      .filter((row) => row.entries.length > 0);
  }
}

function localDay(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
