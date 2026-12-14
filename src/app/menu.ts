// The More menu of a title, season, show or collection, as the other TV
// clients draw it: sections of entries, each section non-empty.
import {WATCH_TOGETHER} from '@rabbit-ears/core/copy';
import type {Audience} from './watch';

export type Subject = 'movie' | 'episode' | 'show' | 'season' | 'collection';
export type Choice = 'adults' | 'everyone' | 'kids' | 'rating';

export type Entry =
  | {kind: 'startOver'}
  | {kind: 'dismiss'}
  | {kind: 'watchTogether'}
  | {kind: 'goToShow'}
  | {kind: 'goToSeason'}
  | {kind: 'addToPlaylist'}
  /** A collection's place: play its first movie in a new run, move past the current one, forget it. */
  | {kind: 'startOverProgress'}
  | {kind: 'skipToNext'}
  | {kind: 'clearProgress'}
  /** A heading never chosen, then its choices with the current one checked. */
  | {kind: 'for'; checked: Choice};

export const CHOICES: Choice[] = ['adults', 'everyone', 'kids', 'rating'];
export const CHOICE_TITLE: Record<Choice, string> = {
  adults: 'Adults',
  everyone: 'Everyone',
  kids: 'Kids',
  rating: 'By rating',
};

/** The mark a choice sets; By rating clears it. */
export const audienceOf = (c: Choice): Audience | undefined => (c === 'rating' ? undefined : c);
export const choiceOf = (a?: Audience): Choice => a ?? 'rating';

export function title(e: Entry): string {
  return {
    startOver: 'Start over',
    dismiss: 'Dismiss',
    watchTogether: WATCH_TOGETHER,
    goToShow: 'Go to show',
    goToSeason: 'Go to season',
    addToPlaylist: 'Add to playlist',
    startOverProgress: 'Start over',
    skipToNext: 'Skip to next',
    clearProgress: 'Clear progress',
    for: 'For',
  }[e.kind];
}

export interface MenuOptions {
  subject: Subject;
  adult: boolean;
  /** A movie or episode with a resume position, for Start over and Dismiss. */
  inProgress?: boolean;
  /** A collection with a place kept that is not complete. */
  hasProgress?: boolean;
  /** The mark of the movie or show whose For this is. */
  audience?: Audience;
  /** A Watch Together can open on this title. */
  watchTogether?: boolean;
}

export function moreMenu(o: MenuOptions): Entry[][] {
  const item = o.subject === 'movie' || o.subject === 'episode';
  const goTo: Entry[] =
    o.subject === 'episode'
      ? [{kind: 'goToShow'}, {kind: 'goToSeason'}]
      : o.subject === 'season'
      ? [{kind: 'goToShow'}]
      : [];
  const sections: Entry[][] = [
    o.subject === 'collection' && o.hasProgress
      ? [{kind: 'startOverProgress'}, {kind: 'skipToNext'}, {kind: 'clearProgress'}]
      : [],
    [
      ...(item && o.inProgress ? [{kind: 'startOver'}, {kind: 'dismiss'}] : []),
      ...(item && o.watchTogether ? [{kind: 'watchTogether'}] : []),
    ] as Entry[],
    [...goTo, ...(o.adult ? [{kind: 'addToPlaylist'} as Entry] : [])],
    o.adult && o.subject !== 'collection' ? [{kind: 'for', checked: choiceOf(o.audience)}] : [],
  ];
  return sections.filter((s) => s.length > 0);
}
