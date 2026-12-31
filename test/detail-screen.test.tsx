// Detail drawn for Avery (1): Resume plays an episode from where she stopped,
// and Play starts a movie over.
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react-native';
import React from 'react';
import {ScrollView, StyleSheet, Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {RemoteKeys} from '../src/ui/focus';
import {NavProvider, useStack} from '../src/ui/nav';
import {colors} from '../src/ui/theme';
import {Collection, Detail, Person} from '../src/ui/screens/detail';
import {world} from './detail-world';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import type {Replica} from '../src/sync/replica';
import {DetailModel} from '../src/app/detail';
import {shuffled} from '@rabbit-ears/core/shuffle';
import {pressBack, trapBack} from './support/back';
import {askedFocus, trappingRow} from './support/focus';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';

// The platform's decoders and display, which the verdict's capability snapshot reads.
jest.mock('../src/player/w3c', () => ({
  vegaEnv: () => ({
    decodingInfo: async () => ({supported: true}),
    displayMode: () => ({width: 1920, height: 1080, refreshRate: 60}),
    host: 'server.test',
    hdrFormats: () => [],
    audioRoute: async () => ({}),
  }),
}));

jest.mock('@rabbit-ears/core/shuffle', () => {
  const actual = jest.requireActual('@rabbit-ears/core/shuffle');
  return {...actual, shuffled: jest.fn(actual.shuffled)};
});

trapBack();
let fixture: Fixture;
/** The replica the page last opened reads. */
let shown: Replica;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
}

const down = () => ({status: 503, body: {code: 'unavailable', message: ''}});

/** Detail of item id, whose server is out of reach unless `answers` says it is not. */
async function open(
  id: number,
  server = new FakeServer(),
  answers = false,
  Page = Detail,
  rows = world,
) {
  const replica = await fixture.v1(rows);
  replica.profile = uid(1);
  shown = replica;
  if (!answers) {
    server.on(`GET /items/${uid(id)}/related`, down);
  }
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), kind: 'adult'},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
    tell: () => {},
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <RemoteKeys />
        <Page params={{id: uid(id)}} />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  return server;
}

/** Retries f between real waits, for answers that come back through the replica's own thread. */
async function until<T>(f: () => T): Promise<T> {
  for (let i = 0; i < 50; i++)
    try {
      return f();
    } catch {
      await act(() => new Promise((r) => setTimeout(r, 100)));
    }
  return f();
}

const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

// Neither names a position, as on Apple TV: the player first asks about the
// title playing on another device, and the server resumes from watch state.
/** Play/Pause with the control labeled `label` focused, as the remote sends it. */
const playKey = async (label: string) => {
  fireEvent(screen.getByLabelText(label), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
  fireEvent(screen.getByLabelText(label), 'blur');
};

test('an episode with a position offers Resume, which plays from watch state', async () => {
  await open(23);
  fireEvent.press(await screen.findByText('Resume', {}, {timeout: 10000}));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(23)}}]);
}, 30000);

test('a movie with no position offers Play, which plays from watch state', async () => {
  await open(12);
  const play = await screen.findByText('Play', {}, {timeout: 10000});
  expect(takeMarkers()).toContain(`detail ${uid(12)}`);
  fireEvent.press(play);
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(12)}}]);
}, 30000);

test('the buttons under a title are a row whose ends hold focus', async () => {
  await open(12);
  await screen.findByText('Play', {}, {timeout: 10000});
  const row = trappingRow(screen.getByLabelText('Play'));
  expect(row).toBeDefined();
  expect(trappingRow(screen.getByLabelText('More'))).toBe(row);
}, 30000);

test('a movie opens with focus on Play, and focus in its header scrolls the whole header into view', async () => {
  await open(12);
  await screen.findByText('Play', {}, {timeout: 10000});
  expect(screen.getByLabelText('Play').props.hasTVPreferredFocus).toBe(true);
  const scrollTo = ScrollView.prototype.scrollTo as jest.Mock;
  scrollTo.mockClear();
  fireEvent(screen.getByLabelText('Favorite'), 'focus');
  expect(scrollTo).toHaveBeenCalledWith({y: 0, animated: true});
}, 30000);

