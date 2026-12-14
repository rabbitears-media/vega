import {decoder, display, network, snapshot, type Env} from '../src/player/capabilities';

const env = (supports: (c: string) => boolean, host = 'media.example.com'): Env => ({
  decodingInfo: async (c) => ({supported: supports(JSON.stringify(c)), smooth: true}),
  displayMode: () => ({width: 3840, height: 2160, refreshRate: 29.97}),
  host,
  hdrFormats: () => [],
  audioRoute: async () => ({channels: 2, passthroughCodecs: []}),
});

test('each codec reports the profiles it decodes and the largest size that decodes', async () => {
  // H.264 High decodes to 1080p only; HEVC Main 10 to 4K; nothing else.
  const d = await decoder(
    env(
      (c) =>
        (c.includes('avc1.640033') && !c.includes('3840')) ||
        c.includes('hvc1.2.4') ||
        c.includes('mp4a') ||
        c.includes('ec-3'),
    ),
  );
  expect(d.videoCodecs).toEqual([
    expect.objectContaining({codec: 'h264', profiles: ['High'], maxWidth: 1920, maxHeight: 1080}),
    expect.objectContaining({
      codec: 'hevc',
      profiles: ['Main 10'],
      maxWidth: 3840,
      maxBitDepth: 10,
    }),
  ]);
  expect(d.audioCodecs).toEqual(['aac', 'eac3']);
});

test('a platform that answers nothing still asks for H.264 and AAC, which every Fire TV plays', async () => {
  const d = await decoder({
    ...env(() => false),
    decodingInfo: () => Promise.reject(new Error('x')),
  });
  expect(d.videoCodecs.map((v) => v.codec)).toEqual(['h264']);
  expect(d.audioCodecs).toEqual(['aac']);
});

test('a private address counts as home; a picked rung caps the network group', () => {
  expect(network(env(() => true, '192.168.1.4')).discoveredLocally).toBe(true);
  expect(network(env(() => true, 'nas.local')).discoveredLocally).toBe(true);
  expect(network(env(() => true)).discoveredLocally).toBe(false);
  expect(
    network(
      env(() => true),
      {auto: false, maxBitrate: 3e6},
    ),
  ).toMatchObject({
    auto: false,
    maxBitrate: 3e6,
  });
  expect(display(env(() => true))).toMatchObject({
    width: 3840,
    height: 2160,
    refreshRate: 29.97,
    hdrFormats: [],
  });
});

describe('display size and rate', () => {
  const shown = (mode: ReturnType<Env['displayMode']>) =>
    display({...env(() => true), displayMode: () => mode});

  test('a panel reported turned on its side is still wider than tall', () => {
    expect(shown({width: 1080, height: 1920, refreshRate: 60})).toMatchObject({
      width: 1920,
      height: 1080,
    });
  });

  test('a display that answers nothing is 1080p at 60 Hz', () => {
    expect(shown(undefined)).toMatchObject({width: 1920, height: 1080, refreshRate: 60});
  });

  test('a mode without a size is that same default; one without a rate keeps its size', () => {
    expect(shown({width: 0, height: 2160, refreshRate: 24})).toMatchObject({
      width: 1920,
      height: 1080,
      refreshRate: 60,
    });
    expect(shown({width: 3840, height: 2160, refreshRate: 0})).toMatchObject({
      width: 3840,
      height: 2160,
      refreshRate: 60,
    });
  });
});

test('the display reports the HDR formats the platform says it shows', () => {
  expect(display({...env(() => true), hdrFormats: () => ['hdr10', 'dolby_vision']})).toMatchObject({
    hdrFormats: ['hdr10', 'dolby_vision'],
  });
});

test("the snapshot carries the platform's display and audio route as they are", async () => {
  const route = {channels: 6, passthroughCodecs: ['ac3'], maxSampleRate: 96000};
  const s = await snapshot({
    ...env(() => false),
    hdrFormats: () => ['hlg'],
    audioRoute: async () => route,
  });
  expect(s.display.hdrFormats).toEqual(['hlg']);
  expect(s.audioRoute).toEqual(route);
});

describe('decoder HDR', () => {
  // The 10-bit HEVC and AV1 decoders; each HDR probe names its transfer function.
  const ten = (c: string) => c.includes('hvc1.2.4') || c.includes('av01.0.13M.10');
  const decodes = (extra: (c: string) => boolean) =>
    env(
      (c) =>
        c.includes('mp4a') ||
        (ten(c) && (!c.includes('transferFunction') || extra(c))) ||
        (c.includes('dvh1') && extra(c)),
    );

  test('HDR10 and HLG are what a 10-bit decoder takes when asked for them by transfer function', async () => {
    const d = await decoder(decodes((c) => c.includes('"pq"') || c.includes('"hlg"')));
    expect(d.videoCodecs.find((v) => v.codec === 'hevc')?.hdrFormats).toEqual(['hdr10', 'hlg']);
    expect(d.videoCodecs.find((v) => v.codec === 'av1')?.hdrFormats).toEqual(['hdr10', 'hlg']);
  });

  test('a decoder that takes PQ but not HLG reports HDR10 alone, and one that takes neither none', async () => {
    const pq = await decoder(decodes((c) => c.includes('"pq"')));
    expect(pq.videoCodecs.find((v) => v.codec === 'hevc')?.hdrFormats).toEqual(['hdr10']);
    const sdr = await decoder(decodes(() => false));
    expect(sdr.videoCodecs.find((v) => v.codec === 'hevc')?.hdrFormats).toEqual([]);
  });

  test('the HDR10 probe asks in the wide gamut at the size the decoder reached', async () => {
    const asked: any[] = [];
    await decoder({
      ...decodes(() => true),
      decodingInfo: async (c) => {
        if (JSON.stringify(c).includes('"pq"')) asked.push(c);
        return {
          supported: JSON.stringify(c).includes('hvc1.2.4') || JSON.stringify(c).includes('mp4a'),
        };
      },
    });
    expect(asked[0].video).toMatchObject({
      contentType: 'video/mp4; codecs="hvc1.2.4.L153.B0"',
      colorGamut: 'rec2020',
      transferFunction: 'pq',
      hdrMetadataType: 'smpteSt2086',
      width: 3840,
      height: 2160,
    });
  });

  test('Dolby Vision is HEVC taking a profile 5 stream', async () => {
    const d = await decoder(decodes((c) => c.includes('dvh1.05')));
    expect(d.videoCodecs.find((v) => v.codec === 'hevc')?.hdrFormats).toEqual(['dolby_vision']);
    expect(d.videoCodecs.find((v) => v.codec === 'av1')?.hdrFormats).toEqual([]);
  });

  test('an 8-bit decoder is asked nothing about HDR', async () => {
    const asked: string[] = [];
    const d = await decoder({
      ...env(() => false),
      decodingInfo: async (c) => {
        asked.push(JSON.stringify(c));
        return {supported: JSON.stringify(c).includes('avc1.640033')};
      },
    });
    expect(d.videoCodecs[0].hdrFormats).toEqual([]);
    expect(asked.some((c) => c.includes('transferFunction'))).toBe(false);
  });
});
