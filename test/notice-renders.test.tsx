// What a change to the app model that leaves the replica and the profile as they were draws again:
// the tab screens, list tiles and pushed screens over the replicas of the other screen tests.
import {act, render, renderHook, screen} from '@testing-library/react-native';
import {serverUrl} from '@rabbit-ears/core';
import React, {Profiler, type ReactNode} from 'react';
import {imageSource, type AppModel} from '../src/app/model';
import {ModelContext, useSessionModel} from '../src/ui/model-context';
import {NavProvider} from '../src/ui/nav';
import {ActionQueue} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import {Collection, Detail, Person} from '../src/ui/screens/detail';
import {Album, Artist, Music} from '../src/ui/screens/music';
import {ChannelScreen} from '../src/ui/screens/youtube/ChannelScreen';
import {VideoScreen} from '../src/ui/screens/youtube/VideoScreen';
import {YouTubeScreen} from '../src/ui/screens/youtube/YouTubeScreen';
import {HomeScreen} from '../src/ui/screens/HomeScreen';
import {Library, Search} from '../src/ui/screens/library';
import {Occasion, Playlist, PlaylistTiles, Station, StationTiles} from '../src/ui/screens/lists';
import {household} from './lists-support';
import {world} from './detail-world';
import {musicReplica} from './music-support';
import {build} from './support/youtube-fixture';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, sqlId, uid} from './support/fixture';

// The platform's decoders and display, which a title's playback verdict reads.
jest.mock('../src/player/w3c', () => ({
  vegaEnv: () => ({
    decodingInfo: async () => ({supported: true}),
    displayMode: () => ({width: 1920, height: 1080, refreshRate: 60}),
    host: 'server.test',
    hdrFormats: () => [],
    audioRoute: async () => ({}),
  }),
}));

jest.setTimeout(60000);

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

const wait = {timeout: 20000};
const settle = () => act(() => new Promise((r) => setTimeout(r, 800)));

/** A model over replica whose notices and /me reads the test sends through `changed`. */
function over(replica: Replica, server: FakeServer) {
  const listeners = new Set<() => void>();
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), kind: 'adult'},
    session: {replica, queue, catchUp: () => {}},
    notice: undefined as string | undefined,
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  };
  return {model, changed: () => act(() => listeners.forEach((l) => l()))};
}

/** The draws each screen of ui makes while a notice is shown and cleared and /me is read again, once `ready` says they have drawn. */
async function noticed(
  model: ReturnType<typeof over>['model'],
  changed: () => Promise<void>,
  ui: Record<string, React.ReactElement>,
  ready: () => Promise<unknown>,
) {
  const drawn = new Map<string, number>();
  const count = (id: string) => drawn.set(id, (drawn.get(id) ?? 0) + 1);
  render(
    <ModelContext.Provider value={model as unknown as AppModel}>
      <NavProvider>
        {Object.entries(ui).map(([id, screenOf]) => (
          <Profiler key={id} id={id} onRender={count}>
            {screenOf}
          </Profiler>
        ))}
      </NavProvider>
    </ModelContext.Provider>,
  );
  await ready();
  await settle();
  drawn.clear();
  model.notice = 'Couldn’t tune in.';
  await changed();
  model.notice = undefined;
  await changed();
  // A read of /me: the same profile in a new object.
  model.profile = {...model.profile};
  await changed();
  await settle();
  return Object.fromEntries(drawn);
}

test('a notice or a replaced profile object draws no tab screen or list tile again', async () => {
  const replica = await fixture.v1(async (db) => {
    await household(db);
    await db.run(
      'INSERT INTO station(id, account_id, playlist_id, name, shuffled, visibility, timing, owner_id, ' +
        `created_at, modified_at) VALUES (${sqlId(51)}, ${sqlId(1)}, ${sqlId(31)}, ` +
        "'Movie night', 0, 'private', 'hour', " +
        `${sqlId(1)}, 0, 0)`,
    );
    await db.run(
      'INSERT INTO station_program(id, station_id, item_id, edition_id, entry_id, loop, position, ' +
        `starts_at, ends_at) VALUES (${sqlId(71)}, ${sqlId(51)}, ${sqlId(21)}, ${sqlId(521)}, ` +
        `${sqlId(41)}, 0, 0, ?, ?)`,
      [Date.now() - 600000, Date.now() + 3600000],
    );
  });
  replica.profile = uid(1);
  const server = new FakeServer();
  const at = '2026-01-01T00:00:00Z';
  const item = (n: number, title: string) => ({
    id: uid(n),
    libraryId: uid(100),
    kind: 'movie',
    parsedTitle: title,
    addedAt: at,
    createdAt: at,
    modifiedAt: at,
    metadata: {provider: 'tmdb', status: 'matched', runtimeMinutes: 90},
  });
  server.on(`GET /profiles/${uid(1)}/home`, () => ({
    body: {
      rows: [
        {
          kind: 'continue_watching',
          entries: [
            {
              item: item(21, 'Antenna'),
              watchState: {
                itemId: uid(21),
                positionMs: 45 * 60000,
                watched: false,
                playCount: 0,
                changedAt: at,
              },
            },
          ],
        },
        {kind: 'recently_added', entries: [{item: item(22, 'Bunny')}]},
      ],
    },
  }));
  const ui = {
    home: <HomeScreen />,
    library: <Library params={{kind: 'movies'}} />,
    search: <Search />,
    playlists: <PlaylistTiles kind="movies" />,
    stations: <StationTiles kind="movies" />,
  };
  const {model, changed} = over(replica, server);
  const drawn = await noticed(model, changed, ui, async () => {
    await screen.findByText('Continue watching', {}, wait);
    await screen.findAllByText('Movie night', {}, wait);
    await screen.findByText('3 movies', {}, wait);
    await screen.findByLabelText('Search', {}, wait);
    await screen.findByText('weekend', {}, wait);
  });
  expect(drawn).toEqual({});
});

