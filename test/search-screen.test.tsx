// Search drawn for Ada (101), whose replica is the server's seeded fixture;
// the server finds PG Movie (2), Teen (14), a person and a song.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import type {MusicPlayer} from '../src/app/music-player';
import {forgetSearchMemory} from '../src/app/search';
import type {Replica} from '../src/sync/replica';
import {ModelContext} from '../src/ui/model-context';
import {RemoteKeys} from '../src/ui/focus';
import {NavProvider, useNav} from '../src/ui/nav';
import * as playKeys from '../src/ui/play-key';
import {Search} from '../src/ui/screens/library';
import {MusicPlayerContext} from '../src/ui/screens/music/context';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';

jest.setTimeout(60000);

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
  forgetSearchMemory();
});
afterEach(() => fixture.remove());

const item = (n: number, kind: string, title: string) => ({
  id: uid(n),
  libraryId: uid(100),
  kind,
  parsedTitle: title,
  addedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  modifiedAt: '2026-01-01T00:00:00Z',
});

const FOUND = {
  movies: [item(2, 'movie', 'PG Movie')],
  shows: [item(0x0e, 'show', 'Teen')],
  episodes: [],
  people: [{id: uid(300), name: 'Pat Person'}],
  artists: [],
  albums: [],
  songs: [
    {id: uid(303), title: 'Tune', artistName: 'The Band', albumTitle: 'Record', albumId: uid(302)},
  ],
  channels: [],
  videos: [],
};

function Pushed() {
  const nav = useNav();
  return <Text testID="pushed">{JSON.stringify(nav.stack)}</Text>;
}

const draw = (replica: Replica, player?: MusicPlayer) => {
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(0x65), kind: 'adult'},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  return render(
    <ModelContext.Provider value={model}>
      <MusicPlayerContext.Provider value={player}>
        <NavProvider>
          <RemoteKeys />
          <Search />
          <Pushed />
        </NavProvider>
      </MusicPlayerContext.Provider>
    </ModelContext.Provider>,
  );
};

const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);
const wait = {timeout: 20000};

test('typing shows a row for each kind of match, and a press opens one', async () => {
  server.queue('GET /search', {body: FOUND});
  draw(await fixture.v1(undefined, true));
  fireEvent.changeText(screen.getByTestId('search-field'), 'te');
  expect(await screen.findByText('Movies', {}, wait)).toBeTruthy();
  expect(takeMarkers()).toContain('search te');
  for (const heading of ['TV', 'Songs', 'People']) expect(screen.getByText(heading)).toBeTruthy();
  expect(screen.queryByText('Albums')).toBeNull();
  fireEvent.press(screen.getByLabelText('Teen'));
  fireEvent.press(screen.getByLabelText('Pat Person'));
  expect(pushed()).toEqual([
    {name: 'detail', params: {id: uid(0x0e)}},
    {name: 'person', params: {id: uid(300)}},
  ]);
});

// A song has no page of its own, so Select plays it, as on Apple TV.
test('a song plays on Select', async () => {
  const songs = [{...FOUND.songs[0], id: uid(0x20)}];
  server.queue('GET /search', {body: {...FOUND, songs}});
  const played: unknown[] = [];
  const froms: unknown[] = [];
  const player = {
    play: async (s: {id: string}[], o: {from: string}) => {
      played.push(s.map((x) => x.id));
      froms.push(o.from);
    },
    subscribe: () => () => {},
  } as unknown as MusicPlayer;
  draw(await fixture.v1(undefined, true), player);
  fireEvent.changeText(screen.getByTestId('search-field'), 'te');
  fireEvent.press(await screen.findByLabelText('Tune, The Band · Record', {}, wait));
  await waitFor(() => expect(played).toEqual([[uid(0x20)]]), wait);
  // Now Playing names Search, as on Apple and Android, not the album, which does not follow.
  expect(froms).toEqual(['Search']);
  expect(pushed()).toEqual([]);
  expect(takeMarkers()).toContain('search te');
});

/** Play/Pause with the control labeled `label` focused, as the remote sends it. */
const playKey = async (label: string) => {
  fireEvent(screen.getByLabelText(label), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
  fireEvent(screen.getByLabelText(label), 'blur');
};

// What plays from a result plays alone: never on through the other results, nor to an Up next.
test('Play/Pause on a movie, an episode or a video plays it alone', async () => {
  const video = {
    id: uid(0x40),
    title: 'Clip',
    channelTitle: 'Chan',
    durationMs: 60000,
    positionMs: 1000,
    watched: false,
  };
  const episode = {...item(0x10, 'episode', 'Pilot'), showTitle: 'Teen'};
  server.queue('GET /search', {
    body: {
      ...FOUND,
      episodes: [episode],
      videos: [video],
    },
  });
  draw(await fixture.v1(undefined, true));
  fireEvent.changeText(screen.getByTestId('search-field'), 'te');
  await screen.findByText('Videos', {}, wait);
  for (const label of ['PG Movie', 'Pilot', 'Clip']) {
    const before = pushed().length;
    await playKey(label);
    await waitFor(() => expect(pushed()).toHaveLength(before + 1), wait);
  }
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(2), startMs: '0', alone: '1'}},
    {name: 'player', params: {id: uid(0x10), startMs: '0', alone: '1'}},
    {name: 'player', params: {id: uid(0x40), alone: '1'}},
  ]);
  expect(takeMarkers()).toContain('search te');
});

