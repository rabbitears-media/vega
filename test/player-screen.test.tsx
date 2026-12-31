// The player screen over a fake output: Avery (1) plays movie 11 with the
// remote's keys sent the way the platform sends them.
import {act, fireEvent, render, screen, within} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {appState} from '@amazon-devices/react-native-kepler';
import type {AppModel} from '../src/app/model';
import {Root} from '../src/ui/App';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav, useStack} from '../src/ui/nav';
import {PlayerScreen} from '../src/ui/screens/PlayerScreen';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {FakeOutput, item, settle, stream} from './player-support';
import {takeMarkers} from './support/ready';
import {pressBack, trapBack} from './support/back';
import {askedFocus} from './support/focus';

const remote: {send?: (e: {eventType: string; eventKeyAction?: number}) => void} = {};
const outputs: FakeOutput[] = [];
/** How often the screen and its seek bar were drawn. */
const mockDrawn = {screen: 0, bar: 0};
/** What the app's shell shows, under the root that knows the app's state. */
let mockShell: () => React.ReactElement | null = () => null;

jest.mock('@amazon-devices/react-native-kepler', () => ({
  ...jest.requireActual('./__mocks__/react-native-kepler'),
  useTVEventHandler: (h: never) => {
    remote.send = h;
  },
}));
jest.mock('../src/ui/Shell', () => ({Shell: () => mockShell()}));
jest.mock('../src/player/w3c', () => ({
  W3cOutput: class {
    constructor() {
      const o = new (jest.requireActual('./player-support').FakeOutput)();
      outputs.push(o);
      return o;
    }
  },
  vegaEnv: () => jest.requireActual('./player-support').fakeEnv,
}));
jest.mock('../src/ui/screens/player/surface', () => ({
  VideoSurface: () => {
    mockDrawn.screen++;
    return null;
  },
}));
jest.mock('../src/ui/screens/player/parts', () => {
  const {createElement} = jest.requireActual('react');
  const parts = jest.requireActual('../src/ui/screens/player/parts');
  return {
    ...parts,
    SeekBar: (p: object) => {
      mockDrawn.bar++;
      return createElement(parts.SeekBar, p);
    },
  };
});

function Stack() {
  const stack = useStack();
  return <Text testID="stack">{stack.map((r) => r.name).join(',')}</Text>;
}

function Push({params = {id: uid(11), startMs: '0'}}: {params?: Record<string, string>}) {
  const nav = useNav();
  const stack = useStack();
  const pushed = React.useRef(false);
  React.useEffect(() => {
    if (!pushed.current) nav.push({name: 'player'});
    pushed.current = true;
  }, [nav]);
  const top = stack[stack.length - 1];
  return top ? <PlayerScreen params={params} /> : null;
}

trapBack();

/** A press and its release, as the remote sends them. */
const send = (eventType: string) =>
  act(() => {
    remote.send!({eventType, eventKeyAction: 0});
    remote.send!({eventType, eventKeyAction: 1});
  });

