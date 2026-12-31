// The lists screens over Avery's household: the weekend playlist (31), the
// stations Movie night (51) and Weeknights (52), and Halloween (81).
import type {Station as StationRow} from '@rabbit-ears/core/stations';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react-native';
import React, {Profiler} from 'react';
import {Text} from 'react-native';
import {stationSeam, takeHandoff} from '../src/app/lists-stations';
import type {AppModel} from '../src/app/model';
import type {MusicPlayer} from '../src/app/music-player';
import {ActionQueue} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import {ModelContext} from '../src/ui/model-context';
import {RemoteKeys} from '../src/ui/focus';
import {NavProvider, useStack} from '../src/ui/nav';
import {MusicPlayerContext} from '../src/ui/screens/music/context';
import {Occasion, Playlist, PlaylistTiles, Station, StationTiles} from '../src/ui/screens/lists';
import {household} from './lists-support';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, sqlId, uid, poke} from './support/fixture';
import {Visibility, shown} from './support/shown';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';

let fixture: Fixture;
let server: FakeServer;
let replica: Replica;
const failures: unknown[] = [];

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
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
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => failures.push(e),
  } as unknown as AppModel;
  return render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <RemoteKeys />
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

/** Play/Pause with the control labeled `label` focused, as the remote sends it. */
const playKey = async (label: string) => {
  fireEvent(screen.getByLabelText(label), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
  fireEvent(screen.getByLabelText(label), 'blur');
};

test('a playlist resumes from its place, opens a row, and starts over', async () => {
  await poke(replica, (db) =>
    db.run(
      `INSERT INTO playlist_progress VALUES (${sqlId(1)}, ${sqlId(31)}, ${sqlId(41)}, ${sqlId(
        21,
      )}, 0, 1, 1)`,
    ),
  );
  server.on(`GET /profiles/${uid(1)}/playlists/${uid(31)}/progress`, () => ({
    body: {status: 'resuming', index: 0, count: 4, itemId: uid(21)},
  }));
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByText('4 movies · 4h 55m')).toBeTruthy();
  expect(screen.getByText('1 of 4 · Antenna')).toBeTruthy();
  expect(screen.getByLabelText('Resume')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Resume'));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(21), playlist: uid(31), index: '0', edition: uid(521)}},
  ]);
  fireEvent.press(screen.getByLabelText('Saga'));
  expect(pushed()[1]).toEqual({name: 'detail', params: {id: uid(25)}});
  await act(async () => fireEvent.press(screen.getByLabelText('Start over')));
  await waitFor(() => expect(pushed()).toHaveLength(3));
  expect(pushed()[2].params).toEqual({
    id: uid(21),
    playlist: uid(31),
    index: '0',
    edition: uid(521),
    startMs: '0',
  });
  const [{seq}] = await replica.read((db) => db.all('SELECT seq FROM playlist_progress'));
  expect(seq).toBe(0);
  const queued = await replica.read((db) => db.all('SELECT operation_id FROM queue.action'));
  expect(queued.map((r) => r.operation_id)).toEqual(['putPlaylistProgress']);
}, 60000);

test('a playlist plays from the server’s place, which is past a row finished since the replica’s anchor', async () => {
  await poke(replica, (db) =>
    db.run(
      `INSERT INTO playlist_progress VALUES (${sqlId(1)}, ${sqlId(31)}, ${sqlId(41)}, ${sqlId(
        21,
      )}, 0, 1, 1)`,
    ),
  );
  server.on(`GET /profiles/${uid(1)}/playlists/${uid(31)}/progress`, () => ({
    body: {status: 'next', index: 1, count: 4, itemId: uid(22)},
  }));
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('2 of 4 · Bunny', {}, {timeout: 10000})).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Resume'));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(22), playlist: uid(31), index: '1', edition: uid(522)}},
  ]);
}, 60000);

test('a playlist draws from the replica’s place while the server’s is still unanswered', async () => {
  await poke(replica, (db) =>
    db.run(
      `INSERT INTO playlist_progress VALUES (${sqlId(1)}, ${sqlId(31)}, ${sqlId(41)}, ${sqlId(
        21,
      )}, 0, 1, 1)`,
    ),
  );
  server.on(`GET /profiles/${uid(1)}/playlists/${uid(31)}/progress`, () => new Promise(() => {}));
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByLabelText('Resume')).toBeTruthy();
}, 60000);

