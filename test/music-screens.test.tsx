// The music screens over a replica holding Beta Band's Zed (two discs), Abe and
// the Alpha's Moon, played through a fake output against a fake server.
import {act, configure, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {FlatList} from 'react-native';
import type {AppModel} from '../src/app/model';
import {MusicPlayer} from '../src/app/music-player';
import {ActionQueue} from '../src/sync/queue';
import {RemoteKeys} from '../src/ui/focus';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav, useStack} from '../src/ui/nav';
import {Album, Artist, Music, NowPlaying} from '../src/ui/screens/music';
import {Playlist, PlaylistTiles} from '../src/ui/screens/lists';
import {Search} from '../src/ui/screens/library';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';
import {MusicPlayerContext} from '../src/ui/screens/music/context';
import {NowPlayingChip} from '../src/ui/screens/music/parts';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import type {Db} from '../src/sync/db';
import {FakeAudio, ids, musicReplica} from './music-support';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
import {caption} from '@rabbit-ears/core/stations';

// Each Art drawn, by size: Now playing's is 500.
const mockArt: number[] = [];
jest.mock('../src/ui/screens/music/parts', () => {
  const actual = jest.requireActual('../src/ui/screens/music/parts');
  return {
    ...actual,
    Art: (p: {size: number}) => {
      mockArt.push(p.size);
      return actual.Art(p);
    },
  };
});

jest.setTimeout(60000);
// A cold transform cache spends most of the first render on React Native.
configure({asyncUtilTimeout: 15000});

let fixture: Fixture;
let server: FakeServer;
let audio: FakeAudio;
let player: MusicPlayer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
  audio = new FakeAudio();
  let n = 0;
  server.on('POST /playback/sessions', (_, body) => ({
    status: 201,
    body: {
      sessionId: uid(900 + ++n),
      streamUrl: `/stream/${(body as {itemId: string}).itemId}`,
      positionMs: 0,
    },
  }));
  for (let i = 1; i < 30; i++) {
    server.on(`DELETE /playback/sessions/${uid(900 + i)}`, () => ({status: 204}));
    server.on(`PUT /playback/sessions/${uid(900 + i)}/position`, () => ({status: 204}));
  }
  player = new MusicPlayer({
    api: server.api(),
    profileId: ids.me,
    output: audio,
    snapshot: async () => ({} as never),
    base: BASE,
    random: () => 0,
  });
});
afterEach(async () => {
  await player.stop();
  await fixture.remove();
});

const SCREENS: Record<string, React.ComponentType<{params: Record<string, string>}>> = {
  album: Album,
  artist: Artist,
  'now-playing': NowPlaying,
  playlist: Playlist,
  playlists: () => <PlaylistTiles kind="music" />,
  search: Search,
};

/**
 * The top pushed screen over Music, as the shell shows them, with the shell's Now playing chip:
 * the Bar's over a tab, the mini player's above a pushed screen but Now playing.
 */
function Stack({open}: {open?: {name: string; params?: Record<string, string>}}) {
  const nav = useNav();
  const stack = useStack();
  const opened = React.useRef(false);
  React.useEffect(() => {
    if (open && !opened.current) {
      opened.current = true;
      nav.push(open);
    }
  });
  const top = stack[stack.length - 1];
  const Screen = top && SCREENS[top.name];
  return (
    <>
      {top?.name === 'now-playing' ? null : <NowPlayingChip />}
      {Screen ? <Screen params={top.params ?? {}} /> : <Music />}
    </>
  );
}

async function show(
  open?: {name: string; params?: Record<string, string>},
  more?: (db: Db) => Promise<unknown>,
) {
  const replica = await musicReplica(fixture);
  replica.profile = ids.me;
  if (more) await poke(replica, more);
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: ids.me, kind: 'adult'},
    session: {replica, queue},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <MusicPlayerContext.Provider value={player}>
        <NavProvider>
          <RemoteKeys />
          <Stack open={open} />
        </NavProvider>
      </MusicPlayerContext.Provider>
    </ModelContext.Provider>,
  );
  return replica;
}

const press = (label: string) => fireEvent.press(screen.getByLabelText(label));
const sentIds = () =>
  server.sent
    .filter((s) => s.path === '/playback/sessions')
    .map((s) => (s.body as {itemId: string}).itemId);

