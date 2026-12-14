// The lists screens over Avery's household: the weekend playlist (31), the
// stations Movie night (51) and Weeknights (52), and Halloween (81).
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import {takeHandoff} from '../src/app/lists-stations';
import type {AppModel} from '../src/app/model';
import {ActionQueue} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {Occasion, Playlist, PlaylistTiles, Station, StationTiles} from '../src/ui/screens/lists';
import {household} from './lists-support';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, sqlId, uid} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
let replica: Replica;
const failures: unknown[] = [];

function Pushed() {
  const nav = useNav();
  return <Text testID="pushed">{JSON.stringify(nav.stack)}</Text>;
}
const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

function show(ui: React.ReactElement) {
  server.on('POST /sync/actions', () => ({body: {results: []}}));
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1)},
    session: {replica, queue},
    auth: {},
    url: (p: string) => BASE + p,
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => failures.push(e),
  } as unknown as AppModel;
  return render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        {ui}
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
}

beforeEach(async () => {
  failures.length = 0;
  fixture = new Fixture();
  server = new FakeServer();
  replica = await fixture.v1(async (db) => {
    await household(db);
    for (const [n, name] of [
      [51, 'Movie night'],
      [52, 'Weeknights'],
    ] as const)
      await db.run(
        'INSERT INTO station(id, account_id, playlist_id, name, shuffled, visibility, timing, owner_id, ' +
          `created_at, modified_at) VALUES (${sqlId(n)}, ${sqlId(1)}, ${sqlId(
            31,
          )}, ?, 0, 'private', 'hour', ${sqlId(1)}, 0, 0)`,
        [name],
      );
    // Weeknights is open only on a day that is not today.
    await db.run(`INSERT INTO station_day VALUES (${sqlId(52)}, ${(new Date().getDay() + 3) % 7})`);
    await db.run(
      'INSERT INTO station_program(id, station_id, item_id, edition_id, entry_id, loop, position, starts_at, ends_at) ' +
        `VALUES (${sqlId(71)}, ${sqlId(51)}, ${sqlId(21)}, ${sqlId(521)}, ${sqlId(
          41,
        )}, 0, 0, ?, ?), ` +
        `(${sqlId(72)}, ${sqlId(51)}, ${sqlId(22)}, ${sqlId(522)}, ${sqlId(42)}, 0, 1, ?, ?)`,
      [Date.now() - 600000, Date.now() + 3600000, Date.now() + 3600000, Date.now() + 7200000],
    );
    await db.run(
      `INSERT INTO occasion(id, name, color1, color2, color3, days_before, days_after) VALUES (${sqlId(
        81,
      )}, 'Halloween', '#FF7518', '#2B1B3D', '#000000', 7, 1)`,
    );
    for (const n of [23, 21])
      await db.run(`INSERT INTO occasion_item VALUES (${sqlId(81)}, ${sqlId(n)})`);
  });
  replica.profile = uid(1);
});
afterEach(() => fixture.remove());

test('a playlist resumes from its place, plays from a row, and starts over', async () => {
  await replica.write((db) =>
    db.run(
      `INSERT INTO playlist_progress VALUES (${sqlId(1)}, ${sqlId(31)}, ${sqlId(41)}, ${sqlId(
        21,
      )}, 0, 1, 1)`,
    ),
  );
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByText('4 movies · 4h 55m')).toBeTruthy();
  expect(screen.getByText('1 of 4 · Antenna')).toBeTruthy();
  expect(screen.getByLabelText('Resume')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Resume'));
  expect(pushed()).toEqual([
    {name: 'player', params: {playlist: uid(31), index: '0', item: uid(21)}},
  ]);
  // The third play-order row is Saga's first episode, which entry 43 stands for.
  fireEvent.press(screen.getByLabelText('Saga'));
  expect(pushed()[1].params).toEqual({playlist: uid(31), index: '2'});
  await act(async () => fireEvent.press(screen.getByLabelText('Start over')));
  await waitFor(() => expect(pushed()).toHaveLength(3));
  expect(pushed()[2].params).toEqual({playlist: uid(31), index: '0', item: uid(21)});
  const [{seq}] = await replica.read((db) => db.all('SELECT seq FROM playlist_progress'));
  expect(seq).toBe(0);
  const queued = await replica.read((db) => db.all('SELECT operation_id FROM queue.action'));
  expect(queued.map((r) => r.operation_id)).toEqual(['putPlaylistProgress']);
}, 60000);

test('a playlist marks its titles watched and stars through the server', async () => {
  server.on(`PUT /profiles/${uid(1)}/favorites/${uid(31)}`, () => ({status: 204}));
  server.on(`PUT /profiles/${uid(1)}/watch-state/batch`, () => ({body: {}}));
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByLabelText('Star')));
  await waitFor(() => expect(screen.getByLabelText('Unstar')).toBeTruthy());
  expect(
    server.sent.some((s) => s.method === 'PUT' && s.path.endsWith(`/favorites/${uid(31)}`)),
  ).toBe(true);
  await act(async () => fireEvent.press(screen.getByLabelText('Mark watched')));
  await waitFor(() => expect(server.sent.length).toBeGreaterThan(1));
  expect(failures).toEqual([]);
  expect(server.sent.find((s) => s.path.endsWith('/watch-state/batch'))?.body).toMatchObject({
    watched: true,
  });
}, 60000);

test('a playlist the profile cannot see says so', async () => {
  show(<Playlist params={{id: uid(99)}} />);
  expect(
    await screen.findByText('This playlist isn’t available.', {}, {timeout: 10000}),
  ).toBeTruthy();
}, 30000);

test('a station on the air shows what is on and next, and hands its tuning to the player', async () => {
  show(<Station params={{id: uid(51)}} />);
  expect(await screen.findByText('Movies: Movie night', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByText('On now: Antenna')).toBeTruthy();
  expect(screen.getAllByText('Bunny').length).toBeGreaterThan(0);
  fireEvent.press(screen.getByLabelText('Watch now'));
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toEqual({name: 'player', params: {station: uid(51)}});
  expect(takeHandoff(uid(51))).toMatchObject({state: 'on_air'});
}, 30000);

test('a station off schedule offers no way to tune in', async () => {
  show(<Station params={{id: uid(52)}} />);
  expect(await screen.findByText('Movies: Weeknights', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.queryByLabelText('Watch now')).toBeNull();
  expect(screen.getByText('Nothing scheduled')).toBeTruthy();
}, 30000);

test('station tiles list the kind’s stations with what is on and open the tuning screen', async () => {
  show(<StationTiles kind="movies" />);
  expect(await screen.findByLabelText('Movie night', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByText('On now: Antenna')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Movie night'));
  expect(pushed()).toEqual([{name: 'station', params: {id: uid(51)}}]);
}, 30000);

test('playlist tiles list the kind’s playlists, or say there are none', async () => {
  const {unmount} = show(<PlaylistTiles kind="music" />);
  expect(await screen.findByText('No playlists yet.', {}, {timeout: 10000})).toBeTruthy();
  unmount();
  show(<PlaylistTiles kind="movies" />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByText('Shared')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('weekend'));
  expect(pushed()).toEqual([{name: 'playlist', params: {id: uid(31)}}]);
}, 30000);

test('an occasion lists its titles and opens one', async () => {
  show(<Occasion params={{id: uid(81)}} />);
  expect(await screen.findByText('Halloween', {}, {timeout: 10000})).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Comet'));
  expect(pushed()).toEqual([{name: 'detail', params: {id: uid(23)}}]);
  expect(screen.getByLabelText('Antenna')).toBeTruthy();
}, 30000);
