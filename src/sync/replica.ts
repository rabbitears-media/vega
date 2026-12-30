// This device's copy of what the server lets its household see: a SQLite file
// the server builds and sends whole, replaced whole by the next snapshot. The
// actions not yet sent live in a file apart, attached as `queue`, so they
// outlive each replacement.
//
// One connection serves every read and write, one at a time: a body that
// reads or writes the replica again from inside read or write never runs.
//
// The replica shows its people only as people.ts filters them for the active
// profile.
import {Db, Folder, scalar} from './db';
import * as people from './people';
import * as segments from './segments';
import * as standIns from './shown';
import {SHIPPED_SCHEMA} from './shipped';

export type Group =
  | 'library'
  | 'watched'
  | 'playlists'
  | 'stations'
  | 'household'
  | 'favorites'
  | 'progress';

export class ReplicaEmpty extends Error {
  constructor() {
    super('There is no replica yet.');
  }
}

class ReplicaDamaged extends Error {
  constructor() {
    super('The replica is damaged.');
  }
}

class ReplicaUnsupported extends Error {
  constructor(readonly schema: number) {
    super(`Sync schema ${schema} is not read here.`);
  }
}

/** The sync schemas this build reads. */
export const SCHEMAS = [1];

/** A row's primary key, in key order: ids as canonical strings. */
export type Key = (string | number)[];

/** What a change reached: every row of the group, or these rows by table. */
export type Scope = 'all' | {rows: Record<string, Key[]>};

/** The tables whose rows belong to one profile, by the first part of their key. */
const OWN = new Set(['watch_state', 'playlist_progress', 'collection_progress']);

/** The rows a write changed, by table and key. */
export class Changes {
  private byTable = new Map<string, Key[]>();

  add(table: string, key: Key): this {
    const keys = this.byTable.get(table) ?? [];
    keys.push(key);
    this.byTable.set(table, keys);
    return this;
  }

  keys(table: string): Key[] {
    return this.byTable.get(table) ?? [];
  }
}

/** A write's result with the rows it changed; a write that changes none says so with an empty Changes. */
export type Written<T> = [result: T, changes: Changes];

/** The replica's tables by the group a change to them names; a table the replica lacks is passed over. */
const GROUPS: Record<Group, string[]> = {
  library: [
    'library',
    'item',
    'item_metadata',
    'shown_metadata',
    'item_genre',
    'shown_genre',
    'genre',
    'person',
    'credit',
    'shown_credit',
    'item_keyword',
    'shown_keyword',
    'edition',
    'edition_file',
    'media_file',
    'track',
    'chapter',
    'occasion',
    'occasion_keyword',
    'occasion_item',
    'occasion_exclusion',
    'occasion_phrase',
    'server_info',
    'collection',
    'collection_movie',
    'account_allow',
    'holiday',
    'holiday_date',
    'holiday_color',
    'smart_list',
  ],
  watched: ['watch_state'],
  playlists: [
    'playlist',
    'playlist_entry',
    'playlist_share',
    'playlist_household_share',
    'cover',
    'smart_list',
  ],
  stations: ['station', 'station_day', 'station_time', 'station_program', 'station_loop', 'cover'],
  household: [
    'household',
    'account',
    'home_row',
    'account_card',
    'household_member',
    'adult_link',
    'profile_offer',
    'friendship',
    'friend_card',
    'friend_request',
    'friend_request_in',
    'friend_request_decline',
    'profile_offer_in',
    'profile_offer_decline',
  ],
  favorites: ['favorite', 'favorite_playlist', 'favorite_collection'],
  progress: ['playlist_progress', 'collection_progress'],
};

/** The tables and views SHIPPED_SCHEMA names, each with its columns. */
export const shipped: Map<string, string[]> = new Map(
  SHIPPED_SCHEMA.trim()
    .split('\n')
    .map((line) => line.trim().split(' '))
    .map(([name, ...columns]) => [name, columns]),
);