// As on Apple TV, Albums opens on Recently added, newest first.
test('Albums lists the albums, a sort reorders them and an album opens', async () => {
  await show();
  expect(await screen.findByLabelText('Abe, Beta Band')).toBeTruthy();
  expect(screen.getByText('3 albums')).toBeTruthy();
  const order = () =>
    screen.getAllByLabelText(/, (Beta Band|The Alpha)$/).map((n) => n.props.accessibilityLabel);
  expect(order()).toEqual(['Zed, Beta Band', 'Moon, The Alpha', 'Abe, Beta Band']);
  // A tab's list never takes focus from the tab bar as the tab shows.
  expect(screen.getByLabelText('Abe, Beta Band').props.hasTVPreferredFocus).toBe(false);
  press('Sort: Recently added');
  await waitFor(() =>
    expect(order()).toEqual(['Abe, Beta Band', 'Moon, The Alpha', 'Zed, Beta Band']),
  );
  press('Sort: Title');
  await waitFor(() =>
    expect(order()).toEqual(['Moon, The Alpha', 'Abe, Beta Band', 'Zed, Beta Band']),
  );
  press('Order: Normal');
  await waitFor(() =>
    expect(order()).toEqual(['Zed, Beta Band', 'Abe, Beta Band', 'Moon, The Alpha']),
  );
  fireEvent.press(screen.getByLabelText('Moon, The Alpha'));
  expect(await screen.findByText('Disc', {exact: false}).catch(() => null)).toBeNull();
  expect(await screen.findByText('Solo')).toBeTruthy();
});

test('another sort starts in its normal order, as on tvOS', async () => {
  await show();
  await screen.findByLabelText('Abe, Beta Band');
  press('Order: Normal');
  await screen.findByLabelText('Order: Reversed');
  fireEvent.press(screen.getByLabelText(/^Sort: /));
  expect(await screen.findByLabelText('Order: Normal')).toBeTruthy();
});

// As on Apple TV, each list keeps its own order; Artists, which has none, stays A to Z.
test('a reversed Albums leaves Artists in its order and keeps its own', async () => {
  await show();
  await screen.findByLabelText('Abe, Beta Band');
  press('Order: Normal');
  await screen.findByLabelText('Order: Reversed');
  press('Artists');
  await screen.findByLabelText('Beta Band');
  expect(
    screen.getAllByLabelText(/^(Beta Band|The Alpha)$/).map((n) => n.props.accessibilityLabel),
  ).toEqual(['The Alpha', 'Beta Band']);
  press('Albums');
  expect(await screen.findByLabelText('Order: Reversed')).toBeTruthy();
});

// A new list starts at the top, as the Library's does: the list is drawn anew, not scrolled.
test('a sort or a filter draws the grid and the Songs list anew', async () => {
  await show();
  await screen.findByLabelText('Abe, Beta Band');
  const list = () => screen.UNSAFE_getByType(FlatList).instance;
  let was = list();
  press('Sort: Recently added');
  await waitFor(() =>
    expect(screen.getAllByLabelText(/, Beta Band$/)[0].props.accessibilityLabel).toBe(
      'Abe, Beta Band',
    ),
  );
  expect(list() === was).toBe(false);
  press('Songs');
  await screen.findByLabelText('Two, Beta Band');
  was = list();
  press('Order: Normal');
  await screen.findByLabelText('Order: Reversed');
  await waitFor(() => expect(list() === was).toBe(false));
  was = list();
  press('Genre: All');
  await screen.findByLabelText('Genre: Rock');
  await waitFor(() => expect(list() === was).toBe(false));
});

test('Albums read on a page at a time as the grid nears its end, counting the whole', async () => {
  // 250 more of Beta Band's, Zz 000 to Zz 249, each added before the last and before Abe, Moon and Zed.
  await show(undefined, (db) =>
    db.run(
      'WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 249) ' +
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at) ' +
        `SELECT unhex(printf('00000000000070008000%012X', 1000 + i)), ${sqlId(100)}, ` +
        `${sqlId(20)}, 'album', printf('Zz %03d', i), 999 - i FROM n`,
    ),
  );
  expect(await screen.findByText('253 albums')).toBeTruthy();
  const grid = () => screen.UNSAFE_getByType(FlatList);
  expect(grid().props.data).toHaveLength(200);
  await act(async () => grid().props.onEndReached());
  await waitFor(() => expect(grid().props.data).toHaveLength(253));
  expect(grid().props.data[252].title).toBe('Zz 249');
  expect(screen.getByText('253 albums')).toBeTruthy();
});

