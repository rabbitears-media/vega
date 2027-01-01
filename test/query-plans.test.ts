// How the replica runs the app's reads, planned on the server's real snapshot
// as Ada (101) sees it: none builds a profile view over every item to answer
// for a few.
import {DetailModel, listCollections, readCollection, readPerson} from '../src/app/detail';
import {readTitles} from '../src/app/library';
import {
  hasPlaylists,
  readEntries,
  readOccasionShelves,
  readOccasionTitles,
  readPlaylists,
  readPlayOrder,
} from '../src/app/lists';
import {readStations} from '../src/app/lists-stations';
import {MusicCatalog} from '../src/app/music';
import {isFavorite, setWatched} from '../src/app/watch';
import {YouTubeModel} from '../src/app/youtube';
import {ActionQueue} from '../src/sync/queue';
import {FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

// A replica adopted from the server's snapshot takes seconds on a cold cache.
jest.setTimeout(30000);

const ADA = uid(0x65);

let fixture: Fixture;
/** The query plan of each statement read since the replica was adopted, a line per step. */
let plans: {sql: string; plan: string[]}[] | undefined;

beforeEach(() => {
  fixture = new Fixture();
  plans = undefined;
  const open = fixture.folder.open;
  fixture.folder.open = async (name) => {
    const db = await open(name);
    return {
      ...db,
      all: async (sql, args) => {
        if (plans && /^\s*(WITH|SELECT)\b/i.test(sql))
          plans.push({
            sql,
            plan: (await db.all(`EXPLAIN QUERY PLAN ${sql}`, args)).map((r) => String(r.detail)),
          });
        return db.all(sql, args);
      },
    };
  };
});
afterEach(() => fixture.remove());

async function adopted() {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  replica.profile = ADA;
  plans = [];
  return replica;
}

/** The steps that match, each with the head of its statement. */
const steps = (match: (step: string) => boolean) =>
  plans!.flatMap(({sql, plan}) =>
    plan.filter(match).map((step) => `${step} in ${sql.replace(/\s+/g, ' ').slice(0, 200)}`),
  );

test('Movies and TV read each title’s art alone, not the whole library’s', async () => {
  const replica = await adopted();
  await readTitles(replica, ADA, {kind: 'movie'});
  await readTitles(replica, ADA, {ids: [uid(1), uid(0xa)]});
  expect(steps((s) => s.includes('profile_art'))).toEqual([]);
});

test('Movies and TV seek the titles asked for and their seasons and episodes, not each of a kind', async () => {
  const replica = await adopted();
  await readTitles(replica, ADA, {kind: 'movie'});
  await readTitles(replica, ADA, {ids: [uid(1), uid(0xa)]});
  expect(
    steps((s) =>
      /^(SCAN (i|e|s|sh)\b|SEARCH (i|e|s|sh) USING (COVERING )?INDEX item_kind_)/.test(s),
    ),
  ).toEqual([]);
});

test('a read that asks whether the profile may see an item seeks that item alone', async () => {
  const replica = await adopted();
  const api = new FakeServer().api();
  const queue = new ActionQueue({replica, api, debounce: () => new Promise(() => {})});
  // G Movie (1), show Tots (10), its season (11) and episode (12), Plain Channel (54).
  await setWatched(queue, replica, ADA, [uid(1), uid(0xa), uid(0xb), uid(0x36)], true);
  await isFavorite(replica, ADA, uid(1));
  for (const itemId of [uid(1), uid(0xa), uid(0xb), uid(0xc)])
    await new DetailModel({api, replica, profileId: ADA, itemId}).load();
  await readPerson(replica, ADA, uid(1));
  await readCollection(replica, ADA, uid(0x191));
  await listCollections(replica, ADA);
  await readPlaylists(replica, ADA);
  await hasPlaylists(replica, ADA, 'movies');
  await readEntries(replica, ADA, uid(0x1f5));
  await readPlayOrder(replica, ADA, uid(0x1f5));
  await readOccasionTitles(replica, ADA, '00000000-0000-7000-9000-000000000001', 10, 0);
  await readOccasionShelves(replica, ADA, uid(1));
  await readStations(replica, ADA);
  const music = new MusicCatalog({api, replica, profileId: ADA, popularWaitMs: 0});
  await music.albums();
  await music.artists();
  await music.songs();
  await music.genres();
  // The Clean Band (30) and its album Mixed (31).
  await music.artist(uid(0x1e));
  await music.album(uid(0x1f));
  const youtube = new YouTubeModel({api, replica, queue, profileId: ADA});
  await youtube.videos();
  await youtube.channels();
  // Plain Video (55) of Plain Channel (54).
  await youtube.video(uid(0x37));
  await youtube.channel(uid(0x36));
  await readTitles(replica, ADA, {kind: 'show'});
  await readTitles(replica, ADA, {ids: [uid(0xa)]});
  expect(steps((s) => /^SCAN item\b/.test(s))).toEqual([]);
});

test('an artist’s songs and their count seek its albums’ and its own, not every song', async () => {
  const replica = await adopted();
  const music = new MusicCatalog({api: new FakeServer().api(), replica, profileId: ADA});
  // Guest (38), who guests on Mixed (31).
  await music.songs({artistId: uid(0x26)});
  await music.songsByArtist(uid(0x26));
  expect(steps((s) => /^(SCAN s\b|SEARCH s USING (COVERING )?INDEX item_kind_)/.test(s))).toEqual(
    [],
  );
});

test('a Music page sorts and cuts its ids first, then reads its columns for those rows alone', async () => {
  const replica = await adopted();
  const music = new MusicCatalog({api: new FakeServer().api(), replica, profileId: ADA});
  await music.albums({limit: 2, offset: 1});
  await music.artists({limit: 2, offset: 1});
  await music.songs({limit: 2, offset: 1});
  const pages = plans!.filter((p) => /LIMIT \? OFFSET \?/.test(p.sql));
  expect(pages).toHaveLength(3);
  // The outer loop over the listed rows seeks each of the page's ids.
  expect(pages.map((p) => p.plan.find((s) => /^(SCAN|SEARCH) (a|al|s)\b/.test(s)))).toEqual([
    'SEARCH al USING INDEX sqlite_autoindex_item_1 (id=?)',
    'SEARCH a USING INDEX sqlite_autoindex_item_1 (id=?)',
    'SEARCH s USING INDEX sqlite_autoindex_item_1 (id=?)',
  ]);
});

test('a play order’s songs are sought by id, not among every song', async () => {
  const replica = await adopted();
  const music = new MusicCatalog({api: new FakeServer().api(), replica, profileId: ADA});
  // Clean One (32) and Hi-Fi (43).
  await music.inOrder([{itemId: uid(0x20)}, {itemId: uid(0x2b)}]);
  expect(steps((s) => /^(SCAN s\b|SEARCH s USING (COVERING )?INDEX item_kind_)/.test(s))).toEqual(
    [],
  );
});

test('an occasion seeks its own titles and each show’s episodes by parent, not every one of a kind', async () => {
  const replica = await adopted();
  // Snow (301), whose keyword tags its titles.
  await readOccasionTitles(replica, ADA, uid(0x12d), 10, 0);
  expect(
    steps((s) => /^(SCAN (om|e|es)\b|SEARCH (om|e|es) USING (COVERING )?INDEX item_kind_)/.test(s)),
  ).toEqual([]);
});

test('a title page and a person’s titles seek them by id or credit, not among every title', async () => {
  const replica = await adopted();
  await new DetailModel({
    api: new FakeServer().api(),
    replica,
    profileId: ADA,
    itemId: uid(1),
  }).load();
  await readPerson(replica, ADA, uid(1));
  expect(steps((s) => /^(SCAN i\b|SEARCH i USING (COVERING )?INDEX item_kind_)/.test(s))).toEqual(
    [],
  );
  const credits = steps((s) => /^(SCAN|SEARCH) credit\b/.test(s)).map((s) => s.split(' in ')[0]);
  expect(new Set(credits)).toEqual(
    new Set([
      'SEARCH credit USING INDEX credit_item_id_kind_position (item_id=?)',
      'SEARCH credit USING INDEX credit_person (person_id=?)',
    ]),
  );
});

test('Music’s genres are read from the music libraries’ titles, not every title’s genres', async () => {
  const replica = await adopted();
  await new MusicCatalog({api: new FakeServer().api(), replica, profileId: ADA}).genres();
  expect(steps((s) => /^SCAN (ig|i)\b/.test(s))).toEqual([]);
});
