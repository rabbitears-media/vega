// Search drawn for Ada (101), whose replica is the server's seeded fixture;
// the server finds PG Movie (2), Teen (14), a person and a song.
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import type {MusicPlayer} from '../src/app/music-player';
import {forgetSearchMemory} from '../src/app/search';
import type {Replica} from '../src/sync/replica';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {Search} from '../src/ui/screens/library';
import {MusicPlayerContext} from '../src/ui/screens/music/context';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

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
  const player = {
    play: async (s: {id: string}[]) => {
      played.push(s.map((x) => x.id));
    },
    subscribe: () => () => {},
  } as unknown as MusicPlayer;
  draw(await fixture.v1(undefined, true), player);
  fireEvent.changeText(screen.getByTestId('search-field'), 'te');
  fireEvent.press(await screen.findByLabelText('Tune, The Band · Record', {}, wait));
  await waitFor(() => expect(played).toEqual([[uid(0x20)]]), wait);
  expect(pushed()).toEqual([]);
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
