import {decoder, display, network, type Env} from '../src/player/capabilities';

const env = (supports: (c: string) => boolean, host = 'media.example.com'): Env => ({
  decodingInfo: async (c) => ({supported: supports(JSON.stringify(c)), smooth: true}),
  screen: {width: 3840, height: 2160},
  host,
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
  expect(display(env(() => true))).toMatchObject({width: 3840, height: 2160, hdrFormats: []});
});