test('focus on a season tile of a show does not scroll the page to its top', async () => {
  await open(20);
  const tile = await screen.findByLabelText('Season 2', {}, {timeout: 10000});
  const scrollTo = ScrollView.prototype.scrollTo as jest.Mock;
  scrollTo.mockClear();
  fireEvent(tile, 'focus');
  expect(scrollTo).not.toHaveBeenCalled();
}, 30000);

test('a season puts Resume on its own line and centers its poster, titles and button rows in the left column', async () => {
  await open(21);
  const play = await screen.findByLabelText('Resume', {}, {timeout: 10000});
  const style = (el: {props: {style?: unknown}}) =>
    (StyleSheet.flatten(el.props?.style as object) ?? {}) as Record<string, unknown>;
  // Resume alone in its row, Shuffle, Watched, Favorite and More in the next; both rows center.
  // The nearest host view above a button is the row it sits in.
  const rowOf = (el: {parent: unknown}) => {
    let n = el.parent as {type: unknown; parent: unknown};
    while (typeof n.type !== 'string') n = n.parent as typeof n;
    return n as unknown as {props: {style?: unknown}};
  };
  const row = rowOf(play);
  const rest = rowOf(screen.getByLabelText('Shuffle'));
  expect(rest).not.toBe(row);
  expect(within(row as never).getAllByRole('button')).toHaveLength(1);
  expect(within(rest as never).getAllByRole('button').length).toBeGreaterThan(2);
  expect(style(row).justifyContent).toBe('center');
  expect(style(rest).justifyContent).toBe('center');
  const left = screen.UNSAFE_getAllByType(ScrollView)[0];
  expect(style({props: {style: left.props.contentContainerStyle}}).alignItems).toBe('center');
  // Each line of the header is centered within its own width.
  expect(style(screen.getByText('Season 1')).textAlign).toBe('center');
  expect(style(rowOf(screen.getByText('Season 1'))).justifyContent).toBe('center');
  expect(style(rowOf(screen.getByLabelText('Orbit'))).justifyContent).toBe('center');
}, 30000);

test('More opens a Watch Together whose lobby replaces Play, and Play together opens the player in it', async () => {
  const server = new FakeServer();
  const wt = (o: object) => ({
    id: uid(90),
    itemId: uid(12),
    kind: 'movie',
    title: 'Movie',
    status: 'open',
    started: false,
    members: [
      {accountId: uid(1), name: 'Avery', thisDevice: true, joinedAt: '2026-12-14T10:00:00Z'},
    ],
    playing: false,
    positionMs: 0,
    effectivePositionMs: 0,
    version: 1,
    serverTimeMs: Date.now(),
    effectiveAtMs: Date.now(),
    ...o,
  });
  server.on('GET /watch-together', () => ({body: {items: []}}));
  server.on('POST /watch-together', () => ({status: 201, body: wt({})}));
  // Held reads answer nothing new until the test plays.
  server.on(`GET /watch-together/${uid(90)}`, () => new Promise(() => {}));
  server.on(`PUT /watch-together/${uid(90)}/state`, () => ({
    body: wt({started: true, playing: true, positionMs: 0, version: 2}),
  }));
  await open(12, server);
  fireEvent.press(await screen.findByLabelText('More', {}, {timeout: 10000}));
  fireEvent.press(await screen.findByText('Watch Together'));
  fireEvent.press(await until(() => screen.getByText('Play together')));
  expect(screen.queryByText('Play')).toBeNull();
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toEqual({
    name: 'player',
    params: {id: uid(12), startMs: '0', together: uid(90)},
  });
}, 30000);

