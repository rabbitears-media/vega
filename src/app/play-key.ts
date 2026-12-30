// What the remote's Play/Pause plays from a focused tile or row: Resume where the title has
// progress, else Play from the start, as the tile menus of the other clients offer. Select
// keeps opening the tile; these only start playback.
import type {Api} from '@rabbit-ears/core';
import {inProgress, playTarget} from '@rabbit-ears/core/data';
import {continues} from '@rabbit-ears/core/progress';
import type {Replica} from '../sync/replica';
import {collectionPlace, itemsByIds, readCollection, readContents} from './detail';
import {playFrom, readPlace, readPlayOrder, readPlaylist} from './lists';
import {readWatchStates, type PlayRequest} from './watch';
import type {YouTubeModel} from './youtube';

export interface Reach {
  api: Api;
  replica: Replica;
  profileId: string;
}

/** A movie or episode itself; a show or season the episode its Play picks. */
export async function titlePlay(r: Reach, id: string): Promise<PlayRequest | undefined> {
  const [item] = await r.replica.read((db) => itemsByIds(db, r.profileId, [id]));
  if (!item) return undefined;
  if (item.kind === 'show' || item.kind === 'season') {
    const {episodes} = await r.replica.read((db) => readContents(db, r.profileId, item));
    const states = await readWatchStates(
      r.replica,
      r.profileId,
      episodes.map((e) => e.id),
    );
    const target = playTarget(episodes, states);
    if (!target) return undefined;
    return resumeOrStart(target.episode.id, target.resume);
  }
  return resumeOrStart(
    id,
    inProgress((await readWatchStates(r.replica, r.profileId, [id])).get(id)),
  );
}

/** Resume, which the player takes from the watch state, or Play from the start. */
export const resumeOrStart = (id: string, resumes: boolean): PlayRequest =>
  resumes ? {id} : {id, positionMs: 0};

/** A YouTube video, which resumes where it was left unfinished. */
export const videoPlay = (v: {id: string; positionMs: number; watched: boolean}) =>
  resumeOrStart(v.id, v.positionMs > 0 && !v.watched);

/** Where a collection's Play starts: its place while one continues, else its first movie. */
export function collectionStart(place: Parameters<typeof continues>[0], count: number) {
  const resumes = continues(place);
  return {resumes, index: resumes && place ? Math.min(place.index, Math.max(0, count - 1)) : 0};
}

/** A collection's movie at its place, resumed; else its first, from the start. */
export async function collectionPlay(r: Reach, id: string): Promise<PlayRequest | undefined> {
  const page = await readCollection(r.replica, r.profileId, id);
  if (!page?.movies.length) return undefined;
  const {resumes, index} = collectionStart(
    await collectionPlace(r.api, r.profileId, id),
    page.movies.length,
  );
  const movie = page.movies[index];
  const positionMs = resumes
    ? (await readWatchStates(r.replica, r.profileId, [movie.id])).get(movie.id)?.positionMs ?? 0
    : 0;
  return {id: movie.id, collectionId: id, index, positionMs};
}

/** A collection from one of its movies, as a playlist's row: the movie resumed where it has progress. */
export async function collectionRowPlay(
  r: Reach,
  collectionId: string,
  movieId: string,
): Promise<PlayRequest | undefined> {
  const page = await readCollection(r.replica, r.profileId, collectionId);
  const index = page?.movies.findIndex((m) => m.id === movieId) ?? -1;
  if (index < 0) return undefined;
  const resuming = inProgress(
    (await readWatchStates(r.replica, r.profileId, [movieId])).get(movieId),
  );
  return {id: movieId, collectionId, index, positionMs: resuming ? undefined : 0};
}

type ChannelVideo = {id: string; positionMs: number; watched: boolean};

/**
 * What a channel's Play plays from its videos, newest first, its sequence: the newest video in
 * progress, resumed; else the newest, from the start.
 */
export function channelTarget<V extends ChannelVideo>(
  videos: V[],
): {video: V; resume: boolean} | undefined {
  const resuming = videos.find((v) => v.positionMs > 0 && !v.watched);
  if (resuming) return {video: resuming, resume: true};
  return videos[0] && {video: videos[0], resume: false};
}

/** A channel's Play, as channelTarget picks on its page, from one video read. */
export async function channelPlay(
  youtube: YouTubeModel,
  id: string,
): Promise<PlayRequest | undefined> {
  const [resuming] = (await youtube.videos({channelId: id, inProgress: true, limit: 1})).items;
  const video = resuming ?? (await youtube.videos({channelId: id, limit: 1})).items[0];
  return video && resumeOrStart(video.id, !!resuming);
}

/** A video playlist's title at its place, resumed; else its first, from the start. Music plays in the music player. */
export async function playlistPlay(r: Reach, id: string): Promise<PlayRequest | undefined> {
  const playlist = await readPlaylist(r.replica, r.profileId, id);
  if (!playlist || playlist.kind === 'music') return undefined;
  const order = await readPlayOrder(r.replica, r.profileId, id);
  if (!order.length) return undefined;
  const place = await readPlace(
    r.replica,
    r.profileId,
    id,
    order.map((o) => o.itemId),
  );
  const {index} = playFrom(
    place,
    order.map((o) => o.title),
  );
  const row = order[index];
  return {
    id: row.itemId,
    playlistId: id,
    index,
    editionId: row.editionId,
    positionMs: place?.resumes ? undefined : 0,
  };
}

/**
 * A video playlist from one entry's rows: the first whose title is in progress, resumed; else the
 * first not yet watched, else its first, from the start.
 */
export async function playlistRowPlay(
  r: Reach,
  playlistId: string,
  entryId: string,
): Promise<PlayRequest | undefined> {
  const order = await readPlayOrder(r.replica, r.profileId, playlistId);
  const rows = order.flatMap((o, index) => (o.entryId === entryId ? [{...o, index}] : []));
  if (!rows.length) return undefined;
  const states = await readWatchStates(
    r.replica,
    r.profileId,
    rows.map((o) => o.itemId),
  );
  const resuming = rows.find((o) => inProgress(states.get(o.itemId)));
  const row = resuming ?? rows.find((o) => !states.get(o.itemId)?.watched) ?? rows[0];
  return {
    id: row.itemId,
    playlistId,
    index: row.index,
    editionId: row.editionId,
    positionMs: resuming ? undefined : 0,
  };
}
