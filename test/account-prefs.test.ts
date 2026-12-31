// Avery (1) of household 7 is an adult; Sam (3) is a kid. Preferences save in
// the replica at once and queue for the server; the household page shows only
// the device household as the kept Me names it.
import type {Schemas} from '@rabbit-ears/core';
import {
  ProfileMemory,
  SECTIONS,
  avatarControls,
  changeHomeRows,
  householdPage,
  languageChoices,
  readProfile,
  savePreferences,
  groups,
  type PrefsHost,
} from '../src/app/account';
import type {Profile} from '../src/app/model';
import {ActionQueue} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import type {SyncSession} from '../src/sync/session';
import {FakeServer} from './support/fake-server';
import {Fixture, account, uid} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

const avery = {id: uid(1), name: 'Avery', kind: 'adult'} as Profile;

function host(replica: Replica, extra: Partial<PrefsHost> = {}): PrefsHost {
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  return {api: server.api(), session: {replica, queue} as unknown as SyncSession, ...extra};
}

const stored = (replica: Replica) =>
  replica.read((db) =>
    db.all(
      'SELECT hide_kids_content, no_autoplay, skip_forward_seconds, audio_language, intro_skip, credits_skip FROM account',
    ),
  );

test('a saved preference is in the replica at once and queued as the call that makes it', async () => {
  const replica = await fixture.v1(async (db) => account(db, 1, 'Avery'));
  const h = host(replica);
  await savePreferences(h, avery, {
    autoplay: false,
    hideKidsContent: true,
    skipForwardSeconds: 30,
    audioLanguage: 'jpn',
    introSkip: 'auto',
    creditsSkip: 'off',
  });
  expect(await stored(replica)).toEqual([
    {
      hide_kids_content: 1,
      no_autoplay: 1,
      skip_forward_seconds: 30,
      audio_language: 'jpn',
      intro_skip: 'auto',
      credits_skip: 'off',
    },
  ]);
  const [action] = await replica.read((db) =>
    db.all('SELECT operation_id, method, path, body FROM queue.action'),
  );
  expect(action).toMatchObject({
    operation_id: 'setProfilePreferences',
    method: 'PUT',
    path: `/profiles/${uid(1)}/preferences`,
  });
  expect(JSON.parse(String(action.body))).toEqual({
    autoplay: false,
    hideKidsContent: true,
    skipForwardSeconds: 30,
    audioLanguage: 'jpn',
    introSkip: 'auto',
    creditsSkip: 'off',
  });
  expect(server.sent).toEqual([]);
  const read = await readProfile(h, avery);
  expect(read).toMatchObject({
    autoplay: false,
    hideKidsContent: true,
    skipForward: 30,
    skipBack: 10,
    audioLanguage: 'jpn',
    introSkip: 'auto',
    creditsSkip: 'off',
  });
});

test('a profile that never chose what intros and credits do shows the Skip button for both', async () => {
  const replica = await fixture.v1(async (db) => account(db, 1, 'Avery'));
  const never = {id: uid(1), name: 'Avery', kind: 'adult'} as Profile;
  const both = {introSkip: 'button', creditsSkip: 'button'};
  expect(await readProfile(host(replica), never)).toMatchObject(both);
  expect(await readProfile({api: server.api()}, never)).toMatchObject(both);
});

test('a skip setting or Home row a newer server adds reads as the default, or is not shown', async () => {
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await db.run(
      "UPDATE account SET intro_skip = 'smart', credits_skip = 'auto', skip_forward_seconds = 45",
    );
  });
  const newer = {
    ...avery,
    introSkip: 'smart',
    creditsSkip: 'auto',
    skipForwardSeconds: 45,
    homeRows: [
      {kind: 'trending', enabled: true},
      {kind: 'next_up', enabled: false},
    ],
  } as unknown as Profile;
  const defaults = {introSkip: 'button', creditsSkip: 'auto', skipForward: 10};
  expect(await readProfile(host(replica), avery)).toMatchObject(defaults);
  const fromMe = await readProfile({api: server.api()}, newer);
  expect(fromMe).toMatchObject(defaults);
  expect(fromMe.homeRows).toEqual([{kind: 'next_up', enabled: false}]);
});

