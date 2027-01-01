// The account screens drawn for Avery (1), an adult of household 7 with Sam
// (3), a kid; Fran (9) of another household is only visiting.
import type {Schemas} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {registered, remote} from '@amazon-devices/react-native-kepler';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react-native';
import React from 'react';
import {Image, ScrollView, StyleSheet, Text} from 'react-native';
import type {AppModel, Profile} from '../src/app/model';
import {ActionQueue} from '../src/sync/queue';
import type {SyncSession} from '../src/sync/session';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useStack} from '../src/ui/nav';
import * as accountApp from '../src/app/account';
import {changelog} from '../src/app/account';
import * as account from '../src/ui/screens/account';
import * as parts from '../src/ui/screens/account/parts';
import entries from '../changelog-vega.json';
import {Icon} from '../src/ui/icon';
import {colors} from '../src/ui/theme';
import {pressBack, trapBack} from './support/back';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, account as insertAccount, poke, uid} from './support/fixture';
import {imageSource} from '../src/app/model';
import {ok, serverUrl} from '@rabbit-ears/core';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

const person = (n: number, name: string, extra: object = {}) =>
  ({id: uid(n), name, kind: 'adult', pending: false, hasPin: false, ...extra} as Profile);

const avery = person(1, 'Avery');
const profiles = [avery, person(3, 'Sam', {kind: 'kid'}), person(9, 'Fran', {present: true})];

async function appModel(active: Profile = avery, extra: object = {}) {
  const replica = await fixture.v1(async (db) => {
    await insertAccount(db, 1, 'Avery');
    await insertAccount(db, 3, 'Sam', 'kid');
  });
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  const kept = new Map<string, string>();
  const storage = {
    get: (k: string) => kept.get(k),
    set: (k: string, v?: string) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
  };
  const memory = new accountApp.ProfileMemory(storage, `${BASE} ${uid(1)}`);
  const calls: string[] = [];
  const model = {
    api: server.api(),
    base: BASE,
    profile: active,
    me: {
      device: {id: uid(30), name: 'Living room'},
      household: {id: uid(7), name: 'Avery’s'},
      activeProfileId: active.id,
      profiles,
    } as unknown as Schemas['Me'],
    session: {replica, queue, engine: {}} as unknown as SyncSession,
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    readHealth: () => ok(server.api().GET('/health')),
    refreshProfile: async () => {
      calls.push('refresh');
      // The server answers /me with the picture Gravatar now stands in with.
      model.profile = {...model.profile, avatarUrl: '/avatars/avery-gravatar'} as Profile;
    },
    fail: (_: string, e: unknown) => {
      throw e;
    },
    reporter: {recent: [], version: '0.51.0'},
    storage,
    memory,
    switchProfile: async () => {
      calls.push('switch');
    },
    signOut: async () => {
      calls.push('signOut');
    },
    clearLocalData: async () => {
      calls.push('clear');
    },
    ...extra,
  } as unknown as AppModel;
  return {model, replica, calls, memory};
}

function Pushed() {
  const stack = useStack();
  return <Text testID="pushed">{JSON.stringify(stack)}</Text>;
}

const mount = (model: AppModel, ui: React.ReactNode) =>
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        {ui}
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );

const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

const groupsShown = () =>
  screen.getAllByTestId(/^group-\d$/).map((g) =>
    within(g)
      .getAllByTestId(/^section-/)
      .map((r) => r.props.testID.slice(8)),
  );

