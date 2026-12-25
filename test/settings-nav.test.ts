// Settings' three levels as Roku has them: the sections, a section's rows, a
// row's choices; what each panel shows, where focus lands, and the color grid.
import type {ProfileSettings} from '../src/app/account';
import {
  enter,
  gridMove,
  leave,
  panels,
  rowChoices,
  sectionRows,
  crumbs,
  focus,
  opened,
  startAt,
  type RowsInput,
  type SettingsNav,
} from '../src/app/settings';

const settings: ProfileSettings = {
  kind: 'adult',
  color: '#6B2E5A',
  useGravatar: false,
  hideKidsContent: false,
  autoplay: true,
  skipForward: 20,
  skipBack: 10,
  introSkip: 'auto',
  creditsSkip: 'button',
  audioLanguage: 'jpn',
  homeRows: [
    {kind: 'next_up', enabled: true},
    {kind: 'on_now', enabled: false},
    {kind: 'recently_added', enabled: true},
  ],
};

const input: RowsInput = {
  name: 'Avery',
  settings,
  gravatar: true,
  remember: false,
  skipPin: false,
  skipSegments: false,
  languages: {audio: ['eng', 'jpn'], subtitle: []},
};

const keys = (rows: {key: string}[]) => rows.map((r) => r.key);
const at = (level: 0 | 1 | 2, section: SettingsNav['section'], row?: string): SettingsNav => ({
  level,
  section,
  row,
});

test('each section lists its rows; Credits, What’s new and Troubleshooting list none', () => {
  expect(keys(sectionRows('playback', input))).toEqual([
    'autoplay',
    'skip-forward',
    'skip-back',
    'audio-language',
    'subtitle-language',
  ]);
  expect(keys(sectionRows('browsing', input))).toEqual([
    'hide-kids',
    'home-rows',
    'home-next_up',
    'home-on_now',
    'home-recently_added',
  ]);
  const kid = {...input, settings: {...settings, kind: 'kid' as const}};
  expect(keys(sectionRows('browsing', kid))[0]).toBe('home-rows');
  expect(keys(sectionRows('device', input))).toEqual(['remember']);
  expect(keys(sectionRows('device', {...input, remember: true}))).toEqual(['remember', 'skip-pin']);
  for (const s of ['credits', 'troubleshooting', 'whats-new'] as const)
    expect(sectionRows(s, input)).toEqual([]);
});

test('Intros and Credits follow Skip back only while the server finds intros and credits', () => {
  const rows = sectionRows('playback', {...input, skipSegments: true});
  expect(keys(rows)).toEqual([
    'autoplay',
    'skip-forward',
    'skip-back',
    'intro-skip',
    'credits-skip',
    'audio-language',
    'subtitle-language',
  ]);
  expect(rows.find((r) => r.key === 'intro-skip')).toMatchObject({
    kind: 'choices',
    label: 'Intros',
    detail: 'What the player does in a title’s intro, once the server has found it.',
    value: 'Skip automatically',
  });
  expect(rows.find((r) => r.key === 'credits-skip')).toMatchObject({
    kind: 'choices',
    label: 'Credits',
    detail:
      'What the player does in the credits; skipping credits that run to the end goes on to what’s up next.',
    value: 'Show Skip Credits',
  });
  const kid = {...input, skipSegments: true, settings: {...settings, kind: 'kid' as const}};
  expect(keys(sectionRows('playback', kid))).toContain('credits-skip');
});

test('Intros and Credits each offer its Skip button, skipping automatically and off', () => {
  const intro = rowChoices('intro-skip', {...input, skipSegments: true});
  expect(intro.map((c) => [c.label, !!c.selected])).toEqual([
    ['Show Skip Intro', false],
    ['Skip automatically', true],
    ['Off', false],
  ]);
  expect(intro.map((c) => c.patch)).toEqual([
    {introSkip: 'button'},
    {introSkip: 'auto'},
    {introSkip: 'off'},
  ]);
  const credits = rowChoices('credits-skip', {...input, skipSegments: true});
  expect(credits.map((c) => [c.label, !!c.selected])).toEqual([
    ['Show Skip Credits', true],
    ['Skip automatically', false],
    ['Off', false],
  ]);
  expect(credits[2].patch).toEqual({creditsSkip: 'off'});
});

