// The seam playback lands in: a platform Output plays one stream at a time;
// the session and controller decide what it plays and tell the server.
import type {ServerUrl} from '@rabbit-ears/core';

export interface Source {
  /** The server's stream URLs carry their own authorization. */
  url: ServerUrl;
  kind: 'file' | 'hls';
  /** Where to start; ignored for live, which starts at its edge. */
  startMs: number;
  live?: boolean;
  /** Seconds of stream past the playhead an HLS player aims to hold. */
  bufferGoalSeconds?: number;
}

export type OutputState =
  | 'idle'
  | 'loading'
  | 'buffering'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'failed';

export interface OutputEvent {
  state: OutputState;
  /** The platform's own words when state is failed. */
  reason?: string;
  /** When state is buffering: the wait is one Telemetry's stallCount counts. */
  stall?: boolean;
}

/** What the player reports every ten seconds as throughput telemetry. */
export interface Telemetry {
  measuredBitrate: number;
  bufferMs: number;
  /** The variant playing, when an HLS player knows it. */
  rungHeight?: number;
  rungBitrate?: number;
  /** Waits for data once the picture played, a seek's not counted, since the output was made. */
  stallCount: number;
}

export interface Output {
  /** Replaces whatever played with source and plays it, unless paused is set. */
  load(source: Source, paused?: boolean): Promise<void>;
  play(): void;
  pause(): void;
  seek(ms: number): void;
  positionMs(): number;
  /** Undefined until known, and for live. */
  durationMs(): number | undefined;
  paused(): boolean;
  telemetry(): Telemetry;
  /** Releases the platform's player; nothing plays after. */
  stop(): Promise<void>;
  subscribe(listener: (e: OutputEvent) => void): () => void;
}
