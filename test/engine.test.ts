import fs from 'node:fs';
import {API_BASE, createApi} from '@rabbit-ears/core';
import {ID, uuid} from '../src/sync/db';
import {SyncEngine, lastSyncKey} from '../src/sync/engine';
import {ActionQueue} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import {SyncSession} from '../src/sync/session';
import {API_VERSION, REPLAY_VERSION} from '../src/sync/version';
import {BASE, FakeServer, RANGES} from './support/fake-server';
import {Fixture, uid, poke} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

function engine(replica: Replica, flush = async () => {}, signOut = async () => {}) {
  return new SyncEngine({
    base: BASE,
    replica,
    api: server.api(),
    flush,
    signOut,
    snapshot: async (_schema, name) => {
      fs.renameSync(fixture.folder.path(fixture.served()), fixture.folder.path(name));
    },
    sleep: async () => {},
  });
}

const diff = (version: number, more: object = {}) => ({
  body: {mode: 'diff', ranges: RANGES, version, tables: [], tombstones: [], ...more},
});

const libraries = (replica: Replica) =>
  replica.read((db) => db.all(`SELECT ${uuid('id')} AS id, name FROM library ORDER BY name`));

test('a first pass adopts a snapshot, then pages through diffs to the watermark', async () => {
  const replica = await fixture.open();
  const pages = [
    () => ({body: {mode: 'snapshot', ranges: RANGES}}),
    (afterVersion: number) =>
      diff(afterVersion, {
        cursor: 'c1',
        tables: [
          {name: 'library', columns: ['id', 'name', 'kind'], rows: [[uid(900), 'Zines', 'movies']]},
        ],
      }),
    () => diff(9000),
  ];
  server.on('GET /sync/changes', (url) =>
    pages.shift()!(Number(url.searchParams.get('afterVersion'))),
  );
  await engine(replica).catchUp();
  expect(await replica.read((db) => db.all('SELECT version, cursor FROM sync_state'))).toEqual([
    {version: 9000, cursor: null},
  ]);
  const changes = server.sent.filter((s) => s.path === '/sync/changes');
  expect(changes.map((s) => s.query.get('after'))).toEqual([null, null, 'c1']);
  // A page with a cursor reports `afterVersion` as its version, so the pass's next page asks from it too.
  expect(changes[2].query.get('afterVersion')).toBe(changes[1].query.get('afterVersion'));
  // The deprecated names with the new ones are a bad_request.
  expect(changes.flatMap((s) => [s.query.get('since'), s.query.get('cursor')])).toEqual(
    Array(6).fill(null),
  );
  // The id arrived as its string and is stored as its bytes, so it matches a bound id.
  expect(
    await replica.read((db) => db.all(`SELECT name FROM library WHERE id = ${ID}`, [uid(900)])),
  ).toEqual([{name: 'Zines'}]);
});

test('tombstones delete by key, and a diff names an id only as a canonical string', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  const [first] = await libraries(replica);
  server.queue(
    'GET /sync/changes',
    diff(500, {tombstones: [{table: 'library', keys: [[first.id]]}]}),
  );
  await engine(replica).catchUp();
  expect((await libraries(replica)).map((r) => r.id)).not.toContain(first.id);

  server.queue(
    'GET /sync/changes',
    diff(501, {
      tables: [
        {
          name: 'library',
          columns: ['id', 'name'],
          rows: [['00000000000070008000000000000384', 'x']],
        },
      ],
    }),
  );
  await expect(engine(replica).catchUp()).rejects.toThrow('an id');
});

test('a table’s shape is read once a replica, and again in a replica that replaces it', async () => {
  const asked = fixture.queries();
  const shapes = () =>
    asked.filter(([sql, args]) => sql.includes('pragma_table_info') && args?.[0] === 'library');
  const replica = await fixture.v1();
  const e = engine(replica);
  const page = (version: number, columns: string[], row: string[]) =>
    diff(version, {tables: [{name: 'library', columns, rows: [row]}]});
  server.queue('GET /sync/changes', page(2, ['id', 'name'], [uid(1), 'A']));
  await e.catchUp();
  server.queue('GET /sync/changes', diff(3, {tombstones: [{table: 'library', keys: [[uid(1)]]}]}));
  await e.catchUp();
  expect(shapes()).toHaveLength(1);

  await replica.adopt(
    await fixture.v1File(async (db) => db.run('ALTER TABLE library ADD COLUMN note TEXT')),
  );
  server.queue('GET /sync/changes', page(4, ['id', 'name', 'note'], [uid(2), 'B', 'new']));
  await e.catchUp();
  expect(shapes()).toHaveLength(2);
  expect(await replica.read((db) => db.all('SELECT name, note FROM library'))).toEqual([
    {name: 'B', note: 'new'},
  ]);
});

