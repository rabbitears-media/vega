// How Home words and arranges an entry: the hero and Also in progress for what is in progress,
// and a tile's line and mark for the rest.
import type {Schemas} from '@rabbit-ears/core';
import {entryStep, entrySub, entryTitle, progressing} from '../src/app/home';
import {uid} from './support/fixture';

type Entry = Schemas['HomeEntry'];

const base = {
  libraryId: uid(100),
  addedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  modifiedAt: '2026-01-01T00:00:00Z',
};
const movie = {
  ...base,
  id: uid(11),
  kind: 'movie' as const,
  parsedTitle: 'Antenna',
  parsedYear: 1964,
  metadata: {provider: 'tmdb' as const, status: 'matched' as const, runtimeMinutes: 80},
  backdropUrl: '/art/backdrop',
  posterUrl: '/art/poster',
};
const episode = {
  ...base,
  id: uid(12),
  kind: 'episode' as const,
  parsedTitle: 'Pilot',
  showTitle: 'Comet',
  seasonNumber: 1,
  episodeNumber: 5,
  metadata: {provider: 'tmdb' as const, status: 'matched' as const, runtimeMinutes: 30},
  backdropUrl: '/art/show',
  posterUrl: '/art/still',
};
const at = (n: number, positionMs: number, extra = {}) => ({
  itemId: uid(n),
  positionMs,
  watched: false,
  playCount: 0,
  changedAt: '2026-01-01T00:00:00Z',
  ...extra,
});

test('a movie in progress says what is left, how far it is, and resumes in its edition', () => {
  const card = progressing(
    {item: movie, watchState: at(11, 20 * 60000, {editionId: uid(90), watchStep: 35})},
    true,
  )!;
  expect(card).toMatchObject({
    id: uid(11),
    title: 'Antenna',
    line: '1h left',
    art: '/art/backdrop',
    fraction: 0.25,
    step: 35,
    play: {id: uid(11), editionId: uid(90)},
    open: {name: 'detail', params: {id: uid(11)}},
  });
  expect(card.place).toBeUndefined();
});

test('an episode is named by its show, with its still, code and, in the hero, its title', () => {
  const entry: Entry = {item: episode, watchState: at(12, 12 * 60000)};
  expect(progressing(entry, true)).toMatchObject({
    title: 'Comet',
    line: 'S1 E5 · Pilot · 18m left',
    art: '/art/still',
  });
  expect(progressing(entry, false)!.line).toBe('S1 E5 · 18m left');
});

test('a title in a playlist resumes at its row, and one in a collection in its own edition', () => {
  const w = at(11, 60000, {editionId: uid(90)});
  const playlist = progressing(
    {
      item: movie,
      watchState: w,
      playlist: {id: uid(40), name: 'Mix'} as Schemas['Playlist'],
      playlistProgress: {index: 3, count: 27} as Schemas['PlaylistProgress'],
    },
    true,
  )!;
  expect(playlist.play).toEqual({id: uid(11), playlistId: uid(40), index: 3});
  expect(playlist.place).toBe('4 of 27 in Mix');
  const collection = progressing(
    {
      item: movie,
      watchState: w,
      collection: {id: uid(41), name: 'Saga'} as Schemas['Collection'],
      collectionProgress: {index: 0, count: 3} as Schemas['CollectionProgress'],
    },
    true,
  )!;
  expect(collection.play).toEqual({id: uid(11), collectionId: uid(41), editionId: uid(90)});
  expect(collection.place).toBe('1 of 3 in Saga');
});

test('a video in progress names its channel and plays by its own id', () => {
  const video = {
    id: uid(60),
    libraryId: uid(100),
    channelId: uid(61),
    channelTitle: 'Workbench Weekly',
    title: 'Planing',
    durationMs: 20 * 60000,
    watched: false,
    positionMs: 5 * 60000,
    addedAt: '2026-01-01T00:00:00Z',
    posterUrl: '/art/video',
  };
  expect(progressing({video}, true)).toMatchObject({
    title: 'Planing',
    line: 'Workbench Weekly · 15m left',
    art: '/art/video',
    fraction: 0.25,
    step: 25,
    play: {id: uid(60)},
    open: {name: 'video', params: {id: uid(60)}},
  });
});

test('an entry with no title or video is not in progress', () => {
  expect(progressing({}, true)).toBeUndefined();
});

test('a tile says a movie’s runtime and year, an episode’s show, and a container’s place', () => {
  expect(entrySub({item: movie})).toBe('1h 20m · 1964');
  expect(entrySub({item: episode})).toContain('Comet');
  expect(
    entrySub({
      item: movie,
      playlist: {id: uid(40), name: 'Mix'} as Schemas['Playlist'],
      playlistProgress: {index: 3, count: 27} as Schemas['PlaylistProgress'],
    }),
  ).toBe('4 of 27 in Mix');
});

test('a tile is marked by its step: a title’s state’s, a show’s over its episodes, none for a station', () => {
  expect(entryStep({item: movie})).toBe(0);
  expect(entryStep({item: movie, watchState: at(11, 1000, {watchStep: 15})})).toBe(15);
  expect(entryStep({item: movie, watchState: at(11, 0, {watched: true})})).toBe(100);
  const show = {...movie, kind: 'show'} as Schemas['Item'];
  const progress = (episodes: number, unwatched: number, inProgress: boolean) =>
    ({episodes, unwatched, inProgress} as Schemas['ShowProgress']);
  expect(entryStep({item: show, showProgress: progress(3, 2, false)})).toBe(35);
  expect(entryStep({item: show, showProgress: progress(10, 10, true)})).toBe(5);
  expect(entryStep({item: show, showProgress: progress(10, 10, false)})).toBe(0);
  expect(entryStep({item: show})).toBe(100);
  expect(entryStep({station: {id: uid(51)} as Schemas['Station']})).toBeUndefined();
});

test('an episode’s tile is named by its show', () => {
  expect(entryTitle({item: episode})).toBe('Comet');
  expect(entryTitle({item: movie})).toBe('Antenna');
});