// A Watch Together this device is in and someone has started: the page plays for everyone, and
// the title's own edition and audio stay out of it.
test('while in a started Watch Together, Play plays together and the Edition and Audio pickers go', async () => {
  const server = new FakeServer();
  const at = '2026-12-14T10:00:00Z';
  const wt = {
    id: uid(90),
    itemId: uid(11),
    kind: 'movie',
    title: 'Antenna',
    status: 'open',
    started: true,
    members: [
      {accountId: uid(1), name: 'Avery', thisDevice: true, joinedAt: at},
      {accountId: uid(2), name: 'Helga', joinedAt: at},
    ],
    playing: false,
    positionMs: 0,
    effectivePositionMs: 0,
    version: 2,
    serverTimeMs: Date.now(),
    effectiveAtMs: Date.now(),
  };
  server.on('GET /watch-together', () => ({body: {items: [wt]}}));
  server.on(`GET /watch-together/${uid(90)}`, () => new Promise(() => {}));
  server.on(`PUT /watch-together/${uid(90)}/state`, () => ({body: {...wt, playing: true}}));
  await open(11, server);
  const play = await screen.findByLabelText('Play together', {}, {timeout: 10000});
  expect(screen.queryByLabelText('Play')).toBeNull();
  expect(screen.queryByLabelText(/^Edition/)).toBeNull();
  expect(screen.queryByLabelText('Audio')).toBeNull();
  fireEvent.press(play);
  await waitFor(() => expect(server.paths('PUT')).toEqual([`/watch-together/${uid(90)}/state`]));
  expect(server.sent.find((s) => s.method === 'PUT')?.body).toMatchObject({playing: true});
  // The player opens in the session, as the shared start reaches this device.
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toEqual({
    name: 'player',
    params: {id: uid(11), startMs: '0', together: uid(90)},
  });
}, 30000);

test('More offers Start over on a title in progress', async () => {
  await open(23);
  fireEvent.press(await screen.findByLabelText('More', {}, {timeout: 10000}));
  await screen.findByLabelText('Start over');
}, 30000);

// Start over plays alone, which leaves the session the others are in.
test('while in a started Watch Together, More does not offer Start over', async () => {
  const server = new FakeServer();
  const at = '2026-12-14T10:00:00Z';
  const wt = {
    id: uid(90),
    itemId: uid(23),
    kind: 'episode',
    title: 'Burn',
    status: 'open',
    started: true,
    members: [
      {accountId: uid(1), name: 'Avery', thisDevice: true, joinedAt: at},
      {accountId: uid(2), name: 'Helga', joinedAt: at},
    ],
    playing: false,
    positionMs: 0,
    effectivePositionMs: 0,
    version: 2,
    serverTimeMs: Date.now(),
    effectiveAtMs: Date.now(),
  };
  server.on('GET /watch-together', () => ({body: {items: [wt]}}));
  server.on(`GET /watch-together/${uid(90)}`, () => new Promise(() => {}));
  await open(23, server);
  await screen.findByLabelText('Play together', {}, {timeout: 10000});
  fireEvent.press(screen.getByLabelText('More'));
  await screen.findByLabelText('Add to playlist');
  expect(screen.queryByLabelText('Start over')).toBeNull();
}, 30000);

test('a title the replica lacks says Not available, not Loading', async () => {
  await open(999);
  await until(() => screen.getByText('Not available'));
  expect(screen.queryByText('Loading…')).toBeNull();
}, 30000);

test('a movie’s rows give its audio, the video with the server’s verdict, and the file, with icon-only marks', async () => {
  const server = new FakeServer();
  server.on(`GET /items/${uid(11)}/related`, down);
  server.on(`POST /items/${uid(11)}/playability`, () => ({
    body: {verdict: 'direct_play', negotiated: {}},
  }));
  await open(11, server, true);
  const video = await screen.findByText(
    '1080p · H264 · 8 Mb/s · Direct play on this device',
    {},
    {timeout: 10000},
  );
  expect(video).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByText('Direct play').props.style).color).toBe(colors.ok);
  expect(screen.getByText('Audio')).toBeTruthy();
  expect(screen.getAllByText('English · 5.1').length).toBeGreaterThan(0);
  expect(screen.getByText('File')).toBeTruthy();
  expect(screen.getByText('100 B')).toBeTruthy();
  for (const label of ['Mark as watched', 'Favorite', 'More'])
    expect(screen.getByLabelText(label)).toBeTruthy();
  expect(screen.queryByText('Mark as watched')).toBeNull();
}, 30000);

// As their menus' Play or Resume on the other clients; Select keeps opening them.
test('Play/Pause on a season tile or an episode row resumes where there is progress, else plays from the start', async () => {
  await open(20);
  await until(() => screen.getByLabelText('Season 1'));
  await playKey('Season 1');
  await until(() => expect(pushed()).toHaveLength(1));
  await playKey('Season 2');
  await until(() => expect(pushed()).toHaveLength(2));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(23)}},
    {name: 'player', params: {id: uid(25), startMs: '0'}},
  ]);
}, 30000);