test('Settings lists an adult’s sections in three groups, without a summary, and opens What’s new', async () => {
  const {model} = await appModel();
  mount(model, <account.Preferences />);
  expect(await screen.findByText('Settings')).toBeTruthy();
  // The avatar beside the title and the profile's name; the groups ruled apart in one panel.
  const header = within(screen.getByTestId('settings-header'));
  expect(header.getByLabelText('Avery')).toBeTruthy();
  expect(header.getByText('Avery')).toBeTruthy();
  const left = within(screen.getByTestId('panel-left'));
  expect(left.getAllByTestId(/^group-\d$/)).toHaveLength(3);
  expect(left.getAllByTestId('group-rule')).toHaveLength(2);
  expect(groupsShown()).toEqual([
    ['browsing', 'playback'],
    ['account', 'household', 'device'],
    ['credits', 'troubleshooting', 'whats-new'],
  ]);
  for (const t of ['Browsing', 'Account', 'Household', 'This TV', 'Credits', 'What’s new'])
    expect(screen.getByText(t)).toBeTruthy();
  // A glyph colored by its group, then the row's chevron.
  const glyph = (s: string) =>
    within(screen.getByTestId(`section-${s}`))
      .UNSAFE_getAllByType(Icon)
      .map((i) => [i.props.name, i.props.color]);
  const [blue, gold, grey] = ['#7fb0e8', '#f2b33d', '#c7c7cc'];
  const chevron = ['chevron-right', expect.anything()];
  expect(glyph('browsing')).toEqual([['layout-grid', blue], chevron]);
  expect(glyph('playback')[0]).toEqual(['circle-play', blue]);
  expect(glyph('account')[0]).toEqual(['circle-user-round', gold]);
  expect(glyph('household')[0]).toEqual(['house', gold]);
  expect(glyph('device')[0]).toEqual(['tv', gold]);
  expect(glyph('credits')[0]).toEqual(['scroll-text', grey]);
  expect(glyph('troubleshooting')[0]).toEqual(['wrench', grey]);
  expect(glyph('whats-new')[0]).toEqual(['sparkles', grey]);
  expect(screen.queryByText('Preferences')).toBeNull();
  expect(screen.queryByText(/Kids’ content|s ahead/)).toBeNull();
  fireEvent.press(screen.getByTestId('section-whats-new'));
  expect(pushed()).toEqual([{name: 'whats-new'}]);
});

// Switching profile and signing out are the profile menu's, as on the other TV clients.
test('Settings gives a kid Account alone of its group', async () => {
  const {model} = await appModel(profiles[1]);
  mount(model, <account.Preferences />);
  expect(await screen.findByText('Playback')).toBeTruthy();
  expect(groupsShown()).toEqual([
    ['browsing', 'playback'],
    ['account'],
    ['credits', 'troubleshooting', 'whats-new'],
  ]);
  for (const t of ['Household', 'This TV', 'Switch profile', 'Sign out'])
    expect(screen.queryByText(t)).toBeNull();
  fireEvent.press(screen.getByTestId('section-browsing'));
  expect(await screen.findByText('Home rows')).toBeTruthy();
  expect(screen.queryByText('Hide kids’ content')).toBeNull();
});

test('Credits opens its own screen', async () => {
  const {model} = await appModel();
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-credits'));
  expect(pushed()).toEqual([{name: 'credits'}]);
});

// Server setting x the adult's switch x kind: which of the two controls the Account page offers.
test.each([
  ['the server offers Gravatar and the adult’s switch is on', true, true, 'adult', true, false],
  ['the server offers Gravatar and the adult’s switch is off', true, false, 'adult', true, true],
  ['the server has no Gravatar and the adult’s switch is on', false, true, 'adult', false, true],
  ['the server has no Gravatar and the adult’s switch is off', false, false, 'adult', false, true],
  ['a kid, with the server offering Gravatar', true, true, 'kid', false, true],
  ['a kid, with the server not offering it', false, true, 'kid', false, true],
])('Account: %s', async (_, server_, useGravatar, kind, gravatar, picker) => {
  const who = kind === 'kid' ? profiles[1] : avery;
  const {model, replica} = await appModel(who);
  await poke(replica, (db) =>
    db.run("UPDATE account SET no_gravatar = ? WHERE name = 'Avery'", [Number(!useGravatar)]),
  );
  (model.me as {gravatar: boolean}).gravatar = server_;
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-account'));
  expect(await screen.findByTestId('account-avatar')).toBeTruthy();
  // The trail replaces the header's avatar; the panel opens on the avatar beside the name.
  expect(within(screen.getByTestId('settings-crumbs')).getByText('Account')).toBeTruthy();
  expect(screen.queryByTestId('settings-header')).toBeNull();
  const left = within(screen.getByTestId('panel-left'));
  expect(left.getByTestId('account-avatar')).toBeTruthy();
  expect(left.getByText(who.name)).toBeTruthy();
  expect(!!left.queryByTestId('use-gravatar')).toBe(gravatar);
  expect(!!left.queryByTestId('monogram-color')).toBe(picker);
  expect(screen.queryByText(/Shows the picture linked/)).toBeNull();
  // On TVs Account holds the avatar's controls alone.
  for (const t of ['Password', 'PIN', 'Delete account']) expect(screen.queryByText(t)).toBeNull();
});

