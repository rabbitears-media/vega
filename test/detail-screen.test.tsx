// Detail drawn for Avery (1): Resume plays an episode from where she stopped,
// and Play starts a movie over.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {Detail} from '../src/ui/screens/detail';
import {world} from './detail-world';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {trappingRow} from './support/focus';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

function Pushed() {
  const nav = useNav();
  return <Text testID="pushed">{JSON.stringify(nav.stack)}</Text>;
}

async function open(id: number, server = new FakeServer()) {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const down = () => ({status: 503, body: {code: 'unavailable', message: ''}});
  server.on(`GET /items/${uid(id)}`, down);
  server.on(`GET /items/${uid(id)}/related`, down);
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), kind: 'adult'},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Detail params={{id: uid(id)}} />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  return server;
}

/** Retries f between real waits, for answers that come back through the replica's own thread. */
async function until<T>(f: () => T): Promise<T> {
  for (let i = 0; i < 50; i++)
    try {
      return f();
    } catch {
      await act(() => new Promise((r) => setTimeout(r, 100)));
    }
  return f();
}

const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

// Neither names a position, as on Apple TV: the player first asks about the
// title playing on another device, and the server resumes from watch state.
test('an episode with a position offers Resume, which plays from watch state', async () => {
  await open(23);
  fireEvent.press(await screen.findByText('Resume', {}, {timeout: 10000}));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(23)}}]);
}, 30000);

test('a movie with no position offers Play, which plays from watch state', async () => {
  await open(12);
  const play = await screen.findByText('Play', {}, {timeout: 10000});
  expect(takeMarkers()).toContain(`detail ${uid(12)}`);
  fireEvent.press(play);
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(12)}}]);
}, 30000);

test('the buttons under a title are a row whose ends hold focus', async () => {
  await open(12);
  await screen.findByText('Play', {}, {timeout: 10000});
  const row = trappingRow(screen.getByLabelText('Play'));
  expect(row).toBeDefined();
  expect(trappingRow(screen.getByLabelText('More'))).toBe(row);
}, 30000);

test('More opens a Watch Together whose lobby replaces Play, and Play together opens the player in it', async () => {
  const server = new FakeServer();
  const wt = (o: object) => ({
    id: uid(90),
    itemId: uid(12),
    kind: 'movie',
    title: 'Movie',
    status: 'open',
    started: false,
    members: [
      {accountId: uid(1), name: 'Avery', thisDevice: true, joinedAt: '2026-12-14T10:00:00Z'},
    ],
    playing: false,
    positionMs: 0,
    effectivePositionMs: 0,
    version: 1,
    serverTimeMs: Date.now(),
    effectiveAtMs: Date.now(),
    ...o,
  });
  server.on('GET /watch-together', () => ({body: {items: []}}));
  server.on('POST /watch-together', () => ({status: 201, body: wt({})}));
  // Held reads answer nothing new until the test plays.
  server.on(`GET /watch-together/${uid(90)}`, () => new Promise(() => {}));
  server.on(`PUT /watch-together/${uid(90)}/state`, () => ({
    body: wt({started: true, playing: true, positionMs: 0, version: 2}),
  }));
  await open(12, server);
  fireEvent.press(await screen.findByText('More', {}, {timeout: 10000}));
  fireEvent.press(await screen.findByText('Watch Together'));
  fireEvent.press(await until(() => screen.getByText('Play together')));
  expect(screen.queryByText('Play')).toBeNull();
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toEqual({
    name: 'player',
    params: {id: uid(12), startMs: '0', together: uid(90)},
  });
}, 30000);
