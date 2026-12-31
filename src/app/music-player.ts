// The music queue and the playback sessions behind it. Each song is its own
// audio-only session (the player's PlaybackSession, as video's): started when
// the song starts, reported every ten seconds, ended when it stops. What makes
// the sound is an AudioOutput the app supplies; this knows no screen and no
// platform.
import {ApiError, serverUrl, type Schemas, type ServerUrl} from '@rabbit-ears/core';
import type {Api} from '@rabbit-ears/core';
import {Queue} from '@rabbit-ears/core/queue';
import {caption, tuneIn, untilMs, type OnAir, type Tuned} from '@rabbit-ears/core/stations';
import {PlaybackSession} from '../player/session';
import type {Song} from './music';

/** What an AudioOutput says of itself; `ended` is the song's end, `failed` a stream it cannot play. */
export type AudioState =
  | {kind: 'playing' | 'paused'; positionMs: number; durationMs?: number}
  | {kind: 'loading'}
  | {kind: 'ended'}
  | {kind: 'failed'; message: string};

/** The device's audio, which plays one stream at a time. Its state callbacks carry the position. */
export interface AudioOutput {
  /** Loads url, which carries its own authorization, to start at startMs; play follows. */
  load(url: ServerUrl, startMs: number, o?: {kind?: 'file' | 'hls'; live?: boolean}): Promise<void>;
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
  /** Each entry is its own object, so one song may queue twice; a station's are its songs to come. */
  upNext: Song[];
  /** One line to show until dismissed. */
  alert?: string;
  /** The station tuned to, which picks every song; only Stop applies. */
  station?: string;
  /** What the station says while it plays nothing, a line each, as "Back Friday at 10:00 PM". */
  waiting?: string[];
}

export interface PlayerOptions {
  api: Api;
  profileId: string;
  output: AudioOutput;
  /** The device's capabilities a session is negotiated against. */
  snapshot: () => Promise<Schemas['CapabilitySnapshot']>;
  /** The server's origin, which stream paths are relative to. */
  base: string;
  reportEveryMs?: number;
  random?: () => number;
  /**
   * Keeps the changes to a song's watch state, which the server writes on each report, from the
   * screens while it plays here; the call it returns tells them once.
   */
  hold?: (songId: string) => () => void;
}

/** Queued songs that fail in a row before playback stops. */
const FAILURE_LIMIT = 3;
/** Past this far into a song, Previous restarts it. */
const RESTART_MS = 3000;

class Playing extends Queue {
  /** The songs in the order they were played from, shuffled or not. */
  ordered: Song[] = [];
}

/** setTimeout's longest wait. */
const MAX_TIMER = 2 ** 31 - 1;
/** How long a station that could not be read waits to be read again, as on Apple TV. */
const REREAD_MS = 60000;