test('plays, skips back by the profile’s amount to a pending position, and plays from it on Select', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({
    body: {tracks: [{id: uid(601), kind: 'subtitle', language: 'eng', forced: false}]},
  }));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), skipBackSeconds: 30},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push />
        <Stack />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  const out = outputs[0];
  expect(out.loads[0].source.url).toBe(`${BASE}/stream/201/master.m3u8`);
  expect(screen.getByLabelText('1080p Direct play 8 Mb/s')).toBeTruthy();
  for (const part of ['1080p', 'Direct play', '8 Mb/s'])
    expect(screen.getByText(part)).toBeTruthy();

  out.position = 100_000;
  send('left');
  expect(out.isPaused).toBe(true);
  // The pending position's card takes the place of the title row, which it would cover.
  expect(screen.queryByText('Antenna')).toBeNull();
  expect(within(screen.getByTestId('scrub-preview')).getByText('1:10')).toBeTruthy();
  send('left');
  expect(within(screen.getByTestId('scrub-preview')).getByText('0:40')).toBeTruthy();
  fireEvent.press(screen.getByTestId('seek-bar'));
  expect(out.seeks).toEqual([40_000]);
  expect(out.isPaused).toBe(false);
  expect(screen.getByText('Antenna')).toBeTruthy();

  fireEvent.press(screen.getByLabelText('Subtitles'));
  expect(screen.getByLabelText('Only for non-English')).toBeTruthy();
  expect(screen.getByLabelText('English')).toBeTruthy();

  expect(takeMarkers()).not.toContain('player playing');
  act(() => out.emit('playing'));
  expect(takeMarkers()).toEqual(['player playing']);
  act(() => {
    out.pause();
    out.emit('paused');
  });
  expect(takeMarkers()).toEqual(['player paused']);

  view.unmount();
  await act(settle);
  expect(out.stopped).toBe(true);
  expect(server.sent.find((x) => x.method === 'DELETE')?.query.get('positionMs')).toBe('40000');
}, 30000);

test('Back reaches the player first after the shell draws again', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: []}}));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const root = jest.fn(() => true);
  // Shell passes a new onRootBack each time it draws.
  const tree = () => (
    <ModelContext.Provider value={model}>
      <NavProvider onRootBack={() => root()}>
        <Push />
        <Stack />
      </NavProvider>
    </ModelContext.Provider>
  );
  const view = render(tree());
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  outputs[0].position = 100_000;
  send('left');
  expect(screen.getByTestId('scrub-preview')).toBeTruthy();
  view.rerender(tree());
  act(() => pressBack());
  expect(screen.queryByTestId('scrub-preview')).toBeNull();
  expect(screen.getByTestId('stack').props.children).toBe('player');
  expect(root).not.toHaveBeenCalled();
  view.unmount();
  await act(settle);
}, 30000);

test('a title that ends shows Up next; its Autoplay switch is saved for the profile and starts the countdown', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12'},
  }));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: []}}));
  server.on(`PUT /profiles/${uid(1)}/preferences`, () => ({body: {}}));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), autoplay: false},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push />
        <Stack />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  act(() => outputs[0].emit('ended'));
  expect(await screen.findByText('Up next: Movie 12')).toBeTruthy();
  expect(screen.queryByText(/Plays in/)).toBeNull();
  fireEvent.press(screen.getByLabelText('Autoplay: Off'));
  expect(await screen.findByText('Plays in 10s')).toBeTruthy();
  await act(settle);
  expect(
    server.sent.find((x) => x.method === 'PUT' && x.path.endsWith('/preferences'))?.body,
  ).toEqual({autoplay: true});
  view.unmount();
  await act(settle);
}, 30000);

test('Up next in a playlist says the next title’s place in it', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
    body: {itemId: uid(12), kind: 'movie', title: 'Movie 12', index: 4},
  }));
  server.on(`GET /profiles/${uid(1)}/playlists/${uid(70)}`, () => ({
    body: {name: 'MCU Chronological', itemCount: 27},
  }));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: []}}));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), autoplay: false},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push params={{id: uid(11), startMs: '0', playlist: uid(70), index: '3'}} />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  act(() => outputs[0].emit('ended'));
  expect(await screen.findByText('Up next: Movie 12')).toBeTruthy();
  expect(screen.getByText('5 of 27 in MCU Chronological')).toBeTruthy();
  view.unmount();
  await act(settle);
}, 30000);

