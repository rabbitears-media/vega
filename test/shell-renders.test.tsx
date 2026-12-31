// What the shell draws again over Ada's (101) seeded replica: Home stands in for every tab's
// screen, saying whether it is shown each time it is drawn.
import {act, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react-native';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';
import React, {type ReactNode} from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav, useStack, type Route} from '../src/ui/nav';
import {Shell, Stack, useLibraryKinds} from '../src/ui/Shell';
import {BASE, FakeServer, quietEvents} from './support/fake-server';
import {PLATFORM} from '../src/app/link';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {Visibility, shown} from './support/shown';
import {pressBack, trapBack} from './support/back';
import {askedFocus} from './support/focus';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

jest.mock('../src/player/w3c', () => ({
  W3cOutput: jest.requireActual('./player-support').FakeOutput,
  vegaEnv: () => ({}),
}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));
const mockDrawn: boolean[] = [];
let mockHeld = 0;
// The navigator the shell holds, as Home sees it.
const mockNav: {current?: ReturnType<typeof useNav>} = {};
jest.mock('../src/ui/screens/HomeScreen', () => {
  const {Fragment, createElement, useContext} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  const {Shown} = jest.requireActual('../src/ui/focus');
  const {useNav: navOf} = jest.requireActual('../src/ui/nav');
  // Apart from Home, so a push or pop draws Home no more than before; memoized, so only the
  // navigator can draw it, as it does a memoized tile.
  const Holder = jest.requireActual('react').memo(() => {
    mockHeld++;
    mockNav.current = navOf();
    return null;
  });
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

// A video page records each mount and each draw, by id, whether it is shown, and the remote's keys
// and Backs it hears; it has two controls, the first preferred.
const mockMounts: string[] = [];
const mockDraws: string[] = [];
const mockShown: Record<string, boolean> = {};
const mockHeard: string[] = [];
jest.mock('../src/ui/screens/youtube', () => {
  const {Fragment, createElement, useContext, useEffect} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  const {Focusable, Shown, useRemote, useStable} = jest.requireActual('../src/ui/focus');
  const {useBack} = jest.requireActual('../src/ui/screens/account/parts');
  return {
    ...jest.requireActual('../src/ui/screens/youtube'),
    Video: ({params}: {params: {id: string}}) => {
      mockDraws.push(params.id);
      mockShown[params.id] = useContext(Shown);
      useEffect(() => {
        mockMounts.push(params.id);
      }, []); // eslint-disable-line react-hooks/exhaustive-deps
      useRemote((e: {eventType: string; eventKeyAction: number}) => {
        if (e.eventKeyAction === 0) mockHeard.push(`${params.id} ${e.eventType}`);
      });
      useBack(useStable(() => mockHeard.push(`${params.id} back`)));
      return createElement(
        Fragment,
        null,
        createElement(Focusable, {preferred: true, label: `video ${params.id}`}, () =>
          createElement(Text, null, `video ${params.id}`),
        ),
        createElement(Focusable, {label: `video ${params.id} more`}, () =>
          createElement(Text, null, `video ${params.id} more`),
        ),
      );
    },
  };
});

// The players record each mount and unmount.
const mockLife: string[] = [];
// A declaration, so the hoisted mocks below can call it.
function mockMountsOf(name: string) {
  return () => {
    const {useEffect} = jest.requireActual('react');
    useEffect(() => {
      mockLife.push(`${name} on`);
      return () => {
        mockLife.push(`${name} off`);
      };
    }, []);
    return null;
  };
}
jest.mock('../src/ui/screens/player', () => ({Player: mockMountsOf('player')}));
// A title's details as Watch Together draws them, and no more.
jest.mock('../src/ui/screens/detail', () => {
  const {createElement} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  const {TogetherActions, useTogetherDetails} = jest.requireActual(
    '../src/ui/screens/account/together',
  );
  return {
    ...jest.requireActual('../src/ui/screens/detail'),
    Detail: ({params}: {params: {id: string}}) =>
      createElement(
        TogetherActions,
        {together: useTogetherDetails(params.id)},
        createElement(Text, null, `detail ${params.id}`),
      ),
  };
});
jest.mock('../src/ui/screens/music', () => ({
  ...jest.requireActual('../src/ui/screens/music'),
  NowPlaying: mockMountsOf('now-playing'),
}));

let nav: ReturnType<typeof useNav>;
let stack: Route[];
function Grab() {
  nav = useNav();
  stack = useStack();
  return null;
}

jest.setTimeout(60000);

let fixture: Fixture;
// The model's listeners, which a notice or a read of /me tells.
const listeners = new Set<() => void>();
beforeEach(() => {
  fixture = new Fixture();
  mockDrawn.length = 0;
  mockHeld = 0;
  mockMounts.length = 0;
  mockDraws.length = 0;
  mockHeard.length = 0;
  mockLife.length = 0;
  listeners.clear();
});
trapBack();
afterEach(() => fixture.remove());

const wait = {timeout: 20000};

function modelOf(replica: unknown, server = new FakeServer()) {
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

async function draw(server?: FakeServer) {
  const model = modelOf(await fixture.v1(undefined, true), server);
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

test('a push and a pop draw no useNav consumer on a kept tab again', async () => {
  await draw();
  const drawn = mockHeld;
  act(() => nav.push({name: 'video', params: {id: 'a'}}));
  await screen.findByText('video a', {}, wait);
  act(() => nav.pop());
  expect(stack).toEqual([]);
  expect(mockHeld).toBe(drawn);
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

const names = () => stack.map((r) => r.name);

test('a screen pushed over another keeps it, hidden and not shown, for Back to show as it was', async () => {
  await draw();
  const asked = askedFocus();
  act(() => nav.push({name: 'video', params: {id: 'a'}}));
  act(() => nav.push({name: 'video', params: {id: 'b'}}));
  await screen.findByText('video b', {}, wait);
  expect(mockMounts).toEqual(['a', 'b']);
  expect(mockShown).toEqual({a: false, b: true});
  asked.length = 0;
  act(() => nav.pop());
  expect(mockMounts).toEqual(['a', 'b']);
  expect(mockShown.a).toBe(true);
  // Its preferred control asks for focus again, as a tab's does when Back uncovers it.
  expect(asked).toEqual(['video a']);
});

test('Back asks the control the user left for focus, not the preferred one', async () => {
  await draw();
  const asked = askedFocus();
  act(() => nav.push({name: 'video', params: {id: 'a'}}));
  await screen.findByText('video a', {}, wait);
  await act(async () => fireEvent(screen.getByLabelText('video a more'), 'focus'));
  act(() => nav.push({name: 'video', params: {id: 'b'}}));
  await screen.findByText('video b', {}, wait);
  asked.length = 0;
  act(() => nav.pop());
  expect(asked).toEqual(['video a more']);
});

test('Back asks the preferred control of a page where nothing took focus', async () => {
  await draw();
  const asked = askedFocus();
  act(() => nav.push({name: 'video', params: {id: 'a'}}));
  act(() => nav.push({name: 'video', params: {id: 'b'}}));
  await screen.findByText('video b', {}, wait);
  asked.length = 0;
  act(() => nav.pop());
  expect(asked).toEqual(['video a']);
});

test('Back and the remote reach only the screen shown, never one kept under it', async () => {
  await draw();
  act(() => nav.push({name: 'video', params: {id: 'a'}}));
  act(() => nav.push({name: 'player', params: {id: uid(2)}}));
  act(() => remote({eventType: 'right', eventKeyAction: 0}));
  act(() => pressBack());
  expect(mockHeard).toEqual([]);
  expect(names()).toEqual(['video']);
  act(() => remote({eventType: 'right', eventKeyAction: 0}));
  act(() => pressBack());
  expect(mockHeard).toEqual(['a right', 'a back']);
});

// Each plays on while mounted, and pops itself as its playback ends, which must not pop the screen
// over it.
test('the player and Now playing are never kept under another screen', async () => {
  await draw();
  for (const name of ['player', 'now-playing']) {
    act(() => nav.push({name, params: {id: uid(2)}}));
    act(() => nav.push({name: 'video', params: {id: 'over'}}));
    act(() => nav.pop());
    act(() => nav.pop());
  }
  expect(mockLife).toEqual([
    'player on',
    'player off',
    'player on',
    'player off',
    'now-playing on',
    'now-playing off',
    'now-playing on',
    'now-playing off',
  ]);
});

// Ada's (0x65) Watch Together with Helga (2) on one title (20).
const watching = (extra: Record<string, unknown> = {}) => ({
  id: uid(50),
  itemId: uid(20),
  kind: 'movie',
  title: 'Dune',
  status: 'waiting',
  started: false,
  members: [
    {
      accountId: uid(2),
      name: 'Helga',
      role: 'guest',
      platform: PLATFORM,
      present: true,
      joinedAt: '2026-12-14T10:02:00Z',
    },
  ],
  joinBy: '2026-12-14T11:00:00Z',
  joinMsLeft: 1000,
  playing: false,
  positionMs: 0,
  version: 1,
  serverTime: '2026-12-14T10:00:00Z',
  openedAt: '2026-12-14T10:00:00Z',
  serverTimeMs: 1000,
  effectiveAtMs: 0,
  effectivePositionMs: 0,
  ...extra,
});

/** The title's details pushed twice, the first kept under the second. */
async function titleTwice() {
  act(() => nav.push({name: 'detail', params: {id: uid(20)}}));
  act(() => nav.push({name: 'detail', params: {id: uid(20)}}));
  expect(names()).toEqual(['detail', 'detail']);
  await screen.findByText(`detail ${uid(20)}`, {}, wait);
}

test('the shown page of a title also kept under it still hears its Watch Together', async () => {
  const server = new FakeServer();
  let tell: (a: {body: unknown}) => void = () => {};
  server.on('GET /events', (url) =>
    url.searchParams.has('after')
      ? new Promise((r) => (tell = r))
      : {body: {cursor: '0', resync: false, events: []}},
  );
  await draw(server);
  let items: unknown[] = [];
  server.on('GET /watch-together', () => ({body: {items}}));
  await titleTwice();
  await waitFor(() => expect(server.sent.some((s) => s.query.has('after'))).toBe(true), wait);
  items = [watching()];
  await act(async () =>
    tell({
      body: {
        cursor: '1',
        resync: false,
        events: [{kind: 'watch_together', change: 'opened', itemId: uid(20)}],
      },
    }),
  );
  expect(await screen.findByLabelText('Join Helga', {}, wait)).toBeTruthy();
});

test('after Back, a start heard opens the player from the page it uncovers', async () => {
  const server = new FakeServer().on('GET /events', quietEvents);
  await draw(server);
  const me = {...watching().members[0], accountId: uid(0x65), name: 'Ada', thisDevice: true};
  const lobby = watching({members: [...watching().members, me]});
  server.on('GET /watch-together', () => ({body: {items: [lobby]}}));
  const reads: ((a: {body: unknown}) => void)[] = [];
  server.on(`GET /watch-together/${uid(50)}`, () => new Promise((r) => reads.push(r)));
  act(() => nav.push({name: 'detail', params: {id: uid(20)}}));
  await waitFor(() => expect(reads.length).toBeGreaterThan(0), wait);
  act(() => nav.push({name: 'detail', params: {id: uid(20)}}));
  await screen.findByText('Watch Together · 2 here', {}, wait);
  act(() => nav.pop());
  expect(names()).toEqual(['detail']);
  await act(async () =>
    reads.forEach((r) => r({body: {...lobby, started: true, playing: true, version: 2}})),
  );
  await waitFor(() => expect(names()).toEqual(['detail', 'player']), wait);
});
