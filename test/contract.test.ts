// The server's recorded answers, read through the app's own code: the oldest
// server it supports, the current one, and the current one with fields, enum
// values, a feature, a replica table and columns no client has seen.
import fs from 'node:fs';
import path from 'node:path';
import {Reporter} from '@rabbit-ears/core/report';
import {qualityMenu, pillText} from '@rabbit-ears/core/quality';
import {readProfile, rowLabel, savePreferences} from '../src/app/account';
import {DetailModel} from '../src/app/detail';
import {hasFeature} from '../src/app/features';
import {HomeModel, rowName} from '../src/app/home';
import {readTitles} from '../src/app/library';
import {usableMe} from '../src/app/mismatch';
import {AppModel, type Storage} from '../src/app/model';
import {SearchModel} from '../src/app/search';
import {findServer} from '../src/app/server';
import {PlaybackSession} from '../src/player/session';
import {Replica} from '../src/sync/replica';
import {nodeFolder} from './support/node-folder';

// A replica adopted from the server's snapshot takes seconds on a cold cache.
jest.setTimeout(60000);

const SETS = ['0.60.0', 'current', 'future'] as const;
const BASE = 'https://server.test';

interface Recording {
  file: string;
  method: string;
  path: string;
  status: number;
}

/** A server answering from one recorded set, keeping each request it was sent. */
class Recorded {
  readonly dir: string;
  readonly files: Recording[];
  readonly version: string;
  readonly sent: {method: string; path: string; body?: unknown}[] = [];
  private overrides = new Map<string, {status: number; file: string}>();

  constructor(set: string) {
    this.dir = path.join(__dirname, 'resources', 'contract', set);
    const manifest = JSON.parse(fs.readFileSync(path.join(this.dir, 'manifest.json'), 'utf8'));
    this.files = manifest.files;
    this.version = manifest.version;
  }

  body(file: string): unknown {
    return JSON.parse(fs.readFileSync(path.join(this.dir, file), 'utf8'));
  }

  /** The recorded answer by file name, as `getMe`. */
  answer(name: string) {
    return this.body(`${name}.json`);
  }

  /** The recorded request of file. */
  recording(file: string): Recording {
    return this.files.find((f) => f.file === file)!;
  }

  /** Answers method path, as `GET /api/v2/me`, with file's recording from now on. */
  override(route: string, file: string) {
    this.overrides.set(route, {status: this.recording(file).status, file});
  }

