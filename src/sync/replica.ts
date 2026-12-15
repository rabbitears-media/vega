// This device's copy of what the server lets its household see: a SQLite file
// the server builds and sends whole, replaced whole by the next snapshot. The
// actions not yet sent live in a file apart, attached as `queue`, so they
// outlive each replacement.
//
// One connection serves every read and write, one at a time: a body that
// reads or writes the replica again from inside read or write never runs.
//
// Sync keeps each table of PEOPLE under a private name. The connection reads
// it through a temp view of its public name that shows the active profile
// only the people account_visible lets it see.
import {Db, Folder, ID, quote, scalar} from './db';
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
    'item_genre',
    'genre',
    'person',
    'credit',
    'item_keyword',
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

/**
 * What each people table, and each server view of people, shows the active
 * profile: the rows `rows` holds of, with each id of `blank` null, and each of
 * `unseen` UNSEEN, when it names someone the profile may not see.
 */
interface Shown {
  rows?: string;
  blank?: string[];
  unseen?: string[];
}

const seen = (...columns: string[]) =>
  columns.map((c) => `"${c}" IN (SELECT id FROM temp.seen_account)`).join(' AND ');

const EDITORS = ['created_by', 'modified_by'];

export const PEOPLE: Record<string, Shown> = {
  account: {rows: seen('id'), blank: EDITORS},
  account_card: {rows: seen('id')},
  account_visible: {rows: 'profile_id IN (SELECT id FROM temp.active_profile)'},
  adult_link: {rows: seen('a_id', 'b_id')},
  friend_card: {rows: seen('id')},
  friend_request: {rows: seen('from_id')},
  friend_request_decline: {rows: seen('account_id')},
  friend_request_in: {rows: seen('to_id', 'from_id')},
  friendship: {rows: seen('a_id', 'b_id')},
  household: {rows: 'id IN (SELECT id FROM temp.seen_household)', blank: ['adult_id', ...EDITORS]},
  household_member: {rows: seen('account_id')},
  membership: {rows: seen('account_id')},
  occasion: {blank: EDITORS},
  playlist: {blank: ['owner_id', ...EDITORS], unseen: ['account_id']},
  playlist_entry: {blank: EDITORS},
  playlist_reach: {rows: seen('account_id')},
  playlist_share: {rows: seen('account_id')},
  profile_offer: {rows: seen('profile_id'), blank: ['from_id', 'to_id', ...EDITORS]},
  profile_offer_decline: {rows: seen('account_id')},
  profile_offer_in: {rows: seen('to_id', 'profile_id', 'from_id')},
  station: {blank: ['owner_id', ...EDITORS], unseen: ['account_id']},
};

/** The server's views of PEOPLE, which stay as they are under the views over them. */
const SERVER_VIEWS = new Set(['membership', 'playlist_reach']);

/** The id schema 1 puts where a never-NULL owner is one the household may not see. */
const UNSEEN = "x'00000000000070008000000000000000'";

/** The name sync keeps the table it calls table under. */
export const stored = (table: string) =>
  table in PEOPLE && !SERVER_VIEWS.has(table) ? `private_${table}` : table;

