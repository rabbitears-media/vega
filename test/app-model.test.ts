// The app model from sign-in to a profile: an adult in several households
// picks this device's, and a launch continues as the last profile when the
// device remembers it.
import {ok} from '@rabbit-ears/core';
import {Reporter} from '@rabbit-ears/core/report';
import {ProfileMemory, troubleshooting} from '../src/app/account';
import {AppModel, type Storage} from '../src/app/model';
import {findServer} from '../src/app/server';
import {SyncEngine} from '../src/sync/engine';
import {APP_VERSION, CLIENT_NAME} from '../src/app/version';
import {API_VERSION} from '../src/sync/version';
import {BASE, FakeServer, RANGES} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
let kept: Map<string, string>;
const made: AppModel[] = [];

const storage: Storage = {
  get: (k) => kept.get(k),
  set: (k, v) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
};
const found = {base: BASE, encrypted: true, health: {version: '0.51.0'}} as never;
const avery = {id: uid(1), name: 'Avery', kind: 'adult', hasPin: false, pending: false};
const kit = {id: uid(2), name: 'Kit', kind: 'kid', hasPin: true, pending: false};
const me = (o: object = {}) => ({
  device: {id: uid(9), name: 'Fire TV'},
  account: {id: uid(1), name: 'Avery'},
  activeProfileId: uid(1),
  profiles: [avery, kit],
  ...o,
});

function model() {
  const m = new AppModel({
    storage,
    folder: fixture.folder,
    reporter: new Reporter(),
    fetch: server.fetch,
    deviceModel: 'Fire TV',
  });
  made.push(m);
  return m;
}

beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
  kept = new Map();
  server.on(`POST /profiles/${uid(1)}/unlock`, () => ({status: 204}));
  server.on(`POST /profiles/${uid(2)}/unlock`, () => ({status: 204}));
  server.on('GET /me', () => ({body: me()}));
  server.on('GET /health', () => ({body: {version: '0.51.0'}}));
});
afterEach(async () => {
  jest.useRealTimers();
  for (const m of made.splice(0)) await m.session?.end(false);
  fixture.remove();
});

const unlocks = () => server.sent.filter((s) => s.path.endsWith('/unlock')).map((s) => s.path);
/** What this device remembers for Avery, signed in at BASE. */
const averys = () => new ProfileMemory(storage, `${BASE} ${uid(1)}`);

test('an adult in several households picks this device’s before Who’s watching', async () => {
  const households = [
    {id: uid(7), name: 'Avery'},
    {id: uid(8), name: 'Helga'},
  ];
  server.on('PUT /me/household', () => ({body: {}}));
  const m = model();
  const den = {base: BASE, encrypted: true, health: {version: '0.51.0', serverName: 'Den'}};
  await m.signedIn(den as never, {token: 't', me: me() as never, households});
  expect(m.phase).toEqual({kind: 'household', households, name: 'Den'});
  await m.chooseHousehold(households[1]);
  expect(server.sent.find((s) => s.path === '/me/household')?.body).toEqual({householdId: uid(8)});
  expect(m.phase).toEqual({kind: 'who'});

  const one = model();
  await one.signedIn(found, {token: 't', me: me() as never, households: [households[0]]});
  expect(one.phase).toEqual({kind: 'who'});
});

test('errors go to the server named with this app’s version, not the server’s', async () => {
  server.on('POST /client-errors', () => ({status: 204}));
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  m.fail('test', new Error('Broken.'));
  await m.refreshProfile();
  await new Promise((r) => setImmediate(r));
  const sent = server.sent.find((s) => s.path === '/client-errors');
  expect(sent?.body).toMatchObject({appVersion: APP_VERSION, entries: [{context: 'test'}]});
  expect(APP_VERSION).not.toBe('0.51.0');
});