test('a diff meeting queued changes is dropped and the queue is flushed again', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  await poke(replica, (db) =>
    db.run(
      'INSERT INTO queue.action(uuid, operation_id, method, path, body, profile_id, at) ' +
        `VALUES ('a', 'putWatchState', 'PUT', '/x', NULL, ${ID}, 0)`,
      [uid(1)],
    ),
  );
  let flushes = 0;
  server.queue(
    'GET /sync/changes',
    diff(900, {tables: [{name: 'library', columns: ['id', 'name'], rows: [[uid(902), 'Late']]}]}),
  );
  await engine(replica, async () => {
    if (++flushes === 2) await poke(replica, (db) => db.run('DELETE FROM queue.action'));
  }).catchUp();
  expect(flushes).toBe(2);
  expect((await libraries(replica)).map((r) => r.name)).toContain('Late');
});

test('mode unsupported stops syncing and writes nothing', async () => {
  const replica = await fixture.open();
  server.queue('GET /sync/changes', {
    body: {mode: 'unsupported', ranges: {...RANGES, schemaMin: 2, schemaMax: 3}},
  });
  const e = engine(replica);
  await e.catchUp();
  expect(e.unsupported).toBe(true);
  expect(replica.isEmpty).toBe(true);
  await e.follow();
  expect(server.paths()).toEqual(['/sync/changes']);
});

test('the last sync kept is when a pass last caught up; one that failed or met an unsupported server is none, and a reset forgets it', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  const pass = (at: number) =>
    new SyncEngine({
      replica,
      api: server.api(),
      base: BASE,
      flush: async () => {},
      signOut: async () => {},
      snapshot: async () => {},
      now: () => at,
    });
  const kept = () => replica.kept(lastSyncKey(BASE));
  server.queue('GET /sync/changes', diff(600));
  await pass(1).catchUp();
  expect(await kept()).toBe('1');
  server.queue('GET /sync/changes', {status: 503, body: {code: 'unavailable', message: ''}});
  await expect(pass(2).catchUp()).rejects.toThrow();
  expect(await kept()).toBe('1');
  server.queue('GET /sync/changes', {body: {mode: 'unsupported', ranges: RANGES}});
  await pass(3).catchUp();
  expect(await kept()).toBe('1');
  server.queue('GET /sync/changes', {status: 503, body: {code: 'unavailable', message: ''}});
  await expect(pass(4).reset()).rejects.toThrow();
  expect(await kept()).toBeUndefined();
});

test('a server that replays no batch claiming REPLAY_VERSION stops syncing', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  server.on('GET /sync/changes', () =>
    diff(1, {ranges: {...RANGES, apiMin: `${REPLAY_VERSION}.1`}}),
  );
  const past = engine(replica);
  await past.catchUp();
  expect(past.unsupported).toBe(true);
  server.on('GET /sync/changes', () => diff(1, {ranges: {...RANGES, apiMin: REPLAY_VERSION}}));
  const at = engine(replica);
  await at.catchUp();
  expect(at.unsupported).toBe(false);
  expect(at.serverOlder).toBe(false);
});

