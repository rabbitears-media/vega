// The server's seeded fixture, household 7: movies 1-9, shows Tots (10, two
// episodes), Teen (14), Family (17), General (20) and Unrated Show (23). Ada
// (101) browses everything; Bo (102) hides kids' content, so G Movie (1),
// Unrated Kids (7) and R Kids (9) are held apart for the Kids filter alone.
import {
  LibraryModel,
  forgetLibraryMemory,
  grid,
  noFilters,
  readTitles,
  type Title,
} from '../src/app/library';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import type {Db} from '../src/sync/db';
import {readWatchStates} from '../src/app/watch';

// A replica adopted from the server's snapshot takes seconds on a cold cache.
jest.setTimeout(30000);

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
  forgetLibraryMemory();
});
afterEach(() => fixture.remove());

const ADA = uid(0x65);
const BO = uid(0x66);

const seeded = (rows?: (db: Db) => Promise<void>) => fixture.v1(rows, true);

const model = async (profileId: string, kind: 'movie' | 'show', rows?: (db: Db) => Promise<void>) =>
  new LibraryModel({
    replica: await seeded(rows),
    profileId,
    kind,
    adult: true,
  });

const ids = (titles: Title[]) => titles.map((t) => t.id);

const title = (n: string, over: Partial<Title> = {}): Title => ({
  id: uid(n.charCodeAt(0)),
  kind: 'movie',
  title: n,
  sortTitle: n,
  addedAt: 0,
  line: '',
  genres: [],
  apart: false,
  unwatched: 1,
  step: 0,
  favorite: false,
  ...over,
});

describe('grid', () => {
  const a = title('A', {addedAt: 3, year: 2001});
  const b = title('B', {addedAt: 1});
  const c = title('C', {addedAt: 2, year: 1999, lastPlayedAt: 50});
  const d = title('d10', {id: uid(200), addedAt: 0, year: 2010, lastPlayedAt: 90});
  const e = title('d9', {id: uid(100), addedAt: 0});
  const all = [a, b, c, d, e];
  const by = (sort: Parameters<typeof grid>[2], reversed = false, f = noFilters) =>
    grid(all, f, sort, reversed).map((t) => t.title);

  test('recently added runs newest first; ties fall to the id, largest first', () => {
    expect(by('added')).toEqual(['A', 'C', 'B', 'd10', 'd9']);
    expect(by('added', true)).toEqual(['d9', 'd10', 'B', 'C', 'A']);
  });

  test('title runs A to Z by the sort title with numbers in order, case ignored', () => {
    expect(by('title')).toEqual(['A', 'B', 'C', 'd9', 'd10']);
    expect(by('title', true)).toEqual(['d10', 'd9', 'C', 'B', 'A']);
    const sorted = grid(
      [title('Zed', {sortTitle: 'alpha'}), title('Beta', {sortTitle: 'Beta'})],
      noFilters,
      'title',
      false,
    );
    expect(sorted.map((t) => t.title)).toEqual(['Zed', 'Beta']);
  });

  test('released and last watched run most first, and what lacks them goes last either way', () => {
    expect(by('released')).toEqual(['d10', 'A', 'C', 'B', 'd9']);
    expect(by('released', true)).toEqual(['C', 'A', 'd10', 'd9', 'B']);
    expect(by('watched')).toEqual(['d10', 'C', 'A', 'B', 'd9']);
    expect(by('watched', true)).toEqual(['C', 'd10', 'd9', 'B', 'A']);
  });

  test('every filter must match; apart titles show only under Kids', () => {
    const fav = title('F', {favorite: true, unwatched: 0, step: 100});
    const started = title('S', {step: 5, favorite: true});
    const apart = title('K', {apart: true, audience: 'kids'});
    const list = [fav, started, apart, title('U', {audience: 'adults', genres: ['g1']})];
    const f = (over: Partial<typeof noFilters>) => ({...noFilters, ...over});
    const names = (x: typeof noFilters) => grid(list, x, 'added', false).map((t) => t.title);
    expect(names(noFilters).sort()).toEqual(['F', 'S', 'U']);
    expect(names(f({on: ['unwatched']})).sort()).toEqual(['S', 'U']);
    expect(names(f({on: ['favorites']})).sort()).toEqual(['F', 'S']);
    expect(names(f({on: ['favorites', 'unwatched']}))).toEqual(['S']);
    expect(names(f({genre: 'g1'}))).toEqual(['U']);
    expect(names(f({audience: 'adults'}))).toEqual(['U']);
    expect(names(f({audience: 'kids'}))).toEqual(['K']);
  });
});

