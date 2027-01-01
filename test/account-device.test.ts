// Troubleshooting's details and report, the clears' wording, the changelog
// and moving the device between households.
import {ok, type Schemas} from '@rabbit-ears/core';
import {
  CLEARS,
  changelog,
  clearBody,
  clearDetail,
  moveDevice,
  report,
  sendTroubleshooting,
  troubleshooting,
} from '../src/app/account';
import type {Profile} from '../src/app/model';
import {lastSyncKey} from '../src/sync/engine';
import {ActionQueue} from '../src/sync/queue';
import type {SyncSession} from '../src/sync/session';
import {API_VERSION} from '../src/sync/version';
import entries from '../changelog-vega.json';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, account, uid} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

const me = {
  device: {id: uid(30), name: 'Living room'},
  household: {id: uid(7), name: 'Avery’s'},
  activeProfileId: uid(1),
  profiles: [],
} as unknown as Schemas['Me'];

const health = {status: 'ok', version: '0.51.0', setupRequired: false, passwordReset: false};
const readHealth = () => ok(server.api().GET('/health'));

test('Troubleshooting names this device, its server and what waits unsent, and no one else', async () => {
  const replica = await fixture.v1(async (db) => account(db, 1, 'Avery'));
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  await queue.act(
    'setProfilePreferences',
    uid(1),
    [{table: 'account', key: [uid(1)]}],
    (api) =>
      api.PUT('/profiles/{profileId}/preferences', {
        params: {path: {profileId: uid(1)}},
        body: {autoplay: false},
      }),
    async () => {},
  );
  server.on('GET /health', () => ({body: health}));
  const session = {
    replica,
    queue,
    engine: {
      ranges: {apiMin: '0.40.0', apiMax: '0.99.0', schemaMin: 1, schemaMax: 2},
    },
  } as unknown as SyncSession;
  const details = await troubleshooting({
    api: server.api(),
    session,
    me,
    base: BASE,
    profile: {id: uid(1), name: 'Avery'} as Profile,
    recent: [{at: '2026-12-14T10:00:00Z', context: 'home.load', message: 'Boom', level: 'error'}],
    osVersion: 'kepler 1',
    readHealth,
  });
  expect(details.online).toBe(true);
  expect(details.pending).toBe(1);
  expect(Object.fromEntries(details.rows.map((r) => [r.label, r.value]))).toMatchObject({
    Server: BASE,
    'Server version': '0.51.0',
    'Built for API': API_VERSION,
    'Sync schema': 'This app 1 · server 1–2',
    'Library replica': 'Version 1',
    Device: `Living room · ${uid(30)}`,
    Household: 'Avery’s',
    Profile: 'Avery',
    'Offline changes': '1',
  });
  expect(details.errors).toEqual(['2026-12-14T10:00:00Z home.load: Boom']);
  expect(report(details)).toContain('Profile: Avery\nOffline changes: 1');
});

test('with the server out of reach the page is offline and says so', async () => {
  const details = await troubleshooting({
    api: server.api(),
    me,
    recent: [],
    osVersion: '',
    readHealth,
  });
  expect(details.online).toBe(false);
  expect(details.pending).toBe(0);
  expect(details.rows.find((r) => r.label === 'Server version')?.value).toBe('Unknown');
  expect(details.rows.find((r) => r.label === 'Last sync')?.value).toBe('Never · Offline');
});

test('a replica whose last sync this device did not keep, or kept for another server, reads Unknown, not Never', async () => {
  const replica = await fixture.v1();
  const lastSync = async () => {
    const details = await troubleshooting({
      api: server.api(),
      session: {replica} as unknown as SyncSession,
      base: BASE,
      recent: [],
      osVersion: '',
      readHealth,
    });
    return details.rows.find((r) => r.label === 'Last sync')?.value;
  };
  expect(await lastSync()).toBe('Unknown · Offline');
  await replica.keep(lastSyncKey('https://other.test'), '1');
  expect(await lastSync()).toBe('Unknown · Offline');
  const at = Date.UTC(2026, 11, 30, 12);
  await replica.keep(lastSyncKey(BASE), String(at));
  expect(await lastSync()).toBe(`${new Date(at).toLocaleString()} · Offline`);
});

test('Send to server log sends the page as one troubleshooting entry, cut to what the server keeps', async () => {
  server.on('POST /client-errors', () => ({status: 204}));
  const details = {
    rows: [{label: 'Profile', value: 'x'.repeat(5000)}],
    errors: [],
    online: true,
    pending: 0,
  };
  await sendTroubleshooting(
    server.api(),
    details,
    '0.51.0',
    'kepler 1',
    new Date('2026-12-14T10:00:00Z'),
  );
  const [sent] = server.sent;
  const body = sent.body as Schemas['ClientErrorBatch'];
  expect(body).toMatchObject({appVersion: '0.51.0', osVersion: 'kepler 1'});
  expect(body.entries).toHaveLength(1);
  expect(body.entries[0]).toMatchObject({
    at: '2026-12-14T10:00:00.000Z',
    context: 'troubleshooting',
    level: 'troubleshooting',
    message: 'Troubleshooting details',
  });
  expect(body.entries[0].detail).toHaveLength(4000);
});

