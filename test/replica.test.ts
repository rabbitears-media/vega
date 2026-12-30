import fs from 'node:fs';
import {scalar, uuid} from '../src/sync/db';
import {stored} from '../src/sync/people';
import {Changes, ReplicaEmpty, WAL_LIMIT, shipped} from '../src/sync/replica';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {nodeDb} from './support/node-folder';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

test('the server’s snapshot holds every table and view the shipped schema names', async () => {
  const replica = await fixture.open();
  const asked = fixture.queries();
  await replica.adopt(fixture.served());
  const before = asked.length;
  expect(await replica.dropOutdated()).toBe(false);
  // One trip to the driver, not one for each name.
  expect(asked.length - before).toBe(1);
  for (const [name, columns] of shipped) {
    const held = await replica.read((db) =>
      db.all("SELECT name FROM pragma_table_info(?, 'main')", [stored(name)]),
    );
    expect([name, held.map((r) => r.name)]).toEqual([name, expect.arrayContaining(columns)]);
  }
  expect(await replica.read((db) => scalar(db, 'SELECT version FROM sync_state'))).toBeGreaterThan(
    0,
  );
});

test('a replica lacking a shipped table is dropped, keeping the queue', async () => {
  const replica = await fixture.v1(async (db) => db.run('DROP TABLE holiday_color'));
  await replica.keep('k', 'v');
  expect(await replica.dropOutdated()).toBe(true);
  expect(replica.isEmpty).toBe(true);
  await expect(replica.read(async () => 1)).rejects.toBeInstanceOf(ReplicaEmpty);
  expect(await replica.kept('k')).toBe('v');
  expect(fs.readdirSync(fixture.folder.dir).filter((f) => f.startsWith('replica-'))).toEqual([]);
});

test('a replica lacking a column of a shipped table is dropped', async () => {
  const replica = await fixture.v1(async (db) =>
    db.run('ALTER TABLE holiday_color DROP COLUMN color'),
  );
  expect(await replica.dropOutdated()).toBe(true);
  expect(replica.isEmpty).toBe(true);
});

test('open leaves quick_check to checkOpened, which drops a damaged replica, keeping the queue', async () => {
  await fixture.damaged();
  const asked = fixture.queries();
  const replica = await fixture.open();
  expect(replica.isEmpty).toBe(false);
  expect(replica.unopened).toBeUndefined();
  expect(asked.filter(([sql]) => sql.includes('main.quick_check'))).toEqual([]);
  await replica.keep('k', 'v');
  expect(await replica.checkOpened()).toBe(true);
  expect(replica.isEmpty).toBe(true);
  expect(await replica.kept('k')).toBe('v');
  const files = fs.readdirSync(fixture.folder.dir);
  expect(files.filter((f) => f.startsWith('replica-') || f === 'current')).toEqual([]);
});

test('checkOpened checks the replica open found once, and no snapshot adopted since', async () => {
  const first = await fixture.v1();
  await first.close();
  const asked = fixture.queries();
  const checks = () => asked.filter(([sql]) => sql.includes('main.quick_check')).length;
  const replica = await fixture.open();
  expect(await replica.checkOpened()).toBe(false);
  expect(await replica.checkOpened()).toBe(false);
  expect(checks()).toBe(1);
  const again = await fixture.open();
  await again.adopt(await fixture.v1File());
  const adopted = checks();
  expect(await again.checkOpened()).toBe(false);
  expect(checks()).toBe(adopted);
  expect(again.isEmpty).toBe(false);
});

test('a snapshot that fails its check leaves the current replica as it was', async () => {
  const replica = await fixture.v1(async (db) =>
    db.run(`INSERT INTO library(id, name, kind) VALUES (${sqlId(1)}, 'Films', 'movies')`),
  );
  const bad = await fixture.v1File(async (db) => db.run('DELETE FROM replica_meta'));
  await expect(replica.adopt(bad)).rejects.toThrow('damaged');
  expect(await replica.read((db) => db.all(`SELECT ${uuid('id')} AS id FROM library`))).toEqual([
    {id: uid(1)},
  ]);
  expect(fs.existsSync(fixture.folder.path(bad))).toBe(false);
});

