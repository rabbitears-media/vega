// The music queue and the playback sessions behind it. Each song is its own
// audio-only session: started when the song starts, reported every ten
// seconds, ended when it stops. What makes the sound is an AudioOutput the
// app supplies; this knows no screen and no platform.
import {ApiError, ok, type Schemas} from '@rabbit-ears/core';
import type {Api} from '@rabbit-ears/core';
import {Queue} from '@rabbit-ears/core/queue';
import type {PlayerState} from '../player/player';
import type {Song} from './music';

/** What an AudioOutput says of itself; `ended` is the song's end, `failed` a stream it cannot play. */
export type AudioState = PlayerState;

/** The device's audio, which plays one stream at a time. Its state callbacks carry the position. */
export interface AudioOutput {
  /** Loads url, absolute and carrying its own authorization, to start at startMs; play follows. */
  load(url: string, startMs: number): Promise<void>;
  play(): void;
  pause(): void;
  seek(ms: number): void;
  stop(): Promise<void>;
  subscribe(listener: (state: AudioState) => void): () => void;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface MusicState {
  /** The song the queue is on. */
  song?: Song;
  /** A session is open or one is starting, so the song is the one being heard. */
  active: boolean;
  playing: boolean;
  /** Waiting on the stream. */
  loading: boolean;
  positionMs: number;
  durationMs?: number;
  /** The playing file and what is delivered, for the details panel. */
  audio?: Schemas['AudioDetails'];
  shuffle: boolean;
  repeat: RepeatMode;
  /** What the queue plays from, as "In Rainbows". */
  from: string;
  /** Each entry is its own object, so one song may queue twice. */
  upNext: Song[];
  /** One line to show until dismissed. */
  alert?: string;
}

export interface PlayerOptions {
  api: Api;
  profileId: string;
  output: AudioOutput;
  /** The device's capabilities a session is negotiated against. */
  snapshot: () => Promise<Schemas['CapabilitySnapshot']>;
  /** A server-relative stream path made absolute. */
  resolve: (streamUrl: string) => string;
  reportEveryMs?: number;
  random?: () => number;
}

/** Queued songs that fail in a row before playback stops. */
const FAILURE_LIMIT = 3;
/** Past this far into a song, Previous restarts it. */
const RESTART_MS = 3000;

class Playing extends Queue {
  /** The songs in the order they were played from, shuffled or not. */
  ordered: Song[] = [];
}

const copy = (q: Playing) => Object.assign(new Playing(), q, {songs: [...q.songs]});

export class MusicPlayer {
  state: MusicState = {
    active: false,
    playing: false,
    loading: false,
    positionMs: 0,
    shuffle: false,
    repeat: 'off',
    from: '',
    upNext: [],
  };
  private queue = new Playing();
  private repeat: RepeatMode = 'off';
  private stream: Schemas['PlaybackStream'] | undefined;
  private starting = false;
  private playing = false;
  private loading = false;
  private position = 0;
  private duration: number | undefined;
  private alert: string | undefined;
  /** Whether the song playing was chosen rather than reached by the queue. */
  private picked = false;
  private failures = 0;
  /** Rises with every start, so an answer to an older one is dropped. */
  private attempt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private listeners = new Set<() => void>();
  private random: () => number;

