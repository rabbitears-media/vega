// The shell's music player, on the profile's replica and the device's audio output: what it
// holds back from the screens while a song plays, and what it does as the app leaves the screen.
import {act, render, waitFor} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import type {MusicPlayer} from '../src/app/music-player';
import type {Group, Replica, Scope} from '../src/sync/replica';
import {Shown} from '../src/ui/focus';
import {ModelContext} from '../src/ui/model-context';
import {Playback} from '../src/ui/Shell';
import {useMusicPlayer} from '../src/ui/screens/music/context';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, poke, uid} from './support/fixture';
import {ids, musicReplica} from './music-support';
import type {FakeOutput} from './player-support';

const outputs: FakeOutput[] = [];
jest.mock('../src/player/w3c', () => ({
  W3cOutput: class {
    constructor() {
      const o = new (jest.requireActual('./player-support').FakeOutput)();
      outputs.push(o);
      return o;
    }
  },
  vegaEnv: () => jest.requireActual('./player-support').fakeEnv,
}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));

jest.setTimeout(30000);

const one = {
  id: ids.one,
  libraryId: ids.library,
  albumId: ids.zed,
  albumTitle: 'Zed',
  albumArtistId: ids.beta,
  artistId: ids.beta,
  artistName: 'Beta Band',
  title: 'One',
  durationMs: 60000,
  lossless: false,
};

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
  outputs.length = 0;
  server.on('POST /playback/sessions', () => ({
    status: 201,
    body: {sessionId: uid(901), streamUrl: `/stream/${ids.one}`, positionMs: 0},
  }));
  server.on(`DELETE /playback/sessions/${uid(901)}`, () => ({status: 204}));
  server.on(`PUT /playback/sessions/${uid(901)}/position`, () => ({status: 204}));
});
afterEach(() => fixture.remove());

async function mount() {
  const replica: Replica = await musicReplica(fixture);
  replica.profile = ids.me;
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: ids.me, kind: 'adult'},
    session: {replica},
    subscribe: () => () => {},
  } as unknown as AppModel;
  const seen: {player?: MusicPlayer} = {};
  function Probe() {
    seen.player = useMusicPlayer();
    return null;
  }
  const view = (shown: boolean) => (
    <ModelContext.Provider value={model}>
      <Shown.Provider value={shown}>
        <Playback>
          <Probe />
        </Playback>
      </Shown.Provider>
    </ModelContext.Provider>
  );
  const r = render(view(true));
  await waitFor(() => expect(seen.player).toBeTruthy());
  return {replica, player: seen.player!, show: (shown: boolean) => r.rerender(view(shown))};
}

test('a song playing here keeps its watch changes from the screens until it stops', async () => {
  const {replica, player} = await mount();
  const heard: [Group, Scope][] = [];
  replica.subscribe((g, s) => heard.push([g, s]));
  await act(() => player.play([one], {from: 'Zed'}));
  await poke(replica, async () => 0, ['watch_state', ids.me, ids.one]);
  expect(heard).toEqual([]);
  await act(() => player.stop());
  expect(heard).toEqual([['watched', {rows: {watch_state: [[ids.me, ids.one]]}}]]);
});
