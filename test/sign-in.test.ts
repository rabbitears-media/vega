import {API_BASE} from '@rabbit-ears/core';
import {
  PLATFORM,
  codeParts,
  linkAddress,
  linkStatus,
  runLink,
  type LinkState,
} from '../src/app/link';
import {candidates, findServer, parseAddress} from '../src/app/server';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';

test('a typed address is tidied to a host and a port other than TLS’s own', () => {
  expect(parseAddress(' Media.Example.com ')).toEqual({host: 'media.example.com'});
  expect(parseAddress('http://10.0.0.7:8477/web?x')).toEqual({host: '10.0.0.7', port: 8477});
  expect(parseAddress('https://media.example.com:443')).toEqual({host: 'media.example.com'});
  for (const bad of ['', 'two words', 'ftp://x', 'host:99999', '-x.example.com'])
    expect(parseAddress(bad)).toBeUndefined();
});

test('TLS is asked first, then plain http at the server’s port, or 80 when typed', () => {
  expect(candidates({host: 'nas.local'}).map((c) => c.base)).toEqual([
    'https://nas.local',
    'http://nas.local:8477',
  ]);
  expect(candidates({host: 'nas.local', port: 80}).map((c) => c.base)).toEqual([
    'https://nas.local:80',
    'http://nas.local',
  ]);
});

test('a server answering only plain http is found unencrypted', async () => {
  const health = {status: 'ok', version: '0.51.0', setupRequired: false, passwordReset: false};
  const found = await findServer('nas.local', async (req) =>
    req.url.startsWith('https:')
      ? Promise.reject(new TypeError('Network request failed'))
      : new Response(JSON.stringify(health), {headers: {'Content-Type': 'application/json'}}),
  );
  expect(found).toEqual({base: 'http://nas.local:8477', encrypted: false, health});
  await expect(findServer('nas.local', () => Promise.reject(new TypeError('x')))).rejects.toThrow(
    'No Rabbit Ears server',
  );
});

test('a link shows its code and QR, and signs in once approved', async () => {
  const server = new FakeServer();
  const created = {
    id: uid(5),
    code: 'ABCD-EFGH',
    link: `${BASE}/link/ABCD-EFGH`,
    expiresAt: '2099-01-01T00:10:00Z',
    pollToken: 't/1',
  };
  const me = {
    device: {id: uid(9), name: 'Fire TV'},
    account: {id: uid(1), name: 'Avery'},
    activeProfileId: uid(1),
    profiles: [],
  };
  const signIn = {token: 'secret', me: me as never};
  server.queue('POST /device-links', {status: 201, body: created});
  server.queue(
    `GET /device-links/${uid(5)}`,
    {body: {status: 'pending', expiresAt: created.expiresAt}},
    {status: 502, body: {}},
    {body: {status: 'approved', expiresAt: created.expiresAt, signIn}},
  );
  const states: LinkState[] = [];
  await new Promise<void>((done) =>
    runLink({
      api: server.api(''),
      base: BASE,
      deviceName: 'Fire TV',
      sleep: async () => {},
      mismatch: async () => undefined,
      onState: (s) => {
        states.push(s);
        if (s.kind === 'approved') done();
      },
    }),
  );
  expect(states.map((s) => s.kind)).toEqual(['starting', 'waiting', 'approved']);
  expect(states[1]).toMatchObject({qr: `${BASE}${API_BASE}/device-links/${uid(5)}/qr?token=t%2F1`});
  expect(states[2]).toEqual({kind: 'approved', signIn});
  expect(server.sent[0].body).toEqual({deviceName: 'Fire TV', platform: PLATFORM});
  expect(server.sent.slice(1).map((s) => s.query.get('token'))).toEqual(['t/1', 't/1', 't/1']);
});

test('a link the server no longer knows, or a failed poll past its expiry, ends expired', async () => {
  const ends = (expiresAt: string, poll: {status: number; body: unknown}) => {
    const server = new FakeServer();
    server.queue('POST /device-links', {
      status: 201,
      body: {id: uid(5), code: 'ABCD-EFGH', link: 'x', expiresAt, pollToken: 't'},
    });
    server.queue(`GET /device-links/${uid(5)}`, poll);
    const states: LinkState['kind'][] = [];
    let polls = 0;
    return new Promise<LinkState['kind'][]>((done) => {
      const end = () => {
        stop();
        done(states);
      };
      const stop = runLink({
        api: server.api(''),
        base: BASE,
        deviceName: 'Fire TV',
        sleep: async () => {
          if (++polls > 3) end();
        },
        mismatch: async () => undefined,
        onState: (s) => {
          states.push(s.kind);
          if (s.kind !== 'starting' && s.kind !== 'waiting') end();
        },
      });
    });
  };
  const gone = {status: 404, body: {code: 'not_found', message: 'Not found.'}};
  expect(await ends('2099-01-01T00:00:00Z', gone)).toEqual(['starting', 'waiting', 'expired']);
  expect(await ends('2020-01-01T00:00:00Z', {status: 502, body: {}})).toEqual([
    'starting',
    'waiting',
    'expired',
  ]);
});

test('the address to type is the public one when the server names it', () => {
  expect(linkAddress('http://10.0.0.7:8477')).toBe('10.0.0.7:8477/link');
  expect(linkAddress('http://10.0.0.7:8477', 'https://media.example.com/')).toBe(
    'media.example.com/link',
  );
});

test('a code splits at its dash, and a code without one stays whole', () => {
  expect(codeParts('K7QX-2MPD')).toEqual(['K7QX', '2MPD']);
  expect(codeParts('K7QX2M')).toEqual(['K7QX2M', undefined]);
});

test('the link status counts the code down, and says how each end came', () => {
  const link = {code: 'K7QX2M'} as never;
  const waiting: LinkState = {kind: 'waiting', link, qr: 'qr'};
  expect(linkStatus(waiting, 125)).toBe('Waiting for approval. This code expires in 2:05.');
  expect(linkStatus(waiting, 0)).toBe('This code expired.');
  expect(linkStatus({kind: 'starting'})).toBe('Getting a code.');
  expect(linkStatus({kind: 'denied'})).toBe('This code was turned down.');
  expect(linkStatus({kind: 'failed', message: 'No route.'})).toBe('No route.');
});
