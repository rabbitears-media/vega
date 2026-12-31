// The YouTube screens drawn from the replica of test/support/youtube-fixture.ts
// for Avery (1): the tab's videos and channels, a channel and a video, and
// playing a video pushing the player.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React, {useEffect} from 'react';
import {FlatList, ScrollView, Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {RemoteKeys} from '../src/ui/focus';
import {NavProvider, useNav, useStack} from '../src/ui/nav';
import {ChannelScreen} from '../src/ui/screens/youtube/ChannelScreen';
import {VideoScreen} from '../src/ui/screens/youtube/VideoScreen';
import {YouTubeScreen} from '../src/ui/screens/youtube/YouTubeScreen';
import {YouTubeModel} from '../src/app/youtube';
import type {Db} from '../src/sync/db';
import type {Replica} from '../src/sync/replica';
import {BASE, type FakeServer} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {build} from './support/youtube-fixture';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
}
const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

async function draw(
  ui: React.ReactElement,
  more?: (db: Db) => Promise<unknown>,
  answer?: (server: FakeServer) => void,
) {
  const {replica, queue, server, model: youtube} = await build(fixture);
  answer?.(server);
  if (more) await poke(replica, more);
  replica.profile = uid(1);
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), kind: 'adult'},
    session: {replica, queue, catchUp: () => {}},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <RemoteKeys />
        {ui}
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  return {server, youtube, replica};
}

const wait = {timeout: 10000};

