// Watch Together as the details page and the banner draw it for Avery (1);
// the server names Helga (2) and Jason (3), and no one else.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {PLATFORM} from '../src/app/link';
import type {Together} from '../src/app/together';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';
import {RemoteKeys, Shown} from '../src/ui/focus';
import {Icon} from '../src/ui/icon';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useStack} from '../src/ui/nav';
import {
  LeaveDialog,
  TogetherActions,
  TogetherBanner,
  WaitingCard,
  useTogether,
} from '../src/ui/screens/account';
import {BASE, FakeServer, quietEvents} from './support/fake-server';
import {uid} from './support/fixture';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

let server: FakeServer;
let app: AppModel;
beforeEach(() => {
  server = new FakeServer().on('GET /events', quietEvents);
  app = {...model, api: server.api()} as unknown as AppModel;
});
afterEach(() => jest.useRealTimers());

const member = (
  n: number,
  name: string,
  extra: Partial<Together['members'][number]> = {},
): Together['members'][number] => ({
  accountId: uid(n),
  name,
  role: 'guest',
  deviceName: `${name}’s TV`,
  platform: PLATFORM,
  present: true,
  joinedAt: `2026-12-14T10:0${n}:00Z`,
  ...extra,
});

const together = (itemId: number, extra: Partial<Together> = {}): Together =>
  ({
    id: uid(50 + itemId),
    itemId: uid(itemId),
    kind: 'movie',
    title: 'Dune',
    status: 'waiting',
    started: false,
    members: [member(2, 'Helga')],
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
  } as Together);

const me = member(1, 'Avery', {thisDevice: true});

const model = {
  api: undefined as unknown,
  base: BASE,
  profile: {id: uid(1), name: 'Avery'},
  image: (p?: string) => imageSource(BASE, 'token', p),
  url: (p?: string) => serverUrl(BASE, p),
  subscribe: () => () => {},
  fail: (_: string, e: unknown) => {
    throw e;
  },
};

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
}

const wrap = (ui: React.ReactNode) => (
  <ModelContext.Provider value={app}>
    <NavProvider>
      {ui}
      <Pushed />
    </NavProvider>
  </ModelContext.Provider>
);

const mount = (ui: React.ReactNode) => render(wrap(ui));

/** As the app is hidden or shown again. */
const showing = (shown: boolean, ui: React.ReactNode) =>
  wrap(<Shown.Provider value={shown}>{ui}</Shown.Provider>);

/** A member's held read, which nothing changes while the test runs. */
const held = () => new Promise<never>(() => {});

const asked = (path: string) => server.paths('GET').filter((p) => p === path).length;

function Details({itemId}: {itemId: number}) {
  const t = useTogether(uid(itemId));
  return (
    <TogetherActions together={t}>
      <Text>Play</Text>
    </TogetherActions>
  );
}

test('details offers Join naming the earliest member, under the usual actions', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together(21)]}}));
  server.on(`POST /watch-together/${uid(71)}/join`, () => ({
    body: together(21, {members: [member(2, 'Helga'), me], version: 2}),
  }));
  server.on(`GET /watch-together/${uid(71)}`, held);
  mount(<Details itemId={21} />);
  expect(screen.getByText('Play')).toBeTruthy();
  const join = await screen.findByLabelText('Join Helga');
  expect(takeMarkers()).toContain('together join');
  fireEvent.press(join);
  expect(await screen.findByText('Watch Together · 2 here')).toBeTruthy();
  expect(takeMarkers()).toContain('together lobby');
  // The lobby takes the place of the actions.
  expect(screen.queryByText('Play')).toBeNull();
  expect(screen.getByText('You')).toBeTruthy();
  expect(screen.getByText('Helga')).toBeTruthy();
  expect(screen.getByText('The lobby will stay open until someone presses play.')).toBeTruthy();
});

test('the lobby lists only those the server names, and Play together and Leave act on it', async () => {
  const lobby = together(22, {members: [me, member(2, 'Helga')]});
  server.on('GET /watch-together', () => ({body: {items: [lobby]}}));
  server.on(`PUT /watch-together/${uid(72)}/state`, () => ({
    body: {...lobby, playing: true, started: true, version: 2},
  }));
  server.on(`DELETE /watch-together/${uid(72)}`, () => ({status: 204}));
  server.on(`GET /watch-together/${uid(72)}`, held);
  mount(<Details itemId={22} />);
  expect(await screen.findByTestId('lobby-member-1')).toBeTruthy();
  expect(screen.queryByTestId('lobby-member-2')).toBeNull();
  expect(screen.queryByText('Jason')).toBeNull();
  fireEvent.press(screen.getByText('Play together'));
  await waitFor(() => expect(server.paths('PUT')).toEqual([`/watch-together/${uid(72)}/state`]));
  // Started: the lobby gives way to the actions and the sync row.
  expect(await screen.findByText('In sync with Helga')).toBeTruthy();
  fireEvent.press(screen.getByText('Leave'));
  await waitFor(() => expect(server.paths('DELETE')).toEqual([`/watch-together/${uid(72)}`]));
  expect(screen.queryByText('In sync with Helga')).toBeNull();
});

