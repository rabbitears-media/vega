// A server and this build at different versions: an answer this build can't
// use names the server's version, by its Health, apart from no answer at all.
import {Reporter} from '@rabbit-ears/core/report';
import {ProfileMemory} from '../src/app/account';
import {runLink, type LinkState} from '../src/app/link';
import {mismatchDetail, mismatchTitle} from '../src/app/mismatch';
import {AppModel, type Storage} from '../src/app/model';
import {API_VERSION, REPLAY_VERSION} from '../src/sync/version';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

const HOST = 'server.test';
const BEHIND = '0.59.1';
const NEWER = '0.99.0';

let fixture: Fixture;
let server: FakeServer;
let kept: Map<string, string>;
/** Answers a request in the server's place, as no network or a proxy does; undefined passes it on. */
let instead: ((req: Request) => Promise<Response> | undefined) | undefined;
const made: AppModel[] = [];

const storage: Storage = {
  get: (k) => kept.get(k),
  set: (k, v) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
};
const avery = {id: uid(1), name: 'Avery', kind: 'adult', hasPin: false, pending: false};
const me = (o: object = {}) => ({
  device: {id: uid(9), name: 'Fire TV'},
  account: {id: uid(1), name: 'Avery'},
  activeProfileId: uid(1),
  profiles: [avery],
  requests: false,
  gravatar: false,
  ...o,
});

function model() {
  const m = new AppModel({
    storage,
    folder: fixture.folder,
    reporter: new Reporter(),
    fetch: (req) => instead?.(req) ?? server.fetch(req),
    deviceModel: 'Fire TV',
  });
  made.push(m);
  return m;
}

/** A launch with this device signed in, Avery remembered, against the server as it answers now. */
async function launch() {
  storage.set('server', BASE);
  storage.set('token', 't');
  storage.set('me', JSON.stringify(me()));
  const memory = new ProfileMemory(storage, `${BASE} ${uid(1)}`);
  memory.remember = true;
  memory.lastProfile = uid(1);
  const m = model();
  await m.start();
  return m;
}

const health = (version: unknown) => () => ({body: {status: 'ok', version}});

beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
  kept = new Map();
  instead = undefined;
  server.on('GET /me', () => ({body: me()}));
  server.on('GET /health', health(API_VERSION));
});
afterEach(async () => {
  for (const m of made.splice(0)) await m.session?.end(false);
  fixture.remove();
});

const noAnswer = () => Promise.reject(new TypeError('Network request failed'));
const page = (status: number) =>
  Promise.resolve(
    new Response('<html>Sign in</html>', {status, headers: {'Content-Type': 'text/html'}}),
  );
const healthAsked = () => server.paths().includes('/health');
const found = {base: BASE, encrypted: true, health: {version: API_VERSION}} as never;

const TOO_OLD = () => ({
  status: 426,
  body: {code: 'client_too_old', message: 'Update the app.'},
});
const NEEDS_UPDATE =
  'This app needs an update. server.test no longer supports this version. Update Rabbit Ears to continue.';