/** Play/Pause with the control labeled `label` focused, as the remote sends it. */
const playKey = async (label: string) => {
  fireEvent(screen.getByLabelText(label), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
  fireEvent(screen.getByLabelText(label), 'blur');
};

test('the tab lists videos newest first, opens one, and switches to channels', async () => {
  await draw(<YouTubeScreen />);
  expect(await screen.findByLabelText('Secret', {}, wait)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Hush'));
  expect(pushed()).toEqual([{name: 'video', params: {id: uid(24)}}]);
  fireEvent.press(screen.getByLabelText('Channels'));
  fireEvent.press(await screen.findByLabelText('Workbench', {}, wait));
  expect(pushed().at(-1)).toEqual({name: 'channel', params: {id: uid(11)}});
  expect(screen.getByText('3 videos')).toBeTruthy();
}, 30000);

test('the videos grid reads on a page at a time, appending each to those shown, from its first after a change', async () => {
  // 150 more on Quiet, added after the five and unpublished, so last by Newest.
  const {youtube} = await draw(<YouTubeScreen />, (db) =>
    db.run(
      'WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 149) ' +
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at) ' +
        `SELECT unhex(printf('00000000000070008000%012X', 1000 + i)), ${sqlId(100)}, ` +
        `${sqlId(12)}, 'video', printf('Clip %03d', i), 1000 + i FROM n`,
    ),
  );
  await screen.findByLabelText('Secret', {}, wait);
  const read = jest.spyOn(YouTubeModel.prototype, 'videos');
  const grid = () => screen.UNSAFE_getByType(FlatList);
  expect(grid().props.data).toHaveLength(100);
  await act(async () => grid().props.onEndReached());
  await waitFor(() => expect(grid().props.data).toHaveLength(155), wait);
  expect(read.mock.calls.map(([q]) => [q?.offset ?? 0, q?.limit])).toEqual([[100, 100]]);
  const whole = (await youtube.videos({limit: 1000})).items;
  expect(grid().props.data).toEqual(whole);
  // Another order starts again at its first page, and so does the first again.
  for (const order of ['Order: Normal', 'Order: Reversed']) {
    read.mockClear();
    fireEvent.press(screen.getByLabelText(order));
    await waitFor(() => expect(read).toHaveBeenCalled(), wait);
    expect(read.mock.calls.map(([q]) => q?.limit)).toEqual([100]);
    await waitFor(() => expect(grid().props.data).toHaveLength(100), wait);
  }
  read.mockRestore();
}, 30000);

test('a video shown marked watched changes in place, without reading the grid again', async () => {
  const {youtube} = await draw(<YouTubeScreen />);
  await screen.findByLabelText('Hush', {}, wait);
  const read = jest.spyOn(YouTubeModel.prototype, 'videos');
  const hush = () =>
    screen.UNSAFE_getByType(FlatList).props.data.find((v: {id: string}) => v.id === uid(24));
  expect(hush().watched).toBe(false);
  await act(() => youtube.setWatched({id: uid(24)}, true));
  await waitFor(() => expect(hush().watched).toBe(true), wait);
  expect(read).not.toHaveBeenCalled();
  read.mockRestore();
}, 30000);

test('the Unwatched filter leaves out watched videos', async () => {
  await draw(<YouTubeScreen />);
  await screen.findByLabelText('Dovetails', {}, wait);
  fireEvent.press(screen.getByLabelText('All'));
  await screen.findByLabelText('Unwatched only', {}, wait);
  expect(screen.queryByLabelText('Dovetails')).toBeNull();
  expect(screen.getByLabelText('Chisels')).toBeTruthy();
}, 30000);

test('Order reverses the videos’ and the channels’ sort, each on its own', async () => {
  await draw(<YouTubeScreen />);
  await screen.findByLabelText('Secret', {}, wait);
  const shown = () =>
    screen.UNSAFE_getByType(FlatList).props.data.map((x: {title: string}) => x.title);
  fireEvent.press(screen.getByLabelText('Order: Normal'));
  await screen.findByLabelText('Order: Reversed', {}, wait);
  await waitFor(
    () => expect(shown()).toEqual(['Dovetails', 'Chisels', 'Vises', 'Hush', 'Secret']),
    wait,
  );
  fireEvent.press(screen.getByLabelText('Channels'));
  await screen.findByLabelText('Order: Normal', {}, wait);
  await waitFor(() => expect(shown()).toEqual(['Hidden', 'Quiet', 'Workbench']), wait);
  fireEvent.press(screen.getByLabelText('Order: Normal'));
  await waitFor(() => expect(shown()).toEqual(['Workbench', 'Quiet', 'Hidden']), wait);
}, 30000);

test('another sort starts in its normal order, as on tvOS', async () => {
  await draw(<YouTubeScreen />);
  fireEvent.press(await screen.findByLabelText('Order: Normal', {}, wait));
  await screen.findByLabelText('Order: Reversed', {}, wait);
  fireEvent.press(screen.getByLabelText(/^Sort: /));
  expect(await screen.findByLabelText('Order: Normal', {}, wait)).toBeTruthy();
}, 30000);

test('a channel resumes its video in progress and lists its own', async () => {
  await draw(<ChannelScreen params={{id: uid(11)}} />);
  expect(await screen.findByText('Workbench', {}, wait)).toBeTruthy();
  expect(screen.getByText(/^3 videos · \d+ unwatched/)).toBeTruthy();
  expect(screen.getByLabelText('Vises')).toBeTruthy();
  expect(screen.queryByLabelText('Hush')).toBeNull();
  expect(screen.queryByLabelText('Play')).toBeNull();
  fireEvent.press(screen.getByLabelText('Resume'));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(22)}}]);
}, 30000);

test('Shuffle on a channel plays its available videos in a shuffled run, each from its start', async () => {
  // Vises (23) has only a missing file.
  await draw(<ChannelScreen params={{id: uid(11)}} />, (db) =>
    db.run(`UPDATE media_file SET missing_at = 1 WHERE id = ${sqlId(1023)}`),
  );
  fireEvent.press(await screen.findByLabelText('Shuffle', {}, wait));
  const [{name, params}] = pushed();
  const run = params.run.split(',');
  expect(name).toBe('player');
  expect([...run].sort()).toEqual([uid(21), uid(22)]);
  expect(params).toEqual({id: run[0], startMs: '0', run: params.run});
}, 30000);