// As on Apple TV, a count read with the first page is exact: no "+" while more pages are unread.
test('Songs count the whole before reading on', async () => {
  // 250 more on Zed, after the five songs.
  await show(undefined, (db) =>
    db.run(
      'WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 249) ' +
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at) ' +
        `SELECT unhex(printf('00000000000070008000%012X', 2000 + i)), ${sqlId(100)}, ` +
        `${sqlId(30)}, 'song', printf('Zz %03d', i), 0 FROM n`,
    ),
  );
  await screen.findByLabelText('Abe, Beta Band');
  press('Songs');
  expect(await screen.findByText('255 songs')).toBeTruthy();
  expect(screen.UNSAFE_getByType(FlatList).props.data).toHaveLength(200);
});

// As on Apple TV, the queue is the whole list: the pages not yet read are read first.
test('a Songs row plays on through the whole list, read to its end', async () => {
  // 250 more on Zed, titled after the five songs.
  await show(undefined, (db) =>
    db.run(
      'WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 249) ' +
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at) ' +
        `SELECT unhex(printf('00000000000070008000%012X', 2000 + i)), ${sqlId(100)}, ` +
        `${sqlId(30)}, 'song', printf('Zz %03d', i), 0 FROM n`,
    ),
  );
  await screen.findByLabelText('Abe, Beta Band');
  press('Songs');
  fireEvent.press(await screen.findByLabelText('Two, Beta Band'));
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(sentIds()).toEqual([ids.two]);
  expect(player.state.upNext.length).toBe(250);
  expect(player.state.upNext[249].title).toBe('Zz 249');
  // The list shows what was read.
  expect(screen.UNSAFE_getByType(FlatList).props.data).toHaveLength(255);
});

test('Genre and Starred narrow the list and say how many of the whole', async () => {
  await show();
  await screen.findByLabelText('Abe, Beta Band');
  press('Genre: All');
  expect(await screen.findByText('1 of 3 albums')).toBeTruthy();
  expect(screen.queryByLabelText('Abe, Beta Band')).toBeNull();
  press('Genre: Rock');
  press('All');
  expect(await screen.findByText('Nothing matches.')).toBeTruthy();
});

// The genres are read again as the library changes; the one picked stays picked by its id.
test('Genre lists a genre the library gains, keeps its pick and drops one it loses', async () => {
  const replica = await show();
  await screen.findByLabelText('Abe, Beta Band');
  press('Genre: All');
  expect(await screen.findByText('1 of 3 albums')).toBeTruthy();
  // Ambient, which sorts before Rock, and Rock too, on Abe, as the server syncs them.
  await poke(
    replica,
    async (db) => {
      await db.run(`INSERT INTO genre VALUES (${sqlId(61)}, 'Ambient', NULL)`);
      for (const t of ['item_genre', 'shown_genre'])
        await db.run(
          `INSERT INTO ${t}(item_id, genre_id) VALUES (${sqlId(31)}, ${sqlId(61)}), ` +
            `(${sqlId(31)}, ${sqlId(60)})`,
        );
    },
    ['genre', uid(61)],
  );
  expect(await screen.findByText('2 of 3 albums')).toBeTruthy();
  press('Genre: Rock');
  press('Genre: All');
  expect(await screen.findByLabelText('Genre: Ambient')).toBeTruthy();
  expect(await screen.findByText('1 of 3 albums')).toBeTruthy();
  await poke(
    replica,
    async (db) => {
      for (const t of ['item_genre', 'shown_genre'])
        await db.run(`DELETE FROM ${t} WHERE genre_id = ${sqlId(61)}`);
    },
    ['genre', uid(61)],
  );
  expect(await screen.findByLabelText('Genre: All')).toBeTruthy();
  expect(await screen.findByText('3 albums')).toBeTruthy();
});

test('Artists list each with its albums, and Songs play from the one pressed', async () => {
  await show();
  await screen.findByLabelText('Abe, Beta Band');
  press('Artists');
  expect(await screen.findByLabelText('Beta Band')).toBeTruthy();
  expect(screen.getByText('2 albums')).toBeTruthy();
  press('Songs');
  fireEvent.press(await screen.findByLabelText('Two, Beta Band'));
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(sentIds()).toEqual([ids.two]);
  expect(player.state.from).toBe('Songs');
  // Songs sort by title: Disc Two Opener, One, Rude, Solo, Two.
  expect(player.state.upNext).toHaveLength(0);
});