test('every request names this client, the server release it is built for and its own version', async () => {
  const heard: Headers[] = [];
  const downloads: Record<string, string>[] = [];
  const m = new AppModel({
    storage,
    folder: {
      ...fixture.folder,
      download: async (_url, _name, headers) => {
        downloads.push(headers ?? {});
        return 503;
      },
    },
    reporter: new Reporter(),
    fetch: (req) => {
      heard.push(req.headers);
      return server.fetch(req);
    },
    deviceModel: 'Fire TV',
  });
  made.push(m);
  server.on('GET /sync/changes', () => ({body: {mode: 'snapshot', ranges: RANGES}}));
  server.on('POST /auth/sign-in', () => ({body: {token: 'new', me: me()}}));
  server.on('GET /health', () => ({body: {status: 'ok', version: '0.51.0'}}));
  await findServer('server.test:80', m.send);
  await m.mismatch(BASE);
  await m.signInWithPassword(found, 'a@example.com', 'secret-secret');
  await m.refreshProfile();
  await m.session!.engine.catchUp().catch(() => {});
  const named = {
    'X-Client-Name': CLIENT_NAME,
    'X-Client-Api-Version': API_VERSION,
    'X-Client-Version': APP_VERSION,
  };
  expect(heard.length).toBeGreaterThanOrEqual(4);
  for (const h of heard)
    expect(Object.fromEntries(Object.keys(named).map((k) => [k, h.get(k)]))).toEqual(named);
  expect(downloads[0]).toMatchObject({...named, Authorization: 'Bearer new'});
  expect(m.image('/api/v2/artwork/w500/a.jpg')?.headers).toEqual({
    ...named,
    Authorization: 'Bearer new',
  });
  expect(CLIENT_NAME).toBe('vega');
});

test('choosing a profile is remembered, and a launch that remembers continues as it', async () => {
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  await m.choose(avery as never);
  expect(averys().lastProfile).toBe(uid(1));

  const forgetting = model();
  await forgetting.start();
  expect(forgetting.phase).toEqual({kind: 'who'});

  averys().remember = true;
  const launch = model();
  await launch.start();
  expect(launch.phase).toEqual({kind: 'browsing'});
  expect(launch.profile?.id).toBe(uid(1));

  // Another adult signed in here, or Avery on another server, has a memory of their own.
  for (const [base, account] of [
    [BASE, uid(5)],
    ['https://other.test', uid(1)],
  ]) {
    storage.set('server', base);
    storage.set('me', JSON.stringify(me({account: {id: account, name: 'Blake'}})));
    const other = model();
    await other.start();
    expect(other.phase).toEqual({kind: 'who'});
  }
});

test('a sign-in or a household picked shows Who’s watching, never the remembered profile', async () => {
  const memory = averys();
  memory.remember = true;
  memory.lastProfile = uid(1);
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  expect(m.phase).toEqual({kind: 'who'});

  server.on('PUT /me/household', () => ({body: me()}));
  const households = [
    {id: uid(7), name: 'Avery'},
    {id: uid(8), name: 'Helga'},
  ];
  const moving = model();
  await moving.signedIn(found, {token: 't', me: me() as never, households});
  await moving.chooseHousehold(households[1]);
  expect(moving.phase).toEqual({kind: 'who'});
  expect(unlocks()).toEqual([]);
});

test('a launch after Switch unlocks the remembered profile again, as the server locked it', async () => {
  let held: ReturnType<typeof me> & {locked?: boolean} = me();
  server.on('GET /me', () => ({body: held}));
  server.on('POST /me/lock', () => {
    held = {...held, locked: true};
    return {status: 204};
  });
  server.on(`POST /profiles/${uid(1)}/unlock`, () => {
    held = {...held, activeProfileId: uid(1), locked: false};
    return {status: 204};
  });
  averys().remember = true;
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  await m.choose(avery as never);
  await m.switchProfile();
  const before = server.sent.length;

  const launch = model();
  await launch.start();
  expect(launch.phase).toEqual({kind: 'browsing'});
  expect(held.locked).toBe(false);
  // Unlocked from the kept Me at once, not only once /me says the device is locked.
  const asked = server.sent.slice(before).map((s) => s.path);
  expect(asked.filter((p) => p === '/me' || p.endsWith('/unlock'))).toEqual([
    `/profiles/${uid(1)}/unlock`,
    '/me',
  ]);
});