// Antenna is 45 minutes in, Bunny unwatched, and Saga (entry 43) has Pilot watched and Second not.
test('Play/Pause on a video playlist row plays the playlist from it, resuming its title in progress', async () => {
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  for (const [n, label] of [
    [1, 'Antenna'],
    [2, 'Bunny'],
    [3, 'Saga'],
  ] as const) {
    await playKey(label);
    await waitFor(() => expect(pushed()).toHaveLength(n));
  }
  await poke(replica, (db) =>
    db.run(`UPDATE watch_state SET position_ms = 60000, watched = 0 WHERE item_id = ${sqlId(27)}`),
  );
  await playKey('Saga');
  await waitFor(() => expect(pushed()).toHaveLength(4));
  const at = (id: number, index: number, startMs?: string) => ({
    name: 'player',
    params: {
      id: uid(id),
      playlist: uid(31),
      index: String(index),
      edition: uid(id + 500),
      ...(startMs && {startMs}),
    },
  });
  expect(pushed()).toEqual([at(21, 0), at(22, 1, '0'), at(28, 3, '0'), at(27, 2)]);
  expect(failures).toEqual([]);
}, 60000);

test('a playlist marks its titles watched and stars at once, queued for the server', async () => {
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByLabelText('Star')));
  await waitFor(() => expect(screen.getByLabelText('Unstar')).toBeTruthy());
  await act(async () => fireEvent.press(screen.getByLabelText('Mark as watched')));
  await waitFor(() => expect(screen.getByLabelText('Mark as unwatched')).toBeTruthy());
  expect(failures).toEqual([]);
  const queued = await replica.read((db) => db.all('SELECT operation_id FROM queue.action'));
  expect(queued.map((r) => r.operation_id)).toEqual(['putFavorite', 'putWatchStates']);
}, 60000);

test('a star made elsewhere redraws a playlist’s star alone, and a library change reads the page again', async () => {
  const asked = () =>
    server.sent.filter((s) => s.path.endsWith(`/playlists/${uid(31)}/progress`)).length;
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  await waitFor(() => expect(asked()).toBe(1));
  await act(() =>
    poke(
      replica,
      (db) => db.run(`INSERT INTO favorite_playlist VALUES (${sqlId(1)}, ${sqlId(31)}, 0)`),
      ['favorite_playlist', uid(1), uid(31)],
    ),
  );
  await waitFor(() => expect(screen.getByLabelText('Unstar')).toBeTruthy());
  await act(() => new Promise((r) => setTimeout(r, 600)));
  expect(asked()).toBe(1);
  await act(() => poke(replica, async () => {}, ['item', uid(21)]));
  await waitFor(() => expect(asked()).toBe(2));
}, 60000);

test('a video playlist shuffles into a run of its titles', async () => {
  show(<Playlist params={{id: uid(31)}} />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Shuffle'));
  const {params} = pushed()[0];
  expect(params.startMs).toBe('0');
  expect(params.run.split(',')[0]).toBe(params.id);
  expect(params.run.split(',').sort()).toEqual([uid(21), uid(22), uid(27), uid(28)].sort());
}, 30000);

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

test('a music station plays in the music player, and Now playing opens', async () => {
  await poke(
    replica,
    (db) => db.run(`UPDATE playlist SET kind = 'music' WHERE id = ${sqlId(31)}`),
    ['playlist', uid(31)],
  );
  const tuned: unknown[] = [];
  const player = {
    tune: async (...a: unknown[]) => {
      tuned.push(a);
    },
  } as unknown as MusicPlayer;
  show(
    <MusicPlayerContext.Provider value={player}>
      <Station params={{id: uid(51)}} />
    </MusicPlayerContext.Provider>,
  );
  fireEvent.press(await screen.findByLabelText('Listen now', {}, {timeout: 10000}));
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toEqual({name: 'now-playing'});
  expect(tuned).toEqual([[uid(51), 'Movie night', expect.objectContaining({state: 'on_air'})]]);
  expect(takeHandoff(uid(51))).toBeUndefined();
}, 30000);

// Kept under the player tuned from it, it draws nothing as time passes until Back shows it.
test('a station page draws as time passes only while shown', async () => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  try {
    let draws = 0;
    show(
      <Visibility>
        <Profiler id="station" onRender={() => draws++}>
          <Station params={{id: uid(51)}} />
        </Profiler>
      </Visibility>,
    );
    expect(await screen.findByText('Movies: Movie night', {}, {timeout: 10000})).toBeTruthy();
    draws = 0;
    await act(() => jest.advanceTimersByTimeAsync(10_000));
    expect(draws).toBeGreaterThan(0);
    await shown(false);
    draws = 0;
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    expect(draws).toBe(0);
  } finally {
    jest.useRealTimers();
  }
}, 30000);