/** Counts the columns of SHIPPED_COLUMNS the replica lacks, in one trip to the driver. */
const MISSING =
  'SELECT count(*) FROM json_each(?) AS s WHERE NOT EXISTS (SELECT 1 FROM ' +
  "pragma_table_info(json_extract(s.value, '$[0]'), 'main') AS c " +
  "WHERE c.name = json_extract(s.value, '$[1]'))";
/** Each column shipped names, as its table as stored and its name. */
const SHIPPED_COLUMNS = JSON.stringify(
  [...shipped].flatMap(([name, columns]) => columns.map((c) => [people.stored(name), c])),
);

/**
 * The record of the last action applied, written in the action's transaction.
 * The replica and the queue commit apart, so a crash can keep a change whose
 * action the queue lost; such a replica fails its check at open, for a fresh
 * snapshot.
 */
export const APPLIED_TABLE = 'action_applied';

/** `at` is a UTC instant in Unix milliseconds; key parts keep the type each was stored with. */
const QUEUE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS action (seq INTEGER PRIMARY KEY AUTOINCREMENT, ' +
    'uuid TEXT NOT NULL UNIQUE, operation_id TEXT NOT NULL, method TEXT NOT NULL, ' +
    'path TEXT NOT NULL, body TEXT, profile_id BLOB NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS action_touch (action INTEGER NOT NULL, ' +
    'table_name TEXT NOT NULL, key1 NOT NULL, key2, key3)',
  'CREATE INDEX IF NOT EXISTS action_touch_action ON action_touch(action)',
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)',
];

const POINTER = 'current';
const QUEUE = 'queue.sqlite';
const BUSY_MS = 2000;
/**
 * The bytes a WAL is cut back to when it restarts after a checkpoint: one
 * autocheckpoint's worth of 4 KiB pages, so ordinary writes reuse the file and
 * a bigger transaction, as a large page of changes, leaves no lasting excess.
 */
export const WAL_LIMIT = 4 * 1024 * 1024;

const randomId = () =>
  'xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)) +
  Date.now().toString(16);

export class Replica {
  /**
   * The active profile's id, whom the people views show; undefined at Who's
   * watching, where they show only the household's own profiles. A read or
   * write begun after it is set sees it.
   */
  get profile(): string | undefined {
    return this.shown;
  }

  /** A change of profile changes what every group shows. */
  set profile(profile: string | undefined) {
    if (profile === this.shown) return;
    this.shown = profile;
    this.emitAll();
  }

  /** The queue was damaged at open and replaced by an empty one. */
  lostActions = false;
  /** Why the replica `current` named failed to open at the last open, when it did; it was deleted. */
  unopened: string | undefined;

  private shown: string | undefined;
  private db: Db | undefined;
  private name: string | undefined;
  private queueDb: Db | undefined;
  /** The replica open found, until checkOpened checks it. */
  private unchecked: Db | undefined;
  private shownTo: string | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(group: Group, scope: Scope) => void>();
  /** The ids held, each with its count of holds and its rows kept back, by table and profile. */
  private holds = new Map<string, {count: number; rows: Map<string, [string, Key]>}>();

  constructor(readonly folder: Folder) {}

  get isEmpty() {
    return this.db === undefined;
  }

