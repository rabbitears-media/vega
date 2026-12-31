// The Output on Vega: the platform's W3C media element, with Shaka feeding it
// HLS through Media Source Extensions and the element's own source taking a
// file. Each load makes a fresh element: an element unloaded and loaded again
// can hang, so the old one is destroyed, never reused.
import {setMediaElement} from './polyfills';
import {
  AudioContentType,
  AudioPlayer,
  AudioUsageType,
  VideoPlayer,
  decodingInfo,
  // eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
} from '@amazon-devices/react-native-w3cmedia';
import type {Env} from './capabilities';
import {audioRoute, displayHdr, displayMode} from './system';
import type {Output, OutputEvent, OutputState, Source, Telemetry} from './player';

// Required after the polyfills above, which the bundle reads as it loads.
const shaka = require('../../vendor/shaka/shaka-player.compiled');

type Element = VideoPlayer | AudioPlayer;

/** A release step that hangs is abandoned after this; the element is dropped either way. */
const RELEASE_MS = 3000;

const settled = (p: Promise<unknown> | undefined) =>
  Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, RELEASE_MS))]);

let shakaReady = false;

/** Shaka's network through the platform's fetch, once per launch. */
function setUpShaka() {
  if (shakaReady) return;
  shakaReady = true;
  shaka.polyfill.installAll();
  for (const scheme of ['http', 'https']) {
    shaka.net.NetworkingEngine.unregisterScheme(scheme);
    shaka.net.NetworkingEngine.registerScheme(
      scheme,
      shaka.net.HttpFetchPlugin.parse,
      shaka.net.NetworkingEngine.PluginPriority.APPLICATION,
      true,
    );
  }
  // The server sends subtitles as sidecars; embedded 608 captions are not read.
  shaka.media.ClosedCaptionParser.unregisterParser('video/mp4');
  shaka.media.ClosedCaptionParser.unregisterParser('video/mp2t');
}

export class W3cOutput implements Output {
  private element: Element | undefined;
  private player: any;
  private surface: string | undefined;
  private loads = 0;
  private stalls = 0;
  private listeners = new Set<(e: OutputEvent) => void>();

  constructor(private kind: 'video' | 'audio') {}

  /** From KeplerVideoSurfaceView, which tells the same handle more than once. */
  setSurface(handle: string) {
    if (handle === this.surface) return;
    this.surface = handle;
    (this.element as VideoPlayer | undefined)?.setSurfaceHandle?.(handle);
  }

  clearSurface(handle: string) {
    if (handle !== this.surface) return;
    (this.element as VideoPlayer | undefined)?.clearSurfaceHandle?.(handle);
    this.surface = undefined;
  }