test('a notice draws no pushed list screen again', async () => {
  const replica = await fixture.v1(async (db) => {
    await household(db);
    await db.run(
      'INSERT INTO station(id, account_id, playlist_id, name, shuffled, visibility, timing, owner_id, ' +
        `created_at, modified_at) VALUES (${sqlId(51)}, ${sqlId(1)}, ${sqlId(31)}, ` +
        "'Movie night', 0, 'private', 'hour', " +
        `${sqlId(1)}, 0, 0)`,
    );
    await db.run(
      'INSERT INTO station_program(id, station_id, item_id, edition_id, entry_id, loop, position, ' +
        `starts_at, ends_at) VALUES (${sqlId(71)}, ${sqlId(51)}, ${sqlId(21)}, ${sqlId(521)}, ` +
        `${sqlId(41)}, 0, 0, ?, ?)`,
      [Date.now() - 600000, Date.now() + 3600000],
    );
    await db.run(
      `INSERT INTO occasion(id, name, color1, color2, color3, days_before, days_after) VALUES (${sqlId(
        81,
      )}, 'Halloween', '#FF7518', '#2B1B3D', '#000000', 7, 1)`,
    );
    await db.run(`INSERT INTO occasion_item VALUES (${sqlId(81)}, ${sqlId(21)})`);
  });
  replica.profile = uid(1);
  const {model, changed} = over(replica, new FakeServer());
  const drawn = await noticed(
    model,
    changed,
    {
      playlist: <Playlist params={{id: uid(31)}} />,
      occasion: <Occasion params={{id: uid(81)}} />,
      station: <Station params={{id: uid(51)}} />,
    },
    async () => {
      await screen.findAllByText('weekend', {}, wait);
      await screen.findByText('Halloween', {}, wait);
      await screen.findByText('Watch now', {}, wait);
    },
  );
  expect(drawn).toEqual({});
});

test('a notice draws no pushed detail, collection or person screen again', async () => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const server = new FakeServer();
  for (const n of [11, 20]) server.on(`GET /items/${uid(n)}/related`, () => ({body: {items: []}}));
  const {model, changed} = over(replica, server);
  const drawn = await noticed(
    model,
    changed,
    {
      movie: <Detail params={{id: uid(11)}} />,
      show: <Detail params={{id: uid(20)}} />,
      collection: <Collection params={{id: uid(60)}} />,
      person: <Person params={{id: uid(70)}} />,
    },
    async () => {
      await screen.findByText('A signal.', {}, wait);
      await screen.findByText('Round and round.', {}, wait);
      await screen.findAllByText('Trilogy', {}, wait);
      await screen.findAllByText('Pat Actor', {}, wait);
    },
  );
  expect(drawn).toEqual({});
});

test('a notice draws no YouTube tab, channel or video screen again', async () => {
  const {replica} = await build(fixture);
  replica.profile = uid(1);
  const {model, changed} = over(replica, new FakeServer());
  const drawn = await noticed(
    model,
    changed,
    {
      tab: <YouTubeScreen />,
      channel: <ChannelScreen params={{id: uid(11)}} />,
      video: <VideoScreen params={{id: uid(21)}} />,
    },
    async () => {
      await screen.findAllByLabelText('Hush', {}, wait);
      await screen.findAllByText('Workbench', {}, wait);
      await screen.findAllByText('Dovetails', {}, wait);
    },
  );
  expect(drawn).toEqual({});
});

test('a notice draws no Music tab, album or artist screen again', async () => {
  const replica = await musicReplica(fixture);
  replica.profile = uid(1);
  const {model, changed} = over(replica, new FakeServer());
  const drawn = await noticed(
    model,
    changed,
    {
      tab: <Music />,
      album: <Album params={{id: uid(30)}} />,
      artist: <Artist params={{id: uid(20)}} />,
    },
    async () => {
      await screen.findAllByText('Zed', {}, wait);
      await screen.findAllByText('Disc Two Opener', {}, wait);
      await screen.findAllByText('Abe', {}, wait);
    },
  );
  expect(drawn).toEqual({});
});

test('a screen over the replica draws again for another replica, profile or kind of profile', () => {
  const listeners = new Set<() => void>();
  const model = {
    profile: {id: uid(1), kind: 'adult'},
    session: {replica: {}},
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  let draws = 0;
  renderHook(
    () => {
      draws++;
      return useSessionModel();
    },
    {
      wrapper: ({children}: {children: ReactNode}) => (
        <ModelContext.Provider value={model as unknown as AppModel}>
          {children}
        </ModelContext.Provider>
      ),
    },
  );
  const after = (change: () => void) => {
    const before = draws;
    change();
    act(() => listeners.forEach((l) => l()));
    return draws - before;
  };
  expect(after(() => (model.profile = {...model.profile}))).toBe(0);
  expect(after(() => (model.session = {replica: {}}))).toBe(1);
  expect(after(() => (model.profile = {id: uid(2), kind: 'adult'}))).toBe(1);
  expect(after(() => (model.profile = {id: uid(2), kind: 'kid'}))).toBe(1);
  expect(after(() => {})).toBe(0);
});
