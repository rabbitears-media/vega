// Home drawn for Avery (1): the server names Antenna (11) and Comet (13), and
// the replica holds Antenna alone.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {RemoteKeys} from '../src/ui/focus';
import {NavProvider, useStack} from '../src/ui/nav';
import {HomeScreen} from '../src/ui/screens/HomeScreen';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, account, poke, sqlId, uid} from './support/fixture';
import {Visibility, shown} from './support/shown';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

const item = (n: number, title: string) => ({
  id: uid(n),
  libraryId: uid(100),
  kind: 'movie' as const,
  parsedTitle: title,
  addedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  modifiedAt: '2026-01-01T00:00:00Z',
});

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
}

test('Home shows the replica’s items in the server’s rows and opens one on press', async () => {
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await db.run(
      `INSERT INTO item(id, library_id, kind, parsed_title, added_at) VALUES (${sqlId(11)}, ${sqlId(
        100,
      )}, 'movie', 'Antenna', 0)`,
    );
  });
  const server = new FakeServer();
  server.queue(`GET /profiles/${uid(1)}/home`, {
    body: {
      rows: [
        {kind: 'recently_added', entries: [{item: item(11, 'Antenna')}, {item: item(13, 'Comet')}]},
      ],
    },
  });
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <RemoteKeys />
        <HomeScreen />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Recently added', {}, {timeout: 10000})).toBeTruthy();
  expect(takeMarkers()).toContain('home');
  expect(screen.getAllByText('Antenna').length).toBeGreaterThan(0);
  expect(screen.queryByText('Comet')).toBeNull();
  fireEvent.press(screen.getByLabelText('Antenna'));
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([
    {name: 'detail', params: {id: uid(11)}},
  ]);
  // A cold transform cache spends most of this on React Native's first render.
}, 30000);

test('an On now station opens its tuning screen', async () => {
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
  });
  const server = new FakeServer();
  const station = {
    id: uid(51),
    name: 'Movie night',
    kind: 'movies',
    onAir: {status: 'off_schedule', upNext: []},
  };
  server.queue(`GET /profiles/${uid(1)}/home`, {
    body: {rows: [{kind: 'on_now', entries: [{station}]}]},
  });
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <RemoteKeys />
        <HomeScreen />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  fireEvent.press(await screen.findByLabelText('Watch Movies: Movie night', {}, {timeout: 10000}));
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([
    {name: 'station', params: {id: uid(51)}},
  ]);
}, 30000);

test('Home leads with the title in progress, resumes it, and lists the others under Also in progress', async () => {
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    for (const n of [11, 12, 13])
      await db.run(
        `INSERT INTO item(id, library_id, kind, parsed_title, added_at) VALUES (${sqlId(
          n,
        )}, ${sqlId(100)}, 'movie', 'Title ${n}', 0)`,
      );
  });
  const server = new FakeServer();
  const progress = (n: number) => ({
    item: {
      ...item(n, `Title ${n}`),
      metadata: {provider: 'tmdb', status: 'matched', runtimeMinutes: 100},
    },
    watchState: {
      itemId: uid(n),
      positionMs: 25 * 60000,
      watched: false,
      playCount: 0,
      changedAt: '2026-01-01T00:00:00Z',
    },
  });
  server.queue(`GET /profiles/${uid(1)}/home`, {
    body: {
      rows: [
        {kind: 'continue_watching', entries: [progress(11), progress(12)]},
        {
          kind: 'occasion',
          occasion: {id: uid(70), name: 'Winter', headline: 'Tis the Season'},
          entries: [{item: item(13, 'Title 13')}],
        },
      ],
    },
  });
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <RemoteKeys />
        <HomeScreen />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Continue watching', {}, {timeout: 10000})).toBeTruthy();
  // The hero's line and the other title's tile.
  expect(screen.getAllByText('1h 15m left')).toHaveLength(2);
  expect(screen.getByText('Also in progress')).toBeTruthy();
  expect(screen.getByText('Tis the Season')).toBeTruthy();
  const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);
  fireEvent.press(screen.getByLabelText('Resume'));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(11)}}]);
  fireEvent.press(screen.getByLabelText('Details'));
  fireEvent.press(screen.getByLabelText('Title 12'));
  fireEvent.press(screen.getByLabelText('See all Winter'));
  expect(pushed().slice(1)).toEqual([
    {name: 'detail', params: {id: uid(11)}},
    {name: 'detail', params: {id: uid(12)}},
    {name: 'occasion', params: {id: uid(70)}},
  ]);
  // Play/Pause plays a title in progress where Select opens it, and leaves an occasion's tile alone.
  for (const title of ['Title 12', 'Title 13']) {
    fireEvent(screen.getByLabelText(title), 'focus');
    act(() => remote({eventType: 'playpause', eventKeyAction: 0}));
    fireEvent(screen.getByLabelText(title), 'blur');
  }
  expect(pushed().slice(4)).toEqual([{name: 'player', params: {id: uid(12)}}]);
}, 30000);

