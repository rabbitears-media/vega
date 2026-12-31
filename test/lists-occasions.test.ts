// Halloween (81) holds Comet, Antenna and Bunny; Kit, a kid with a G ceiling,
// browses only Comet and Antenna.
import {readOccasion, readOccasionShelves, readOccasionTitles} from '../src/app/lists';
import type {Replica} from '../src/sync/replica';
import {household} from './lists-support';
import {Fixture, poke, sqlId, uid} from './support/fixture';

let fixture: Fixture;
let replica: Replica;
beforeEach(async () => {
  fixture = new Fixture();
  replica = await fixture.v1(async (db) => {
    await household(db);
    await db.run(
      'INSERT INTO occasion(id, name, color1, color2, color3, days_before, days_after) ' +
        `VALUES (${sqlId(81)}, 'Halloween', '#FF7518', '#2B1B3D', '#000000', 7, 1), ` +
        `(${sqlId(82)}, 'Plain', NULL, NULL, NULL, 0, 0)`,
    );
    for (const n of [23, 21, 22])
      await db.run(`INSERT INTO occasion_item VALUES (${sqlId(81)}, ${sqlId(n)})`);
  });
  replica.profile = uid(1);
});
afterEach(() => fixture.remove());

test('an occasion names itself and its three colors, or none', async () => {
  expect(await readOccasion(replica, uid(81))).toEqual({
    id: uid(81),
    name: 'Halloween',
    colors: ['#FF7518', '#2B1B3D', '#000000'],
  });
  expect((await readOccasion(replica, uid(82)))?.colors).toEqual([]);
  expect(await readOccasion(replica, uid(99))).toBeUndefined();
});

test('its titles list by title, a page at a time, with the profile’s marks', async () => {
  const all = await readOccasionTitles(replica, uid(1), uid(81), 10, 0);
  expect(all.map((t) => t.title)).toEqual(['Antenna', 'Bunny', 'Comet']);
  expect(all[0]).toMatchObject({step: 50, progress: 0.5});
  expect(all[1].step).toBe(0);
  expect(all[0].posterUrl).toMatch(/^\/api\/v2\/artwork\//);
  expect((await readOccasionTitles(replica, uid(1), uid(81), 2, 2)).map((t) => t.title)).toEqual([
    'Comet',
  ]);
});

test('a title watched before and partly watched again shows its progress, as other grids do', async () => {
  await poke(replica, (db) =>
    db.run(`UPDATE watch_state SET watched = 1 WHERE item_id = ${sqlId(21)}`),
  );
  const [antenna] = await readOccasionTitles(replica, uid(1), uid(81), 10, 0);
  expect(antenna).toMatchObject({title: 'Antenna', progress: 0.5});
});

test('a kid’s occasion leaves out what they may not browse', async () => {
  replica.profile = uid(2);
  expect((await readOccasionTitles(replica, uid(2), uid(81), 10, 0)).map((t) => t.title)).toEqual([
    'Antenna',
    'Comet',
  ]);
});

test('a show among its titles is marked over its episodes, not its own state', async () => {
  // Saga (25): Pilot of its two episodes watched.
  await poke(replica, (db) =>
    db.run(`INSERT INTO occasion_item VALUES (${sqlId(81)}, ${sqlId(25)})`),
  );
  const saga = (await readOccasionTitles(replica, uid(1), uid(81), 10, 0)).find(
    (t) => t.title === 'Saga',
  );
  expect(saga).toMatchObject({kind: 'show', step: 50});
});

test('each title has the line other grids give it: a movie its runtime and year, a show its seasons', async () => {
  await poke(replica, (db) =>
    db.run(`INSERT INTO occasion_item VALUES (${sqlId(81)}, ${sqlId(25)})`),
  );
  const lines = (await readOccasionTitles(replica, uid(1), uid(81), 10, 0)).map((t) => [
    t.title,
    t.line,
  ]);
  expect(lines).toEqual([
    ['Antenna', '1h 30m · 2020'],
    ['Bunny', '2h · 2021'],
    ['Comet', '1h 40m · 2019'],
    ['Saga', '40m · 1 season'],
  ]);
});

describe('a movie’s page', () => {
  // On Oct 28: Halloween, Oct 31 from a week before, holds Antenna, Bunny and Comet; Harvest,
  // whose date this year is Oct 30, from three days before, Comet and Antenna; Lonely, today
  // alone, Comet only; Christmas, out of season, Comet and Antenna.
  const today = new Date(2026, 9, 28, 15);
  beforeEach(() =>
    poke(replica, async (db) => {
      await db.run(`UPDATE occasion SET month = 10, day = 31 WHERE id = ${sqlId(81)}`);
      await db.run(
        'INSERT INTO occasion(id, name, holiday, month, day, days_before, days_after) VALUES ' +
          `(${sqlId(84)}, 'Harvest', 'harvest', NULL, NULL, 3, 0), ` +
          `(${sqlId(85)}, 'Lonely', NULL, 10, 28, 0, 0), ` +
          `(${sqlId(86)}, 'Christmas', NULL, 12, 25, 7, 0)`,
      );
      await db.run("INSERT INTO holiday VALUES ('harvest', 'Harvest')");
      await db.run(
        "INSERT INTO holiday_date VALUES ('harvest', '2025-10-31'), ('harvest', '2026-10-30')",
      );
      for (const [o, n] of [
        [84, 23],
        [84, 21],
        [85, 23],
        [86, 23],
        [86, 21],
      ])
        await db.run(`INSERT INTO occasion_item VALUES (${sqlId(o)}, ${sqlId(n)})`);
    }),
  );

  test('shows each occasion in season holding it, nearest first, with its other titles', async () => {
    const shelves = await readOccasionShelves(replica, uid(1), uid(23), today);
    expect(shelves.map((s) => [s.id, s.name, s.titles.map((t) => t.title)])).toEqual([
      [uid(84), 'Harvest', ['Antenna']],
      [uid(81), 'Halloween', ['Antenna', 'Bunny']],
    ]);
  });

  test('shows none for a title the profile may not browse, or out of season', async () => {
    replica.profile = uid(2);
    expect(await readOccasionShelves(replica, uid(2), uid(22), today)).toEqual([]);
    replica.profile = uid(1);
    expect(await readOccasionShelves(replica, uid(1), uid(23), new Date(2026, 6, 1))).toEqual([]);
  });
});