test('a launch the server answers as locked, or on another profile, goes back through Who’s watching', async () => {
  const memory = averys();
  storage.set('server', BASE);
  storage.set('token', 't');
  memory.remember = true;
  memory.skipPin = true;
  memory.lastProfile = uid(1);
  storage.set('me', JSON.stringify(me()));
  server.on('GET /me', () => ({body: me({activeProfileId: uid(2)})}));
  const plain = model();
  await plain.start();
  expect(plain.phase).toEqual({kind: 'browsing'});
  expect(unlocks()).toEqual([`/profiles/${uid(1)}/unlock`]);

  memory.lastProfile = uid(2);
  storage.set('me', JSON.stringify(me({activeProfileId: uid(2)})));
  server.on('GET /me', () => ({body: me({activeProfileId: uid(2), locked: true})}));
  const pinned = model();
  await pinned.start();
  expect(pinned.phase).toEqual({kind: 'who', pin: kit});
  expect(pinned.profile).toBeUndefined();
});

test('Who’s watching locks the device as it shows, unless the kept Me says it is, as Apple’s does', async () => {
  let locked = false;
  server.on('POST /me/lock', () => {
    locked = true;
    return {status: 204};
  });
  server.on('GET /me', () => ({body: me({locked})}));
  const locks = () => server.paths('POST').filter((p) => p === '/me/lock').length;
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  expect(m.phase).toEqual({kind: 'who'});
  expect(locks()).toBe(1);
  expect(m.me?.locked).toBe(true);

  const relaunch = model();
  await relaunch.start();
  expect(relaunch.phase).toEqual({kind: 'who'});
  expect(locks()).toBe(1);

  locked = false;
  storage.set('me', JSON.stringify(me()));
  const unlocked = model();
  await unlocked.start();
  expect(unlocked.phase).toEqual({kind: 'who'});
  expect(locks()).toBe(2);
});

test('a pick waits for Switch’s lock to be answered, which would undo its unlock, as Apple’s does', async () => {
  server.on('POST /me/lock', () => ({status: 204}));
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  await m.choose(avery as never);
  let answer!: () => void;
  server.on('POST /me/lock', () => new Promise((r) => (answer = () => r({status: 204}))));
  const switching = m.switchProfile();
  const lockAndUnlock = () =>
    server.paths('POST').filter((p) => p === '/me/lock' || p.endsWith('/unlock'));
  while (lockAndUnlock().length < 3) await new Promise((r) => setImmediate(r));
  expect(m.phase).toEqual({kind: 'who'});

  const picking = m.choose(avery as never);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  expect(lockAndUnlock().at(-1)).toBe('/me/lock');
  answer();
  await switching;
  await picking;
  expect(lockAndUnlock().slice(-2)).toEqual(['/me/lock', `/profiles/${uid(1)}/unlock`]);
  expect(m.phase).toEqual({kind: 'browsing'});
  expect(m.me?.locked).toBe(false);
});

const LOCKED = {status: 403, body: {code: 'device_locked', message: 'Locked.'}};
const doorbell = (m: AppModel) =>
  ok(m.api.GET('/sync/version', {params: {query: {afterVersion: 1}}})).catch((e) => e);

test('a device_locked answer while browsing goes to Who’s watching, the kept Me locked, as Apple’s does', async () => {
  server.on('POST /me/lock', () => ({status: 204}));
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  await m.choose(avery as never);
  const locks = server.paths('POST').filter((p) => p === '/me/lock').length;

  server.on('GET /sync/version', () => ({status: 403, body: {code: 'forbidden', message: 'No.'}}));
  await doorbell(m);
  expect(m.phase).toEqual({kind: 'browsing'});

  server.on('GET /sync/version', () => LOCKED);
  expect(await doorbell(m)).toMatchObject({code: 'device_locked'});
  expect(m.phase).toEqual({kind: 'who'});
  expect(m.profile).toBeUndefined();
  expect(m.session!.replica.profile).toBeUndefined();
  expect(m.me?.locked).toBe(true);
  expect(JSON.parse(kept.get('me')!).locked).toBe(true);
  expect(server.paths('POST').filter((p) => p === '/me/lock').length).toBe(locks);
});

test('a device_locked answer to a request sent before a pick is stale', async () => {
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  let answer!: (a: typeof LOCKED) => void;
  server.on('GET /sync/version', () => new Promise((r) => (answer = r)));
  const asked = doorbell(m);
  while (!answer) await new Promise((r) => setImmediate(r));
  await m.choose(avery as never);
  answer(LOCKED);
  expect(await asked).toMatchObject({code: 'device_locked'});
  expect(m.phase).toEqual({kind: 'browsing'});
});

