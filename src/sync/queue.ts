// Writes this device makes while it may be offline: each changes the replica
// at once and is queued as the API call that makes it on the server, sent
// later through replaySyncActions. A rejected action is not undone here; the
// server marks the rows it touched, and catch-up brings them back.
import {API_BASE, ApiError, createApi, ok, type Api, type Schemas} from '@rabbit-ears/core';
import type {operations} from '@rabbit-ears/core/schema.gen';
import {ID, id, uuid, type Db, type Value} from './db';
import {APPLIED_TABLE, Changes, type Key, type Replica} from './replica';
import {REPLAY_VERSION} from './version';

/** SyncActionBatch's maxItems. */
export const BATCH_LIMIT = 100;
/** SyncAction's touched maxItems. */
export const TOUCHED_LIMIT = 5000;
/** The largest request body replaySyncActions takes, an `x-upload` operation's. */
export const BODY_LIMIT = 16 * 1024 * 1024;

/** Counts the queued changes, which every action but an error report is: a report writes no row. */
export const CHANGES_QUEUED =
  "SELECT count(*) AS n FROM queue.action WHERE operation_id <> 'reportClientErrors'";

const REPORT = 'reportClientErrors';

/** Every operation act queues: REPLAY_FINGERPRINT covers their requests. */
export const QUEUED_OPERATIONS = [
  'addPlaylistEntry',
  'clearAudience',
  'createPlaylist',
  'deleteFavorite',
  'deletePlaylist',
  'deletePlaylistProgress',
  'dismissWatchState',
  'putFavorite',
  'putPlaylistProgress',
  'putWatchState',
  'putWatchStates',
  'removePlaylistEntry',
  'replacePlaylist',
  'replacePlaylistEntry',
  'setAudience',
  'setProfilePreferences',
] as const satisfies readonly (keyof operations)[];

export type QueuedOperation = (typeof QUEUED_OPERATIONS)[number];

/** A create under a client id answered `conflict` met its own row: the server made it and lost the answer. */
const CREATES = new Set([
  'createPlaylist',
  'addPlaylistEntry',
  'addPlaylistEntries',
  'createCollection',
  'createStation',
]);

export type Flush =
  /** Every action sent was answered and no change is queued. */
  | {kind: 'done'}
  /** Changes remain, to send again on reconnect. */
  | {kind: 'offline'}
  /** The server replays no batch from this build; the queue is kept for a newer one. */
  | {kind: 'unsupported'}
  /** The server refused the device itself; the queue is kept. */
  | {kind: 'refused'; error: ApiError};

export class Unsendable extends Error {}

/** An action that cannot be queued needs the server now, and the queue before it is unsent. */
export class Unreachable extends Error {
  constructor() {
    super("Can't reach that server.");
  }
}

/** A replica row by its key parts in primary-key order: ids and text as strings, integers as numbers. */
export type Touched = Schemas['SyncTouched'];

/** What a generated call answers, which ok() unwraps. */
type Sent = {data?: unknown; error?: unknown; response: Response};

interface Recorded {
  method: string;
  path: string;
  body: string | null;
}

class Recording extends Error {
  constructor(readonly recorded: Recorded) {
    super('A recorded call is not sent.');
  }
}

/** The real client with a transport that keeps the request and sends nothing. */
const recorder = createApi({
  baseUrl: 'http://localhost' + API_BASE,
  fetch: async (req) => {
    const url = new URL(req.url);
    const body = await req.text();
    throw new Recording({
      method: req.method,
      path: url.pathname.slice(API_BASE.length) + url.search,
      body: body || null,
    });
  },
});

async function record(call: (api: Api) => Promise<unknown>): Promise<Recorded> {
  try {
    await call(recorder);
  } catch (e) {
    if (e instanceof Recording) {
      if (!['PUT', 'POST', 'DELETE'].includes(e.recorded.method))
        throw new Unsendable(e.recorded.method);
      return e.recorded;
    }
    throw e;
  }
  throw new Unsendable('no call made');
}

export interface QueueOptions {
  replica: Replica;
  api: Api;
  /** Hears each rejection the person should know of. */
  notice?: (operationId: string, code?: string) => void;
  /** Runs after a flush that removed actions, to start a catch-up. */
  afterFlush?: () => void;
  /** The wait between an action and the flush it schedules. */
  debounce?: () => Promise<void>;
  now?: () => number;
}

export class ActionQueue {
  private draining: Promise<Flush> | undefined;
  private pending = false;
  private asked = 0;
  private removed = false;
  private unsupported = false;
  private stopped = false;

  constructor(private o: QueueOptions) {}

