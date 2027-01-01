// Keeps the replica at the server's version. Every trigger, from a cold
// start, a return to the foreground, a reconnection or the doorbell, runs the
// one catchUp: it sends the queue, then reads the server's changes as diff
// pages, or takes a whole snapshot when there is no replica or the server
// asks for one.
import {ApiError, ok, type Api, type Schemas} from '@rabbit-ears/core';
import {isId, quote, type Db, type Value} from './db';
import {stored} from './people';
import {CHANGES_QUEUED} from './queue';
import {Changes, SCHEMAS, type Replica, type Written} from './replica';
import {precedes, REPLAY_VERSION} from './version';

/** A page that names what the replica lacks, or keys of another shape. */
class SyncFailure extends Error {}

/** The longest wait between two tries of a failing catch-up. */
const LONGEST_WAIT = 30_000;
const FIRST_WAIT = 1_000;
/**
 * The longest a doorbell is waited on: the server answers within 25 s, so one
 * unanswered by then was lost, as to a sleep or a network drop.
 */
const DOORBELL_LIMIT = 35_000;

/** The replica's kept value of when a pass with the server at base last caught up, in Unix milliseconds. */
export const lastSyncKey = (base: string) => `last-sync:${base}`;

interface EngineOptions {
  replica: Replica;
  api: Api;
  /** The server's origin. */
  base: string;
  /** Downloads the snapshot in schema into the replica's folder as the file name. */
  snapshot(schema: number, name: string): Promise<void>;
  /** Sends the action queue; throws when it leaves a change unsent the server would replay. */
  flush(): Promise<void>;
  /** The server no longer knows the device. */
  signOut(): Promise<void>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
}

interface Held {
  schema: number;
  version?: number;
  cursor?: string;
}

export class SyncEngine {
  /**
   * The server does not sync with this build: its ranges leave out the
   * replica's schema, or begin after REPLAY_VERSION, the version its batches claim. The replica stays
   * readable; nothing is sent or read again by this engine.
   */
  unsupported = false;
  ranges: Schemas['SyncRanges'] | undefined;

  private pass: Promise<void> | undefined;
  private stopped = false;
  private suspended = false;
  private abort = new AbortController();
  /** The doorbell's poll in flight. */
  private polling: AbortController | undefined;
  private wakers = new Set<() => void>();

  constructor(private o: EngineOptions) {}

  /**
   * The server's newest API, as its ranges last said, is older than
   * REPLAY_VERSION: it refuses the queue, and is the one to update.
   */
  get serverOlder(): boolean {
    return !!this.ranges && precedes(this.ranges.apiMax, REPLAY_VERSION);
  }

  /** One pass: flush, then pull until caught up. Calls made while a pass runs wait for that pass. */
  catchUp(): Promise<void> {
    this.pass ??= this.run().finally(() => (this.pass = undefined));
    return this.pass;
  }

  /** Replaces the replica with a new snapshot and forgets the last sync; the queue is kept. */
  async reset() {
    if (!this.o.replica.isEmpty)
      await this.o.replica.write(async (db) => {
        await db.run('DELETE FROM sync_state');
        await db.run('DELETE FROM queue.meta WHERE key = ?', [lastSyncKey(this.o.base)]);
        return [undefined, new Changes()];
      });
    await this.catchUp();
  }

  /** Ends every pass and wait for good; a long poll in flight is abandoned. */
  stop() {
    this.stopped = true;
    this.abort.abort();
    this.wake();
  }

  /** Ends a failure's wait at once, as when the network returns. */
  wake() {
    this.wakers.forEach((w) => w());
  }

  /** The app went to the background: the doorbell's poll ends, and none is waited on until resume. */
  suspend() {
    this.suspended = true;
    this.polling?.abort();
  }

  /** Back in the foreground: a follow catches up once, then waits on the doorbell again. */
  resume() {
    this.suspended = false;
    this.wake();
  }

  /**
   * Catches up, then again on each ring of the server's doorbell, until
   * stopped or unsupported. Only the server's own unauthorized, in its error
   * format, stops it, signing the device out. Any other failure, a refusal or
   * a proxy's 401 among them, is tried again after a wait that doubles up to LONGEST_WAIT,
   * cut short by wake; `device_locked` comes of a pass begun at Who's
   * watching until a profile is picked. Suspended, it waits for resume.
   */
  async follow(): Promise<void> {
    let wait = FIRST_WAIT;
    while (!this.stopped) {
      try {
        await this.foreground();
        await this.catchUp();
        if (this.unsupported) return;
        wait = FIRST_WAIT;
        let rang = false;
        while (!this.stopped && !this.suspended && !rang) rang = await this.rang();
      } catch (e) {
        if (this.stopped) return;
        if (e instanceof ApiError && e.code === 'unauthorized') {
          await this.o.signOut();
          return;
        }
        await this.pause(wait);
        wait = Math.min(wait * 2, LONGEST_WAIT);
      }
    }
  }