test('picking a profile after Switch ends a failed pass’s wait for the doorbell at once', async () => {
  server.on('POST /me/lock', () => ({status: 204}));
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  await m.choose(avery as never);
  await m.switchProfile();
  const wake = jest.spyOn(m.session!.engine, 'wake');
  await m.choose(avery as never);
  expect(wake).toHaveBeenCalled();
});

test('the server is plain while its kept origin is http', async () => {
  const m = model();
  expect(m.plain).toBe(false);
  await m.signedIn(found, {token: 't', me: me() as never});
  expect(m.plain).toBe(BASE.startsWith('http:'));
  const secure = model();
  await secure.signedIn({...(found as object), base: 'https://server.test'} as never, {
    token: 't',
    me: me() as never,
  });
  expect(secure.plain).toBe(false);
});

test('in the background no session waits on the doorbell, one opened there included', async () => {
  const suspend = jest.spyOn(SyncEngine.prototype, 'suspend');
  const resume = jest.spyOn(SyncEngine.prototype, 'resume');
  try {
    const m = model();
    await m.signedIn(found, {token: 't', me: me() as never, households: []});
    m.setBackground(true);
    m.setBackground(true);
    expect(suspend.mock.contexts).toEqual([m.session!.engine]);
    m.setBackground(false);
    expect(resume.mock.contexts).toEqual([m.session!.engine]);
    m.setBackground(true);
    await m.clearLocalData();
    expect(suspend.mock.contexts.at(-1)).toBe(m.session!.engine);
    expect(suspend).toHaveBeenCalledTimes(3);
  } finally {
    suspend.mockRestore();
    resume.mockRestore();
  }
});

test('refreshing the profile reads /me again and points the active profile at its new entry', async () => {
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never, households: []});
  await m.choose(m.profiles[0], undefined, true);
  expect(m.profile?.avatarUrl).toBeUndefined();
  server.on('GET /me', () => ({
    body: me({profiles: [{...avery, avatarUrl: '/avatars/avery'}, kit]}),
  }));
  let changes = 0;
  m.subscribe(() => changes++);
  await m.refreshProfile();
  expect(m.profile?.avatarUrl).toBe('/avatars/avery');
  expect(m.profile?.id).toBe(uid(1));
  expect(changes).toBe(1);
});

/** A server whose events tell of a household change once `tell` is called, then keep quiet. */
function householdEvents() {
  const asked: URL[] = [];
  let tell = () => {};
  let told = false;
  server.on('GET /events', (url) => {
    asked.push(url);
    if (told) return new Promise(() => {});
    return new Promise((resolve) => {
      tell = () => {
        told = true;
        resolve({body: {cursor: '1', resync: false, events: [{kind: 'household'}]}});
      };
    });
  });
  return {asked, tell: () => tell()};
}

const eventually = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(check()).toBe(true);
};

test('a household event while browsing reads Me again, so a turned-off requests setting shows', async () => {
  server.on('GET /me', () => ({body: me({requests: true})}));
  const {asked, tell} = householdEvents();
  const m = model();
  await m.signedIn(found, {token: 't', me: me({requests: true}) as never, households: []});
  await m.choose(m.profiles[0], undefined, true);
  expect(m.me?.requests).toBe(true);
  await eventually(() => asked.length > 0);
  server.on('GET /me', () => ({body: me({requests: false})}));
  tell();
  await eventually(() => m.me?.requests === false);
  expect(asked[0].searchParams.getAll('kinds')).toContain('household');
});

test('household events are followed only while browsing, and a Health this launch is read once for it', async () => {
  const {asked} = householdEvents();
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never, households: []});
  expect(asked).toEqual([]);
  await m.choose(m.profiles[0], undefined, true);
  await eventually(() => asked.length > 0);
  expect(server.paths().filter((p) => p === '/health')).toEqual([]);
  await m.signOut();
  const after = asked.length;
  await new Promise((r) => setTimeout(r, 50));
  expect(asked.length).toBe(after);
});