// Home stays built under the player, which writes the title's watch state every ten seconds.
test('Home covered asks for nothing as watch states and the library change, once each when shown, and nothing for a star', async () => {
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await db.run(
      `INSERT INTO item(id, library_id, kind, parsed_title, added_at) VALUES (${sqlId(11)}, ${sqlId(
        100,
      )}, 'movie', 'Antenna', 0)`,
    );
  });
  replica.profile = uid(1);
  const server = new FakeServer();
  server.on(`GET /profiles/${uid(1)}/home`, () => ({
    body: {rows: [{kind: 'recently_added', entries: [{item: item(11, 'Antenna')}]}]},
  }));
  const asked = () => server.paths().filter((p) => p.endsWith('/home')).length;
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Visibility>
          <HomeScreen />
        </Visibility>
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Recently added', {}, {timeout: 10000})).toBeTruthy();
  const quiet = () => act(() => new Promise((r) => setTimeout(r, 800)));
  await quiet();
  const before = asked();
  await shown(false);
  for (let i = 0; i < 3; i++) {
    await poke(replica, async () => 0, ['watch_state', uid(1), uid(11)]);
    await poke(replica, async () => 0, ['item', uid(11)]);
  }
  await quiet();
  expect(asked()).toBe(before);
  await shown(true);
  await waitFor(() => expect(asked()).toBe(before + 2));
  await quiet();
  expect(asked()).toBe(before + 2);
  // No row shows a star.
  await poke(
    replica,
    (db) => db.run(`INSERT INTO favorite VALUES (${sqlId(1)}, ${sqlId(11)}, 0)`),
    ['favorite', uid(1), uid(11)],
  );
  await quiet();
  expect(asked()).toBe(before + 2);
}, 30000);

