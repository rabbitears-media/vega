// The player's remote keys as the platform sends them: to every mounted key handler, the
// player's own and those of the controls in it.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {StyleSheet} from 'react-native';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {RemoteKeys} from '../src/ui/focus';
import {NavProvider, useNav, useStack} from '../src/ui/nav';
import {PlayerScreen} from '../src/ui/screens/PlayerScreen';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {FakeOutput, item, settle, stream} from './player-support';

const outputs: FakeOutput[] = [];
/** Each key handler handed to the platform as the screen draws; Kepler registers each new one again. */
const mockHanded = new Set<unknown>();

jest.mock('@amazon-devices/react-native-kepler', () => {
  const kepler = jest.requireActual('./__mocks__/react-native-kepler');
  return {
    ...kepler,
    useTVEventHandler: (h: unknown) => {
      mockHanded.add(h);
      return kepler.useTVEventHandler(h);
    },
  };
});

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

function Push({params}: {params: Record<string, string>}) {
  const nav = useNav();
  const stack = useStack();
  const pushed = React.useRef(false);
  React.useEffect(() => {
    if (!pushed.current) nav.push({name: 'player'});
    pushed.current = true;
  }, [nav]);
  return stack.length ? <PlayerScreen params={params} /> : null;
}

const playPause = () =>
  act(() => {
    remote({eventType: 'playpause', eventKeyAction: 0});
    remote({eventType: 'playpause', eventKeyAction: 1});
  });

async function play(
  upNext?: {itemId: string; kind: string; title: string},
  params: Record<string, string> = {id: uid(11), startMs: '0'},
) {
  outputs.length = 0;
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}`, () => ({body: item(11, {parsedTitle: 'Antenna'})}));
  server.on(`GET /items/${uid(12)}`, () => ({body: item(12, {parsedTitle: 'Movie 12'})}));
  server.on('POST /playback/sessions', () => ({status: 201, body: stream(201)}));
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(11)}`, () =>
    upNext ? {body: upNext} : {status: 204},
  );
  server.on(`GET /profiles/${uid(1)}/up-next/${uid(12)}`, () => ({status: 204}));
  server.on(`GET /media-files/${uid(500)}`, () => ({body: {tracks: []}}));
  const onAir = {
    status: 'on_air',
    positionMs: 0,
    upNext: [],
    now: {itemId: uid(11), kind: 'movie'},
  };
  server.on(`GET /stations/${uid(80)}`, () => ({
    body: {name: 'Late Movies', kind: 'movies', onAir},
  }));
  server.on(`POST /stations/${uid(80)}/playback`, () => ({
    status: 201,
    body: {stream: stream(201, {live: true}), onAir},
  }));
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
        <RemoteKeys />
        <Push params={params} />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(
    await screen.findByText(params.station ? 'Late Movies' : 'Antenna', {}, {timeout: 10000}),
  ).toBeTruthy();
  await act(settle);
  return {server, view};
}

// The seek bar is a Focusable too; were it to answer Play/Pause as well, one press would
// pause and play again.
test('one Play/Pause with the seek bar focused pauses once', async () => {
  const {view} = await play();
  fireEvent(screen.getByTestId('seek-bar'), 'focus');
  playPause();
  expect(outputs[0].isPaused).toBe(true);
  playPause();
  expect(outputs[0].isPaused).toBe(false);
  expect(screen.queryByLabelText('Pause')).toBeNull();
  view.unmount();
  await act(settle);
}, 30000);

test('Play/Pause on Up next’s Play now plays the next title once', async () => {
  const {server, view} = await play({itemId: uid(12), kind: 'movie', title: 'Movie 12'});
  act(() => outputs[0].emit('ended'));
  expect(await screen.findByText('Up next: Movie 12')).toBeTruthy();
  fireEvent(screen.getByLabelText('Play now'), 'focus');
  playPause();
  await act(settle);
  expect(screen.queryByText('Up next: Movie 12')).toBeNull();
  expect(server.sent.filter((x) => x.method === 'POST')).toHaveLength(2);
  view.unmount();
  await act(settle);
}, 30000);

/** Whether the controls over the picture show, rather than faded out. */
function overlay() {
  let n = screen.getByTestId('seek-bar').parent;
  while (n && n.props.pointerEvents !== 'box-none') n = n.parent;
  return StyleSheet.flatten(n!.props.style).opacity !== 0;
}

// A station cannot pause, as on the other TV clients: the key only brings the controls up.
test('Play/Pause on a station shows the controls and does not pause', async () => {
  const {view} = await play(undefined, {station: uid(80)});
  await act(() => new Promise((r) => setTimeout(r, 5200)));
  expect(overlay()).toBe(false);
  playPause();
  expect(overlay()).toBe(true);
  expect(outputs[0].isPaused).toBe(false);
  expect(screen.getByText('LIVE')).toBeTruthy();
  // Pause shows first among the controls, dimmed and never focused, as on the other TV clients.
  const pause = screen.getByLabelText('Pause');
  expect(pause.props['aria-disabled']).toBe(true);
  expect(StyleSheet.flatten(pause.props.style).opacity).toBeLessThan(0.5);
  expect(screen.queryAllByRole('button').some((b) => b === pause)).toBe(false);
  view.unmount();
  await act(settle);
}, 30000);

test('the controls fade 3 s after the last key, as on the other TV clients', async () => {
  const {view} = await play(undefined, {station: uid(80)});
  await act(() => new Promise((r) => setTimeout(r, 3400)));
  expect(overlay()).toBe(false);
  view.unmount();
  await act(settle);
}, 30000);

test('the player’s key handler stays registered as the screen draws again', async () => {
  const {view} = await play();
  const before = mockHanded.size;
  act(() => remote({eventType: 'left', eventKeyAction: 0}));
  act(() => remote({eventType: 'left', eventKeyAction: 1}));
  fireEvent.press(screen.getByTestId('seek-bar'));
  act(() => outputs[0].emit('playing'));
  expect(mockHanded.size).toBe(before);
  view.unmount();
  await act(settle);
}, 30000);

test('Up next’s countdown leaves Play now’s key handler registered', async () => {
  const {server, view} = await play({itemId: uid(12), kind: 'movie', title: 'Movie 12'});
  server.on(`PUT /profiles/${uid(1)}/preferences`, () => ({body: {}}));
  act(() => outputs[0].emit('ended'));
  expect(await screen.findByText('Up next: Movie 12')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Autoplay: Off'));
  fireEvent(screen.getByLabelText('Play now'), 'focus');
  expect(await screen.findByText('Plays in 10s')).toBeTruthy();
  mockHanded.clear();
  await act(() => new Promise((r) => setTimeout(r, 2200)));
  expect(screen.getByText('Plays in 8s')).toBeTruthy();
  expect(mockHanded.size).toBe(0);
  view.unmount();
  await act(settle);
}, 30000);
