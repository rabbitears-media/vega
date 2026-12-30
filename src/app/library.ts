// A Movies or TV tab's titles as the replica holds them for the profile, with
// the sort, the filters and the counts the tab offers, as on Apple TV.
import type {Schemas} from '@rabbit-ears/core';
import {join, plural, runtime} from '@rabbit-ears/core/format';
import {containerStep, titleStep, type WatchStep} from '@rabbit-ears/core/watched';
import {ID, uuid} from '../sync/db';
import {ReplicaEmpty, type Replica} from '../sync/replica';
import {inView} from './in-view';
import {AUDIENCES as AUDIENCES_KNOWN, known} from './known';
import {stepRuntime} from './watch';
import {withAncestors} from './watch-changes';

export type Audience = Schemas['Audience'];
export type ItemKind = 'movie' | 'show';

/** A title the profile may open: browsed, or held apart as kids' content an adult hides. */
export interface Title {
  id: string;
  kind: Schemas['ItemKind'];
  title: string;
  sortTitle: string;
  year?: number;
  addedAt: number;
  /** Server-relative. */
  poster?: string;
  /** The line under the title: `2h 46m · 2024`, `50m · 2 seasons`. */
  line: string;
  genres: string[];
  audience?: Audience;
  /** Kids' content an adult hides: in no list but the Kids filter's. */
  apart: boolean;
  /** Episodes or the movie itself not watched. */
  unwatched: number;
  step: WatchStep;
  /** How far into a movie or episode a play resumes; none for a show. */
  progress?: number;
  lastPlayedAt?: number;
  favorite: boolean;
}

export type Sort = 'added' | 'title' | 'released' | 'watched';
export const SORTS: {key: Sort; title: string}[] = [
  {key: 'added', title: 'Recently added'},
  {key: 'title', title: 'Title'},
  {key: 'released', title: 'Released'},
  {key: 'watched', title: 'Last watched'},
];

export type Filter = 'unwatched' | 'favorites';
export const FILTERS: {key: Filter; title: string}[] = [
  {key: 'unwatched', title: 'Unwatched'},
  {key: 'favorites', title: 'Favorites'},
];

export const AUDIENCES: {key: Audience; title: string}[] = [
  {key: 'adults', title: 'Adults'},
  {key: 'everyone', title: 'Everyone'},
  {key: 'kids', title: 'Kids'},
];

/** What a list's filters hold; a title shows only when it matches every one. */
export interface Filters {
  on: Filter[];
  /** A genre's id. */
  genre?: string;
  audience?: Audience;
}

export const noFilters: Filters = {on: []};

const natural = (a: string, b: string) =>
  a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'});

/**
 * The titles that match, in the sort's order, its default direction or
 * reversed. A title without the sort's value goes last either way, and ties
 * fall to when it was added, then its id. Titles held apart show only for
 * Kids.
 */
export function grid(titles: Title[], filters: Filters, sort: Sort, reversed: boolean): Title[] {
  const lacks = (t: Title) =>
    sort === 'released' ? t.year === undefined : sort === 'watched' && t.lastPlayedAt === undefined;
  // Whether a precedes b in the sort's default direction.
  const precedes = (a: Title, b: Title) => {
    if (sort === 'title') {
      const order = natural(a.sortTitle, b.sortTitle);
      return order === 0 ? a.id < b.id : order < 0;
    }
    const key = (t: Title) =>
      sort === 'released' ? t.year ?? 0 : sort === 'watched' ? t.lastPlayedAt ?? 0 : 0;
    const [x, y] = [key(a), key(b)];
    if (x !== y) return x > y;
    return a.addedAt !== b.addedAt ? a.addedAt > b.addedAt : a.id > b.id;
  };
  return titles
    .filter((t) => filters.audience === 'kids' || !t.apart)
    .filter((t) => !filters.genre || t.genres.includes(filters.genre))
    .filter((t) => !filters.audience || t.audience === filters.audience)
    .filter((t) => filters.on.every((f) => (f === 'unwatched' ? t.unwatched > 0 : t.favorite)))
    .sort((a, b) => {
      const [x, y] = [lacks(a), lacks(b)];
      if (x !== y) return x ? 1 : -1;
      const [first, second] = reversed ? [b, a] : [a, b];
      return precedes(first, second) ? -1 : precedes(second, first) ? 1 : 0;
    });
}

/** The line under a movie's or show's tile, as other clients draw it: `2h 46m · 2024`, `50m · 2 seasons`. */
export const titleLine = (kind: string, minutes?: number, year?: number, seasons?: number) =>
  kind === 'show'
    ? join(runtime(minutes), !!seasons && plural(seasons, 'season'))
    : join(runtime(minutes), kind === 'movie' && year);

