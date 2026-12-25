// Settings as Roku lays it out, in three levels: the sections, a section's
// rows, a row's choices. The left panel holds the level in focus (the rows
// once a row's choices open); the right previews, dimmed and unfocusable,
// what the focused item opens, and takes focus when a row's choices open.
import {language} from '@rabbit-ears/core/format';
import {PALETTE} from '@rabbit-ears/core/data';
import {SKIP_LABEL} from '@rabbit-ears/core/segments';
import {
  SECTIONS,
  SKIPS,
  avatarControls,
  changeHomeRows,
  languageChoices,
  rowLabel,
  type HouseholdPage,
  type Preferences,
  type ProfileSettings,
  type Section,
  type SkipMode,
} from './account';
import type {Profile} from './model';

export interface SettingsNav {
  level: 0 | 1 | 2;
  /** The focused section at level 0; the open one deeper. */
  section: Section;
  /** The focused row at level 1; the open one at level 2. */
  row?: string;
}

/** A box toggles in place; a row with choices opens them; info and headings only show. */
export type RowKind = 'toggle' | 'choices' | 'info' | 'heading';

export interface SettingRow {
  key: string;
  kind: RowKind;
  label: string;
  detail?: string;
  /** A box's state. */
  on?: boolean;
  /** The current choice's name, after the label. */
  value?: string;
  /** The monogram's current color, drawn as a disc. */
  color?: string;
  /** A household member's profile, for its face. */
  member?: Profile;
}

export interface Choice {
  key: string;
  label: string;
  selected?: boolean;
  /** A box among the choices: Show on Home. */
  on?: boolean;
  disabled?: boolean;
  /** What choosing it saves. */
  patch: Preferences;
}

export interface RowsInput {
  /** The profile's name, over Account's rows. */
  name: string;
  /** With the monogram's color resolved to the profile's when it has none of its own. */
  settings: ProfileSettings;
  /** The server offers Gravatar. */
  gravatar: boolean;
  remember: boolean;
  skipPin: boolean;
  /** The server finds intros and credits, so Playback has Intros and Credits. */
  skipSegments: boolean;
  household?: HouseholdPage;
  /** The library's languages; none until they load or when the server can't say. */
  languages?: {audio: string[]; subtitle: string[]};
}

/** The sections that open a screen of their own in place of rows. */
export const opensScreen = (s: Section): boolean =>
  s === 'credits' || s === 'troubleshooting' || s === 'whats-new';

// A pushed screen takes Settings down, so the section whose screen it opened
// waits here until Settings draws again.
let opening: Section | undefined;

/** Remembers the section whose screen Settings opened, for Back to return to. */
export const opened = (s: Section) => {
  opening = s;
};

/** Settings' first state: on the section whose screen it opened, taken once, else on first. */
export function startAt(first: Section): SettingsNav {
  const section = opening ?? first;
  opening = undefined;
  return {level: 0, section};
}

const SKIP_ROWS = {
  'skip-forward': ['skipForward', 'skipForwardSeconds'],
  'skip-back': ['skipBack', 'skipBackSeconds'],
} as const;

const LANGUAGE_ROWS = {
  'audio-language': ['audio', 'audioLanguage'],
  'subtitle-language': ['subtitle', 'subtitleLanguage'],
} as const;

const named = (code?: string) => (code ? language(code) : 'Default');

const SEGMENT_ROWS = {
  'intro-skip': ['intro', 'introSkip'],
  'credits-skip': ['credits', 'creditsSkip'],
} as const;

/** A segment kind's modes, each named as its choice reads. */
const segmentModes = (kind: keyof typeof SKIP_LABEL): [SkipMode, string][] => [
  ['button', `Show ${SKIP_LABEL[kind]}`],
  ['auto', 'Skip automatically'],
  ['off', 'Off'],
];

const modeName = (kind: keyof typeof SKIP_LABEL, mode: SkipMode) =>
  segmentModes(kind).find(([m]) => m === mode)?.[1];

