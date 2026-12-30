// How the replica runs the app's reads, planned on the server's real snapshot
// as Ada (101) sees it: none builds a profile view over every item to answer
// for a few.
import {readTitles} from '../src/app/library';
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
