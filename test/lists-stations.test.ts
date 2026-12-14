// Avery's stations: Movie night (51) plays weekend (31) round the clock with
// Antenna 20:00 to 21:30 and Bunny 21:30 to 23:30 on 2026-03-02, a Monday;
// Weeknights (52) is open Mondays 20:00 to 23:00 only.
import {ApiError} from '@rabbit-ears/core';
import {caption, programTitle} from '@rabbit-ears/core/stations';
import {
  StationTuner,
  handOff,
  isOpen,
  readStations,
  stationSeam,
  takeHandoff,
} from '../src/app/lists-stations';
import type {Replica} from '../src/sync/replica';
import {household} from './lists-support';
import {FakeServer} from './support/fake-server';
import {Fixture, sqlId, uid} from './support/fixture';

let fixture: Fixture;
let replica: Replica;
const at = (h: number, m = 0, day = 2) => new Date(2026, 2, day, h, m);
const ms = (d: Date) => d.getTime();

beforeEach(async () => {
  fixture = new Fixture();
  replica = await fixture.v1(async (db) => {
    await household(db);
    const station = (n: number, name: string) =>
      db.run(
        'INSERT INTO station(id, account_id, playlist_id, name, shuffled, visibility, timing, owner_id, ' +
          `created_at, modified_at) VALUES (${sqlId(n)}, ${sqlId(1)}, ${sqlId(
            31,
          )}, ?, 0, 'private', 'hour', ${sqlId(1)}, 0, 0)`,
        [name],
      );
    await station(51, 'Movie night');
    await station(52, 'Weeknights');
    await db.run(`INSERT INTO station_day VALUES (${sqlId(52)}, 1)`);
    await db.run(`INSERT INTO station_time VALUES (${sqlId(61)}, ${sqlId(52)}, 1200, 1380)`);
    const program = (n: number, item: number, from: Date, to: Date) =>
      db.run(
        'INSERT INTO station_program(id, station_id, item_id, edition_id, entry_id, loop, position, starts_at, ends_at) ' +
          `VALUES (${sqlId(n)}, ${sqlId(51)}, ${sqlId(item)}, ${sqlId(item + 500)}, ${sqlId(
            41,
          )}, 0, 0, ?, ?)`,
        [ms(from), ms(to)],
      );
    await program(71, 21, at(20), at(21, 30));
    await program(72, 22, at(21, 30), at(23, 30));
    await program(73, 27, at(23, 30), at(23, 59));
  });
  replica.profile = uid(1);
});
afterEach(() => {
  stationSeam.begin = undefined;
  return fixture.remove();
});

test('a station on the air names what is on, how far in, and what follows', async () => {
  const [movie] = await readStations(replica, uid(1), {now: at(20, 30)});
  expect(movie.name).toBe('Movie night');
  expect(movie.onAir.status).toBe('on_air');
  expect(movie.onAir.positionMs).toBe(30 * 60000);
  expect(programTitle(movie.onAir.now!)).toBe('Antenna');
  expect(movie.onAir.upNext.map(programTitle)).toEqual(['Bunny', 'Saga · S1 E1']);
  expect(caption(movie, ms(at(20, 30)))[0]).toBe('On now: Antenna');
  expect(movie.mine).toBe(true);
  expect(movie.order).toBe('playlist');
});

test('between programs the station is open and names what is next', async () => {
  const [movie] = await readStations(replica, uid(1), {now: at(19, 15)});
  expect(movie.onAir).toMatchObject({status: 'between_programs'});
  expect(programTitle(movie.onAir.next!)).toBe('Antenna');
  expect(movie.onAir.now).toBeUndefined();
});

