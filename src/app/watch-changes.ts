// What a screen does when the active profile's watch states or progress
// change: nothing, unless a change names something it shows (item scope) or its
// order, membership or counts derive from watch state across many items
// (aggregate: read at most once a minute). The replica reports only the active
// profile's changes.
import {uuid} from '../sync/db';
import type {Group, Replica, Scope} from '../sync/replica';

export const AGGREGATE_MS = 60_000;
const BURST_MS = 300;

export interface Clock {
  now: () => number;
  /** Runs fn after ms; the returned function cancels it. */
  wait: (ms: number, fn: () => void) => () => void;
}

const real: Clock = {
  now: Date.now,
  wait: (ms, fn) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

/**
 * Open while a screen is shown. What is run through it while closed waits
 * until it opens, then runs once however often it was asked.
 */
export class Gate {
  private waiting = new Set<() => void>();

  constructor(public open = true) {}

  /** fn now while open, else once it opens. */
  run(fn: () => void) {
    if (this.open) fn();
    else this.waiting.add(fn);
  }

  /** Forgets fn if it waits. */
  drop(fn: () => void) {
    this.waiting.delete(fn);
  }

  set(open: boolean) {
    this.open = open;
    if (!open) return;
    const due = [...this.waiting];
    this.waiting.clear();
    due.forEach((fn) => fn());
  }
}

/** clock, whose waits that end while gate is closed run when it opens. */
export function gated(gate: Gate, clock: Clock = real): Clock {
  return {
    now: clock.now,
    wait: (ms, fn) => {
      const cancel = clock.wait(ms, () => gate.run(fn));
      return () => {
        cancel();
        gate.drop(fn);
      };
    },
  };
}

/**
 * The ids a change to a group's rows names: the items of watch states, the
 * playlists and collections of progress. undefined for every row; [] when the
 * change is to neither group.
 */
export function watchIds(group: Group, scope: Scope): string[] | undefined {
  if (group !== 'watched' && group !== 'progress') return [];
  if (scope === 'all') return undefined;
  return Object.values(scope.rows)
    .flat()
    .map((key) => String(key[1]));
}

/** Per replica, the ids last asked and what they reach, until the replica next changes. */
const reached = new WeakMap<Replica, {key?: string; reach?: Promise<string[]>}>();

/**
 * ids with the parents and grandparents of those that have them: an episode's
 * season and show. Read once for every caller that asks for the same ids
 * between two changes of the replica, as every screen settling on one burst does.
 */
export function withAncestors(replica: Replica, ids: string[]): Promise<string[]> {
  let last = reached.get(replica);
  if (!last) {
    const fresh: {key?: string} = {};
    replica.subscribe(() => (fresh.key = undefined));
    reached.set(replica, (last = fresh));
  }
  const key = JSON.stringify([...ids].sort());
  if (last.key !== key || !last.reach) {
    last.key = key;
    last.reach = readAncestors(replica, ids);
  }
  return last.reach;
}

async function readAncestors(replica: Replica, ids: string[]): Promise<string[]> {
  if (!ids.length) return ids;
  const rows = await replica.read((db) =>
    db.all(
      `SELECT ${uuid('i.parent_id')} AS parent, ${uuid('p.parent_id')} AS grand FROM item i ` +
        `LEFT JOIN item p ON p.id = i.parent_id ` +
        `WHERE i.id IN (SELECT unhex(value, '-') FROM json_each(?))`,
      [JSON.stringify(ids)],
    ),
  );
  return [...new Set([...ids, ...rows.flatMap((r) => [r.parent, r.grand]).filter(isText)])];
}

const isText = (v: unknown): v is string => typeof v === 'string';

/** Runs read at most once per AGGREGATE_MS, and only after a change was noted since it last ran. */
export class Aggregate {
  /** When it last read, or began. */
  last: number;
  private noted = false;
  private cancel: (() => void) | undefined;

  /** A screen reads when it begins, so the first minute counts from now. */
  constructor(private read: () => void, private clock: Clock = real, private every = AGGREGATE_MS) {
    this.last = clock.now();
  }

  note() {
    this.noted = true;
    if (this.cancel) return;
    const wait = Math.max(0, this.last + this.every - this.clock.now());
    this.cancel = this.clock.wait(wait, () => {
      this.cancel = undefined;
      this.noted = false;
      this.last = this.clock.now();
      this.read();
    });
  }

  stop() {
    this.cancel?.();
    this.cancel = undefined;
  }
}

export interface WatchHandlers {
  /** Whether the screen shows id; with `item`, what a change must name for the screen to act at once. */
  shows?: (id: string) => boolean;
  /** Called once a burst of changes, with the ids changed, that name something shown; undefined for every row. */
  item?: (ids: string[] | undefined) => void;
  /**
   * Called, at most once a minute, for a change that `item` does not take, or for any when there
   * is no `item`. When it is `item` too, its call after a burst began stands for the burst's.
   */
  aggregate?: () => void;
}

/** Hears the replica's watch and progress changes as handlers say; returns the way to stop. */
export function onWatch(replica: Replica, h: WatchHandlers, clock: Clock = real): () => void {
  const aggregate = h.aggregate && new Aggregate(h.aggregate, clock);
  let ids: Set<string> | undefined = new Set();
  let cancel: (() => void) | undefined;
  let heard = 0;
  let stopped = false;
  const settle = async () => {
    cancel = undefined;
    const since = heard;
    const changed = ids && [...ids];
    ids = new Set();
    let hit = changed === undefined || !h.shows;
    if (changed && h.shows) {
      const reach = await withAncestors(replica, changed).catch(() => changed);
      if (stopped) return;
      hit = reach.some(h.shows);
    }
    if (!h.item || !hit) aggregate?.note();
    else if (h.item !== h.aggregate || aggregate!.last <= since) h.item(changed);
  };
  const off = replica.subscribe((group, scope) => {
    const named = watchIds(group, scope);
    if (named?.length === 0) return;
    if (!h.item) return aggregate?.note();
    if (named === undefined) ids = undefined;
    else named.forEach((id) => ids?.add(id));
    if (cancel) return;
    heard = clock.now();
    cancel = clock.wait(BURST_MS, settle);
  });
  return () => {
    stopped = true;
    off();
    cancel?.();
    aggregate?.stop();
  };
}
