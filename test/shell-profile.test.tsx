// The avatar on the shell's bar opens the profile menu, as on Android TV and Apple TV: Switch
// profile, Settings and Sign out, in that order, under the avatar; Back closes it.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useStack} from '../src/ui/nav';
import {Stack} from '../src/ui/Shell';
import {BASE, FakeServer, quietEvents} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
import {pressBack, trapBack} from './support/back';

jest.mock('../src/player/w3c', () => ({W3cOutput: class {}, vegaEnv: () => ({})}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));

jest.setTimeout(60000);

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

trapBack();

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack.map((r) => r.name))}</Text>;
}

async function draw() {
  const replica = await fixture.v1(undefined, true);
  const server = new FakeServer().on('GET /events', quietEvents);
  server.on(`GET /profiles/${uid(0x65)}/home`, () => ({body: {rows: []}}));
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const calls: string[] = [];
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
    switchProfile: async () => {
      calls.push('switch');
    },
    signOut: async () => {
      calls.push('signOut');
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Stack />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  await screen.findByTestId('tab-home', {}, {timeout: 20000});
  return calls;
}

const avatar = () => screen.getByLabelText('Profile: Ada');
const menu = () =>
  screen
    .queryAllByLabelText(/^(Switch profile|Settings|Sign out)$/)
    .map((b) => b.props.accessibilityLabel ?? b.props['aria-label']);

test('the avatar opens the profile menu in order, and Back closes it', async () => {
  await draw();
  expect(menu()).toEqual([]);
  fireEvent.press(avatar());
  expect(menu()).toEqual(['Switch profile', 'Settings', 'Sign out']);
  act(() => pressBack());
  expect(menu()).toEqual([]);
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([]);
});

test('the profile menu opens Settings, switches profile and signs out', async () => {
  const calls = await draw();
  fireEvent.press(avatar());
  fireEvent.press(screen.getByLabelText('Settings'));
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual(['preferences']);
  expect(menu()).toEqual([]);
  act(() => pressBack());
  fireEvent.press(avatar());
  fireEvent.press(screen.getByLabelText('Switch profile'));
  fireEvent.press(avatar());
  fireEvent.press(screen.getByLabelText('Sign out'));
  expect(calls).toEqual(['switch', 'signOut']);
});
