// Search: the server's answer to the typed text, as sections of tiles. The
// device's SQLite has no full-text index, so the server finds; the replica
// leaves out what it lacks and marks what the profile has watched. The last
// answer is kept, since a pushed screen takes the tab down.
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {title as itemTitle} from '@rabbit-ears/core/data';
import {SEARCH_DEBOUNCE_MS} from '@rabbit-ears/core/copy';
import {episodeSubOut, plural, videoSub} from '@rabbit-ears/core/format';
import {containerStep, titleStep, type WatchStep} from '@rabbit-ears/core/watched';
import {ReplicaEmpty, type Replica} from '../sync/replica';
import {readTitles, type Title} from './library';

type Result = Schemas['SearchResult'];

export type Section =
  | 'movies'
  | 'tv'
  | 'songs'
  | 'albums'
  | 'artists'
  | 'videos'
  | 'channels'
  | 'people';

/** The sections in the order they show, as on Apple TV. */
export const SECTIONS: {key: Section; title: string}[] = [
  {key: 'movies', title: 'Movies'},
  {key: 'tv', title: 'TV'},
  {key: 'songs', title: 'Songs'},
  {key: 'albums', title: 'Albums'},
  {key: 'artists', title: 'Artists'},
  {key: 'videos', title: 'Videos'},
  {key: 'channels', title: 'Channels'},
  {key: 'people', title: 'People'},
];

/** One match: what its tile draws and where it opens. */
export interface Hit {
  id: string;
  title: string;
  line: string;
  /** Server-relative. */
  art?: string;
  shape: 'poster' | 'square' | 'wide' | 'round';
  route: {name: string; params: {id: string}};
  /** How much is watched, for the corner mark; a watched one has none. */
  step?: WatchStep;
  progress?: number;
}

// A pushed screen takes the tab down, so the hit opened waits here until the tab draws again.
const opening = new Map<string, string>();

export const forgetSearchMemory = () => opening.clear();

const LIMIT = 20;
const QUERY_MAX = 200;
export const UNAVAILABLE = 'Search isn’t available right now.';

export interface SearchOptions {
  api: Api;
  replica: Replica;
  /** The server's origin, which keys the kept answer with the profile. */
  base: string;
  profileId: string;
  /** The pause after the last keystroke before asking, in milliseconds; SEARCH_DEBOUNCE_MS when omitted. */
  delay?: number;
  /** Told of a failure that is none of the server's. */
  fail?: (context: string, e: unknown) => void;
}

interface Kept {
  query: string;
  result: Result;
}

export class SearchModel {
  /** The text in the field, as typed. */
  query = '';
  hits: Partial<Record<Section, Hit[]>> = {};
  /** The server answered the query, even with nothing. */
  answered = false;
  searching = false;
  error: string | undefined;
  private runs = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private request: AbortController | undefined;
  private release: (() => void) | undefined;
  private listeners = new Set<() => void>();

  constructor(private o: SearchOptions) {}

