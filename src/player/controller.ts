// The video player as the screen sees it: what plays and how it is going.
// It drives an Output, keeps one playback session with the server, follows a
// station's schedule or a Watch together's shared state, and at the end
// offers what plays next. It knows no screen.
import './intl';
import {ApiError, ok, type Api, type Schemas} from '@rabbit-ears/core';
import {title as itemTitle, epTitle} from '@rabbit-ears/core/data';
import {join} from '@rabbit-ears/core/format';
import {
  AUTO,
  initialPick,
  networkQuality,
  type Pick,
  type Quality,
  type Stream,
} from '@rabbit-ears/core/quality';
import {
  caption,
  programTitle,
  tuneIn,
  untilMs,
  type OnAir,
  type Tuned,
} from '@rabbit-ears/core/stations';
import {Sync, quit, type Port, type Together} from '@rabbit-ears/core/together';
import {network, snapshot, type Env} from './capabilities';
import {cueAt, parseCues, type Cue} from './cues';
import type {Output, OutputState} from './player';
import {chapterList, type Chapter} from './scrub';
import {PlaybackSession, type ItemStart, type Start} from './session';

/** off, the forced track the server always sends, or a subtitle track's id. */
export type SubtitleChoice = 'off' | 'forced' | string;

export type Phase =
  | 'starting'
  | 'playing'
  /** A station with nothing on; lines say what and when. */
  | 'off-air'
  | 'up-next'
  | 'failed'
  | 'closed';

/** What plays next once a title ends; the screen's card counts down to it. */
export interface UpNextCard {
  title: string;
  start: ItemStart;
}

/** What the route was given; every value a string. */
export type Params = Record<string, string | undefined>;

export interface ControllerOptions {
  api: Api;
  /** The server's origin, which stream and sidecar paths are relative to. */
  base: string;
  profile: Schemas['Account'];
  output: Output;
  env: Env;
  params: Params;
  fetchText?: (url: string) => Promise<string>;
  report?: (context: string, e: unknown) => void;
  /** What this device is called in copy. */
  device?: string;
  /** A station the tune screen already tuned in to: its session plays first, unstarted again. */
  tuned?: Tuned<Schemas['StationPlayback'] | undefined>;
  /** The title's Watch together, which keeps the player in step once attached. */
  shared?: SharedTogether;
}