  fetch = async (req: Request): Promise<Response> => {
    // As the platform's fetch does, so a stopped sync ends.
    if (req.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = new URL(req.url);
    const text = await req.text();
    this.sent.push({
      method: req.method,
      path: url.pathname + url.search,
      body: text ? JSON.parse(text) : undefined,
    });
    const route = `${req.method} ${url.pathname}`;
    const forced = this.overrides.get(route);
    if (forced) return json(forced.status, this.body(forced.file));
    if (route.endsWith('/sync/version'))
      return new Promise((_, reject) =>
        req.signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))),
      );
    // Sign-in is not recorded: it answers the recorded Me.
    if (route.endsWith('/auth/sign-in')) return json(200, {token: 'tok', me: this.answer('getMe')});
    if (req.method === 'POST' && /\/(unlock|client-errors)$/.test(url.pathname))
      return new Response(null, {status: 204});
    const keys = (search: string) => [...new URLSearchParams(search).keys()].sort().join('&');
    const same = this.files.filter((f) => {
      const recorded = new URL(f.path, BASE);
      return (
        f.status < 300 &&
        f.method === req.method &&
        recorded.pathname === url.pathname &&
        f.file.endsWith('.json')
      );
    });
    const hit =
      same.find((f) => new URL(f.path, BASE).search === url.search) ??
      same.find((f) => keys(new URL(f.path, BASE).search) === keys(url.search)) ??
      same[0];
    if (!hit) return json(404, {code: 'not_found', message: route});
    return json(hit.status, this.body(hit.file));
  };

  /** A folder whose download serves the recorded snapshot. */
  folder() {
    const folder = nodeFolder();
    const snapshot = path.join(this.dir, 'snapshot.sqlite');
    return {
      ...folder,
      download: async (url: string, name: string) => {
        this.sent.push({method: 'GET', path: new URL(url).pathname + new URL(url).search});
        fs.copyFileSync(snapshot, folder.path(name));
        return 200;
      },
    };
  }

  /** A replica adopted from the recorded snapshot, as the profile. */
  async replica(profileId: string): Promise<Replica> {
    const folder = nodeFolder();
    const replica = new Replica(folder);
    await replica.open();
    const part = replica.partName();
    fs.copyFileSync(path.join(this.dir, 'snapshot.sqlite'), folder.path(part));
    await replica.adopt(part);
    replica.profile = profileId;
    return replica;
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

const memory = (): Storage & {kept: Map<string, string>} => {
  const kept = new Map<string, string>();
  return {
    kept,
    get: (k) => kept.get(k),
    set: (k, v) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
  };
};

const opened: {end(): Promise<unknown>}[] = [];
afterEach(async () => {
  for (const o of opened.splice(0)) await o.end();
});

const idOf = (route: string, after: string) => route.split(`/${after}/`)[1].split(/[/?]/)[0];

describe.each(SETS)('the recorded answers of server %s', (set) => {
  let server: Recorded;
  let me: {activeProfileId: string; profiles: {id: string}[]};
  beforeEach(() => {
    server = new Recorded(set);
    me = server.answer('getMe') as typeof me;
  });

  const replica = async () => {
    const r = await server.replica(me.activeProfileId);
    opened.push({end: () => r.close()});
    return r;
  };

  test('Health finds the server', async () => {
    const found = await findServer('server.test', server.fetch);
    expect(found.health).toMatchObject({status: 'ok', version: server.version});
    expect(hasFeature(found.health, 'future-feature')).toBe(set === 'future');
  });

  test('Me can be used', () => {
    expect(usableMe(me)).toBe(true);
  });

  test('each profile’s preferences read as settings this build shows', async () => {
    for (const p of me.profiles) {
      const read = await readProfile({api: {} as never, me: me as never}, p as never);
      expect(['button', 'auto', 'off']).toContain(read.introSkip);
      expect(['button', 'auto', 'off']).toContain(read.creditsSkip);
      expect([10, 20, 30, 60]).toContain(read.skipForward);
      for (const row of read.homeRows) expect(rowLabel(row.kind)).toEqual(expect.any(String));
    }
  });

  test('saving preferences reads its answer', async () => {
    const host = {api: (await signedInApi(server)).api};
    await expect(
      savePreferences(host, me.profiles[0] as never, {autoplay: true}),
    ).resolves.toBeUndefined();
  });

  test('Home reads every row it shows, each named', async () => {
    const home = new HomeModel({
      api: (await signedInApi(server)).api,
      replica: await replica(),
      base: BASE,
      profileId: me.activeProfileId,
      today: () => '2026-12-20',
    });
    expect(await home.load()).toBe(true);
    expect(home.rows.length).toBeGreaterThan(0);
    for (const row of home.rows) {
      expect(rowName(row)).toEqual(expect.any(String));
      expect(row.entries.length).toBeGreaterThan(0);
    }
  });

  test('a movie’s page reads its editions, and a title the server lacks reads none', async () => {
    const api = (await signedInApi(server)).api;
    const r = await replica();
    const movie = idOf(server.recording('getItem-movie.json').path, 'items');
    const page = new DetailModel({api, replica: r, profileId: me.activeProfileId, itemId: movie});
    await page.load();
    expect(page.item?.kind).toBe('movie');
    expect(page.editions.length).toBeGreaterThan(0);

    server.override(`GET /api/v2/items/${movie}`, 'getItem-404.json');
    const lacking = new DetailModel({
      api,
      replica: r,
      profileId: me.activeProfileId,
      itemId: movie,
    });
    await lacking.load();
    expect(lacking.item?.kind).toBe('movie');
    expect(lacking.editions).toEqual([]);
  });

  test('Search shows what it finds', async () => {
    const search = new SearchModel({
      api: (await signedInApi(server)).api,
      replica: await replica(),
      base: BASE,
      profileId: me.activeProfileId,
      delay: 0,
    });
    await search.type('Lantern');
    expect(search.error).toBeUndefined();
    expect(search.sections.length).toBeGreaterThan(0);
  });

  test('a playback session starts, and its quality reads', async () => {
    const session = new PlaybackSession((await signedInApi(server)).api, {
      profileId: me.activeProfileId,
      itemId: idOf(server.recording('getItem-movie.json').path, 'items'),
      snapshot: async () => ({} as never),
    });
    const stream = await session.begin();
    expect(stream.sessionId).toEqual(expect.any(String));
    expect(pillText(stream).label).toEqual(expect.any(String));
    expect(qualityMenu(stream, 'auto').entries.length).toBeGreaterThan(0);
  });

  test('a launch signs in, syncs and browses, and the next launch continues', async () => {
    const storage = memory();
    const reporter = new Reporter();
    const folder = server.folder();
    const make = () => {
      const m = new AppModel({
        storage,
        folder,
        reporter,
        fetch: server.fetch,
        deviceModel: 'Fire TV',
      });
      opened.push({end: async () => m.session?.end(false)});
      return m;
    };
    const m = make();
    await m.signInWithPassword(await findServer('server.test', server.fetch), 'a@b.test', 'pw');
    expect(m.phase).toEqual({kind: 'who'});
    const profile = m.profiles.find((p) => p.id === me.activeProfileId)!;
    await m.choose(profile);
    expect(m.phase).toEqual({kind: 'browsing'});
    await m.session!.engine.catchUp();
    expect(m.session!.engine.unsupported).toBe(false);
    expect(m.session!.replica.isEmpty).toBe(false);
    expect(server.sent.map((s) => s.path)).toEqual(
      expect.arrayContaining([
        '/api/v2/sync/changes?schema=1',
        '/api/v2/sync/snapshot?schema=1',
        '/api/v2/sync/changes?schema=1&afterVersion=42',
      ]),
    );
    await m.session!.end(false);

    storage.set('remember', '1');
    const next = make();
    await next.start();
    expect(next.phase).toEqual({kind: 'browsing'});
    expect(next.profile?.id).toBe(me.activeProfileId);
    expect(next.session!.replica.isEmpty).toBe(false);
  });

  test('a launch the server no longer knows signs out', async () => {
    const storage = memory();
    storage.set('server', BASE);
    storage.set('token', 'tok');
    server.override('GET /api/v2/me', 'getMe-401.json');
    const m = new AppModel({
      storage,
      folder: server.folder(),
      reporter: new Reporter(),
      fetch: server.fetch,
      deviceModel: 'Fire TV',
    });
    opened.push({end: async () => m.session?.end(false)});
    await m.start();
    expect(m.phase).toEqual({kind: 'server'});
  });

  test('the snapshot is adopted, kept at launch and read by Home and the library', async () => {
    const r = await replica();
    expect(await r.dropOutdated()).toBe(false);
    expect(r.isEmpty).toBe(false);
    const movies = await readTitles(r, me.activeProfileId, {kind: 'movie'});
    const shows = await readTitles(r, me.activeProfileId, {kind: 'show'});
    expect(movies.length).toBeGreaterThan(0);
    expect(shows.length).toBeGreaterThan(0);
  });
});

/** The app signed in at server with the recorded Me, as a password sign-in answers it. */
async function signedIn(m: AppModel, server: Recorded): Promise<AppModel> {
  await m.signInWithPassword(await findServer('server.test', server.fetch), 'a@b.test', 'pw');
  return m;
}

async function signedInApi(server: Recorded): Promise<AppModel> {
  const m = new AppModel({
    storage: memory(),
    folder: server.folder(),
    reporter: new Reporter(),
    fetch: server.fetch,
    deviceModel: 'Fire TV',
  });
  opened.push({end: async () => m.session?.end(false)});
  return signedIn(m, server);
}