  /**
   * Calls listener with the group and rows of each change committed, and
   * every group, wholly, on each new replica or profile. A change to another
   * profile's watch state or progress is not heard.
   */
  subscribe(listener: (group: Group, scope: Scope) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Keeps changes to the active profile's watch state and progress of id
   * from listeners until the returned release, which tells them once, as
   * one change, if any came. Holds of one id nest; others are told as ever.
   */
  hold(id: string): () => void {
    const held = this.holds.get(id) ?? {count: 0, rows: new Map()};
    held.count++;
    this.holds.set(id, held);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--held.count) return;
      this.holds.delete(id);
      const changes = new Changes();
      held.rows.forEach(([table, key]) => changes.add(table, key));
      this.report(changes);
    };
  }

  /** Keeps key of an OWN table back when it names an id held; true when it does. */
  private keptBack(table: string, key: Key): boolean {
    const held = this.holds.get(String(key[1]));
    held?.rows.set(`${table} ${key[0]}`, [table, key]);
    return !!held;
  }

  /** A file name to download a snapshot into; one left behind is deleted at the next open. */
  partName() {
    return `${randomId()}.part`;
  }

  /**
   * Opens the replica `current` names. Every other file but the queue is
   * deleted, and so is a replica that is missing, unreadable or fails its
   * check, leaving the store empty until a snapshot. Its pages are left for
   * checkOpened to check.
   */
  open(): Promise<void> {
    return this.exclusive(async () => {
      try {
        await this.openQueue();
      } catch {
        await this.removeWhere((f) => f.startsWith(QUEUE));
        await this.openQueue();
        this.lostActions = true;
      }
      const named = await this.folder.read(POINTER);
      this.unopened = undefined;
      let opened: Db | undefined;
      if (named) {
        try {
          opened = await this.checkedStore(named);
        } catch (e) {
          this.unopened = String(e);
        }
      }
      const kept = opened ? [QUEUE, named!, POINTER] : [QUEUE];
      await this.removeWhere((f) => !kept.some((k) => f.startsWith(k)));
      await this.install(opened, opened ? named : undefined);
      this.unchecked = opened;
      if (opened) this.emitAll();
    });
  }

  /**
   * Runs quick_check, too slow for open, on the replica open found, once; a
   * damaged one is closed and deleted, keeping the queue, so the store is
   * empty until a snapshot. True when it was.
   */
  checkOpened(): Promise<boolean> {
    return this.exclusive(async () => {
      const db = this.db;
      if (!db || db !== this.unchecked) return false;
      this.unchecked = undefined;
      if (await sound(db)) return false;
      await this.drop();
      return true;
    });
  }

  /**
   * Closes and deletes a replica that lacks a table or view of the shipped
   * schema, or a column of one, keeping the queue, so the store is empty until
   * a snapshot. True when it did. For between open and the first read.
   */
  dropOutdated(): Promise<boolean> {
    return this.exclusive(async () => {
      const db = this.db;
      if (!db) return false;
      const missing = await scalar(db, MISSING, [SHIPPED_COLUMNS]).catch(() => undefined);
      if (Number(missing) === 0) return false;
      await this.drop();
      return true;
    });
  }

  /**
   * Makes the snapshot in file part current once it passes its check and
   * prepare has run inside it; the file is taken either way. A snapshot that
   * fails leaves the current replica as it was.
   */
  adopt(part: string, prepare: (db: Db) => Promise<void> = async () => {}): Promise<void> {
    return this.exclusive(async () => {
      try {
        const file = await this.folder.open(part);
        try {
          if (!(await sound(file))) throw new ReplicaDamaged();
          const version = await check(file);
          await file.run('BEGIN IMMEDIATE');
          await file.run('CREATE TABLE sync_state (version INTEGER NOT NULL, cursor TEXT)');
          await file.run('INSERT INTO sync_state VALUES (?, NULL)', [version]);
          await segments.install(file);
          await people.install(file);
          await standIns.install(file);
          await prepare(file);
          await file.run('COMMIT');
          await file.close();
          const name = `replica-${version}-${randomId()}.sqlite`;
          await this.folder.move(part, name);
          let made: Db | undefined;
          try {
            made = await this.store(name);
            // The pointer is the commit: a crash before it keeps the old replica.
            await this.folder.write(POINTER, name);
          } catch (e) {
            await made?.close();
            await this.removeWhere((f) => f.startsWith(name));
            throw e;
          }
          const old = this.name;
          await this.install(made, name);
          if (old) await this.removeWhere((f) => f.startsWith(old));
          this.emitAll();
        } catch (e) {
          await file.close().catch(() => {});
          throw e;
        }
      } finally {
        await this.folder.remove(part).catch(() => {});
      }
    });
  }

  /** body against the current replica, alone on its connection. */
  read<T>(body: (db: Db) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      const db = this.current();
      await this.show(db);
      return body(db);
    });
  }

  /**
   * The one writer, for applying the server's changes and this device's
   * actions alike: body runs in one `BEGIN IMMEDIATE` transaction, rolled back
   * when it throws, and says which rows it changed; listeners hear them once
   * it commits.
   */
  write<T>(body: (db: Db) => Promise<Written<T>>): Promise<T> {
    return this.exclusive(async () => {
      const db = this.current();
      await this.show(db);
      await db.run('BEGIN IMMEDIATE');
      let result: T;
      let changes: Changes;
      try {
        [result, changes] = await body(db);
        await db.run('COMMIT');
      } catch (e) {
        await db.run('ROLLBACK').catch(() => {});
        throw e;
      }
      this.report(changes);
      return result;
    });
  }

  /** A value kept in the queue's `meta` by key, which outlives every snapshot; undefined when none. */
  async kept(key: string): Promise<string | undefined> {
    const db = this.queueDb;
    if (!db) return undefined;
    const value = await scalar(db, 'SELECT value FROM meta WHERE key = ?', [key]).catch(
      () => undefined,
    );
    return typeof value === 'string' ? value : undefined;
  }

  /** Best effort, once opened. */
  async keep(key: string, value: string): Promise<void> {
    await this.queueDb
      ?.run(
        'INSERT INTO meta VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [key, value],
      )
      .catch(() => {});
  }

  /** Signed out, or on another server: the replica and the unsent actions go. */
  wipe(): Promise<void> {
    return this.exclusive(async () => {
      await this.install(undefined, undefined);
      await this.queueDb?.close();
      this.queueDb = undefined;
      for (const f of await this.folder.list()) await this.folder.remove(f);
    });
  }

  /** Lets go of the files, keeping them; this replica reads as empty. */
  close(): Promise<void> {
    return this.exclusive(async () => {
      await this.install(undefined, undefined);
      await this.queueDb?.close();
      this.queueDb = undefined;
    });
  }

  private exclusive<T>(body: () => Promise<T>): Promise<T> {
    const result = this.chain.then(body);
    this.chain = result.catch(() => {});
    return result;
  }

  private emitAll() {
    (Object.keys(GROUPS) as Group[]).forEach((g) => this.listeners.forEach((l) => l(g, 'all')));
  }

  private report(changes: Changes) {
    for (const [group, tables] of Object.entries(GROUPS) as [Group, string[]][]) {
      const rows: Record<string, Key[]> = {};
      for (const table of tables) {
        const keys = changes
          .keys(table)
          .filter(
            (k) =>
              !OWN.has(table) ||
              (this.shown !== undefined && k[0] === this.shown && !this.keptBack(table, k)),
          );
        if (keys.length) rows[table] = keys;
      }
      if (Object.keys(rows).length) this.listeners.forEach((l) => l(group, {rows}));
    }
  }

  /** Closes and deletes the current replica, keeping the queue. */
  private async drop() {
    const old = this.name;
    await this.install(undefined, undefined);
    if (old) await this.removeWhere((f) => f.startsWith(old));
    await this.folder.remove(POINTER);
  }

  private current(): Db {
    if (!this.db) throw new ReplicaEmpty();
    return this.db;
  }

  private async install(db: Db | undefined, name: string | undefined) {
    const old = this.db;
    this.db = db;
    this.name = name;
    this.shownTo = undefined;
    await old?.close();
  }

  /** Points db's people views at the active profile when they show another. */
  private async show(db: Db) {
    const profile = this.profile ?? '';
    if (this.shownTo === profile) return;
    await people.show(db, this.profile);
    this.shownTo = profile;
  }

  private async checkedStore(name: string): Promise<Db> {
    if (!(await this.folder.exists(name))) throw new ReplicaEmpty();
    const db = await this.store(name);
    try {
      await check(db);
      await checkApplied(db);
    } catch (e) {
      await db.close().catch(() => {});
      throw e;
    }
    return db;
  }

  /** The connection to the replica file name, with the queue attached and its people filtered. */
  private async store(name: string): Promise<Db> {
    const db = await this.folder.open(name);
    try {
      // The projection leaves out rows that the rows it carries point at.
      await db.run('PRAGMA foreign_keys = OFF');
      await db.run(`PRAGMA busy_timeout = ${BUSY_MS}`);
      await db.all('PRAGMA journal_mode = WAL');
      await db.run(`PRAGMA main.journal_size_limit = ${WAL_LIMIT}`);
      // A literal, not a binding: the device's driver is only known to take one here.
      await db.run(`ATTACH DATABASE '${this.folder.path(QUEUE).replace(/'/g, "''")}' AS queue`);
      await db.run(`PRAGMA queue.journal_size_limit = ${WAL_LIMIT}`);
      await db.run('BEGIN IMMEDIATE');
      await segments.install(db);
      await people.install(db);
      await standIns.install(db);
      await db.run('COMMIT');
    } catch (e) {
      await db.run('ROLLBACK').catch(() => {});
      await db.close();
      throw e;
    }
    return db;
  }

  /** Creates the queue's tables where missing; throws when the file is damaged. */
  private async openQueue() {
    await this.queueDb?.close();
    this.queueDb = undefined;
    const db = await this.folder.open(QUEUE);
    try {
      await db.run(`PRAGMA busy_timeout = ${BUSY_MS}`);
      await db.all('PRAGMA journal_mode = WAL');
      await db.run(`PRAGMA journal_size_limit = ${WAL_LIMIT}`);
      if ((await scalar(db, 'PRAGMA quick_check')) !== 'ok') throw new ReplicaDamaged();
      for (const statement of QUEUE_SCHEMA) await db.run(statement);
    } catch (e) {
      await db.close().catch(() => {});
      throw e;
    }
    this.queueDb = db;
  }

  private async removeWhere(doomed: (name: string) => boolean) {
    for (const f of await this.folder.list()) if (doomed(f)) await this.folder.remove(f);
  }
}