  /**
   * Records the one call `call` makes, then in one write runs apply and
   * queues the call as operationId, acting as profileId, with touched, the
   * replica rows apply writes or deletes. Both get the action's instant in
   * Unix milliseconds. When apply throws nothing is queued. An action touching
   * more than TOUCHED_LIMIT rows cannot be queued: it is made on the server at
   * once, after what is queued, and apply is not run; a catch-up brings the
   * rows it wrote. While the queue cannot be sent it throws Unreachable and
   * nothing is made. replacing first drops the queued actions of the same
   * operation and path, which this one supersedes.
   */
  async act(
    operationId: QueuedOperation,
    profileId: string,
    touched: Touched[],
    call: (api: Api, atMs: number) => Promise<unknown>,
    apply: (db: Db, atMs: number) => Promise<unknown>,
    replacing = false,
  ): Promise<void> {
    const at = (this.o.now ?? Date.now)();
    const recorded = await record((api) => call(api, at));
    if (touched.some((t) => t.key.length < 1 || t.key.length > 3))
      throw new Unsendable('touched keys');
    if (touched.length > TOUCHED_LIMIT) {
      if ((await this.flush()).kind !== 'done') throw new Unreachable();
      await ok(call(this.o.api, at) as Promise<Sent>);
      this.o.afterFlush?.();
      return;
    }
    const keys: Value[][] = touched.map((t) => {
      const parts = t.key.map((p) => {
        if (typeof p === 'string' || (typeof p === 'number' && Number.isInteger(p))) return p;
        throw new Unsendable(`a key part ${JSON.stringify(p)}`);
      });
      return [t.table, ...parts, null, null].slice(0, 4);
    });
    const actionUuid = randomUuid();
    const changes = new Changes();
    for (const t of touched) changes.add(t.table, t.key as Key);
    await this.o.replica.write(async (db) => {
      await apply(db, at);
      if (replacing) {
        const same = 'operation_id = ? AND path = ?';
        await db.run(
          `DELETE FROM queue.action_touch WHERE action IN (SELECT seq FROM queue.action WHERE ${same})`,
          [operationId, recorded.path],
        );
        await db.run(`DELETE FROM queue.action WHERE ${same}`, [operationId, recorded.path]);
      }
      await db.run(
        'INSERT INTO queue.action(uuid, operation_id, method, path, body, profile_id, at) ' +
          `VALUES (?, ?, ?, ?, ?, ${ID}, ?)`,
        [actionUuid, operationId, recorded.method, recorded.path, recorded.body, id(profileId), at],
      );
      const [{seq}] = await db.all('SELECT last_insert_rowid() AS seq');
      await db.runEach(
        'INSERT INTO queue.action_touch(action, table_name, key1, key2, key3) VALUES (?, ?, ?, ?, ?)',
        keys.map((k) => [seq, ...k]),
      );
      await db.run(`CREATE TABLE IF NOT EXISTS main.${APPLIED_TABLE} (seq INTEGER NOT NULL)`);
      await db.run(`DELETE FROM main.${APPLIED_TABLE}`);
      await db.run(`INSERT INTO main.${APPLIED_TABLE} VALUES (?)`, [seq]);
      return [undefined, changes];
    });
    this.schedule();
  }

  /**
   * Sends the queue in order until it is empty or a batch goes unanswered. A
   * flush asked while one runs joins it, and that one goes on to send what was
   * queued before the second was asked.
   */
  flush(): Promise<Flush> {
    this.asked++;
    this.draining ??= this.drain().finally(() => (this.draining = undefined));
    return this.draining;
  }

  /** Ends every drain and scheduled flush for good. */
  stop() {
    this.stopped = true;
  }

  private schedule() {
    if (this.pending) return;
    this.pending = true;
    (this.o.debounce ?? (() => new Promise((r) => setTimeout(r, 1000))))().then(() => {
      this.pending = false;
      if (!this.stopped) this.flush().catch(() => {});
    });
  }

  private async drain(): Promise<Flush> {
    let served = 0;
    let outcome: Flush = {kind: 'done'};
    this.removed = false;
    while (outcome.kind === 'done' && served !== this.asked && !this.stopped) {
      served = this.asked;
      outcome = await this.sendAll();
    }
    if (outcome.kind === 'offline' || outcome.kind === 'unsupported') {
      const left = await this.o.replica.read((db) => db.all(CHANGES_QUEUED)).catch(() => undefined);
      if (left && Number(left[0].n) === 0) outcome = {kind: 'done'};
    }
    if (this.removed) this.o.afterFlush?.();
    return outcome;
  }

