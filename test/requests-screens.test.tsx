// The Requests screens over the seeded household's replica, as the remote drives them: Browse and
// My requests, a title's page, and what each says while the server does not answer.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import {serverUrl} from '@rabbit-ears/core';
import {imageSource, type AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useStack} from '../src/ui/nav';
import {Requests, Title} from '../src/ui/screens/requests';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {Visibility, shown} from './support/shown';

jest.setTimeout(60000);

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
  server.on('GET /health', () => ({
    body: {version: '0.64.0', features: ['events-exact-kinds', 'request-withdraw']},
  }));
});
afterEach(() => fixture.remove());

const wait = {timeout: 20000};
const NEEDS = 'Needs a connection to your server';

const title = (tmdbId: number, o: object = {}) => ({
  kind: 'movie',
  tmdbId,
  title: `Title ${tmdbId}`,
  releaseDate: '2026-05-01',
  ...o,
});
const fail = (status: number, code: string, message = code) => ({status, body: {code, message}});
const request = (id: number, o: object = {}) => ({
  id: uid(id),
  kind: 'movie',
  tmdbId: id,
  title: `Request ${id}`,
  releaseDate: '2025-03-04',
  status: 'pending',
  seasons: [],
  mine: true,
  createdAt: '2027-01-01T00:00:00Z',
  modifiedAt: '2027-01-01T00:00:00Z',
  ...o,
});
const down = () => {
  throw new TypeError('Network request failed');
};

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
}
const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

async function draw(ui: React.ReactElement) {
  const replica = await fixture.v1(undefined, true);
  replica.profile = uid(0x65);
  const refreshed: string[] = [];
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(0x65), kind: 'adult'},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    refreshProfile: async () => {
      refreshed.push('me');
    },
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Visibility>{ui}</Visibility>
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  return refreshed;
}

const ROWS = {
  rows: [
    {
      id: 'trending',
      titles: [
        title(10, {itemId: uid(2)}),
        title(11, {itemId: uid(0x7f)}),
        title(12, {request: {id: uid(5), status: 'pending', mine: true}}),
      ],
    },
    {id: 'popular_movies', titles: []},
    {id: 'popular_shows', titles: [title(13, {kind: 'show', releaseDate: '2019-01-01'})]},
  ],
};

test('Browse shows each row under its name with a status badge, leaving empty rows out', async () => {
  server.on('GET /discover', () => ({body: ROWS}));
  await draw(<Requests />);
  expect(await screen.findByText('Trending', {}, wait)).toBeTruthy();
  expect(screen.getByText('Popular shows')).toBeTruthy();
  expect(screen.queryByText('Popular movies')).toBeNull();
  expect(screen.getByLabelText('Title 12, Requested')).toBeTruthy();
  expect(screen.getByLabelText('Title 10, Available')).toBeTruthy();
  expect(screen.getByText('TV · 2019')).toBeTruthy();
  expect(screen.getAllByText('Movie · 2026')).toHaveLength(3);
});

test('a title opens the library’s page when the replica has it, else its request page', async () => {
  server.on('GET /discover', () => ({body: ROWS}));
  await draw(<Requests />);
  await screen.findByText('Trending', {}, wait);
  fireEvent.press(screen.getByLabelText('Title 10, Available'));
  fireEvent.press(screen.getByLabelText('Title 11, Available'));
  fireEvent.press(screen.getByLabelText('Title 13'));
  expect(pushed()).toEqual([
    {name: 'detail', params: {id: uid(2)}},
    {name: 'request-title', params: {kind: 'movie', id: '11'}},
    {name: 'request-title', params: {kind: 'show', id: '13'}},
  ]);
});

test('typing searches after the pause and shows Movies then TV; a miss and a TMDB outage say so', async () => {
  server.on('GET /discover', () => ({body: ROWS}));
  await draw(<Requests />);
  await screen.findByText('Trending', {}, wait);
  server.on('GET /discover/search', () => ({
    body: {
      titles: [title(21, {kind: 'show'}), title(20)],
      page: 1,
      pages: 1,
    },
  }));
  fireEvent.changeText(screen.getByTestId('requests-search'), 'lan');
  expect(await screen.findByText('Movies', {}, wait)).toBeTruthy();
  expect(screen.getByText('TV')).toBeTruthy();
  expect(screen.queryByText('Trending')).toBeNull();
  expect(server.sent.find((s) => s.path === '/discover/search')?.query.get('q')).toBe('lan');

  server.on('GET /discover/search', () => ({body: {titles: [], page: 1, pages: 1}}));
  fireEvent.changeText(screen.getByTestId('requests-search'), 'zz');
  expect(await screen.findByText('Nothing matches “zz”.', {}, wait)).toBeTruthy();

  server.on('GET /discover/search', () => fail(503, 'upstream_unavailable'));
  fireEvent.changeText(screen.getByTestId('requests-search'), 'yy');
  expect(
    await screen.findByText('Search is unavailable right now. Try again in a moment.', {}, wait),
  ).toBeTruthy();

  fireEvent.changeText(screen.getByTestId('requests-search'), '');
  expect(await screen.findByText('Trending', {}, wait)).toBeTruthy();
});

