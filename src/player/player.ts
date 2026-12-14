// The seam playback lands in. What plays, and how, is decided elsewhere; a
// screen drives a Player and draws its state.
export interface PlayerSource {
  /** Absolute. */
  url: string;
  headers: Record<string, string>;
  startMs: number;
  /** Text tracks the server offers, absolute. */
  subtitles: {url: string; language?: string; label: string}[];
}

export type PlayerState =
  | {kind: 'idle'}
  | {kind: 'loading'}
  | {kind: 'playing' | 'paused'; positionMs: number; durationMs?: number}
  | {kind: 'ended'}
  | {kind: 'failed'; message: string};

export interface Player {
  load(source: PlayerSource): Promise<void>;
  play(): void;
  pause(): void;
  seek(ms: number): void;
  /** Releases the platform's player. */
  stop(): Promise<void>;
  subscribe(listener: (state: PlayerState) => void): () => void;
}