test('a snapshot in a schema this build does not read is refused', async () => {
  const replica = await fixture.open();
  const later = await fixture.v1File(async (db) => db.run('UPDATE replica_meta SET schema = 2'));
  await expect(replica.adopt(later)).rejects.toThrow('schema 2');
  expect(replica.isEmpty).toBe(true);
});

test('open keeps the replica current names and the queue, and deletes the rest', async () => {
  const first = await fixture.v1();
  await first.close();
  fs.writeFileSync(fixture.folder.path('stray.part'), 'x');
  const replica = await fixture.open();
  expect(replica.isEmpty).toBe(false);
  const files = fs.readdirSync(fixture.folder.dir);
  expect(files).not.toContain('stray.part');
  expect(files).toContain('queue.sqlite');
});

test('a damaged queue is replaced by an empty one and the loss is told', async () => {
  fs.mkdirSync(fixture.folder.dir, {recursive: true});
  fs.writeFileSync(fixture.folder.path('queue.sqlite'), 'not a database at all, not even close');
  const replica = await fixture.open();
  expect(replica.lostActions).toBe(true);
  await replica.keep('k', 'v');
  expect(await replica.kept('k')).toBe('v');
});

test('a replica that applied an action the queue lost is replaced at open', async () => {
  const first = await fixture.v1();
  const name = fs.readFileSync(fixture.folder.path('current'), 'utf8');
  await first.close();
  const db = nodeDb(fixture.folder.path(name));
  await db.run('CREATE TABLE action_applied (seq INTEGER NOT NULL)');
  await db.run('INSERT INTO action_applied VALUES (5)');
  await db.close();
  const replica = await fixture.open();
  expect(replica.isEmpty).toBe(true);
  expect(replica.unopened).toContain('damaged');
});

test('a write bigger than the WAL limit leaves no WAL past it once checkpointed', async () => {
  const replica = await fixture.v1();
  const wal = (name: string) => fs.statSync(fixture.folder.path(`${name}-wal`)).size;
  const big = 'x'.repeat(3 * WAL_LIMIT);
  const write = (sql: string, args: string[]) =>
    replica.write(async (db) => [await db.run(sql, args), new Changes()]);
  await write('CREATE TABLE pad (x TEXT)', []);
  await write('INSERT INTO pad VALUES (?)', [big]);
  await write('INSERT INTO pad VALUES (?)', ['y']);
  expect(wal(fs.readFileSync(fixture.folder.path('current'), 'utf8'))).toBeLessThanOrEqual(
    WAL_LIMIT,
  );
  await replica.keep('big', big);
  await replica.keep('small', 'y');
  expect(wal('queue.sqlite')).toBeLessThanOrEqual(WAL_LIMIT);
  await write("INSERT INTO queue.meta VALUES ('pad', ?)", [big]);
  await write("INSERT INTO queue.meta VALUES ('pad2', ?)", ['y']);
  expect(wal('queue.sqlite')).toBeLessThanOrEqual(WAL_LIMIT);
});

test('a write tells the group of each row it reports, once committed', async () => {
  const replica = await fixture.v1();
  replica.profile = uid(1);
  const told: [string, unknown][] = [];
  replica.subscribe((g, scope) => told.push([g, scope]));
  await poke(
    replica,
    (db) =>
      db.run(
        `INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ` +
          `VALUES (${sqlId(1)}, ${sqlId(2)}, 0, 1, 1, 0)`,
      ),
    ['watch_state', uid(1), uid(2)],
  );
  expect(told).toEqual([['watched', {rows: {watch_state: [[uid(1), uid(2)]]}}]]);
});