test('a PIN profile continues without its PIN only while skipped and the device stayed unlocked on it', async () => {
  const memory = averys();
  storage.set('server', BASE);
  storage.set('token', 't');
  memory.remember = true;
  memory.lastProfile = uid(2);

  let mine = me({activeProfileId: uid(2)});
  server.on('GET /me', () => ({body: mine}));
  storage.set('me', JSON.stringify(mine));
  const asking = model();
  await asking.start();
  expect(asking.phase).toEqual({kind: 'who', pin: kit});

  memory.skipPin = true;
  const skipping = model();
  await skipping.start();
  expect(skipping.phase).toEqual({kind: 'browsing'});
  expect(skipping.profile?.id).toBe(uid(2));
  expect(unlocks()).toEqual([]);

  mine = me({activeProfileId: uid(2), locked: true});
  storage.set('me', JSON.stringify(mine));
  const locked = model();
  await locked.start();
  expect(locked.phase).toEqual({kind: 'who', pin: kit});
});

test('only a launch opens on the remembered PIN profile’s pad, as Apple’s does', async () => {
  const memory = averys();
  memory.remember = true;
  memory.lastProfile = uid(2);
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  expect(m.phase).toEqual({kind: 'who'});
  expect(m.phase).not.toHaveProperty('pin', kit);
  server.on('POST /me/lock', () => ({status: 204}));
  await m.choose(kit as never, '1234');
  await m.switchProfile();
  expect(m.phase).not.toHaveProperty('pin', kit);

  memory.lastProfile = uid(1);
  storage.set('me', JSON.stringify(me({locked: true})));
  const plain = model();
  await plain.start();
  expect(plain.phase).toEqual({kind: 'browsing'});

  memory.remember = false;
  memory.lastProfile = uid(2);
  const forgetting = model();
  await forgetting.start();
  expect(forgetting.phase).not.toHaveProperty('pin', kit);
});

/**
 * m browsing as Kit, a PIN profile, on a replica with one of Kit's changes
 * queued, the requests that got it there forgotten. Timers are fake from
 * here, so the queue's own flush, a second later, does not outlive the test.
 */
async function queuedAsKit(m: AppModel) {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  await m.signedIn(found, {token: 't', me: me() as never});
  await m.session!.replica.adopt(fixture.served());
  await m.choose(kit as never, '1234');
  await m.session!.queue.act(
    'setProfilePreferences',
    uid(2),
    [],
    (api) =>
      api.PUT('/profiles/{profileId}/preferences', {
        params: {path: {profileId: uid(2)}},
        body: {},
      }),
    async () => {},
  );
  server.sent.splice(0);
}

const queueAndLock = () =>
  server.paths('POST').filter((p) => p === '/sync/actions' || p === '/me/lock');

test('switching profile sends the queue before it locks the device', async () => {
  server.on('POST /sync/actions', (_u, body) => ({
    body: {
      results: (body as {actions: {id: string}[]}).actions.map((a) => ({
        id: a.id,
        result: 'accepted',
      })),
    },
  }));
  server.on('POST /me/lock', () => ({status: 204}));
  const m = model();
  await queuedAsKit(m);
  await m.switchProfile();
  expect(queueAndLock()).toEqual(['/sync/actions', '/me/lock']);
  expect(m.phase).toEqual({kind: 'who'});
});

test('switching profile while the server does not answer locks after a short wait', async () => {
  server.on('POST /sync/actions', () => new Promise(() => {}));
  server.on('POST /me/lock', () => ({status: 204}));
  const m = model();
  await queuedAsKit(m);
  const switching = m.switchProfile();
  await jest.advanceTimersByTimeAsync(3000);
  await switching;
  expect(queueAndLock()).toEqual(['/sync/actions', '/me/lock']);
  expect(m.phase).toEqual({kind: 'who'});
});

test('the server’s time zone is kept from sign-in, follows each launch, and goes when the server names none', async () => {
  const m = model();
  expect(m.serverZone).toBeUndefined();
  const named = {
    base: BASE,
    encrypted: true,
    health: {version: '0.51.0', timeZone: 'America/New_York'},
  };
  await m.signedIn(named as never, {token: 't', me: me() as never});
  expect(m.serverZone).toBe('America/New_York');

  server.on('GET /health', () => ({body: {version: '0.51.0', timeZone: 'Pacific/Auckland'}}));
  const launch = model();
  await launch.start();
  expect(launch.serverZone).toBe('Pacific/Auckland');

  server.on('GET /health', () => ({body: {version: '0.51.0'}}));
  const unnamed = model();
  await unnamed.start();
  expect(unnamed.serverZone).toBeUndefined();

  await unnamed.signOut();
  expect(kept.has('zone')).toBe(false);
});

