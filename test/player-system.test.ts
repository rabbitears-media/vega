// The display and audio output reads, run through Amazon's real JS wrappers
// over a fake native layer: only the turbo modules are faked.
/* eslint-disable @amazon-devices/kepler/sdl-package-version-check-imports */
/* eslint-disable @amazon-devices/kepler/api-privileges-check */
import {
  AudioChannelMask as Mask,
  AudioDevice,
  AudioFlags,
  AudioSampleFormat as Format,
  AudioUsageType,
} from '@amazon-devices/keplerscript-audio-lib';
import {HdrMode, HdrType} from '@amazon-devices/kepler-graphics';
/* eslint-enable @amazon-devices/kepler/sdl-package-version-check-imports */
/* eslint-enable @amazon-devices/kepler/api-privileges-check */
import {audioRoute, displayHdr, displayMode} from '../src/player/system';

// The wrappers read their native module as they load, so the fakes are built
// in the factory and fetched back from it.
jest.mock('@amazon-devices/keplerscript-turbomodule-api', () => {
  const natives: Record<string, Record<string, jest.Mock>> = {
    AmazonGraphicsTurboModule: {
      isPrimaryDisplayConnected: jest.fn(),
      getHdrMode: jest.fn(),
      getCurrentConfig: jest.fn(),
      getAllSupportedConfigs: jest.fn(),
      getCurrentRefreshRateInMillihertz: jest.fn(),
    },
    AudioManagerClientTurboModule: {getSupportedPlaybackConfigurationsAsync: jest.fn()},
  };
  return {TurboModuleRegistry: {getEnforcing: (name: string) => (natives[name] ??= {})}, natives};
});
const {natives: mockNative} = jest.requireMock('@amazon-devices/keplerscript-turbomodule-api') as {
  natives: Record<string, Record<string, jest.Mock>>;
};

const gfx = mockNative.AmazonGraphicsTurboModule;
const audio = mockNative.AudioManagerClientTurboModule.getSupportedPlaybackConfigurationsAsync;

const config = (...supportedHdrType: HdrType[]) => ({
  widthInPixels: 3840,
  heightInPixels: 2160,
  supportedHdrType,
});

function display(over: {
  current: HdrType[];
  all?: HdrType[][];
  mode?: HdrMode;
  connected?: boolean;
}) {
  gfx.isPrimaryDisplayConnected.mockReturnValue(over.connected ?? true);
  gfx.getHdrMode.mockReturnValue(over.mode ?? HdrMode.ADAPTIVE);
  gfx.getCurrentConfig.mockReturnValue(config(...over.current));
  gfx.getAllSupportedConfigs.mockReturnValue(
    [over.current, ...(over.all ?? [])].map((t) => config(...t)),
  );
}

beforeEach(() => jest.resetAllMocks());

describe('display HDR', () => {
  test("names each format the current configuration lists once, in the server's words", () => {
    display({
      current: [
        HdrType.HDR10,
        HdrType.HDR10,
        HdrType.HDR10_PLUS,
        HdrType.HLG,
        HdrType.DOLBY_VISION,
      ],
    });
    expect(displayHdr()).toEqual(['hdr10', 'hdr10plus', 'hlg', 'dolby_vision']);
  });

  test('HLG and HDR10+ alone do not become HDR10', () => {
    display({current: [HdrType.HLG, HdrType.HDR10_PLUS]});
    expect(displayHdr()).toEqual(['hlg', 'hdr10plus']);
  });

  test('an SDR display lists only NONE, once per refresh rate', () => {
    display({current: [HdrType.NONE, HdrType.NONE, HdrType.NONE]});
    expect(displayHdr()).toEqual([]);
  });

  test('HDR the user turned off in settings is not offered', () => {
    display({current: [HdrType.HDR10], mode: HdrMode.DISABLED});
    expect(displayHdr()).toEqual([]);
  });

  test('HDR only another resolution carries is not offered at this one', () => {
    display({current: [HdrType.NONE], all: [[HdrType.HDR10, HdrType.DOLBY_VISION]]});
    expect(displayHdr()).toEqual([]);
  });

  test('a display that is not connected is SDR, without asking it anything else', () => {
    display({current: [HdrType.HDR10], connected: false});
    expect(displayHdr()).toEqual([]);
    expect(gfx.getCurrentConfig).not.toHaveBeenCalled();
  });

  test('a display that fails mid-query is SDR', () => {
    display({current: [HdrType.HDR10]});
    gfx.getCurrentConfig.mockImplementation(() => {
      throw new Error('display gone');
    });
    expect(displayHdr()).toEqual([]);
  });
});