test('Play/Pause on an episode row resumes it where it has progress, else plays it from the start', async () => {
  await open(21);
  await until(() => screen.getByLabelText('2. Burn'));
  await playKey('2. Burn');
  await until(() => expect(pushed()).toHaveLength(1));
  await playKey('1. Launch');
  await until(() => expect(pushed()).toHaveLength(2));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(23)}},
    {name: 'player', params: {id: uid(22), startMs: '0'}},
  ]);
}, 30000);

// Select opens a movie of a collection; Play/Pause plays the collection from it, resuming a movie
// with progress from its watch state, as a playlist's rows do.
test('a collection’s movie row opens the movie on Select and plays the collection from it on Play/Pause', async () => {
  await open(60, new FakeServer(), true, Collection, async (db) => {
    await world(db);
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
        `last_played_at, changed_at) VALUES (${sqlId(1)}, ${sqlId(13)}, 90000, 0, 0, 1, 1)`,
    );
  });
  await until(() => screen.getByLabelText('Bunny'));
  expect(screen.getByText('3 movies')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Bunny'));
  expect(pushed()).toEqual([{name: 'detail', params: {id: uid(12)}}]);
  await playKey('Bunny');
  await until(() => expect(pushed()).toHaveLength(2));
  await playKey('Comet');
  await until(() => expect(pushed()).toHaveLength(3));
  expect(pushed().slice(1)).toEqual([
    {name: 'player', params: {id: uid(12), collection: uid(60), index: '1', startMs: '0'}},
    {name: 'player', params: {id: uid(13), collection: uid(60), index: '2'}},
  ]);
}, 30000);

test('a long collection mounts its rows down to its Play movie’s, not every row', async () => {
  const server = new FakeServer().on(
    `GET /profiles/${uid(1)}/collections/${uid(60)}/progress`,
    () => ({
      body: {status: 'resuming', index: 29, count: 40, itemId: uid(1129)},
    }),
  );
  await open(60, server, true, Collection, async (db) => {
    await world(db);
    for (let n = 4; n <= 40; n++) {
      const title = `Part ${String(n).padStart(2, '0')}`;
      await db.run(
        'INSERT INTO item(id, library_id, kind, parsed_title, sort_title, added_at) VALUES ' +
          `(${sqlId(1100 + n)}, ${sqlId(100)}, 'movie', ?, ?, 0)`,
        [title, title],
      );
      await db.run(`INSERT INTO collection_movie VALUES (${sqlId(60)}, ${sqlId(1100 + n)})`);
    }
  });
  await until(() => screen.getByLabelText('Part 30'));
  expect(screen.queryByLabelText('Part 40')).toBeNull();
}, 30000);

test('a star made elsewhere redraws the star alone, and a library change reads the page again', async () => {
  const reload = jest.spyOn(DetailModel.prototype, 'reload');
  try {
    await open(20);
    await until(() => screen.getByLabelText('Favorite'));
    await act(() =>
      poke(shown, (db) => db.run(`INSERT INTO favorite VALUES (${sqlId(1)}, ${sqlId(20)}, 0)`), [
        'favorite',
        uid(1),
        uid(20),
      ]),
    );
    await until(() => screen.getByLabelText('Unfavorite'));
    expect(reload).not.toHaveBeenCalled();
    await act(() => poke(shown, async () => {}, ['item', uid(20)]));
    await until(() => expect(reload).toHaveBeenCalledTimes(1));
  } finally {
    reload.mockRestore();
  }
}, 30000);

test('a collection asks the server its place on open and after its movies’ watch changes, not on a star or library change', async () => {
  const server = new FakeServer();
  const asked = () =>
    server.sent.filter((s) => s.path.endsWith(`/collections/${uid(60)}/progress`));
  await open(60, server, true, Collection);
  await until(() => screen.getByLabelText('Bunny'));
  await until(() => expect(asked()).toHaveLength(1));
  await act(() =>
    poke(
      shown,
      (db) => db.run(`INSERT INTO favorite_collection VALUES (${sqlId(1)}, ${sqlId(60)}, 0)`),
      ['favorite_collection', uid(1), uid(60)],
    ),
  );
  await until(() => screen.getByLabelText('Unfavorite'));
  await act(() => poke(shown, async () => {}, ['item', uid(12)]));
  await act(() => new Promise((r) => setTimeout(r, 500)));
  expect(asked()).toHaveLength(1);
  await act(() =>
    poke(shown, (db) => db.run(`UPDATE watch_state SET watched = 1 WHERE item_id = ${sqlId(22)}`), [
      'watch_state',
      uid(1),
      uid(22),
    ]),
  );
  await act(() => new Promise((r) => setTimeout(r, 500)));
  expect(asked()).toHaveLength(1);
  await act(() =>
    poke(
      shown,
      (db) =>
        db.run(
          'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
            `VALUES (${sqlId(1)}, ${sqlId(12)}, 0, 1, 1, 1)`,
        ),
      ['watch_state', uid(1), uid(12)],
    ),
  );
  await until(() => expect(asked()).toHaveLength(2));
}, 30000);