/** The part of the details' TogetherModel the player uses. */
export interface SharedTogether {
  current: Together | undefined;
  ending: {notice?: string} | undefined;
  attach(port: Port): Sync | undefined;
  detach(): void;
  leave(): Promise<void>;
  endForAll(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

const REPORT_MS = 10_000;
/** setTimeout's longest wait; a later instant is read again when the station is next tuned. */
const MAX_TIMER = 2 ** 31 - 1;

export class PlayerController {
  phase: Phase = 'starting';
  title = '';
  /** The line under the title: an episode's code and name, or the station's program. */
  line = '';
  error: string | undefined;
  /** A station off the air: what it says instead. */
  offAir: string[] = [];
  stream: Stream | undefined;
  /** A pick in flight, shown on the quality button. */
  adjusting = false;
  subtitle: SubtitleChoice = 'forced';
  subtitleTracks: Schemas['Track'][] = [];
  /** The file's chapters, in start order; none under two. */
  chapters: Chapter[] = [];
  pick: Pick = 'auto';
  upNext: UpNextCard | undefined;
  /** What Next plays now, ahead of the end. */
  next: ItemStart | undefined;
  together: Together | undefined;
  /** Set when the player should close: the screen pops itself. */
  done = false;
  /** A word for the viewer after a Watch together ends. */
  notice: string | undefined;

  private session: PlaybackSession | undefined;
  private start: Start;
  private cues: Cue[] = [];
  private cueLoads = 0;
  private reporter: ReturnType<typeof setInterval> | undefined;
  private wake: ReturnType<typeof setTimeout> | undefined;
  private sync: Sync | undefined;
  private offShared: (() => void) | undefined;
  private played = false;
  private buffering = false;
  private stopped = false;
  private listeners = new Set<() => void>();
  private off: () => void;
  private fetchText: (url: string) => Promise<string>;

  constructor(private o: ControllerOptions) {
    this.start = startOf(o.params, o.profile.id, this.snap);
    if (o.params.subtitle) this.subtitle = o.params.subtitle;
    this.fetchText = o.fetchText ?? ((url) => fetch(url).then((r) => r.text()));
    this.off = o.output.subscribe((e) => this.heard(e.state, e.reason));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get live(): boolean {
    return this.stream?.live === true;
  }

  /** The cue on screen at positionMs. */
  cue(positionMs: number): string | undefined {
    return this.subtitle === 'off' ? undefined : cueAt(this.cues, positionMs);
  }

  async open() {
    try {
      if ('stationId' in this.start) return await this.tune();
      if (this.o.params.together) await this.join(this.o.params.together);
      await Promise.all([this.name(this.start.itemId), this.begin(this.start)]);
      this.bg(this.findNext());
    } catch (e) {
      this.fail(e);
    }
  }

  // Viewer actions ---------------------------------------------------------

  togglePlay() {
    if (this.live || this.phase !== 'playing') return;
    const out = this.o.output;
    if (out.paused()) out.play();
    else out.pause();
    this.sync?.local();
    this.changed();
  }

  /** One seek, which Watch together sends to the others too. */
  seek(ms: number) {
    if (this.live || !this.stream) return;
    const out = this.o.output;
    out.seek(Math.max(0, Math.min(ms, out.durationMs() ?? ms)));
    out.play();
    this.sync?.local();
    this.changed();
  }

  async selectSubtitles(choice: SubtitleChoice) {
    this.subtitle = choice;
    this.changed();
    const s = this.session;
    if (!s) return;
    const sel = {
      audioTrackId: s.start.audioTrackId,
      subtitleTrackId: choice === 'off' || choice === 'forced' ? undefined : choice,
    };
    await this.update(() => s.tracks(sel, this.o.output.positionMs()));
    await this.loadCues();
  }

  async selectQuality(pick: Pick) {
    const s = this.session;
    if (!s || pick === this.pick) return;
    this.pick = pick;
    const q: Quality = networkQuality(pick, s.stream.rungs);
    await this.update(() => s.network(network(this.o.env, q), this.o.output.positionMs()));
  }

  /** Play now on the Up next card, or Next ahead of the end. */
  async playNext(start = this.upNext?.start ?? this.next) {
    if (!start) return;
    await this.endSession();
    this.start = start;
    this.upNext = undefined;
    this.next = undefined;
    this.cues = [];
    this.phase = 'starting';
    this.changed();
    try {
      await Promise.all([this.name(start.itemId), this.begin(start)]);
      this.bg(this.findNext());
    } catch (e) {
      this.fail(e);
    }
  }

  /** Cancel on the Up next card: the player closes. */
  cancelUpNext() {
    this.upNext = undefined;
    this.finish();
  }

  /** What closing says while others watch together; undefined closes at once. */
  get stillWatching(): string | undefined {
    const wt = this.together;
    if (!wt || this.stopped) return undefined;
    const others = wt.members.filter((m) => m.present && !m.thisDevice);
    return others.length ? `${others.map((m) => m.name).join(', ')} still watching` : undefined;
  }

  /** Back out: ends the session at its position and releases the player. */
  async close(scope: 'self' | 'everyone' = 'self') {
    if (this.stopped) return;
    const at = this.phase === 'playing' ? this.o.output.positionMs() : undefined;
    this.stopped = true;
    this.phase = 'closed';
    clearTimeout(this.wake);
    const shared = this.o.shared;
    if (this.offShared && shared) {
      this.offShared();
      await (scope === 'everyone' ? shared.endForAll() : shared.leave()).catch(() => {});
      shared.detach();
    } else if (this.sync) await this.sync.leave(scope).catch(() => {});
    else if (this.together) await quit(this.o.api, this.together.id, scope).catch(() => {});
    await this.endSession(at);
    this.off();
    await this.o.output.stop().catch(() => {});
  }

  // Playback ---------------------------------------------------------------

  private snap = (q?: Quality) => snapshot(this.o.env, q ?? qualityOf(this.pick));

  private async begin(start: Start) {
    const s = new PlaybackSession(this.o.api, start);
    this.session = s;
    const stream = await s.begin();
    // Closed while the server was starting it: end the session, never play it.
    if (this.stopped || this.session !== s) {
      await s.end().catch(() => {});
      return;
    }
    this.pick = initialPick(stream);
    // A Watch together waits held for its shared state to start it.
    await this.load(stream, !!this.together);
    this.reporter ??= setInterval(() => this.bg(this.tick()), REPORT_MS);
    if (this.together) this.follow();
    this.bg(this.loadTracks(stream));
  }

  private async load(stream: Stream, paused = false) {
    this.stream = stream;
    this.played = false;
    this.phase = 'playing';
    this.error = undefined;
    this.changed();
    await this.o.output.load(
      {
        url: this.o.base + stream.streamUrl,
        kind: stream.streamKind,
        startMs: stream.positionMs,
        live: stream.live,
        bufferGoalSeconds: stream.bufferGoalSeconds,
      },
      paused,
    );
    await this.loadCues();
  }

  /** The file's subtitle tracks for the menu, read once per file. */
  private async loadTracks(stream: Stream) {
    if (this.subtitleTracks.length && this.stream?.mediaFileId === stream.mediaFileId) return;
    const file = await ok(
      this.o.api.GET('/media-files/{mediaFileId}', {
        params: {path: {mediaFileId: stream.mediaFileId}},
      }),
    ).catch(() => undefined);
    this.subtitleTracks = (file?.tracks ?? []).filter((t) => t.kind === 'subtitle' && !t.isForced);
    this.chapters = chapterList(file?.chapters ?? []);
    this.changed();
  }

  /** The chosen sidecar, or the forced one the server always sends. */
  private async loadCues() {
    const mine = ++this.cueLoads;
    this.cues = [];
    const stream = this.stream;
    if (!stream || this.subtitle === 'off') return this.changed();
    const sidecar =
      this.subtitle === 'forced'
        ? stream.sidecars.find((c) => c.forced)
        : stream.sidecars.find((c) => c.trackId === this.subtitle);
    if (!sidecar) return this.changed();
    try {
      const text = await this.fetchText(this.o.base + sidecar.url);
      if (mine === this.cueLoads) this.cues = parseCues(text);
    } catch (e) {
      this.o.report?.('player.subtitles', e);
    }
    this.changed();
  }

  /**
   * Sends one change; a restart plays the new stream from its position, a
   * paused one staying paused. An answer after close never plays.
   */
  private async update(send: () => Promise<Schemas['PlaybackUpdate']>) {
    this.adjusting = true;
    this.changed();
    try {
      const u = await send();
      if (this.stopped) return;
      if (u.action === 'restart') await this.load(u.stream, this.o.output.paused());
      else this.stream = u.stream;
    } catch (e) {
      this.fail(e);
    } finally {
      this.adjusting = false;
      this.changed();
    }
  }

  private async tick() {
    const s = this.session;
    if (!s || this.stopped || this.phase !== 'playing') return;
    const out = this.o.output;
    const t = out.telemetry();
    try {
      const u = await s.throughput({
        ...t,
        measuredBitrate: Math.round(t.measuredBitrate),
        bufferMs: Math.round(t.bufferMs),
        stallCount: 0,
        positionMs: Math.round(out.positionMs()),
      });
      if (!this.stopped && u.action === 'restart') await this.load(u.stream, out.paused());
    } catch (e) {
      // Telemetry never stops playback; the next tick tries again.
      this.o.report?.('player.report', e);
    }
  }

  private heard(state: OutputState, reason?: string) {
    if (this.stopped) return;
    if (state === 'playing') this.played = true;
    this.buffering = state === 'buffering';
    if (state === 'buffering' && this.played && this.session)
      this.bg(this.session.stalled(this.o.output.positionMs()));
    if (state === 'failed') this.bg(this.failed(reason ?? 'The player failed.'));
    if (state === 'ended') this.bg(this.ended());
    this.sync?.ready();
    this.changed();
  }

  /** The player refused the stream: the entry is marked bad and the next one plays. */
  private async failed(reason: string) {
    const s = this.session;
    if (!s) return;
    const at = this.o.output.positionMs();
    try {
      const u = await s.failed(at, reason);
      if (this.stopped) return;
      if (u) return await this.load(u.stream, false);
      this.o.report?.('player.fallback', new Error(`No entry played after: ${reason}`));
      this.fail(new ApiError(reason, 409));
    } catch (e) {
      this.fail(e);
    }
  }

  private async ended() {
    if (this.session?.station) {
      await this.endSession();
      return this.tune();
    }
    if (this.together) return this.finish();
    await this.endSession();
    const next = await this.askNext();
    if (this.stopped) return;
    if (!next) return this.finish();
    this.upNext = {title: next.title, start: next.start};
    this.phase = 'up-next';
    this.changed();
  }

  private async endSession(at = this.phase === 'playing' ? this.o.output.positionMs() : undefined) {
    clearInterval(this.reporter);
    this.reporter = undefined;
    const s = this.session;
    this.session = undefined;
    if (!s?.stream) return;
    await s.end(s.station ? undefined : at).catch((e) => this.o.report?.('player.end', e));
  }

  private finish() {
    this.done = true;
    this.changed();
  }

  private fail(e: unknown) {
    if (this.stopped) return;
    this.phase = 'failed';
    this.error =
      e instanceof ApiError && e.status === 409
        ? `This title can't play on this ${this.o.device ?? 'Fire TV'}.`
        : e instanceof Error
        ? e.message
        : String(e);
    this.changed();
  }

  // Titles and what follows -----------------------------------------------

  private async name(itemId: string) {
    const item = await ok(this.o.api.GET('/items/{itemId}', {params: {path: {itemId}}}));
    if (item.kind === 'episode') {
      this.title = item.showTitle ?? itemTitle(item);
      this.line = join(`S${item.seasonNumber ?? 0} E${item.episodeNumber ?? 0}`, epTitle(item));
    } else {
      this.title = itemTitle(item);
      this.line = '';
    }
    this.changed();
  }

  /** What Next plays; nothing in a Watch together, which plays one title for every member. */
  private async findNext() {
    if (this.together || 'stationId' in this.start) return;
    const n = await this.askNext().catch(() => undefined);
    if (!this.stopped) this.next = n?.start;
    this.changed();
  }

  /** A Shuffle's next row, else what the server plays next for the profile. */
  private async askNext(): Promise<{title: string; start: ItemStart} | undefined> {
    const cur = this.start as ItemStart;
    const base = {profileId: cur.profileId, snapshot: this.snap, positionMs: 0};
    const run = this.o.params.run?.split(',');
    if (run) {
      const at = run.indexOf(cur.itemId);
      const id = at >= 0 ? run[at + 1] : undefined;
      if (!id) return undefined;
      const item = await ok(this.o.api.GET('/items/{itemId}', {params: {path: {itemId: id}}}));
      return {title: itemTitle(item), start: {...base, itemId: id}};
    }
    const n = await ok(
      this.o.api.GET('/profiles/{profileId}/up-next/{itemId}', {
        params: {
          path: {profileId: cur.profileId, itemId: cur.itemId},
          query: {
            playlistId: cur.playlistId,
            collectionId: cur.playlistId ? undefined : cur.collectionId,
            index: cur.playlistId ? cur.index : undefined,
          },
        },
      }),
    );
    if (!n?.itemId) return undefined;
    return {
      title: n.title,
      start: {
        ...base,
        itemId: n.itemId,
        editionId: n.editionId,
        playlistId: cur.playlistId,
        index: n.index,
        collectionId: n.collectionId ?? cur.collectionId,
      },
    };
  }

  // Stations ---------------------------------------------------------------

  /** Plays what is on, or shows the station waiting until it asks again. */
  private async tune() {
    const start = this.start;
    if (!('stationId' in start) || this.stopped) return;
    clearTimeout(this.wake);
    this.phase = 'starting';
    this.changed();
    const s = new PlaybackSession(this.o.api, start);
    this.session = s;
    const station = await ok(
      this.o.api.GET('/stations/{stationId}', {params: {path: {stationId: start.stationId}}}),
    ).catch(() => undefined);
    if (station) this.title = station.name;
    const handed = this.o.tuned;
    this.o.tuned = undefined;
    let tuned;
    try {
      tuned =
        handed?.state === 'on_air' && handed.session
          ? {...handed, session: s.adopt(handed.session)}
          : await tuneIn(this.o.api, start.stationId, async () => {
              await s.begin();
              return {stream: s.stream, onAir: s.onAir};
            });
    } catch (e) {
      return this.fail(e);
    }
    if (this.stopped) {
      if (tuned.state === 'on_air') await s.end().catch(() => {});
      return;
    }
    this.onAir(tuned.onAir);
    if (tuned.state !== 'on_air') {
      this.session = undefined;
      this.phase = 'off-air';
      this.offAir = caption({kind: station?.kind ?? 'movies', onAir: tuned.onAir});
      this.changed();
      const wait = untilMs(tuned.resumesAt);
      if (wait !== undefined && wait <= MAX_TIMER)
        this.wake = setTimeout(() => this.bg(this.tune()), wait);
      return;
    }
    this.offAir = [];
    await this.load(tuned.session.stream);
    this.reporter ??= setInterval(() => this.bg(this.tick()), REPORT_MS);
  }

  /** Names what is on, and reads the station again when it changes. */
  private onAir(a: OnAir) {
    this.line = a.now ? programTitle(a.now) : '';
    this.changed();
    const at = untilMs(a.now?.endsAt ?? a.next?.startsAt);
    if (
      at === undefined ||
      at > MAX_TIMER ||
      !('stationId' in this.start) ||
      this.phase === 'off-air'
    )
      return;
    const stationId = this.start.stationId;
    clearTimeout(this.wake);
    this.wake = setTimeout(async () => {
      const st = await ok(
        this.o.api.GET('/stations/{stationId}', {params: {path: {stationId}}}),
      ).catch(() => undefined);
      if (st && !this.stopped && this.phase === 'playing') this.onAir(st.onAir);
    }, at);
  }

  // Watch together ---------------------------------------------------------

  private async join(id: string) {
    this.together = await ok(
      this.o.api.GET('/watch-together/{watchTogetherId}', {
        params: {path: {watchTogetherId: id}, query: {}},
      }),
    );
    const s = this.start as ItemStart;
    s.positionMs = this.together.effectivePositionMs;
  }

  private follow() {
    const wt = this.together;
    if (!wt || this.sync) return;
    const out = this.o.output;
    const port: Port = {
      paused: () => out.paused(),
      ms: () => out.positionMs(),
      play: () => out.play(),
      pause: () => out.pause(),
      seek: (ms) => out.seek(ms),
      transcoding: () => this.stream?.entry.videoAction === 'convert',
      jumped: (ms, drift) => this.bg(this.session?.syncJumped(ms, drift)),
      loaded: () =>
        this.phase !== 'playing' ? 'starting' : this.buffering ? 'buffering' : 'ready',
    };
    const shared = this.o.shared;
    const attached = shared?.attach(port);
    if (shared && attached) {
      this.sync = attached;
      this.offShared = shared.subscribe(() => {
        if (shared.current) this.together = shared.current;
        if (shared.ending && !this.stopped) {
          this.notice = shared.ending.notice;
          this.finish();
        }
        this.changed();
      });
      return;
    }
    this.sync = new Sync(this.o.api, wt, port, (next) => {
      this.together = next;
      if (next.status === 'ended' && !this.stopped) {
        this.notice = next.endedByName ? `${next.endedByName} ended Watch Together` : undefined;
        this.finish();
      }
      this.changed();
    });
    this.bg(this.sync.start());
  }

  /** Runs p on its own; what it throws is reported, never shown. */
  private bg(p: Promise<unknown> | undefined) {
    p?.catch((e) => this.o.report?.('player', e));
  }

  private changed() {
    this.listeners.forEach((l) => l());
  }
}

const qualityOf = (pick: Pick): Quality => (pick === 'auto' ? AUTO : {auto: false});

const num = (s?: string) => (s === undefined || s === '' ? undefined : Number(s));

/** The route's params as a session start. */
export function startOf(p: Params, profileId: string, snap: Start['snapshot']): Start {
  if (p.station) return {stationId: p.station, snapshot: snap};
  return {
    profileId,
    itemId: p.id ?? '',
    editionId: p.edition,
    audioTrackId: p.audio,
    positionMs: num(p.startMs),
    playlistId: p.playlist,
    collectionId: p.collection,
    index: num(p.index),
    snapshot: snap,
  };
}
