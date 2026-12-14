// The display read, run through Amazon's real JS wrappers
// over a fake native layer: only the turbo modules are faked.
/* eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports */
import {HdrMode, HdrType} from '@amazon-devices/kepler-graphics';
import {displayHdr} from '../src/player/system';

// The wrappers read their native module as they load, so the fakes are built
// in the factory and fetched back from it.
jest.mock('@amazon-devices/keplerscript-turbomodule-api', () => {
  const natives: Record<string, Record<string, jest.Mock>> = {
    AmazonGraphicsTurboModule: {
      isPrimaryDisplayConnected: jest.fn(),
      getHdrMode: jest.fn(),
      getCurrentConfig: jest.fn(),
      getAllSupportedConfigs: jest.fn(),
    },
  };
  return {TurboModuleRegistry: {getEnforcing: (name: string) => (natives[name] ??= {})}, natives};
});
const {natives: mockNative} = jest.requireMock('@amazon-devices/keplerscript-turbomodule-api') as {
  natives: Record<string, Record<string, jest.Mock>>;
};

const gfx = mockNative.AmazonGraphicsTurboModule;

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