  /**
   * A batch refused whole, as invalid or as too large, is sent again one
   * action at a time, so only an action refused alone is dropped and none
   * blocks the queue for ever.
   */
  private async sendAll(): Promise<Flush> {
    let limit = BATCH_LIMIT;
    while (!this.unsupported && !this.stopped) {
      try {
        let batch = await this.o.replica.read((db) => readBatch(db, limit));
        while (batch.length > 1 && oversized(batch))
          batch = batch.slice(0, batch.length - Math.floor(batch.length / 2));
        const first = batch[0];
        if (!first) return {kind: 'done'};
        let results: Schemas['SyncActionResult'][];
        try {
          results = (
            await ok(
              this.o.api.POST('/sync/actions', {
                body: {apiVersion: REPLAY_VERSION, actions: batch},
              }),
            )
          ).results;
        } catch (e) {
          if (!(e instanceof ApiError) || ![400, 413].includes(e.status)) throw e;
          if (batch.length > 1) {
            limit = 1;
            continue;
          }
          await this.remove([first.seq]);
          this.removed = true;
          this.tell(first.operationId, e.code);
          continue;
        }
        if (results.some((r) => r.code === 'unsupported_version')) {
          this.unsupported = true;
          break;
        }
        const sent = new Map(batch.map((a) => [a.id.toLowerCase(), a]));
        const answered = results.flatMap((r) => {
          const a = sent.get(r.id.toLowerCase());
          return a ? [{action: a, result: r}] : [];
        });
        await this.remove(answered.map((x) => x.action.seq));
        this.removed ||= answered.length > 0;
        for (const {action, result} of answered)
          if (result.result === 'rejected') this.tell(action.operationId, result.code);
        // The server stopped at its first failure; a report it stopped at is dropped so no change waits behind it.
        if (answered.length < batch.length) {
          if (batch[answered.length].operationId !== REPORT) return {kind: 'offline'};
          await this.remove([batch[answered.length].seq]);
        }
      } catch (e) {
        // Only the server's own code refuses the device; a proxy's 401 is no answer.
        if (e instanceof ApiError && e.code === 'unauthorized') return {kind: 'refused', error: e};
        return {kind: 'offline'};
      }
    }
    return {kind: this.unsupported ? 'unsupported' : 'offline'};
  }

  private tell(operationId: string, code?: string) {
    if (operationId === REPORT || (code === 'conflict' && CREATES.has(operationId))) return;
    this.o.notice?.(operationId, code);
  }

  private async remove(seqs: number[]) {
    if (!seqs.length) return;
    const list = seqs.map(() => '?').join(', ');
    await this.o.replica.write(async (db) => {
      await db.run(`DELETE FROM queue.action_touch WHERE action IN (${list})`, seqs);
      await db.run(`DELETE FROM queue.action WHERE seq IN (${list})`, seqs);
      return [undefined, new Changes()];
    });
  }
}

const oversized = (batch: Schemas['SyncAction'][]) =>
  JSON.stringify({apiVersion: REPLAY_VERSION, actions: batch}).length > BODY_LIMIT;

async function readBatch(db: Db, limit: number): Promise<Schemas['SyncAction'][]> {
  const rows = await db.all(
    `SELECT seq, uuid, operation_id, method, path, body, ${uuid('profile_id')} AS profile, at ` +
      'FROM queue.action ORDER BY seq LIMIT ?',
    [limit],
  );
  if (!rows.length) return [];
  const touched = new Map<number, Touched[]>();
  const parts = await db.all(
    'SELECT action, table_name, key1, key2, key3 FROM queue.action_touch ' +
      `WHERE action IN (${rows.map(() => '?').join(', ')}) ORDER BY rowid`,
    rows.map((r) => r.seq),
  );
  for (const p of parts) {
    const key = [p.key1, p.key2, p.key3].filter((k) => k !== null);
    const list = touched.get(Number(p.action)) ?? [];
    list.push({table: String(p.table_name), key});
    touched.set(Number(p.action), list);
  }
  return rows.map((r) => ({
    id: String(r.uuid),
    seq: Number(r.seq),
    operationId: String(r.operation_id),
    method: r.method as Schemas['SyncAction']['method'],
    path: String(r.path),
    actingProfileId: String(r.profile),
    at: new Date(Number(r.at)).toISOString(),
    touched: touched.get(Number(r.seq)) ?? [],
    ...(r.body !== null && {body: JSON.parse(String(r.body))}),
  }));
}

function randomUuid(): string {
  const hex = (n: number) =>
    Array.from({length: n}, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const variant = '89ab'[Math.floor(Math.random() * 4)];
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}