test('a station off schedule offers no way to tune in', async () => {
  show(<Station params={{id: uid(52)}} />);
  expect(await screen.findByText('Movies: Weeknights', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.queryByLabelText('Watch now')).toBeNull();
  expect(screen.getByText('Nothing scheduled')).toBeTruthy();
}, 30000);

// A station has no page to open: Select tunes in as Play/Pause does; off the air, the tuning
// screen says when it is back.
test('station tiles list the kind’s stations with what is on; Select tunes in', async () => {
  show(<StationTiles kind="movies" />);
  expect(await screen.findByLabelText('Movie night', {}, {timeout: 10000})).toBeTruthy();
  expect(takeMarkers()).toContain('stations movies');
  expect(screen.getByText('On now: Antenna')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Weeknights'));
  fireEvent.press(screen.getByLabelText('Movie night'));
  await waitFor(() => expect(pushed()).toHaveLength(2));
  expect(pushed()).toEqual([
    {name: 'station', params: {id: uid(52)}},
    {name: 'player', params: {station: uid(51)}},
  ]);
  expect(takeHandoff(uid(51))).toMatchObject({state: 'on_air'});
}, 30000);

test('a second press on a station tile before the tune answers does nothing', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const begin = jest.fn(async (_api: unknown, station: StationRow) => {
    await gate;
    return {stream: {} as never, onAir: station.onAir};
  });
  stationSeam.begin = begin;
  try {
    show(<StationTiles kind="movies" />);
    const tile = await screen.findByLabelText('Movie night', {}, {timeout: 10000});
    fireEvent.press(tile);
    fireEvent.press(tile);
    await playKey('Movie night');
    await act(async () => release());
    await waitFor(() => expect(pushed()).toHaveLength(1));
    expect(begin).toHaveBeenCalledTimes(1);
  } finally {
    stationSeam.begin = undefined;
  }
}, 30000);

// As the tuning screen's Watch now does.
test('Play/Pause on a station tile on the air tunes in, and on one off schedule does nothing', async () => {
  show(<StationTiles kind="movies" />);
  expect(await screen.findByLabelText('Movie night', {}, {timeout: 10000})).toBeTruthy();
  for (const name of ['Weeknights', 'Movie night']) {
    fireEvent(screen.getByLabelText(name), 'focus');
    await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
    await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
    fireEvent(screen.getByLabelText(name), 'blur');
  }
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toEqual({name: 'player', params: {station: uid(51)}});
  expect(takeHandoff(uid(51))).toMatchObject({state: 'on_air'});
}, 30000);

// What is on changes as time passes, so the tiles read again each minute, but only while shown.
test('station tiles read again each minute while shown, and once on showing after a minute hidden', async () => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  try {
    show(
      <Visibility>
        <StationTiles kind="movies" />
      </Visibility>,
    );
    expect(await screen.findByLabelText('Movie night', {}, {timeout: 10000})).toBeTruthy();
    const read = jest.spyOn(replica, 'read');
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    // One reading of the stations, in as many reads of the replica as it takes.
    const once = read.mock.calls.length;
    expect(once).toBeGreaterThan(0);
    await shown(false);
    await act(() => jest.advanceTimersByTimeAsync(30_000));
    await shown(true);
    expect(read).toHaveBeenCalledTimes(once);
    await shown(false);
    await act(() => jest.advanceTimersByTimeAsync(180_000));
    expect(read).toHaveBeenCalledTimes(once);
    await shown(true);
    expect(read).toHaveBeenCalledTimes(2 * once);
  } finally {
    jest.useRealTimers();
  }
}, 30000);

test('playlist tiles list the kind’s playlists, or say there are none', async () => {
  const {unmount} = show(<PlaylistTiles kind="music" />);
  expect(await screen.findByText('No playlists yet.', {}, {timeout: 10000})).toBeTruthy();
  unmount();
  show(<PlaylistTiles kind="movies" />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByLabelText('Shared')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('weekend'));
  expect(pushed()).toEqual([{name: 'playlist', params: {id: uid(31)}}]);
}, 30000);

test('an occasion lists its titles and opens one', async () => {
  show(<Occasion params={{id: uid(81)}} />);
  expect(await screen.findByText('Halloween', {}, {timeout: 10000})).toBeTruthy();
  expect(
    within(screen.getByRole('button', {name: 'Comet'})).getByText('1h 40m · 2019'),
  ).toBeTruthy();
  fireEvent.press(screen.getByRole('button', {name: 'Comet'}));
  expect(pushed()).toEqual([{name: 'detail', params: {id: uid(23)}}]);
  expect(screen.getByRole('button', {name: 'Antenna'})).toBeTruthy();
}, 30000);

test('Play/Pause on a video playlist tile plays it from its first title', async () => {
  show(<PlaylistTiles kind="movies" />);
  expect(await screen.findByText('weekend', {}, {timeout: 10000})).toBeTruthy();
  await playKey('weekend');
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toMatchObject({
    name: 'player',
    params: {playlist: uid(31), index: '0', startMs: '0'},
  });
}, 30000);