/** A title's year from the replica's columns: its parsed year, else its release date's. */
export const yearOf = (parsedYear: unknown, releaseDate: unknown) =>
  parsedYear !== null
    ? Number(parsedYear)
    : /^\d{4}/.test(String(releaseDate ?? ''))
    ? Number(String(releaseDate).slice(0, 4))
    : undefined;

export type Scope = {kind: ItemKind} | {ids: string[]};

const ME = '(SELECT id FROM me)';
const browsed = (alias: string) => inView('profile_item', ME, `${alias}.id`);
// Held apart: kids' titles an adult hides, which the profile may still open.
const apart = (alias: string) =>
  `EXISTS (SELECT 1 FROM kids_item k WHERE k.item_id = ${alias}.id) AND ` +
  inView('profile_item_open', ME, `${alias}.id`);
const visible = (alias: string) => `(${browsed(alias)} OR (${apart(alias)}))`;

const ms = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));

/**
 * The movies and shows of a kind, or the movies, shows and episodes named,
 * that the profile may open, each with its watch state and whether it is a
 * favorite. Throws ReplicaEmpty before the first snapshot.
 */
export async function readTitles(
  replica: Replica,
  profileId: string,
  scope: Scope,
): Promise<Title[]> {
  const named = 'ids' in scope;
  const scoped = named
    ? "scope AS (SELECT unhex(value, '-') AS id FROM json_each(?))"
    : 'scope AS (SELECT id FROM item WHERE kind = ?)';
  const arg = named ? JSON.stringify(scope.ids) : scope.kind;
  const head = `WITH me AS (SELECT ${ID} AS id), ${scoped} `;
  const args = [profileId, arg];
  // Each statement starts from the scope: the unary + keeps the planner off the
  // kind index, which reads every title, season or episode of the kind.
  return replica.read(async (db) => {
    const rows = await db.all(
      `${head}SELECT ${uuid('i.id')} AS id, i.kind, i.parsed_title, i.sort_title, i.parsed_year, ` +
        'i.added_at, i.shown_audience, m.title, m.runtime_minutes, m.release_date, ' +
        '(SELECT poster_url FROM profile_art WHERE account_id = (SELECT id FROM me) AND item_id = i.id) ' +
        'AS poster_url, ' +
        `NOT ${browsed('i')} AS apart, w.watched, w.position_ms, w.last_played_at, ` +
        `${stepRuntime('w', 'i.id')} AS duration_ms, ` +
        'f.item_id IS NOT NULL AS favorite FROM item i ' +
        'LEFT JOIN shown_metadata m ON m.item_id = i.id ' +
        'LEFT JOIN watch_state w ON w.item_id = i.id AND w.account_id = (SELECT id FROM me) ' +
        'LEFT JOIN favorite f ON f.item_id = i.id AND f.account_id = (SELECT id FROM me) ' +
        "WHERE +i.kind IN ('movie', 'show', 'episode') AND i.id IN (SELECT id FROM scope) " +
        `AND ${visible('i')}`,
      args,
    );
    const genres = new Map<string, string[]>();
    for (const g of await db.all(
      `${head}SELECT ${uuid('ig.item_id')} AS item_id, ${uuid('ig.genre_id')} AS genre_id ` +
        'FROM shown_genre ig JOIN genre g ON g.id = ig.genre_id ' +
        'WHERE ig.item_id IN (SELECT id FROM scope) ORDER BY g.name',
      args,
    ))
      genres.set(String(g.item_id), [...(genres.get(String(g.item_id)) ?? []), String(g.genre_id)]);
    const episodes = new Map<
      string,
      {total: number; watched: number; started: boolean; lastPlayedAt?: number}
    >();
    for (const e of await db.all(
      `${head}SELECT ${uuid('sh.id')} AS show_id, COUNT(*) AS total, ` +
        'SUM(COALESCE(w.watched, 0)) AS watched, MAX(COALESCE(w.position_ms, 0) > 0) AS started, ' +
        'MAX(w.last_played_at) AS last_played FROM item e JOIN item s ON s.id = e.parent_id ' +
        'JOIN item sh ON sh.id = s.parent_id LEFT JOIN watch_state w ON w.item_id = e.id ' +
        "AND w.account_id = (SELECT id FROM me) WHERE +e.kind = 'episode' AND +sh.kind = 'show' " +
        `AND sh.id IN (SELECT id FROM scope) AND ${visible('e')} GROUP BY sh.id`,
      args,
    ))
      episodes.set(String(e.show_id), {
        total: Number(e.total),
        watched: Number(e.watched),
        started: Number(e.started) === 1,
        lastPlayedAt: ms(e.last_played),
      });
    const seasons = new Map<string, number>();
    for (const s of await db.all(
      `${head}SELECT ${uuid('s.parent_id')} AS show_id, COUNT(*) AS seasons FROM item s ` +
        "WHERE +s.kind = 'season' AND s.season_number IS NOT 0 " +
        `AND s.parent_id IN (SELECT id FROM scope) AND ${visible('s')} GROUP BY s.parent_id`,
      args,
    ))
      seasons.set(String(s.show_id), Number(s.seasons));
    return rows.map((r): Title => {
      const id = String(r.id);
      const minutes = r.runtime_minutes === null ? undefined : Number(r.runtime_minutes);
      const year = yearOf(r.parsed_year, r.release_date);
      const title = String(r.title || r.parsed_title);
      const base = {
        id,
        kind: String(r.kind) as Schemas['ItemKind'],
        title,
        sortTitle: String(r.sort_title || title),
        year,
        addedAt: Number(r.added_at),
        poster: r.poster_url === null ? undefined : String(r.poster_url),
        genres: genres.get(id) ?? [],
        audience: known(AUDIENCES_KNOWN, r.shown_audience),
        apart: Number(r.apart) === 1,
        favorite: Number(r.favorite) === 1,
      };
      if (r.kind === 'show') {
        const eps = episodes.get(id) ?? {total: 0, watched: 0, started: false};
        return {
          ...base,
          line: titleLine('show', minutes, year, seasons.get(id)),
          unwatched: eps.total - eps.watched,
          step: containerStep(eps),
          lastPlayedAt: eps.lastPlayedAt,
        };
      }
      const watched = Number(r.watched) === 1;
      const position = Number(r.position_ms ?? 0);
      return {
        ...base,
        line: titleLine(String(r.kind), minutes, year),
        unwatched: watched ? 0 : 1,
        step: titleStep(watched, position, r.duration_ms === null ? null : Number(r.duration_ms)),
        progress:
          !watched && position > 0 && minutes
            ? Math.min(1, position / (minutes * 60000))
            : undefined,
        lastPlayedAt: ms(r.last_played_at),
      };
    });
  });
}

