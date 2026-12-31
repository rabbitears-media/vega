// What answers at the server's address is the server only when the app can
// use it or Health there answers the server's id: a dead tunnel's page or a
// captive portal's reads as the server out of reach, as a failed connection
// does, and never signs the device out or drops what it keeps.
import {API_BASE, ApiError, ok} from '@rabbit-ears/core';
import {Reporter} from '@rabbit-ears/core/report';
import {AppModel, type Storage} from '../src/app/model';
import {NotTheServer, REST} from '../src/app/reach';
import type {Folder} from '../src/sync/db';
import {CHANGES_QUEUED} from '../src/sync/queue';
import {BASE, FakeServer, RANGES} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

const SERVER_ID = uid(42);
const avery = {id: uid(1), name: 'Avery', kind: 'adult', hasPin: false};
const me = (o: object = {}) => ({
  activeProfileId: uid(1),
  profiles: [avery],
  serverKey: {serverId: SERVER_ID, spkiSha256: 'pin', certificate: 'pem'},
  ...o,
});
const found = {
  base: BASE,
  encrypted: true,
  health: {version: '0.59.0', serverId: SERVER_ID},
} as never;

const page = (status: number, type: string, body: string) => () =>
  new Response(body, {status, headers: {'Content-Type': type}});
const TUNNEL = page(530, 'text/plain', 'error code: 1033');
const PORTAL = page(200, 'text/html', '<html>Sign in to the Wi-Fi</html>');
const PROXY_SIGN_IN = page(401, 'text/html', '<html>Sign in</html>');
const NO_CONNECTION = (): Response => {
  throw new TypeError('Network request failed');
};

let fixture: Fixture;
let server: FakeServer;
let kept: Map<string, string>;
/** What answers in the server's place, when something does. */
let proxy: (() => Response) | undefined;
let asked: {path: string; auth: string | null}[];
const made: AppModel[] = [];

const storage: Storage = {
  get: (k) => kept.get(k),
  set: (k, v) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
};

async function send(req: Request): Promise<Response> {
  asked.push({
    path: new URL(req.url).pathname.slice(API_BASE.length),
    auth: req.headers.get('Authorization'),
  });
  return proxy ? proxy() : server.fetch(req);
}

const healths = () => asked.filter((a) => a.path === '/health');

function model(folder: Folder = fixture.folder) {
  const m = new AppModel({
    storage,
    folder,
    reporter: new Reporter(),
    fetch: send,
    deviceModel: 'Fire TV',
  });
  made.push(m);
  return m;
}

/** Signed in at Who's watching on the server's snapshot, nothing asked of Health yet. */
async function signedIn(mine = me()) {
  const m = model();
  await m.signedIn(found, {token: 't', me: mine as never});
  // The pass sign-in began, on no replica yet.
  await m.session!.engine.catchUp().catch(() => {});
  await m.session!.replica.adopt(fixture.served());
  asked = [];
  return m;
}

async function queueOne(m: AppModel) {
  await m.session!.queue.act(
    'setProfilePreferences',
    uid(1),
    [],
    (api) =>
      api.PUT('/profiles/{profileId}/preferences', {params: {path: {profileId: uid(1)}}, body: {}}),
    async () => {},
  );
}

const queued = async (m: AppModel) =>
  Number((await m.session!.replica.read((db) => db.all(CHANGES_QUEUED)))[0].n);

/** Follows for a few seconds of waits between failed passes, then stops. */
async function followAWhile(m: AppModel) {
  const following = m.session!.engine.follow();
  await jest.advanceTimersByTimeAsync(3_500);
  m.session!.engine.stop();
  await following;
}

beforeEach(() => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  fixture = new Fixture();
  server = new FakeServer();
  kept = new Map();
  proxy = undefined;
  asked = [];
  server.on('GET /me', () => ({body: me()}));
  server.on('POST /me/lock', () => ({status: 204}));
  server.on('GET /health', () => ({body: {version: '0.59.0', serverId: SERVER_ID}}));
  server.on('GET /sync/changes', () => ({
    body: {mode: 'diff', ranges: RANGES, version: 1, tables: [], tombstones: []},
  }));
});
afterEach(async () => {
  jest.useRealTimers();
  for (const m of made.splice(0)) await m.session?.end(false);
  fixture.remove();
});