/** Whether quick_check finds the replica's pages sound; a file too damaged to check is not. */
async function sound(db: Db): Promise<boolean> {
  return (await scalar(db, 'PRAGMA main.quick_check').catch(() => undefined)) === 'ok';
}

/** The replica's version, when its meta is sound and in a schema this build reads. */
async function check(db: Db): Promise<number> {
  const [meta] = await db.all(
    "SELECT schema, version FROM main.replica_meta WHERE typeof(schema) = 'integer' " +
      "AND typeof(version) = 'integer' AND typeof(household_id) = 'blob'",
  );
  if (!meta) throw new ReplicaDamaged();
  if (!SCHEMAS.includes(Number(meta.schema))) throw new ReplicaUnsupported(Number(meta.schema));
  return Number(meta.version);
}

/** Seqs are never reused, so a replica that applied one past the last the queue issued holds a change the queue lost. */
async function checkApplied(db: Db) {
  const exists = await db.all(
    "SELECT 1 FROM main.sqlite_schema WHERE type = 'table' AND name = ?",
    [APPLIED_TABLE],
  );
  if (!exists.length) return;
  const applied = Number((await scalar(db, `SELECT max(seq) FROM main.${APPLIED_TABLE}`)) ?? 0);
  const issued = Number(
    (await scalar(db, "SELECT seq FROM queue.sqlite_sequence WHERE name = 'action'")) ?? 0,
  );
  if (applied > issued) throw new ReplicaDamaged();
}