test('Account: the Gravatar switch saves at once and brings the color picker back', async () => {
  const {model, replica} = await appModel(avery);
  (model.me as {gravatar: boolean}).gravatar = true;
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-account'));
  expect(await screen.findByLabelText('Use Gravatar, On')).toBeTruthy();
  expect(screen.queryByText('Monogram color')).toBeNull();
  fireEvent.press(screen.getByTestId('use-gravatar'));
  expect(await screen.findByLabelText('Use Gravatar, Off')).toBeTruthy();
  expect(screen.getByText('Monogram color')).toBeTruthy();
  const [row] = await replica.read((db) =>
    db.all('SELECT no_gravatar FROM account WHERE name = ?', ['Avery']),
  );
  expect(row).toEqual({no_gravatar: 1});
  const [action] = await replica.read((db) => db.all('SELECT body FROM queue.action'));
  expect(JSON.parse(String(action.body))).toEqual({useGravatar: false});
});

test('Account: the Gravatar switch refetches the profile, so the avatar shows its new picture', async () => {
  const {model, replica, calls} = await appModel(avery);
  server.on('POST /sync/actions', (_, body) => {
    calls.push('sent');
    const {actions} = body as {actions: {id: string}[]};
    return {body: {results: actions.map((a) => ({id: a.id, result: 'applied'}))}};
  });
  await poke(replica, (db) => db.run("UPDATE account SET no_gravatar = 1 WHERE name = 'Avery'"));
  (model.me as {gravatar: boolean}).gravatar = true;
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-account'));
  expect(await screen.findByLabelText('Use Gravatar, Off')).toBeTruthy();
  expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
  fireEvent.press(screen.getByTestId('use-gravatar'));
  expect(await screen.findByLabelText('Use Gravatar, On')).toBeTruthy();
  await waitFor(() =>
    expect(screen.UNSAFE_getByType(Image).props.source.uri).toMatch(/avery-gravatar$/),
  );
  // /me is read after the server has the change, or it answers with the old one.
  expect(calls).toEqual(['sent', 'refresh']);
});

test('Account: a save the server does not derive from keeps the model’s profile, with no /me read', async () => {
  const {model, calls} = await appModel(avery);
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  fireEvent.press(await screen.findByTestId('autoplay'));
  await waitFor(() => expect(screen.getByLabelText('Autoplay, Off')).toBeTruthy());
  expect(model.profile?.autoplay).toBe(false);
  expect(calls).toEqual([]);
});

test('Account: a kid picks their own color from the grid of discs', async () => {
  const {model, replica} = await appModel(profiles[1]);
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-account'));
  fireEvent.press(await screen.findByTestId('monogram-color'));
  const grid = await screen.findByTestId('color-grid');
  // Indigo Teal Rust Violet / Ochre Blue Plum Olive: Right twice and Down reach Plum.
  fireEvent(grid, 'focus');
  for (const key of ['right', 'right', 'down'])
    act(() => remote({eventType: key, eventKeyAction: 0}));
  expect(screen.getByLabelText('Plum')).toBeTruthy();
  fireEvent.press(grid);
  // The grid stays open, Plum ticked and still ringed.
  expect(await screen.findByLabelText('Plum, selected')).toBeTruthy();
  expect(within(screen.getByTestId('color-6B2E5A')).UNSAFE_getByType(Icon).props.name).toBe(
    'check',
  );
  await waitFor(async () =>
    expect(
      await replica.read((db) => db.all('SELECT color FROM account WHERE name = ?', ['Sam'])),
    ).toEqual([{color: '#6B2E5A'}]),
  );
  const [action] = await replica.read((db) => db.all('SELECT body FROM queue.action'));
  expect(JSON.parse(String(action.body))).toEqual({color: '#6B2E5A'});
});

test('Troubleshooting offers a kid none of its clear actions', async () => {
  const {model} = await appModel(profiles[1]);
  server.on('GET /health', () => ({
    body: {status: 'ok', version: '0.51.0', setupRequired: false, passwordReset: false},
  }));
  mount(model, <account.Troubleshooting />);
  expect(await screen.findByText('Send to server log')).toBeTruthy();
  for (const t of ['Clear cached data', 'Reset']) expect(screen.queryByText(t)).toBeNull();
  expect(screen.queryByTestId('troubleshooting-separator')).toBeNull();
});