test('a station outside its days and hours is off schedule, and open inside them', async () => {
  const find = async (now: Date) =>
    (await readStations(replica, uid(1), {now})).find((s) => s.name === 'Weeknights')!;
  expect(await find(at(21))).toMatchObject({onAir: {status: 'between_programs'}, days: ['monday']});
  expect((await find(at(21))).times).toEqual([{id: uid(61), from: '20:00', to: '23:00'}]);
  expect((await find(at(21, 0, 3))).onAir.status).toBe('off_schedule');
  expect((await find(at(19, 59))).onAir.status).toBe('off_schedule');
});

test('stations read by kind and by id', async () => {
  expect((await readStations(replica, uid(1), {kind: 'music'})).length).toBe(0);
  expect((await readStations(replica, uid(1), {stationId: uid(52)})).map((s) => s.name)).toEqual([
    'Weeknights',
  ]);
});

test('a schedule window may run past midnight from the day it starts', () => {
  const overnight = [{from: 22 * 60, to: 2 * 60}];
  expect(isOpen([1], overnight, at(23))).toBe(true);
  // Tuesday 01:00 is still Monday's window.
  expect(isOpen([1], overnight, at(1, 0, 3))).toBe(true);
  expect(isOpen([1], overnight, at(3, 0, 3))).toBe(false);
  expect(isOpen([2], overnight, at(23))).toBe(false);
  expect(isOpen([], [], at(12))).toBe(true);
});