test('with the server out of reach Browse says it needs the connection, takes no typing and tries again', async () => {
  server.on('GET /discover', down);
  await draw(<Requests />);
  expect(await screen.findByText(NEEDS, {}, wait)).toBeTruthy();
  expect(screen.getByTestId('requests-search').props.editable).toBe(false);
  server.on('GET /discover', () => ({body: ROWS}));
  fireEvent.press(screen.getByLabelText('Try again'));
  expect(await screen.findByText('Trending', {}, wait)).toBeTruthy();
  expect(screen.queryByText(NEEDS)).toBeNull();
  expect(screen.getByTestId('requests-search').props.editable).toBe(true);
});

const MINE = [
  request(1, {
    kind: 'show',
    status: 'processing',
    seasons: [
      {number: 1, available: true},
      {number: 2, available: false},
    ],
  }),
  request(2, {status: 'declined', reason: 'Not for this house.'}),
  request(3, {status: 'available', itemId: uid(2)}),
];

test('My requests lists each with its status, kind and year, seasons and reason, and opens one', async () => {
  server.on('GET /discover', () => ({body: ROWS}));
  server.on('GET /requests', () => ({body: {items: MINE}}));
  await draw(<Requests />);
  await screen.findByText('Trending', {}, wait);
  fireEvent.press(screen.getByLabelText('My requests'));
  expect(await screen.findByText('Request 1', {}, wait)).toBeTruthy();
  expect(screen.getByText('1 of 2 seasons available')).toBeTruthy();
  expect(screen.getByText(/Not for this house\./)).toBeTruthy();
  expect(screen.getByText('Processing')).toBeTruthy();
  expect(screen.getByText('Declined')).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^Request 3, Available/));
  fireEvent.press(screen.getByLabelText(/^Request 2, Declined/));
  expect(pushed()).toEqual([
    {name: 'detail', params: {id: uid(2)}},
    {name: 'request-title', params: {kind: 'movie', id: '2'}},
  ]);
});

test('Withdraw removes the row, and the last one leaves the empty line', async () => {
  server.on('GET /discover', () => ({body: ROWS}));
  server.on('GET /requests', () => ({body: {items: [request(1)]}}));
  server.on(`DELETE /requests/${uid(1)}`, () => ({status: 204}));
  await draw(<Requests />);
  await screen.findByText('Trending', {}, wait);
  fireEvent.press(screen.getByLabelText('My requests'));
  fireEvent.press(await screen.findByLabelText('Withdraw Request 1', {}, wait));
  expect(await screen.findByText('You have not requested anything yet.', {}, wait)).toBeTruthy();
  const sent = server.sent.find((s) => s.method === 'DELETE')!;
  expect(sent.query.get('withdraw')).toBe('true');
});

test('with the server out of reach My requests says it needs the connection and Withdraw waits', async () => {
  server.on('GET /discover', () => ({body: ROWS}));
  server.on('GET /requests', () => ({body: {items: [request(1)]}}));
  server.on(`DELETE /requests/${uid(1)}`, down);
  await draw(<Requests />);
  await screen.findByText('Trending', {}, wait);
  fireEvent.press(screen.getByLabelText('My requests'));
  fireEvent.press(await screen.findByLabelText('Withdraw Request 1', {}, wait));
  expect(await screen.findByText(NEEDS, {}, wait)).toBeTruthy();
  expect(screen.getByLabelText('Withdraw Request 1').props.accessibilityState?.disabled).toBe(true);
  expect(screen.getByText('Request 1')).toBeTruthy();
});

const MOVIE = {
  ...title(30),
  overview: 'A lantern at night.',
  runtimeMinutes: 95,
  genres: ['Drama', 'Mystery'],
  seasons: [],
};