test('On now is asked for again as a program it shows ends, and Home whole as the day turns, only while shown', async () => {
  const start = new Date(2030, 0, 1, 23, 50).getTime();
  jest.useFakeTimers({now: start, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  try {
    const replica = await fixture.v1(async (db) => {
      await account(db, 1, 'Avery');
    });
    const program = (n: number, from: number, to: number) => ({
      itemId: uid(n),
      kind: 'movie',
      title: `Program ${n}`,
      startsAt: new Date(start + from * 60000).toISOString(),
      endsAt: new Date(start + to * 60000).toISOString(),
      durationMs: (to - from) * 60000,
    });
    const station = {
      id: uid(51),
      name: 'Movie night',
      kind: 'movies',
      onAir: {status: 'on_air', now: program(61, -10, 5), next: program(62, 5, 35), upNext: []},
    };
    const server = new FakeServer();
    server.on(`GET /profiles/${uid(1)}/home`, () => ({
      body: {rows: [{kind: 'on_now', entries: [{station}]}]},
    }));
    const asks = () =>
      server.sent
        .filter((s) => s.path.endsWith('/home'))
        .map((s) => `${s.query.getAll('rows').join()}@${s.query.get('date')}`);
    const model = {
      api: server.api(),
      base: BASE,
      profile: {id: uid(1)},
      session: {replica},
      image: (p?: string) => imageSource(BASE, 'token', p),
      url: (p?: string) => serverUrl(BASE, p),
      subscribe: () => () => {},
      fail: (_: string, e: unknown) => {
        throw e;
      },
    } as unknown as AppModel;
    render(
      <ModelContext.Provider value={model}>
        <NavProvider>
          <Visibility>
            <HomeScreen />
          </Visibility>
        </NavProvider>
      </ModelContext.Provider>,
    );
    expect(await screen.findByText('On now')).toBeTruthy();
    expect(asks()).toEqual(['@2030-01-01']);
    await act(() => jest.advanceTimersByTimeAsync(4 * 60000));
    expect(asks()).toEqual(['@2030-01-01']);
    await act(() => jest.advanceTimersByTimeAsync(60000));
    await waitFor(() => expect(asks()).toEqual(['@2030-01-01', 'on_now@2030-01-01']));
    // Hidden past midnight, Home asks nothing until shown, then all of it for the new day.
    await shown(false);
    await act(() => jest.advanceTimersByTimeAsync(10 * 60000));
    expect(asks()).toHaveLength(2);
    await shown(true);
    await waitFor(() =>
      expect(asks()).toEqual(['@2030-01-01', 'on_now@2030-01-01', '@2030-01-02']),
    );
  } finally {
    jest.useRealTimers();
  }
}, 30000);

test('a failed ask keeps the On now clock running, and a failed one at midnight asks for the day again', async () => {
  const start = new Date(2030, 0, 1, 23, 50).getTime();
  jest.useFakeTimers({now: start, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  try {
    const replica = await fixture.v1(async (db) => {
      await account(db, 1, 'Avery');
    });
    const program = (n: number, from: number, to: number) => ({
      itemId: uid(n),
      kind: 'movie',
      title: `Program ${n}`,
      startsAt: new Date(start + from * 60000).toISOString(),
      endsAt: new Date(start + to * 60000).toISOString(),
      durationMs: (to - from) * 60000,
    });
    const station = {
      id: uid(51),
      name: 'Movie night',
      kind: 'movies',
      onAir: {status: 'on_air', now: program(61, -10, 5), next: program(62, 5, 35), upNext: []},
    };
    const server = new FakeServer();
    const down = {status: 503, body: {code: 'unavailable', message: 'restarting'}};
    server.queue(
      `GET /profiles/${uid(1)}/home`,
      {body: {rows: [{kind: 'on_now', entries: [{station}]}]}},
      down,
    );
    const asks = () =>
      server.sent
        .filter((s) => s.path.endsWith('/home'))
        .map((s) => `${s.query.getAll('rows').join()}@${s.query.get('date')}`);
    const model = {
      api: server.api(),
      base: BASE,
      profile: {id: uid(1)},
      session: {replica},
      image: (p?: string) => imageSource(BASE, 'token', p),
      url: (p?: string) => serverUrl(BASE, p),
      subscribe: () => () => {},
      fail: (_: string, e: unknown) => {
        throw e;
      },
    } as unknown as AppModel;
    render(
      <ModelContext.Provider value={model}>
        <NavProvider>
          <Visibility>
            <HomeScreen />
          </Visibility>
        </NavProvider>
      </ModelContext.Provider>,
    );
    expect(await screen.findByText('On now')).toBeTruthy();
    await act(() => jest.advanceTimersByTimeAsync(5 * 60000));
    await waitFor(() => expect(asks()).toEqual(['@2030-01-01', 'on_now@2030-01-01']));
    await act(() => jest.advanceTimersByTimeAsync(5 * 60000));
    await waitFor(() => expect(asks()).toHaveLength(3));
    expect(asks()[2]).toBe('@2030-01-02');
    // The next program's end, 25 minutes on, finds the day still unanswered.
    await act(() => jest.advanceTimersByTimeAsync(25 * 60000));
    await waitFor(() => expect(asks()).toHaveLength(4));
    expect(asks()[3]).toBe('@2030-01-02');
  } finally {
    jest.useRealTimers();
  }
}, 30000);
