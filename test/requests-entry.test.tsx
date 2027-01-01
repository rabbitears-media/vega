// Requests in the profile menu, between Settings and Sign out: offered while Me says requests are
// on and the server lists request-withdraw, disabled while the server does not answer, and its
// screens leave the stack when Me turns requests off.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Pressable, Text} from 'react-native';
import {ok, serverUrl} from '@rabbit-ears/core';
import {imageSource, type AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav, useStack} from '../src/ui/nav';
import {Stack} from '../src/ui/Shell';
import {BASE, FakeServer, quietEvents} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {trapBack} from './support/back';

jest.mock('../src/player/w3c', () => ({W3cOutput: class {}, vegaEnv: () => ({})}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));

jest.setTimeout(60000);

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

trapBack();

const NEEDS = 'Needs a connection to your server';

function Pushed() {
  const stack = useStack();
  const nav = useNav();
  return (
    <>
      <Text testID="pushed">{JSON.stringify(stack.map((r) => r.name))}</Text>
      <Pressable
        testID="push-detail"
        role="button"
        accessibilityHint="Pushes Settings"
        onPress={() => nav.push({name: 'preferences'})}>
        <Text>push</Text>
      </Pressable>
    </>
  );
}

async function draw(o: {me?: object; health?: object | 'down'}) {
  const replica = await fixture.v1(undefined, true);
  const server = new FakeServer().on('GET /events', quietEvents);
  server.on(`GET /profiles/${uid(0x65)}/home`, () => ({body: {rows: []}}));
  server.on('GET /watch-together', () => ({body: {items: []}}));
  server.on('GET /discover', () => ({body: {rows: []}}));
  server.on('GET /requests', () => ({body: {items: []}}));
  const listeners = new Set<() => void>();
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(0x65), name: 'Ada', kind: 'adult'},
    session: {replica},
    me: {requests: true, ...o.me},
    health: o.health === 'down' ? undefined : o.health,
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    fail: () => {},
    storage: {get: () => undefined, set: () => {}},
    refreshProfile: async () => {},
    readHealth: async () => {
      if (o.health === 'down') throw new TypeError('Network request failed');
      return ok(server.api().GET('/health'));
    },
  } as unknown as AppModel & {me: {requests: boolean}};
  if (o.health !== 'down')
    server.on('GET /health', () => ({body: {version: '0.64.0', ...(o.health as object)}}));
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Stack />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  await screen.findByTestId('tab-home', {}, {timeout: 20000});
  return {model, change: () => act(async () => listeners.forEach((l) => l()))};
}

const WITH = {features: ['request-withdraw']};
const menu = () =>
  screen
    .queryAllByLabelText(/^(Switch profile|Settings|Requests|Sign out)$/)
    .map((b) => b.props.accessibilityLabel ?? b.props['aria-label']);
const open = () => fireEvent.press(screen.getByLabelText('Profile: Ada'));
const stack = () => JSON.parse(screen.getByTestId('pushed').props.children);

test('Requests follows Settings while requests are on at a server that lists request-withdraw, and opens its screen', async () => {
  await draw({health: WITH});
  open();
  await waitFor(() =>
    expect(menu()).toEqual(['Switch profile', 'Settings', 'Requests', 'Sign out']),
  );
  fireEvent.press(screen.getByLabelText('Requests'));
  expect(stack()).toEqual(['requests']);
  expect(await screen.findByText('Browse', {}, {timeout: 20000})).toBeTruthy();
});

test.each([
  ['Me says requests are off', {me: {requests: false}, health: WITH}],
  ['Me names none', {me: {requests: undefined}, health: WITH}],
  ['the server does not list request-withdraw', {health: {features: ['events-exact-kinds']}}],
])('Requests is not offered when %s', async (_, o) => {
  await draw(o);
  open();
  await act(async () => {});
  expect(menu()).toEqual(['Switch profile', 'Settings', 'Sign out']);
});

test('with the server out of reach Requests is there, disabled, and says it needs the connection', async () => {
  await draw({health: 'down'});
  open();
  await waitFor(() => expect(screen.getByText(NEEDS)).toBeTruthy());
  expect(menu()).toEqual(['Switch profile', 'Settings', 'Requests', 'Sign out']);
  const entry = screen.getByLabelText('Requests');
  expect(entry.props.accessibilityHint).toContain(NEEDS);
  expect(entry.props.accessibilityState?.disabled).toBe(true);
  fireEvent.press(entry);
  expect(stack()).toEqual([]);
});

test('its screens leave the stack, wherever they lie, when Me turns requests off', async () => {
  const {model, change} = await draw({health: WITH});
  open();
  await waitFor(() => expect(menu()).toContain('Requests'));
  fireEvent.press(screen.getByLabelText('Requests'));
  fireEvent.press(screen.getByTestId('push-detail'));
  expect(stack()).toEqual(['requests', 'preferences']);
  model.me.requests = false;
  await change();
  expect(stack()).toEqual(['preferences']);
});