interface Memory {
  filters: Filters;
  /** The title last opened, taken once when the tab draws again. */
  opened?: string;
}

// A pushed screen takes the tab down, so what the tab held waits here until the app quits.
const memory = new Map<string, Memory>();

export const forgetLibraryMemory = () => memory.clear();

export interface LibraryOptions {
  replica: Replica;
  profileId: string;
  kind: ItemKind;
  /** Whether the profile is an adult, who may filter by who a title is for. */
  adult: boolean;
}

export class LibraryModel {
  titles: Title[] = [];
  /** Titles were read, or the replica is known to hold none yet. */
  loaded = false;
  /** There is no snapshot yet. */
  waiting = false;
  /** The genres carried by a title the lists show, by name. */
  genres: {id: string; name: string}[] = [];
  sort: Sort = 'added';
  reversed = false;
  private loads = 0;
  // shown, until its inputs change: a render reads it several times.
  private listed: {inputs: unknown[]; titles: Title[]} | undefined;
  private listeners = new Set<() => void>();

  constructor(private o: LibraryOptions) {}

  private get key() {
    return `${this.o.profileId}:${this.o.kind}`;
  }

  private get mem(): Memory {
    let m = memory.get(this.key);
    if (!m) memory.set(this.key, (m = {filters: noFilters}));
    return m;
  }

  get filters(): Filters {
    return this.mem.filters;
  }