test('a channel with no video in progress plays its newest from the start', async () => {
  await draw(<ChannelScreen params={{id: uid(12)}} />);
  expect(await screen.findByText('Quiet', {}, wait)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Play'));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(24), startMs: '0'}}]);
}, 30000);

test('a video resumes where it stopped and links its channel', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  expect(await screen.findByLabelText('Resume', {}, wait)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Resume'));
  fireEvent.press(screen.getByLabelText('Workbench'));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(22)}},
    {name: 'channel', params: {id: uid(11)}},
  ]);
}, 30000);

test('a video watched and being watched again reads Resume, shows its progress and resumes', async () => {
  // Dovetails (21), watched, at half of its 10 minutes.
  await draw(<VideoScreen params={{id: uid(21)}} />, (db) =>
    db.run(`UPDATE watch_state SET position_ms = 300000 WHERE item_id = ${sqlId(21)}`),
  );
  fireEvent.press(await screen.findByLabelText('Resume', {}, wait));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(21)}}]);
  expect(JSON.stringify(screen.toJSON())).toContain('"width":"50%"');
}, 30000);

test('while in a started Watch Together, a video’s Play plays together', async () => {
  const at = '2026-12-14T10:00:00Z';
  const wt = {
    id: uid(90),
    itemId: uid(22),
    kind: 'video',
    title: 'Dovetails',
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
  const {server} = await draw(<VideoScreen params={{id: uid(22)}} />, undefined, (s) => {
    s.on('GET /watch-together', () => ({body: {items: [wt]}}));
    s.on(`GET /watch-together/${uid(90)}`, () => new Promise(() => {}));
    s.on(`PUT /watch-together/${uid(90)}/state`, () => ({body: {...wt, playing: true}}));
  });
  const play = await screen.findByLabelText('Play together', {}, wait);
  expect(screen.queryByLabelText('Resume')).toBeNull();
  fireEvent.press(play);
  await waitFor(
    () => expect(server.paths('PUT')).toEqual([`/watch-together/${uid(90)}/state`]),
    wait,
  );
  await waitFor(() => expect(pushed()).toHaveLength(1), wait);
  expect(pushed()[0]).toEqual({
    name: 'player',
    params: {id: uid(22), startMs: '0', together: uid(90)},
  });
}, 30000);

test('Next and Previous open a neighbor in place of the video', async () => {
  const under = {name: 'channel', params: {id: uid(11)}} as const;
  function Opened() {
    const nav = useNav();
    useEffect(() => {
      nav.push(under);
      nav.push({name: 'video', params: {id: uid(22)}});
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  }
  await draw(
    <>
      <Opened />
      <VideoScreen params={{id: uid(22)}} />
    </>,
  );
  fireEvent.press(await screen.findByLabelText('Next: Vises', {}, wait));
  expect(pushed()).toEqual([under, {name: 'video', params: {id: uid(23)}}]);
  fireEvent.press(screen.getByLabelText('Previous: Dovetails'));
  expect(pushed()).toEqual([under, {name: 'video', params: {id: uid(21)}}]);
}, 30000);

test('a video lists its neighbors above more from its channel', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  await screen.findByLabelText('Next: Vises', {}, wait);
  const tree = JSON.stringify(screen.toJSON());
  const at = (text: string) => tree.indexOf(text);
  expect(at('Next: Vises')).toBeGreaterThan(-1);
  expect(at('Next: Vises')).toBeLessThan(at('More from Workbench'));
  expect(at('More from Workbench')).toBeGreaterThan(-1);
}, 30000);

test('focus in a video’s header scrolls the whole header into view, and focus in its tiles does not', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  await screen.findByLabelText('Next: Vises', {}, wait);
  expect(screen.getByLabelText('Resume').props.hasTVPreferredFocus).toBe(true);
  const scrollTo = ScrollView.prototype.scrollTo as jest.Mock;
  scrollTo.mockClear();
  fireEvent(screen.getByLabelText('Workbench'), 'focus');
  expect(scrollTo).toHaveBeenCalledWith({y: 0, animated: true});
  scrollTo.mockClear();
  fireEvent(screen.getByLabelText('Next: Vises'), 'focus');
  expect(scrollTo).not.toHaveBeenCalled();
}, 30000);

test('marking a video watched shows at once in its button', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  fireEvent.press(await screen.findByLabelText('Mark as watched', {}, wait));
  expect(await screen.findByLabelText('Mark as unwatched', {}, wait)).toBeTruthy();
}, 30000);