test('a Playback setting saves at once, in the replica and in the queue, and the page shows it', async () => {
  const {model, replica} = await appModel();
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  expect(await screen.findByText('Autoplay')).toBeTruthy();
  fireEvent.press(screen.getByTestId('autoplay'));
  await waitFor(() => expect(screen.getByLabelText('Autoplay, Off')).toBeTruthy());
  // Skip forward opens its four amounts; the one chosen saves and stays marked.
  fireEvent.press(screen.getByTestId('skip-forward'));
  fireEvent.press(await screen.findByTestId('skip-forward-20'));
  await waitFor(() => expect(screen.getByLabelText('20 seconds')).toBeTruthy());
  expect(
    within(screen.getByTestId('skip-forward-20'))
      .UNSAFE_getAllByType(Icon)
      .map((i) => i.props.name),
  ).toEqual(['check']);
  fireEvent(screen.getByTestId('skip-forward-20'), 'focus');
  act(() => remote({eventType: 'left', eventKeyAction: 0}));
  expect(await screen.findByLabelText('Skip forward, 20 seconds')).toBeTruthy();
  const [row] = await replica.read((db) =>
    db.all('SELECT no_autoplay, skip_forward_seconds FROM account WHERE name = ?', ['Avery']),
  );
  expect(row).toEqual({no_autoplay: 1, skip_forward_seconds: 20});
  const queued = await replica.read((db) =>
    db.all('SELECT operation_id FROM queue.action ORDER BY seq'),
  );
  expect(queued.map((q) => q.operation_id)).toEqual([
    'setProfilePreferences',
    'setProfilePreferences',
  ]);
});

test('Settings: a focus move draws again only the rows it touches and registers no key handler', async () => {
  const {model} = await appModel();
  const drawn = jest.spyOn(parts, 'Row');
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  expect(await screen.findByText('Autoplay')).toBeTruthy();
  fireEvent(screen.getByTestId('autoplay'), 'focus');
  drawn.mockClear();
  const registrations = registered.count;
  fireEvent(screen.getByTestId('skip-forward'), 'focus');
  expect(screen.getByLabelText('Skip forward, 10 seconds')).toBeTruthy();
  // The right panel previews the focused row's choices; the left rows other than the two focus left and reached stay.
  const redrawn = drawn.mock.calls
    .map(([p]) => p.testID ?? '')
    .filter((id) => !id.startsWith('preview-'));
  expect(redrawn.sort()).toEqual(['autoplay', 'skip-forward']);
  expect(registered.count).toBe(registrations);
});

test('Settings: a replaced profile object, the same profile, does not read the settings again', async () => {
  const listeners = new Set<() => void>();
  const {model} = await appModel(avery, {
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  });
  const read = jest.spyOn(accountApp, 'readProfile');
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  expect(await screen.findByText('Autoplay')).toBeTruthy();
  read.mockClear();
  model.profile = {...model.profile} as Profile;
  act(() => listeners.forEach((l) => l()));
  expect(screen.getByText('Autoplay')).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
});