test('scrubbing shows the frame and chapter there; a held key scans; Down opens the chapters', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  const previews = {
    intervalMs: 10_000,
    count: 360,
    width: 320,
    height: 180,
    frameUrl: '/p/{n}.jpg',
    bifUrl: '/p.bif',
  };
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {previews})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({
    body: {
      tracks: [],
      chapters: [
        {id: uid(701), position: 0, startMs: 0, endMs: 600_000, title: 'Opening'},
        {id: uid(702), position: 1, startMs: 600_000, endMs: 3_600_000, title: 'Lighthouse'},
      ],
    },
  }));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), skipBackSeconds: 10, skipForwardSeconds: 10},
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push />
        <Stack />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  const out = outputs[0];
  out.position = 1_000_000;
  await act(() => new Promise((r) => setTimeout(r, 300)));
  expect(screen.getByText('2 · Lighthouse')).toBeTruthy();

  act(() => remote.send!({eventType: 'right', eventKeyAction: 0}));
  expect(screen.getByTestId('scrub-preview')).toBeTruthy();
  expect(screen.getByText('+0:10')).toBeTruthy();
  expect(screen.queryByText('40 s a second')).toBeNull();
  expect(screen.getByLabelText('Preview').props.source).toEqual({uri: `${BASE}/p/101.jpg`});
  await act(() => new Promise((r) => setTimeout(r, 900)));
  expect(screen.getByText('40 s a second')).toBeTruthy();
  expect(screen.getByText('Release to stop')).toBeTruthy();
  act(() => remote.send!({eventType: 'right', eventKeyAction: 1}));
  expect(screen.queryByText('40 s a second')).toBeNull();
  const scanned = screen.getByTestId('seek-bar').props.accessibilityLabel;
  await act(() => new Promise((r) => setTimeout(r, 400)));
  expect(screen.getByTestId('seek-bar').props.accessibilityLabel).toBe(scanned);
  // One 10 s skip to 16:50, then at least one 10 s scan step.
  expect(scanned).toMatch(/^17:[0-2]0 of 1:00:00$/);

  fireEvent.press(screen.getByTestId('seek-bar'));
  send('down');
  expect(screen.getByTestId('chapter-strip')).toBeTruthy();
  // Below the seek bar, as on Apple TV, in place of the buttons.
  expect(screen.queryByText('Subtitles')).toBeNull();
  fireEvent.press(screen.getAllByLabelText('1 · Opening')[0]);
  expect(out.seeks.at(-1)).toBe(0);
  expect(screen.queryByTestId('chapter-strip')).toBeNull();
  view.unmount();
  await act(settle);
}, 30000);

test('Back on a button returns to the seek bar, a closed menu to its button, and Up closes the chapters, as on Apple TV', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({
    body: {
      tracks: [],
      chapters: [
        {id: uid(701), position: 0, startMs: 0, endMs: 600_000, title: 'Opening'},
        {id: uid(702), position: 1, startMs: 600_000, endMs: 3_600_000, title: 'Lighthouse'},
      ],
    },
  }));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push />
        <Stack />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  const asked = askedFocus();
  const stack = () => screen.getByTestId('stack').props.children;

  fireEvent(screen.getByLabelText('Subtitles'), 'focus');
  asked.length = 0;
  act(() => pressBack());
  expect(stack()).toBe('player');
  expect(asked).toEqual(['seek-bar']);
  fireEvent(screen.getByTestId('seek-bar'), 'focus');

  fireEvent.press(screen.getByLabelText('Subtitles'));
  asked.length = 0;
  fireEvent.press(screen.getByLabelText('Off'));
  expect(asked).toEqual(['Subtitles']);
  fireEvent.press(screen.getByLabelText('Subtitles'));
  asked.length = 0;
  act(() => pressBack());
  expect(screen.queryByLabelText('Off')).toBeNull();
  expect(asked).toEqual(['Subtitles']);
  expect(stack()).toBe('player');

  fireEvent(screen.getByTestId('seek-bar'), 'focus');
  send('down');
  expect(screen.getByTestId('chapter-strip')).toBeTruthy();
  asked.length = 0;
  send('up');
  expect(screen.queryByTestId('chapter-strip')).toBeNull();
  expect(asked).toContain('seek-bar');
  view.unmount();
  await act(settle);
}, 30000);