describe('display mode', () => {
  test("is the current configuration's pixels and refresh rate in hertz", () => {
    gfx.isPrimaryDisplayConnected.mockReturnValue(true);
    gfx.getCurrentConfig.mockReturnValue({widthInPixels: 1920, heightInPixels: 1080});
    gfx.getCurrentRefreshRateInMillihertz.mockReturnValue(59940);
    expect(displayMode()).toEqual({width: 1920, height: 1080, refreshRate: 59.94});
  });

  test('a display that is not connected has no mode, and is asked nothing else', () => {
    gfx.isPrimaryDisplayConnected.mockReturnValue(false);
    expect(displayMode()).toBeUndefined();
    expect(gfx.getCurrentConfig).not.toHaveBeenCalled();
  });

  test('a display that fails mid-query has no mode', () => {
    gfx.isPrimaryDisplayConnected.mockReturnValue(true);
    gfx.getCurrentConfig.mockImplementation(() => {
      throw new Error('display gone');
    });
    expect(displayMode()).toBeUndefined();
  });
});

describe('audio route', () => {
  const cfg = (format: Format, channelMask: Mask, sampleRate = 48000) => ({
    format,
    channelMask,
    sampleRate,
    layout: 0,
  });
  // The sink answers by flag: PCM without it, bitstream formats with PASSTHROUGH.
  const sink = (pcm: ReturnType<typeof cfg>[], encoded: ReturnType<typeof cfg>[] = []) =>
    audio.mockImplementation(async (attrs: {flags: number}) =>
      attrs.flags === AudioFlags.FLAG_PASSTHROUGH ? encoded : pcm,
    );

  test('an AV receiver reports its widest PCM, the Dolby bitstreams it takes and its top rate', async () => {
    sink(
      [
        cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_STEREO),
        cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_5POINT1),
        cfg(Format.FORMAT_PCM_24_BIT, Mask.CHANNEL_7POINT1, 192000),
      ],
      [
        cfg(Format.FORMAT_AC3, Mask.CHANNEL_5POINT1),
        cfg(Format.FORMAT_E_AC3, Mask.CHANNEL_7POINT1),
      ],
    );
    expect(await audioRoute()).toEqual({
      channels: 8,
      passthroughCodecs: ['ac3', 'eac3'],
      maxSampleRate: 192000,
    });
  });

  test('the query is for the current output, as media', async () => {
    sink([cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_STEREO)]);
    await audioRoute();
    expect(audio).toHaveBeenCalledWith(
      expect.objectContaining({usage: AudioUsageType.USAGE_MEDIA}),
      AudioDevice.DEVICE_DEFAULT,
    );
    expect(audio.mock.calls.map(([a]) => a.flags).sort()).toEqual([
      AudioFlags.FLAG_NONE,
      AudioFlags.FLAG_PASSTHROUGH,
    ]);
  });

  test('E-AC-3 with JOC is E-AC-3; AC-4 and MAT name nothing the server knows', async () => {
    sink(
      [cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_STEREO)],
      [
        cfg(Format.FORMAT_E_AC3_JOC, Mask.CHANNEL_5POINT1),
        cfg(Format.FORMAT_AC4, Mask.CHANNEL_5POINT1),
        cfg(Format.FORMAT_MAT, Mask.CHANNEL_7POINT1),
      ],
    );
    expect((await audioRoute()).passthroughCodecs).toEqual(['eac3']);
  });

  test("a bitstream's channel layout does not widen the PCM the route plays", async () => {
    sink(
      [cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_STEREO)],
      [cfg(Format.FORMAT_E_AC3, Mask.CHANNEL_7POINT1)],
    );
    expect(await audioRoute()).toMatchObject({channels: 2, passthroughCodecs: ['eac3']});
  });

  test('a mask counts its speakers; mono is one, an invalid mask none, the rest cap at 16', async () => {
    sink([cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_MONO)]);
    expect((await audioRoute()).channels).toBe(1);
    sink([
      cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_5POINT1POINT4),
      cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_INVALID),
    ]);
    expect((await audioRoute()).channels).toBe(10);
    sink([cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_ALL)]);
    expect((await audioRoute()).channels).toBe(16);
  });

  test('a rate that is not a rate is not reported', async () => {
    sink([cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_STEREO, -1)]);
    expect((await audioRoute()).maxSampleRate).toBeUndefined();
  });

  test('a speaker that lists nothing is stereo PCM', async () => {
    audio.mockRejectedValue(0);
    expect(await audioRoute()).toEqual({channels: 2, passthroughCodecs: []});
  });

  test("one query failing leaves the other's answer", async () => {
    audio.mockImplementation(async (attrs: {flags: number}) => {
      if (attrs.flags === AudioFlags.FLAG_PASSTHROUGH) throw -5;
      return [cfg(Format.FORMAT_PCM_16_BIT, Mask.CHANNEL_5POINT1)];
    });
    expect(await audioRoute()).toMatchObject({channels: 6, passthroughCodecs: []});
  });
});
