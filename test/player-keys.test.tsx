// The player's remote keys as the platform sends them: to every mounted key handler, the
// player's own and those of the controls in it.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {PlayerScreen} from '../src/ui/screens/PlayerScreen';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {FakeOutput, item, settle, stream} from './player-support';

const outputs: FakeOutput[] = [];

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

function Push() {
  const nav = useNav();
  const pushed = React.useRef(false);
  React.useEffect(() => {
    if (!pushed.current) nav.push({name: 'player'});
    pushed.current = true;
  }, [nav]);
  return nav.stack.length ? <PlayerScreen params={{id: uid(11), startMs: '0'}} /> : null;
}

const playPause = () =>
  act(() => {
    remote({eventType: 'playpause', eventKeyAction: 0});
    remote({eventType: 'playpause', eventKeyAction: 1});
  });

async function play(upNext?: {itemId: string; kind: string; title: string}) {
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
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Antenna', {}, {timeout: 10000})).toBeTruthy();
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
  view.unmount();
  await act(settle);
}, 30000);

test('Play/Pause on Next up’s Play now plays the next title once', async () => {
  const {server, view} = await play({itemId: uid(12), kind: 'movie', title: 'Movie 12'});
  act(() => outputs[0].emit('ended'));
  expect(await screen.findByText('Next up: Movie 12')).toBeTruthy();
  fireEvent(screen.getByLabelText('Play now'), 'focus');
  playPause();
  await act(settle);
  expect(screen.queryByText('Next up: Movie 12')).toBeNull();
  expect(server.sent.filter((x) => x.method === 'POST')).toHaveLength(2);
  view.unmount();
  await act(settle);
}, 30000);
