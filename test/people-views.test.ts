// The replica's people views: whom each shows is whom account_visible pairs
// with the active profile, and nobody else's id is anywhere. Household 7 is
// Avery (1), an adult, and Blake (2); Charlie (30), of household 9, is
// Avery's friend, whom Blake does not see.
import {ID, uuid as u, type Db} from '../src/sync/db';
import {SyncEngine} from '../src/sync/engine';
import type {Replica} from '../src/sync/replica';
import {BASE, FakeServer, RANGES} from './support/fake-server';
import {Fixture, account, poke, sqlId, uid} from './support/fixture';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

const CHARLIE = 30;

const card = (db: Db, n: number, name: string, household: number) =>
  db.run(
    `INSERT INTO account_card(id, name, kind, household_id, pending) VALUES (${sqlId(
      n,
    )}, ?, 'adult', ${sqlId(household)}, 0)`,
    [name],
  );
const sees = (db: Db, profile: number, ...people: number[]) =>
  Promise.all(
    people.map((p) =>
      db.run(`INSERT INTO account_visible VALUES (${sqlId(profile)}, ${sqlId(p)})`),
    ),
  );

/** A profile of household 7, whom the household's other members see. */
async function member(db: Db, n: number, name: string, kind = 'adult') {
  await account(db, n, name, kind);
  await card(db, n, name, 7);
  await db.run(`INSERT INTO household_member VALUES (${sqlId(7)}, ${sqlId(n)})`);
}

const household = (more: (db: Db) => Promise<unknown> = async () => {}) =>
  fixture.v1(async (db) => {
    await member(db, 1, 'Avery');
    await member(db, 2, 'Blake');
    await sees(db, 1, 2);
    await sees(db, 2, 1);
    await card(db, CHARLIE, 'Charlie', 9);
    await sees(db, 1, CHARLIE);
    await db.run(
      `INSERT INTO household(id, name, adult_id, created_at, modified_at) VALUES (${sqlId(
        7,
      )}, 'Home', ${sqlId(1)}, 0, 0), (${sqlId(9)}, 'Away', ${sqlId(CHARLIE)}, 0, 0)`,
    );
    await db.run(`INSERT INTO friend_card VALUES (${sqlId(CHARLIE)}, 'charlie@example.com')`);
    await db.run(`INSERT INTO friendship VALUES (${sqlId(1)}, ${sqlId(CHARLIE)}, 0)`);
    for (const [id, owner, name] of [
      [50, CHARLIE, 'Charlie mix'],
      [51, 1, 'Avery mix'],
    ] as const)
      await db.run(
        'INSERT INTO playlist(id, account_id, owner_id, name, kind, created_at, modified_at, ' +
          `created_by, modified_by, station_owned) VALUES (${sqlId(id)}, ${sqlId(owner)}, ` +
          `${sqlId(owner)}, ?, 'video', 0, 0, ${sqlId(owner)}, ${sqlId(owner)}, 0)`,
        [name],
      );
    await db.run(
      `INSERT INTO playlist_share VALUES (${sqlId(50)}, ${sqlId(1)}, 'read', 0), ` +
        `(${sqlId(51)}, ${sqlId(CHARLIE)}, 'read', 0)`,
    );
    await db.run(`INSERT INTO household_member VALUES (${sqlId(9)}, ${sqlId(CHARLIE)})`);
    await db.run(
      `INSERT INTO playlist_household_share VALUES (${sqlId(51)}, ${sqlId(9)}, 'read', 0)`,
    );
    for (const [table, column, container] of [
      ['playlist_progress', 'playlist_id', 50],
      ['favorite_playlist', 'playlist_id', 50],
      ['collection_progress', 'collection_id', 60],
      ['favorite_collection', 'collection_id', 60],
    ] as const)
      await db.run(
        `INSERT INTO ${table} (account_id, ${column}) VALUES (${sqlId(CHARLIE)}, ${sqlId(
          container,
        )})`,
      );
    await more(db);
  });

/** sql's rows, each its values joined by a space: an id read through uuid() as its uid.N n, NULL as nil. */
const rows = (replica: Replica, sql: string) =>
  replica.read(async (db) =>
    (await db.all(sql)).map((r) =>
      Object.values(r)
        .map((v) =>
          v === null
            ? 'nil'
            : typeof v === 'string' && /^0{8}-0{4}-7000-8000-/.test(v)
            ? String(parseInt(v.slice(-12), 16))
            : String(v),
        )
        .join(' '),
    ),
  );