describe('a launch', () => {
  test('a server older than the replay version whose Me can’t be used needs an update', async () => {
    server.on('GET /me', () => ({body: {activeProfileId: uid(1)}}));
    server.on('GET /health', health(BEHIND));
    const m = await launch();
    expect(m.phase).toEqual({
      kind: 'mismatched',
      mismatch: {kind: 'server-behind', host: HOST, server: BEHIND},
    });
    expect(kept.get('token')).toBe('t');
    expect(kept.get('server')).toBe(BASE);
  });

  test('the server’s own refusal from a server too old needs an update too', async () => {
    server.on('GET /me', () => ({status: 404, body: {code: 'not_found', message: 'No route.'}}));
    server.on('GET /health', health(BEHIND));
    const m = await launch();
    expect(m.phase).toEqual({
      kind: 'mismatched',
      mismatch: {kind: 'server-behind', host: HOST, server: BEHIND},
    });
  });

  test.each([
    ['a Me that can’t be used', () => ({body: me({profiles: [{id: uid(1)}]})})],
    ['an empty Me', () => ({body: {}})],
    ['the server’s own refusal', () => ({status: 400, body: {code: 'bad_request', message: 'x'}})],
  ])('%s from a server not too old is a mismatch naming both versions', async (_n, answer) => {
    server.on('GET /me', answer);
    server.on('GET /health', health(NEWER));
    const m = await launch();
    expect(m.phase).toEqual({
      kind: 'mismatched',
      mismatch: {kind: 'differs', host: HOST, server: NEWER},
    });
    expect(kept.get('token')).toBe('t');
  });

  test('a success that isn’t JSON is a mismatch', async () => {
    server.on('GET /health', health(NEWER));
    instead = (req) =>
      req.url.endsWith('/me')
        ? Promise.resolve(
            new Response('{"device":', {headers: {'Content-Type': 'application/json'}}),
          )
        : undefined;
    const m = await launch();
    expect(m.phase).toEqual({
      kind: 'mismatched',
      mismatch: {kind: 'differs', host: HOST, server: NEWER},
    });
  });

  test('a Health that answers but can’t be read is a mismatch naming no version', async () => {
    server.on('GET /me', () => ({body: {}}));
    server.on('GET /health', () => ({body: {status: 'ok'}}));
    const m = await launch();
    expect(m.phase).toEqual({kind: 'mismatched', mismatch: {kind: 'differs', host: HOST}});
  });

  test.each([
    ['no answer', () => noAnswer()],
    ['a 5xx', (req: Request) => (req.url.endsWith('/me') ? page(503) : undefined)],
    ['a proxy’s 401', (req: Request) => (req.url.endsWith('/me') ? page(401) : undefined)],
    [
      'a Me that can’t be used, then no answer from Health',
      (req: Request) => (req.url.endsWith('/health') ? noAnswer() : undefined),
    ],
  ])('%s keeps the sign-in and goes on as out of reach', async (name, answer) => {
    server.on('GET /me', () =>
      name.startsWith('a Me') ? {body: {}} : {status: 500, body: {code: 'internal', message: ''}},
    );
    instead = answer;
    const m = await launch();
    expect(m.phase).toEqual({kind: 'browsing'});
    expect(kept.get('token')).toBe('t');
    expect(m.me).toEqual(me());
  });

  test('a Me with a profile or a part that can’t be read launches with the rest, reported once', async () => {
    const broken = {id: uid(2), name: 'Kit', kind: 'kid', hasPin: 'yes', pending: false};
    const lacking = me({profiles: [avery, broken], account: {id: uid(1)}, device: undefined});
    server.on('GET /me', () => ({body: lacking}));
    server.on('POST /client-errors', () => ({status: 204}));
    const m = await launch();
    expect(m.phase).toEqual({kind: 'browsing'});
    expect(m.profiles.map((p) => p.id)).toEqual([uid(1)]);
    expect(healthAsked()).toBe(true);
    await m.retry();
    await m.refreshProfile();
    await new Promise((r) => setImmediate(r));
    const reports = server.sent
      .filter((s) => s.path === '/client-errors')
      .flatMap((s) => (s.body as {entries: {context: string}[]}).entries);
    expect(reports.filter((e) => e.context === 'launch.me')).toHaveLength(1);
  });

  test('a 5xx in the server’s own format asks no Health', async () => {
    server.on('GET /me', () => ({status: 503, body: {code: 'unavailable', message: 'Busy.'}}));
    const m = await launch();
    expect(m.phase).toEqual({kind: 'browsing'});
    expect(healthAsked()).toBe(false);
  });

  test('a usable Me asks no Health of a mismatch, and the launch goes on', async () => {
    const m = await launch();
    expect(m.phase).toEqual({kind: 'browsing'});
    expect(server.paths().filter((p) => p === '/health')).toHaveLength(1);
  });

  test('a server that refuses this build as too old says the app needs an update, keeping the sign-in', async () => {
    server.on('GET /me', TOO_OLD);
    const m = await launch();
    expect(m.phase).toEqual({kind: 'mismatched', mismatch: {kind: 'client-behind', host: HOST}});
    expect(kept.get('token')).toBe('t');
    expect(healthAsked()).toBe(false);
  });

  test('the server’s own unauthorized signs out', async () => {
    server.on('GET /me', () => ({
      status: 401,
      body: {code: 'unauthorized', message: 'Signed out.'},
    }));
    const m = await launch();
    expect(m.phase).toEqual({kind: 'server'});
    expect(kept.get('token')).toBeUndefined();
  });

  test('Try again goes on once the server’s Me can be used', async () => {
    server.on('GET /me', () => ({body: {}}));
    const m = await launch();
    expect(m.phase.kind).toBe('mismatched');
    await m.retry();
    expect(m.phase.kind).toBe('mismatched');
    server.on('GET /me', () => ({body: me()}));
    await m.retry();
    expect(m.phase).toEqual({kind: 'browsing'});
  });

  test('a Me without skipSegments, as from a server before 0.60.0, is kept as off', async () => {
    const older: Record<string, unknown> = me({gravatar: true});
    expect(older).not.toHaveProperty('skipSegments');
    server.on('GET /me', () => ({body: older}));
    const m = await launch();
    expect(m.phase).toEqual({kind: 'browsing'});
    expect(m.me).toEqual(older);
    expect(!!m.me?.skipSegments).toBe(false);
  });

  test('fields and values a newer server adds are passed by', async () => {
    const newer = me({
      futureField: {nested: true},
      device: {id: uid(9), name: 'Fire TV', platform: 'hologram'},
      profiles: [{...avery, kind: 'teen', mood: 'sunny'}],
    });
    server.on('GET /me', () => ({body: newer}));
    const m = await launch();
    expect(m.phase.kind).not.toBe('mismatched');
    expect(m.me).toEqual(newer);
    expect(healthAsked()).toBe(true);
    expect(server.paths().filter((p) => p === '/health')).toHaveLength(1);
  });
});