test('Intros and Credits show only while the server finds them, for a kid too, and save at once', async () => {
  const off = await appModel();
  const first = mount(off.model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  expect(await screen.findByText('Autoplay')).toBeTruthy();
  expect(screen.queryByText('Intros')).toBeNull();
  expect(screen.queryByText('Credits')).toBeNull();
  first.unmount();

  const {model, replica} = await appModel(profiles[1]);
  model.me!.skipSegments = true;
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  expect(await screen.findByLabelText('Intros, Show Skip Intro')).toBeTruthy();
  expect(screen.getByLabelText('Credits, Show Skip Credits')).toBeTruthy();
  fireEvent.press(screen.getByTestId('intro-skip'));
  fireEvent.press(await screen.findByTestId('intro-skip-auto'));
  await waitFor(async () =>
    expect(
      await replica.read((db) =>
        db.all('SELECT intro_skip, credits_skip FROM account WHERE name = ?', ['Sam']),
      ),
    ).toEqual([{intro_skip: 'auto', credits_skip: null}]),
  );
  fireEvent(screen.getByTestId('intro-skip-auto'), 'focus');
  act(() => remote({eventType: 'left', eventKeyAction: 0}));
  expect(await screen.findByLabelText('Intros, Skip automatically')).toBeTruthy();
});

test('a refused save is shown under the settings', async () => {
  const {model} = await appModel(avery, {session: undefined});
  server.on(`PUT /profiles/${uid(1)}/preferences`, () => ({
    status: 403,
    body: {code: 'forbidden', message: 'Not yours.'},
  }));
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  fireEvent.press(await screen.findByTestId('autoplay'));
  expect(await screen.findByText('Not yours.')).toBeTruthy();
});

test('the language picker lists the library’s languages and saves the one chosen', async () => {
  const {model, replica} = await appModel();
  server.on('GET /track-languages', () => ({body: {audio: ['eng', 'jpn'], subtitle: []}}));
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-playback'));
  fireEvent.press(await screen.findByTestId('audio-language'));
  expect(await screen.findByTestId('language-jpn')).toBeTruthy();
  fireEvent.press(screen.getByTestId('language-jpn'));
  await waitFor(async () =>
    expect(
      await replica.read((db) =>
        db.all('SELECT audio_language FROM account WHERE name = ?', ['Avery']),
      ),
    ).toEqual([{audio_language: 'jpn'}]),
  );
  fireEvent(screen.getByTestId('language-jpn'), 'focus');
  act(() => remote({eventType: 'left', eventKeyAction: 0}));
  expect(await screen.findByLabelText('Audio language, Japanese')).toBeTruthy();
});

test('Home rows turn off and move, and Continue watching is not among them', async () => {
  const {model, replica} = await appModel();
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-browsing'));
  expect(await screen.findByText('Continue watching is always first.')).toBeTruthy();
  expect(screen.queryByTestId('home-continue_watching')).toBeNull();
  // A Home row opens its actions: Show on Home, Move up, Move down.
  fireEvent.press(screen.getByTestId('home-next_up'));
  fireEvent.press(await screen.findByTestId('home-next_up-show'));
  await waitFor(() => expect(screen.getByLabelText('Show on Home, Off')).toBeTruthy());
  fireEvent(screen.getByTestId('home-next_up-show'), 'focus');
  act(() => remote({eventType: 'left', eventKeyAction: 0}));
  expect(await screen.findByLabelText('Next up, Off')).toBeTruthy();
  fireEvent.press(screen.getByTestId('home-on_now'));
  fireEvent.press(await screen.findByTestId('home-on_now-up'));
  await waitFor(async () =>
    expect(
      (
        await replica.read((db) => db.all('SELECT kind FROM home_row ORDER BY position'))
      ).map((r) => r.kind),
    ).toEqual(['on_now', 'next_up', 'occasion', 'recently_added', 'new_videos']),
  );
  // The actions stay open on the row where it now is, which can move up no more.
  await waitFor(() =>
    expect(screen.getByTestId('home-on_now-up').props.accessibilityState?.disabled).toBe(true),
  );
});

test('This TV remembers the profile and then offers to skip its PIN', async () => {
  const {model, memory} = await appModel();
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-device'));
  expect(screen.queryByTestId('skip-pin')).toBeNull();
  fireEvent.press(await screen.findByTestId('remember'));
  expect(memory.remember).toBe(true);
  fireEvent.press(await screen.findByTestId('skip-pin'));
  expect(memory.skipPin).toBe(true);
  fireEvent.press(screen.getByTestId('remember'));
  expect(memory.skipPin).toBe(false);
  expect(screen.queryByTestId('skip-pin')).toBeNull();
});

test('Household lists the device household’s adults and kids, and not an adult who only visits', async () => {
  const {model} = await appModel();
  mount(model, <account.Preferences />);
  fireEvent.press(await screen.findByTestId('section-household'));
  expect(await screen.findByText('Avery’s')).toBeTruthy();
  expect(screen.getByText('Avery')).toBeTruthy();
  expect(screen.getByText('Sam')).toBeTruthy();
  expect(screen.queryByText('Fran')).toBeNull();
});

const key = (eventType: string) => act(() => remote({eventType, eventKeyAction: 0}));
const preferred = (id: string) => screen.getByTestId(id).props.hasTVPreferredFocus;

describe('Settings’ levels', () => {
  trapBack();

  test('the dimmed panel previews the focused section and takes no focus; Credits has none', async () => {
    const {model} = await appModel();
    mount(model, <account.Preferences />);
    fireEvent(await screen.findByTestId('section-playback'), 'focus');
    const right = await screen.findByTestId('panel-right');
    expect(StyleSheet.flatten(right.props.style).opacity).toBe(0.55);
    expect(within(right).getByTestId('preview-autoplay')).toBeTruthy();
    expect(within(right).getAllByText('10 seconds')).toHaveLength(2);
    expect(within(right).queryAllByRole('button')).toHaveLength(0);
    fireEvent(screen.getByTestId('section-credits'), 'focus');
    expect(screen.queryByTestId('panel-right')).toBeNull();
  });

  test('Right moves in, Left and Back move out to where they came from, and Back then leaves', async () => {
    const {model} = await appModel();
    mount(model, <account.Preferences />);
    fireEvent(await screen.findByTestId('section-playback'), 'focus');
    key('right');
    expect(await screen.findByTestId('autoplay')).toBeTruthy();
    expect(screen.getByTestId('settings-crumbs')).toBeTruthy();
    expect(preferred('autoplay')).toBe(true);
    // A row's choices preview, dimmed, as it takes focus; a box has none.
    expect(screen.queryByTestId('panel-right')).toBeNull();
    fireEvent(screen.getByTestId('skip-back'), 'focus');
    expect(
      within(screen.getByTestId('panel-right')).getByTestId('preview-skip-back-10'),
    ).toBeTruthy();
    expect(within(screen.getByTestId('choices-heading')).getByText('Skip back')).toBeTruthy();
    key('right');
    // Open, the list has focus on its checked choice, under the row's name in the accent.
    expect(await screen.findByTestId('skip-back-10')).toBeTruthy();
    expect(preferred('skip-back-10')).toBe(true);
    const trail = within(screen.getByTestId('settings-crumbs'));
    expect(trail.getByText('Settings')).toBeTruthy();
    expect(trail.getByText('Playback')).toBeTruthy();
    expect(StyleSheet.flatten(trail.getByText('Skip back').props.style).color).toBe(colors.accent);
    const heading = within(screen.getByTestId('choices-heading'));
    expect(heading.UNSAFE_getByType(Icon).props.name).toBe('chevron-left');
    expect(StyleSheet.flatten(screen.getByTestId('panel-right').props.style).opacity).toBe(
      undefined,
    );
    // The rows stay, drawn without focus.
    expect(screen.getByTestId('preview-skip-back')).toBeTruthy();
    expect(screen.queryByTestId('skip-back')).toBeNull();
    pressBack();
    expect(await screen.findByTestId('skip-back')).toBeTruthy();
    expect(preferred('skip-back')).toBe(true);
    fireEvent(screen.getByTestId('skip-back'), 'focus');
    key('left');
    expect(await screen.findByTestId('section-playback')).toBeTruthy();
    expect(preferred('section-playback')).toBe(true);
    expect(screen.getByTestId('settings-header')).toBeTruthy();
    pressBack();
    expect(screen.getByTestId('section-playback')).toBeTruthy();
  });

  test('Right on Credits opens its screen', async () => {
    const {model} = await appModel();
    mount(model, <account.Preferences />);
    fireEvent(await screen.findByTestId('section-credits'), 'focus');
    key('right');
    expect(pushed()).toEqual([{name: 'credits'}]);
  });

  // The pushed screen takes Settings down; Back draws it again.
  test.each(['credits', 'whats-new', 'troubleshooting'])(
    'Back from %s returns to the sections with it focused',
    async (section) => {
      const {model} = await appModel();
      const shown = mount(model, <account.Preferences />);
      fireEvent.press(await screen.findByTestId(`section-${section}`));
      expect(pushed()).toEqual([{name: section}]);
      shown.unmount();
      mount(model, <account.Preferences />);
      expect(await screen.findByTestId('settings-header')).toBeTruthy();
      await waitFor(() => expect(preferred(`section-${section}`)).toBe(true));
      expect(preferred('section-browsing')).toBe(false);
      // Taken once: Settings opened afresh starts on its first section.
      screen.unmount();
      mount(model, <account.Preferences />);
      await waitFor(() => expect(preferred('section-browsing')).toBe(true));
    },
  );

  test('the color grid opens on the current color and Left from its first column moves out', async () => {
    const {model, replica} = await appModel(profiles[1]);
    await poke(replica, (db) => db.run("UPDATE account SET color = '#2E5B8A' WHERE name = 'Sam'"));
    mount(model, <account.Preferences />);
    fireEvent.press(await screen.findByTestId('section-account'));
    fireEvent.press(await screen.findByTestId('monogram-color'));
    const grid = await screen.findByTestId('color-grid');
    expect(screen.getByLabelText('Blue, selected')).toBeTruthy();
    fireEvent(grid, 'focus');
    key('left');
    expect(screen.getByLabelText('Ochre')).toBeTruthy();
    // Up from the top row holds.
    key('up');
    key('up');
    expect(screen.getByLabelText('Indigo')).toBeTruthy();
    key('left');
    expect(await screen.findByTestId('monogram-color')).toBeTruthy();
    expect(screen.queryByTestId('color-grid')).toBeNull();
    expect(preferred('monogram-color')).toBe(true);
  });
});

test('What’s new shows the bundled changelog', () => {
  render(<account.WhatsNew />);
  expect(screen.getByText('What’s new')).toBeTruthy();
  const [newest] = changelog(entries);
  expect(screen.getByText(newest.date)).toBeTruthy();
  expect(screen.getByText(`•  ${newest.changes[0]}`)).toBeTruthy();
});

test('Troubleshooting shows the details, sends them, and asks before it clears', async () => {
  const {model, calls, memory} = await appModel();
  memory.remember = true;
  server.on('GET /health', () => ({
    body: {status: 'ok', version: '0.51.0', setupRequired: false, passwordReset: false},
  }));
  server.on('POST /client-errors', () => ({status: 204}));
  mount(model, <account.Troubleshooting />);
  expect(await screen.findByText('Server version')).toBeTruthy();
  expect(screen.getByText('Living room · ' + uid(30))).toBeTruthy();
  fireEvent.press(screen.getByTestId('send'));
  expect(await screen.findByText('Sent to your server')).toBeTruthy();
  expect(server.paths('POST')).toEqual(['/client-errors']);

  fireEvent.press(screen.getByTestId('clear-reset'));
  expect(await screen.findByText('Reset this Fire TV?')).toBeTruthy();
  fireEvent.press(screen.getByText('Cancel'));
  expect(await screen.findByText('Send to server log')).toBeTruthy();
  expect(calls).toEqual([]);

  fireEvent.press(screen.getByTestId('clear-reset'));
  fireEvent.press(await screen.findByText('Reset'));
  await waitFor(() => expect(calls).toEqual(['signOut']));
  expect(memory.remember).toBe(false);
});

test('Troubleshooting sets its destructive rows in red below a separator, with room for a row’s lift', async () => {
  const {model} = await appModel();
  server.on('GET /health', () => ({
    body: {status: 'ok', version: '0.51.0', setupRequired: false, passwordReset: false},
  }));
  mount(model, <account.Troubleshooting />);
  await screen.findByText('Clear cached data');
  const color = (t: string) => StyleSheet.flatten(screen.getByText(t).props.style).color;
  expect(color('Clear cached data')).toBe(colors.error);
  expect(color('Reset')).toBe(colors.error);
  expect(color('Send to server log')).not.toBe(colors.error);
  const tree = JSON.stringify(screen.toJSON());
  const at = (id: string) => tree.indexOf(id);
  expect(at('troubleshooting-separator')).toBeGreaterThan(at('Send to server log'));
  expect(at('troubleshooting-separator')).toBeLessThan(at('Clear cached data'));
  expect(at('Clear cached data')).toBeLessThan(at('Reset'));
  // A focused row lifts past its edges; the list's clip must leave it room, or its label is cut off.
  const list = screen.UNSAFE_getByType(ScrollView);
  expect(StyleSheet.flatten(list.props.contentContainerStyle).paddingHorizontal).toBeGreaterThan(0);
});

test('Clear cached data waits for the server and, once confirmed, loads the library again', async () => {
  const {model, calls} = await appModel();
  server.on('GET /health', () => ({
    body: {status: 'ok', version: '0.51.0', setupRequired: false, passwordReset: false},
  }));
  mount(model, <account.Troubleshooting />);
  fireEvent.press(await screen.findByTestId('clear-cache'));
  fireEvent.press(await screen.findByText('Clear'));
  await waitFor(() => expect(calls).toEqual(['clear']));
});

test('household choice asks which household, their own first, and sends the one picked', async () => {
  const choose = jest.fn(() => Promise.resolve());
  render(
    <account.HouseholdChoiceScreen
      households={[
        {id: uid(7), name: 'Avery’s house'},
        {id: uid(8), name: 'The Joneses'},
      ]}
      name="Den"
      plain
      choose={choose}
    />,
  );
  expect(screen.getByText('Which household is this Fire TV in?')).toBeTruthy();
  // Under the server's brand, as every signed-out page.
  expect(screen.getByText('Den')).toBeTruthy();
  expect(screen.getByText('Not encrypted')).toBeTruthy();
  expect(screen.getByLabelText('Avery’s house, yours')).toBeTruthy();
  expect(screen.getByLabelText('The Joneses, visiting')).toBeTruthy();
  expect(screen.getByText('Avery’s house')).toBeTruthy();
  expect(screen.getByText('The Joneses')).toBeTruthy();
  fireEvent.press(screen.getByTestId(`household-${uid(8)}`));
  expect(choose).toHaveBeenCalledWith({id: uid(8), name: 'The Joneses'});
});

test('a household choice that fails stays on screen with the reason, ready to try again', async () => {
  const choose = jest
    .fn()
    .mockRejectedValueOnce(new Error('Changes made here haven’t reached the server yet.'))
    .mockResolvedValue(undefined);
  render(
    <account.HouseholdChoiceScreen
      households={[
        {id: uid(7), name: 'Avery'},
        {id: uid(8), name: 'Fran'},
      ]}
      choose={choose}
    />,
  );
  await act(async () => fireEvent.press(screen.getByTestId(`household-${uid(8)}`)));
  expect(await screen.findByText('Changes made here haven’t reached the server yet.')).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByTestId(`household-${uid(8)}`)));
  expect(choose).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Changes made here haven’t reached the server yet.')).toBeNull();
});

