// The capability snapshot a playback start sends: what this Fire TV decodes,
// shows and is connected through. Where the platform reports nothing, the
// answer errs toward the server converting rather than a broken play.
import type {Schemas} from '@rabbit-ears/core';
import {AUTO, type Quality} from '@rabbit-ears/core/quality';

export type Snapshot = Schemas['CapabilitySnapshot'];

interface Decodes {
  supported: boolean;
  powerEfficient?: boolean;
  smooth?: boolean;
}

/** The slice of the platform the snapshot reads, so tests can supply a fake. */
export interface Env {
  decodingInfo(config: unknown): Promise<Decodes>;
  /** The output mode in physical pixels and hertz; undefined without a display. */
  displayMode(): {width: number; height: number; refreshRate: number} | undefined;
  /** The server's host name, as the person typed or picked it. */
  host: string;
  /** What the display shows; empty for SDR or with HDR turned off. */
  hdrFormats(): Schemas['HdrFormat'][];
  /** What the current audio output takes. */
  audioRoute(): Promise<Schemas['AudioRouteCapabilities']>;
}

// One probe per codec profile; profile is ffprobe's name, cs the RFC 6381 string.
const PROBES = [
  {codec: 'h264', profile: 'Baseline', cs: 'avc1.42E033', level: 51, depth: 8},
  {codec: 'h264', profile: 'Constrained Baseline', cs: 'avc1.42E033', level: 51, depth: 8},
  {codec: 'h264', profile: 'Main', cs: 'avc1.4D4033', level: 51, depth: 8},
  {codec: 'h264', profile: 'High', cs: 'avc1.640033', level: 51, depth: 8},
  {codec: 'hevc', profile: 'Main', cs: 'hvc1.1.6.L153.B0', level: 153, depth: 8},
  {codec: 'hevc', profile: 'Main 10', cs: 'hvc1.2.4.L153.B0', level: 153, depth: 10},
  {codec: 'vp9', profile: 'Profile 0', cs: 'vp09.00.50.08', level: 0, depth: 8},
  {codec: 'av1', profile: 'Main', cs: 'av01.0.13M.10', level: 0, depth: 10},
] as const;
const SIZES = [
  [3840, 2160],
  [1920, 1080],
  [1280, 720],
] as const;
const AUDIO: Record<string, string> = {
  aac: 'audio/mp4; codecs="mp4a.40.2"',
  ac3: 'audio/mp4; codecs="ac-3"',
  eac3: 'audio/mp4; codecs="ec-3"',
  mp3: 'audio/mpeg',
  flac: 'audio/mp4; codecs="flac"',
  opus: 'audio/mp4; codecs="opus"',
};

/**
 * The HDR a decoder takes at its own ceiling: HDR10 and HLG asked by transfer
 * function in the wide gamut, Dolby Vision as a profile 5 stream, whose base
 * layer an HDR10 decoder cannot show. HDR10+ rides on HDR10, which the server
 * already accepts for it.
 */
async function hdrFormats(env: Env, d: Schemas['VideoDecoder']): Promise<Schemas['HdrFormat'][]> {
  const ten = PROBES.find((p) => p.codec === d.codec && p.depth === 10);
  if (!ten || d.maxBitDepth < 10) return [];
  const takes = (cs: string, over: object = {}) =>
    env
      .decodingInfo({
        type: 'media-source',
        video: {
          contentType: `video/mp4; codecs="${cs}"`,
          width: d.maxWidth,
          height: d.maxHeight,
          bitrate: 20_000_000,
          framerate: d.maxFrameRate,
          ...over,
        },
      })
      .then((i) => i.supported)
      .catch(() => false);
  const [hdr10, hlg, dolbyVision] = await Promise.all([
    takes(ten.cs, {colorGamut: 'rec2020', transferFunction: 'pq', hdrMetadataType: 'smpteSt2086'}),
    takes(ten.cs, {colorGamut: 'rec2020', transferFunction: 'hlg'}),
    d.codec === 'hevc' ? takes('dvh1.05.06') : false,
  ]);
  const found: Schemas['HdrFormat'][] = [];
  if (hdr10) found.push('hdr10');
  if (hlg) found.push('hlg');
  if (dolbyVision) found.push('dolby_vision');
  return found;
}

