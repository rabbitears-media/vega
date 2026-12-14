// Detail drawn for Avery (1): Resume plays an episode from where she stopped,
// and Play starts a movie over.
import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {Detail} from '../src/ui/screens/detail';
import {world} from './detail-world';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

function Pushed() {
  const nav = useNav();
  return <Text testID="pushed">{JSON.stringify(nav.stack)}</Text>;
}

async function open(id: number) {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const server = new FakeServer();
  const down = () => ({status: 503, body: {code: 'unavailable', message: ''}});
  server.on(`GET /items/${uid(id)}`, down);
  server.on(`GET /items/${uid(id)}/related`, down);
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), kind: 'adult'},
    session: {replica},
    auth: {},
    url: (p: string) => BASE + p,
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
}

const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

test('an episode with a position offers Resume, which plays from that position', async () => {
  await open(23);
  fireEvent.press(await screen.findByText('Resume', {}, {timeout: 10000}));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(23), startMs: '600000'}}]);
}, 30000);

test('a movie with no position offers Play, which starts at the beginning', async () => {
  await open(12);
  fireEvent.press(await screen.findByText('Play', {}, {timeout: 10000}));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(12), startMs: '0'}}]);
}, 30000);