test('a collection asks the server its place again when its own progress changes', async () => {
  const server = new FakeServer();
  const asked = () =>
    server.sent.filter((s) => s.path.endsWith(`/collections/${uid(60)}/progress`));
  await open(60, server, true, Collection);
  await until(() => screen.getByLabelText('Bunny'));
  await until(() => expect(asked()).toHaveLength(1));
  await act(() => poke(shown, async () => {}, ['collection_progress', uid(1), uid(60)]));
  await until(() => expect(asked()).toHaveLength(2));
}, 30000);

test('a show shuffles its episodes when Shuffle is pressed, not as it draws', async () => {
  const shuffle = shuffled as jest.Mock;
  shuffle.mockClear();
  await open(20);
  await until(() => screen.getByLabelText('Shuffle'));
  await act(() =>
    poke(
      shown,
      (db) =>
        db.run(`UPDATE watch_state SET watched = 1, position_ms = 0 WHERE item_id = ${sqlId(23)}`),
      ['watch_state', uid(1), uid(23)],
    ),
  );
  await until(() => screen.getByText('S2 E1 · Return'));
  expect(shuffle).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Shuffle'));
  expect(shuffle).toHaveBeenCalledTimes(1);
  const [{params}] = pushed();
  expect(params.run.split(',').sort()).toEqual([uid(22), uid(23), uid(25), uid(27)]);
  expect(params.id).toBe(params.run.split(',')[0]);
}, 30000);

test('a collection shuffles its movies when Shuffle is pressed, not as it draws', async () => {
  const shuffle = shuffled as jest.Mock;
  shuffle.mockClear();
  await open(60, new FakeServer(), true, Collection);
  await until(() => screen.getByLabelText('Shuffle'));
  expect(shuffle).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Shuffle'));
  expect(shuffle).toHaveBeenCalledTimes(1);
  expect(pushed()[0].params.run.split(',').sort()).toEqual([uid(11), uid(12), uid(13)]);
}, 30000);

// As on Apple TV: Antenna (11) and Comet (13) are in Winter, in season today, and Bunny (12) in
// Summer, out of season; Orbit (20), a show, is in Winter too.
test('a movie’s page shelves each of its occasions in season with its other titles', async () => {
  const today = new Date();
  const occasions = async (db: Parameters<typeof world>[0]) => {
    await world(db);
    await db.run(
      'INSERT INTO occasion(id, name, month, day, days_before, days_after) VALUES ' +
        `(${sqlId(80)}, 'Winter', ?, ?, 0, 0), (${sqlId(81)}, 'Summer', ?, ?, 0, 0)`,
      [today.getMonth() + 1, today.getDate(), ((today.getMonth() + 6) % 12) + 1, 1],
    );
    for (const [o, n] of [
      [80, 11],
      [80, 13],
      [80, 20],
      [81, 12],
    ])
      await db.run(`INSERT INTO occasion_item VALUES (${sqlId(o)}, ${sqlId(n)})`);
  };
  await open(11, new FakeServer(), false, Detail, occasions);
  expect(await screen.findByText('Winter', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.queryByText('Summer')).toBeNull();
  fireEvent.press(screen.getByLabelText('Comet'));
  expect(pushed()).toEqual([{name: 'detail', params: {id: uid(13)}}]);
  screen.unmount();
  await open(12, new FakeServer(), false, Detail, occasions);
  await screen.findByLabelText('Play', {}, {timeout: 10000});
  await act(() => new Promise((r) => setTimeout(r, 300)));
  expect(screen.queryByText('Summer')).toBeNull();
}, 30000);

test('a long season mounts its rows down to its Play episode’s, not every row, and redraws their marks', async () => {
  await open(24, new FakeServer(), false, Detail, async (db) => {
    await world(db);
    for (let n = 2; n <= 60; n++)
      await db.run(
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, season_number, ' +
          `episode_number, sort_title, added_at) VALUES (${sqlId(1000 + n)}, ${sqlId(101)}, ${sqlId(
            24,
          )}, 'episode', ?, 2, ?, ?, 0)`,
        [`Part ${n}`, n, `Part ${n}`],
      );
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
        `VALUES (${sqlId(1)}, ${sqlId(1040)}, 60000, 0, 0, 5)`,
    );
  });
  await until(() => screen.getByLabelText('40. Part 40'));
  expect(screen.queryByLabelText('60. Part 60')).toBeNull();
  const marks = () => within(screen.getByLabelText('40. Part 40')).queryAllByLabelText(/watched/i);
  expect(marks()).toHaveLength(1);
  await act(() =>
    poke(
      shown,
      (db) =>
        db.run(
          `UPDATE watch_state SET watched = 1, position_ms = 0 WHERE item_id = ${sqlId(1040)}`,
        ),
      ['watch_state', uid(1), uid(1040)],
    ),
  );
  await until(() => expect(screen.getByText('S2 E41 · Part 41')).toBeTruthy());
  expect(marks()).toHaveLength(0);
}, 30000);

