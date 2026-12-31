// What the shell draws again over Ada's (101) seeded replica: Home stands in for every tab's
// screen, saying whether it is shown each time it is drawn.
import {act, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react-native';
import React, {type ReactNode} from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {Shell, Stack, useLibraryKinds} from '../src/ui/Shell';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {Visibility, shown} from './support/shown';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

jest.mock('../src/player/w3c', () => ({
  W3cOutput: jest.requireActual('./player-support').FakeOutput,
  vegaEnv: () => ({}),
}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));
const mockDrawn: boolean[] = [];
// The navigator the shell holds, as Home sees it.
const mockNav: {current?: ReturnType<typeof useNav>} = {};
jest.mock('../src/ui/screens/HomeScreen', () => {
  const {Fragment, createElement, useContext} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  const {Shown} = jest.requireActual('../src/ui/focus');
  const {useNav: navOf} = jest.requireActual('../src/ui/nav');
  // Apart from Home, so a push or pop draws Home no more than before.
  const Holder = () => {
    mockNav.current = navOf();
    return null;
  };
  return {
    HomeScreen: () => {
      const on = useContext(Shown);
      mockDrawn.push(on);
      return createElement(
        Fragment,
        null,
        createElement(Text, null, on ? 'Home shown' : 'Home hidden'),
        createElement(Holder),
      );
    },
  };
});

// A video page records each mount and each draw, by id.
const mockMounts: string[] = [];
const mockDraws: string[] = [];
jest.mock('../src/ui/screens/youtube', () => {
  const {createElement, useEffect} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  return {
    ...jest.requireActual('../src/ui/screens/youtube'),
    Video: ({params}: {params: {id: string}}) => {
      mockDraws.push(params.id);
      useEffect(() => {
        mockMounts.push(params.id);
      }, []); // eslint-disable-line react-hooks/exhaustive-deps
      return createElement(Text, null, `video ${params.id}`);
    },
  };
});

let nav: ReturnType<typeof useNav>;
function Grab() {
  nav = useNav();
  return null;
}

jest.setTimeout(60000);

let fixture: Fixture;
// The model's listeners, which a notice or a read of /me tells.
const listeners = new Set<() => void>();
beforeEach(() => {
  fixture = new Fixture();
  mockDrawn.length = 0;
  mockMounts.length = 0;
  mockDraws.length = 0;
  listeners.clear();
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
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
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
          <Grab />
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

test('no screen of a tab is shown while the app is in the background', async () => {
  await draw();
  await shown(false);
  expect(screen.getByText('Home hidden')).toBeTruthy();
  await shown(true);
  expect(screen.getByText('Home shown')).toBeTruthy();
  await focus('tv');
  await shown(false);
  await shown(true);
  expect(mockDrawn.at(-1)).toBe(false);
});

test('a library change that leaves the kinds as they were keeps the tabs as they are', async () => {
  const replica = await fixture.v1(undefined, true);
  const model = modelOf(replica);
  const {result} = renderHook(() => useLibraryKinds(), {
    wrapper: ({children}: {children: ReactNode}) => (
      <ModelContext.Provider value={model}>{children}</ModelContext.Provider>
    ),
  });
  await waitFor(() => expect(result.current).toBeDefined());
  const first = result.current!;
  expect([...first].sort()).toEqual(['movies', 'music', 'tv', 'youtube']);
  await act(() => poke(replica, async () => 0, ['library', uid(1)]));
  await act(() => replica.read(async () => {}));
  expect(result.current).toBe(first);
  await act(() =>
    poke(replica, (db) => db.run(`DELETE FROM library WHERE id = ${sqlId(4)}`), [
      'library',
      uid(4),
    ]),
  );
  await waitFor(() => expect([...result.current!].sort()).toEqual(['movies', 'music', 'tv']));
});

test('a pushed screen put in place of one of its kind mounts fresh', async () => {
  await draw();
  act(() => nav.push({name: 'video', params: {id: 'a'}}));
  await screen.findByText('video a', {}, wait);
  act(() => {
    nav.pop();
    nav.push({name: 'video', params: {id: 'b'}});
  });
  await screen.findByText('video b', {}, wait);
  expect(mockMounts).toEqual(['a', 'b']);
});

test('a notice or a read of /me draws no pushed screen again', async () => {
  const model = modelOf(await fixture.v1(undefined, true)) as AppModel & {notice?: string};
  render(
    <ModelContext.Provider value={model}>
      <Shell />
    </ModelContext.Provider>,
  );
  await screen.findByText('Home shown', {}, wait);
  act(() => mockNav.current!.push({name: 'video', params: {id: 'a'}}));
  await screen.findByText('video a', {}, wait);
  mockDraws.length = 0;
  const changed = () => act(() => listeners.forEach((l) => l()));
  model.notice = 'Couldn’t tune in.';
  changed();
  model.notice = undefined;
  changed();
  model.profile = {...model.profile!};
  changed();
  expect(mockDraws).toEqual([]);
});