test('a row says its current value, a box its state', () => {
  const rows = sectionRows('playback', input);
  expect(rows.find((r) => r.key === 'skip-forward')).toMatchObject({
    kind: 'choices',
    value: '20 seconds',
  });
  expect(rows.find((r) => r.key === 'audio-language')?.value).toBe('Japanese');
  expect(rows.find((r) => r.key === 'subtitle-language')?.value).toBe('Default');
  expect(rows.find((r) => r.key === 'autoplay')).toMatchObject({kind: 'toggle', on: true});
});

// Server setting x the adult's switch x kind, as avatarControls decides.
test.each([
  ['an adult with Gravatar on', true, 'adult', true, ['account-heading', 'use-gravatar']],
  [
    'an adult with Gravatar off',
    true,
    'adult',
    false,
    ['account-heading', 'use-gravatar', 'monogram-color'],
  ],
  ['an adult on a server without it', false, 'adult', true, ['account-heading', 'monogram-color']],
  ['a kid', true, 'kid', true, ['account-heading', 'monogram-color']],
] as const)('Account for %s', (_, gravatar, kind, useGravatar, expected) => {
  const rows = sectionRows('account', {
    ...input,
    gravatar,
    settings: {...settings, kind, useGravatar},
  });
  expect(keys(rows)).toEqual(expected);
  expect(rows[0]).toMatchObject({kind: 'heading', label: 'Avery'});
  const color = rows.find((r) => r.key === 'monogram-color');
  if (color) expect(color).toMatchObject({kind: 'choices', color: '#6B2E5A'});
});

test('Household lists its name, then adults and kids under headings, each read-only', () => {
  const p = (id: string, name: string, kind: 'adult' | 'kid') =>
    ({id, name, kind, pending: false, hasPin: false} as never);
  const rows = sectionRows('household', {
    ...input,
    household: {name: 'Avery’s', adults: [p('1', 'Avery', 'adult')], kids: [p('3', 'Sam', 'kid')]},
  });
  expect(rows.map((r) => [r.key, r.kind])).toEqual([
    ['household-name', 'info'],
    ['adults', 'heading'],
    ['member-1', 'info'],
    ['kids', 'heading'],
    ['member-3', 'info'],
  ]);
});