  private async run() {
    while (!this.unsupported && !this.stopped) {
      await this.o.flush();
      if (await this.pull()) {
        if (!this.unsupported)
          await this.o.replica.keep(lastSyncKey(this.o.base), String((this.o.now ?? Date.now)()));
        return;
      }
    }
  }

  /** True once caught up or unsupported; false when a page met unsent changes. */
  private async pull(): Promise<boolean> {
    for (;;) {
      const held = await this.held();
      const page = await ok(
        this.o.api.GET('/sync/changes', {
          params: {
            query: {
              schema: held.schema,
              ...(held.version !== undefined && {afterVersion: held.version}),
              ...(held.cursor !== undefined && {after: held.cursor}),
            },
          },
          signal: this.abort.signal,
        }),
      );
      this.ranges = page.ranges;
      if (page.mode === 'unsupported' || !supports(page.ranges, held.schema)) {
        this.unsupported = true;
        return true;
      }
      if (page.mode === 'snapshot') {
        await this.adopt(held.schema);
        continue;
      }
      if (page.version === undefined) throw new SyncFailure('a diff without a version');
      const version = page.version;
      if (!(await this.o.replica.write((db) => apply(page, version, db)))) return false;
      if (page.cursor === undefined) return true;
    }
  }

  /** The schema to ask in, and the version and cursor the replica holds; none once reset or without a replica. */
  private async held(): Promise<Held> {
    const newest = SCHEMAS[SCHEMAS.length - 1];
    if (this.o.replica.isEmpty) return {schema: newest};
    return this.o.replica.read(async (db) => {
      const [meta] = await db.all('SELECT schema FROM replica_meta');
      const [state] = await db.all('SELECT version, cursor FROM sync_state');
      return {
        schema: meta ? Number(meta.schema) : newest,
        version: state ? Number(state.version) : undefined,
        cursor: typeof state?.cursor === 'string' ? state.cursor : undefined,
      };
    });
  }

  /** Whether the doorbell rang; not when it went unanswered for DOORBELL_LIMIT or was let go. */
  private async rang(): Promise<boolean> {
    const poll = new AbortController();
    this.polling = poll;
    const abort = () => poll.abort();
    this.abort.signal.addEventListener('abort', abort);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const {version} = await this.held();
      if (version === undefined) return true;
      return await Promise.race([
        ok(
          this.o.api.GET('/sync/version', {
            params: {query: {afterVersion: version}},
            signal: poll.signal,
          }),
        ).then((bell) => bell.changed),
        new Promise<boolean>((resolve) => {
          poll.signal.addEventListener('abort', () => resolve(false));
          timer = setTimeout(() => poll.abort(), DOORBELL_LIMIT);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      this.polling = undefined;
      this.abort.signal.removeEventListener('abort', abort);
    }
  }

  /** Resolves in the foreground, or once stopped. */
  private foreground(): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        if (this.suspended && !this.stopped) return;
        this.wakers.delete(done);
        resolve();
      };
      this.wakers.add(done);
      done();
    });
  }

  private async adopt(schema: number) {
    const part = this.o.replica.partName();
    await this.o.snapshot(schema, part);
    if (this.stopped) {
      await this.o.replica.folder.remove(part);
      return;
    }
    await this.o.replica.adopt(part);
  }

  private pause(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const local = new AbortController();
      const done = () => {
        this.wakers.delete(done);
        local.abort();
        resolve();
      };
      this.wakers.add(done);
      (this.o.sleep ?? sleep)(ms, local.signal).then(done, done);
    });
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

/**
 * A server older than this build still serves its replica, which reads with
 * what replica.ts makes up for, though it replays none of this build's actions.
 */
function supports(ranges: Schemas['SyncRanges'], schema: number): boolean {
  return (
    ranges.schemaMin <= schema &&
    schema <= ranges.schemaMax &&
    !precedes(REPLAY_VERSION, ranges.apiMin)
  );
}

interface Shape {
  types: Map<string, string>;
  key: string[];
}

/** Each connection's shapes by table: a snapshot or a reopen brings a new connection, whose tables may differ. */
const shapes = new WeakMap<Db, Map<string, Shape>>();

