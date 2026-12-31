// A platform output that plays nothing and records what it was told, and the
// server's answers a playback test needs.
import type {Env} from '../src/player/capabilities';
import type {Output, OutputEvent, OutputState, Source} from '../src/player/player';
import {uid} from './support/fixture';

export class FakeOutput implements Output {
  loads: {source: Source; paused: boolean}[] = [];
  seeks: number[] = [];
  stopped = false;
  position = 0;
  duration: number | undefined = 3_600_000;
  isPaused = false;
  private listeners = new Set<(e: OutputEvent) => void>();

  async load(source: Source, paused = false) {
    this.loads.push({source, paused});
    this.position = source.startMs;
    this.isPaused = paused;
  }
  play() {
    this.isPaused = false;
  }
  pause() {
    this.isPaused = true;
  }
  seek(ms: number) {
    this.seeks.push(ms);
    this.position = ms;
  }
  positionMs() {
    return this.position;
  }
  durationMs() {
    return this.duration;
  }
  paused() {
    return this.isPaused;
  }
  telemetry() {
    return {
      measuredBitrate: 8_000_000.4,
      bufferMs: 12_000.6,
      rungHeight: 1080,
      rungBitrate: 8_000_000,
      stallCount: 2,
    };
  }
  async stop() {
    this.stopped = true;
  }
  subscribe(l: (e: OutputEvent) => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  emit(state: OutputState, reason?: string, stall?: boolean) {
    this.listeners.forEach((l) => l({state, reason, stall}));
  }
}

/** A 1080p H.264 panel's answers, on a home network. */
export const fakeEnv: Env = {
  decodingInfo: async (c) => ({
    supported: JSON.stringify(c).includes('avc1') || JSON.stringify(c).includes('mp4a'),
  }),
  displayMode: () => ({width: 1920, height: 1080, refreshRate: 60}),
  host: '192.168.1.20',
  hdrFormats: () => [],
  audioRoute: async () => ({channels: 2, passthroughCodecs: []}),
};

export const stream = (n: number, over: Record<string, unknown> = {}) => ({
  sessionId: uid(n),
  mediaFileId: uid(500),
  entry: {
    position: 0,
    verdict: 'direct_play',
    videoAction: 'copy',
    audioAction: 'copy',
    subtitleAction: 'none',
    bad: false,
  },
  streamUrl: `/stream/${n}/master.m3u8`,
  streamKind: 'hls',
  positionMs: 0,
  negotiated: {verdict: 'direct_play', width: 1920, height: 1080, bitrate: 8_000_000},
  rungs: [
    {width: 1920, height: 1080, bitrate: 8_000_000, verdict: 'direct_play'},
    {width: 1280, height: 720, bitrate: 3_000_000, verdict: 'video_transcode'},
  ],
  sidecars: [],
  ...over,
});

export const item = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(n),
  libraryId: uid(100),
  kind: 'movie',
  parsedTitle: `Movie ${n}`,
  addedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  modifiedAt: '2026-01-01T00:00:00Z',
  ...over,
});

/** Lets every settled promise run its callbacks. */
export const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
};
