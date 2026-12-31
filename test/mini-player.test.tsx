// The music mini player over the shell: it shows on a pushed screen as it does on a tab, in a row
// of its own above the screen, and not over Now playing, which is the player itself.
import {render, screen} from '@testing-library/react-native';
import React, {useEffect} from 'react';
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
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));

const song = {id: uid(40), title: 'One', artistName: 'Beta Band', albumTitle: 'Zed'};
const playing: MusicState = {
  song,
  active: true,
  playing: true,
  loading: false,
  positionMs: 0,
  shuffle: false,
  repeat: 'off',
  from: 'Zed',
  upNext: [],
} as unknown as MusicState;
const CHIP = 'Now playing: One, Beta Band';

function Push({route}: {route: string}) {
  const nav = useNav();
  useEffect(() => nav.push({name: route}), []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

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
  const player = {
    state,
    subscribe: () => () => {},
    dismissAlert: () => {},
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

test('a pushed screen shows the mini player above it while a song plays', async () => {
  draw('whats-new', playing);
  const chip = await screen.findByLabelText(CHIP);
  expect(await screen.findByText('What’s new')).toBeTruthy();
  // A row of its own, not laid over the screen.
  const tree = JSON.stringify(screen.toJSON());
  expect(tree.indexOf(CHIP)).toBeLessThan(tree.indexOf('What’s new'));
  expect(JSON.stringify(chip.parent?.parent?.props.style)).not.toContain('absolute');
});

test('a pushed screen shows no mini player when no song plays', async () => {
  draw('whats-new', {...playing, song: undefined, active: false});
  expect(await screen.findByText('What’s new')).toBeTruthy();
  expect(screen.queryByLabelText(CHIP)).toBeNull();
});

// As on Apple TV, the queue a station leaves shows its song, paused.
test('a pushed screen shows the mini player for the queue’s song with no session open', async () => {
  draw('whats-new', {...playing, active: false, playing: false});
  expect(await screen.findByText('What’s new')).toBeTruthy();
  expect(screen.getByLabelText(CHIP)).toBeTruthy();
});

test('Now playing shows no mini player over itself', async () => {
  draw('now-playing', playing);
  expect(await screen.findByText('Up next')).toBeTruthy();
  expect(screen.queryByLabelText(CHIP)).toBeNull();
});