test.each([
  [
    'older than this build',
    {apiMax: '0.1.0'},
    `Update the Rabbit Ears server to keep this device in sync. The server runs Rabbit Ears 0.1.0; this app needs ${REPLAY_VERSION} or later.`,
  ],
  [
    'past this build',
    {apiMin: '9.0.0', apiMax: '9.9.0'},
    `Update this app to keep this device in sync. The server runs Rabbit Ears 9.9.0; this app was built for ${API_VERSION}.`,
  ],
])(
  'a server %s that refuses a queued change says what to update',
  async (_name, ranges, update) => {
    const replica = await fixture.open();
    await replica.adopt(fixture.served());
    await poke(replica, (db) =>
      db.run(
        'INSERT INTO queue.action(uuid, operation_id, method, path, body, profile_id, at) ' +
          `VALUES ('a', 'putWatchState', 'PUT', '/x', NULL, ${ID}, 0)`,
        [uid(1)],
      ),
    );
    await replica.close();
    server.on('POST /sync/actions', () => ({
      body: {results: [{id: 'a', result: 'rejected', code: 'unsupported_version'}]},
    }));
    server.on('GET /sync/changes', () => diff(1, {ranges: {...RANGES, ...ranges}}));
    const notices: string[] = [];
    const session = await SyncSession.open({
      folder: fixture.folder,
      api: server.api(),
      base: BASE,
      token: 'token',
      signOut: async () => {},
      notice: (m) => notices.push(m),
      report: () => {},
    });
    await session.engine.catchUp().catch(() => {});
    await session.end(false);
    expect(notices).toEqual([update]);
  },
);

test('follow catches up on each ring and signs out when the device is unknown', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  let signedOut = false;
  server.queue('GET /sync/changes', diff(600), diff(601), {
    status: 401,
    body: {code: 'unauthorized', message: 'no'},
  });
  server.queue(
    'GET /sync/version',
    {body: {changed: false, ranges: RANGES}},
    {body: {changed: true, ranges: RANGES}},
  );
  await engine(
    replica,
    async () => {},
    async () => {
      signedOut = true;
    },
  ).follow();
  expect(signedOut).toBe(true);
  expect(server.paths()).toEqual(
    [
      '/sync/changes',
      '/sync/version',
      '/sync/version',
      '/sync/changes',
      '/sync/version',
      '/sync/changes',
    ].slice(0, server.sent.length),
  );
  expect(server.sent.find((s) => s.path === '/sync/version')?.query.get('afterVersion')).toBe(
    '600',
  );
});

test('follow tries again after any refusal but the one of the device', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  let signedOut = false;
  server.queue(
    'GET /sync/changes',
    {status: 400, body: {code: 'bad_request', message: 'cursor is not one of this pass’s'}},
    {status: 403, body: {message: 'a proxy refused'}},
    diff(600),
    {status: 401, body: {code: 'unauthorized', message: 'no'}},
  );
  server.queue('GET /sync/version', {body: {changed: true, ranges: RANGES}});
  await engine(
    replica,
    async () => {},
    async () => {
      signedOut = true;
    },
  ).follow();
  expect(server.paths()).toEqual([
    '/sync/changes',
    '/sync/changes',
    '/sync/changes',
    '/sync/version',
    '/sync/changes',
  ]);
  expect(signedOut).toBe(true);
});

/** A 401 not in the server's own format, as a proxy's sign-in page answers. */
const PROXY_401 = {status: 401, body: {message: 'Sign in to the proxy'}};

test('follow signs out only on the server’s own unauthorized, not a proxy’s 401', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  let signedOut = false;
  server.queue('GET /sync/changes', PROXY_401, diff(600), {
    status: 401,
    body: {code: 'unauthorized', message: 'no'},
  });
  server.queue('GET /sync/version', {body: {changed: true, ranges: RANGES}});
  await engine(
    replica,
    async () => {},
    async () => {
      signedOut = true;
    },
  ).follow();
  expect(server.paths()).toEqual([
    '/sync/changes',
    '/sync/changes',
    '/sync/version',
    '/sync/changes',
  ]);
  expect(signedOut).toBe(true);
});

test('a snapshot refused with a 401, whose answer can’t say whose it is, does not sign out', async () => {
  let signedOut = false;
  server.queue(
    'GET /sync/changes',
    {body: {mode: 'snapshot', ranges: RANGES}},
    {
      status: 401,
      body: {code: 'unauthorized', message: 'no'},
    },
  );
  const session = await SyncSession.open({
    folder: {...fixture.folder, download: async () => 401},
    api: server.api(),
    base: BASE,
    token: 'token',
    signOut: async () => {
      signedOut = true;
    },
    notice: () => {},
    report: () => {},
  });
  await expect(session.engine.catchUp()).rejects.toMatchObject({status: 401, code: undefined});
  expect(signedOut).toBe(false);
  await session.engine.follow();
  expect(signedOut).toBe(true);
  await session.end(false);
});