/** Whether a row is drawn as the one Play plays. */
const current = (label: string) =>
  StyleSheet.flatten(screen.getByLabelText(label).props.style).backgroundColor === colors.raised;

// As Apple's default focus: the play target as the page first drew it takes focus; one that moves
// later, as a watch change read on Back or Watched moves it, is drawn as the target but asks none.
test('a season’s play target that moves after its first draw takes no focus', async () => {
  await open(24, new FakeServer(), false, Detail, async (db) => {
    await world(db);
    for (let n = 2; n <= 4; n++)
      await db.run(
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, season_number, ' +
          `episode_number, sort_title, added_at) VALUES (${sqlId(1000 + n)}, ${sqlId(101)}, ${sqlId(
            24,
          )}, 'episode', ?, 2, ?, ?, 0)`,
        [`Part ${n}`, n, `Part ${n}`],
      );
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
        `VALUES (${sqlId(1)}, ${sqlId(1003)}, 60000, 0, 0, 5)`,
    );
  });
  await until(() => screen.getByLabelText('4. Part 4'));
  expect(screen.getByLabelText('3. Part 3').props.hasTVPreferredFocus).toBe(true);
  const asked = askedFocus();
  await act(() =>
    poke(
      shown,
      (db) =>
        db.run(
          `UPDATE watch_state SET watched = 1, position_ms = 0 WHERE item_id = ${sqlId(1003)}`,
        ),
      ['watch_state', uid(1), uid(1003)],
    ),
  );
  await until(() => expect(current('4. Part 4')).toBe(true));
  expect(current('3. Part 3')).toBe(false);
  expect(screen.getByLabelText('4. Part 4').props.hasTVPreferredFocus).toBe(false);
  expect(asked).toEqual([]);
  // More covers the rows; drawn again as it closes, they focus the target as it is now.
  fireEvent.press(screen.getByLabelText('More'));
  await until(() => screen.getByText('Add to playlist'));
  await act(async () => pressBack());
  await until(() => screen.getByLabelText('4. Part 4'));
  expect(screen.getByLabelText('4. Part 4').props.hasTVPreferredFocus).toBe(true);
  expect(screen.getByLabelText('3. Part 3').props.hasTVPreferredFocus).toBe(false);
}, 30000);