export async function decoder(env: Env): Promise<Schemas['DecoderCapabilities']> {
  const found = new Map<string, Schemas['VideoDecoder']>();
  for (const p of PROBES) {
    for (const [width, height] of SIZES) {
      const info = await env
        .decodingInfo({
          type: 'media-source',
          video: {
            contentType: `video/mp4; codecs="${p.cs}"`,
            width,
            height,
            bitrate: 20_000_000,
            framerate: 60,
          },
        })
        .catch(() => undefined);
      if (!info?.supported) continue;
      const d = found.get(p.codec) ?? {
        codec: p.codec,
        profiles: [],
        maxLevel: 0,
        hardware: true,
        maxWidth: 1,
        maxHeight: 1,
        maxFrameRate: 30,
        maxBitDepth: 8,
      };
      d.profiles = [...new Set([...(d.profiles ?? []), p.profile])];
      d.maxLevel = Math.max(d.maxLevel ?? 0, p.level) || undefined;
      d.maxWidth = Math.max(d.maxWidth, width);
      d.maxHeight = Math.max(d.maxHeight, height);
      d.maxFrameRate = info.smooth === false ? Math.max(d.maxFrameRate, 30) : 60;
      d.maxBitDepth = Math.max(d.maxBitDepth, p.depth);
      found.set(p.codec, d);
      break; // largest size first: the first hit is this profile's ceiling
    }
  }
  // Every Fire TV decodes H.264 High; a platform that answers nothing still gets a stream.
  if (!found.size)
    found.set('h264', {
      codec: 'h264',
      profiles: ['High', 'Main'],
      maxLevel: 41,
      hardware: true,
      maxWidth: 1920,
      maxHeight: 1080,
      maxFrameRate: 30,
      maxBitDepth: 8,
    });
  for (const d of found.values()) d.hdrFormats = await hdrFormats(env, d);
  const audioCodecs: string[] = [];
  for (const [codec, contentType] of Object.entries(AUDIO)) {
    const info = await env
      .decodingInfo({type: 'media-source', audio: {contentType}})
      .catch(() => undefined);
    if (info?.supported) audioCodecs.push(codec);
  }
  return {
    protocols: ['http', 'hls'],
    // Direct play goes through the media element's own source, proven for these.
    containers: ['mp4', 'mp3', 'flac'],
    videoCodecs: [...found.values()],
    audioCodecs: audioCodecs.includes('aac') ? audioCodecs : ['aac', ...audioCodecs],
    // The screen parses both and draws the cues itself.
    subtitleFormats: ['webvtt', 'srt'],
    // Shaka on Vega plays fragmented MP4 without sequence mode.
    segmentFormats: ['fmp4'],
  };
}

/** Without a usable display the answer is 1080p at 60 Hz, as on Android. */
export function display(env: Env): Schemas['DisplayCapabilities'] {
  const m = env.displayMode();
  const sized = !!m && m.width > 0 && m.height > 0;
  return {
    width: sized ? Math.max(m.width, m.height) : 1920,
    height: sized ? Math.min(m.width, m.height) : 1080,
    refreshRate: sized && m.refreshRate > 0 ? m.refreshRate : 60,
    hdrFormats: env.hdrFormats(),
  };
}

// Whole-host match: loopback, RFC 1918 and link-local literals, single-label
// names, and the suffixes reserved for home networks.
const PRIVATE =
  /^(localhost|(127|10)(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|169\.254(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|\[?(::1|f[cd][\da-f]{2}:.*|fe[89ab][\da-f]:.*)\]?|[\w-]+|.+\.(local|lan|home\.arpa|internal))\.?$/i;

export function network(env: Env, q: Quality = AUTO): Schemas['NetworkPathCapabilities'] {
  return {
    // A server typed by a private address stands in for local discovery, which Vega lacks.
    discoveredLocally: PRIVATE.test(env.host),
    metered: false,
    lowData: false,
    vpn: false,
    // auto is always sent: the server treats a snapshot without it as a v1 client.
    ...(q.auto ? {auto: true} : {auto: false, ...(q.maxBitrate ? {maxBitrate: q.maxBitrate} : {})}),
  };
}

export async function snapshot(env: Env, q?: Quality): Promise<Snapshot> {
  return {
    decoder: await decoder(env),
    display: display(env),
    audioRoute: await env.audioRoute(),
    network: network(env, q),
  };
}