describe('a title that ends with the chapters or a menu open', () => {
  const chapters = [
    {id: uid(701), position: 0, startMs: 0, endMs: 600_000, title: 'Opening'},
    {id: uid(702), position: 1, startMs: 600_000, endMs: 3_600_000, title: 'Lighthouse'},
  ];
  async function ended(open: () => void) {
    outputs.length = 0;
    const server = new FakeServer();
    server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
    server.on(`GET /items/${uid(12)}`, () => ({body: item(12, {parsedTitle: 'Beacon'})}));
    server.queue(
      'POST /playback/sessions',
      {status: 201, body: stream(201)},
      {status: 201, body: stream(202)},
    );
    server.on('DELETE /playback/sessions/' + uid(202), () => ({status: 204}));
    server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({
      body: {itemId: uid(12), kind: 'movie', title: 'Beacon'},
    }));
    server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
    server.on(`GET /media-files/${uid(500)}`, () => ({
      body: {tracks: [{id: uid(601), kind: 'subtitle', language: 'eng', forced: false}], chapters},
    }));
    const model = {
      api: server.api(),
      base: BASE,
      profile: {id: uid(1), autoplay: false},
      url: (p?: string) => serverUrl(BASE, p),
      subscribe: () => () => {},
      fail: (_: string, e: unknown) => {
        throw e;
      },
      tell: () => {},
    } as unknown as AppModel;
    const view = render(
      <ModelContext.Provider value={model}>
        <NavProvider>
          <Push />
          <Stack />
        </NavProvider>
      </ModelContext.Provider>,
    );
    expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
    await act(settle);
    open();
    act(() => outputs[0].emit('ended'));
    expect(await screen.findByText('Up next: Beacon')).toBeTruthy();
    return view;
  }

  test('one Back cancels Up next', async () => {
    const view = await ended(() => {
      fireEvent(screen.getByTestId('seek-bar'), 'focus');
      send('down');
      expect(screen.getByTestId('chapter-strip')).toBeTruthy();
    });
    act(() => pressBack());
    expect(screen.getByTestId('stack').props.children).toBe('');
    view.unmount();
    await act(settle);
  }, 30000);

  test('the next title starts with neither open', async () => {
    const view = await ended(() => {
      fireEvent.press(screen.getByLabelText('Subtitles'));
      expect(screen.getByLabelText('Off')).toBeTruthy();
    });
    fireEvent.press(screen.getByLabelText('Play now'));
    expect(await screen.findByText('Beacon', {}, {timeout: 10000})).toBeTruthy();
    await act(settle);
    expect(screen.queryByLabelText('Off')).toBeNull();
    expect(screen.getByLabelText('Subtitles')).toBeTruthy();
    view.unmount();
    await act(settle);
  }, 30000);
});

test('the chapter strip focuses the playing chapter once, as it opens, and draws again only as the chapter changes', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  const previews = {
    intervalMs: 10_000,
    count: 360,
    width: 320,
    height: 180,
    frameUrl: '/p/{n}.jpg',
    bifUrl: '/p.bif',
  };
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {previews})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({
    body: {
      tracks: [],
      chapters: [
        {id: uid(701), position: 0, startMs: 0, endMs: 600_000, title: 'Opening'},
        {id: uid(702), position: 1, startMs: 600_000, endMs: 3_600_000, title: 'Lighthouse'},
      ],
    },
  }));
  const url = jest.fn((p?: string) => serverUrl(BASE, p));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    url,
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  const out = outputs[0];
  out.position = 500_000;
  act(() => out.emit('playing'));
  fireEvent(screen.getByTestId('seek-bar'), 'focus');
  send('down');
  expect(screen.getAllByLabelText('1 · Opening')[0].props.hasTVPreferredFocus).toBe(true);
  expect(screen.getByText('0:00 · Playing')).toBeTruthy();
  const asked = askedFocus();
  url.mockClear();
  await act(() => new Promise((r) => setTimeout(r, 600)));
  // Within one chapter no card is drawn again.
  expect(url).not.toHaveBeenCalled();
  out.position = 700_000;
  await act(() => new Promise((r) => setTimeout(r, 300)));
  expect(screen.getByText('10:00 · Playing')).toBeTruthy();
  // Focus stays on the card the viewer browses.
  expect(asked).toEqual([]);
  view.unmount();
  await act(settle);
}, 30000);