test('an empty language blanks it, and Home rows keep the order saved', async () => {
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await db.run("UPDATE account SET audio_language = 'eng'");
  });
  const h = host(replica);
  expect((await readProfile(h, avery)).homeRows.map((r) => r.kind)).toEqual([
    'next_up',
    'on_now',
    'occasion',
    'recently_added',
    'new_videos',
  ]);
  const rows = changeHomeRows((await readProfile(h, avery)).homeRows, 3, 'up');
  await savePreferences(h, avery, {audioLanguage: '', homeRows: rows});
  const after = await readProfile(h, avery);
  expect(after.audioLanguage).toBeUndefined();
  expect(after.homeRows.map((r) => r.kind)).toEqual([
    'next_up',
    'on_now',
    'recently_added',
    'occasion',
    'new_videos',
  ]);
  const [action] = await replica.read((db) =>
    db.all('SELECT body FROM queue.action ORDER BY seq DESC LIMIT 1'),
  );
  expect(JSON.parse(String(action.body)).homeRows[2]).toEqual({
    kind: 'recently_added',
    enabled: true,
  });
  const touched = await replica.read((db) =>
    db.all('SELECT table_name FROM queue.action_touch ORDER BY rowid'),
  );
  expect(touched.map((t) => t.table_name)).toEqual(['account', ...Array(5).fill('home_row')]);
});

test('before the first snapshot the server is asked alone, and the kept profile takes the change', async () => {
  const replica = await fixture.open();
  const me = {profiles: [{...avery, autoplay: true}]} as unknown as Schemas['Me'];
  const h = host(replica, {me});
  server.on(`PUT /profiles/${uid(1)}/preferences`, () => ({status: 204}));
  expect((await readProfile(h, avery)).autoplay).toBe(true);
  await savePreferences(h, avery, {autoplay: false});
  expect(server.sent.map((s) => [s.method, s.path, s.body])).toEqual([
    ['PUT', `/profiles/${uid(1)}/preferences`, {autoplay: false}],
  ]);
  expect(me.profiles[0].autoplay).toBe(false);
  expect(avery.autoplay).toBe(false);
});

test('the model hears a saved preference changed the profile it keeps', async () => {
  const changed = jest.fn();
  const h = host(await fixture.open(), {changed});
  server.on(`PUT /profiles/${uid(1)}/preferences`, () => ({status: 204}));
  await savePreferences(h, {...avery}, {autoplay: false});
  expect(changed).toHaveBeenCalledTimes(1);
});

test('a server refusal is thrown and nothing is changed here', async () => {
  const replica = await fixture.open();
  server.on(`PUT /profiles/${uid(1)}/preferences`, () => ({
    status: 403,
    body: {code: 'forbidden', message: 'Not yours.'},
  }));
  const kid = {id: uid(1), name: 'Sam', kind: 'kid', autoplay: true} as Profile;
  await expect(savePreferences(host(replica), kid, {hideKidsContent: true})).rejects.toThrow(
    'Not yours.',
  );
  expect(kid.hideKidsContent).toBeUndefined();
});

test('Home rows toggle and move, and cannot move past either end', () => {
  const rows = [
    {kind: 'next_up', enabled: true},
    {kind: 'on_now', enabled: true},
    {kind: 'occasion', enabled: false},
  ] as const;
  const list = [...rows];
  expect(changeHomeRows(list, 2, 'toggle')[2]).toEqual({kind: 'occasion', enabled: true});
  expect(changeHomeRows(list, 2, 'up').map((r) => r.kind)).toEqual([
    'next_up',
    'occasion',
    'on_now',
  ]);
  expect(changeHomeRows(list, 0, 'up')).toBe(list);
  expect(changeHomeRows(list, 2, 'down')).toBe(list);
  expect(list[2].enabled).toBe(false);
});

