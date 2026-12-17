// Home's rows as the server decides them for the profile: its last answer,
// kept in the replica's queue, at once, and then its next answer, kept in its
// place. The replica's watch states stand over either where newer, and its
// Home rows arrange either, so a change made offline shows at once.
import {CONTINUE_WATCHING, NEXT_UP} from '@rabbit-ears/core/copy';
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {ID, uuid} from '../sync/db';
import {ReplicaEmpty, type Replica} from '../sync/replica';

export type HomeRow = Schemas['HomeRow'];
type Kind = Schemas['HomeRowKind'];
export interface RowSetting {
  kind: Kind;
  enabled: boolean;
}

/** The rows a watch-state change moves. */
export const WATCH_ROWS: Kind[] = ['continue_watching', 'next_up', 'on_now'];

/** Every kind, in the server's order, for placing a row the profile has no setting for. */
const KINDS: Kind[] = [
  'continue_watching',
  'next_up',
  'on_now',
  'occasion',
  'recently_added',
  'new_videos',
];

export const rowName = (row: HomeRow): string =>
  row.kind === 'occasion' && row.occasion
    ? row.occasion.headline || row.occasion.name
    : {
        continue_watching: CONTINUE_WATCHING,
        next_up: NEXT_UP,
        on_now: 'On now',
        occasion: 'Occasions',
        recently_added: 'Recently added',
        new_videos: 'New from your channels',
      }[row.kind];

/** Every kind of the profile's rows, in its order, as profile_home_row holds them. */
export async function readSettings(replica: Replica, profileId: string): Promise<RowSetting[]> {
  return replica.read(async (db) =>
    (
      await db.all(
        `SELECT kind, enabled FROM profile_home_row WHERE account_id = ${ID} ORDER BY position`,
        [profileId],
      )
    ).map((r) => ({kind: r.kind as Kind, enabled: Number(r.enabled) === 1})),
  );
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

const entryId = (e: Schemas['HomeEntry']) => e.item?.id ?? e.video?.id;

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
    await this.o.replica.keep(this.key, JSON.stringify(fresh));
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
    await this.o.replica.keep(this.key, JSON.stringify(home));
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
    const text = await this.o.replica.kept(this.key);
    try {
      return text ? JSON.parse(text) : undefined;
    } catch {
      return undefined;
    }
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
   * home in the replica's order of rows without those turned off, each entry
   * whose item or video the replica no longer has dropped, a row left empty
   * with it, and the replica's watch state where newer. Before the first
   * snapshot, home as it is.
   */
  private async local(home: Schemas['Home']): Promise<HomeRow[]> {
    const ids = [...new Set(home.rows.flatMap((r) => r.entries.map(entryId)))].filter(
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
          `SELECT ${uuid(
            'item_id',
          )} AS item_id, position_ms, watched, play_count, last_played_at, ` +
            `changed_at, ${uuid('edition_id')} AS edition_id FROM watch_state ` +
            `WHERE account_id = ${ID} AND item_id ${inList}`,
          [this.o.profileId, list],
        );
        return [
          new Set(items.map((r) => String(r.id))),
          new Map(rows.map((r) => [String(r.item_id), watchState(r)])),
        ] as const;
      });
      settings = await readSettings(this.o.replica, this.o.profileId);
    } catch (e) {
      if (e instanceof ReplicaEmpty) return home.rows;
      throw e;
    }
    return arranged(home.rows, settings)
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

const iso = (ms: unknown) => new Date(Number(ms)).toISOString();

function watchState(r: Record<string, unknown>): Schemas['WatchState'] {
  return {
    itemId: String(r.item_id),
    positionMs: Number(r.position_ms),
    watched: Number(r.watched) === 1,
    playCount: Number(r.play_count ?? 0),
    changedAt: iso(r.changed_at),
    ...(r.last_played_at !== null && {lastPlayedAt: iso(r.last_played_at)}),
    ...(r.edition_id !== null && {editionId: String(r.edition_id)}),
  };
}

function localDay(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
