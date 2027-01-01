// Pages read from Avery's replica, with related titles from the server.
import {formatParts} from '@rabbit-ears/core/format';
import {
  DetailModel,
  audioLabel,
  collectionPlace,
  fileSize,
  readCollection,
  readEditions,
  readPerson,
  videoLine,
  type Track,
} from '../src/app/detail';
import {SyncEngine} from '../src/sync/engine';
import {ReplicaEmpty, type Replica} from '../src/sync/replica';
import {BASE, FakeServer, RANGES} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {world} from './detail-world';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

async function model(id: number) {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const m = new DetailModel({api: server.api(), replica, profileId: uid(1), itemId: uid(id)});
  return {replica, m};
}

test('a movie shows its metadata, cast, crew, collections, editions and tracks before the server answers', async () => {
  server.on(`GET /items/${uid(11)}/related`, () => ({
    status: 503,
    body: {code: 'unavailable', message: ''},
  }));
  const {m} = await model(11);
  await m.load();
  expect(m.item?.parsedTitle).toBe('Antenna');
  expect(m.item?.metadata).toMatchObject({
    overview: 'A signal.',
    runtimeMinutes: 100,
    contentRating: 'PG',
  });
  expect(m.credits.cast.map((c) => [c.name, c.character])).toEqual([['Pat Actor', 'Lead']]);
  expect(m.credits.crew.map((c) => [c.name, c.job])).toEqual([
    ['Quinn Maker', 'Director'],
    ['Quinn Maker', 'Writer'],
  ]);
  expect(m.collections.map((c) => [c.name, c.movieCount])).toEqual([['Trilogy', 3]]);
  expect(m.mediaOf().tracks.map((t) => t.kind)).toEqual(['video', 'audio']);
  expect(m.mediaOf().tracks.map((t) => t.forced)).toEqual([false, false]);
  expect(m.editions.map((e) => e.name)).toEqual(['Standard', 'Extended']);
  expect(m.mediaOf(uid(111)).tracks.map((t) => t.kind)).toEqual(['video', 'audio']);
  expect(m.mediaOf(uid(112)).tracks).toEqual([]);
  expect(m.related).toBeUndefined();
  expect(server.paths()).toEqual([`/items/${uid(11)}/related`]);
});

test('the server’s related titles join the page once asked', async () => {
  server.on(`GET /items/${uid(11)}/related`, () => ({
    body: {collections: [], next: {id: uid(12), kind: 'movie', parsedTitle: 'Bunny'}},
  }));
  const {m} = await model(11);
  let draws = 0;
  m.subscribe(() => draws++);
  await m.load();
  expect(m.related?.next?.parsedTitle).toBe('Bunny');
  expect(draws).toBe(2);
  await m.load();
  expect(server.paths()).toEqual([`/items/${uid(11)}/related`]);
});

test('a show lists its seasons with specials last and every episode in viewing order', async () => {
  const {m} = await model(20);
  await m.load();
  expect(m.children.map((c) => c.parsedTitle)).toEqual(['Season 1', 'Season 2', 'Specials']);
  expect(m.episodes.map((e) => e.parsedTitle)).toEqual(['Launch', 'Burn', 'Return', 'Outtakes']);
  expect(m.states.get(uid(23))?.positionMs).toBe(600000);
  expect(server.sent).toEqual([]);
});

test('a season has its show, its episodes and their states; an episode its season and show', async () => {
  const season = await model(21);
  await season.m.load();
  expect(season.m.show?.parsedTitle).toBe('Orbit');
  expect(season.m.children.map((c) => c.parsedTitle)).toEqual(['Launch', 'Burn']);
  const ep = await model(23);
  await ep.m.load();
  expect([ep.m.show?.parsedTitle, ep.m.season?.parsedTitle]).toEqual(['Orbit', 'Season 1']);
  expect(ep.m.item?.showTitle).toBe('Orbit');
});

test('a page stays loading while there is no replica yet', async () => {
  const replica = {read: () => Promise.reject(new ReplicaEmpty())} as unknown as Replica;
  const m = new DetailModel({api: server.api(), replica, profileId: uid(1), itemId: uid(11)});
  const drawn = jest.fn();
  m.subscribe(drawn);
  await m.load();
  expect(m.loaded).toBe(false);
  expect(drawn).not.toHaveBeenCalled();
});

