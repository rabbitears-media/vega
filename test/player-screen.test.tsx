// The player screen over a fake output: Avery (1) plays movie 11 with the
// remote's keys sent the way the platform sends them.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {PlayerScreen} from '../src/ui/screens/PlayerScreen';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {FakeOutput, item, settle, stream} from './player-support';

const remote: {send?: (e: {eventType: string; eventKeyAction?: number}) => void} = {};
const outputs: FakeOutput[] = [];

jest.mock('@amazon-devices/react-native-kepler', () => ({
  useTVEventHandler: (h: never) => {
    remote.send = h;
  },
}));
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
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));

function Stack() {
  const nav = useNav();
  return <Text testID="stack">{nav.stack.map((r) => r.name).join(',')}</Text>;
}

function Push() {
  const nav = useNav();
  const pushed = React.useRef(false);
  React.useEffect(() => {
    if (!pushed.current) nav.push({name: 'player'});
    pushed.current = true;
  }, [nav]);
  const top = nav.stack[nav.stack.length - 1];
  return top ? <PlayerScreen params={{id: uid(11), startMs: '0'}} /> : null;
}

const send = (eventType: string) => act(() => remote.send!({eventType, eventKeyAction: 0}));

test('plays, skips back by the profile’s amount to a pending position, and plays from it on Select', async () => {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({
    body: {tracks: [{id: uid(601), kind: 'subtitle', language: 'eng', isForced: false}]},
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

  out.position = 100_000;
  send('left');
  expect(out.isPaused).toBe(true);
  expect(screen.getByText('Paused')).toBeTruthy();
  expect(screen.getByText('1:10')).toBeTruthy();
  send('left');
  expect(screen.getByText('0:40')).toBeTruthy();
  fireEvent.press(screen.getByTestId('seek-bar'));
  expect(out.seeks).toEqual([40_000]);
  expect(out.isPaused).toBe(false);

  fireEvent.press(screen.getByLabelText('Subtitles'));
  expect(screen.getByLabelText('Only for non-English')).toBeTruthy();
  expect(screen.getByLabelText('English')).toBeTruthy();

  view.unmount();
  await act(settle);
  expect(out.stopped).toBe(true);
  expect(server.sent.find((x) => x.method === 'DELETE')?.query.get('positionMs')).toBe('40000');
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
