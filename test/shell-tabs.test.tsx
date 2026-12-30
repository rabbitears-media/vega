// The shell's tab bar over Ada's (101) seeded replica: a tab shows the view it last had, a second
// press on the shown tab returns it to its first view, and Movies and TV keep their own.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {Stack} from '../src/ui/Shell';
import {BASE, FakeServer, quietEvents} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
import {pressBack, trapBack} from './support/back';

// The shell's playback is not what these draw.
jest.mock('../src/player/w3c', () => ({W3cOutput: class {}, vegaEnv: () => ({})}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));
// The player's own drawing is player-screen's; these see only what opening it does to the tabs.
jest.mock('../src/ui/screens/player', () => ({Player: () => null}));

jest.setTimeout(60000);

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());
trapBack();

const wait = {timeout: 20000};
const shown = (tab: string) =>
  act(async () => fireEvent(screen.getByTestId(`tab-${tab}`), 'focus'));
const press = (tab: string) => act(async () => fireEvent.press(screen.getByTestId(`tab-${tab}`)));

let nav: ReturnType<typeof useNav>;
function Grab() {
  nav = useNav();
  return null;
}

async function draw() {
  const replica = await fixture.v1(undefined, true);
  const server = new FakeServer().on('GET /events', quietEvents);
  server.on(`GET /profiles/${uid(0x65)}/home`, () => ({body: {rows: []}}));
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const model = {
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
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Stack />
        <Grab />
      </NavProvider>
    </ModelContext.Provider>,
  );
  await screen.findByTestId('tab-movies', {}, wait);
  return replica;
}

test('a tab comes back to the view it last showed, and a second press on it returns to its first', async () => {
  await draw();
  await shown('movies');
  await screen.findByText('9 movies', {}, wait);
  fireEvent.press(screen.getByLabelText('Collections'));
  await screen.findByLabelText('Lent', {}, wait);
  expect(screen.queryByText('9 movies')).toBeNull();
  // TV is its own tab, on its own first view.
  await shown('tv');
  expect(await screen.findByText('5 shows', {}, wait)).toBeTruthy();
  // Back on Movies, Collections is still the view.
  await shown('movies');
  expect(await screen.findByLabelText('Lent', {}, wait)).toBeTruthy();
  expect(screen.queryByText('9 movies')).toBeNull();
  // Selecting the tab already shown returns it to its first view.
  await press('movies');
  expect(await screen.findByText('9 movies', {}, wait)).toBeTruthy();
});

// As on the other clients, a section is built on its first showing and kept for the session: a
// switch back, or Back from a screen pushed over it, shows it as it was, without reading it again.
test('a tab shown again, or uncovered by Back, is drawn at once without reading the replica again', async () => {
  const replica = await draw();
  await shown('movies');
  await screen.findByText('9 movies', {}, wait);
  await shown('tv');
  await screen.findByText('5 shows', {}, wait);
  const read = jest.spyOn(replica, 'read');
  await shown('movies');
  expect(screen.getByText('9 movies')).toBeTruthy();
  expect(screen.queryByText('5 shows')).toBeNull();
  expect(read).not.toHaveBeenCalled();
  // A screen pushed over the tab covers it; Back uncovers it as it was.
  fireEvent.press(screen.getByLabelText('Profile: Ada'));
  await act(async () => fireEvent.press(screen.getByLabelText('Settings')));
  expect(screen.queryByText('9 movies')).toBeNull();
  read.mockClear();
  await act(async () => pressBack());
  expect(screen.getByText('9 movies')).toBeTruthy();
  await act(() => new Promise((r) => setTimeout(r, 700)));
  expect(read).not.toHaveBeenCalled();
});

test('the player opened over a tab leaves the tabs built', async () => {
  await draw();
  await shown('movies');
  const movies = await screen.findByText('9 movies', {}, wait);
  await shown('tv');
  const tv = await screen.findByText('5 shows', {}, wait);
  await act(async () => nav.push({name: 'player', params: {id: uid(2)}}));
  expect(screen.queryByText('5 shows')).toBeNull();
  await act(async () => nav.stack.length && pressBack());
  expect(screen.getByText('5 shows')).toBe(tv);
  await shown('movies');
  expect(screen.getByText('9 movies')).toBe(movies);
});
