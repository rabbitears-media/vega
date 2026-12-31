// W3cOutput over a fake media element and a fake Shaka: how many `failed`
// events one media error reaches a listener as.
import type {ServerUrl} from '@rabbit-ears/core';
import type {OutputEvent, Source} from '../src/player/player';
import {W3cOutput} from '../src/player/w3c';

type Handlers = Record<string, Array<() => void>>;

jest.mock('../src/player/polyfills', () => ({setMediaElement: () => {}}));
jest.mock('../src/player/system', () => ({}));
jest.mock('@amazon-devices/react-native-w3cmedia', () => {
  const elements: any[] = [];
  class Element {
    handlers: Handlers = {};
    error: {code: number} | null = null;
    paused = true;
    seeking = false;
    currentTime = 0;
    autoplay = false;
    // What the platform does with a source: a file `bad` fails, any other loads.
    onSrc: (src: string) => void = (src) =>
      this.fire(src.includes('bad') ? 'error' : 'loadedmetadata');
    constructor() {
      elements.push(this);
    }
    set src(value: string) {
      setTimeout(() => this.onSrc(value), 0);
    }
    addEventListener(type: string, h: () => void) {
      (this.handlers[type] ??= []).push(h);
    }
    fire(type: string) {
      if (type === 'error') this.error = {code: 4};
      (this.handlers[type] ?? []).forEach((h) => h());
    }
    initialize = async () => {};
    deinitialize = async () => {};
    pause = () => {};
    play = () => {};
  }
  return {
    elements,
    VideoPlayer: class VideoPlayer extends Element {},
    AudioPlayer: class AudioPlayer extends Element {},
    AudioContentType: {},
    AudioUsageType: {},
    decodingInfo: jest.fn(),
  };
});
jest.mock('../vendor/shaka/shaka-player.compiled', () => {
  const players: any[] = [];
  class Player {
    handlers: Array<(e: unknown) => void> = [];
    constructor() {
      players.push(this);
    }
    attach = async () => {};
    configure = () => {};
    destroy = async () => {};
    addEventListener(_type: string, h: (e: unknown) => void) {
      this.handlers.push(h);
    }
    // Shaka raises its error event, then rejects the load with the same error.
    load = async () => {
      this.handlers.forEach((h) => h({detail: {code: 1001}}));
      throw new Error('Shaka error 1001');
    };
  }
  return {
    players,
    Player,
    polyfill: {installAll: () => {}},
    net: {
      NetworkingEngine: {
        unregisterScheme: () => {},
        registerScheme: () => {},
        PluginPriority: {APPLICATION: 1},
      },
      HttpFetchPlugin: {parse: () => {}},
    },
    media: {ClosedCaptionParser: {unregisterParser: () => {}}},
  };
});

const {elements} = jest.requireMock('@amazon-devices/react-native-w3cmedia');

const file = (name: string): Source => ({
  url: `https://server.test/${name}` as ServerUrl,
  kind: 'file',
  startMs: 0,
});

function setup() {
  const output = new W3cOutput('video');
  const failures: string[] = [];
  output.subscribe((e: OutputEvent) => e.state === 'failed' && failures.push(e.reason ?? ''));
  return {output, failures};
}

beforeEach(() => {
  elements.length = 0;
});

test('a file the element cannot play fails once, not once for the event and once for the load', async () => {
  const {output, failures} = setup();
  await output.load(file('bad.mkv'));
  expect(failures).toEqual(['Media error 4: ']);
});

test('an HLS stream fails once when Shaka raises its error and rejects the load', async () => {
  const {output, failures} = setup();
  await output.load({...file('index.m3u8'), kind: 'hls'});
  expect(failures).toEqual(['Shaka error 1001']);
});

test('a later load fails again, and an error once playing is reported', async () => {
  const {output, failures} = setup();
  await output.load(file('bad.mkv'));
  await output.load(file('good.mkv'));
  expect(failures).toHaveLength(1);
  elements[1].fire('playing');
  elements[1].fire('error');
  expect(failures).toHaveLength(2);
  await output.load(file('bad.mkv'));
  expect(failures).toHaveLength(3);
});

test('a wait once the picture has played counts as a stall, across loads; a seek’s wait does not', async () => {
  const {output} = setup();
  const waits: (boolean | undefined)[] = [];
  output.subscribe((e) => e.state === 'buffering' && waits.push(e.stall));
  await output.load(file('good.mkv'));
  elements[0].fire('waiting');
  expect(output.telemetry().stallCount).toBe(0);
  elements[0].fire('playing');
  elements[0].fire('waiting');
  elements[0].seeking = true;
  elements[0].fire('waiting');
  expect(output.telemetry().stallCount).toBe(1);
  expect(waits).toEqual([false, true, false]);
  await output.load(file('good.mkv'));
  elements[1].fire('waiting');
  elements[1].fire('playing');
  elements[1].fire('waiting');
  expect(output.telemetry().stallCount).toBe(2);
});
