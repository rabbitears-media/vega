// Every screen the shell shows, by tab and by pushed route name. Each area's
// screens live in their own folder under screens/ and are named here alone.
import type {ComponentType} from 'react';
import * as account from './screens/account';
import * as detail from './screens/detail';
import {HomeScreen} from './screens/HomeScreen';
import * as library from './screens/library';
import * as lists from './screens/lists';
import * as music from './screens/music';
import * as player from './screens/player';
import * as requests from './screens/requests';
import * as youtube from './screens/youtube';

export type Params = Record<string, string>;
type Screen = ComponentType<{params: Params}>;

interface Tab {
  key: string;
  title: string;
  /** The library kind the tab lists; it shows only when the household has one. */
  library?: string;
  screen: Screen;
}

/** The top bar, in order, as on Apple TV. */
export const TABS: Tab[] = [
  {key: 'home', title: 'Home', screen: HomeScreen},
  {key: 'tv', title: 'TV', library: 'tv', screen: library.Library},
  {key: 'movies', title: 'Movies', library: 'movies', screen: library.Library},
  {key: 'music', title: 'Music', library: 'music', screen: music.Music},
  {key: 'youtube', title: 'YouTube', library: 'youtube', screen: youtube.YouTube},
  {key: 'search', title: 'Search', screen: library.Search},
];

/** Screens pushed over the shell by name; params carry ids as canonical strings. */
export const ROUTES: Record<string, Screen> = {
  detail: detail.Detail,
  season: detail.Season,
  person: detail.Person,
  collection: detail.Collection,
  album: music.Album,
  artist: music.Artist,
  'now-playing': music.NowPlaying,
  channel: youtube.Channel,
  video: youtube.Video,
  playlist: lists.Playlist,
  station: lists.Station,
  occasion: lists.Occasion,
  requests: requests.Requests,
  'request-title': requests.Title,
  preferences: account.Preferences,
  credits: account.Credits,
  troubleshooting: account.Troubleshooting,
  'whats-new': account.WhatsNew,
  player: player.Player,
};