test('a title playing on another device asks first, and Move here plays it here from there', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('GET /playback/sessions', () => ({
    body: {
      items: [{id: uid(301), deviceName: 'Living Room', thisDevice: false, positionMs: 2_472_000}],
    },
  }));
  server.on(`POST /playback/sessions/${uid(301)}/move`, () => ({body: {positionMs: 2_472_000}}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push params={{id: uid(11)}} />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Playing on Living Room at 41:12')).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Watch Together'})).toBeTruthy();
  expect(server.paths('POST')).toEqual([]);
  fireEvent.press(screen.getByRole('button', {name: 'Move here'}));
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  expect(
    server.sent.find((x) => x.path === '/playback/sessions' && x.method === 'POST')?.body,
  ).toMatchObject({positionMs: 2_472_000});
});

test('in a Watch Together the title row says whom the player is in sync with', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  const member = (n: number, name: string, thisDevice: boolean) => ({
    accountId: uid(n),
    name,
    thisDevice,
    present: true,
    joinedAt: '2026-12-14T10:00:00Z',
  });
  const wt = {
    id: uid(90),
    itemId: uid(11),
    status: 'started',
    started: true,
    members: [member(1, 'Avery', true), member(2, 'Helga', false)],
    playing: false,
    positionMs: 0,
    effectivePositionMs: 0,
    version: 3,
    serverTimeMs: Date.now(),
    effectiveAtMs: Date.now(),
  };
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('GET /playback/sessions', () => ({
    body: {items: [{id: uid(301), deviceName: 'Living Room', thisDevice: false, positionMs: 0}]},
  }));
  server.on('POST /watch-together', () => ({status: 201, body: wt}));
  server.on(`GET /watch-together/${uid(90)}`, () => ({body: wt}));
  server.on(`PUT /watch-together/${uid(90)}/readiness`, () => ({status: 204}));
  server.on(`DELETE /watch-together/${uid(90)}`, () => ({status: 204}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: []}}));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push params={{id: uid(11)}} />
      </NavProvider>
    </ModelContext.Provider>,
  );
  fireEvent.press(await screen.findByRole('button', {name: 'Watch Together'}, {timeout: 10000}));
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByLabelText('In sync with Helga')).toBeTruthy();
  view.unmount();
  await act(settle);
}, 30000);

test('in a segment Skip Intro or Skip Credits shows over the bar’s end, takes focus over hidden controls, and skips', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({
    body: {
      tracks: [],
      segments: [
        {id: uid(801), kind: 'intro', startMs: 0, endMs: 60_000, source: 'audio'},
        {id: uid(802), kind: 'credits', startMs: 3_500_000, endMs: 3_598_000, source: 'audio'},
      ],
    },
  }));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push />
        <Stack />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  const out = outputs[0];
  out.position = 5_000;
  await act(() => new Promise((r) => setTimeout(r, 300)));
  // With the controls up, the seek bar keeps focus and Up reaches the control.
  const skip = () => screen.getByLabelText('Skip Intro');
  expect(skip().props.hasTVPreferredFocus).toBe(false);
  // A scrub has the screen to itself.
  act(() => remote.send!({eventType: 'right', eventKeyAction: 0}));
  act(() => remote.send!({eventType: 'right', eventKeyAction: 1}));
  expect(screen.queryByLabelText('Skip Intro')).toBeNull();
  // Played from there, still in the intro, it shows again at once.
  fireEvent.press(screen.getByTestId('seek-bar'));
  expect(out.seeks.at(-1)).toBe(15_000);
  expect(skip()).toBeTruthy();
  fireEvent.press(skip());
  expect(out.seeks.at(-1)).toBe(60_000);
  expect(screen.queryByLabelText('Skip Intro')).toBeNull();

  // Over hidden controls it takes focus, and Select skips without showing them.
  out.position = 3_550_000;
  await act(() => new Promise((r) => setTimeout(r, 5_300)));
  expect(screen.getByLabelText('Skip Credits').props.hasTVPreferredFocus).toBe(true);
  expect(screen.getByTestId('seek-bar').props.hasTVPreferredFocus).toBe(false);
  fireEvent(screen.getByLabelText('Skip Credits'), 'focus');
  send('select');
  fireEvent.press(screen.getByLabelText('Skip Credits'));
  expect(out.seeks.at(-1)).toBe(3_600_000);
  expect(screen.getByTestId('seek-bar').props.hasTVPreferredFocus).toBe(false);
  view.unmount();
  await act(settle);
}, 30000);

