// The remote's media keys over the shell while music plays: the focused control's play key first,
// then the music, as on the other TV clients; the video player keeps its own keys.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React, {useEffect} from 'react';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';
import type {AppModel} from '../src/app/model';
import type {MusicPlayer, MusicState} from '../src/app/music-player';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {Stack} from '../src/ui/Shell';
import {MusicPlayerContext} from '../src/ui/screens/music/context';
import {BASE, FakeServer, quietEvents} from './support/fake-server';
import {uid} from './support/fixture';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

jest.mock('../src/player/w3c', () => ({W3cOutput: class {}, vegaEnv: () => ({})}));
jest.mock('../src/ui/screens/PlayerScreen', () => {
  const {createElement} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  return {PlayerScreen: () => createElement(Text, null, 'Video')};
});

const song = {id: uid(40), title: 'One', artistName: 'Beta Band', albumTitle: 'Zed'};
const music = (o: Partial<MusicState> = {}) =>
  ({
    song,
    active: true,
    playing: true,
    loading: false,
    positionMs: 0,
    shuffle: false,
    repeat: 'off',
    from: 'Zed',
    upNext: [],
    ...o,
  } as unknown as MusicState);

function Push({route}: {route: string}) {
  const nav = useNav();
  useEffect(() => nav.push({name: route}), []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

let calls: string[];

function draw(route: string, state: MusicState) {
  const server = new FakeServer().on('GET /events', quietEvents);
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), name: 'Avery', kind: 'adult'},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: () => {},
  } as unknown as AppModel;
  calls = [];
  const call = (name: string) => async () => {
    calls.push(name);
  };
  const player = {
    state,
    subscribe: () => () => {},
    toggle: call('toggle'),
    next: call('next'),
    previous: call('previous'),
    stop: call('stop'),
  } as unknown as MusicPlayer;
  render(
    <ModelContext.Provider value={model}>
      <MusicPlayerContext.Provider value={player}>
        <NavProvider>
          <Stack />
          <Push route={route} />
        </NavProvider>
      </MusicPlayerContext.Provider>
    </ModelContext.Provider>,
  );
}

/** A press of key, with the control labeled `on` focused when given. */
const press = (key: string, on?: string) => {
  if (on) fireEvent(screen.getByLabelText(on), 'focus');
  act(() => {
    remote({eventType: key, eventKeyAction: 0});
    remote({eventType: key, eventKeyAction: 1});
  });
  if (on) fireEvent(screen.getByLabelText(on), 'blur');
};

// Apple TV's Now Playing toggles on Play/Pause wherever focus is.
test('Play/Pause on Now playing pauses the song with focus anywhere', async () => {
  draw('now-playing', music());
  await screen.findByLabelText('Pause');
  press('playpause', 'Pause');
  press('playpause', 'Next');
  press('playpause');
  expect(calls).toEqual(['toggle', 'toggle', 'toggle']);
});

// The Play button has its own play key; the music must not toggle a second time.
test('Play/Pause on a paused song’s focused Play plays it once', async () => {
  draw('now-playing', music({playing: false}));
  await screen.findByLabelText('Play');
  press('playpause', 'Play');
  expect(calls).toEqual(['toggle']);
});

test('media keys no control takes go to the music on any screen', async () => {
  draw('whats-new', music());
  await screen.findByText('What’s new');
  for (const key of ['playpause', 'skip_forward', 'forward', 'skip_backward', 'rewind', 'select'])
    press(key);
  expect(calls).toEqual(['toggle', 'next', 'next', 'previous', 'previous']);
});

test('a held skip key skips once until it is released', async () => {
  draw('whats-new', music());
  await screen.findByText('What’s new');
  act(() => {
    for (let i = 0; i < 3; i++) remote({eventType: 'skip_forward', eventKeyAction: 0});
    remote({eventType: 'skip_forward', eventKeyAction: 1});
  });
  expect(calls).toEqual(['next']);
});

// A station picks every song and cannot pause; Apple TV leaves it only Stop.
test('a station takes no media key', async () => {
  draw('now-playing', music({station: 'Late Songs', from: 'Late Songs'}));
  await screen.findByLabelText('Stop');
  for (const key of ['playpause', 'skip_forward', 'skip_backward']) press(key);
  expect(calls).toEqual([]);
});

test('nothing playing takes no media key', async () => {
  draw('whats-new', music({song: undefined, active: false, playing: false}));
  await screen.findByText('What’s new');
  for (const key of ['playpause', 'skip_forward']) press(key);
  expect(calls).toEqual([]);
});

test('the video player keeps the media keys while it shows', async () => {
  draw('player', music());
  await screen.findByText('Video');
  for (const key of ['playpause', 'skip_forward', 'skip_backward']) press(key);
  expect(calls).toEqual([]);
});