test('an album shows its discs, plays from the top, from a song, and stars', async () => {
  await show({name: 'album', params: {id: ids.zed}});
  expect(await screen.findByText('Disc 1')).toBeTruthy();
  expect(takeMarkers()).toContain(`album ${ids.zed}`);
  expect(screen.getByText('Disc 2')).toBeTruthy();
  expect(screen.getByText('2001 · 3 songs · 4m')).toBeTruthy();
  press('Play');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(sentIds()).toEqual([ids.one]);
  expect(player.state.upNext.map((s) => s.title)).toEqual(['Two', 'Disc Two Opener']);
  fireEvent.press(screen.getByLabelText('Two, Beta Band'));
  await waitFor(() => expect(sentIds()).toEqual([ids.one, ids.two]));
  press('Star album');
  expect(await screen.findByLabelText('Starred album')).toBeTruthy();
});

test('a song’s More goes to its artist', async () => {
  await show({name: 'album', params: {id: ids.moon}});
  await screen.findByText('Solo');
  press('More');
  press('Go to artist');
  expect(await screen.findByText('2 albums · 5 songs')).toBeTruthy();
});

test('an artist shows Popular and its albums newest first and plays every song', async () => {
  await show({name: 'artist', params: {id: ids.beta}});
  expect(await screen.findByText('Popular')).toBeTruthy();
  expect(screen.getByText('Albums')).toBeTruthy();
  expect(screen.getByLabelText('Two, Beta Band')).toBeTruthy();
  press('Play');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  // Album by album, oldest first, each in its disc and track order.
  expect(player.state.from).toBe('Beta Band');
  expect(sentIds()).toEqual([ids.rude]);
  expect(player.state.upNext.map((x) => x.title)).toEqual([
    'One',
    'Two',
    'Disc Two Opener',
    'Solo',
  ]);
});

/** Avery's music playlist Mix: Two (41), then Solo (43). */
const mix = async (db: Db) => {
  await db.run(
    'INSERT INTO playlist(id, account_id, owner_id, name, kind, station_owned, created_at, modified_at) ' +
      `VALUES (${sqlId(50)}, ${sqlId(1)}, ${sqlId(1)}, 'Mix', 'music', 0, 0, 0)`,
  );
  for (const [n, song, rank] of [
    [60, 41, 'a'],
    [61, 43, 'b'],
  ] as const)
    await db.run(
      'INSERT INTO playlist_entry(id, playlist_id, item_id, rank, added_at, created_at, modified_at) ' +
        `VALUES (${sqlId(n)}, ${sqlId(50)}, ${sqlId(song)}, ?, 0, 0, 0)`,
      [rank],
    );
};

const chipOnce = async (song: string) =>
  expect(await screen.findAllByLabelText(`Now playing: ${song}, Beta Band`)).toHaveLength(1);

// As on Apple TV, only the shell draws the chip; the screens under it draw none of their own.
test('the Now playing chip shows once on Music and on a music playlist', async () => {
  await show(undefined, mix);
  await screen.findByLabelText('Abe, Beta Band');
  press('Songs');
  fireEvent.press(await screen.findByLabelText('Two, Beta Band'));
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  await chipOnce('Two');
  press('Playlists');
  fireEvent.press(await screen.findByLabelText('Mix', {}, {timeout: 10000}));
  await screen.findByLabelText('Shuffle');
  await chipOnce('Two');
});

test('the Now playing chip shows once on an album and an artist', async () => {
  await show({name: 'album', params: {id: ids.zed}});
  await screen.findByText('Disc 1');
  press('Play');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  await chipOnce('One');
  press('Beta Band');
  await screen.findByText('Popular');
  await chipOnce('One');
});

test('a page for something not heard says so', async () => {
  await show({name: 'album', params: {id: ids.beta}});
  expect(await screen.findByText('Not available')).toBeTruthy();
});

