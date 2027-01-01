// Requests: what the server offers to ask for (TMDB's rows, a search, a title's page) and what this
// profile has asked. All of it is read from and written to the server as it is asked of the
// model, never kept, so a screen out of reach says it needs the connection.
import {ApiError, ok, type Api, type Schemas} from '@rabbit-ears/core';
import {SEARCH_DEBOUNCE_MS} from '@rabbit-ears/core/copy';
import {join, plural} from '@rabbit-ears/core/format';
import type {Replica} from '../sync/replica';
import {NEEDS_CONNECTION} from './account';
import {followKinds, hasFeature} from './features';
import {REQUEST_STATUSES, TITLE_KINDS, known} from './known';
import {readTitles} from './library';

export type DiscoverTitle = Schemas['DiscoverTitle'];
export type DiscoverDetails = Schemas['DiscoverDetails'] & {reason?: string};
export type MediaRequest = Schemas['MediaRequest'];
export type Status = Schemas['MediaRequestStatus'];
type Kind = Schemas['TitleKind'];

/** The screens of Requests, which leave the stack together when requests turn off. */
export const REQUEST_ROUTES = ['requests', 'request-title'];

export const REQUEST_WITHDRAW = 'request-withdraw';

export const STATUS_LABEL: Record<Status, string> = {
  pending: 'Requested',
  approved: 'Approved',
  processing: 'Processing',
  failed: 'Failed',
  declined: 'Declined',
  available: 'Available',
};

export const ALREADY_AVAILABLE = 'This title is already in the library.';
export const DECLINED = 'This title’s request was declined.';
export const SEARCH_UNAVAILABLE = 'Search is unavailable right now. Try again in a moment.';
export const REQUESTS_OFF = 'Requests are turned off.';
export const NONE_YET = 'You have not requested anything yet.';
export const SEARCH_PLACEHOLDER = 'Search movies and TV to request';

const ROW_LABELS: Record<string, string> = {
  trending: 'Trending',
  popular_movies: 'Popular movies',
  popular_shows: 'Popular shows',
  upcoming_movies: 'Upcoming movies',
  upcoming_shows: 'Upcoming shows',
};

/** A status as this build knows it; a value a newer server adds is none. */
export const statusOf = (raw: unknown): Status | undefined => known(REQUEST_STATUSES, raw);

/** What a page shows of a title's state: in the library, else its request's status. */
export const stateOf = (t: {itemId?: string; request?: {status: unknown}}): Status | undefined =>
  t.itemId ? 'available' : statusOf(t.request?.status);

const kindOf = (raw: unknown): Kind | undefined => known(TITLE_KINDS, raw);
const kindLabel = (kind: string) => (kind === 'movie' ? 'Movie' : 'TV');

/** "Movie · 2026" or "TV · 2019". */
export const captionOf = (t: {kind: string; releaseDate?: string}) =>
  join(kindLabel(t.kind), t.releaseDate?.slice(0, 4));

/** Whether Requests is offered: requests on for the profile, at a server that lists request-withdraw. */
export type Entry = 'hidden' | 'offline' | 'open';

/**
 * The profile menu's Requests: hidden unless Me says requests are on and the server, when its
 * Health was read this launch, lists request-withdraw; disabled while the server does not answer.
 */
export function entryOf(
  me: {requests?: boolean} | undefined,
  health: unknown,
  online: boolean,
): Entry {
  if (!me?.requests) return 'hidden';
  if (health !== undefined && !hasFeature(health, REQUEST_WITHDRAW)) return 'hidden';
  return online ? 'open' : 'offline';
}

/** The route that opens a title: the library's own page when the replica has it, else the request page. */
export function titleRoute(
  t: {kind: string; tmdbId: number; itemId?: string},
  held: ReadonlySet<string>,
): {name: string; params: Record<string, string>} {
  return t.itemId && held.has(t.itemId)
    ? {name: 'detail', params: {id: t.itemId}}
    : {name: 'request-title', params: {kind: t.kind, id: String(t.tmdbId)}};
}

/** Which of ids the profile's replica holds as titles; none before the first snapshot. */
export async function heldIds(
  replica: Replica | undefined,
  profileId: string | undefined,
  ids: (string | undefined)[],
): Promise<Set<string>> {
  const wanted = [...new Set(ids.filter((i): i is string => !!i))];
  if (!replica || !profileId || !wanted.length) return new Set();
  try {
    return new Set((await readTitles(replica, profileId, {ids: wanted})).map((t) => t.id));
  } catch {
    return new Set();
  }
}

