// Household 7 is Avery (1), an adult, and Sam (3), a kid. Fran (9), of
// household 8, is Avery's friend, whom Sam may not see; Fran owns a playlist
// shared with Avery. Every read sees people only as account_visible lets the
// active profile.
import {ID, uuid, type Db} from '../src/sync/db';
import type {Replica} from '../src/sync/replica';
import {Fixture, account, sqlId, uid, poke} from './support/fixture';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

const visible = (db: Db, profile: number, other: number) =>
  db.run(`INSERT INTO account_visible VALUES (${sqlId(profile)}, ${sqlId(other)})`);
const card = (db: Db, n: number, name: string, household: number) =>
  db.run(
    `INSERT INTO account_card(id, name, kind, household_id) VALUES (${sqlId(
      n,
    )}, ?, 'adult', ${sqlId(household)})`,
    [name],
  );

const household = () =>
  fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await account(db, 3, 'Sam', 'kid');
    await card(db, 1, 'Avery', 7);
    await card(db, 3, 'Sam', 7);
    await card(db, 9, 'Fran', 8);
    await db.run(`INSERT INTO friend_card VALUES (${sqlId(9)}, 'fran@example.com')`);
    await db.run(`INSERT INTO friendship VALUES (${sqlId(1)}, ${sqlId(9)}, 1000)`);
    await visible(db, 1, 3);
    await visible(db, 1, 9);
    await visible(db, 3, 1);
    await db.run(
      `INSERT INTO household VALUES (${sqlId(8)}, 'Fran''s', ${sqlId(9)}, 0, 0, ${sqlId(
        9,
      )}, ${sqlId(9)})`,
    );
    await db.run(`INSERT INTO household_member VALUES (${sqlId(8)}, ${sqlId(9)})`);
    await db.run(
      'INSERT INTO playlist(id, account_id, owner_id, name, kind, created_at, modified_at, created_by, ' +
        `modified_by, station_owned) VALUES (${sqlId(40)}, ${sqlId(9)}, ${sqlId(
          9,
        )}, 'Fran''s mix', ` +
        `'movies', 1000, 2000, ${sqlId(9)}, ${sqlId(9)}, 0)`,
    );
    await db.run(`INSERT INTO playlist_share VALUES (${sqlId(40)}, ${sqlId(1)}, 'read', 0)`);
    await db.run(
      `INSERT INTO friend_request_in VALUES (${sqlId(50)}, ${sqlId(9)}, 0, 4070908800000, ${sqlId(
        3,
      )})`,
    );
  });

/** The one id column of sql's rows, "-" for NULL. */
const ids = (replica: Replica, column: string, from: string) =>
  replica.read(async (db) =>
    (await db.all(`SELECT ${uuid(column)} AS id FROM ${from}`)).map((r) => r.id ?? '-'),
  );

test('switching profiles changes whom the views show', async () => {
  const replica = await household();
  replica.profile = uid(1);
  expect(await ids(replica, 'id', 'account_card ORDER BY id')).toEqual([uid(1), uid(3), uid(9)]);
  expect(await ids(replica, 'b_id', 'friendship')).toEqual([uid(9)]);
  expect(await ids(replica, 'id', 'friend_card')).toEqual([uid(9)]);
  expect(await ids(replica, 'id', `household WHERE id = ${sqlId(8)}`)).toEqual([uid(8)]);
  expect(await ids(replica, 'account_id', 'account_visible ORDER BY account_id')).toEqual([
    uid(3),
    uid(9),
  ]);

  replica.profile = uid(3);
  expect(await ids(replica, 'id', 'account_card ORDER BY id')).toEqual([uid(1), uid(3)]);
  expect(await ids(replica, 'b_id', 'friendship')).toEqual([]);
  expect(await ids(replica, 'id', 'friend_card')).toEqual([]);
  expect(await ids(replica, 'account_id', 'household_member')).toEqual([]);
  expect(await ids(replica, 'id', `household WHERE id = ${sqlId(8)}`)).toEqual([]);
  expect(await ids(replica, 'id', 'friend_request_in')).toEqual([]);
  expect(await ids(replica, 'account_id', 'account_visible')).toEqual([uid(1)]);
  expect(await ids(replica, 'account_id', 'playlist_share')).toEqual([uid(1)]);
  expect(await ids(replica, 'account_id', `membership WHERE household_id = ${sqlId(8)}`)).toEqual(
    [],
  );
});

test('the ids of people the profile may not see are blank', async () => {
  const replica = await household();
  const owners = () =>
    replica.read(async (db) => {
      const [r] = await db.all(
        `SELECT ${uuid('owner_id')} AS a, ${uuid('created_by')} AS b, ${uuid(
          'modified_by',
        )} AS c, ` + `${uuid('account_id')} AS d FROM playlist`,
      );
      return Object.values(r).map((v) => v ?? '-');
    });
  replica.profile = uid(3);
  expect(await owners()).toEqual(['-', '-', '-', uid(0)]);
  replica.profile = uid(1);
  expect(await owners()).toEqual([uid(9), uid(9), uid(9), uid(9)]);
  expect(await ids(replica, 'adult_id', `household WHERE id = ${sqlId(8)}`)).toEqual([uid(9)]);
});

test('with no profile chosen only the household’s own profiles show', async () => {
  const replica = await household();
  expect(await ids(replica, 'id', 'account ORDER BY id')).toEqual([uid(1), uid(3)]);
  expect(await ids(replica, 'id', 'account_card ORDER BY id')).toEqual([uid(1), uid(3)]);
  expect(await ids(replica, 'account_id', 'account_visible')).toEqual([]);
});

test('the active profile’s own writes reach the rows behind the views', async () => {
  const replica = await household();
  replica.profile = uid(1);
  await poke(replica, async (db) => {
    await db.run(`UPDATE account_card SET color = 'teal' WHERE id = ${ID}`, [uid(1)]);
    await db.run(`DELETE FROM friendship WHERE a_id = ${ID}`, [uid(1)]);
    await db.run(`INSERT OR IGNORE INTO friend_request_decline VALUES (${ID}, ${ID}, 5)`, [
      uid(1),
      uid(50),
    ]);
  });
  expect(
    await replica.read((db) => db.all(`SELECT color FROM account_card WHERE id = ${ID}`, [uid(1)])),
  ).toEqual([{color: 'teal'}]);
  expect(await ids(replica, 'a_id', 'friendship')).toEqual([]);
  expect(await ids(replica, 'request_id', 'friend_request_decline')).toEqual([uid(50)]);
  // A write that leaves a blanked id alone keeps the id behind it.
  replica.profile = uid(3);
  await poke(replica, (db) => db.run("UPDATE playlist SET name = 'Renamed'"));
  replica.profile = uid(1);
  expect(await ids(replica, 'owner_id', 'playlist')).toEqual([uid(9)]);
});

test('a reopened replica shows people only through the views', async () => {
  await (await household()).close();
  const replica = await fixture.open();
  replica.profile = uid(3);
  expect(await ids(replica, 'id', 'friend_card')).toEqual([]);
  expect(await ids(replica, 'id', `account WHERE id = ${sqlId(3)}`)).toEqual([uid(3)]);
  expect(await ids(replica, 'owner_id', 'playlist')).toEqual(['-']);
});