describe('the words', () => {
  test('say which side to update, with both versions', () => {
    expect(mismatchTitle({kind: 'server-behind', host: HOST, server: BEHIND})).toBe(
      'This server needs an update',
    );
    expect(mismatchDetail({kind: 'server-behind', host: HOST, server: BEHIND})).toBe(
      `server.test runs Rabbit Ears 0.59.1. This app needs ${REPLAY_VERSION} or later.`,
    );
    expect(mismatchTitle({kind: 'differs', host: HOST, server: NEWER})).toBe(
      'This app and the server don’t match',
    );
    expect(mismatchDetail({kind: 'differs', host: HOST, server: NEWER})).toBe(
      `server.test runs Rabbit Ears 0.99.0; this app was built for ${API_VERSION}. Update whichever is older.`,
    );
    expect(mismatchTitle({kind: 'client-behind', host: HOST})).toBe('This app needs an update');
    expect(mismatchDetail({kind: 'client-behind', host: HOST})).toBe(
      'server.test no longer supports this version. Update Rabbit Ears to continue.',
    );
    expect(mismatchDetail({kind: 'differs', host: HOST})).toBe(
      `server.test runs a Rabbit Ears this app can’t read; this app was built for ${API_VERSION}. Update whichever is older.`,
    );
  });
});

describe('a password sign-in', () => {
  const signIn = (m: AppModel) => m.signInWithPassword(found, 'a@example.com', 'secret-secret');

  test('a result from a server too old says so, and keeps nothing', async () => {
    server.on('POST /auth/sign-in', () => ({body: {token: 'new', me: {activeProfileId: uid(1)}}}));
    server.on('GET /health', health(BEHIND));
    const m = model();
    await expect(signIn(m)).rejects.toThrow(
      `This server needs an update. server.test runs Rabbit Ears 0.59.1. This app needs ${REPLAY_VERSION} or later.`,
    );
    expect(kept.get('token')).toBeUndefined();
  });

  test('a result that can’t be used from a newer server names both versions', async () => {
    server.on('POST /auth/sign-in', () => ({body: {me: me()}}));
    server.on('GET /health', health(NEWER));
    await expect(signIn(model())).rejects.toThrow('This app and the server don’t match.');
  });

  test('a server that refuses this build as too old says the app needs an update', async () => {
    server.on('POST /auth/sign-in', TOO_OLD);
    const m = model();
    await expect(signIn(m)).rejects.toThrow(NEEDS_UPDATE);
    expect(kept.get('token')).toBeUndefined();
    expect(healthAsked()).toBe(false);
  });

  test('a wrong password says so in the server’s words, asking no Health', async () => {
    server.on('POST /auth/sign-in', () => ({
      status: 401,
      body: {code: 'wrong_password', message: 'The email or password is wrong.'},
    }));
    await expect(signIn(model())).rejects.toThrow('The email or password is wrong.');
    expect(healthAsked()).toBe(false);
  });

  test('no answer is no answer', async () => {
    instead = noAnswer;
    await expect(signIn(model())).rejects.toThrow(TypeError);
  });

  test('a result that can’t be used, then no answer from Health, could not be read', async () => {
    server.on('POST /auth/sign-in', () => ({body: {}}));
    instead = (req) => (req.url.endsWith('/health') ? noAnswer() : undefined);
    await expect(signIn(model())).rejects.toThrow('The server’s answer couldn’t be read.');
  });

  test('a result whose Me has a profile that can’t be read signs in with the rest', async () => {
    const broken = {id: uid(2), name: 'Kit', kind: 'kid', hasPin: 'yes', pending: false};
    server.on('POST /auth/sign-in', () => ({
      body: {token: 'new', me: me({profiles: [avery, broken]})},
    }));
    const m = model();
    await signIn(m);
    expect(kept.get('token')).toBe('new');
    expect(m.phase).toEqual({kind: 'who'});
    expect(m.profiles.map((p) => p.id)).toEqual([uid(1)]);
    expect(m.reporter.recent.map((e) => e.context)).toContain('sign-in.me');
  });

  test('a usable result signs in', async () => {
    server.on('POST /auth/sign-in', () => ({body: {token: 'new', me: me()}}));
    const m = model();
    await signIn(m);
    expect(kept.get('token')).toBe('new');
    expect(healthAsked()).toBe(false);
  });
});