/** The words for a failed ask: the server's own code where it has a message here, else its reason. */
export function requestError(e: unknown): string {
  if (!(e instanceof ApiError)) return NEEDS_CONNECTION;
  if (e.code === 'available') return ALREADY_AVAILABLE;
  if (e.code === 'request_declined') return DECLINED;
  if (e.code === 'requests_off') return REQUESTS_OFF;
  return e.message;
}

export interface Row {
  id: string;
  label: string;
  titles: DiscoverTitle[];
}

/** The rows with titles, labeled; an id this build doesn't know is its own label, and a title of a kind it doesn't is left out. */
export function rowsOf(rows: Schemas['DiscoverRow'][]): Row[] {
  return rows
    .map((r) => ({
      id: r.id,
      label: ROW_LABELS[r.id] ?? r.id,
      titles: r.titles.filter((t) => kindOf(t.kind)),
    }))
    .filter((r) => r.titles.length);
}

export interface RequestsOptions {
  api: Api;
  replica?: Replica;
  profileId?: string;
  /** Told of a refusal of requests as off, which Me says too once it is read again. */
  off?: () => void;
}

/** What each screen's model shares: listeners, and what a failed call says of the connection. */
abstract class Store {
  /** The server did not answer the last call. */
  offline = false;
  private listeners = new Set<() => void>();

  constructor(protected o: RequestsOptions) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  protected changed() {
    this.listeners.forEach((l) => l());
  }

  /** Reads a call's failure: the server's answer or none, and a refusal of requests as off. */
  protected failed(e: unknown): string {
    this.offline = !(e instanceof ApiError);
    if (e instanceof ApiError && e.code === 'requests_off') this.o.off?.();
    return requestError(e);
  }

  /** The library ids of titles, as the replica has them now. */
  protected held(titles: {itemId?: string}[]) {
    return heldIds(
      this.o.replica,
      this.o.profileId,
      titles.map((t) => t.itemId),
    );
  }
}

/** Browse: TMDB's rows, or what the typed query finds. */
export class BrowseModel extends Store {
  rows: Row[] | undefined;
  /** The text in the field, as typed. */
  query = '';
  /** The answer to the query, grouped as shown; none until it is answered. */
  found: {movies: DiscoverTitle[]; shows: DiscoverTitle[]; q: string} | undefined;
  searching = false;
  error: string | undefined;
  /** Library ids of the titles drawn that the replica holds. */
  inLibrary: ReadonlySet<string> = new Set();
  private runs = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private abort: AbortController | undefined;
  private release: (() => void) | undefined;
  private listing = 0;

  constructor(private p: RequestsOptions & {delay?: number}) {
    super(p);
  }

  /** Reads the rows, or the query's answer again, leaving what shows until the new answer lands. */
  async refresh(): Promise<void> {
    const q = this.query.trim();
    if (q) return this.ask(q, true);
    const mine = ++this.listing;
    try {
      const {rows} = await ok(this.o.api.GET('/discover'));
      if (mine !== this.listing) return;
      const next = rowsOf(rows);
      this.inLibrary = await this.held(next.flatMap((r) => r.titles));
      this.rows = next;
      this.offline = false;
      this.error = undefined;
    } catch (e) {
      if (mine !== this.listing) return;
      const message = this.failed(e);
      if (!this.rows) this.error = message;
    }
    this.changed();
  }

  /** Takes the text and asks once the typing pauses; resolves when its answer lands or newer text replaces it. */
  type(text: string): Promise<void> {
    this.query = text;
    this.cancel();
    this.runs++;
    const q = text.trim();
    if (!q) {
      this.found = undefined;
      this.error = undefined;
      this.searching = false;
      this.changed();
      return this.refresh();
    }
    this.changed();
    return new Promise((resolve) => {
      this.release = resolve;
      this.timer = setTimeout(() => {
        this.release = undefined;
        this.ask(q, false).then(resolve);
      }, this.p.delay ?? SEARCH_DEBOUNCE_MS);
    });
  }

  private cancel() {
    clearTimeout(this.timer);
    this.release?.();
    this.release = undefined;
    this.abort?.abort();
  }

  /** A newer ask, or newer text, makes this answer stale: it lands nowhere. */
  private async ask(q: string, quiet: boolean) {
    const mine = ++this.runs;
    if (!quiet) {
      this.searching = true;
      this.error = undefined;
      this.changed();
    }
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    try {
      const {titles} = await ok(
        this.o.api.GET('/discover/search', {params: {query: {q}}, signal: abort.signal}),
      );
      if (mine !== this.runs) return;
      const usable = titles.filter((t) => kindOf(t.kind));
      this.inLibrary = await this.held(usable);
      if (mine !== this.runs) return;
      this.found = {
        movies: usable.filter((t) => t.kind === 'movie'),
        shows: usable.filter((t) => t.kind === 'show'),
        q,
      };
      this.offline = false;
      this.error = undefined;
    } catch (e) {
      if (mine !== this.runs) return;
      const message = this.failed(e);
      if (!quiet || !this.found) {
        this.found = undefined;
        this.error =
          e instanceof ApiError && e.code === 'upstream_unavailable' ? SEARCH_UNAVAILABLE : message;
      }
    }
    this.searching = false;
    this.changed();
  }
}