test('a collection’s place that moves after its first read takes no focus', async () => {
  const server = new FakeServer()
    .queue(
      `GET /profiles/${uid(1)}/collections/${uid(60)}/progress`,
      {body: {status: 'resuming', index: 1, count: 3, itemId: uid(12)}},
      {body: {status: 'resuming', index: 2, count: 3, itemId: uid(13)}},
      {body: {status: 'resuming', index: 0, count: 3, itemId: uid(11)}},
    )
    // Answered after the rows are drawn again, as a server is.
    .on(
      `PUT /profiles/${uid(1)}/collections/${uid(60)}/progress`,
      () => new Promise((r) => setTimeout(() => r({status: 204}), 300)),
    );
  await open(60, server, true, Collection);
  await until(() => expect(current('Bunny')).toBe(true));
  expect(screen.getByLabelText('Bunny').props.hasTVPreferredFocus).toBe(true);
  const asked = askedFocus();
  await act(() => poke(shown, async () => {}, ['collection_progress', uid(1), uid(60)]));
  await until(() => expect(current('Comet')).toBe(true));
  expect(screen.getByLabelText('Comet').props.hasTVPreferredFocus).toBe(false);
  expect(asked).toEqual([]);
  // More covers the rows; drawn again as it closes, they focus the place as it is now.
  fireEvent.press(screen.getByLabelText('More'));
  await until(() => screen.getByText('Add to playlist'));
  await act(async () => pressBack());
  await until(() => screen.getByLabelText('Comet'));
  expect(screen.getByLabelText('Comet').props.hasTVPreferredFocus).toBe(true);
  expect(screen.getByLabelText('Bunny').props.hasTVPreferredFocus).toBe(false);
  // A place moved from More takes focus with it.
  fireEvent.press(screen.getByLabelText('More'));
  const skip = await screen.findByText('Skip to next');
  // Not waiting on the press, so the rows are drawn again before the server answers.
  await act(async () => {
    fireEvent.press(skip);
  });
  await until(() => expect(current('Antenna')).toBe(true));
  expect(screen.getByLabelText('Antenna').props.hasTVPreferredFocus).toBe(true);
  expect(screen.getByLabelText('Comet').props.hasTVPreferredFocus).toBe(false);
}, 30000);

test('a person’s tiles carry the grid line, a show’s with its season count', async () => {
  await open(70, new FakeServer(), false, Person, async (db) => {
    await world(db);
    await db.run(
      'INSERT INTO credit(id, item_id, person_id, kind, character, position) ' +
        `VALUES (${sqlId(83)}, ${sqlId(20)}, ${sqlId(70)}, 'cast', 'Pilot', 0)`,
    );
  });
  await until(() => screen.getByText('1h 40m · 2020'));
  expect(screen.getByText('45m · 2 seasons')).toBeTruthy();
}, 30000);

test('a collection’s rows carry the grid line', async () => {
  await open(60, new FakeServer(), true, Collection);
  await until(() => screen.getByText('1h 40m · 2020'));
  expect(screen.getByText('2021')).toBeTruthy();
}, 30000);

test('a person’s titles carry their watch marks, and a watch change redraws them, a show’s by its episodes', async () => {
  await open(70, new FakeServer(), false, Person, async (db) => {
    await world(db);
    await db.run(
      'INSERT INTO credit(id, item_id, person_id, kind, character, position) ' +
        `VALUES (${sqlId(83)}, ${sqlId(20)}, ${sqlId(70)}, 'cast', 'Pilot', 0)`,
    );
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
        `VALUES (${sqlId(1)}, ${sqlId(11)}, 3000000, 0, 0, 5)`,
    );
  });
  const marks = (title: string) =>
    within(screen.getByRole('button', {name: title})).queryAllByLabelText(/watched/i);
  await until(() => screen.getByRole('button', {name: 'Orbit'}));
  expect(screen.getByText('2 titles')).toBeTruthy();
  expect(marks('Antenna')).toHaveLength(1);
  // Orbit: Launch watched and Burn begun, of four episodes.
  expect(marks('Orbit')).toHaveLength(1);
  await act(() =>
    poke(
      shown,
      async (db) => {
        await db.run(
          `UPDATE watch_state SET watched = 1, position_ms = 0 WHERE item_id = ${sqlId(11)}`,
        );
        for (const n of [23, 25, 27])
          await db.run(
            'INSERT OR REPLACE INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
              `changed_at) VALUES (${sqlId(1)}, ${sqlId(n)}, 0, 1, 1, 9)`,
          );
      },
      ['watch_state', uid(1), uid(11)],
      ['watch_state', uid(1), uid(23)],
      ['watch_state', uid(1), uid(25)],
      ['watch_state', uid(1), uid(27)],
    ),
  );
  await until(() => expect(marks('Antenna')).toHaveLength(0));
  await until(() => expect(marks('Orbit')).toHaveLength(0));
}, 30000);