test('a replica damaged past what open checks gives way to a snapshot once the first pass settles', async () => {
  await fixture.damaged();
  server.queue('GET /sync/changes', diff(2), {body: {mode: 'snapshot', ranges: RANGES}}, diff(3));
  const reports: string[] = [];
  const session = await SyncSession.open({
    folder: {
      ...fixture.folder,
      download: async (_url, name) => {
        fs.renameSync(fixture.folder.path(fixture.served()), fixture.folder.path(name));
        return 200;
      },
    },
    api: server.api(),
    base: BASE,
    token: 'token',
    signOut: async () => {},
    notice: () => {},
    report: (context) => reports.push(context),
  });
  expect(session.replica.isEmpty).toBe(false);
  for (let i = 0; i < 500 && server.sent.length < 3; i++) await new Promise((r) => setImmediate(r));
  await session.engine.catchUp();
  expect(reports).toEqual(['launch.replica']);
  expect(server.sent.slice(0, 3).map((s) => s.query.get('afterVersion'))).toEqual([
    '1',
    null,
    expect.any(String),
  ]);
  expect(
    await session.replica.read((db) => db.all("SELECT name FROM sqlite_schema WHERE name = 'pad'")),
  ).toEqual([]);
  await session.end(false);
});

test('a doorbell unanswered for 35 s is let go as not rung, leaving no timer', async () => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
  try {
    const replica = await fixture.open();
    await replica.adopt(fixture.served());
    let signedOut = false;
    server.queue('GET /sync/changes', diff(600), {
      status: 401,
      body: {code: 'unauthorized', message: 'no'},
    });
    let rings = 0;
    server.on('GET /sync/version', () =>
      rings++ === 0 ? new Promise(() => {}) : {body: {changed: true, ranges: RANGES}},
    );
    const asked: Request[] = [];
    const e = new SyncEngine({
      base: BASE,
      replica,
      api: createApi({
        baseUrl: BASE + API_BASE,
        fetch: (req) => {
          asked.push(req);
          return server.fetch(req);
        },
      }),
      flush: async () => {},
      signOut: async () => {
        signedOut = true;
      },
      snapshot: async () => {},
      sleep: async () => {},
    });
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 500 && !done(); i++) await new Promise((r) => setImmediate(r));
    };
    const following = e.follow();
    await until(() => rings === 1);
    await jest.advanceTimersByTimeAsync(34_999);
    expect(server.paths()).toEqual(['/sync/changes', '/sync/version']);
    await jest.advanceTimersByTimeAsync(1);
    await until(() => signedOut);
    expect(server.paths()).toEqual([
      '/sync/changes',
      '/sync/version',
      '/sync/version',
      '/sync/changes',
    ]);
    await following;
    expect(asked[1].signal.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

// Vega pauses a backgrounded app's timers, and its long poll would only be lost to a sleep.
test('follow waits on no doorbell in the background, and catches up once back', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  let signedOut = false;
  server.queue('GET /sync/changes', diff(600), diff(601), {
    status: 401,
    body: {code: 'unauthorized', message: 'no'},
  });
  const polls: Request[] = [];
  server.on('GET /sync/version', () =>
    polls.length === 1 ? new Promise(() => {}) : {body: {changed: true, ranges: RANGES}},
  );
  const e = new SyncEngine({
    base: BASE,
    replica,
    api: createApi({
      baseUrl: BASE + API_BASE,
      fetch: (req) => {
        if (req.url.includes('/sync/version')) polls.push(req);
        return server.fetch(req);
      },
    }),
    flush: async () => {},
    signOut: async () => {
      signedOut = true;
    },
    snapshot: async () => {},
    sleep: async () => {},
  });
  const ticks = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
  };
  const following = e.follow();
  for (let i = 0; i < 500 && polls.length < 1; i++) await ticks(1);
  e.suspend();
  await ticks(50);
  expect(polls[0].signal.aborted).toBe(true);
  expect(server.paths()).toEqual(['/sync/changes', '/sync/version']);
  e.resume();
  await following;
  expect(signedOut).toBe(true);
  expect(server.paths()).toEqual([
    '/sync/changes',
    '/sync/version',
    '/sync/changes',
    '/sync/version',
    '/sync/changes',
  ]);
});