/** A title's page: what it is, what the library and the requests say of it, and asking for it. */
export class TitleModel extends Store {
  d: DiscoverDetails | undefined;
  /** The library's page for the title is in the replica. */
  inLibrary = false;
  loaded = false;
  error: string | undefined;
  /** What the last Request said of why it failed, under the button. */
  sendError: string | undefined;
  partsError: string | undefined;
  sending = false;
  sendingParts = false;
  picked: ReadonlySet<number> = new Set();
  pickedParts: ReadonlySet<number> = new Set();
  private reads = 0;

  constructor(o: RequestsOptions, readonly kind: Kind, readonly tmdbId: number) {
    super(o);
  }

  /** Reads the page; what shows stays until the answer lands, and a failure keeps it. */
  async load(): Promise<void> {
    const mine = ++this.reads;
    const api = this.o.api;
    try {
      const params = {params: {path: {tmdbId: this.tmdbId}}};
      const t = await ok(
        this.kind === 'movie'
          ? api.GET('/discover/movies/{tmdbId}', params)
          : api.GET('/discover/shows/{tmdbId}', params),
      );
      // The request's own page holds the reason; a reader who may not see it goes without.
      const why = t.request && ['declined', 'failed'].includes(t.request.status);
      const reason = why
        ? await ok(
            api.GET('/requests/{requestId}', {params: {path: {requestId: t.request!.id}}}),
          ).then(
            (r) => r.reason,
            () => undefined,
          )
        : undefined;
      const held = await this.held([t]);
      if (mine !== this.reads) return;
      this.d = {...t, reason};
      this.inLibrary = !!t.itemId && held.has(t.itemId);
      this.offline = false;
      this.error = undefined;
    } catch (e) {
      if (mine !== this.reads) return;
      const message = this.failed(e);
      if (!this.d) this.error = message;
    }
    this.loaded = true;
    this.changed();
  }

  get status(): Status | undefined {
    return statusOf(this.d?.request?.status);
  }

  /** A declined request closes the seasons. */
  get closed() {
    return this.status === 'declined';
  }

  /** The library has it, or a request holds it; a movie that left the library after `available` is open again. */
  holds = (p: DiscoverTitle) =>
    !!p.itemId || (!!p.request && statusOf(p.request.status) !== 'available');

  get openSeasons() {
    return (this.d?.seasons ?? []).filter((s) => !s.available && !s.requested);
  }

  get fresh() {
    return this.openSeasons.filter((s) => this.picked.has(s.number));
  }

  get parts(): DiscoverTitle[] {
    return this.d?.collection?.parts ?? [];
  }

  get openParts() {
    return this.parts.filter((p) => !this.holds(p));
  }

  get freshParts() {
    return this.openParts.filter((p) => this.pickedParts.has(p.tmdbId));
  }

  /** What leads the page: the library's own page, a state, or the Request button of a movie. */
  get lead(): 'library' | Status | 'ask' | undefined {
    const d = this.d;
    if (!d) return undefined;
    if (d.itemId) return this.inLibrary ? 'library' : 'available';
    const status = this.status;
    // A movie shows any request that still holds it; a show, whose seasons say the rest, only a dead end.
    if (
      status &&
      (this.kind === 'movie' ? status !== 'available' : this.closed || status === 'failed')
    )
      return status;
    return this.kind === 'movie' ? 'ask' : undefined;
  }

  toggle(n: number) {
    this.picked = flip(this.picked, n);
    this.changed();
  }

  togglePart(id: number) {
    this.pickedParts = flip(this.pickedParts, id);
    this.changed();
  }

  selectSeasons(all: boolean) {
    this.picked = new Set(all ? this.openSeasons.map((s) => s.number) : []);
    this.changed();
  }

  selectParts(all: boolean) {
    this.pickedParts = new Set(all ? this.openParts.map((p) => p.tmdbId) : []);
    this.changed();
  }

  /** Asks for the movie, or the picked seasons of the show; a second press while one is sent does nothing. */
  async send(): Promise<void> {
    if (this.sending) return;
    const seasons = this.kind === 'show' ? this.fresh.map((s) => s.number) : undefined;
    if (this.kind === 'show' && !seasons?.length) return;
    this.sending = true;
    this.sendError = undefined;
    this.changed();
    try {
      this.record(
        await ok(
          this.o.api.POST('/requests', {
            body: {kind: this.kind, tmdbId: this.tmdbId, ...(seasons && {seasons})},
          }),
        ),
      );
      this.offline = false;
    } catch (e) {
      this.sendError = this.failed(e);
      this.conflict(e);
    }
    this.sending = false;
    this.changed();
  }