  async load(source: Source, paused = false) {
    const load = ++this.loads;
    await this.release();
    if (load !== this.loads) return;
    this.emit('loading');
    const el: Element =
      this.kind === 'video'
        ? new VideoPlayer()
        : new AudioPlayer(AudioContentType.CONTENT_TYPE_MUSIC, AudioUsageType.USAGE_MEDIA);
    this.element = el;
    setMediaElement(el);
    const mine = () => load === this.loads && this.element === el;
    // One media error reaches here as the element's event and as the rejected load.
    let failed = false;
    const fail = (reason: string) => {
      if (failed || !mine()) return;
      failed = true;
      this.emit('failed', reason);
    };
    try {
      await el.initialize();
      if (!mine()) {
        await settled(el.deinitialize());
        return;
      }
      if (this.surface && el instanceof VideoPlayer) el.setSurfaceHandle(this.surface);
      const on = (type: string, state: OutputState) =>
        el.addEventListener(type, () => mine() && this.emit(state));
      on('playing', 'playing');
      on('pause', 'paused');
      on('ended', 'ended');
      let played = false;
      el.addEventListener('playing', () => {
        played = true;
      });
      el.addEventListener('waiting', () => {
        if (!mine()) return;
        const stall = played && !el.seeking;
        if (stall) this.stalls++;
        this.emit('buffering', undefined, stall);
      });
      el.addEventListener('error', () => {
        const e = el.error as {code?: number; message?: string} | null;
        fail(`Media error ${e?.code ?? '?'}: ${e?.message ?? ''}`);
      });
      if (source.kind === 'hls') await this.loadHls(el, source, fail);
      else await this.loadFile(el, source);
      if (!mine()) return;
      if (paused) this.emit('paused');
      else el.play();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }

  private async loadHls(el: Element, source: Source, fail: (reason: string) => void) {
    setUpShaka();
    const player = new shaka.Player();
    this.player = player;
    await player.attach(el);
    player.configure({
      streaming: {
        rebufferingGoal: 0.01,
        bufferingGoal: source.bufferGoalSeconds ?? 10,
        bufferBehind: 10,
        retryParameters: {maxAttempts: 3},
      },
      manifest: {
        hls: {useSafariBehaviorForLive: false, disableClosedCaptionsDetection: true},
      },
    });
    // Fragmented MP4 segments carry their own timestamps; sequence mode is for TS.
    player.configure('manifest.hls.sequenceMode', false);
    player.addEventListener('error', (e: {detail?: {code?: number; message?: string}}) => {
      fail(`Shaka error ${e.detail?.code ?? '?'}`);
    });
    el.autoplay = false;
    await player.load(source.url, source.live ? undefined : source.startMs / 1000);
  }

  /** The element's own source; the start is set once the file's length is known. */
  private loadFile(el: Element, source: Source) {
    el.autoplay = false;
    return new Promise<void>((resolve, reject) => {
      el.addEventListener('loadedmetadata', () => {
        if (source.startMs > 0) el.currentTime = source.startMs / 1000;
        resolve();
      });
      el.addEventListener('error', () => reject(new Error(`Media error ${el.error?.code ?? '?'}`)));
      el.src = source.url;
    });
  }

  play() {
    this.element?.play();
  }

  pause() {
    this.element?.pause();
  }

  seek(ms: number) {
    if (this.element) this.element.currentTime = Math.max(0, ms) / 1000;
  }

  positionMs() {
    return (this.element?.currentTime ?? 0) * 1000;
  }

  durationMs() {
    const d = this.element?.duration;
    return d !== undefined && Number.isFinite(d) && d > 0 ? d * 1000 : undefined;
  }

  paused() {
    return this.element?.paused ?? true;
  }

  telemetry(): Telemetry {
    const el = this.element;
    let bufferMs = 0;
    try {
      const b = el?.buffered;
      if (el && b?.length) bufferMs = Math.max(0, (b.end(b.length - 1) - el.currentTime) * 1000);
    } catch {
      // Ranges read while the element changes may throw; the report goes without them.
    }
    const s = this.player?.getStats?.();
    return {
      measuredBitrate: s?.estimatedBandwidth || 0,
      bufferMs,
      rungHeight: s?.height || undefined,
      rungBitrate: s?.streamBandwidth || undefined,
      stallCount: this.stalls,
    };
  }

  async stop() {
    this.loads++;
    await this.release();
    this.emit('idle');
  }

  subscribe(listener: (e: OutputEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async release() {
    const el = this.element;
    const player = this.player;
    this.element = undefined;
    this.player = undefined;
    if (!el) return;
    try {
      el.pause();
    } catch {
      // An element that never initialized refuses pause; it is released all the same.
    }
    await settled(player?.destroy());
    if (this.surface && el instanceof VideoPlayer) el.clearSurfaceHandle(this.surface);
    await settled(el.deinitialize());
  }

  private emit(state: OutputState, reason?: string, stall?: boolean) {
    this.listeners.forEach((l) => l({state, reason, stall}));
  }
}

const decodes = new Map<string, ReturnType<Env['decodingInfo']>>();

/** This device as the capability snapshot reads it; the decoder's answers are kept for the launch. */
export function vegaEnv(base: string): Env {
  return {
    decodingInfo: (config) => {
      const key = JSON.stringify(config);
      let answer = decodes.get(key);
      if (!answer) {
        answer = decodingInfo(config as never).then((i) => ({
          supported: i.supported,
          smooth: i.smooth,
          powerEfficient: i.powerEfficient,
        }));
        decodes.set(key, answer);
      }
      return answer;
    },
    displayMode,
    host: /^\w+:\/\/(\[[^\]]+\]|[^:/]+)/.exec(base)?.[1] ?? '',
    hdrFormats: displayHdr,
    audioRoute,
  };
}
