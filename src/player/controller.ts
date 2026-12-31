// The video player as the screen sees it: what plays and how it is going.
// It drives an Output, keeps one playback session with the server, follows a
// station's schedule or a Watch together's shared state, and at the end
// offers what plays next. It knows no screen.
import {WATCH_TOGETHER} from '@rabbit-ears/core/copy';
import {ApiError, ok, serverUrl, type Api, type Schemas, type ServerUrl} from '@rabbit-ears/core';
import {title as itemTitle, epTitle} from '@rabbit-ears/core/data';
import {clock, join} from '@rabbit-ears/core/format';
import {follow as followLive, type LiveEvent} from '@rabbit-ears/core/live';
import {containerLine, type Container} from '@rabbit-ears/core/progress';
import {
  AUTO,
  initialPick,
  networkQuality,
  type Pick,
  type Quality,
  type Stream,
} from '@rabbit-ears/core/quality';
import {skipMode, Skips, skipTo, type Segment} from '@rabbit-ears/core/segments';
import {
  caption,
  programOverMs,
  programTitle,
  tuneIn,
  untilMs,
  type OnAir,
  type Tuned,
} from '@rabbit-ears/core/stations';
import {
  Sync,
  join as joinTogether,
  quit,
  type Port,
  type Together,
} from '@rabbit-ears/core/together';
import {stillWatching} from '../app/together';
import {network, snapshot, type Env} from './capabilities';
import {cueAt, parseCues, type Cue} from './cues';
import type {Output, OutputState} from './player';
import {chapterList, type Chapter} from './scrub';
import {PlaybackSession, type ItemStart, type Start} from './session';

/** off, the forced track the server always sends, or a subtitle track's id. */
export type SubtitleChoice = 'off' | 'forced' | string;

type Phase =
  /** The title plays on another device of the profile: Move here, Watch together or Cancel. */
  | 'asking'
  | 'starting'
  | 'playing'
  /** A station with nothing on; lines say what and when. */
  | 'off-air'
  | 'up-next'
  | 'failed'
  | 'closed';

/** What plays next once a title ends; the screen's card counts down to it. */
interface UpNextCard {
  title: string;
  /** `5 of 27 in MCU Chronological` while it plays in a playlist or collection. */
  line?: string;
  start: ItemStart;
}

/** An answer to the handoff question; undefined is Cancel. */
type Handoff = 'move' | 'together' | undefined;

type Session = Schemas['PlaybackSession'];

/** How long the handoff question waits for the server; a later answer plays unasked. */
const ASK_LIMIT_MS = 3000;

/** What the route was given; every value a string. */
export type Params = Record<string, string | undefined>;

interface ControllerOptions {
  api: Api;
  /** The server's origin, which stream and sidecar paths are relative to. */
  base: string;
  profile: Schemas['Account'];
  output: Output;
  env: Env;
  params: Params;
  fetchText?: (url: ServerUrl) => Promise<string>;
  report?: (context: string, e: unknown) => void;
  /** What this device is called in copy. */
  device?: string;
  /** A station the tune screen already tuned in to: its session plays first, unstarted again. */
  tuned?: Tuned<Schemas['StationPlayback'] | undefined>;
  /** The title's Watch together, which keeps the player in step once attached. */
  shared?: SharedTogether;
  /** Keeps the profile's watch changes naming id from the screens until the function returned. */
  hold?: (id: string) => (() => void) | undefined;
}