describe('LibraryModel', () => {
  test('movies and what the replica holds for them: caption, art, status, progress, favorite', async () => {
    const m = await model(ADA, 'movie', async (db) => {
      await db.run(
        "UPDATE item_metadata SET runtime_minutes = 100, release_date = '2004-05-06' " +
          `WHERE item_id = ${sqlId(3)}`,
      );
      await db.run(`UPDATE item SET parsed_year = 1999 WHERE id = ${sqlId(2)}`);
      await db.run(`INSERT INTO favorite VALUES (${sqlId(0x65)}, ${sqlId(2)}, 0)`);
      await db.run(
        'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
          `last_played_at, changed_at) VALUES (${sqlId(0x65)}, ${sqlId(
            3,
          )}, 1800000, 0, 0, 5000, 1), ` +
          `(${sqlId(0x65)}, ${sqlId(4)}, 0, 1, 1, 9000, 1)`,
      );
    });
    expect(await m.load()).toBe(true);
    const by = new Map(m.titles.map((t) => [t.id, t]));
    expect(m.titles).toHaveLength(9);
    expect(by.get(uid(2))).toMatchObject({title: 'PG Movie', year: 1999, favorite: true});
    expect(by.get(uid(3))).toMatchObject({
      line: '1h 40m · 2004',
      // No edition of it has a file, so no runtime is known.
      step: 5,
      progress: 0.3,
      lastPlayedAt: 5000,
    });
    expect(by.get(uid(4))).toMatchObject({step: 100, unwatched: 0});
    expect(by.get(uid(5))).toMatchObject({step: 0, unwatched: 1});
    expect(by.get(uid(1))).toMatchObject({audience: 'kids', genres: [uid(1)]});
    expect(m.genres).toEqual([{id: uid(1), name: 'Drama'}]);
  });

  test('a movie watched before and partly watched again keeps its progress, as on Apple', async () => {
    const m = await model(ADA, 'movie', async (db) => {
      await db.run(`UPDATE item_metadata SET runtime_minutes = 100 WHERE item_id = ${sqlId(4)}`);
      await db.run(
        'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
          `last_played_at, changed_at) VALUES (${sqlId(0x65)}, ${sqlId(
            4,
          )}, 1800000, 1, 1, 9000, 1)`,
      );
    });
    expect(await m.load()).toBe(true);
    expect(m.titles.find((t) => t.id === uid(4))).toMatchObject({step: 100, progress: 0.3});
  });

  test('a show is marked by its episodes and counted in seasons', async () => {
    const m = await model(ADA, 'show', async (db) => {
      await db.run(
        'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
          `changed_at) VALUES (${sqlId(0x65)}, ${sqlId(0xc)}, 0, 1, 1, 1), ` +
          `(${sqlId(0x65)}, ${sqlId(0x10)}, 0, 1, 1, 1), (${sqlId(0x65)}, ${sqlId(
            0x13,
          )}, 4000, 0, 0, 1)`,
      );
    });
    await m.load();
    const by = new Map(m.titles.map((t) => [t.title, t]));
    expect([...by.keys()].sort()).toEqual(['Family', 'General', 'Teen', 'Tots', 'Unrated Show']);
    expect(by.get('Tots')).toMatchObject({step: 50, unwatched: 1});
    expect(by.get('Tots')!.line).toBe('1 season');
    expect(by.get('Teen')).toMatchObject({step: 100, unwatched: 0});
    expect(by.get('Family')).toMatchObject({step: 5});
    expect(by.get('General')).toMatchObject({step: 0, unwatched: 1});
  });

  test('a title’s step is its position’s share of the edition it resumes in, as the server counts it, not of the metadata runtime', async () => {
    const MIN = 60_000;
    const replica = await seeded(async (db) => {
      await db.run(
        'UPDATE item_metadata SET runtime_minutes = 100 ' +
          `WHERE source = 'local' AND item_id IN (${sqlId(4)}, ${sqlId(9)})`,
      );
      await db.run(
        'INSERT INTO item_metadata(item_id, source, provider, status, runtime_minutes) ' +
          `VALUES (${sqlId(6)}, 'local', 'local', 'unmatched', 100)`,
      );
      // A: 60 minutes, the larger; C: 20 minutes.
      await db.run(
        'INSERT INTO media_file(id, size_bytes, duration_ms) VALUES ' +
          `(${sqlId(0x70)}, 10, ${60 * MIN}), (${sqlId(0x71)}, 10, ${80 * MIN}), (${sqlId(
            0x72,
          )}, 5, ${20 * MIN})`,
      );
      const edition = (id: number, item: number, tag: string | null, runtime: number | null) =>
        db.run(`INSERT INTO edition VALUES (${sqlId(id)}, ${sqlId(item)}, ?, ?)`, [tag, runtime]);
      const file = (e: number, f: number) =>
        db.run(`INSERT INTO edition_file VALUES (${sqlId(e)}, ${sqlId(f)})`);
      // 4: the default runs 120 minutes; the cut its state names, 80.
      await edition(0x80, 4, null, 120 * MIN);
      await file(0x80, 0x70);
      await edition(0x81, 4, 'Cut', 80 * MIN);
      await file(0x81, 0x71);
      // 9: its state names none; the default runs 120 minutes.
      await edition(0x82, 9, null, 120 * MIN);
      await file(0x82, 0x72);
      // 6: no runtime, so its largest file's 60 minutes.
      await edition(0x83, 6, null, null);
      await file(0x83, 0x70);
      await file(0x83, 0x72);
      await db.run(
        'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at, ' +
          `edition_id) VALUES (${sqlId(0x65)}, ${sqlId(4)}, ${30 * MIN}, 0, 0, 1, ${sqlId(
            0x81,
          )}), ` +
          `(${sqlId(0x65)}, ${sqlId(9)}, ${30 * MIN}, 0, 0, 1, NULL), ` +
          `(${sqlId(0x65)}, ${sqlId(6)}, ${30 * MIN}, 0, 0, 1, NULL)`,
      );
    });
    const m = new LibraryModel({replica, profileId: ADA, kind: 'movie', adult: true});
    await m.load();
    const step = (n: number) => m.titles.find((t) => t.id === uid(n))?.step;
    // 30 of 100 metadata minutes would be 30 each.
    expect([step(4), step(9), step(6)]).toEqual([40, 25, 50]);
    // The states every detail page and Home read carry the same steps.
    const states = await readWatchStates(replica, ADA, [uid(4), uid(9), uid(6)]);
    expect([4, 9, 6].map((n) => states.get(uid(n))?.watchStep)).toEqual([40, 25, 50]);
  });

  test('a watch change patches the titles it reaches, a show through its episodes, and no others', async () => {
    const replica = await seeded();
    const m = new LibraryModel({replica, profileId: ADA, kind: 'show', adult: true});
    await m.load();
    const by = () => new Map(m.titles.map((t) => [t.title, t]));
    expect(by().get('Tots')).toMatchObject({step: 0, unwatched: 2});
    const before = by();
    const mark = (episode: number, position: number, watched: number) =>
      poke(replica, (db) =>
        db.run(
          'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
            `changed_at) VALUES (${sqlId(0x65)}, ${sqlId(
              episode,
            )}, ${position}, ${watched}, ${watched}, 1)`,
        ),
      );
    await mark(0xc, 0, 1);
    // Family's episode changed too, but nothing named it.
    await mark(0x13, 4000, 0);
    let draws = 0;
    m.subscribe(() => draws++);
    await m.patchWatch([uid(0xc)]);
    expect(by().get('Tots')).toMatchObject({step: 50, unwatched: 1});
    expect(by().get('Family')).toBe(before.get('Family'));
    expect(draws).toBe(1);
    await m.patchWatch([uid(0x7fff)]);
    expect(draws).toBe(1);
  });

  test('a list depends on watch states when sorted by Last watched or filtered to Unwatched', async () => {
    const m = await model(ADA, 'movie');
    expect(m.dependsOnWatch).toBe(false);
    await m.setSort('watched');
    expect(m.dependsOnWatch).toBe(true);
    await m.setSort('title');
    m.toggle('favorites');
    expect(m.dependsOnWatch).toBe(false);
    m.toggle('unwatched');
    expect(m.dependsOnWatch).toBe(true);
  });

  test('an adult hiding kids’ content has those titles apart, reached by the Kids filter alone', async () => {
    const m = await model(BO, 'movie');
    await m.load();
    expect(
      m.titles
        .filter((t) => t.apart)
        .map((t) => t.id)
        .sort(),
    ).toEqual([uid(1), uid(7), uid(9)].sort());
    expect(m.shown).toHaveLength(6);
    expect(ids(m.shown)).not.toContain(uid(1));
    expect(m.caption).toBe('6 movies');
    // Drama is carried only by G Movie, which Bo holds apart.
    expect(m.genres).toEqual([]);
    m.setAudience('kids');
    expect(ids(m.shown).sort()).toEqual([uid(1), uid(7), uid(9)].sort());
    expect(m.caption).toBe('3 of 9 movies');
    m.setAudience(undefined);
    expect(m.caption).toBe('6 movies');
  });

  test('the caption counts what shows of what the filters leave', async () => {
    const m = await model(ADA, 'movie');
    await m.load();
    expect(m.caption).toBe('9 movies');
    m.toggle('unwatched');
    m.pickGenre(uid(1));
    expect(ids(m.shown)).toEqual([uid(1)]);
    expect(m.caption).toBe('1 of 9 movies');
    m.clear();
    expect(m.caption).toBe('9 movies');
    expect(m.summary).toBe('None');
    m.toggle('favorites');
    m.pickGenre(uid(1));
    m.setAudience('kids');
    expect(m.summary).toBe('Favorites · Drama · Kids');
    expect(m.caption).toBe('0 of 9 movies');
  });

  test('a sort and its direction are remembered for the profile, and a genre no longer carried is dropped', async () => {
    const replica = await seeded();
    const open = (profileId: string) =>
      new LibraryModel({replica, profileId, kind: 'movie', adult: true});
    const first = open(ADA);
    await first.load();
    expect(first.sort).toBe('added');
    await first.setSort('title');
    await first.setReversed(true);
    expect(ids(first.shown)[0]).toBe(uid(7)); // Unrated Kids sorts last of the nine
    const again = open(ADA);
    await again.load();
    expect([again.sort, again.reversed]).toEqual(['title', true]);
    const other = open(BO);
    await other.load();
    expect([other.sort, other.reversed]).toEqual(['added', false]);
    again.pickGenre(uid(99));
    await again.load();
    expect(again.filters.genre).toBeUndefined();
  });

  test('a sort picked while the list reads again stays picked', async () => {
    const m = new LibraryModel({
      replica: await seeded(),
      profileId: ADA,
      kind: 'movie',
      adult: true,
    });
    await m.load();
    await m.setSort('released');
    const again = m.load();
    await m.setSort('title');
    await m.setReversed(true);
    await again;
    expect([m.sort, m.reversed]).toEqual(['title', true]);
  });

  test('a sort picked while the list first reads stays picked over the kept one', async () => {
    const replica = await seeded();
    const open = () => new LibraryModel({replica, profileId: ADA, kind: 'movie', adult: true});
    const kept = open();
    await kept.load();
    await kept.setSort('released');
    const m = open();
    const first = m.load();
    await m.setSort('title');
    await first;
    expect([m.sort, m.reversed]).toEqual(['title', false]);
  });

  test('filters outlive the screen, for the same profile and list', async () => {
    const replica = await seeded();
    const open = (profileId: string, kind: 'movie' | 'show') =>
      new LibraryModel({replica, profileId, kind, adult: true});
    const first = open(ADA, 'movie');
    await first.load();
    first.toggle('unwatched');
    const again = open(ADA, 'movie');
    expect(again.filters.on).toEqual(['unwatched']);
    expect(open(ADA, 'show').filters.on).toEqual([]);
    expect(open(BO, 'movie').filters.on).toEqual([]);
  });

  test('before the first snapshot there is nothing to read, and a snapshot loads it', async () => {
    const replica = await fixture.open();
    const m = new LibraryModel({replica, profileId: ADA, kind: 'movie', adult: true});
    expect(await m.load()).toBe(false);
    expect(m.waiting).toBe(true);
    await replica.adopt(await fixture.v1File(undefined, true));
    expect(await m.load()).toBe(true);
    expect([m.waiting, m.titles.length]).toEqual([false, 9]);
  });

  test('the Kids pick is offered to an adult alone', async () => {
    const replica = await seeded();
    expect(
      new LibraryModel({replica, profileId: ADA, kind: 'movie', adult: false}).offersAudience,
    ).toBe(false);
    expect(
      new LibraryModel({replica, profileId: ADA, kind: 'movie', adult: true}).offersAudience,
    ).toBe(true);
  });
});

describe('readTitles', () => {
  test('reads named ids alone, in any kind of title, leaving out one the profile cannot open', async () => {
    const replica = await seeded();
    const named = [uid(2), uid(0x0e), uid(0x0c), uid(0x1f)];
    const found = await readTitles(replica, BO, {ids: [...named, uid(1)]});
    expect(found.map((t) => t.id).sort()).toEqual([...named.slice(0, 3), uid(1)].sort());
  });
});
