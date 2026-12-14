// What the connected display and audio output report, in the server's terms.
// Both come from the platform's own queries, which already fold in the
// connected TV or receiver; neither reads the media stack's decoders.
/* eslint-disable @amazon-devices/kepler/sdl-package-version-check-imports */
// The privilege rule is per package: the two audio queries made here take none,
// which belongs only to the settings-changing calls.
/* eslint-disable @amazon-devices/kepler/api-privileges-check */
import {Display, DisplayController, HdrMode, HdrType} from '@amazon-devices/kepler-graphics';
import {
  AudioAttributes,
  AudioChannelMask,
  AudioContentType,
  AudioDevice,
  AudioFlags,
  AudioManager,
  AudioSampleFormat,
  AudioUsageType,
  type AudioConfigAttr,
} from '@amazon-devices/keplerscript-audio-lib';
/* eslint-enable @amazon-devices/kepler/sdl-package-version-check-imports */
/* eslint-enable @amazon-devices/kepler/api-privileges-check */
import type {Schemas} from '@rabbit-ears/core';

type HdrFormat = Schemas['HdrFormat'];
type Route = Schemas['AudioRouteCapabilities'];

/**
 * The display's current output mode, not the app's layout window. A display
 * that is gone or fails has none.
 */
export function displayMode() {
  try {
    if (!DisplayController.isPrimaryDisplayConnected()) return undefined;
    const {widthInPixels: width, heightInPixels: height} = Display.getCurrentConfig();
    return {width, height, refreshRate: Display.getCurrentRefreshRateInMillihertz() / 1000};
  } catch {
    return undefined;
  }
}

const HDR: Partial<Record<HdrType, HdrFormat>> = {
  [HdrType.HDR10]: 'hdr10',
  [HdrType.HDR10_PLUS]: 'hdr10plus',
  [HdrType.HLG]: 'hlg',
  [HdrType.DOLBY_VISION]: 'dolby_vision',
};

/**
 * The HDR formats the display shows at its current resolution, none while the
 * user has HDR off. Another resolution's formats are usable only after a mode
 * change the app does not make. A display that is gone or fails answers SDR.
 */
export function displayHdr(): HdrFormat[] {
  try {
    if (
      !DisplayController.isPrimaryDisplayConnected() ||
      !Display.isHDRSupported() ||
      Display.getHdrMode() === HdrMode.DISABLED
    )
      return [];
    const formats = Display.getCurrentConfig().supportedHdrType.flatMap((t) => HDR[t] ?? []);
    return [...new Set(formats)];
  } catch {
    return [];
  }
}

// The server knows these bitstreams by their ffprobe names; E-AC-3 with JOC
// (Atmos) is E-AC-3. DTS and TrueHD have no format in the platform's list
// (MAT is the wrapper TrueHD travels in, not TrueHD), and AC-4 is no codec the
// server converts from.
const BITSTREAM: Partial<Record<AudioSampleFormat, string>> = {
  [AudioSampleFormat.FORMAT_AC3]: 'ac3',
  [AudioSampleFormat.FORMAT_E_AC3]: 'eac3',
  [AudioSampleFormat.FORMAT_E_AC3_JOC]: 'eac3',
};

const MAX_CHANNELS = 16;
const MIN_SAMPLE_RATE = 8000;

const isPcm = (c: AudioConfigAttr) =>
  c.format >= AudioSampleFormat.FORMAT_PCM_8_BIT &&
  c.format <= AudioSampleFormat.FORMAT_PCM_24_BIT_PACKED;

/** The speakers a channel mask names; an invalid mask has none. */
function speakers(mask: AudioChannelMask) {
  if (mask === AudioChannelMask.CHANNEL_INVALID) return 0;
  let n = 0;
  for (let m = mask; m > 0; m = Math.floor(m / 2)) n += m % 2;
  return n;
}

/** What the current output accepts for media; a sink that lists nothing is stereo PCM. */
export async function audioRoute(): Promise<Route> {
  // The sink lists PCM for a plain stream and bitstream formats for a passthrough one.
  const asks = [AudioFlags.FLAG_NONE, AudioFlags.FLAG_PASSTHROUGH].map(async (flags) => {
    const attributes = new AudioAttributes();
    attributes.contentType = AudioContentType.CONTENT_TYPE_MOVIE;
    attributes.usage = AudioUsageType.USAGE_MEDIA;
    attributes.flags = flags;
    attributes.tag = '';
    return AudioManager.getSupportedPlaybackConfigurationsAsync(
      attributes,
      AudioDevice.DEVICE_DEFAULT,
    ).catch(() => [] as AudioConfigAttr[]);
  });
  const configs = (await Promise.all(asks)).flat();
  const pcm = configs.filter(isPcm);
  const widths = pcm.map((c) => speakers(c.channelMask)).filter((n) => n > 0);
  const rates = pcm.map((c) => c.sampleRate).filter((r) => r >= MIN_SAMPLE_RATE);
  return {
    channels: widths.length ? Math.min(Math.max(...widths), MAX_CHANNELS) : 2,
    passthroughCodecs: [...new Set(configs.flatMap((c) => BITSTREAM[c.format] ?? []))],
    ...(rates.length ? {maxSampleRate: Math.max(...rates)} : {}),
  };
}