test('a language picker keeps the profile’s own', () => {
  expect(languageChoices(['jpn', 'eng'], 'fra')).toEqual(['eng', 'fra', 'jpn']);
  expect(languageChoices(['eng'], 'ENG')).toEqual(['eng']);
  expect(languageChoices(undefined)).toEqual([]);
});

test('Settings groups its sections, each group alphabetical, and Household shows only where there is one', () => {
  const credits = ['credits', 'troubleshooting', 'whats-new'];
  expect(groups(false, true)).toEqual([
    ['browsing', 'playback'],
    ['account', 'household', 'device'],
    credits,
  ]);
  expect(groups(false, false)[1]).toEqual(['account', 'device']);
  expect(groups(true, true)).toEqual([['browsing', 'playback'], ['account'], credits]);
  const titles = groups(false, true).map((g) => g.map((s) => SECTIONS[s].title));
  for (const g of titles) expect(g).toEqual([...g].sort());
});

test('the device section is This TV', () => {
  expect(SECTIONS.device.title).toBe('This TV');
});

test('the Gravatar switch and the monogram picker follow the server, the adult’s switch and the kind', () => {
  const show = (gravatar: boolean, kind: 'adult' | 'kid', useGravatar: boolean) =>
    avatarControls(gravatar, kind, useGravatar);
  expect(show(true, 'adult', true)).toEqual({gravatar: true, colors: false});
  expect(show(true, 'adult', false)).toEqual({gravatar: true, colors: true});
  expect(show(false, 'adult', true)).toEqual({gravatar: false, colors: true});
  expect(show(false, 'adult', false)).toEqual({gravatar: false, colors: true});
  expect(show(true, 'kid', true)).toEqual({gravatar: false, colors: true});
  expect(show(false, 'kid', false)).toEqual({gravatar: false, colors: true});
});

test('an adult’s Gravatar switch and color are saved in the replica and queued as sent', async () => {
  const replica = await fixture.v1(async (db) => account(db, 1, 'Avery'));
  const h = host(replica);
  expect((await readProfile(h, avery)).useGravatar).toBe(true);
  await savePreferences(h, avery, {useGravatar: false, color: '#2E6B5B'});
  expect(await readProfile(h, avery)).toMatchObject({useGravatar: false, color: '#2E6B5B'});
  const [action] = await replica.read((db) => db.all('SELECT body FROM queue.action'));
  expect(JSON.parse(String(action.body))).toEqual({useGravatar: false, color: '#2E6B5B'});
});

test('a kid’s own color is saved in the replica and queued', async () => {
  const replica = await fixture.v1(async (db) => account(db, 3, 'Sam', 'kid'));
  const sam = {id: uid(3), name: 'Sam', kind: 'kid'} as Profile;
  const h = host(replica);
  await savePreferences(h, sam, {color: '#6B2E5A'});
  expect((await readProfile(h, sam)).color).toBe('#6B2E5A');
  const [action] = await replica.read((db) =>
    db.all('SELECT operation_id, path, body FROM queue.action'),
  );
  expect(action).toMatchObject({
    operation_id: 'setProfilePreferences',
    path: `/profiles/${uid(3)}/preferences`,
  });
  expect(JSON.parse(String(action.body))).toEqual({color: '#6B2E5A'});
});

const member = (n: number, name: string, extra: Partial<Profile> = {}) =>
  ({id: uid(n), name, kind: 'adult', pending: false, ...extra} as Profile);

