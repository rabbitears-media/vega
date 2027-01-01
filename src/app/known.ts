// The values of the server's enums this build knows. A newer server's replica
// or answer may hold others; a reader takes such a value as absent, or leaves
// its row out, never as one of these.
import type {Schemas} from '@rabbit-ears/core';

export const AUDIENCES: Schemas['Audience'][] = ['adults', 'everyone', 'kids'];
export const PLAYLIST_KINDS: Schemas['PlaylistKind'][] = ['movies', 'tv', 'music', 'youtube'];
export const ENTRY_KINDS: Schemas['PlaylistEntryKind'][] = [
  'movie',
  'show',
  'season',
  'episode',
  'artist',
  'album',
  'song',
  'video',
  'channel',
  'collection',
];
export const CONTAINER_STATUSES: Schemas['ContainerProgressStatus'][] = [
  'resuming',
  'next',
  'complete',
];
export const WATCH_TOGETHER_KINDS: Schemas['WatchTogetherKind'][] = ['movie', 'episode', 'video'];
export const WATCH_TOGETHER_STATUSES: Schemas['WatchTogetherStatus'][] = [
  'waiting',
  'joined',
  'ended',
];
export const REQUEST_STATUSES: Schemas['MediaRequestStatus'][] = [
  'pending',
  'approved',
  'processing',
  'failed',
  'declined',
  'available',
];
export const TITLE_KINDS: Schemas['TitleKind'][] = ['movie', 'show'];

/** value when values holds it; else undefined. */
export const known = <T>(values: readonly T[], value: unknown): T | undefined =>
  values.find((v) => v === value);