  /** One request per picked movie, in turn, each shown as it lands; the first refusal is said after the rest are tried. */
  async sendParts(): Promise<void> {
    if (this.sendingParts) return;
    const ids = this.freshParts.map((p) => p.tmdbId);
    if (!ids.length) return;
    this.sendingParts = true;
    this.partsError = undefined;
    this.changed();
    let failed: unknown;
    for (const id of ids) {
      try {
        this.record(await ok(this.o.api.POST('/requests', {body: {kind: 'movie', tmdbId: id}})));
        this.offline = false;
        this.changed();
      } catch (e) {
        failed ??= e;
      }
    }
    if (failed === undefined) this.pickedParts = new Set();
    else {
      this.partsError = this.failed(failed);
      this.conflict(failed);
    }
    this.sendingParts = false;
    this.changed();
  }

  /** Puts a new request on the page: on the title, its seasons, and its row in the collection. */
  private record(r: MediaRequest) {
    const d = this.d;
    if (!d) return;
    const held = {id: r.id, status: r.status, mine: true};
    const self = r.tmdbId === d.tmdbId;
    this.d = {
      ...d,
      ...(self && {
        request: held,
        seasons: d.seasons.map((s) => ({
          ...s,
          requested: r.seasons.some((x) => x.number === s.number),
        })),
      }),
      ...(d.collection && {
        collection: {
          ...d.collection,
          parts: d.collection.parts.map((p) => (p.tmdbId === r.tmdbId ? {...p, request: held} : p)),
        },
      }),
    };
  }

  /** A conflict means the title's state changed under the page. */
  private conflict(e: unknown) {
    if (e instanceof ApiError && e.status === 409) this.load();
  }
}

const flip = (set: ReadonlySet<number>, n: number) => {
  const next = new Set(set);
  if (!next.delete(n)) next.add(n);
  return next;
};

/** My requests: the profile's own, as the server lists them, newest first. */
export class MineModel extends Store {
  items: MediaRequest[] | undefined;
  error: string | undefined;
  /** Library ids of the requests drawn that the replica holds. */
  inLibrary: ReadonlySet<string> = new Set();
  private withdrawing = new Set<string>();
  private reads = 0;

  async load(): Promise<void> {
    const mine = ++this.reads;
    try {
      const {items} = await ok(this.o.api.GET('/requests', {params: {query: {mine: true}}}));
      const usable = items.filter((r) => kindOf(r.kind));
      const held = await this.held(usable);
      if (mine !== this.reads) return;
      this.items = usable;
      this.inLibrary = held;
      this.offline = false;
      this.error = undefined;
    } catch (e) {
      if (mine !== this.reads) return;
      const message = this.failed(e);
      if (!this.items) this.error = message;
    }
    this.changed();
  }

  /** The route a row opens: the library's page for an available title it holds, else the request page. */
  route(r: MediaRequest) {
    return titleRoute(
      {kind: r.kind, tmdbId: r.tmdbId, itemId: r.status === 'available' ? r.itemId : undefined},
      this.inLibrary,
    );
  }

  /** Withdraws the profile's own ask and removes its row; a second press while it is sent does nothing. */
  async withdraw(id: string): Promise<void> {
    if (this.withdrawing.has(id)) return;
    this.withdrawing.add(id);
    this.error = undefined;
    try {
      await ok(
        this.o.api.DELETE('/requests/{requestId}', {
          params: {path: {requestId: id}, query: {withdraw: true}},
        }),
      );
      this.items = this.items?.filter((r) => r.id !== id);
      this.offline = false;
    } catch (e) {
      this.error = this.failed(e);
      // The server's refusal may be because the row is gone; no answer says nothing of it.
      if (e instanceof ApiError) this.load();
    }
    this.withdrawing.delete(id);
    this.changed();
  }
}

/** "2 of 3 seasons available", for a request that holds seasons. */
export const seasonsLine = (r: MediaRequest): string | undefined =>
  r.seasons.length
    ? `${r.seasons.filter((s) => s.available).length} of ${plural(
        r.seasons.length,
        'season',
      )} available`
    : undefined;

/**
 * Hears the server's request events until the function returned is called: each batch, and a
 * resync, tells refresh to read again, whatever the change was.
 */
export function followRequests(api: Api, refresh: () => void): () => void {
  return followKinds(api, ['request'], {
    onEvents: (events) => {
      if (!events.length || events.some((e) => e.kind === 'request')) refresh();
    },
  });
}