test('a refused report is thrown in the server’s words', async () => {
  server.on('POST /client-errors', () => ({
    status: 429,
    body: {code: 'too_many_requests', message: 'Slow down.'},
  }));
  await expect(
    sendTroubleshooting(server.api(), {rows: [], errors: [], online: true, pending: 0}, 'v', 'os'),
  ).rejects.toThrow('Slow down.');
});

test('a clear names the changes it would lose, and only Reset goes ahead offline', () => {
  expect(clearBody('cache', 0)).toBe(CLEARS.cache.body);
  expect(clearBody('cache', 1)).toBe(
    `${CLEARS.cache.body} 1 change made here hasn’t reached your server and will be lost.`,
  );
  expect(clearBody('reset', 3)).toContain('3 changes made here haven’t reached your server');
  expect(clearDetail('cache', false)).toBe('Needs a connection to your server');
  expect(clearDetail('reset', false)).not.toBe('Needs a connection to your server');
  expect(clearDetail('cache', true)).not.toBe('Needs a connection to your server');
});

test('the bundled changelog is newest first, each day once, and reads long', () => {
  const dates = (entries as {date: string}[]).map((e) => e.date);
  expect(dates).toEqual([...dates].sort().reverse());
  expect(new Set(dates).size).toBe(dates.length);
  expect(changelog(entries)[0].date).toMatch(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
  expect(
    changelog([
      {date: '2026-12-05', changes: ['One', '']},
      {date: '2026-12-4', changes: ['Bad date']},
      {date: '2026-12-03', changes: []},
    ]),
  ).toEqual([{date: 'December 5, 2026', changes: ['One']}]);
});

const overLimits = (days: {date: string; changes: string[]}[]) =>
  days.flatMap(({date, changes}) => [
    ...(changes.length > 12 ? [`${date} has ${changes.length} entries`] : []),
    ...changes.filter((c) => c.length > 80).map((c) => `${date}: ${c}`),
  ]);

test('the bundled changelog has at most 12 entries a day, each at most 80 characters', () => {
  expect(overLimits(entries)).toEqual([]);
  const day = (changes: string[]) => [{date: '2026-12-05', changes}];
  const long = 'x'.repeat(81);
  expect(overLimits(day(Array.from({length: 12}, (_, i) => `${i}`.padEnd(80, 'x'))))).toEqual([]);
  expect(overLimits(day([long]))).toEqual([`2026-12-05: ${long}`]);
  expect(overLimits(day(Array.from({length: 13}, String)))).toEqual(['2026-12-05 has 13 entries']);
});

const households = [
  {id: uid(7), name: 'Avery'},
  {id: uid(8), name: 'Fran'},
];

test('choosing the household the device starts in sends nothing', async () => {
  expect(await moveDevice({api: server.api(), households}, households[0])).toBeUndefined();
  expect(server.sent).toEqual([]);
});

test('choosing another moves the device, reads its Me and loads that household’s snapshot', async () => {
  const moved = {...me, household: {id: uid(8), name: 'Fran'}};
  server.on('PUT /me/household', () => ({status: 204}));
  server.on('GET /me', () => ({body: moved}));
  const replica = await fixture.v1();
  const reset = jest.fn(() => Promise.resolve());
  const session = {
    replica,
    queue: {flush: async () => ({kind: 'done'})},
    engine: {reset},
  } as unknown as SyncSession;
  expect(await moveDevice({api: server.api(), households, session}, households[1])).toEqual(moved);
  expect(server.sent.map((s) => [s.method, s.path, s.body])).toEqual([
    ['PUT', '/me/household', {householdId: uid(8)}],
    ['GET', '/me', undefined],
  ]);
  expect(reset).toHaveBeenCalledTimes(1);
});

test('unsent changes belong to the household being left, so the move waits for them', async () => {
  const replica = await fixture.v1();
  const session = {
    replica,
    queue: {flush: async () => ({kind: 'offline'})},
    engine: {reset: jest.fn()},
  } as unknown as SyncSession;
  await expect(moveDevice({api: server.api(), households, session}, households[1])).rejects.toThrow(
    'haven’t reached the server',
  );
  expect(server.sent).toEqual([]);
});

test('a refused move is thrown and the snapshot is left alone', async () => {
  server.on('PUT /me/household', () => ({
    status: 404,
    body: {code: 'not_found', message: 'No such household.'},
  }));
  const reset = jest.fn();
  const session = {
    replica: await fixture.v1(),
    queue: {flush: async () => ({kind: 'done'})},
    engine: {reset},
  } as unknown as SyncSession;
  await expect(moveDevice({api: server.api(), households, session}, households[1])).rejects.toThrow(
    'No such household.',
  );
  expect(reset).not.toHaveBeenCalled();
});

test('a Me whose device could not be read leaves the Device row out', async () => {
  const lacking = {...me, device: undefined} as unknown as typeof me;
  const details = await troubleshooting({
    api: server.api(),
    me: lacking,
    recent: [],
    osVersion: '',
    readHealth,
  });
  expect(details.rows.map((r) => r.label)).not.toContain('Device');
});
