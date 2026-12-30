// Replicas for unit tests: the server's real snapshot of its seeded test
// fixture, and sync schema 1 with rows written in, as adopted from a snapshot.
// A fixture is of the server release the core package pins, or of an older
// one still synced with, whose resources are `replica-<release>/`.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {Db, Value} from '../../src/sync/db';
import {Changes, Replica, type Key} from '../../src/sync/replica';
import {nodeDb, nodeFolder} from './node-folder';

/** The older server releases a fixture can be of. */
export type Release = '0.58.0';

const resourcesOf = (release?: Release) =>
  path.join(__dirname, '..', 'resources', release ? `replica-${release}` : 'replica');

/** uid.N(n) as the server's tests write it, as its canonical string. */
export const uid = (n: number) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

/** uid.N(n) as a SQL blob literal. */
export const sqlId = (n: number) => `x'00000000000070008000${n.toString(16).padStart(12, '0')}'`;

/** Runs each statement of sql, which ends each with a semicolon at the end of a line. */
async function script(db: Db, sql: string) {
  for (const s of sql
    .split(/;\s*\n/)
    .map((x) => x.trim())
    .filter(Boolean))
    await db.run(s);
}

/**
 * Stores what each item shows under the server's metadata settings, as the
 * server does on each write: what the shipped views it deprecated still
 * answer from the rows written. A release without the tables has none to store.
 */
async function storeShown(db: Db) {
  const [held] = await db.all(
    "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = 'shown_metadata'",
  );
  if (!Number(held.n)) return;
  for (const t of ['shown_metadata', 'shown_genre', 'shown_credit', 'shown_keyword'])
    await db.run(`DELETE FROM ${t}`);
  await db.run(
    'INSERT INTO shown_metadata SELECT item_id, provider, provider_id, status, title, overview, ' +
      'release_date, runtime_minutes, content_rating, poster_path, backdrop_path, external_id, ' +
      'poster_from, backdrop_from FROM item_shown',
  );
  await db.run('INSERT INTO shown_genre SELECT item_id, genre_id FROM item_genre_shown');
  await db.run('INSERT INTO shown_credit SELECT id FROM credit_shown');
  await db.run('INSERT INTO shown_keyword SELECT item_id, keyword_id FROM item_keyword_shown');
}

export class Fixture {
  readonly folder = nodeFolder();
  private opened: Replica[] = [];
  private resources: string;

  constructor(readonly release?: Release) {
    this.resources = resourcesOf(release);
  }

  private resource(name: string) {
    return fs.readFileSync(path.join(this.resources, name), 'utf8');
  }

  /** The SQL, with its arguments, that each database the folder opens from now on reads through `all`. */
  queries(): [string, Value[] | undefined][] {
    const asked: [string, Value[] | undefined][] = [];
    const open = this.folder.open;
    jest.spyOn(this.folder, 'open').mockImplementation(async (name) => {
      const db = await open(name);
      return {
        ...db,
        all: (sql, args) => {
          asked.push([sql, args]);
          return db.all(sql, args);
        },
      };
    });
    return asked;
  }

  async open(): Promise<Replica> {
    const r = new Replica(this.folder);
    this.opened.push(r);
    await r.open();
    return r;
  }

  /**
   * Leaves a closed replica damaged only where open reads nothing: the root
   * page of a table of its own overwritten, which quick_check alone finds.
   */
  async damaged(): Promise<void> {
    const replica = await this.v1(async (db) => {
      await db.run('CREATE TABLE pad (x TEXT)');
      await db.run(
        'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) ' +
          "INSERT INTO pad SELECT printf('%0500d', i) FROM n",
      );
    });
    const [{root, size}] = await replica.read((db) =>
      db.all(
        'SELECT rootpage AS root, (SELECT page_size FROM pragma_page_size) AS size ' +
          "FROM sqlite_schema WHERE name = 'pad'",
      ),
    );
    await replica.close();
    const file = fs.openSync(
      this.folder.path(fs.readFileSync(this.folder.path('current'), 'utf8')),
      'r+',
    );
    fs.writeSync(
      file,
      Buffer.alloc(Number(size), 0xff),
      0,
      Number(size),
      (Number(root) - 1) * Number(size),
    );
    fs.closeSync(file);
  }

  /** A part file in the replica's folder holding the server's real snapshot, as downloaded. */
  served(): string {
    const name = `served-${this.opened.length}-${Math.random()}.part`;
    fs.writeFileSync(
      this.folder.path(name),
      zlib.gunzipSync(fs.readFileSync(path.join(this.resources, 'snapshot.sqlite.gz'))),
    );
    return name;
  }

  /**
   * A part file in sync schema 1 at version 1 of household uid(7), holding
   * only `server_info`, or with sample the server's seeded test fixture, and
   * then rows, with what they show stored.
   */
  async v1File(
    rows: (db: Db) => Promise<unknown> = async () => {},
    sample = false,
  ): Promise<string> {
    const name = `v1-${Math.random()}.part`;
    const db = nodeDb(this.folder.path(name));
    await script(db, this.resource('v1.sql'));
    if (sample) await script(db, this.resource('sample.sql'));
    else {
      await db.run(`INSERT INTO replica_meta VALUES (1, 1, ${sqlId(7)})`);
      await db.run("INSERT INTO server_info VALUES (1, 'Home', 'remote', 'only')");
    }
    await rows(db);
    await storeShown(db);
    await db.close();
    return name;
  }

  async v1(rows?: (db: Db) => Promise<unknown>, sample = false): Promise<Replica> {
    const replica = await this.open();
    await replica.adopt(await this.v1File(rows, sample));
    return replica;
  }

  async remove() {
    for (const r of this.opened) await r.close().catch(() => {});
    fs.rmSync(this.folder.dir, {recursive: true, force: true});
  }
}

/** A profile of household uid(7). */
export const account = (db: Db, n: number, name: string, kind = 'adult') =>
  db.run(
    'INSERT INTO account(id, kind, name, is_admin, household_id, filter_mode, created_at, ' +
      'modified_at, hide_kids_content, no_autoplay, has_pin, pending) ' +
      `VALUES (${sqlId(n)}, ?, ?, 0, ${sqlId(7)}, 'ratings', 0, 0, 0, 0, 0, 0)`,
    [kind, name],
  );

/** body in one write that reports the rows named, each as its table and then its key. */
export const poke = async <T>(
  replica: Replica,
  body: (db: Db) => Promise<T>,
  ...rows: [string, ...Key][]
): Promise<T> =>
  replica.write(async (db) => {
    const changes = new Changes();
    for (const [table, ...key] of rows) changes.add(table, key);
    return [await body(db), changes];
  });