const DOWN = {status: 503, body: {code: 'unavailable', message: ''}};
const offline = () => {
  for (const path of ['/health', '/me', '/sync/changes']) server.on(`GET ${path}`, () => DOWN);
};

/** What Troubleshooting says of m's server and sync, as its screen asks. */
async function says(m: AppModel) {
  const {rows} = await troubleshooting({
    api: m.api,
    session: m.session,
    me: m.me,
    base: m.base,
    serverVersion: m.serverVersion,
    readHealth: () => m.readHealth(),
    recent: [],
    osVersion: '',
  });
  return ['Server version', 'Last sync'].map((l) => rows.find((r) => r.label === l)?.value);
}

test('offline, Troubleshooting says the version and last sync known earlier, until their server or replica goes', async () => {
  const at = Date.UTC(2026, 11, 30, 12);
  const synced = `${new Date(at).toLocaleString()} · Offline`;
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  await m.session!.engine.catchUp().catch(() => {});
  await m.session!.replica.adopt(fixture.served());
  server.on('GET /sync/changes', () => ({
    body: {mode: 'diff', ranges: RANGES, version: 900, tables: [], tombstones: []},
  }));
  const clock = jest.spyOn(Date, 'now').mockReturnValue(at);
  await m.session!.engine.catchUp();
  clock.mockRestore();
  // The server was updated since the sign-in; the page is the first to read it.
  server.on('GET /health', () => ({body: {version: '0.52.0'}}));
  expect((await says(m))[0]).toBe('0.52.0');
  await m.session!.end(false);

  offline();
  const launch = model();
  await launch.start();
  expect(await says(launch)).toEqual(['0.52.0', synced]);

  await launch.clearLocalData();
  expect(await says(launch)).toEqual(['0.52.0', 'Never · Offline']);

  await launch.signOut();
  expect(launch.serverVersion).toBeUndefined();
  const other = {base: 'http://other.test', encrypted: true, health: {version: '0.60.0'}};
  await launch.signedIn(other as never, {token: 't', me: me() as never});
  expect(await says(launch)).toEqual(['0.60.0', 'Never · Offline']);
});

test('a launch keeps the version its server answers, and not one answered after signing out', async () => {
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  expect(m.serverVersion).toBe('0.51.0');
  server.on('GET /health', () => ({body: {version: '0.52.0'}}));
  const launch = model();
  await launch.start();
  expect(launch.serverVersion).toBe('0.52.0');

  let answer!: () => void;
  server.on(
    'GET /health',
    () =>
      new Promise((r) => {
        answer = () => r({body: {version: '0.53.0', timeZone: 'America/New_York'}});
      }),
  );
  const reading = launch.readHealth();
  while (!answer) await new Promise((r) => setImmediate(r));
  await launch.signOut();
  answer();
  await reading;
  expect([...kept.keys()]).toEqual([]);
});

const OFF_SERVER = [
  'https://evil.com/api/v2/artwork/w500/a.jpg',
  '//evil.com/a.jpg',
  '@evil.com/a.jpg',
  '/\\evil.com/a.jpg',
  '/%2F%2Fevil.com/a.jpg',
  'api/v2/artwork/w500/a.jpg',
];

test('an image the server serves loads from its origin with the device’s token', async () => {
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  expect(m.image('/api/v2/artwork/w500/a.jpg')).toEqual({
    uri: `${BASE}/api/v2/artwork/w500/a.jpg`,
    headers: expect.objectContaining({Authorization: 'Bearer t'}),
  });
  expect(m.image(undefined)).toBeUndefined();
  await m.signOut();
  expect(m.image('/api/v2/artwork/w500/a.jpg')).toBeUndefined();
});

test.each(OFF_SERVER)('nothing loads from %s, with or without the token', async (path) => {
  const m = model();
  await m.signedIn(found, {token: 't', me: me() as never});
  expect(m.image(path)).toBeUndefined();
  expect(m.url(path)).toBeUndefined();
});