test('a video of a channel the profile may not open is not available', async () => {
  await draw(<VideoScreen params={{id: uid(99)}} />);
  expect(await screen.findByText('Not available', {}, wait)).toBeTruthy();
}, 30000);

test('Play/Pause on a video tile plays the video where Select opens it', async () => {
  await draw(<YouTubeScreen />);
  expect(await screen.findByLabelText('Hush', {}, wait)).toBeTruthy();
  await playKey('Hush');
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toMatchObject({name: 'player', params: {id: uid(24)}});
}, 30000);

// As the channel's Play: its video in progress resumed, else its newest from the start.
test('Play/Pause on a channel tile plays as its Play does where Select opens it', async () => {
  await draw(<YouTubeScreen />);
  await screen.findByLabelText('Hush', {}, wait);
  fireEvent.press(screen.getByLabelText('Channels'));
  await screen.findByLabelText('Workbench', {}, wait);
  await playKey('Workbench');
  await waitFor(() => expect(pushed()).toHaveLength(1));
  await playKey('Quiet');
  await waitFor(() => expect(pushed()).toHaveLength(2));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(22)}},
    {name: 'player', params: {id: uid(24), startMs: '0'}},
  ]);
}, 30000);

/** Favorite pressed shows its star, and read is not called; a library change after, it is. */
async function starredAlone(read: jest.SpyInstance, replica: Replica) {
  try {
    await act(async () => fireEvent.press(screen.getByLabelText('Favorite')));
    expect(await screen.findByLabelText('Unfavorite', {}, wait)).toBeTruthy();
    await act(() => new Promise((r) => setTimeout(r, 600)));
    expect(read).not.toHaveBeenCalled();
    await act(() => poke(replica, async () => {}, ['item', uid(21)]));
    await waitFor(() => expect(read).toHaveBeenCalled(), wait);
  } finally {
    read.mockRestore();
  }
}

test('a star on a channel redraws its star alone, not the channel and its videos', async () => {
  const {replica} = await draw(<ChannelScreen params={{id: uid(11)}} />);
  await screen.findByLabelText('Favorite', {}, wait);
  const read = jest.spyOn(YouTubeModel.prototype, 'channel');
  await starredAlone(read, replica);
}, 30000);

test('a star on a video redraws its star alone, not the video and its neighbors', async () => {
  const {replica} = await draw(<VideoScreen params={{id: uid(22)}} />);
  await screen.findByLabelText('Favorite', {}, wait);
  const read = jest.spyOn(YouTubeModel.prototype, 'video');
  await starredAlone(read, replica);
}, 30000);

test('a star made elsewhere reads nothing on the tab, which shows no stars', async () => {
  const {replica} = await draw(<YouTubeScreen />);
  await screen.findByLabelText('Hush', {}, wait);
  const read = jest.spyOn(YouTubeModel.prototype, 'videos');
  try {
    await act(() =>
      poke(replica, (db) => db.run(`INSERT INTO favorite VALUES (${sqlId(1)}, ${sqlId(24)}, 0)`), [
        'favorite',
        uid(1),
        uid(24),
      ]),
    );
    await act(() => new Promise((r) => setTimeout(r, 600)));
    expect(read).not.toHaveBeenCalled();
    await act(() => poke(replica, async () => {}, ['item', uid(21)]));
    await waitFor(() => expect(read).toHaveBeenCalled(), wait);
  } finally {
    read.mockRestore();
  }
}, 30000);