test('a title the replica lacks is not found, and a favorite shows as one', async () => {
  const gone = await model(999);
  const drawn = jest.fn();
  gone.m.subscribe(drawn);
  await gone.m.load();
  expect(gone.m.item).toBeUndefined();
  expect(gone.m.loaded).toBe(true);
  expect(drawn).toHaveBeenCalledTimes(1);
  const {m, replica} = await model(11);
  await poke(replica, (db) =>
    db.run(
      `INSERT INTO favorite VALUES (x'00000000000070008000000000000001', x'0000000000007000800000000000000b', 0)`,
    ),
  );
  await m.load();
  expect(m.favorite).toBe(true);
});

test('a star change reads the star again and nothing else of the page', async () => {
  const {m, replica} = await model(20);
  await m.load();
  const {episodes, children, credits} = m;
  let draws = 0;
  m.subscribe(() => draws++);
  await poke(replica, (db) => db.run(`INSERT INTO favorite VALUES (${sqlId(1)}, ${sqlId(20)}, 0)`));
  await m.readFavorite();
  expect(m.favorite).toBe(true);
  expect(draws).toBe(1);
  expect([m.episodes, m.children, m.credits]).toEqual([episodes, children, credits]);
  expect(m.episodes).toBe(episodes);
});

test('a title’s editions read from the replica as the server answers them, default first', async () => {
  const {replica} = await model(11);
  expect(await replica.read((db) => readEditions(db, uid(11)))).toEqual([
    {
      id: uid(111),
      name: 'Standard',
      isDefault: true,
      runtimeMs: 6000000,
      copies: [{mediaFileId: uid(211), quality: '1080p', width: 1920, height: 1080}],
    },
    {
      id: uid(112),
      name: 'Extended',
      isDefault: false,
      runtimeMs: 6000000,
      copies: [{mediaFileId: uid(212)}],
    },
  ]);
  // Two untagged cuts are named by their runtimes; one on disk is the default over one missing.
  await poke(replica, async (db) => {
    await db.run(`UPDATE edition SET tag = NULL, runtime_ms = 5400000 WHERE id = ${sqlId(112)}`);
    await db.run(`UPDATE media_file SET missing_at = 1 WHERE id = ${sqlId(211)}`);
  });
  const [first, second] = await replica.read((db) => readEditions(db, uid(11)));
  expect([first.name, first.isDefault, second.name, second.isDefault]).toEqual([
    '90-minute cut',
    true,
    '100-minute cut',
    false,
  ]);
  expect(second.copies[0].unavailable).toBe(true);
  expect(await replica.read((db) => readEditions(db, uid(20)))).toEqual([]);
});

test('a person has their titles by name, and a collection its movies in release order', async () => {
  const {replica} = await model(11);
  const found = await readPerson(replica, uid(1), uid(71));
  expect([found?.person.name, found?.items.map((i) => i.parsedTitle)]).toEqual([
    'Quinn Maker',
    ['Antenna'],
  ]);
  expect(await readPerson(replica, uid(1), uid(999))).toBeUndefined();
  const page = await readCollection(replica, uid(1), uid(60));
  expect(page?.collection).toMatchObject({name: 'Trilogy', movieCount: 3, unwatchedCount: 3});
  expect(page?.movies.map((i) => i.parsedTitle)).toEqual(['Antenna', 'Bunny', 'Comet']);
});