test('a row’s choices: skip amounts, languages, Home row actions and colors, each with what it saves', () => {
  const skips = rowChoices('skip-forward', input);
  expect(skips.map((c) => [c.label, !!c.selected])).toEqual([
    ['10 seconds', false],
    ['20 seconds', true],
    ['30 seconds', false],
    ['60 seconds', false],
  ]);
  expect(skips[3].patch).toEqual({skipForwardSeconds: 60});
  expect(rowChoices('skip-back', input)[1].patch).toEqual({skipBackSeconds: 20});

  const audio = rowChoices('audio-language', input);
  expect(audio.map((c) => c.key)).toEqual(['language-default', 'language-eng', 'language-jpn']);
  expect(audio.find((c) => c.selected)?.key).toBe('language-jpn');
  expect(audio[0].patch).toEqual({audioLanguage: ''});
  expect(rowChoices('subtitle-language', input).map((c) => c.key)).toEqual(['language-default']);

  const first = rowChoices('home-next_up', input);
  expect(first.map((c) => [c.key, !!c.disabled])).toEqual([
    ['home-next_up-show', false],
    ['home-next_up-up', true],
    ['home-next_up-down', false],
  ]);
  expect(first[0].on).toBe(true);
  expect(first[0].patch.homeRows?.[0]).toEqual({kind: 'next_up', enabled: false});
  expect(rowChoices('home-on_now', input)[1].patch.homeRows?.map((r) => r.kind)).toEqual([
    'on_now',
    'next_up',
    'recently_added',
  ]);
  expect(rowChoices('home-recently_added', input)[2].disabled).toBe(true);

  const colors = rowChoices('monogram-color', input);
  expect(colors).toHaveLength(8);
  expect(colors.find((c) => c.selected)?.key).toBe('color-6B2E5A');
  expect(colors[0].patch.color).toMatch(/^#/);
  for (const row of ['autoplay', 'use-gravatar', 'remember', 'member-1', 'home-rows'])
    expect(rowChoices(row, input)).toEqual([]);
});

test('Right or Select moves in a level: a section to its first row, a row with choices to them', () => {
  expect(enter(at(0, 'playback'), input)).toEqual(at(1, 'playback', 'autoplay'));
  // A heading is no row to stand on.
  expect(enter(at(0, 'account'), input)).toEqual(at(1, 'account', 'use-gravatar'));
  expect(enter(at(0, 'browsing'), input)).toEqual(at(1, 'browsing', 'hide-kids'));
  expect(enter(at(1, 'playback', 'skip-back'), input)).toEqual(at(2, 'playback', 'skip-back'));
  // A box toggles where it is; a section with a screen of its own opens nothing here.
  expect(enter(at(1, 'playback', 'autoplay'), input)).toEqual(at(1, 'playback', 'autoplay'));
  expect(enter(at(0, 'credits'), input)).toEqual(at(0, 'credits'));
  expect(enter(at(2, 'playback', 'skip-back'), input)).toEqual(at(2, 'playback', 'skip-back'));
});

test('Left or Back moves out a level, keeping where it came from, and leaves from the sections', () => {
  expect(leave(at(2, 'playback', 'skip-back'))).toEqual(at(1, 'playback', 'skip-back'));
  expect(leave(at(1, 'playback', 'skip-back'))).toEqual(at(0, 'playback'));
  expect(leave(at(0, 'playback'))).toBeUndefined();
});

test('focus moving within the focused panel follows it; the right panel’s keeps the row', () => {
  expect(focus(at(0, 'browsing'), 'device')).toEqual(at(0, 'device'));
  expect(focus(at(1, 'playback', 'autoplay'), 'skip-back')).toEqual(at(1, 'playback', 'skip-back'));
  expect(focus(at(2, 'playback', 'skip-back'), 'skip-back-30')).toEqual(
    at(2, 'playback', 'skip-back'),
  );
});

test('what each panel shows, which is focusable, and where focus lands', () => {
  const show = (nav: SettingsNav) => panels(nav, input);
  expect(show(at(0, 'playback'))).toEqual({
    left: 'sections',
    right: 'rows',
    active: 'left',
    preferred: 'section-playback',
  });
  // No preview for a section of its own screen.
  expect(show(at(0, 'credits')).right).toBeUndefined();
  expect(show(at(1, 'playback', 'skip-back'))).toEqual({
    left: 'rows',
    right: 'choices',
    active: 'left',
    preferred: 'skip-back',
  });
  // A box opens nothing to preview.
  expect(show(at(1, 'playback', 'autoplay')).right).toBeUndefined();
  // Open, the list takes focus on its checked choice, else its first.
  expect(show(at(2, 'playback', 'skip-forward'))).toEqual({
    left: 'rows',
    right: 'choices',
    active: 'right',
    preferred: 'skip-forward-20',
  });
  expect(show(at(2, 'browsing', 'home-on_now')).preferred).toBe('home-on_now-show');
  expect(show(at(2, 'account', 'monogram-color')).preferred).toBe('color-6B2E5A');
});

test('the header’s trail names the levels open', () => {
  expect(crumbs(at(0, 'playback'), input)).toEqual(['Settings']);
  expect(crumbs(at(1, 'playback', 'skip-back'), input)).toEqual(['Settings', 'Playback']);
  expect(crumbs(at(2, 'playback', 'skip-forward'), input)).toEqual([
    'Settings',
    'Playback',
    'Skip forward',
  ]);
});

test('the color grid moves in two dimensions, four to a row, and Left from its first column leaves', () => {
  // 0 1 2 3
  // 4 5 6 7
  // 8 9
  const move = (i: number, key: 'up' | 'down' | 'left' | 'right') => gridMove(i, key, 10);
  expect(move(5, 'left')).toBe(4);
  expect(move(4, 'left')).toBe('out');
  expect(move(0, 'left')).toBe('out');
  expect(move(5, 'right')).toBe(6);
  expect(move(3, 'right')).toBe(3);
  expect(move(9, 'right')).toBe(9);
  expect(move(1, 'up')).toBe(1);
  expect(move(6, 'up')).toBe(2);
  expect(move(1, 'down')).toBe(5);
  // A shorter last row: Down keeps the column where it can, else lands on that row's last.
  expect(move(5, 'down')).toBe(9);
  expect(move(7, 'down')).toBe(9);
  expect(move(9, 'down')).toBe(9);
  expect(gridMove(6, 'down', 8)).toBe(6);
});

test('Settings starts on its first section, or once on the one whose screen it opened', () => {
  expect(startAt('browsing')).toEqual({level: 0, section: 'browsing'});
  opened('troubleshooting');
  expect(startAt('browsing')).toEqual({level: 0, section: 'troubleshooting'});
  expect(startAt('browsing')).toEqual({level: 0, section: 'browsing'});
});