/** The part of the details' TogetherModel the player uses. */
interface SharedTogether {
  current: Together | undefined;
  ending: {notice?: string} | undefined;
  attach(port: Port): Sync | undefined;
  detach(): void;
  leave(): Promise<void>;
  endForAll(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

const REPORT_MS = 10_000;
/** How often the playhead is read while the picture plays: for a segment there, and the views showing it. */
const PLAYHEAD_MS = 250;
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
  /** A word for the viewer after a Watch together ends, or a session moves. */
  notice: string | undefined;
  /** The handoff question, as "Playing on Living Room at 41:12". */
  asking: string | undefined;
  /** The segment whose Skip control shows: Skip Intro or Skip Credits. */
  segment: Segment | undefined;

  private session: PlaybackSession | undefined;
  /** What the session in play was asked with, or the pick since; a session started again in place asks it again. */
  private quality: Quality = AUTO;
  private start: Start;
  private cues: Cue[] = [];
  /** The viewer chose subtitles for this title; until then each load shows the server's pick. */
  private subtitlePicked = false;
  private cueLoads = 0;
  /** The sidecar parsed last, by its file and track. */
  private parsed: {key: string; cues: Cue[]} | undefined;
  private reporter: ReturnType<typeof setInterval> | undefined;
  /** Lets the watch changes of the title playing, and its playlist's or collection's, through. */
  private unhold: (() => void) | undefined;
  /** One playback's segments, read with its file; a restart is the same playback. */
  private skips: Skips | undefined;
  private playhead: ReturnType<typeof setInterval> | undefined;
  private watchers = new Set<() => void>();
  private fileDurationMs: number | undefined;
  private wake: ReturnType<typeof setTimeout> | undefined;
  private onNow: OnAir | undefined;
  private sync: Sync | undefined;
  private offShared: (() => void) | undefined;
  private offLive: (() => void) | undefined;
  private answered: ((h: Handoff) => void) | undefined;
  private played = false;
  /** The player has the media and its start applied; before, its own position reads 0. */
  private loaded = false;
  /** The played edition's length, else the title's, for the bar until the player knows it. */
  private runtimeMs: number | undefined;
  /** Set once a pause has been reported; playing again clears it and checks the session. */
  private pauseReported = false;
  private buffering = false;
  private stopped = false;
  private listeners = new Set<() => void>();
  private off: () => void;
  private fetchText: (url: ServerUrl) => Promise<string>;

  constructor(private o: ControllerOptions) {
    this.start = startOf(o.params, o.profile.id, this.snap);
    if (o.params.subtitle) this.subtitle = o.params.subtitle;
    this.fetchText = o.fetchText ?? ((url) => fetch(url).then((r) => r.text()));
    this.off = o.output.subscribe((e) => this.heard(e.state, e.reason, e.stall));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get live(): boolean {
    return this.stream?.live === true;
  }

  /** The bar's position: where the stream starts until the player has the media. */
  get positionMs(): number {
    const guess = !this.loaded && !this.together && this.stream && !this.live;
    return guess ? this.stream!.positionMs : this.o.output.positionMs();
  }

  /** The bar's length: the title's runtime until the player reports it. */
  get durationMs(): number | undefined {
    return this.o.output.durationMs() ?? (this.together || this.live ? undefined : this.runtimeMs);
  }

  /** The cue on screen at positionMs. */
  cue(positionMs: number): string | undefined {
    return this.subtitle === 'off' ? undefined : cueAt(this.cues, positionMs);
  }

  /** The chosen subtitles have cues to show. */
  get captioned(): boolean {
    return this.subtitle !== 'off' && this.cues.length > 0;
  }

  /** Calls listener each time the playhead is read, which is only while the picture plays. */
  onPlayhead(listener: () => void): () => void {
    this.watchers.add(listener);
    this.clock();
    return () => {
      this.watchers.delete(listener);
      this.clock();
    };
  }

  async open() {
    try {
      if ('stationId' in this.start) return await this.tune();
      if (this.o.params.together) await this.join(this.o.params.together);
      else if (this.o.params.startMs === undefined && !(await this.handOff(this.start))) return;
      if (this.stopped) return;
      this.offLive = followLive(this.o.api, {onEvents: (es) => this.heardLive(es)});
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
    const to = Math.max(0, Math.min(ms, out.durationMs() ?? ms));
    // A segment the viewer seeks into shows its Skip control, and auto leaves it.
    this.skips?.seeked(to);
    out.seek(to);
    out.play();
    this.sync?.local();
    this.atSegment();
    this.changed();
  }

  /** The Skip control: a seek like the viewer's, which Watch together's members follow. */
  skipSegment(s = this.segment) {
    if (!s) return;
    const d = this.o.output.durationMs() ?? this.fileDurationMs ?? Infinity;
    this.o.output.seek(skipTo(s, d, !!this.together));
    this.sync?.local();
    this.showSegment(undefined);
  }

  async selectSubtitles(choice: SubtitleChoice) {
    this.subtitle = choice;
    this.subtitlePicked = true;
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
    this.quality = q;
    await this.update(() => s.network(network(this.o.env, q), this.o.output.positionMs()));
  }

  /** Play now on the Up next card, or Next ahead of the end. */
  async playNext(start = this.upNext?.start ?? this.next) {
    if (!start) return;
    await this.endSession();
    if (this.stopped) return;
    this.start = start;
    this.upNext = undefined;
    this.next = undefined;
    this.cues = [];
    this.subtitlePicked = false;
    this.skips = undefined;
    this.segment = undefined;
    this.phase = 'starting';
    this.changed();
    try {
      await Promise.all([this.name(start.itemId), this.begin(start)]);
      this.bg(this.findNext());
    } catch (e) {
      this.fail(e);
    }
  }

  /** Answers the handoff question. */
  answer(h: Handoff) {
    this.answered?.(h);
  }

  /** Cancel on the Up next card: the player closes. */
  cancelUpNext() {
    this.upNext = undefined;
    this.finish();
  }

  /** What closing says while others watch together; undefined closes at once. */
  get stillWatching(): string | undefined {
    const wt = this.together;
    return wt && !this.stopped ? stillWatching(wt, this.o.profile.id) : undefined;
  }

  /** Back out: ends the session at its position and releases the player. */
  async close(scope: 'self' | 'everyone' = 'self') {
    if (this.stopped) return;
    const at = this.phase === 'playing' ? this.o.output.positionMs() : undefined;
    this.stopped = true;
    this.phase = 'closed';
    clearTimeout(this.wake);
    this.clock();
    this.offLive?.();
    this.answered?.(undefined);
    // Silent at once; the server hears of it after.
    this.off();
    const released = this.o.output.stop().catch(() => {});
    const shared = this.o.shared;
    if (this.offShared && shared) {
      this.offShared();
      await (scope === 'everyone' ? shared.endForAll() : shared.leave()).catch(() => {});
      shared.detach();
    } else if (this.sync) await this.sync.leave(scope).catch(() => {});
    else if (this.together) await quit(this.o.api, this.together.id, scope).catch(() => {});
    await this.endSession(at);
    await released;
  }

  // Playback ---------------------------------------------------------------

  private snap = (q?: Quality) => snapshot(this.o.env, q ?? this.quality);

  private async begin(start: ItemStart) {
    // A new title starts on Auto, whatever was picked for the last one.
    this.quality = AUTO;
    this.holdWatch(start);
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
    if (this.stopped) return;
    this.reporter ??= setInterval(() => this.bg(this.tick()), REPORT_MS);
    if (this.together) this.follow();
    this.bg(this.loadTracks(stream));
  }

  private async load(stream: Stream, paused = false): Promise<void> {
    this.stream = stream;
    if (!this.subtitlePicked) {
      const s = stream.sidecars[0];
      this.subtitle = !s || s.forced ? 'forced' : s.trackId;
    }
    this.loaded = false;
    this.played = false;
    this.pauseReported = false;
    this.phase = 'playing';
    this.error = undefined;
    this.changed();
    const url = serverUrl(this.o.base, stream.streamUrl);
    if (!url) return this.failed('The stream is not on this server.');
    await this.o.output.load(
      {
        url,
        kind: stream.streamKind,
        startMs: stream.positionMs,
        live: stream.live,
        bufferGoalSeconds: stream.bufferGoalSeconds,
      },
      paused,
    );
    if (this.stream === stream) this.loaded = true;
    this.clock();
    await this.loadCues();
  }

  /** The file's subtitle tracks for the menu, its chapters and segments, read as each session begins. */
  private async loadTracks(stream: Stream) {
    const file = await ok(
      this.o.api.GET('/media-files/{mediaFileId}', {
        params: {path: {mediaFileId: stream.mediaFileId}},
      }),
    ).catch(() => undefined);
    this.subtitleTracks = (file?.tracks ?? []).filter((t) => t.kind === 'subtitle' && !t.forced);
    this.chapters = chapterList(file?.chapters ?? []);
    this.fileDurationMs = file?.durationMs;
    // Read as the player meets each, so a change of mode applies at once.
    if (file?.segments?.length)
      this.skips ??= new Skips(
        file.segments,
        (kind) => skipMode(this.o.profile, kind),
        () => !!this.together,
      );
    this.changed();
  }

  /** The Skip control while the playhead is in a segment, or auto's skip. */
  private atSegment() {
    const out = this.o.output;
    // Until the player has the media its position is not the stream's.
    if (!this.skips || this.stopped || this.live || this.phase !== 'playing' || !this.loaded)
      return;
    const {show, skip} = this.skips.at(out.positionMs(), out.durationMs() ?? this.fileDurationMs);
    if (skip) this.skipSegment(skip);
    else this.showSegment(show);
  }

  private showSegment(s: Segment | undefined) {
    if (s?.id === this.segment?.id) return;
    this.segment = s;
    this.changed();
  }

  /** The chosen sidecar, or the forced one the server always sends; a reload of the same file's track reads it again from memory. */
  private async loadCues() {
    const mine = ++this.cueLoads;
    const stream = this.stream;
    const sidecar =
      !stream || this.subtitle === 'off'
        ? undefined
        : this.subtitle === 'forced'
        ? stream.sidecars.find((c) => c.forced)
        : stream.sidecars.find((c) => c.trackId === this.subtitle);
    if (!stream || !sidecar) {
      this.cues = [];
      return this.changed();
    }
    const key = `${stream.mediaFileId} ${sidecar.trackId}`;
    if (this.parsed?.key !== key) {
      this.cues = [];
      const url = serverUrl(this.o.base, sidecar.url);
      try {
        if (!url) throw new Error('The subtitles are not on this server.');
        this.parsed = {key, cues: parseCues(await this.fetchText(url))};
      } catch (e) {
        this.o.report?.('player.subtitles', e);
      }
    }
    if (mine === this.cueLoads && this.parsed?.key === key) this.cues = this.parsed.cues;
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
    const out = this.o.output;
    // A paused player is reported once, as it pauses, so the server's watch state stays still.
    if (!s || this.stopped || this.phase !== 'playing' || out.paused()) return;
    const t = out.telemetry();
    try {
      const u = await s.throughput({
        ...t,
        measuredBitrate: Math.round(t.measuredBitrate),
        bufferMs: Math.round(t.bufferMs),
        positionMs: Math.round(out.positionMs()),
      });
      if (!this.stopped && u.action === 'restart') await this.load(u.stream, out.paused());
    } catch (e) {
      // Telemetry never stops playback; the next tick tries again.
      this.o.report?.('player.report', e);
    }
  }

  /** The picture has played since it loaded and is not waiting for data. */
  get rolling() {
    return this.played && !this.buffering;
  }

  private heard(state: OutputState, reason?: string, stall?: boolean) {
    if (this.stopped) return;
    if (state === 'playing') this.played = true;
    this.buffering = state === 'buffering';
    if (state === 'paused' && this.played && !this.pauseReported && this.session) {
      this.pauseReported = true;
      this.bg(this.session.position(this.o.output.positionMs(), true));
    } else if (state === 'playing' && this.pauseReported) {
      this.pauseReported = false;
      this.bg(this.resumed());
    }
    if (stall && this.session) this.bg(this.session.stalled(this.o.output.positionMs()));
    if (state === 'failed') this.bg(this.failed(reason ?? 'The player failed.'));
    if (state === 'ended') this.bg(this.ended());
    this.sync?.ready();
    this.changed();
  }

  /** Playing again after a pause: when the server ended the session meanwhile, a new one plays from here. */
  private async resumed() {
    const s = this.session;
    if (!s || this.stopped) return;
    const u = await s.resumed(this.o.output.positionMs());
    if (u && !this.stopped && this.session === s) await this.load(u.stream, this.o.output.paused());
  }

  /** The player refused the stream: the entry is marked bad and the next one plays. */
  private async failed(reason: string): Promise<void> {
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
    this.showSegment(undefined);
    if (this.session?.station) {
      await this.endSession();
      if (this.stopped) return;
      // The stream runs ahead of the schedule: ask once the program is over by it, and never
      // sooner than a second, so a stream that keeps ending is not asked for in a loop.
      clearTimeout(this.wake);
      this.wake = setTimeout(
        () => this.bg(this.tune()),
        Math.min(programOverMs(this.onNow), MAX_TIMER),
      );
      return;
    }
    if (this.together) return this.finish();
    await this.endSession();
    const next = this.o.params.alone
      ? undefined
      : await this.askNext().catch((e) => {
          this.o.report?.('player.up-next', e);
          return undefined;
        });
    const line = next && (await this.place(next.start));
    if (this.stopped) return;
    if (!next) return this.finish();
    this.upNext = {title: next.title, line, start: next.start};
    this.phase = 'up-next';
    this.changed();
  }

  private async endSession(at = this.phase === 'playing' ? this.o.output.positionMs() : undefined) {
    clearInterval(this.reporter);
    this.reporter = undefined;
    const s = this.session;
    this.session = undefined;
    this.clock();
    if (s?.stream)
      await s.end(s.station ? undefined : at).catch((e) => this.o.report?.('player.end', e));
    this.holdWatch(undefined);
  }

  /**
   * While a title plays here its own reports change its watch state and progress every few
   * seconds; the screens under the player hear them once, as it ends.
   */
  private holdWatch(start: ItemStart | undefined) {
    this.unhold?.();
    const ids = start ? [start.itemId, start.playlistId, start.collectionId] : [];
    const held = ids.flatMap((id) => (id && this.o.hold?.(id)) || []);
    this.unhold = held.length ? () => held.forEach((release) => release()) : undefined;
  }

  private finish() {
    this.done = true;
    this.changed();
  }

  private fail(e: unknown) {
    if (this.stopped) return;
    this.holdWatch(undefined);
    this.phase = 'failed';
    this.error =
      e instanceof ApiError && e.status === 409
        ? `This title can’t play on this ${this.o.device ?? 'Fire TV'}.`
        : e instanceof Error
        ? e.message
        : String(e);
    this.changed();
  }

  // Titles and what follows -----------------------------------------------

  private async name(itemId: string) {
    const item = await ok(this.o.api.GET('/items/{itemId}', {params: {path: {itemId}}}));
    const editionId = (this.start as ItemStart).editionId;
    const edition = item.editions?.find((e) => (editionId ? e.id === editionId : e.isDefault));
    const minutes = item.metadata?.runtimeMinutes;
    this.runtimeMs = edition?.runtimeMs ?? (minutes ? minutes * 60_000 : undefined);
    if (item.kind === 'episode') {
      this.title = item.showTitle ?? itemTitle(item);
      this.line = join(`S${item.seasonNumber ?? 0} E${item.episodeNumber ?? 0}`, epTitle(item));
    } else {
      this.title = itemTitle(item);
      this.line = '';
    }
    this.changed();
  }

  /** What Next plays; nothing in a Watch together, which plays one title for every member, nor alone. */
  private async findNext() {
    if (this.together || 'stationId' in this.start || this.o.params.alone) return;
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

  /** The title's place in the playlist or collection it plays in; none when that can't be read. */
  private async place(s: ItemStart): Promise<string | undefined> {
    const c: Container | undefined = s.playlistId
      ? {kind: 'playlist', id: s.playlistId}
      : s.collectionId
      ? {kind: 'collection', id: s.collectionId}
      : undefined;
    if (!c) return undefined;
    return containerLine({api: this.o.api, profile: this.o.profile}, c, s).catch((e) => {
      this.o.report?.('player.place', e);
      return undefined;
    });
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
    if (tuned.state !== 'on_air') {
      this.session = undefined;
      this.phase = 'off-air';
      this.offAir = caption({kind: station?.kind ?? 'movies', onAir: tuned.onAir});
      this.onAir(tuned.onAir);
      const wait = untilMs(tuned.resumesAt);
      if (wait !== undefined && wait <= MAX_TIMER)
        this.wake = setTimeout(() => this.bg(this.tune()), wait);
      return;
    }
    this.onAir(tuned.onAir);
    this.offAir = [];
    await this.load(tuned.session.stream);
    if (this.stopped) return;
    this.reporter ??= setInterval(() => this.bg(this.tick()), REPORT_MS);
  }

  /** Names what is on, and reads the station again when it changes. */
  private onAir(a: OnAir) {
    this.onNow = a;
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

  // Handoff ----------------------------------------------------------------

  /**
   * Asks first when the title plays on another device of the profile; false
   * when Cancel closed the player. Move here starts where it was there;
   * Watch together opens one from that session, which that device joins.
   */
  private async handOff(start: ItemStart): Promise<boolean> {
    const there = await this.elsewhere(start.itemId);
    if (!there || this.stopped) return !this.stopped;
    this.asking = `Playing on ${there.deviceName} at ${clock(there.positionMs / 1000)}`;
    this.phase = 'asking';
    this.changed();
    const h = await new Promise<Handoff>((r) => (this.answered = r));
    this.answered = undefined;
    this.asking = undefined;
    if (!h || this.stopped) {
      this.finish();
      return false;
    }
    this.phase = 'starting';
    this.changed();
    if (h === 'move') {
      const moved = await ok(
        this.o.api.POST('/playback/sessions/{sessionId}/move', {
          params: {path: {sessionId: there.id}},
        }),
      );
      start.positionMs = moved.positionMs;
    } else {
      const wt = await ok(
        this.o.api.POST('/watch-together', {body: {itemId: start.itemId, fromSessionId: there.id}}),
      );
      if (!this.stopped) await this.join(wt.id);
      // Closed meanwhile, the close knew of no Watch together: this device leaves the one it opened.
      if (this.stopped) {
        this.together = undefined;
        await quit(this.o.api, wt.id, 'self').catch(() => {});
      }
    }
    return true;
  }

  /** The profile's session on itemId on another device; none when the server can't say in time. */
  private async elsewhere(itemId: string): Promise<Session | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>(
      (r) => (timer = setTimeout(() => r(undefined), ASK_LIMIT_MS)),
    );
    const asked = ok(this.o.api.GET('/playback/sessions', {params: {query: {itemId}}})).then(
      (p) => p.items.find((s) => !s.thisDevice),
      () => undefined,
    );
    try {
      return await Promise.race([asked, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Another device took this session, or opened a Watch together from it. */
  private heardLive(events: LiveEvent[]) {
    const id = this.session?.stream?.sessionId;
    for (const e of events) {
      if (this.stopped || !id || e.sessionId !== id) continue;
      if (e.kind === 'playback' && e.change === 'moved') this.bg(this.moved(id));
      if (e.kind === 'watch_together' && e.change === 'opened' && e.watchTogetherId)
        this.bg(this.asked(e.watchTogetherId));
    }
  }

  /** The session ended there: the player closes and says where it went. */
  private async moved(sessionId: string) {
    clearInterval(this.reporter);
    this.reporter = undefined;
    this.session = undefined;
    this.clock();
    const to = await ok(
      this.o.api.GET('/playback/sessions/{sessionId}', {params: {path: {sessionId}}}),
    ).then(
      (s) => s.movedToDeviceName,
      () => undefined,
    );
    this.notice = `Moved to ${to ?? 'another device'}`;
    this.finish();
  }

  /** Joins it and plays for both from here; nothing follows in a Watch together. */
  private async asked(id: string) {
    if (this.together) return;
    await joinTogether(this.o.api, id);
    if (!this.stopped)
      this.together = await ok(
        this.o.api.PUT('/watch-together/{watchTogetherId}/state', {
          params: {path: {watchTogetherId: id}, query: {waits: true}},
          body: {playing: true, positionMs: Math.round(this.o.output.positionMs())},
        }),
      );
    // Closed meanwhile, the close knew of no Watch together: this device leaves the one it joined.
    if (this.stopped) {
      this.together = undefined;
      await quit(this.o.api, id, 'self').catch(() => {});
      return;
    }
    this.next = undefined;
    this.follow();
    this.changed();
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
    if (!wt || this.sync || this.stopped) return;
    const out = this.o.output;
    const port: Port = {
      paused: () => out.paused(),
      ms: () => out.positionMs(),
      play: () => out.play(),
      pause: () => out.pause(),
      seek: (ms) => {
        out.seek(ms);
        // Paused, the views showing the playhead are drawn again only on a change.
        this.changed();
      },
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
        this.notice = next.endedByName ? `${next.endedByName} ended ${WATCH_TOGETHER}` : undefined;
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

  /**
   * Reads the playhead only while the picture plays and a segment or a view needs it. Every
   * change to what decides that calls this, through changed() or directly.
   */
  private clock() {
    const on =
      !this.stopped &&
      this.phase === 'playing' &&
      !!this.session &&
      this.loaded &&
      !this.o.output.paused() &&
      (!!this.skips || this.watchers.size > 0);
    if (!on) {
      clearInterval(this.playhead);
      this.playhead = undefined;
    } else
      this.playhead ??= setInterval(() => {
        this.atSegment();
        this.watchers.forEach((w) => w());
      }, PLAYHEAD_MS);
  }

  private changed() {
    this.clock();
    this.listeners.forEach((l) => l());
  }
}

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