  constructor(private o: PlayerOptions) {
    this.random = o.random ?? Math.random;
    o.output.subscribe((s) => this.heard(s));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Replaces the queue and plays from start; shuffled, a song picked at random leads and the rest follow at random. */
  async play(
    songs: Song[],
    o: {start?: number; from: string; playlistId?: string; shuffled?: boolean},
  ): Promise<void> {
    if (!songs.length) return;
    const entries = songs.map((s) => ({...s}));
    const queue = new Playing();
    queue.repeat = this.repeat !== 'off';
    queue.ordered = entries;
    const start = o.shuffled
      ? Math.floor(this.random() * entries.length)
      : entries[o.start ?? 0]
      ? o.start ?? 0
      : 0;
    queue.load(entries, start, o.from, '', o.playlistId);
    if (o.shuffled) this.deal(queue);
    await this.begin(queue, true, {replacing: true});
  }

  async pause(): Promise<void> {
    if (!this.stream || !this.playing) return;
    this.o.output.pause();
    this.playing = false;
    this.emit();
    await this.report(true).catch(() => {});
  }

  /**
   * Resumes, or after a failure starts the song again. The server ends a
   * paused song's session when a video starts on the device or too long
   * passes with no report; the song then starts a new session where it stood.
   */
  async resume(): Promise<void> {
    const session = this.stream?.sessionId;
    if (!session) {
      if (this.queue.current) await this.begin(copy(this.queue), true);
      return;
    }
    let ended = false;
    try {
      await this.report(false);
    } catch (e) {
      ended = e instanceof ApiError && e.status === 404;
    }
    if (this.stream?.sessionId !== session) return;
    if (ended) return this.begin(copy(this.queue), true, {positionMs: this.position});
    this.o.output.play();
    this.playing = true;
    this.emit();
  }

  toggle(): Promise<void> {
    return this.playing ? this.pause() : this.resume();
  }

  seek(ms: number) {
    if (!this.stream) return;
    this.o.output.seek(Math.max(0, ms));
  }

  async next(): Promise<void> {
    const queue = copy(this.queue);
    if (!this.advance(queue, false)) return this.stop();
    await this.begin(queue, true);
  }

  async previous(): Promise<void> {
    const queue = copy(this.queue);
    if (!queue.current) return;
    const before = queue.index;
    if (before === 0 && this.repeat !== 'off') queue.index = queue.songs.length - 1;
    else queue.prev();
    if (this.position > RESTART_MS || queue.index === before) return this.seek(0);
    await this.begin(queue, true);
  }

  /** Plays an Up next entry now; the ones before it are skipped. */
  async jump(entry: Song): Promise<void> {
    const queue = copy(this.queue);
    const at = queue.songs.indexOf(entry);
    if (at <= queue.index) return;
    queue.jump(at);
    await this.begin(queue, true);
  }

  /** Shuffling keeps the playing song and deals every other one after it; off puts each back in its place around it. */
  setShuffle(on: boolean) {
    const q = this.queue;
    const song = q.current;
    q.shuffle = on;
    if (song) {
      if (on) this.deal(q);
      else {
        q.songs = q.ordered.filter((s) => q.songs.includes(s));
        q.index = q.songs.indexOf(song);
      }
    }
    this.emit();
  }

  setRepeat(mode: RepeatMode) {
    this.repeat = mode;
    this.queue.repeat = mode !== 'off';
    this.emit();
  }

  cycleRepeat(): RepeatMode {
    this.setRepeat({off: 'all', all: 'one', one: 'off'}[this.repeat] as RepeatMode);
    return this.repeat;
  }

  removeFromUpNext(entry: Song) {
    const at = this.queue.songs.indexOf(entry);
    if (at <= this.queue.index) return;
    this.queue.remove(at);
    this.emit();
  }

  clearUpNext() {
    this.queue.clear();
    this.emit();
  }

  dismissAlert() {
    this.alert = undefined;
    this.emit();
  }

  /** Ends playback and empties the queue, so the chip and Now playing go. */
  async stop(): Promise<void> {
    this.attempt++;
    this.starting = false;
    this.failures = 0;
    this.queue = new Playing();
    this.queue.repeat = this.repeat !== 'off';
    await this.finish();
  }

  private deal(q: Playing) {
    const [song] = q.songs.splice(q.index, 1);
    q.songs.unshift(song);
    q.index = 0;
    q.setShuffle(true, this.random);
  }

  /** Moves queue on; false at the end of one that does not repeat. Repeat one holds the song only when it ends by itself. */
  private advance(queue: Playing, auto: boolean): boolean {
    if (!queue.current) return false;
    if (auto && this.repeat === 'one') return true;
    queue.next();
    return !!queue.current;
  }

  /**
   * Starts the candidate queue's current song in a new session while the song
   * playing carries on, so a chosen one that cannot start leaves it. Unless
   * replacing, the queue only moves to the song, keeping edits made meanwhile.
   */
  private async begin(
    candidate: Playing,
    picked: boolean,
    o: {replacing?: boolean; positionMs?: number} = {},
  ): Promise<void> {
    const song = candidate.current;
    if (!song) return;
    const mine = ++this.attempt;
    if (picked) this.failures = 0;
    this.starting = true;
    this.emit();
    let started: Schemas['PlaybackStream'] | undefined;
    try {
      started = await ok(
        this.o.api.POST('/playback/sessions', {
          body: {
            profileId: this.o.profileId,
            itemId: song.id,
            positionMs: o.positionMs ?? 0,
            ...(candidate.playlistId && {playlistId: candidate.playlistId}),
            snapshot: await this.o.snapshot(),
          },
        }),
      );
    } catch {
      started = undefined;
    }
    if (mine !== this.attempt) {
      if (started) await this.end(started.sessionId, 0);
      return;
    }
    if (!started) {
      this.starting = false;
      return this.cannotPlay(song, candidate, picked);
    }
    await this.endSession();
    // A stop or a newer start while the old session ended wins.
    if (mine !== this.attempt) return this.end(started.sessionId, 0);
    const at = this.queue.songs.indexOf(song);
    if (o.replacing || at < 0) this.queue = candidate;
    else this.queue.index = at;
    this.picked = picked;
    this.load(started);
  }

  /** A chosen song alerts once; a queued one is skipped until the limit stops playback with one alert. */
  private async cannotPlay(song: Song, candidate: Playing, picked: boolean): Promise<void> {
    if (picked) {
      this.alert = `“${song.title}” can’t be played`;
      return this.emit();
    }
    this.failures++;
    if (this.failures >= FAILURE_LIMIT) {
      this.alert = 'These songs can’t be played';
      this.failures = 0;
      return this.finish();
    }
    if (!this.advance(candidate, false)) return this.finish();
    await this.begin(candidate, false);
  }

  private load(stream: Schemas['PlaybackStream']) {
    this.stream = stream;
    this.starting = false;
    this.playing = true;
    this.loading = true;
    this.position = stream.positionMs;
    this.duration = undefined;
    this.o.output
      .load(this.o.resolve(stream.streamUrl), stream.positionMs)
      .then(() => {
        if (this.stream === stream) this.o.output.play();
      })
      .catch((e) => {
        if (this.stream === stream) this.failed(String(e?.message ?? e)).catch(() => {});
      });
    clearInterval(this.timer);
    this.timer = setInterval(() => this.report().catch(() => {}), this.o.reportEveryMs ?? 10000);
    this.emit();
  }

  private heard(s: AudioState) {
    if (!this.stream) return;
    switch (s.kind) {
      case 'playing':
      case 'paused':
        this.position = s.positionMs;
        this.duration = s.durationMs;
        this.playing = s.kind === 'playing';
        this.loading = false;
        return this.emit();
      case 'loading':
        this.loading = true;
        return this.emit();
      case 'ended':
        this.songEnded().catch(() => {});
        return;
      case 'failed':
        this.failed(s.message).catch(() => {});
        return;
    }
  }

  private async songEnded() {
    this.failures = 0;
    await this.endSession();
    const queue = copy(this.queue);
    if (!this.advance(queue, true)) return this.stop();
    await this.begin(queue, false);
  }

  /** The output refused the stream: the server moves down its plan, or answers 409 when none is left. */
  private async failed(reason: string) {
    const session = this.stream?.sessionId;
    const song = this.queue.current;
    if (!session || !song) return;
    try {
      const update = await ok(
        this.o.api.POST('/playback/sessions/{sessionId}/events', {
          params: {path: {sessionId: session}},
          body: {kind: 'client_failure', positionMs: this.position, reason: reason.slice(0, 500)},
        }),
      );
      if (this.stream?.sessionId !== session) return;
      if (update.action === 'restart') this.load(update.stream);
      else this.stream = update.stream;
    } catch (e) {
      if (this.stream?.sessionId !== session) return;
      await this.finish();
      // With the server out of reach the song stays current, for play to start it again.
      if (e instanceof ApiError) await this.cannotPlay(song, copy(this.queue), this.picked);
    }
  }

  private async finish() {
    await this.endSession();
    await this.o.output.stop();
    this.playing = false;
    this.loading = false;
    this.starting = false;
    this.emit();
  }

  private async endSession() {
    clearInterval(this.timer);
    const stream = this.stream;
    if (!stream) return;
    this.stream = undefined;
    await this.end(stream.sessionId, this.position);
  }

  private async end(sessionId: string, positionMs: number) {
    await ok(
      this.o.api.DELETE('/playback/sessions/{sessionId}', {
        params: {path: {sessionId}, query: {positionMs}},
      }),
    ).catch(() => {});
  }

  private async report(paused = !this.playing) {
    const sessionId = this.stream?.sessionId;
    if (!sessionId) return;
    await ok(
      this.o.api.PUT('/playback/sessions/{sessionId}/position', {
        params: {path: {sessionId}},
        body: {positionMs: this.position, paused},
      }),
    );
  }

  private emit() {
    const q = this.queue;
    this.state = {
      song: q.current,
      active: !!this.stream || this.starting,
      playing: this.playing,
      loading: this.loading || this.starting,
      positionMs: this.stream ? this.position : 0,
      durationMs: this.duration,
      audio: this.stream?.audio,
      shuffle: q.shuffle,
      repeat: this.repeat,
      from: q.from,
      upNext: q.current ? q.upNext : [],
      alert: this.alert,
    };
    this.listeners.forEach((l) => l());
  }
}
