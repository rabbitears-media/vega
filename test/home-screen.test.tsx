// Home drawn for Avery (1): the server names Antenna (11) and Comet (13), and
// the replica holds Antenna alone.
import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {HomeScreen} from '../src/ui/screens/HomeScreen';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, account, sqlId, uid} from './support/fixture';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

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
  const nav = useNav();
  return <Text testID="pushed">{JSON.stringify(nav.stack)}</Text>;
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