/**
 * A synced table's columns with their declared types, and its primary key in
 * key order. Views, the queue's tables and the replica's bookkeeping have no
 * key, so a page cannot write them.
 */
async function shape(table: string, db: Db): Promise<Shape> {
  const known = shapes.get(db) ?? new Map<string, Shape>();
  shapes.set(db, known);
  const held = known.get(table);
  if (held) return held;
  const rows = await db.all("SELECT name, pk, type FROM pragma_table_info(?, 'main')", [table]);
  const key = rows
    .filter((r) => Number(r.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((r) => String(r.name));
  if (!key.length) throw new SyncFailure(`table ${table}`);
  const read = {types: new Map(rows.map((r) => [String(r.name), String(r.type)])), key};
  known.set(table, read);
  return read;
}

/**
 * Every BLOB column holds an id, which arrives as its string and is stored as
 * its 16 bytes: a text id there would match no join. Otherwise an integer, a
 * real, text or null; a boolean or a nested value is refused.
 */
function value(cell: unknown, declared: string): Value {
  if (cell === null) return null;
  if (declared.toUpperCase() === 'BLOB') {
    if (!isId(cell)) throw new SyncFailure(`an id ${String(cell)}`);
    return cell;
  }
  if (typeof cell === 'string' || typeof cell === 'number') return cell;
  throw new SyncFailure('a cell that is not a scalar');
}

const placeholder = (declared: string) =>
  declared.toUpperCase() === 'BLOB' ? "unhex(?, '-')" : '?';

/**
 * Applies a diff page whole with the sync state it leads to, or nothing:
 * false, writing nothing, while changes wait in the queue, whose writes the
 * page would overwrite. The rows it reports are those it changed: a row equal
 * to the one held is left as it is and is no change.
 */
async function apply(
  page: Schemas['SyncChanges'],
  version: number,
  db: Db,
): Promise<Written<boolean>> {
  const changes = new Changes();
  const [queued] = await db.all(CHANGES_QUEUED);
  if (Number(Object.values(queued)[0]) > 0) return [false, changes];
  for (const table of page.tables ?? []) {
    const name = stored(table.name);
    const {types, key} = await shape(name, db);
    if (!table.columns.every((c) => types.has(c)) || !key.every((k) => table.columns.includes(k)))
      throw new SyncFailure(`columns ${table.columns} of ${table.name}`);
    const declared = table.columns.map((c) => types.get(c)!);
    const rest = table.columns.filter((c) => !key.includes(c));
    const update = rest.length
      ? 'UPDATE SET ' +
        rest.map((c) => `${quote(c)} = excluded.${quote(c)}`).join(', ') +
        ' WHERE ' +
        rest.map((c) => `${quote(c)} IS NOT excluded.${quote(c)}`).join(' OR ')
      : 'NOTHING';
    const rows = table.rows.map((row) => {
      if (row.length !== table.columns.length) throw new SyncFailure(`a row of ${table.name}`);
      return row.map((cell, i) => value(cell, declared[i]));
    });
    const changed = await db.runEach(
      `INSERT INTO ${quote(name)} (${table.columns.map(quote).join(', ')}) ` +
        `VALUES (${declared.map(placeholder).join(', ')}) ` +
        `ON CONFLICT (${key.map(quote).join(', ')}) DO ${update}`,
      rows,
    );
    const at = key.map((k) => table.columns.indexOf(k));
    rows.forEach((row, i) => {
      if (changed[i] > 0)
        changes.add(
          table.name,
          at.map((j) => row[j] as string | number),
        );
    });
  }
  for (const tombstones of page.tombstones ?? []) {
    const name = stored(tombstones.table);
    const {types, key} = await shape(name, db);
    const declared = key.map((k) => types.get(k)!);
    const keys = tombstones.keys.map((parts) => {
      if (parts.length !== key.length) throw new SyncFailure(`a key of ${tombstones.table}`);
      return parts.map((cell, i) => value(cell, declared[i]));
    });
    const removed = await db.runEach(
      `DELETE FROM ${quote(name)} WHERE ` +
        key.map((k, i) => `${quote(k)} = ${placeholder(declared[i])}`).join(' AND '),
      keys,
    );
    keys.forEach((parts, i) => {
      if (removed[i] > 0) changes.add(tombstones.table, parts as (string | number)[]);
    });
  }
  await db.run('UPDATE sync_state SET version = ?, cursor = ?', [version, page.cursor ?? null]);
  return [true, changes];
}