/** The tables and views SHIPPED_SCHEMA names, each with its columns. */
export const shipped: Map<string, string[]> = new Map(
  SHIPPED_SCHEMA.trim()
    .split('\n')
    .map((line) => line.trim().split(' '))
    .map(([name, ...columns]) => [name, columns]),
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
  private shownTo: string | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(group: Group, scope: Scope) => void>();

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

  /** A file name to download a snapshot into; one left behind is deleted at the next open. */
  partName() {
    return `${randomId()}.part`;
  }

  /**
   * Opens the replica `current` names. Every other file but the queue is
   * deleted, and so is a replica that is missing, unreadable or fails its
   * check, leaving the store empty until a snapshot.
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
      if (opened) this.emitAll();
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
      let holds = true;
      try {
        for (const [name, columns] of shipped) {
          const held = new Set(
            (await db.all("SELECT name FROM pragma_table_info(?, 'main')", [stored(name)])).map(
              (r) => r.name,
            ),
          );
          if (!columns.every((c) => held.has(c))) holds = false;
        }
      } catch {
        holds = false;
      }
      if (holds) return false;
      const old = this.name;
      await this.install(undefined, undefined);
      if (old) await this.removeWhere((f) => f.startsWith(old));
      await this.folder.remove(POINTER);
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
          const version = await check(file);
          await file.run('BEGIN IMMEDIATE');
          await file.run('CREATE TABLE sync_state (version INTEGER NOT NULL, cursor TEXT)');
          await file.run('INSERT INTO sync_state VALUES (?, NULL)', [version]);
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
          .filter((k) => !OWN.has(table) || (this.shown !== undefined && k[0] === this.shown));
        if (keys.length) rows[table] = keys;
      }
      if (Object.keys(rows).length) this.listeners.forEach((l) => l(group, {rows}));
    }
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
    await db.run('DELETE FROM temp.active_profile');
    if (profile) await db.run(`INSERT INTO temp.active_profile VALUES (${ID})`, [profile]);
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

  /** The connection to the replica file name, with the queue attached and the people views laid. */
  private async store(name: string): Promise<Db> {
    const db = await this.folder.open(name);
    try {
      // The projection leaves out rows that the rows it carries point at.
      await db.run('PRAGMA foreign_keys = OFF');
      await db.run(`PRAGMA busy_timeout = ${BUSY_MS}`);
      await db.all('PRAGMA journal_mode = WAL');
      // A literal, not a binding: the device's driver is only known to take one here.
      await db.run(`ATTACH DATABASE '${this.folder.path(QUEUE).replace(/'/g, "''")}' AS queue`);
      await db.run('BEGIN IMMEDIATE');
      await hide(db);
      await db.run('COMMIT');
      for (const statement of await peopleViews(db)) await db.run(statement);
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

async function tableNames(db: Db, types: string): Promise<Set<string>> {
  const rows = await db.all(`SELECT name FROM main.sqlite_schema WHERE type IN (${types})`);
  return new Set(rows.map((r) => String(r.name)));
}

/** Renames each people table a replica keeps under its public name. */
async function hide(db: Db) {
  const tables = await tableNames(db, "'table'");
  for (const table of Object.keys(PEOPLE)) {
    if (SERVER_VIEWS.has(table)) continue;
    if (tables.has(table) && !tables.has(stored(table)))
      await db.run(`ALTER TABLE main.${quote(table)} RENAME TO ${quote(stored(table))}`);
  }
}

/**
 * The statements that lay the people views over the private tables, then the
 * triggers that pass writes to them through. A people table the replica lacks
 * is passed over; the profile's own id is always seen, and with no profile
 * only the household's own profiles are.
 */
async function peopleViews(db: Db): Promise<string[]> {
  const held = await tableNames(db, "'table', 'view'");
  const union = (parts: (string | false)[]) => parts.filter(Boolean).join(' UNION ');
  const out = [
    'CREATE TEMP TABLE active_profile (id BLOB)',
    'CREATE TEMP VIEW seen_account AS ' +
      union([
        'SELECT id FROM temp.active_profile',
        held.has('private_account_visible') &&
          'SELECT v.account_id FROM main.private_account_visible v ' +
            'JOIN temp.active_profile p ON v.profile_id = p.id',
        held.has('private_account') &&
          'SELECT id FROM main.private_account WHERE NOT EXISTS (SELECT 1 FROM temp.active_profile)',
      ]),
    'CREATE TEMP VIEW seen_household AS ' +
      union([
        'SELECT household_id AS id FROM main.replica_meta',
        held.has('membership') &&
          'SELECT m.household_id FROM main.membership m JOIN temp.seen_account s ON s.id = m.account_id',
        held.has('private_account_card') &&
          'SELECT c.household_id FROM main.private_account_card c ' +
            'JOIN temp.seen_account s ON s.id = c.id',
      ]),
  ];
  const triggers: string[] = [];
  for (const [name, shown] of Object.entries(PEOPLE)) {
    const source = stored(name);
    if (!held.has(source)) continue;
    const columns = (
      await db.all("SELECT name, pk FROM pragma_table_info(?, 'main')", [source])
    ).map((r) => ({name: String(r.name), pk: Number(r.pk)}));
    const select = columns
      .map(({name: c}) => {
        const q = quote(c);
        if (shown.blank?.includes(c)) return `CASE WHEN ${seen(c)} THEN ${q} END AS ${q}`;
        if (shown.unseen?.includes(c))
          return `CASE WHEN ${seen(c)} THEN ${q} ELSE ${UNSEEN} END AS ${q}`;
        return q;
      })
      .join(', ');
    out.push(
      `CREATE TEMP VIEW ${quote(name)} AS SELECT ${select} FROM main.${quote(source)}` +
        (shown.rows ? ` WHERE ${shown.rows}` : ''),
    );
    if (source === name) continue;
    // A blanked id the write leaves as it read keeps the id behind it.
    const all = columns.map((c) => quote(c.name));
    const match = columns
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => `${quote(c.name)} = OLD.${quote(c.name)}`)
      .join(' AND ');
    const on = (event: string) => `INSTEAD OF ${event} ON ${quote(name)} BEGIN`;
    triggers.push(
      `CREATE TEMP TRIGGER "${name}_insert" ${on('INSERT')} ` +
        `INSERT INTO ${quote(source)} (${all.join(', ')}) ` +
        `VALUES (${all.map((c) => `NEW.${c}`).join(', ')}); END`,
      `CREATE TEMP TRIGGER "${name}_update" ${on('UPDATE')} ` +
        `UPDATE ${quote(source)} SET ` +
        all
          .map((c) => `${c} = CASE WHEN NEW.${c} IS OLD.${c} THEN ${c} ELSE NEW.${c} END`)
          .join(', ') +
        ` WHERE ${match}; END`,
      `CREATE TEMP TRIGGER "${name}_delete" ${on('DELETE')} ` +
        `DELETE FROM ${quote(source)} WHERE ${match}; END`,
    );
  }
  return [...out, ...triggers];
}

/** The replica's version, when it is sound and in a schema this build reads. */
async function check(db: Db): Promise<number> {
  const sound = (await scalar(db, 'PRAGMA main.quick_check')) === 'ok';
  const [meta] = await db.all(
    "SELECT schema, version FROM main.replica_meta WHERE typeof(schema) = 'integer' " +
      "AND typeof(version) = 'integer' AND typeof(household_id) = 'blob'",
  );
  if (!sound || !meta) throw new ReplicaDamaged();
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