/** A section's rows, as the existing rules offer them. */
export function sectionRows(section: Section, i: RowsInput): SettingRow[] {
  const s = i.settings;
  switch (section) {
    case 'browsing':
      return [
        ...(s.kind === 'adult'
          ? [
              {
                key: 'hide-kids',
                kind: 'toggle' as const,
                label: 'Hide kids’ content',
                detail: 'Movies, shows and YouTube channels for kids stay out of your browsing.',
                on: s.hideKidsContent,
              },
            ]
          : []),
        {key: 'home-rows', kind: 'heading', label: 'Home rows'},
        ...s.homeRows.map((r) => ({
          key: `home-${r.kind}`,
          kind: 'choices' as const,
          label: rowLabel(r.kind),
          on: r.enabled,
        })),
      ];
    case 'playback':
      return [
        {
          key: 'autoplay',
          kind: 'toggle',
          label: 'Autoplay',
          detail: 'Play what’s up next 10 seconds after a title ends.',
          on: s.autoplay,
        },
        {
          key: 'skip-forward',
          kind: 'choices',
          label: 'Skip forward',
          detail: 'How far a click right on the remote jumps.',
          value: `${s.skipForward} seconds`,
        },
        {
          key: 'skip-back',
          kind: 'choices',
          label: 'Skip back',
          detail: 'How far a click left on the remote jumps.',
          value: `${s.skipBack} seconds`,
        },
        ...(i.skipSegments
          ? [
              {
                key: 'intro-skip',
                kind: 'choices' as const,
                label: 'Intros',
                detail: 'What the player does in a title’s intro, once the server has found it.',
                value: modeName('intro', s.introSkip),
              },
              {
                key: 'credits-skip',
                kind: 'choices' as const,
                label: 'Credits',
                detail:
                  'What the player does in the credits; skipping credits that run to the end goes on to what’s up next.',
                value: modeName('credits', s.creditsSkip),
              },
            ]
          : []),
        {
          key: 'audio-language',
          kind: 'choices',
          label: 'Audio language',
          detail: 'Plays this language’s audio when a title has it.',
          value: named(s.audioLanguage),
        },
        {
          key: 'subtitle-language',
          kind: 'choices',
          label: 'Subtitle language',
          detail: 'Shows this language’s subtitles when the audio is in another.',
          value: named(s.subtitleLanguage),
        },
      ];
    case 'account': {
      const show = avatarControls(i.gravatar, s.kind, s.useGravatar);
      const rows: SettingRow[] = [{key: 'account-heading', kind: 'heading', label: i.name}];
      if (show.gravatar)
        rows.push({key: 'use-gravatar', kind: 'toggle', label: 'Use Gravatar', on: s.useGravatar});
      if (show.colors)
        rows.push({
          key: 'monogram-color',
          kind: 'choices',
          label: 'Monogram color',
          color: s.color,
        });
      return rows;
    }
    case 'household': {
      const h = i.household;
      if (!h) return [];
      const members = (title: string, list: Profile[]): SettingRow[] =>
        list.length
          ? [
              {key: title.toLowerCase(), kind: 'heading', label: title},
              ...list.map((m) => ({
                key: `member-${m.id}`,
                kind: 'info' as const,
                label: m.name,
                value: m.pending ? 'Invited' : undefined,
                member: m,
              })),
            ]
          : [];
      return [
        {
          key: 'household-name',
          kind: 'info',
          label: h.name,
          detail: 'Renamed and managed on a phone, a tablet or the web.',
        },
        ...members('Adults', h.adults),
        ...members('Kids', h.kids),
      ];
    }
    case 'device':
      return [
        {
          key: 'remember',
          kind: 'toggle',
          label: 'Remember profile',
          detail: 'Open as the last profile used on this Fire TV, without Who’s watching.',
          on: i.remember,
        },
        ...(i.remember
          ? [
              {
                key: 'skip-pin',
                kind: 'toggle' as const,
                label: 'Skip PIN',
                detail: 'Don’t ask for that profile’s PIN when Rabbit Ears opens.',
                on: i.skipPin,
              },
            ]
          : []),
      ];
    default:
      return [];
  }
}