test('a refusal shows under the actions', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together(23)]}}));
  server.on(`POST /watch-together/${uid(73)}/join`, () => ({
    status: 404,
    body: {code: 'not_found', message: 'That one has ended.'},
  }));
  mount(<Details itemId={23} />);
  fireEvent.press(await screen.findByLabelText('Join Helga'));
  expect(await screen.findByText('That one has ended.')).toBeTruthy();
});

test('the banner names who is in one, and Join opens the title’s details', async () => {
  server.on('GET /watch-together', () => ({
    body: {items: [together(24, {members: [member(2, 'Helga'), member(3, 'Jason')]})]},
  }));
  server.on(`POST /watch-together/${uid(74)}/join`, () => ({
    body: together(24, {members: [member(2, 'Helga'), me], version: 2}),
  }));
  mount(<TogetherBanner />);
  expect(await screen.findByText('Helga and Jason are in a Watch Together for Dune.')).toBeTruthy();
  // As on Apple TV, it never takes focus unasked.
  expect(screen.getByLabelText('Join').props.hasTVPreferredFocus).toBe(false);
  await act(async () => fireEvent.press(screen.getByLabelText('Join')));
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([
    {name: 'detail', params: {id: uid(24)}},
  ]);
});

test('Play/Pause on the banner’s Join joins, as on Apple TV', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together(24)]}}));
  server.on(`POST /watch-together/${uid(74)}/join`, () => ({
    body: together(24, {members: [member(2, 'Helga'), me], version: 2}),
  }));
  mount(
    <>
      <RemoteKeys />
      <TogetherBanner />
    </>,
  );
  fireEvent(await screen.findByLabelText('Join'), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([
    {name: 'detail', params: {id: uid(24)}},
  ]);
});

test('a video’s banner opens the video, and Dismiss hides it', async () => {
  server.on('GET /watch-together', () => ({
    body: {items: [together(25, {kind: 'video', title: 'A talk'})]},
  }));
  server.on(`POST /watch-together/${uid(75)}/join`, () => ({
    body: together(25, {kind: 'video', members: [member(2, 'Helga'), me], version: 2}),
  }));
  mount(<TogetherBanner />);
  expect(await screen.findByText('Helga is in a Watch Together for A talk.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Dismiss'));
  await waitFor(() => expect(screen.queryByTestId('together-banner')).toBeNull());
});

test('a hidden banner asks nothing, and lists once on showing again', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together(26)]}}));
  const {rerender} = render(showing(false, <TogetherBanner />));
  await act(() => new Promise((r) => setTimeout(r, 50)));
  expect(server.sent).toEqual([]);
  rerender(showing(true, <TogetherBanner />));
  expect(await screen.findByText('Helga is in a Watch Together for Dune.')).toBeTruthy();
  await waitFor(() => expect(asked('/events')).toBe(2));
  expect(asked('/watch-together')).toBe(1);
  rerender(showing(false, <TogetherBanner />));
  await act(() => new Promise((r) => setTimeout(r, 50)));
  expect([asked('/watch-together'), asked('/events')]).toEqual([1, 2]);
  rerender(showing(true, <TogetherBanner />));
  await waitFor(() => expect(asked('/watch-together')).toBe(2));
});

test('hidden details ask nothing, and list at once on showing again', async () => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate']});
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const {rerender} = render(showing(true, <Details itemId={27} />));
  await act(() => jest.advanceTimersByTimeAsync(0));
  expect(asked('/watch-together')).toBe(1);
  rerender(showing(false, <Details itemId={27} />));
  await act(() => jest.advanceTimersByTimeAsync(20000));
  expect(asked('/watch-together')).toBe(1);
  rerender(showing(true, <Details itemId={27} />));
  await act(() => jest.advanceTimersByTimeAsync(0));
  expect(asked('/watch-together')).toBe(2);
});

test('Leave, End for All and Keep Watching are the leaving dialog’s three ways out', () => {
  const calls: string[] = [];
  render(
    <LeaveDialog
      text="Helga is still watching Dune."
      keep={() => calls.push('keep')}
      leave={() => calls.push('leave')}
      endForAll={() => calls.push('end')}
    />,
  );
  expect(screen.getByText('Helga is still watching Dune.')).toBeTruthy();
  for (const t of ['Keep Watching', 'Leave Watch Together', 'End for All'])
    fireEvent.press(screen.getByLabelText(t));
  expect(calls).toEqual(['keep', 'leave', 'end']);
});

test('the waiting card says how far along each device is, naming its device where the server does', () => {
  render(
    <WaitingCard
      devices={[
        {accountId: uid(1), name: 'Avery', status: 'ready', thisDevice: true},
        {
          accountId: uid(2),
          name: 'Helga',
          deviceName: 'Kitchen',
          status: 'buffering',
          thisDevice: false,
        },
        {accountId: uid(3), name: 'Jason', status: 'not_responding', thisDevice: false},
      ]}
    />,
  );
  expect(screen.getByText('Avery (ready)')).toBeTruthy();
  expect(screen.getByText('Helga · Kitchen (buffering)')).toBeTruthy();
  expect(screen.getByText('Jason (not responding)')).toBeTruthy();
  expect(screen.UNSAFE_getAllByType(Icon).map((i) => i.props.name)).toEqual([
    'check',
    'ellipsis',
    'ellipsis',
  ]);
});