describe('a link', () => {
  const created = {
    id: uid(5),
    code: 'ABCD-EFGH',
    link: '/link?code=ABCD-EFGH',
    expiresAt: '2099-01-01T00:10:00Z',
    pollToken: 't',
  };
  /** The states a link goes through until it ends or reaches stop. */
  const states = (m: AppModel, stop: LinkState['kind'] = 'approved') =>
    new Promise<LinkState[]>((done) => {
      const seen: LinkState[] = [];
      const end = runLink({
        api: m.anonymous(found),
        base: BASE,
        deviceName: 'Fire TV',
        sleep: async () => {},
        mismatch: (refusal) => m.mismatch(BASE, refusal),
        onState: (s) => {
          seen.push(s);
          if (s.kind === stop || s.kind === 'failed') {
            end();
            done(seen);
          }
        },
      });
    });

  test('a code that can’t be used from a newer server names both versions', async () => {
    server.on('POST /device-links', () => ({status: 201, body: {id: uid(5)}}));
    server.on('GET /health', health(NEWER));
    const seen = await states(model());
    expect(seen.at(-1)).toEqual({
      kind: 'failed',
      message: `This app and the server don’t match. server.test runs Rabbit Ears 0.99.0; this app was built for ${API_VERSION}. Update whichever is older.`,
    });
  });

  test('an approval that can’t be used from a server too old says so', async () => {
    server.on('POST /device-links', () => ({status: 201, body: created}));
    server.on(`GET /device-links/${uid(5)}`, () => ({
      body: {status: 'approved', expiresAt: created.expiresAt, signIn: {token: 'x', me: {}}},
    }));
    server.on('GET /health', health(BEHIND));
    const seen = await states(model());
    expect(seen.at(-1)).toMatchObject({
      kind: 'failed',
      message: expect.stringMatching(/^This server needs an update\. /),
    });
  });

  test('a server that refuses this build as too old says the app needs an update', async () => {
    server.on('POST /device-links', TOO_OLD);
    const seen = await states(model());
    expect(seen.at(-1)).toEqual({kind: 'failed', message: NEEDS_UPDATE});
  });

  test('a status a newer server adds keeps it waiting, and no answer too', async () => {
    let polls = 0;
    server.on('POST /device-links', () => ({status: 201, body: created}));
    server.on(`GET /device-links/${uid(5)}`, () =>
      ++polls < 3
        ? {body: {status: 'paused', expiresAt: created.expiresAt, extra: 1}}
        : {
            body: {
              status: 'approved',
              expiresAt: created.expiresAt,
              signIn: {token: 'x', me: me()},
            },
          },
    );
    let dropped = false;
    instead = (req) =>
      req.url.includes('/device-links/') && !dropped ? ((dropped = true), noAnswer()) : undefined;
    const seen = await states(model());
    expect(seen.map((s) => s.kind)).toEqual(['starting', 'waiting', 'approved']);
    expect(healthAsked()).toBe(false);
  });
});