test('switching the profile changes whom the views show', async () => {
  const replica = await household();
  replica.profile = uid(1);
  expect(await rows(replica, `SELECT ${u('id')} FROM account_card ORDER BY id`)).toEqual([
    '1',
    '2',
    '30',
  ]);
  expect(await rows(replica, `SELECT ${u('id')} FROM friend_card`)).toEqual(['30']);
  expect(await rows(replica, `SELECT ${u('a_id')}, ${u('b_id')} FROM friendship`)).toEqual([
    '1 30',
  ]);
  expect(
    await rows(replica, `SELECT ${u('id')}, ${u('adult_id')} FROM household ORDER BY id`),
  ).toEqual(['7 1', '9 30']);
  expect(
    await rows(
      replica,
      `SELECT ${u('owner_id')}, ${u('created_by')} FROM playlist WHERE name = 'Charlie mix'`,
    ),
  ).toEqual(['30 30']);
  expect(
    await rows(
      replica,
      `SELECT ${u('playlist_id')}, ${u('account_id')} FROM playlist_share ORDER BY playlist_id`,
    ),
  ).toEqual(['50 1', '51 30']);

  replica.profile = uid(2);
  expect(await rows(replica, `SELECT ${u('id')} FROM account_card ORDER BY id`)).toEqual([
    '1',
    '2',
  ]);
  expect(await rows(replica, `SELECT ${u('id')} FROM friend_card`)).toEqual([]);
  expect(await rows(replica, `SELECT ${u('a_id')} FROM friendship`)).toEqual([]);
  expect(
    await rows(replica, `SELECT ${u('profile_id')}, ${u('account_id')} FROM account_visible`),
  ).toEqual(['2 1']);
  expect(
    await rows(replica, `SELECT ${u('id')}, ${u('adult_id')} FROM household ORDER BY id`),
  ).toEqual(['7 1']);
  // An owner unseen is blanked, account_id to the nil id.
  expect(
    await rows(
      replica,
      `SELECT ${u('account_id')}, ${u('owner_id')}, ${u('created_by')}, ${u('modified_by')} ` +
        "FROM playlist WHERE name = 'Charlie mix'",
    ),
  ).toEqual(['0 nil nil nil']);
  expect(
    await rows(
      replica,
      `SELECT ${u('playlist_id')}, ${u('account_id')} FROM playlist_share ORDER BY playlist_id`,
    ),
  ).toEqual(['50 1']);
  expect(
    await rows(
      replica,
      `SELECT ${u('account_id')} FROM membership WHERE household_id = ${sqlId(9)}`,
    ),
  ).toEqual([]);
});

test('with no profile active only the household’s own profiles show', async () => {
  const replica = await household();
  expect(await rows(replica, `SELECT ${u('id')} FROM account ORDER BY id`)).toEqual(['1', '2']);
  expect(await rows(replica, `SELECT ${u('id')} FROM account_card ORDER BY id`)).toEqual([
    '1',
    '2',
  ]);
  expect(await rows(replica, `SELECT ${u('account_id')} FROM account_visible`)).toEqual([]);
  expect(await rows(replica, `SELECT ${u('id')} FROM household`)).toEqual(['7']);
});

test('a person the active profile does not see is in no table or view the app reads', async () => {
  const replica = await household();
  replica.profile = uid(2);
  const holding = await replica.read(async (db) => {
    const names = (
      await db.all(
        "SELECT name FROM main.sqlite_schema WHERE type IN ('table', 'view') " +
          "AND name NOT LIKE 'unfiltered%' AND name NOT LIKE 'sqlite%'",
      )
    ).map((r) => String(r.name));
    expect(names.length).toBeGreaterThan(60);
    const found: string[] = [];
    for (const name of names)
      for (const {name: column} of await db.all('SELECT name FROM pragma_table_info(?)', [name])) {
        const [hit] = await db.all(
          `SELECT EXISTS (SELECT 1 FROM "${name}" WHERE "${column}" = ${sqlId(CHARLIE)}) AS hit`,
        );
        if (Number(hit.hit)) found.push(`${name}.${column}`);
      }
    return found;
  });
  expect(holding).toEqual([]);
  replica.profile = uid(1);
  expect(
    await rows(replica, `SELECT COUNT(*) FROM account_card WHERE id = ${sqlId(CHARLIE)}`),
  ).toEqual(['1']);
});