  get offersAudience() {
    return this.o.adult;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The titles that show, under the sort and the filters. */
  get shown(): Title[] {
    const inputs = [this.titles, this.filters, this.sort, this.reversed];
    if (!this.listed || this.listed.inputs.some((x, i) => x !== inputs[i]))
      this.listed = {inputs, titles: grid(this.titles, this.filters, this.sort, this.reversed)};
    return this.listed.titles;
  }

  get caption(): string {
    const total = this.titles.filter((t) => this.filters.audience === 'kids' || !t.apart).length;
    const all = plural(total, this.o.kind);
    return this.filters.on.length || this.filters.genre || this.filters.audience
      ? `${this.shown.length.toLocaleString()} of ${all}`
      : all;
  }

  /** What is on, as the Filter button says it: `Unwatched · Comedy`, or `None`. */
  get summary(): string {
    const f = this.filters;
    const parts = [
      ...FILTERS.filter((x) => f.on.includes(x.key)).map((x) => x.title),
      ...(f.genre ? [this.genres.find((g) => g.id === f.genre)?.name ?? ''] : []),
      ...(f.audience ? [AUDIENCES.find((a) => a.key === f.audience)!.title] : []),
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'None';
  }

  /** The sort and direction kept for the profile, then the titles; true once titles were read. */
  async load(): Promise<boolean> {
    const mine = ++this.loads;
    let titles: Title[];
    let saved: string | undefined;
    try {
      [titles, saved] = await Promise.all([
        readTitles(this.o.replica, this.o.profileId, {kind: this.o.kind}),
        this.o.replica.kept(this.sortKey),
      ]);
    } catch (e) {
      if (!(e instanceof ReplicaEmpty)) throw e;
      if (mine !== this.loads) return false;
      this.waiting = true;
      this.loaded = true;
      this.changed();
      return false;
    }
    if (mine !== this.loads) return false;
    const [sort, reversed] = (saved ?? '').split(':');
    if (SORTS.some((s) => s.key === sort))
      [this.sort, this.reversed] = [sort as Sort, reversed === '1'];
    this.titles = titles;
    this.genres = await this.genreNames(titles);
    const genre = this.filters.genre;
    if (genre && !this.genres.some((g) => g.id === genre))
      this.mem.filters = {...this.filters, genre: undefined};
    this.waiting = false;
    this.loaded = true;
    this.changed();
    return true;
  }

  private get sortKey() {
    return `library-sort:${this.key}`;
  }

  /** A sort other than the current one starts in its default direction. */
  async setSort(sort: Sort) {
    if (sort !== this.sort) [this.sort, this.reversed] = [sort, false];
    await this.keepSort();
  }

  async setReversed(reversed: boolean) {
    this.reversed = reversed;
    await this.keepSort();
  }

  /** Whether its order or membership derives from watch states: Last watched and Unwatched. */
  get dependsOnWatch(): boolean {
    return this.sort === 'watched' || this.filters.on.includes('unwatched');
  }

  /** Whether the list holds the title id. */
  has(id: string): boolean {
    return this.titles.some((t) => t.id === id);
  }

  /**
   * Reads again the titles that ids reach, a show's through its episodes, and
   * no others; every title when ids is undefined.
   */
  async patchWatch(ids: string[] | undefined): Promise<void> {
    if (!ids) {
      await this.load();
      return;
    }
    const reach = await withAncestors(this.o.replica, ids);
    const mine = this.titles.filter((t) => reach.includes(t.id)).map((t) => t.id);
    if (!mine.length) return;
    const fresh = new Map(
      (await readTitles(this.o.replica, this.o.profileId, {ids: mine})).map((t) => [t.id, t]),
    );
    this.titles = this.titles.map((t) => fresh.get(t.id) ?? t);
    this.changed();
  }

  private async keepSort() {
    this.changed();
    await this.o.replica.keep(this.sortKey, `${this.sort}:${this.reversed ? 1 : 0}`);
  }

  toggle(filter: Filter) {
    const on = this.filters.on;
    this.setFilters({on: on.includes(filter) ? on.filter((f) => f !== filter) : [...on, filter]});
  }

  pickGenre(genre: string | undefined) {
    this.setFilters({genre});
  }

  setAudience(audience: Audience | undefined) {
    this.setFilters({audience});
  }

  clear() {
    this.mem.filters = noFilters;
    this.changed();
  }

  /** Remembers the title opened, for the tab to come back to. */
  opened(id: string) {
    this.mem.opened = id;
  }

  takeFocus(): string | undefined {
    const id = this.mem.opened;
    this.mem.opened = undefined;
    return id;
  }

  private setFilters(change: Partial<Filters>) {
    this.mem.filters = {...this.filters, ...change};
    this.changed();
  }

  private async genreNames(titles: Title[]): Promise<{id: string; name: string}[]> {
    const carried = new Set(titles.filter((t) => !t.apart).flatMap((t) => t.genres));
    if (!carried.size) return [];
    const list = JSON.stringify([...carried]);
    const rows = await this.o.replica.read((db) =>
      db.all(
        `SELECT ${uuid('id')} AS id, name FROM genre WHERE id IN ` +
          "(SELECT unhex(value, '-') FROM json_each(?))",
        [list],
      ),
    );
    return rows
      .map((r) => ({id: String(r.id), name: String(r.name)}))
      .sort((a, b) => natural(a.name, b.name));
  }

  private changed() {
    this.listeners.forEach((l) => l());
  }
}
