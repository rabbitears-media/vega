// The device-log markers scripts/screenshots.sh waits on, from the hook and the sign-in screens.
import {render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import type {Found} from '../src/app/server';
import {Shown} from '../src/ui/focus';
import {ModelContext} from '../src/ui/model-context';
import {relogReady, useReady} from '../src/ui/ready';
import {ServerScreen, UnencryptedScreen} from '../src/ui/screens/ServerScreen';
import {SignInScreen} from '../src/ui/screens/SignInScreen';
import {WhoScreen} from '../src/ui/screens/WhoScreen';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {takeMarkers} from './support/ready';

beforeEach(() => takeMarkers());

function Probe({marker}: {marker: string | false}) {
  useReady(marker);
  return null;
}

test('a marker is logged each time it appears or changes, not on every draw', () => {
  const r = render(<Probe marker={false} />);
  expect(takeMarkers()).toEqual([]);
  r.rerender(<Probe marker="home" />);
  r.rerender(<Probe marker="home" />);
  expect(takeMarkers()).toEqual(['home']);
  r.rerender(<Probe marker="detail 1" />);
  r.rerender(<Probe marker={false} />);
  r.rerender(<Probe marker="detail 1" />);
  expect(takeMarkers()).toEqual(['detail 1', 'detail 1']);
});

// A screen kept under a pushed one is not in place until Back shows it again.
test('a screen kept but not shown logs no marker, and logs it again once shown', () => {
  const view = (shown: boolean) => (
    <Shown.Provider value={shown}>
      <Probe marker="detail 1" />
    </Shown.Provider>
  );
  const r = render(view(true));
  expect(takeMarkers()).toEqual(['detail 1']);
  r.rerender(view(false));
  expect(takeMarkers()).toEqual([]);
  r.rerender(view(true));
  expect(takeMarkers()).toEqual(['detail 1']);
});

test('a marker still shown is logged again after the device log’s one-second suppression', () => {
  jest.useFakeTimers();
  try {
    const r = render(<Probe marker="detail 1" />);
    expect(takeMarkers()).toEqual(['detail 1']);
    jest.advanceTimersByTime(2000);
    expect(takeMarkers()).toEqual(['detail 1']);
    r.rerender(<Probe marker="player playing" />);
    r.rerender(<Probe marker="player paused" />);
    jest.advanceTimersByTime(2000);
    expect(takeMarkers()).toEqual(['player playing', 'player paused', 'player paused']);
  } finally {
    jest.useRealTimers();
  }
});

test('the latest marker can be logged again, as the device log drops the app’s first lines', () => {
  const r = render(<Probe marker="who" />);
  r.rerender(<Probe marker="home" />);
  takeMarkers();
  relogReady();
  expect(takeMarkers()).toEqual(['home']);
});

const found = {base: BASE, health: {}} as unknown as Found;
const withModel = (model: Partial<AppModel>, node: React.ReactElement) => (
  <ModelContext.Provider value={{subscribe: () => () => {}, ...model} as AppModel}>
    {node}
  </ModelContext.Provider>
);

test('the server, unencrypted and who’s watching screens mark themselves', () => {
  render(withModel({}, <ServerScreen />));
  expect(takeMarkers()).toEqual(['server']);
  render(
    withModel({phase: {kind: 'unencrypted', found}} as Partial<AppModel>, <UnencryptedScreen />),
  );
  expect(takeMarkers()).toEqual(['unencrypted']);
  const profiles = [{id: uid(1), name: 'Avery'}];
  render(
    withModel(
      {phase: {kind: 'who'}, profiles, me: undefined} as unknown as Partial<AppModel>,
      <WhoScreen />,
    ),
  );
  expect(takeMarkers()).toEqual(['who']);
});

test('the link screen marks itself with its code once the server gives one', async () => {
  const server = new FakeServer().queue('POST /device-links', {
    status: 201,
    body: {
      id: uid(9),
      code: 'K7QX2M',
      link: `${BASE}/link`,
      pollToken: 'poll',
      expiresAt: '2099-01-01T00:00:00Z',
    },
  });
  render(
    withModel(
      {anonymous: () => server.api()} as unknown as Partial<AppModel>,
      <SignInScreen found={found} />,
    ),
  );
  expect(takeMarkers()).toEqual([]);
  expect(await screen.findByText('K7QX2M')).toBeTruthy();
  expect(takeMarkers()).toEqual(['link K7QX2M']);
});