test('Play/Pause on a video watched before and partly watched again resumes it', async () => {
  const video = {
    id: uid(0x40),
    title: 'Clip',
    channelTitle: 'Chan',
    durationMs: 60000,
    positionMs: 1000,
    watched: true,
  };
  server.queue('GET /search', {body: {...FOUND, videos: [video]}});
  draw(await fixture.v1(undefined, true));
  fireEvent.changeText(screen.getByTestId('search-field'), 'te');
  await screen.findByText('Videos', {}, wait);
  await playKey('Clip');
  await waitFor(() => expect(pushed()).toHaveLength(1), wait);
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(0x40), alone: '1'}}]);
});

// As the channel's Play, on its page and on the YouTube tab's tile, alone.
test('Play/Pause on a channel plays as its Play does, alone', async () => {
  const channel = {
    id: uid(0x34),
    title: 'Grown Channel',
    videoCount: 1,
    unwatchedCount: 1,
  };
  server.queue('GET /search', {body: {...FOUND, channels: [channel]}});
  draw(await fixture.v1(undefined, true));
  fireEvent.changeText(screen.getByTestId('search-field'), 'te');
  await screen.findByText('Channels', {}, wait);
  await playKey('Grown Channel');
  await waitFor(() => expect(pushed()).toHaveLength(1), wait);
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(0x35), startMs: '0', alone: '1'}}]);
  expect(takeMarkers()).toContain('search te');
});

// Backspace reaches the screen as a shorter text: it must ask again and redraw, as typing does.
test('text cut short by Backspace asks again and draws its answer', async () => {
  const none = {...FOUND, movies: [], shows: [], people: [], songs: []};
  server.on('GET /search', (url) => ({body: url.searchParams.get('q') === 'te' ? FOUND : none}));
  draw(await fixture.v1(undefined, true));
  const field = screen.getByTestId('search-field');
  fireEvent.changeText(field, 'tez');
  expect(await screen.findByText('Nothing matches “tez”.', {}, wait)).toBeTruthy();
  fireEvent.changeText(field, 'te');
  expect(await screen.findByText('Movies', {}, wait)).toBeTruthy();
  expect(screen.queryByText('Nothing matches “tez”.')).toBeNull();
  expect(screen.getByTestId('search-field').props.value).toBe('te');
  expect(takeMarkers()).toEqual(['search tez', 'search te']);
});

test('nothing matching says so', async () => {
  server.queue('GET /search', {
    body: {...FOUND, movies: [], shows: [], people: [], songs: []},
  });
  draw(await fixture.v1(undefined, true));
  fireEvent.changeText(screen.getByTestId('search-field'), ' zzz ');
  expect(await screen.findByText('Nothing matches “zzz”.', {}, wait)).toBeTruthy();
});

test('a server out of reach says so', async () => {
  server.queue('GET /search', {status: 503, body: {code: 'unavailable', message: 'down'}});
  draw(await fixture.v1(undefined, true));
  fireEvent.changeText(screen.getByTestId('search-field'), 'x');
  expect(await screen.findByText('Search isn’t available right now.', {}, wait)).toBeTruthy();
});

test('a keystroke draws the field but not the rows of results', async () => {
  server.queue('GET /search', {body: FOUND});
  draw(await fixture.v1(undefined, true));
  const field = screen.getByTestId('search-field');
  fireEvent.changeText(field, 'te');
  await screen.findByText('Movies', {}, wait);
  await waitFor(() => expect(takeMarkers()).toContain('search te'), wait);
  const drawn = jest.spyOn(playKeys, 'usePlayKey');
  fireEvent.changeText(field, 'ten');
  expect(screen.getByTestId('search-field').props.value).toBe('ten');
  expect(drawn).not.toHaveBeenCalled();
});

// The field cuts its own text on Backspace from the text it was last drawn with.
test('Backspace within the pause after typing cuts the text typed', async () => {
  draw(await fixture.v1(undefined, true));
  const field = screen.getByTestId('search-field');
  fireEvent(field, 'focus');
  fireEvent.changeText(field, 'a');
  fireEvent.changeText(field, 'ab');
  await act(async () => remote({eventType: 'backspace', eventKeyAction: 1}));
  expect(screen.getByTestId('search-field').props.value).toBe('a');
});

test('a replaced profile object, the same profile, restores the answer once', async () => {
  const replica = await fixture.v1(undefined, true);
  const kept = jest.spyOn(replica, 'kept');
  const listeners = new Set<() => void>();
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(0x65), kind: 'adult'},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Search />
      </NavProvider>
    </ModelContext.Provider>,
  );
  await waitFor(() => expect(kept).toHaveBeenCalledTimes(1), wait);
  model.profile = {...model.profile!};
  act(() => listeners.forEach((l) => l()));
  await act(() => new Promise((r) => setTimeout(r, 300)));
  expect(kept).toHaveBeenCalledTimes(1);
  model.profile = {id: uid(0x66), kind: 'adult'} as typeof model.profile;
  act(() => listeners.forEach((l) => l()));
  await waitFor(() => expect(kept).toHaveBeenCalledTimes(2), wait);
});

test('the tab comes back to the last answer', async () => {
  server.queue('GET /search', {body: FOUND});
  const replica = await fixture.v1(undefined, true);
  const first = draw(replica);
  fireEvent.changeText(screen.getByTestId('search-field'), 'te');
  await screen.findByText('Movies', {}, wait);
  first.unmount();
  draw(replica);
  expect(await screen.findByText('Movies', {}, wait)).toBeTruthy();
  expect(screen.getByTestId('search-field').props.value).toBe('te');
  expect(server.sent).toHaveLength(1);
});