// The server retires `shown_credit`: a table, then a view, then gone. The table here is empty.
test.each([
  ['a table', []],
  [
    'a view',
    [
      'DROP TABLE shown_credit',
      'CREATE VIEW shown_credit AS SELECT id AS credit_id FROM credit_shown',
    ],
  ],
  ['absent', ['DROP TABLE shown_credit']],
])(
  'credits show as the synced metadata setting says where shown_credit is %s',
  async (_, statements) => {
    const adopted = await fixture.v1(async (db) => {
      await world(db);
      for (const s of statements) await db.run(s);
    });
    await adopted.close();
    const replica = await fixture.open();
    expect(await replica.dropOutdated()).toBe(false);
    replica.profile = uid(1);
    const m = new DetailModel({api: server.api(), replica, profileId: uid(1), itemId: uid(11)});
    const engine = new SyncEngine({
      replica,
      api: server.api(),
      base: BASE,
      flush: async () => {},
      signOut: async () => {},
      snapshot: async () => {},
    });
    const setting = (source: string, mode: string) => ({
      tables: [
        {
          name: 'server_info',
          columns: ['id', 'name', 'metadata_source', 'metadata_mode'],
          rows: [[1, 'Home', source, mode]],
        },
      ],
    });
    const shown = async () => {
      await m.reload();
      const person = await readPerson(replica, uid(1), uid(70));
      return [
        m.credits.cast.map((c) => c.name),
        m.credits.crew.length,
        person?.items.map((i) => i.parsedTitle) ?? [],
      ];
    };
    const ALL = [['Pat Actor'], 2, ['Antenna']];
    const NONE = [[], 0, []];
    expect(await shown()).toEqual(ALL);
    const heard: string[] = [];
    replica.subscribe((group) => heard.push(group));
    for (const [page, expected] of [
      [setting('local', 'only'), NONE],
      [setting('local', 'preferred'), ALL],
      [{tombstones: [{table: 'server_info', keys: [[1]]}]}, NONE],
      [setting('remote', 'preferred'), ALL],
      [setting('remote', 'only'), ALL],
    ]) {
      server.queue('GET /sync/changes', {
        body: {mode: 'diff', ranges: RANGES, version: 2, ...(page as object)},
      });
      await engine.catchUp();
      // The group a title's page reads again on.
      expect(heard.splice(0)).toEqual(['library']);
      expect([page, await shown()]).toEqual([page, expected]);
    }
  },
);

test('a collection’s place comes from the server and is none out of reach', async () => {
  server.on(`GET /profiles/${uid(1)}/collections/${uid(60)}/progress`, () => ({
    body: {status: 'resuming', index: 1, count: 3, itemId: uid(12)},
  }));
  expect(await collectionPlace(server.api(), uid(1), uid(60))).toMatchObject({index: 1});
  expect(await collectionPlace(new FakeServer().api(), uid(1), uid(60))).toBeUndefined();
  expect(BASE).toBeTruthy();
});

test('an audio track names its language and sound, and only its sound without a language', () => {
  const track = (extra: Partial<Track>) => ({kind: 'audio', codec: 'aac', ...extra} as Track);
  expect(audioLabel(track({language: 'eng', channels: 6}))).toBe('English · 5.1');
  expect(audioLabel(track({language: 'fre', channels: 2}))).toBe('French · Stereo');
  expect(audioLabel(track({channels: 2}))).toBe('Stereo');
  expect(audioLabel(track({language: 'und', channels: 6}))).toBe('5.1');
  expect(audioLabel(track({language: 'eng'}))).toBe('English · AAC');
  expect(audioLabel(track({}))).toBe('AAC');
  expect(audioLabel(track({channels: 3}))).toBe('3 ch');
  expect(audioLabel(track({channels: 3, channelLayout: '2.1'}))).toBe('3 ch');
  expect(audioLabel(track({channels: 1}))).toBe('Mono');
  expect(audioLabel(track({channels: 8}))).toBe('7.1');
});