/** A station's songs after the one on, in the order it plays them. */
const songsToCome = (a: OnAir | undefined): Song[] =>
  a?.upNext.flatMap((p) => (p.song ? [p.song] : [])) ?? [];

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
  private session: PlaybackSession | undefined;
  private starting = false;
  /** A pause while a start is in flight, so it loads paused. */
  private pauseStart = false;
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
  private station: {id: string; name: string; onAir?: OnAir} | undefined;
  private wake: ReturnType<typeof setTimeout> | undefined;
  /** Lets go of the watch changes of the song whose session is open. */
  private release: (() => void) | undefined;

  constructor(private o: PlayerOptions) {
    this.random = o.random ?? Math.random;
    o.output.subscribe((s) => this.heard(s));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private get stream(): Schemas['PlaybackStream'] | undefined {
    return this.session?.stream;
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

  /**
   * Plays a music station's live stream in place of the queue, which waits for
   * after it; tuned is a tuning another screen already made.
   */
  async tune(
    stationId: string,
    name: string,
    tuned?: Tuned<Schemas['StationPlayback'] | undefined>,
  ): Promise<void> {
    const mine = ++this.attempt;
    this.pauseStart = false;
    // Tuning the same station again keeps what was on until the answer says what is.
    const was = this.station?.id === stationId ? this.station.onAir : undefined;
    this.station = {id: stationId, name, onAir: was};
    this.starting = true;
    this.emit();
    const s = new PlaybackSession(this.o.api, {stationId, snapshot: () => this.o.snapshot()});
    let t: Tuned<Schemas['StationPlayback']> | undefined;
    try {
      t =
        tuned?.state === 'on_air' && tuned.session
          ? {...tuned, session: s.adopt(tuned.session)}
          : await tuneIn(this.o.api, stationId, async () => {
              await s.begin();
              return {stream: s.stream, onAir: s.onAir!};
            });
    } catch {
      t = undefined;
    }
    if (mine === this.attempt) await this.endSession();
    // A stop or a newer start, before or while the old session ended, wins.
    if (mine !== this.attempt) {
      if (t?.state === 'on_air') await s.end().catch(() => {});
      return;
    }
    this.station.onAir = t?.onAir;
    if (!t) {
      this.alert = `“${name}” can’t be played`;
      this.leaveStation();
      return this.finish();
    }
    if (t.state !== 'on_air') {
      await this.finish();
      // Off the air it is tuned in again as it resumes.
      const wait = untilMs(t.resumesAt);
      if (mine === this.attempt && wait !== undefined && wait <= MAX_TIMER)
        this.wake = setTimeout(() => this.tune(stationId, name).catch(() => {}), wait);
      return;
    }
    this.load(s);
    this.follow();
  }

  /** Reads the station again when the song on ends, for the next one's name, while it plays. */
  private follow(wait = untilMs(this.station?.onAir?.now?.endsAt)) {
    clearTimeout(this.wake);
    const st = this.station;
    if (!st || wait === undefined || wait > MAX_TIMER) return;
    this.wake = setTimeout(async () => {
      const r = await this.o.api
        .GET('/stations/{stationId}', {params: {path: {stationId: st.id}}})
        .catch(() => undefined);
      // A retune makes a new station; a finished one has no session.
      if (this.station !== st || !this.session) return;
      if (!r?.data) return this.follow(REREAD_MS);
      st.onAir = r.data.onAir;
      this.emit();
      this.follow();
    }, wait);
  }

  /** A station cannot pause, so pausing one, as a video starting does, leaves it. */
  async pause(): Promise<void> {
    if (this.station) {
      this.attempt++;
      this.leaveStation();
      return this.finish();
    }
    if (this.starting) this.pauseStart = true;
    if (!this.stream || !this.playing) return;
    this.o.output.pause();
    this.playing = false;
    this.tell();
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
      if (this.station) return this.tune(this.station.id, this.station.name);
      if (this.queue.current) await this.begin(copy(this.queue), true);
      return;
    }
    const ended = (await this.report(false).catch(() => 0)) === 404;
    if (this.stream?.sessionId !== session) return;
    if (ended) return this.begin(copy(this.queue), true, {positionMs: this.position});
    this.o.output.play();
    this.playing = true;
    this.tell();
  }

  toggle(): Promise<void> {
    return this.playing ? this.pause() : this.resume();
  }

  seek(ms: number) {
    if (!this.stream) return;
    this.o.output.seek(Math.max(0, ms));
  }

  async next(): Promise<void> {
    if (this.station) return;
    const queue = copy(this.queue);
    if (!this.advance(queue, false)) return this.stop();
    await this.begin(queue, true);
  }

  async previous(): Promise<void> {
    if (this.station) return;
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
    if (this.station) return;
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

  /** Ends playback, a station's too, and empties the queue, so the chip and Now playing go. */
  async stop(): Promise<void> {
    this.attempt++;
    this.starting = false;
    this.failures = 0;
    this.queue = new Playing();
    this.queue.repeat = this.repeat !== 'off';
    this.leaveStation();
    await this.finish();
  }

  /** The queue, which waited, is current again. */
  private leaveStation() {
    clearTimeout(this.wake);
    this.station = undefined;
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
    this.pauseStart = false;
    if (picked) this.failures = 0;
    this.starting = true;
    this.emit();
    let started: PlaybackSession | undefined = new PlaybackSession(this.o.api, {
      profileId: this.o.profileId,
      itemId: song.id,
      positionMs: o.positionMs ?? 0,
      playlistId: candidate.playlistId || undefined,
      snapshot: () => this.o.snapshot(),
    });
    try {
      await started.begin();
    } catch {
      started = undefined;
    }
    if (mine !== this.attempt) {
      await started?.end(0).catch(() => {});
      return;
    }
    if (!started) {
      this.starting = false;
      return this.cannotPlay(song, candidate, picked);
    }
    await this.endSession();
    this.leaveStation();
    // A stop or a newer start while the old session ended wins.
    if (mine !== this.attempt) return started.end(0).catch(() => {});
    const at = this.queue.songs.indexOf(song);
    if (o.replacing || at < 0) this.queue = candidate;
    else this.queue.index = at;
    this.picked = picked;
    this.release = this.o.hold?.(song.id);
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

  private load(session: PlaybackSession) {
    const stream = session.stream;
    this.session = session;
    this.starting = false;
    this.playing = !this.pauseStart;
    this.pauseStart = false;
    this.loading = true;
    this.position = stream.positionMs;
    this.duration = undefined;
    const url = serverUrl(this.o.base, stream.streamUrl);
    (url
      ? this.o.output.load(url, stream.positionMs, {kind: stream.streamKind, live: stream.live})
      : Promise.reject(new Error('The stream is not on this server.'))
    )
      .then(() => {
        if (this.stream === stream && this.playing) this.o.output.play();
      })
      .catch((e) => {
        if (this.stream === stream) this.failed(String(e?.message ?? e)).catch(() => {});
      });
    clearInterval(this.timer);
    // A paused song is reported once, as it pauses; nothing is sent until it plays again.
    if (!this.playing) this.report(true).catch(() => {});
    this.timer = setInterval(() => {
      if (this.playing) this.report().catch(() => {});
    }, this.o.reportEveryMs ?? 10000);
    this.emit();
  }

  private heard(s: AudioState) {
    if (!this.stream) return;
    switch (s.kind) {
      case 'playing':
      case 'paused':
        this.position = s.positionMs;
        this.duration = s.durationMs;
        // Pausing through pause() has already cleared playing and reported.
        if (s.kind === 'paused' && this.playing) this.report(true).catch(() => {});
        this.playing = s.kind === 'playing';
        this.loading = false;
        return this.tell();
      case 'loading':
        this.loading = true;
        return this.tell();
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
    if (this.station) return this.tune(this.station.id, this.station.name);
    await this.endSession();
    const queue = copy(this.queue);
    if (!this.advance(queue, true)) return this.stop();
    await this.begin(queue, false);
  }

  /** The output refused the stream: the server moves down its plan, or answers 409 when none is left. */
  private async failed(reason: string) {
    const s = this.session;
    const song = this.queue.current;
    if (s && this.station) {
      const update = await s.failed(this.position, reason).catch(() => undefined);
      if (this.session !== s) return;
      if (update?.action === 'restart') return this.load(s);
      if (update) return this.emit();
      this.alert = `“${this.station.name}” can’t be played`;
      this.leaveStation();
      return this.finish();
    }
    if (!s || !song) return;
    let answered = true;
    const update = await s.failed(this.position, reason).catch((e) => {
      answered = e instanceof ApiError;
      return undefined;
    });
    if (this.session !== s) return;
    if (update?.action === 'restart') return this.load(s);
    if (update) return this.emit();
    await this.finish();
    // With the server out of reach the song stays current, for play to start it again.
    if (answered) await this.cannotPlay(song, copy(this.queue), this.picked);
  }

  private async finish() {
    clearTimeout(this.wake);
    // endSession lets go of the session and takes its position before its first await, so the
    // output stops at once rather than once the server answers.
    const ending = this.endSession();
    await this.o.output.stop();
    await ending;
    this.playing = false;
    this.loading = false;
    this.starting = false;
    this.emit();
  }

  private async endSession() {
    clearInterval(this.timer);
    this.release?.();
    this.release = undefined;
    const s = this.session;
    if (!s) return;
    this.session = undefined;
    await s.end(s.station ? undefined : this.position).catch(() => {});
  }

  /** The HTTP status of the position report; 404 says the server ended the session. */
  private async report(paused = !this.playing): Promise<number | undefined> {
    return this.session?.position(this.position, paused);
  }

  /** Builds the state again, the queue's Up next among it, and tells the listeners. */
  private emit() {
    const q = this.queue;
    const st = this.station;
    const song = st ? st.onAir?.now?.song : q.current;
    this.state = {
      ...this.state,
      song,
      active: !!this.stream || this.starting,
      audio: this.stream?.audio,
      shuffle: q.shuffle,
      repeat: this.repeat,
      from: st ? st.name : q.from,
      upNext: st ? songsToCome(st.onAir) : q.current ? q.upNext : [],
      alert: this.alert,
      station: st?.name,
      waiting: st?.onAir && !song ? caption({kind: 'music', onAir: st.onAir}) : undefined,
    };
    this.tell();
  }

  /**
   * Tells the listeners of the play state and position, which the output reports twice a second,
   * keeping the rest of the state as last built, so a tick copies no queue.
   */
  private tell() {
    this.state = {
      ...this.state,
      playing: this.playing,
      loading: this.loading || this.starting,
      positionMs: this.stream ? this.position : 0,
      durationMs: this.duration,
    };
    this.listeners.forEach((l) => l());
  }
}
