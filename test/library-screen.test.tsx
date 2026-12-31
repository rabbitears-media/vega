// The Movies tab drawn for Ada (101), an adult of household 7, whose replica
// is the server's seeded fixture: nine movies, G Movie (1) the only one in a genre.
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react-native';
import React, {Profiler} from 'react';
import {Text} from 'react-native';
import {forgetLibraryMemory} from '../src/app/library';
import type {AppModel} from '../src/app/model';
import type {Replica} from '../src/sync/replica';
import {ModelContext} from '../src/ui/model-context';
import {RemoteKeys} from '../src/ui/focus';
import {NavProvider, useStack} from '../src/ui/nav';
import {Library} from '../src/ui/screens/library';
import {BASE} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {Visibility, shown} from './support/shown';
import {trappingRow} from './support/focus';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';

jest.setTimeout(60000);

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
  forgetLibraryMemory();
});
afterEach(() => fixture.remove());

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
}

const draw = (replica: Replica, kind = 'movies', profileKind = 'adult') => {
  const model = {
    base: BASE,
    profile: {id: uid(0x65), kind: profileKind},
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
      <NavProvider>
        <RemoteKeys />
        <Library params={{kind}} />
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
};

const names = () =>
  screen
    .getAllByRole('button')
    .map((b) => String(b.props.accessibilityLabel))
    .filter(
      (n) =>
        !/^(Filter|Sort):|^(Genre|For)(:|$)|^(Unwatched|Clear)$|^(Movies|Shows|Collections|Playlists|Stations)$/.test(
          n,
        ),
    );

const menu = () => within(screen.getByTestId('library-menu'));

const seeded = () => fixture.v1(undefined, true);

/** Play/Pause with the control labeled `label` focused, as the remote sends it. */
const playKey = async (label: string) => {
  fireEvent(screen.getByLabelText(label), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
  fireEvent(screen.getByLabelText(label), 'blur');
};

test('the tab lists the titles under their count, and a press opens one', async () => {
  draw(await seeded());
  expect(await screen.findByText('9 movies', {}, {timeout: 20000})).toBeTruthy();
  expect(screen.getByLabelText('PG Movie')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('PG Movie'));
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([
    {name: 'detail', params: {id: uid(2)}},
  ]);
});

test('Filter narrows the list and the count, and Clear all brings it back', async () => {
  draw(await seeded());
  await screen.findByText('9 movies', {}, {timeout: 20000});
  fireEvent.press(screen.getByTestId('library-filter'));
  for (const label of ['Unwatched', 'Favorites', 'For', 'Genre'])
    expect(menu().getByText(label)).toBeTruthy();
  expect(menu().queryByText('In progress')).toBeNull();
  expect(menu().queryByText('Clear all')).toBeNull();
  fireEvent.press(menu().getByLabelText('Genre'));
  for (const label of ['Any genre', 'Drama']) expect(menu().getByText(label)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Drama'));
  expect(await screen.findByText('1 of 9 movies')).toBeTruthy();
  expect(names()).toEqual(['G Movie']);
  expect(screen.getByLabelText('Filter: Drama')).toBeTruthy();
  expect(screen.getByLabelText('Genre: Drama')).toBeTruthy();
  fireEvent.press(screen.getByTestId('library-filter'));
  fireEvent.press(screen.getByLabelText('Favorites'));
  expect(await screen.findByText('No movies match.')).toBeTruthy();
  fireEvent.press(screen.getByTestId('library-filter'));
  fireEvent.press(screen.getByLabelText('Clear all'));
  expect(await screen.findByText('9 movies')).toBeTruthy();
});

test('Unwatched and Genre are tags on the controls line, and Clear turns them off', async () => {
  draw(await seeded());
  await screen.findByText('9 movies', {}, {timeout: 20000});
  expect(screen.queryByLabelText('Clear')).toBeNull();
  fireEvent.press(screen.getByTestId('library-unwatched'));
  await waitFor(() => expect(screen.getByLabelText('Clear')).toBeTruthy());
  expect(screen.getByLabelText('Filter: Unwatched')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Genre'));
  fireEvent.press(menu().getByLabelText('Drama'));
  await waitFor(() => expect(screen.getByLabelText('Filter: Unwatched · Drama')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Clear'));
  expect(await screen.findByText('9 movies')).toBeTruthy();
  expect(screen.queryByLabelText('Clear')).toBeNull();
});

test('Sort reorders the list, and Reverse order turns it round', async () => {
  draw(await seeded());
  await screen.findByText('9 movies', {}, {timeout: 20000});
  fireEvent.press(screen.getByTestId('library-sort'));
  fireEvent.press(screen.getByLabelText('Title'));
  await waitFor(() => expect(screen.getByLabelText('Sort: Title')).toBeTruthy());
  expect(names().slice(0, 3)).toEqual(['G Movie', 'G Not Kids', 'NC-17 Movie']);
  fireEvent.press(screen.getByTestId('library-sort'));
  fireEvent.press(screen.getByLabelText('Reverse order'));
  await waitFor(() => expect(names()[0]).toBe('Unrated Kids'));
});

test('before the first snapshot it says so', async () => {
  draw(await fixture.open());
  expect(await screen.findByText('Getting your library…', {}, {timeout: 20000})).toBeTruthy();
});

test('TV lists shows, and For is offered to an adult alone', async () => {
  const replica = await seeded();
  const adult = draw(replica, 'tv');
  expect(await screen.findByText('5 shows', {}, {timeout: 20000})).toBeTruthy();
  expect(screen.getByLabelText('For')).toBeTruthy();
  fireEvent.press(screen.getByTestId('library-filter'));
  expect(menu().getByText('For')).toBeTruthy();
  adult.unmount();
  draw(replica, 'tv', 'kid');
  expect(await screen.findByText('5 shows', {}, {timeout: 20000})).toBeTruthy();
  fireEvent.press(screen.getByTestId('library-filter'));
  expect(screen.getByLabelText('Favorites')).toBeTruthy();
  expect(screen.queryByLabelText('In progress')).toBeNull();
  expect(screen.queryByLabelText('For')).toBeNull();
  expect(menu().queryByText('For')).toBeNull();
});

test('Movies offers Collections after its own view, as Apple TV does, and a collection opens', async () => {
  draw(await seeded());
  await screen.findByText('9 movies', {}, {timeout: 20000});
  const views = screen
    .getAllByRole('button')
    .map((b) => String(b.props.accessibilityLabel))
    .filter((n) => /^(Movies|Collections|Playlists|Stations)$/.test(n));
  expect(views).toEqual(['Movies', 'Collections', 'Playlists', 'Stations']);
  fireEvent.press(screen.getByLabelText('Collections'));
  expect(await screen.findByLabelText('Lent', {}, {timeout: 20000})).toBeTruthy();
  expect(screen.getByText('2 movies')).toBeTruthy();
  expect(screen.getByText('3 movies')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Picks'));
  expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([
    {name: 'collection', params: {id: uid(0x191)}},
  ]);
});

test.each(['adult', 'kid'])(
  'a playlists change leaving the views offered as they were draws nothing again (%s)',
  async (profileKind) => {
    const replica = await seeded();
    const model = {
      base: BASE,
      profile: {id: uid(0x65), kind: profileKind},
      session: {replica},
      image: (p?: string) => imageSource(BASE, 'token', p),
      url: (p?: string) => serverUrl(BASE, p),
      subscribe: () => () => {},
      fail: (_: string, e: unknown) => {
        throw e;
      },
    } as unknown as AppModel;
    let draws = 0;
    render(
      <ModelContext.Provider value={model}>
        <NavProvider>
          <Profiler id="library" onRender={() => draws++}>
            <Library params={{kind: 'movies'}} />
          </Profiler>
        </NavProvider>
      </ModelContext.Provider>,
    );
    await waitFor(() => expect(screen.getByTestId('library-caption').props.children).not.toBe(''), {
      timeout: 20000,
    });
    await act(() => new Promise((r) => setTimeout(r, 800)));
    draws = 0;
    await act(() => poke(replica, async () => 0, ['playlist', uid(1)]));
    await act(() => new Promise((r) => setTimeout(r, 800)));
    expect(draws).toBe(0);
  },
);

test('TV has no Collections view', async () => {
  draw(await seeded(), 'tv');
  await screen.findByText('5 shows', {}, {timeout: 20000});
  expect(screen.queryByLabelText('Collections')).toBeNull();
});

test('the views and the Filter and Sort chips are rows whose ends hold focus', async () => {
  draw(await seeded());
  await screen.findByText('9 movies', {}, {timeout: 20000});
  const views = trappingRow(screen.getByLabelText('Movies'));
  expect(views).toBeDefined();
  expect(trappingRow(screen.getByLabelText('Stations'))).toBe(views);
  const chips = trappingRow(screen.getByTestId('library-filter'));
  expect(chips).toBeDefined();
  expect(chips).not.toBe(views);
  expect(trappingRow(screen.getByTestId('library-sort'))).toBe(chips);
});

// As the title's menu's Play on the other clients; Select keeps opening it.
test('Play/Pause on a grid tile plays the title from the start when it has no progress', async () => {
  draw(await seeded());
  expect(await screen.findByText('9 movies', {}, {timeout: 20000})).toBeTruthy();
  await playKey('PG Movie');
  await waitFor(() =>
    expect(JSON.parse(screen.getByTestId('pushed').props.children)).toEqual([
      {name: 'player', params: {id: uid(2), startMs: '0'}},
    ]),
  );
});

test('a replaced profile object, the same profile, loads the library once', async () => {
  const replica = await seeded();
  const listeners = new Set<() => void>();
  const model = {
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
        <Library params={{kind: 'movies'}} />
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('9 movies', {}, {timeout: 20000})).toBeTruthy();
  const reads = jest.spyOn(replica, 'read');
  model.profile = {...model.profile!};
  act(() => listeners.forEach((l) => l()));
  await act(() => new Promise((r) => setTimeout(r, 300)));
  expect(reads).not.toHaveBeenCalled();
  expect(screen.getByText('9 movies')).toBeTruthy();
  model.profile = {id: uid(0x66), kind: 'adult'} as typeof model.profile;
  act(() => listeners.forEach((l) => l()));
  await waitFor(() => expect(reads).toHaveBeenCalled(), {timeout: 20000});
});

test('the tab hidden reads nothing as the library changes, and once when shown', async () => {
  const replica = await seeded();
  const model = {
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
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Visibility>
          <Library params={{kind: 'movies'}} />
        </Visibility>
      </NavProvider>
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('9 movies', {}, {timeout: 20000})).toBeTruthy();
  await shown(false);
  const reads = jest.spyOn(replica, 'read');
  for (const n of [1, 2])
    await poke(replica, (db) => db.run(`DELETE FROM item WHERE id = ${sqlId(n)}`), [
      'item',
      uid(n),
    ]);
  await act(() => new Promise((r) => setTimeout(r, 800)));
  expect(reads).not.toHaveBeenCalled();
  expect(screen.getByText('9 movies')).toBeTruthy();
  await shown(true);
  expect(await screen.findByText('7 movies', {}, {timeout: 20000})).toBeTruthy();
});