/** A movie's one file: a 1080p H.264 video and one default audio track with no language. */
async function addFile(
  replica: Replica,
  movie: number,
  audio: {channels: number; layout?: string},
) {
  const f = movie * 10;
  await poke(replica, async (db) => {
    await db.run(
      `INSERT INTO media_file(id, size_bytes, container, duration_ms, bitrate) VALUES (${sqlId(
        f,
      )}, 110600000, 'mp4', 600000, 1400000)`,
    );
    await db.run(
      `INSERT INTO edition(id, item_id, tag, runtime_ms) VALUES (${sqlId(f)}, ${sqlId(
        movie,
      )}, NULL, 600000)`,
    );
    await db.run(`INSERT INTO edition_file VALUES (${sqlId(f)}, ${sqlId(f)})`);
    await db.run(
      `INSERT INTO track(id, media_file_id, stream_index, kind, codec, width, height, is_default, is_forced) VALUES (${sqlId(
        f + 1,
      )}, ${sqlId(f)}, 0, 'video', 'h264', 1920, 1080, 1, 0)`,
    );
    await db.run(
      `INSERT INTO track(id, media_file_id, stream_index, kind, codec, language, channels, channel_layout, is_default, is_forced) VALUES (${sqlId(
        f + 2,
      )}, ${sqlId(f)}, 1, 'audio', 'aac', 'und', ?, ?, 1, 0)`,
      [audio.channels, audio.layout ?? null],
    );
  });
}

test('a file’s format line names its sound, never an unknown language', async () => {
  const stereo = await model(12);
  await addFile(stereo.replica, 12, {channels: 2});
  await stereo.m.load();
  expect(formatParts(stereo.m.mediaOf().tracks)).toEqual([
    {icon: 'monitor', text: '1080p'},
    {icon: 'volume-2', text: 'Stereo'},
  ]);
  // A layout the channel count does not name reads from the probed layout, which the page must read.
  const odd = await model(13);
  await addFile(odd.replica, 13, {channels: 3, layout: '2.1'});
  await odd.m.load();
  expect(formatParts(odd.m.mediaOf().tracks).map((p) => p.text)).toEqual(['1080p', '2.1']);
});

test('a file reads as the Video and File rows say it', async () => {
  const {m, replica} = await model(12);
  await addFile(replica, 12, {channels: 2});
  await m.load();
  expect(videoLine(m.mediaOf())).toBe('1080p · H264 · 1.4 Mb/s');
  expect(m.mediaOf().sizeBytes).toBe(110600000);
  expect(fileSize(110600000)).toBe('110.6 MB');
  expect([fileSize(0), fileSize(999), fileSize(1000), fileSize(2.5e12)]).toEqual([
    '0 B',
    '999 B',
    '1.0 KB',
    '2.5 TB',
  ]);
});

test('the server’s verdict on this device joins the page, and none out of reach leaves it out', async () => {
  const snapshot = {display: {width: 1920, height: 1080}};
  server.on(`POST /items/${uid(11)}/playability`, () => ({
    body: {verdict: 'direct_play', negotiated: {}},
  }));
  const {replica} = await model(11);
  const opts = {api: server.api(), replica, profileId: uid(1)};
  const m = new DetailModel({...opts, itemId: uid(11), snapshot: async () => snapshot as never});
  await m.load();
  expect(m.verdict).toBe('direct_play');
  expect(server.sent.find((s) => s.path.endsWith('/playability'))?.body).toEqual(snapshot);
  const unreachable = new DetailModel({
    ...opts,
    itemId: uid(12),
    snapshot: async () => snapshot as never,
  });
  await unreachable.load();
  expect(unreachable.verdict).toBeUndefined();
});

test('a watch change patches only the states it names, and only those the page shows', async () => {
  const {m, replica} = await model(20);
  await m.load();
  const before = new Map(m.states);
  await poke(replica, async (db) => {
    await db.run(
      `UPDATE watch_state SET watched = 1, position_ms = 0 WHERE item_id = ${sqlId(23)}`,
    );
    // Changed too, but not named: a patch does not read it.
    await db.run(`UPDATE watch_state SET play_count = 9 WHERE item_id = ${sqlId(22)}`);
  });
  let draws = 0;
  m.subscribe(() => draws++);
  await m.patchWatch([uid(23), uid(11)]);
  expect(draws).toBe(1);
  expect(m.states.get(uid(23))).toMatchObject({watched: true, positionMs: 0});
  expect(m.states.get(uid(22))).toEqual(before.get(uid(22)));
  await m.patchWatch([uid(11), uid(999)]);
  expect(draws).toBe(1);
  await poke(replica, (db) => db.run(`DELETE FROM watch_state WHERE item_id = ${sqlId(23)}`));
  await m.patchWatch([uid(23)]);
  expect(m.states.has(uid(23))).toBe(false);
});