test('the playhead redraws only what shows it, only while the picture plays and it shows', async () => {
  outputs.length = 0;
  const sidecars = [{trackId: uid(602), format: 'webvtt', forced: true, url: '/subs/602.vtt'}];
  const fetched = jest
    .spyOn(global, 'fetch')
    .mockImplementation(
      async () => new Response('WEBVTT\n\n00:00:31.000 --> 00:00:33.000\n<i>Bonjour</i>\n'),
    );
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201, {sidecars})}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: []}}));
  server.on(`PUT /playback/sessions/${uid(201)}/position`, () => ({status: 204}));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  const view = render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Push />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
  await act(settle);
  const out = outputs[0];
  act(() => out.emit('playing'));
  const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
  const drawn = async (ms: number) => {
    const before = {...mockDrawn};
    await wait(ms);
    return {screen: mockDrawn.screen - before.screen, bar: mockDrawn.bar - before.bar};
  };

  // Playing with the controls up: the bar moves on its own, the screen stays as drawn.
  out.position = 30_000;
  const playing = await drawn(600);
  expect(playing.screen).toBe(0);
  expect(playing.bar).toBeGreaterThan(0);
  expect(screen.getByTestId('seek-bar').props.accessibilityLabel).toBe('0:30 of 1:00:00');

  // Paused, nothing moves.
  act(() => {
    out.pause();
    out.emit('paused');
  });
  out.position = 31_000;
  expect(await drawn(600)).toEqual({screen: 0, bar: 0});
  expect(screen.queryByTestId('cue')).toBeNull();

  // Playing with the controls faded, only the subtitles follow the picture.
  act(() => {
    out.play();
    out.emit('playing');
  });
  await wait(5_300);
  expect(await drawn(600)).toEqual({screen: 0, bar: 0});
  expect(screen.getByTestId('cue').props.children).toBe('Bonjour');
  out.position = 34_000;
  await wait(300);
  expect(screen.queryByTestId('cue')).toBeNull();
  expect(fetched).toHaveBeenCalledTimes(1);
  fetched.mockRestore();
  view.unmount();
  await act(settle);
}, 30000);

test('sent to the background, the player stops and closes as Back does', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: []}}));
  const model = {
    phase: {kind: 'browsing'},
    start: async () => {},
    setBackground: () => {},
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  mockShell = () => (
    <NavProvider>
      <Push />
      <Stack />
    </NavProvider>
  );
  const view = render(<Root model={model} />);
  try {
    expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
    await act(settle);
    const out = outputs[0];
    out.position = 61_000;
    await act(async () => appState('background'));
    await act(settle);
    expect(out.stopped).toBe(true);
    expect(screen.getByTestId('stack').props.children).toBe('');
    expect(server.sent.find((x) => x.method === 'DELETE')?.query.get('positionMs')).toBe('61000');
  } finally {
    appState('active');
    view.unmount();
    await act(settle);
  }
}, 30000);