const sources = [
  {name: 'Cover Art Archive', url: 'https://coverartarchive.org/', notice: 'Album art'},
  {
    name: 'TMDB',
    url: 'https://www.themoviedb.org/about',
    notice: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
  },
];

test('Credits lists the server’s services with their notice and host, then the packages, and opens a license', async () => {
  const {model} = await appModel();
  server.on('GET /credits', () => ({body: {sources, extensions: []}}));
  render(
    <ModelContext.Provider value={model}>
      <account.Credits />
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Cover Art Archive')).toBeTruthy();
  // One full-screen column, as Troubleshooting and What's new: no left column beside it.
  expect(screen.getByText('Credits')).toBeTruthy();
  expect(screen.queryByTestId('page-aside')).toBeNull();
  expect(screen.getByText('Album art')).toBeTruthy();
  expect(screen.getByText('coverartarchive.org')).toBeTruthy();
  expect(screen.getByText('themoviedb.org')).toBeTruthy();
  expect(screen.getByText(/not endorsed or certified by TMDB/)).toBeTruthy();
  expect(screen.queryByText(/https?:/)).toBeNull();
  expect(screen.getByText('Data and services')).toBeTruthy();
  expect(screen.getByText('Open-source software')).toBeTruthy();
  const names = screen.getAllByTestId(/^package-/).map((n) => n.props.testID.slice(8));
  expect(names).toEqual(['Lucide', 'react', 'tr46']);
  expect(screen.getByLabelText('Lucide, ISC')).toBeTruthy();
  fireEvent.press(screen.getByTestId('package-react'));
  expect(await screen.findByText('Version 19.2.0 · MIT')).toBeTruthy();
  expect(screen.getByText(/^Permission is hereby granted/)).toBeTruthy();
  expect(screen.queryByText('Data and services')).toBeNull();
  fireEvent.press(screen.getByTestId('credits-back'));
  expect(await screen.findByText('Open-source software')).toBeTruthy();
  fireEvent.press(screen.getByTestId('package-tr46'));
  expect(await screen.findByText('Version 0.0.3 · MIT')).toBeTruthy();
  expect(screen.getByText('This package ships no license text.')).toBeTruthy();
});

test('Credits still lists the packages when the server cannot say its services', async () => {
  const {model} = await appModel();
  server.on('GET /credits', () => ({status: 500, body: {code: 'internal', message: 'No.'}}));
  render(
    <ModelContext.Provider value={model}>
      <account.Credits />
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('No.')).toBeTruthy();
  expect(screen.getByTestId('package-Lucide')).toBeTruthy();
  expect(screen.queryByText('Data and services')).toBeNull();
});