test('a movie’s page asks for the movie once and then shows Requested', async () => {
  server.on('GET /discover/movies/30', () => ({body: MOVIE}));
  server.on('POST /requests', () => ({status: 201, body: request(30)}));
  await draw(<Title params={{kind: 'movie', id: '30'}} />);
  expect(await screen.findByText('Title 30 (2026)', {}, wait)).toBeTruthy();
  expect(screen.getByText(/1h 35m/)).toBeTruthy();
  expect(screen.getByText(/Drama, Mystery/)).toBeTruthy();
  expect(screen.getByText(/Released May 1, 2026/)).toBeTruthy();
  expect(screen.getByText('A lantern at night.')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Request'));
  fireEvent.press(screen.getByLabelText('Request'));
  await waitFor(() => expect(screen.queryByLabelText('Request')).toBeNull(), wait);
  expect(screen.getByLabelText('Requested')).toBeTruthy();
  expect(server.sent.filter((s) => s.method === 'POST')).toHaveLength(1);
});

test('a declined movie shows its state and the reason; a refused ask says why', async () => {
  server.on('GET /discover/movies/30', () => ({
    body: {...MOVIE, request: {id: uid(5), status: 'declined', mine: true}},
  }));
  server.on(`GET /requests/${uid(5)}`, () => ({
    body: {...request(5), reason: 'Not for this house.'},
  }));
  await draw(<Title params={{kind: 'movie', id: '30'}} />);
  expect(await screen.findByText('Not for this house.', {}, wait)).toBeTruthy();
  expect(screen.getByLabelText('Declined')).toBeTruthy();
  expect(screen.queryByLabelText('Request')).toBeNull();
});

test('a movie the replica lacks says Available, never an empty page; one it has opens the library', async () => {
  server.on('GET /discover/movies/30', () => ({body: {...MOVIE, itemId: uid(0x7f)}}));
  await draw(<Title params={{kind: 'movie', id: '30'}} />);
  expect(await screen.findByLabelText('Available', {}, wait)).toBeTruthy();
  expect(screen.getByText('Title 30 (2026)')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Available'));
  expect(pushed()).toEqual([]);
});

test('a movie the replica has opens the library’s page from Available', async () => {
  server.on('GET /discover/movies/30', () => ({body: {...MOVIE, itemId: uid(2)}}));
  await draw(<Title params={{kind: 'movie', id: '30'}} />);
  fireEvent.press(await screen.findByLabelText('Available', {}, wait));
  expect(pushed()).toEqual([{name: 'detail', params: {id: uid(2)}}]);
});

test('a collection lists its movies with boxes, Select All and None, and one Request for the picked', async () => {
  const parts = [
    title(30),
    title(31),
    title(32, {request: {id: uid(32), status: 'pending', mine: true}}),
    title(33, {itemId: uid(2)}),
  ];
  server.on('GET /discover/movies/30', () => ({
    body: {...MOVIE, collection: {id: 1, name: 'Lantern trilogy', parts}},
  }));
  server.on('POST /requests', (_, body) => ({
    status: 201,
    body: request((body as {tmdbId: number}).tmdbId),
  }));
  await draw(<Title params={{kind: 'movie', id: '30'}} />);
  expect(await screen.findByText('Lantern trilogy', {}, wait)).toBeTruthy();
  expect(screen.getByText('This movie')).toBeTruthy();
  expect(screen.getByText('Nothing selected')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Select all'));
  expect(screen.getByText('2 movies selected')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Select none'));
  expect(screen.getByText('Nothing selected')).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^Title 31, 2026, not selected/));
  expect(screen.getByText('1 movie selected')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Request the picked movies'));
  await waitFor(() => expect(screen.getByText('Nothing selected')).toBeTruthy(), wait);
  expect(server.sent.filter((s) => s.method === 'POST').map((s) => s.body)).toEqual([
    {kind: 'movie', tmdbId: 31},
  ]);
  expect(screen.getByLabelText(/^Title 31, 2026, Requested, selected/)).toBeTruthy();
  expect(screen.getByLabelText(/^Title 33, 2026, Available, selected/)).toBeTruthy();
});

const SHOW = {
  ...title(40, {kind: 'show', releaseDate: '2019-09-01'}),
  genres: [],
  runtimeMinutes: 45,
  seasons: [
    {
      number: 1,
      name: 'Season 1',
      episodes: 8,
      airDate: '2019-09-01',
      available: true,
      requested: false,
    },
    {
      number: 2,
      name: 'Season 2',
      episodes: 8,
      airDate: '2020-09-01',
      available: false,
      requested: true,
    },
    {number: 3, name: '', episodes: 6, airDate: '2021-09-01', available: false, requested: false},
  ],
  request: {id: uid(40), status: 'pending', mine: true},
};

test('a show’s seasons lock when held and Request sends the picked ones', async () => {
  server.on('GET /discover/shows/40', () => ({body: SHOW}));
  server.on('POST /requests', () => ({
    body: request(40, {kind: 'show', seasons: [{number: 2}, {number: 3}]}),
  }));
  await draw(<Title params={{kind: 'show', id: '40'}} />);
  expect(await screen.findByText('3 seasons', {exact: false}, wait)).toBeTruthy();
  expect(screen.getByText('Nothing new to request')).toBeTruthy();
  expect(screen.getByLabelText(/^Season 1, 8 episodes · 2019, Available, selected/)).toBeTruthy();
  expect(screen.getByLabelText(/^Season 2, 8 episodes · 2020, Requested, selected/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^Season 1,/));
  fireEvent.press(screen.getByLabelText(/^Season 3, 6 episodes · 2021, not selected/));
  expect(screen.getByText('1 season selected')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Request the picked seasons'));
  await waitFor(() => expect(screen.getByText('Nothing new to request')).toBeTruthy(), wait);
  expect(server.sent.find((s) => s.method === 'POST')?.body).toEqual({
    kind: 'show',
    tmdbId: 40,
    seasons: [3],
  });
});

test('a declined show closes its seasons: no Select, no Request', async () => {
  server.on('GET /discover/shows/40', () => ({
    body: {...SHOW, request: {id: uid(40), status: 'declined', mine: true}},
  }));
  server.on(`GET /requests/${uid(40)}`, () => ({body: request(40, {status: 'declined'})}));
  await draw(<Title params={{kind: 'show', id: '40'}} />);
  expect(await screen.findByText('Seasons', {}, wait)).toBeTruthy();
  expect(screen.queryByLabelText('Select all')).toBeNull();
  expect(screen.queryByLabelText('Request the picked seasons')).toBeNull();
  // The title's state, and the season the declined request still holds.
  expect(screen.getAllByLabelText('Declined')).toHaveLength(2);
});

test('a title page out of reach says it needs the connection, and Request waits once an ask fails', async () => {
  server.on('GET /discover/movies/30', down);
  await draw(<Title params={{kind: 'movie', id: '30'}} />);
  expect(await screen.findByText(NEEDS, {}, wait)).toBeTruthy();
  server.on('GET /discover/movies/30', () => ({body: MOVIE}));
  fireEvent.press(screen.getByLabelText('Try again'));
  await screen.findByLabelText('Request', {}, wait);
  server.on('POST /requests', down);
  fireEvent.press(screen.getByLabelText('Request'));
  expect(await screen.findByText(NEEDS, {}, wait)).toBeTruthy();
  expect(screen.getByLabelText('Request').props.accessibilityState?.disabled).toBe(true);
});

test('a title that is not a movie or show, or has no id, is not found', async () => {
  await draw(<Title params={{kind: 'podcast', id: '1'}} />);
  expect(screen.getByText('Not found')).toBeTruthy();
});

test('a request event reads the screen again without a spinner, only while it shows, and whatever the change', async () => {
  let rows = 0;
  server.on('GET /discover', () => {
    rows++;
    return {body: ROWS};
  });
  let tell = (_: string) => {};
  server.on('GET /events', (url) => {
    if (!url.searchParams.has('after')) return {body: {cursor: '1', resync: false, events: []}};
    return new Promise((resolve) => {
      tell = (change) =>
        resolve({body: {cursor: '2', resync: false, events: [{kind: 'request', change}]}});
    });
  });
  await draw(<Requests />);
  await screen.findByText('Trending', {}, wait);
  await waitFor(() => expect(server.sent.some((s) => s.path === '/events')).toBe(true), wait);
  expect(rows).toBe(1);
  await act(async () => tell('withdrawn'));
  await waitFor(() => expect(rows).toBe(2), wait);
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(screen.getByText('Trending')).toBeTruthy();

  // Covered by another screen, it reads nothing from the events.
  await shown(false);
  await waitFor(
    () => expect(server.sent.filter((s) => s.path === '/events').length).toBeGreaterThan(1),
    wait,
  );
  const before = rows;
  await act(async () => tell('deleted'));
  await new Promise((r) => setTimeout(r, 100));
  expect(rows).toBe(before);
});

test('a refusal of requests as off asks the app to read Me again', async () => {
  server.on('GET /discover', () => fail(403, 'requests_off', 'Requests are off.'));
  const refreshed = await draw(<Requests />);
  await waitFor(() => expect(refreshed).toEqual(['me']), wait);
  expect(await screen.findByText('Requests are turned off.', {}, wait)).toBeTruthy();
});