/** The list a row opens: a skip amount's four, a language's, a Home row's actions, the colors. */
export function rowChoices(row: string, i: RowsInput): Choice[] {
  const s = i.settings;
  if (row in SKIP_ROWS) {
    const [current, field] = SKIP_ROWS[row as keyof typeof SKIP_ROWS];
    return SKIPS.map((n) => ({
      key: `${row}-${n}`,
      label: `${n} seconds`,
      selected: n === s[current],
      patch: {[field]: n},
    }));
  }
  if (row in SEGMENT_ROWS) {
    const [kind, field] = SEGMENT_ROWS[row as keyof typeof SEGMENT_ROWS];
    return segmentModes(kind).map(([mode, label]) => ({
      key: `${row}-${mode}`,
      label,
      selected: mode === s[field],
      patch: {[field]: mode},
    }));
  }
  if (row in LANGUAGE_ROWS) {
    const [kind, field] = LANGUAGE_ROWS[row as keyof typeof LANGUAGE_ROWS];
    const current = s[field];
    return [
      {key: 'language-default', label: 'Default', selected: !current, patch: {[field]: ''}},
      ...languageChoices(i.languages?.[kind], current).map((code) => ({
        key: `language-${code}`,
        label: language(code),
        selected: code.toLowerCase() === current?.toLowerCase(),
        patch: {[field]: code},
      })),
    ];
  }
  const home = s.homeRows.findIndex((r) => `home-${r.kind}` === row);
  if (home >= 0) {
    const rows = s.homeRows;
    return [
      {
        key: `${row}-show`,
        label: 'Show on Home',
        on: rows[home].enabled,
        patch: {homeRows: changeHomeRows(rows, home, 'toggle')},
      },
      {
        key: `${row}-up`,
        label: 'Move up',
        disabled: home === 0,
        patch: {homeRows: changeHomeRows(rows, home, 'up')},
      },
      {
        key: `${row}-down`,
        label: 'Move down',
        disabled: home === rows.length - 1,
        patch: {homeRows: changeHomeRows(rows, home, 'down')},
      },
    ];
  }
  if (row === 'monogram-color')
    return PALETTE.map(([hex, name]) => ({
      key: `color-${hex.slice(1)}`,
      label: name,
      selected: hex.toLowerCase() === s.color?.toLowerCase(),
      patch: {color: hex},
    }));
  return [];
}

const firstRow = (rows: SettingRow[]) => rows.find((r) => r.kind !== 'heading')?.key;

/** Right or Select: a section opens its rows, a row with choices opens them; else nothing. */
export function enter(nav: SettingsNav, i: RowsInput): SettingsNav {
  if (nav.level === 0) {
    const row = firstRow(sectionRows(nav.section, i));
    return row ? {level: 1, section: nav.section, row} : nav;
  }
  if (nav.level === 1 && nav.row && rowChoices(nav.row, i).length) return {...nav, level: 2};
  return nav;
}

/** Left or Back: out a level, focus returning to what opened it; none past the sections. */
export function leave(nav: SettingsNav): SettingsNav | undefined {
  if (nav.level === 2) return {...nav, level: 1};
  if (nav.level === 1) return {level: 0, section: nav.section};
  return undefined;
}

/** Focus moved to key within the panel that has it. */
export function focus(nav: SettingsNav, key: string): SettingsNav {
  if (nav.level === 0) return {level: 0, section: key as Section};
  if (nav.level === 1) return {...nav, row: key};
  return nav;
}

export interface PanelsView {
  left: 'sections' | 'rows';
  /** None when the focused item opens nothing. */
  right?: 'rows' | 'choices';
  /** The panel that takes focus; the other draws without any. */
  active: 'left' | 'right';
  /** The testID focus lands on as the level shows. */
  preferred: string;
}

export function panels(nav: SettingsNav, i: RowsInput): PanelsView {
  if (nav.level === 0)
    return {
      left: 'sections',
      right: sectionRows(nav.section, i).length ? 'rows' : undefined,
      active: 'left',
      preferred: `section-${nav.section}`,
    };
  const choices = nav.row ? rowChoices(nav.row, i) : [];
  if (nav.level === 1)
    return {
      left: 'rows',
      right: choices.length ? 'choices' : undefined,
      active: 'left',
      preferred: nav.row ?? '',
    };
  const open = choices.find((c) => c.selected) ?? choices.find((c) => !c.disabled);
  return {left: 'rows', right: 'choices', active: 'right', preferred: open?.key ?? ''};
}

/** The header's trail: Settings, then the open section, then the open row. */
export function crumbs(nav: SettingsNav, i: RowsInput): string[] {
  const out = ['Settings'];
  if (nav.level > 0) out.push(SECTIONS[nav.section].title);
  if (nav.level === 2)
    out.push(sectionRows(nav.section, i).find((r) => r.key === nav.row)?.label ?? '');
  return out;
}

export const GRID_COLUMNS = 4;

/**
 * Where a key moves focus in a grid of count discs, four to a row: Left from
 * the first column leaves the grid; the other edges hold; Up and Down keep
 * the column, landing on a shorter last row's last disc.
 */
export function gridMove(
  index: number,
  key: 'up' | 'down' | 'left' | 'right',
  count: number,
): number | 'out' {
  const col = index % GRID_COLUMNS;
  switch (key) {
    case 'left':
      return col === 0 ? 'out' : index - 1;
    case 'right':
      return col === GRID_COLUMNS - 1 || index === count - 1 ? index : index + 1;
    case 'up':
      return index >= GRID_COLUMNS ? index - GRID_COLUMNS : index;
    case 'down': {
      const below = index - col + GRID_COLUMNS;
      return below < count ? Math.min(index + GRID_COLUMNS, count - 1) : index;
    }
  }
}
