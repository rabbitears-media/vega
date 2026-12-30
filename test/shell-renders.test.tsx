// What the shell draws again over Ada's (101) seeded replica: Home stands in for every tab's
// screen, saying whether it is shown each time it is drawn.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider} from '../src/ui/nav';
import {Stack} from '../src/ui/Shell';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {Visibility} from './support/shown';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

jest.mock('../src/player/w3c', () => ({W3cOutput: class {}, vegaEnv: () => ({})}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));
const mockDrawn: boolean[] = [];
jest.mock('../src/ui/screens/HomeScreen', () => {
  const {createElement, useContext} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  const {Shown} = jest.requireActual('../src/ui/focus');
  return {
    HomeScreen: () => {
      const on = useContext(Shown);
      mockDrawn.push(on);
      return createElement(Text, null, on ? 'Home shown' : 'Home hidden');
    },
  };
});

jest.setTimeout(60000);

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
  mockDrawn.length = 0;
});
afterEach(() => fixture.remove());

const wait = {timeout: 20000};

function modelOf(replica: unknown) {
  const server = new FakeServer();
  server.on('GET /watch-together', () => ({body: {items: []}}));
  return {
    api: server.api(),
    base: BASE,
    profile: {id: uid(0x65), name: 'Ada', kind: 'adult'},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: () => {},
    storage: {get: () => undefined, set: () => {}},
  } as unknown as AppModel;
}

async function draw() {
  const model = modelOf(await fixture.v1(undefined, true));
  render(
    <ModelContext.Provider value={model}>
      <Visibility>
        <NavProvider>
          <Stack />
        </NavProvider>
      </Visibility>
    </ModelContext.Provider>,
  );
  await screen.findByTestId('tab-movies', {}, wait);
  await screen.findByText('Home shown', {}, wait);
}

const focus = (tab: string) =>
  act(async () => fireEvent(screen.getByTestId(`tab-${tab}`), 'focus'));
const blur = (tab: string) => act(async () => fireEvent(screen.getByTestId(`tab-${tab}`), 'blur'));

test('moving along the bar draws again only the tabs it shows and hides', async () => {
  await draw();
  mockDrawn.length = 0;
  await focus('tv');
  await focus('movies');
  await blur('movies');
  await focus('movies');
  await blur('movies');
  expect(mockDrawn).toEqual([false]);
});