  private get key() {
    return `search:${this.o.base}:${this.o.profileId}`;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The sections with matches, in order. */
  get sections(): Section[] {
    return SECTIONS.map((s) => s.key).filter((k) => this.hits[k]?.length);
  }

  /** Takes the text and asks once the typing pauses; resolves when its answer lands or newer text replaces it. */
  type(text: string): Promise<void> {
    this.query = text;
    this.cancel();
    this.runs++;
    const q = text.trim().slice(0, QUERY_MAX);
    if (!q) {
      this.show(undefined, new Map());
      this.error = undefined;
      this.searching = false;
      this.changed();
      return Promise.resolve();
    }
    this.changed();
    return new Promise((resolve) => {
      this.release = resolve;
      this.timer = setTimeout(() => {
        this.release = undefined;
        this.run(q).then(resolve, (e) => {
          this.searching = false;
          this.error = UNAVAILABLE;
          this.changed();
          this.o.fail?.('search.run', e);
          resolve();
        });
      }, this.o.delay ?? SEARCH_DEBOUNCE_MS);
    });
  }

  /** The kept answer of the last search, drawn with the replica's marks. */
  async restore(): Promise<void> {
    const text = await this.o.replica.kept(this.key);
    let kept: Kept | undefined;
    try {
      kept = text ? JSON.parse(text) : undefined;
    } catch {
      return;
    }
    if (!kept || this.query) return;
    const mine = ++this.runs;
    const {result, marks} = await this.local(kept.result);
    if (mine !== this.runs) return;
    this.query = kept.query;
    this.show(result, marks);
    this.changed();
  }

  /** Remembers the hit opened, for the tab to come back to. */
  opened(id: string) {
    opening.set(this.key, id);
  }

  takeFocus(): string | undefined {
    const id = opening.get(this.key);
    opening.delete(this.key);
    return id;
  }

  private cancel() {
    clearTimeout(this.timer);
    this.release?.();
    this.release = undefined;
    this.request?.abort();
  }

  private async run(q: string) {
    const mine = ++this.runs;
    this.searching = true;
    this.error = undefined;
    this.changed();
    const request = (this.request = new AbortController());
    let found: Result;
    try {
      found = await ok(
        this.o.api.GET('/search', {params: {query: {q, limit: LIMIT}}, signal: request.signal}),
      );
    } catch {
      if (mine !== this.runs) return;
      const kept = await this.kept();
      const same = kept?.query === q ? await this.local(kept.result) : undefined;
      if (mine !== this.runs) return;
      this.show(same?.result, same?.marks ?? new Map());
      this.error = UNAVAILABLE;
      this.searching = false;
      this.changed();
      return;
    }
    if (mine !== this.runs) return;
    const {result, marks} = await this.local(found);
    if (mine !== this.runs) return;
    this.show(result, marks);
    this.searching = false;
    this.changed();
    await this.o.replica.keep(this.key, JSON.stringify({query: q, result: found}));
  }

  private async kept(): Promise<Kept | undefined> {
    try {
      const text = await this.o.replica.kept(this.key);
      return text ? JSON.parse(text) : undefined;
    } catch {
      return undefined;
    }
  }

  /** found without the movies, shows and episodes the replica lacks, and the replica's marks of the rest; before the first snapshot, as it is. */
  private async local(found: Result): Promise<{result: Result; marks: Map<string, Title>}> {
    const ids = [...found.movies, ...found.shows, ...found.episodes].map((i) => i.id);
    let titles: Title[];
    try {
      titles = await readTitles(this.o.replica, this.o.profileId, {ids});
    } catch (e) {
      if (e instanceof ReplicaEmpty) return {result: found, marks: new Map()};
      throw e;
    }
    const marks = new Map(titles.map((t) => [t.id, t]));
    const held = <T extends {id: string}>(list: T[]) => list.filter((i) => marks.has(i.id));
    return {
      result: {
        ...found,
        movies: held(found.movies),
        shows: held(found.shows),
        episodes: held(found.episodes),
      },
      marks,
    };
  }

  private show(result: Result | undefined, marks: Map<string, Title>) {
    this.answered = !!result;
    this.hits = result ? hitsOf(result, marks) : {};
  }

  private changed() {
    this.listeners.forEach((l) => l());
  }
}

type Item = Schemas['Item'];

function hitsOf(r: Result, marks: Map<string, Title>): Partial<Record<Section, Hit[]>> {
  const item = (i: Item): Hit => {
    const mark = marks.get(i.id);
    return {
      id: i.id,
      title: itemTitle(i),
      line: i.kind === 'episode' ? episodeSubOut(i, i.showTitle) : mark?.line ?? '',
      art: i.posterUrl,
      shape: 'poster',
      route: {name: 'detail', params: {id: i.id}},
      step: mark?.step,
      progress: mark?.progress,
    };
  };
  const open = (name: string, id: string) => ({name, params: {id}});
  return {
    movies: r.movies.map(item),
    tv: [...r.episodes, ...r.shows].map(item),
    songs: r.songs.map((s) => ({
      id: s.id,
      title: s.title,
      line: `${s.artistName} · ${s.albumTitle}`,
      art: s.posterUrl,
      shape: 'square',
      route: open('album', s.albumId),
    })),
    albums: r.albums.map((a) => ({
      id: a.id,
      title: a.title,
      line: a.artistName,
      art: a.posterUrl,
      shape: 'square',
      route: open('album', a.id),
    })),
    artists: r.artists.map((a) => ({
      id: a.id,
      title: a.name,
      line: plural(a.albumCount, 'album'),
      art: a.posterUrl,
      shape: 'round',
      route: open('artist', a.id),
    })),
    videos: r.videos.map((v) => ({
      id: v.id,
      title: v.title,
      line: videoSub(v, true),
      art: v.posterUrl,
      shape: 'wide',
      route: open('video', v.id),
      step: titleStep(v.watched, v.positionMs, v.durationMs),
      progress:
        !v.watched && v.positionMs > 0 && v.durationMs
          ? Math.min(1, v.positionMs / v.durationMs)
          : undefined,
    })),
    channels: r.channels.map((c) => ({
      id: c.id,
      title: c.title,
      line: plural(c.videoCount, 'video'),
      art: c.posterUrl,
      shape: 'round',
      route: open('channel', c.id),
      step:
        c.watchStep ??
        containerStep({
          total: c.videoCount,
          watched: c.videoCount - c.unwatchedCount,
          started: false,
        }),
    })),
    people: r.people.map((p) => ({
      id: p.id,
      title: p.name,
      line: '',
      art: p.headshotUrl,
      shape: 'round',
      route: open('person', p.id),
    })),
  };
}