describe('a schedule in the server’s time zone', () => {
  // 20:00 to 23:00, and 22:00 to 02:00 the next morning.
  const evening = [{from: 20 * 60, to: 23 * 60}];
  const overnight = [{from: 22 * 60, to: 2 * 60}];
  // Tuesday 2026-03-03 02:00 UTC: Monday 21:00 in New York, Tuesday 11:00 in Tokyo.
  const instant = new Date(Date.UTC(2026, 2, 3, 2, 0));

  test('days and ranges are read in the zone, whatever zone this machine is in', () => {
    expect(isOpen([1], evening, instant, 'America/New_York')).toBe(true);
    expect(isOpen([1], evening, instant, 'Asia/Tokyo')).toBe(false);
    expect(isOpen([2], evening, instant, 'Asia/Tokyo')).toBe(false);
    expect(isOpen([], evening, instant, 'Asia/Tokyo')).toBe(false);
    expect(isOpen([], [], instant, 'Asia/Tokyo')).toBe(true);
  });

  test('an overnight window belongs to the day it starts on in that zone', () => {
    // 2026-03-03T06:30Z is Tuesday 01:30 in New York, Monday 22:30 in Los Angeles, Tuesday 15:30 in Tokyo.
    const late = new Date(Date.UTC(2026, 2, 3, 6, 30));
    expect(isOpen([1], overnight, late, 'America/New_York')).toBe(true);
    expect(isOpen([2], overnight, late, 'America/New_York')).toBe(false);
    expect(isOpen([1], overnight, late, 'America/Los_Angeles')).toBe(true);
    expect(isOpen([2], overnight, late, 'America/Los_Angeles')).toBe(false);
    expect(isOpen([1], overnight, late, 'Asia/Tokyo')).toBe(false);
    expect(isOpen([2], overnight, late, 'Asia/Tokyo')).toBe(false);
    // Three hours later it is past 02:00 in New York and Monday's window is over.
    expect(
      isOpen([1], overnight, new Date(late.getTime() + 3 * 3600_000), 'America/New_York'),
    ).toBe(false);
  });

  test('a zone off the hour and a daylight saving change are applied', () => {
    // Kolkata is UTC+5:30: 15:00 UTC Monday is 20:30 there.
    expect(isOpen([1], evening, new Date(Date.UTC(2026, 2, 2, 15, 0)), 'Asia/Kolkata')).toBe(true);
    expect(isOpen([1], evening, new Date(Date.UTC(2026, 2, 2, 14, 29)), 'Asia/Kolkata')).toBe(
      false,
    );
    // New York springs forward on 2026-03-08 at 02:00, so Sunday 03:00 is 07:00 UTC; a week before it is 08:00 UTC.
    const sunday = [{from: 3 * 60, to: 4 * 60}];
    expect(isOpen([0], sunday, new Date(Date.UTC(2026, 2, 8, 7, 0)), 'America/New_York')).toBe(
      true,
    );
    expect(isOpen([0], sunday, new Date(Date.UTC(2026, 2, 8, 6, 59)), 'America/New_York')).toBe(
      false,
    );
    expect(isOpen([0], sunday, new Date(Date.UTC(2026, 2, 1, 8, 0)), 'America/New_York')).toBe(
      true,
    );
  });

  test('no zone, or one the tz data does not know, reads the device’s calendar', () => {
    expect(isOpen([1], evening, at(21))).toBe(true);
    expect(isOpen([1], evening, at(21), 'Not/AZone')).toBe(true);
    expect(isOpen([1], evening, at(19), 'Not/AZone')).toBe(false);
  });

  test('the zone rules do not come from Intl', () => {
    const spy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('Intl.DateTimeFormat is not for zones on Vega');
    });
    try {
      expect(isOpen([1], evening, instant, 'America/New_York')).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  test('stations are open or off schedule by the zone given to readStations', async () => {
    // Weeknights is open Mondays 20:00 to 23:00: 2026-03-03T02:00Z is Monday 21:00 in New York.
    const status = async (zone: string) =>
      (await readStations(replica, uid(1), {now: instant, zone})).find(
        (s) => s.name === 'Weeknights',
      )!.onAir.status;
    expect(await status('America/New_York')).toBe('between_programs');
    expect(await status('Asia/Tokyo')).toBe('off_schedule');
  });
});

describe('tuning in', () => {
  const tuner = async (now: Date) => {
    const [station] = await readStations(replica, uid(1), {now});
    return new StationTuner({
      api: new FakeServer().api(),
      replica,
      profileId: uid(1),
      station,
      now: () => now,
    });
  };

  test('without the player’s seam the schedule answers, and the player takes the hand-off once', async () => {
    const t = await tuner(at(20, 30));
    const tuned = await t.tune();
    expect(tuned.state).toBe('on_air');
    expect(tuned.onAir.now?.itemId).toBe(uid(21));
    handOff(uid(51), tuned);
    expect(takeHandoff(uid(52))).toBeUndefined();
    handOff(uid(51), tuned);
    expect(takeHandoff(uid(51))).toBe(tuned);
    expect(takeHandoff(uid(51))).toBeUndefined();
  });

  test('it wakes when the program on ends, or the next starts when nothing is on', async () => {
    expect((await tuner(at(20, 30))).wakeIn()).toBe(60 * 60000);
    expect((await tuner(at(19, 15))).wakeIn()).toBe(45 * 60000);
  });

  test('with the player’s seam the server starts the session and its answer shows', async () => {
    const t = await tuner(at(20, 30));
    const onAir = {...t.station.onAir, positionMs: 31 * 60000};
    stationSeam.begin = async () => ({stream: {} as never, onAir});
    const tuned = await t.tune();
    expect(tuned).toMatchObject({state: 'on_air'});
    expect(t.station.onAir.positionMs).toBe(31 * 60000);
  });

  test('a station the server says is off the air shows what the server then reads of it', async () => {
    const t = await tuner(at(19, 15));
    stationSeam.begin = async () => {
      throw new ApiError('off air', 409, [], 'off_air', undefined, at(20).toISOString());
    };
    const server = new FakeServer();
    server.on(`GET /stations/${uid(51)}`, () => ({body: {...t.station, onAir: t.station.onAir}}));
    const off = new StationTuner({
      api: server.api(),
      replica,
      profileId: uid(1),
      station: t.station,
      now: () => at(19, 15),
    });
    expect(await off.tune()).toMatchObject({
      state: 'between_programs',
      resumesAt: at(20).toISOString(),
    });
  });
});