test('writes go through the views and keep what they hide', async () => {
  const replica = await household();
  replica.profile = uid(2);
  await poke(replica, async (db) => {
    await db.run("UPDATE playlist SET name = 'Renamed' WHERE name = 'Charlie mix'");
    await db.run(`INSERT INTO favorite(account_id, item_id, created_at) VALUES (${ID}, ${ID}, 0)`, [
      uid(2),
      uid(5),
    ]);
    await db.run(`UPDATE account_card SET color = 'teal' WHERE id = ${ID}`, [uid(1)]);
    await db.run(
      `INSERT OR IGNORE INTO watch_state (account_id, item_id, position_ms, watched, play_count, ` +
        `last_played_at, changed_at) VALUES (${ID}, ${ID}, 5, 0, 0, 1, 1)`,
      [uid(2), uid(5)],
    );
  });
  replica.profile = uid(1);
  expect(
    await rows(
      replica,
      `SELECT name, ${u('owner_id')}, ${u('created_by')} FROM playlist WHERE id = ${sqlId(50)}`,
    ),
  ).toEqual(['Renamed 30 30']);
  expect(await rows(replica, `SELECT ${u('account_id')}, ${u('item_id')} FROM favorite`)).toEqual([
    '2 5',
  ]);
  expect(await rows(replica, "SELECT color FROM account_card WHERE name = 'Avery'")).toEqual([
    'teal',
  ]);
  expect(await rows(replica, `SELECT position_ms FROM watch_state`)).toEqual(['5']);
  await poke(replica, (db) => db.run('DELETE FROM friendship'));
  expect(await rows(replica, 'SELECT COUNT(*) FROM friendship')).toEqual(['0']);
});

test('a reopened replica shows people only through the views', async () => {
  await (await household()).close();
  const replica = await fixture.open();
  replica.profile = uid(2);
  expect(await rows(replica, `SELECT ${u('id')} FROM friend_card`)).toEqual([]);
  expect(
    await rows(replica, `SELECT ${u('owner_id')} FROM playlist WHERE id = ${sqlId(50)}`),
  ).toEqual(['nil']);
  replica.profile = uid(1);
  expect(await rows(replica, `SELECT ${u('id')} FROM friend_card`)).toEqual(['30']);
});

test('a replica an earlier build kept its people in private_ tables is filtered in place', async () => {
  const part = await fixture.v1File(async (db) => {
    await member(db, 1, 'Avery');
    await card(db, CHARLIE, 'Charlie', 9);
    await db.run(`INSERT INTO household_member VALUES (${sqlId(9)}, ${sqlId(CHARLIE)})`);
    await db.run('CREATE TABLE sync_state (version INTEGER NOT NULL, cursor TEXT)');
    await db.run('INSERT INTO sync_state VALUES (1, NULL)');
    for (const table of ['account', 'account_card', 'household_member', 'account_visible'])
      await db.run(`ALTER TABLE ${table} RENAME TO private_${table}`);
  });
  const name = 'replica-1-old.sqlite';
  await fixture.folder.move(part, name);
  await fixture.folder.write('current', name);
  const replica = await fixture.open();
  expect(replica.unopened).toBeUndefined();
  expect(await replica.dropOutdated()).toBe(false);
  replica.profile = uid(1);
  expect(await rows(replica, `SELECT ${u('id')} FROM account_card`)).toEqual(['1']);
  expect(await rows(replica, `SELECT ${u('account_id')} FROM membership ORDER BY 1`)).toEqual([
    '1',
  ]);
  expect(
    await rows(
      replica,
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND (name LIKE 'private%' " +
        "OR name LIKE 'unfiltered@_account%' ESCAPE '@') ORDER BY name",
    ),
  ).toEqual([
    'unfiltered_account',
    'unfiltered_account_allow',
    'unfiltered_account_card',
    'unfiltered_account_visible',
  ]);
});

test('sync applies people rows and tombstones behind the views', async () => {
  const server = new FakeServer();
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await card(db, CHARLIE, 'Charlie', 9);
    await sees(db, 1, CHARLIE);
  });
  replica.profile = uid(1);
  expect(await rows(replica, `SELECT ${u('id')}, name FROM account_card`)).toEqual(['30 Charlie']);
  server.queue('GET /sync/changes', {
    body: {
      mode: 'diff',
      ranges: RANGES,
      version: 8,
      tables: [
        {
          name: 'account_card',
          columns: ['id', 'name', 'kind'],
          rows: [
            [uid(40), 'Dee', 'adult'],
            [uid(41), 'Eli', 'adult'],
          ],
        },
        {name: 'account_visible', columns: ['profile_id', 'account_id'], rows: [[uid(1), uid(40)]]},
      ],
      tombstones: [
        {table: 'account_card', keys: [[uid(CHARLIE)]]},
        {table: 'account_visible', keys: [[uid(1), uid(CHARLIE)]]},
      ],
    },
  });
  await new SyncEngine({
    base: BASE,
    replica,
    api: server.api(),
    flush: async () => {},
    signOut: async () => {},
    snapshot: async () => {
      throw new Error('no snapshot');
    },
    sleep: async () => {},
  }).catchUp();
  // Eli is held, but no one here sees him.
  expect(await rows(replica, `SELECT ${u('id')}, name FROM account_card`)).toEqual(['40 Dee']);
  expect(await rows(replica, 'SELECT version FROM sync_state')).toEqual(['8']);
});