test('a resume after stop starts nothing', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  server.queue('GET /sync/changes', diff(600));
  const e = engine(replica);
  e.suspend();
  const following = e.follow();
  await new Promise((r) => setTimeout(r, 20));
  expect(server.paths()).toEqual([]);
  e.stop();
  e.resume();
  await following;
  expect(server.paths()).toEqual([]);
});

test('the queue’s writes reach the replica at once and the server as a replayed batch', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  const rejected: string[] = [];
  server.on('POST /sync/actions', (_u, body) => ({
    body: {
      results: (body as {actions: {id: string}[]}).actions.map((a, i) => ({
        id: a.id,
        result: i === 0 ? 'accepted' : 'rejected',
        code: 'forbidden',
      })),
    },
  }));
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    notice: (op) => rejected.push(op),
    debounce: () => new Promise(() => {}),
    now: () => Date.UTC(2026, 0, 2),
  });
  const [item] = await replica.read((db) => db.all(`SELECT ${uuid('id')} AS id FROM item LIMIT 1`));
  const profile = uid(201);
  replica.profile = profile;
  for (const watched of [true, false]) {
    await queue.act(
      'putWatchState',
      profile,
      [{table: 'watch_state', key: [profile, String(item.id)]}],
      (api) =>
        api.PUT('/profiles/{profileId}/watch-state/{itemId}', {
          params: {path: {profileId: profile, itemId: String(item.id)}},
          body: {watched, positionMs: 0},
        }),
      (db, at) =>
        db.run(
          'INSERT OR REPLACE INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
            `changed_at) VALUES (${ID}, ${ID}, 0, ?, 0, ?)`,
          [profile, String(item.id), watched ? 1 : 0, at],
        ),
    );
  }
  expect(
    await replica.read((db) =>
      db.all(`SELECT watched FROM watch_state WHERE account_id = ${ID} AND item_id = ${ID}`, [
        profile,
        String(item.id),
      ]),
    ),
  ).toEqual([{watched: 0}]);
  expect(await queue.flush()).toEqual({kind: 'done'});
  const [batch] = server.sent.filter((s) => s.path === '/sync/actions');
  const actions = (batch.body as {apiVersion: string; actions: Record<string, unknown>[]}).actions;
  expect(actions).toHaveLength(2);
  expect(actions[0]).toMatchObject({
    seq: expect.any(Number),
    operationId: 'putWatchState',
    method: 'PUT',
    path: `/profiles/${profile}/watch-state/${item.id}`,
    actingProfileId: profile,
    at: '2026-01-02T00:00:00.000Z',
    touched: [{table: 'watch_state', key: [profile, item.id]}],
    body: {watched: true, positionMs: 0},
  });
  expect(rejected).toEqual(['putWatchState']);
  expect(await replica.read((db) => db.all('SELECT count(*) AS n FROM queue.action'))).toEqual([
    {n: 0},
  ]);
});

test('a batch the server stops short of stays queued, and a refusal of the device is told', async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  server.queue('POST /sync/actions', {body: {results: []}}, PROXY_401, {
    status: 401,
    body: {code: 'unauthorized', message: 'no'},
  });
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  await queue.act(
    'setProfilePreferences',
    uid(201),
    [{table: 'home_row', key: [uid(201), 'next_up']}],
    (api) =>
      api.PUT('/profiles/{profileId}/preferences', {
        params: {path: {profileId: uid(201)}},
        body: {},
      }),
    async () => {},
  );
  expect(await queue.flush()).toEqual({kind: 'offline'});
  // A proxy's 401 is no refusal of the device: the batch waits as for no answer.
  expect(await queue.flush()).toEqual({kind: 'offline'});
  expect((await queue.flush()).kind).toBe('refused');
  expect(await replica.read((db) => db.all('SELECT count(*) AS n FROM queue.action'))).toEqual([
    {n: 1},
  ]);
});
