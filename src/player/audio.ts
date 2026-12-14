// Songs, one after another: each plays in its own playback session on an
// audio-only Output. The music screens own the queue's order (shuffle,
// repeat, reordering) and hand this the songs to play in it.
import type {Api} from '@rabbit-ears/core';
import {snapshot, type Env} from './capabilities';
import type {Output, OutputState} from './player';
import {PlaybackSession} from './session';

export interface Song {
  itemId: string;
  /** The playlist it plays from, which stamps its Recently played. */
  playlistId?: string;
}

export type AudioState =
  | {kind: 'idle'}
  /** Every song played, or the queue was stopped. */
  | {kind: 'ended'}
  | {
      kind: 'loading' | 'playing' | 'paused' | 'buffering';
      index: number;
    }
  /** No entry of the song played; the queue went on to the next. */
  | {kind: 'failed'; index: number; message: string};

export interface AudioOptions {
  api: Api;
  base: string;
  profileId: string;
  output: Output;
  env: Env;
  report?: (context: string, e: unknown) => void;
  /** The index after index at a song's end, or undefined to stop; the next one by default. */
  advance?: (index: number, count: number) => number | undefined;
}

const REPORT_MS = 10_000;
/** Previous restarts a song played past this; nearer its start it goes back one. */
const RESTART_MS = 3000;
/** Songs failing in a row before the queue stops. */
const FAILURES = 3;

export class AudioPlayer {
  songs: Song[] = [];
  index = -1;
  state: AudioState = {kind: 'idle'};
  private session: PlaybackSession | undefined;
  private reporter: ReturnType<typeof setInterval> | undefined;
  private failures = 0;
  private starts = 0;
  private listeners = new Set<(s: AudioState) => void>();

  constructor(private o: AudioOptions) {
    o.output.subscribe((e) => this.heard(e.state, e.reason));
  }

  subscribe(listener: (s: AudioState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Replaces the queue and plays songs[index] from positionMs. */
  play(songs: Song[], index = 0, positionMs = 0) {
    this.songs = songs;
    this.failures = 0;
    return this.jump(index, positionMs);
  }

  async jump(index: number, positionMs = 0) {
    if (index < 0 || index >= this.songs.length) return this.stop();
    const start = ++this.starts;
    await this.endSession();
    this.index = index;
    this.tell({kind: 'loading', index});
    const s = new PlaybackSession(this.o.api, {
      profileId: this.o.profileId,
      itemId: this.songs[index].itemId,
      playlistId: this.songs[index].playlistId,
      positionMs,
      snapshot: (q) => snapshot(this.o.env, q),
    });
    try {
      const stream = await s.begin();
      if (start !== this.starts) {
        await s.end().catch(() => {});
        return;
      }
      this.session = s;
      await this.o.output.load({
        url: this.o.base + stream.streamUrl,
        kind: stream.streamKind,
        startMs: stream.positionMs,
      });
      this.reporter = setInterval(() => this.report(), REPORT_MS);
    } catch (e) {
      if (start === this.starts) await this.skip(e instanceof Error ? e.message : String(e));
    }
  }

  next() {
    return this.jump(this.index + 1);
  }

  previous() {
    if (this.o.output.positionMs() > RESTART_MS) return this.seek(0);
    return this.jump(Math.max(0, this.index - 1));
  }

  toggle() {
    if (this.o.output.paused()) this.resume();
    else this.pause();
  }

  resume() {
    this.o.output.play();
  }

  pause() {
    this.o.output.pause();
  }

  seek(ms: number) {
    this.o.output.seek(ms);
  }

  positionMs() {
    return this.o.output.positionMs();
  }

  durationMs() {
    return this.o.output.durationMs();
  }

  async stop() {
    this.starts++;
    await this.endSession();
    await this.o.output.stop().catch(() => {});
    this.index = -1;
    this.tell({kind: 'ended'});
  }

  private heard(state: OutputState, reason?: string) {
    if (!this.session) return;
    if (state === 'playing') this.failures = 0;
    if (state === 'playing' || state === 'paused' || state === 'buffering')
      this.tell({kind: state, index: this.index});
    if (state === 'ended') {
      const n = (this.o.advance ?? ((i) => i + 1))(this.index, this.songs.length);
      this.jump(n ?? -1).catch((e) => this.o.report?.('audio.next', e));
    }
    if (state === 'failed') this.failed(reason ?? 'The player failed.');
  }

  /** The server marks the entry bad and answers the next; with none left the song is skipped. */
  private async failed(reason: string) {
    const s = this.session;
    if (!s) return;
    try {
      const u = await s.failed(this.o.output.positionMs(), reason);
      if (s !== this.session) return;
      if (u)
        return await this.o.output.load({
          url: this.o.base + u.stream.streamUrl,
          kind: u.stream.streamKind,
          startMs: u.stream.positionMs,
        });
    } catch (e) {
      this.o.report?.('audio.fallback', e);
    }
    await this.skip(`This song won't play on this Fire TV. ${reason}`);
  }

  private async skip(message: string) {
    this.tell({kind: 'failed', index: this.index, message});
    if (++this.failures >= FAILURES || this.index + 1 >= this.songs.length) return this.stop();
    await this.jump(this.index + 1);
  }

  private report() {
    const s = this.session;
    if (!s) return;
    const out = this.o.output;
    s.position(out.positionMs(), out.paused()).catch((e) => this.o.report?.('audio.report', e));
  }

  private async endSession() {
    clearInterval(this.reporter);
    this.reporter = undefined;
    const s = this.session;
    this.session = undefined;
    if (s) await s.end(this.o.output.positionMs()).catch(() => {});
  }

  private tell(s: AudioState) {
    this.state = s;
    this.listeners.forEach((l) => l(s));
  }
}