test('the household page lists the device household and no one who only visits or was revoked', () => {
  const me = {
    household: {id: uid(7), name: 'Avery’s'},
    activeProfileId: uid(1),
    profiles: [
      member(1, 'Avery'),
      member(2, 'Blake', {pending: true}),
      member(3, 'Sam', {kind: 'kid'}),
      member(4, 'Quinn', {kind: 'kid', revokedAt: '2026-01-01T00:00:00Z'}),
      // An adult of another household who is present here: not one of its own adults.
      member(9, 'Fran', {present: true}),
    ],
  } as unknown as Schemas['Me'];
  const page = householdPage(me);
  expect(page?.name).toBe('Avery’s');
  expect(page?.adults.map((p) => p.name)).toEqual(['Avery', 'Blake']);
  expect(page?.kids.map((p) => p.name)).toEqual(['Sam']);
  const names = JSON.stringify(page);
  expect(names).not.toContain('Fran');
  expect(names).not.toContain('Quinn');
});

test('a kid has no household page, and a Me with no household has none', () => {
  const me = {
    household: {id: uid(7), name: 'Avery’s'},
    activeProfileId: uid(3),
    profiles: [member(1, 'Avery'), member(3, 'Sam', {kind: 'kid'})],
  } as unknown as Schemas['Me'];
  expect(householdPage(me)).toBeUndefined();
  expect(householdPage({...me, activeProfileId: uid(1)})).toBeDefined();
  expect(householdPage({...me, household: undefined, activeProfileId: uid(1)})).toBeUndefined();
  expect(householdPage(undefined)).toBeUndefined();
});

test('the device remembers a profile only while asked to, and a PIN only while its PIN is skipped', () => {
  const kept = new Map<string, string>();
  const memory = new ProfileMemory(
    {
      get: (k) => kept.get(k),
      set: (k, v) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
    },
    'a 1',
  );
  const plain = member(1, 'Avery');
  const pinned = member(2, 'Blake', {hasPin: true});
  memory.lastProfile = pinned.id;
  expect(memory.resume([plain, pinned])).toBeUndefined();
  memory.remember = true;
  expect(memory.resume([plain, pinned])).toBeUndefined();
  memory.skipPin = true;
  expect(memory.resume([plain, pinned])).toBe(pinned);
  memory.lastProfile = uid(5);
  expect(memory.resume([plain, pinned])).toBeUndefined();
  memory.lastProfile = plain.id;
  memory.remember = false;
  expect(memory.skipPin).toBe(false);
  expect(memory.resume([plain])).toBeUndefined();
  memory.remember = true;
  memory.forget();
  expect([memory.remember, memory.skipPin, memory.lastProfile]).toEqual([false, false, undefined]);
});

test('each signed-in adult of each server keeps their own memory, and signed out none is kept', () => {
  const kept = new Map<string, string>();
  const storage = {
    get: (k: string) => kept.get(k),
    set: (k: string, v?: string) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
  };
  const values = (m: ProfileMemory) => [m.remember, m.skipPin, m.lastProfile];
  // What a device kept for itself alone is no adult's, and stays as it was.
  kept.set('remember', '1');
  kept.set('last-profile', uid(3));
  const first = new ProfileMemory(storage, 'a 1');
  expect(values(first)).toEqual([false, false, undefined]);
  expect([kept.get('remember'), kept.get('last-profile')]).toEqual(['1', uid(3)]);
  first.remember = true;
  first.lastProfile = uid(3);

  const second = new ProfileMemory(storage, 'a 2');
  expect(values(second)).toEqual([false, false, undefined]);
  second.remember = true;
  second.skipPin = true;
  second.lastProfile = uid(4);
  expect(values(new ProfileMemory(storage, 'b 1'))).toEqual([false, false, undefined]);
  expect(values(new ProfileMemory(storage, 'a 1'))).toEqual([true, false, uid(3)]);
  expect(values(new ProfileMemory(storage, 'a 2'))).toEqual([true, true, uid(4)]);

  const out = new ProfileMemory(storage);
  out.remember = true;
  out.lastProfile = uid(5);
  expect(values(out)).toEqual([false, false, undefined]);

  out.forget();
  expect(values(new ProfileMemory(storage, 'a 2'))).toEqual([false, false, undefined]);
  expect(kept.size).toBe(0);
});