test('Now playing follows the song, pauses, jumps, removes and stops', async () => {
  await show({name: 'album', params: {id: ids.zed}});
  await screen.findByText('Disc 1');
  press('Play');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  act(() => audio.emit({kind: 'playing', positionMs: 30000, durationMs: 60000}));
  const chip = await screen.findByLabelText('Now playing: One, Beta Band');
  expect(takeMarkers()).toContain(`music ${ids.one}`);
  fireEvent.press(chip);
  expect(await screen.findByText('Playing from Zed')).toBeTruthy();
  expect(takeMarkers()).toContain(`now-playing ${ids.one}`);
  // The position, and Disc Two Opener's length in Up next.
  expect(screen.getAllByText('0:30')).toHaveLength(2);
  expect(screen.getByText('-0:30')).toBeTruthy();
  press('Pause');
  await waitFor(() => expect(audio.calls).toContain('pause'));
  expect(await screen.findByLabelText('Play')).toBeTruthy();
  press('Shuffle: Off');
  expect(await screen.findByLabelText('Shuffle: On')).toBeTruthy();
  press('Repeat: Off');
  expect(await screen.findByLabelText('Repeat: All')).toBeTruthy();
  press('Star');
  expect(await screen.findByLabelText('Starred')).toBeTruthy();
  expect(screen.getByText('Up next')).toBeTruthy();
  expect(screen.getByLabelText('Clear')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Remove Disc Two Opener from Up next'));
  await waitFor(() => expect(player.state.upNext).toHaveLength(1));
  fireEvent.press(screen.getByLabelText('Two'));
  await waitFor(() => expect(player.state.song?.title).toBe('Two'));
  press('Stop');
  // Back to the album it was opened over.
  expect(await screen.findByText('Disc 1')).toBeTruthy();
  expect(player.state.song).toBeUndefined();
});

// The output tells the position twice a second; the page around the times must not draw again.
test('the position ticking draws Now playing’s times again and not the page', async () => {
  await show({name: 'album', params: {id: ids.zed}});
  await screen.findByText('Disc 1');
  press('Play');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  act(() => audio.emit({kind: 'playing', positionMs: 30000, durationMs: 60000}));
  fireEvent.press(await screen.findByLabelText('Now playing: One, Beta Band'));
  expect(await screen.findByText('Playing from Zed')).toBeTruthy();
  mockArt.length = 0;
  act(() => audio.emit({kind: 'playing', positionMs: 31000, durationMs: 60000}));
  expect(screen.getByText('0:31')).toBeTruthy();
  expect(screen.getByText('-0:29')).toBeTruthy();
  expect(screen.getByTestId('progress').props.style).toContainEqual(
    expect.objectContaining({width: `${(31 / 60) * 100}%`}),
  );
  expect(mockArt).toEqual([]);
});

// As on Apple TV: the station's songs to come, which it orders and none skips, and off the air
// its name and when it is back.
test('a station’s Now playing lists its songs to come, read only, and stays off the air', async () => {
  const station = uid(80);
  const at = (n: number) => `2026-01-01T00:0${n}:00Z`;
  const program = (n: number, title: string, from: number) => ({
    itemId: uid(n),
    editionId: uid(300 + n),
    kind: 'song',
    startsAt: at(from),
    endsAt: at(from + 1),
    durationMs: 60000,
    song: {id: uid(n), title, artistName: 'Beta Band', albumTitle: 'Zed', durationMs: 60000},
  });
  const off = {status: 'off_schedule', next: program(41, 'Two', 9), upNext: []};
  server.queue(
    `POST /stations/${station}/playback`,
    {
      status: 201,
      body: {
        stream: {sessionId: uid(920), streamUrl: '/live/1.m3u8', streamKind: 'hls', positionMs: 0},
        onAir: {
          status: 'on_air',
          positionMs: 0,
          now: program(40, 'One', 0),
          upNext: [program(41, 'Two', 1), program(43, 'Solo', 2)],
        },
      },
    },
    {status: 409, body: {code: 'off_air', message: 'Off'}},
  );
  server.on(`GET /stations/${station}`, () => ({
    body: {name: 'Late Songs', kind: 'music', onAir: off},
  }));
  server.on(`DELETE /playback/sessions/${uid(920)}`, () => ({status: 204}));
  await show({name: 'now-playing'});
  await act(() => player.tune(station, 'Late Songs'));
  expect(await screen.findByText('One')).toBeTruthy();
  expect(screen.getByText('Two')).toBeTruthy();
  expect(screen.getByText('Solo')).toBeTruthy();
  expect(screen.queryByLabelText('Clear')).toBeNull();
  expect(screen.queryByLabelText('Two')).toBeNull();
  expect(screen.queryByLabelText(/^Remove /)).toBeNull();
  await act(async () => audio.emit({kind: 'ended'}));
  expect(await screen.findByText('Late Songs')).toBeTruthy();
  expect(screen.getByText(caption({kind: 'music', onAir: off as never})[0])).toBeTruthy();
  expect(screen.getByLabelText('Stop')).toBeTruthy();
  expect(screen.queryByText('One')).toBeNull();
  press('Stop');
  expect(await screen.findByText('Albums')).toBeTruthy();
});

test('with nothing playing, Now playing says so', async () => {
  await show({name: 'now-playing'});
  expect(await screen.findByText('Nothing is playing')).toBeTruthy();
});

/** Play/Pause with the control labeled `label` focused, as the remote sends it. */
const playKey = async (label: string) => {
  fireEvent(screen.getByLabelText(label), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
  fireEvent(screen.getByLabelText(label), 'blur');
};

// Each plays as its tile menu's Play does on the other TV clients; Select keeps opening it.
test('Play/Pause on an album tile plays the album from its top', async () => {
  await show();
  await screen.findByLabelText('Zed, Beta Band');
  await playKey('Zed, Beta Band');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(sentIds()).toEqual([ids.one]);
  expect(player.state.from).toBe('Zed');
  expect(player.state.upNext.map((x) => x.title)).toEqual(['Two', 'Disc Two Opener']);
});

test('Play/Pause on an artist tile plays every song of the artist', async () => {
  await show();
  await screen.findByLabelText('Abe, Beta Band');
  press('Artists');
  await screen.findByLabelText('Beta Band');
  await playKey('Beta Band');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(player.state.from).toBe('Beta Band');
  expect(sentIds()).toEqual([ids.rude]);
  expect(player.state.upNext.map((x) => x.title)).toEqual([
    'One',
    'Two',
    'Disc Two Opener',
    'Solo',
  ]);
});

// A song has no page, so Play/Pause does what Select does: that song, then on through its album.
test('Play/Pause on a song row plays on through its album from it, as Select does', async () => {
  await show({name: 'album', params: {id: ids.zed}});
  await screen.findByText('Disc 1');
  await playKey('Two, Beta Band');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(sentIds()).toEqual([ids.two]);
  expect(player.state.from).toBe('Zed');
  expect(player.state.upNext.map((x) => x.title)).toEqual(['Disc Two Opener']);
});

test('Play/Pause on a music playlist tile plays the playlist from its top', async () => {
  await show({name: 'playlists'}, mix);
  await screen.findByLabelText('Mix', {}, {timeout: 10000});
  await playKey('Mix');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(sentIds()).toEqual([ids.two]);
  expect(player.state.from).toBe('Mix');
  expect(player.state.upNext.map((x) => x.title)).toEqual(['Solo']);
});

test('Play/Pause on a search hit plays its song alone, or its album or artist', async () => {
  const found = {
    movies: [],
    shows: [],
    episodes: [],
    people: [],
    channels: [],
    videos: [],
    artists: [{id: ids.beta, name: 'Beta Band', albumCount: 2}],
    albums: [{id: ids.zed, title: 'Zed', artistName: 'Beta Band'}],
    songs: [
      {id: ids.two, title: 'Two', artistName: 'Beta Band', albumTitle: 'Zed', albumId: ids.zed},
    ],
  };
  server.queue('GET /search', {body: found});
  await show({name: 'search'});
  fireEvent.changeText(await screen.findByTestId('search-field'), 'be');
  await screen.findByText('Songs');
  await playKey('Two, Beta Band · Zed');
  await waitFor(() => expect(audio.loaded).toHaveLength(1));
  expect(sentIds()).toEqual([ids.two]);
  expect(player.state.from).toBe('Search');
  expect(player.state.upNext).toHaveLength(0);
  await playKey('Zed');
  await waitFor(() => expect(player.state.from).toBe('Zed'));
  await waitFor(() =>
    expect(player.state.upNext.map((x) => x.title)).toEqual(['Two', 'Disc Two Opener']),
  );
  await playKey('Beta Band');
  await waitFor(() => expect(player.state.upNext.length).toBe(4));
  expect(player.state.from).toBe('Beta Band');
});