test.each([
  ['a dead tunnel’s 530', TUNNEL, 1],
  ['a captive portal’s page', PORTAL, 1],
  ['a failed connection', NO_CONNECTION, 0],
])(
  '%s reads as the server out of reach: no sign-out, sync waits, replica and queue kept',
  async (_, answer, health) => {
    const m = await signedIn();
    await queueOne(m);
    proxy = answer;

    await expect(ok(m.api.GET('/me'))).rejects.toBeInstanceOf(TypeError);
    expect(await m.session!.queue.flush()).toEqual({kind: 'offline'});
    await followAWhile(m);

    expect(asked.filter((a) => a.path === '/sync/actions').length).toBeGreaterThan(2);
    expect(m.phase).toEqual({kind: 'who'});
    expect(kept.get('token')).toBe('t');
    expect(m.session!.replica.isEmpty).toBe(false);
    expect(m.session!.engine.unsupported).toBe(false);
    expect(await queued(m)).toBe(1);
    // One Health, without the token, answers for every call within REST.
    expect(healths()).toHaveLength(health);
    expect(healths().every((a) => a.auth === null)).toBe(true);
  },
);

test('a portal’s 200 page is not the server’s answer, nor sent the held errors', async () => {
  const m = await signedIn();
  m.reporter.report('test', new Error('held'));
  proxy = PORTAL;
  await expect(ok(m.api.GET('/me'))).rejects.toBeInstanceOf(NotTheServer);
  await jest.advanceTimersByTimeAsync(0);
  expect(asked.map((a) => a.path)).toEqual(['/me', '/health']);
});

test('a proxy’s 401 signs nothing out; the server’s own does', async () => {
  const m = await signedIn();
  await queueOne(m);
  proxy = PROXY_SIGN_IN;
  expect(await m.session!.queue.flush()).toEqual({kind: 'offline'});
  await followAWhile(m);
  expect(kept.get('token')).toBe('t');
  expect(m.phase).toEqual({kind: 'who'});

  // A launch reading /me through the proxy keeps the sign-in too.
  const launch = model();
  await launch.start();
  expect(launch.phase).toEqual({kind: 'who'});
  expect(kept.get('token')).toBe('t');

  proxy = undefined;
  server.on('GET /me', () => ({status: 401, body: {code: 'unauthorized', message: 'no'}}));
  const refused = model();
  await refused.start();
  expect(refused.phase).toEqual({kind: 'server'});
  expect(kept.has('token')).toBe(false);
});

test('the server’s own 404 and 500 stand once Health proves it, once within REST', async () => {
  const m = await signedIn();
  server.on(`GET /items/${uid(9)}`, () => ({status: 500, body: {message: 'boom'}}));
  const item = () => ok(m.api.GET('/items/{itemId}', {params: {path: {itemId: uid(9)}}}));

  await expect(item()).rejects.toMatchObject({status: 500});
  await expect(item()).rejects.toBeInstanceOf(ApiError);
  await expect(ok(m.api.GET('/credits'))).rejects.toMatchObject({status: 404});
  expect(healths()).toHaveLength(1);

  await jest.advanceTimersByTimeAsync(REST);
  await expect(item()).rejects.toMatchObject({status: 500});
  expect(healths()).toHaveLength(2);
});

test('Health answering another server’s id proves nothing', async () => {
  const m = await signedIn();
  server.on('GET /health', () => ({body: {version: '0.59.0', serverId: uid(43)}}));
  await expect(ok(m.api.GET('/credits'))).rejects.toBeInstanceOf(NotTheServer);
});

test('before the server’s id is known, every answer stands as it came', async () => {
  const m = await signedIn(me({serverKey: undefined}));
  proxy = TUNNEL;
  await expect(ok(m.api.GET('/me'))).rejects.toMatchObject({status: 530});
  proxy = PROXY_SIGN_IN;
  await expect(ok(m.api.GET('/me'))).rejects.toMatchObject({status: 401});
  expect(healths()).toHaveLength(0);
});

test.each([
  ['another server', uid(43), NotTheServer],
  ['the server', SERVER_ID, ApiError],
])(
  'a snapshot refused at an address whose Health names %s fails accordingly',
  async (_, serverId, failure) => {
    server.on('GET /sync/changes', () => ({body: {mode: 'snapshot', ranges: RANGES}}));
    server.on('GET /health', () => ({body: {version: '0.59.0', serverId}}));
    const m = model({...fixture.folder, download: async () => 401});
    await m.signedIn(found, {token: 't', me: me() as never});
    await expect(m.session!.engine.catchUp()).rejects.toBeInstanceOf(failure);
    expect(m.session!.replica.isEmpty).toBe(true);
  },
);
