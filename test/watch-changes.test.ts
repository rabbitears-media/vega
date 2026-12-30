import {Aggregate, Gate, gated, onWatch, watchIds, type Clock} from '../src/app/watch-changes';
import {Changes} from '../src/sync/replica';
import {Fixture, poke, uid} from './support/fixture';
import {world} from './detail-world';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

/** A clock that moves only when told. */
function clock() {
  let at = 0;
  const waits: {at: number; fn: () => void; live: boolean}[] = [];
  const c: Clock & {advance(ms: number): void} = {
    now: () => at,
    wait: (ms, fn) => {
      const w = {at: at + ms, fn, live: true};
      waits.push(w);
      return () => (w.live = false);
    },
    advance(ms) {
      const to = at + ms;
      for (;;) {
        const next = waits.filter((w) => w.live && w.at <= to).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        next.live = false;
        at = next.at;
        next.fn();
      }
      at = to;
    },
  };
  return c;
}

const settle = () => new Promise((r) => setTimeout(r, 20));

test('watchIds names the items of watch states and the containers of progress', () => {
  const rows = {watch_state: [[uid(1), uid(2)]], playlist_progress: [[uid(1), uid(3)]]};
  expect(watchIds('watched', {rows})).toEqual([uid(2), uid(3)]);
  expect(watchIds('progress', 'all')).toBeUndefined();
  expect(watchIds('library', {rows})).toEqual([]);
});

test('an aggregate reads at most once a minute, and only after a change', () => {
  const c = clock();
  const reads: number[] = [];
  const a = new Aggregate(() => reads.push(c.now()), c);
  c.advance(300_000);
  expect(reads).toEqual([]);
  a.note();
  c.advance(0);
  expect(reads).toEqual([300_000]);
  c.advance(1000);
  a.note();
  a.note();
  c.advance(58_000);
  expect(reads).toEqual([300_000]);
  c.advance(1000);
  expect(reads).toEqual([300_000, 360_000]);
  c.advance(120_000);
  expect(reads).toHaveLength(2);
});

test('the first minute of an aggregate counts from the screen’s own read', () => {
  const c = clock();
  const reads: number[] = [];
  const a = new Aggregate(() => reads.push(c.now()), c);
  c.advance(10_000);
  a.note();
  c.advance(49_999);
  expect(reads).toEqual([]);
  c.advance(1);
  expect(reads).toEqual([60_000]);
});

test('a screen acts at once on what it shows, and an aggregate hears the rest', async () => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const c = clock();
  const items: (string[] | undefined)[] = [];
  let aggregated = 0;
  const off = onWatch(
    replica,
    {shows: (id) => id === uid(20), item: (ids) => items.push(ids), aggregate: () => aggregated++},
    c,
  );
  const report = (...keys: string[][]) =>
    replica.write(async () => {
      const changes = new Changes();
      keys.forEach((k) => changes.add('watch_state', k));
      return [undefined, changes];
    });
  // Another profile's change is never heard.
  await report([uid(2), uid(11)]);
  c.advance(1000);
  await settle();
  expect(items).toEqual([]);
  // An episode reaches the show it belongs to; a burst is one call.
  await report([uid(1), uid(22)]);
  await report([uid(1), uid(23)]);
  c.advance(300);
  await settle();
  expect(items).toEqual([[uid(22), uid(23)]]);
  // A movie nothing shows is the aggregate's, which waits out its minute.
  await report([uid(1), uid(11)]);
  c.advance(300);
  await settle();
  expect(items).toHaveLength(1);
  expect(aggregated).toBe(0);
  c.advance(60_000);
  expect(aggregated).toBe(1);
  // Everything is shown.
  replica.profile = uid(3);
  c.advance(300);
  await settle();
  expect(items.at(-1)).toBeUndefined();
  expect(items).toHaveLength(2);
  off();
});

test('a screen stopped while a burst settles neither acts nor waits to read', async () => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const c = clock();
  const calls: string[] = [];
  const offs = [true, false].map((shown) =>
    onWatch(
      replica,
      {shows: () => shown, item: () => calls.push('item'), aggregate: () => calls.push('read')},
      c,
    ),
  );
  await poke(replica, async () => 0, ['watch_state', uid(1), uid(11)]);
  c.advance(300);
  offs.forEach((off) => off());
  await settle();
  c.advance(60_000);
  expect(calls).toEqual([]);
});

test('a screen with no item scope reads on any change to the profile, a minute apart', async () => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const c = clock();
  let reads = 0;
  const off = onWatch(replica, {aggregate: () => reads++}, c);
  await poke(replica, async () => 0, ['watch_state', uid(1), uid(11)]);
  await poke(replica, async () => 0, ['library', uid(11)]);
  c.advance(59_999);
  expect(reads).toBe(0);
  c.advance(1);
  expect(reads).toBe(1);
  off();
});

test('screens settling on one burst share one read of what it reaches', async () => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const c = clock();
  const items: (string[] | undefined)[] = [];
  const offs = [uid(20), uid(11)].map((shown) =>
    onWatch(replica, {shows: (id) => id === shown, item: (ids) => items.push(ids)}, c),
  );
  const reads = jest.spyOn(replica, 'read');
  const burst = () =>
    poke(
      replica,
      async () => 0,
      ['watch_state', uid(1), uid(22)],
      ['watch_state', uid(1), uid(11)],
    );
  await burst();
  c.advance(300);
  await settle();
  expect(reads).toHaveBeenCalledTimes(1);
  expect(items).toEqual([
    [uid(22), uid(11)],
    [uid(22), uid(11)],
  ]);
  // The next burst reads again: what it reaches may have changed since.
  await burst();
  c.advance(300);
  await settle();
  expect(reads).toHaveBeenCalledTimes(2);
  expect(items).toHaveLength(4);
  offs.forEach((off) => off());
});

test('a closed gate holds a screen’s reads, reading nothing, until it opens; then once what it missed', async () => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const c = clock();
  const gate = new Gate(false);
  let reads = 0;
  const items: (string[] | undefined)[] = [];
  const offs = [
    onWatch(replica, {aggregate: () => reads++}, gated(gate, c)),
    onWatch(
      replica,
      {shows: (id) => id === uid(20), item: (ids) => items.push(ids)},
      gated(gate, c),
    ),
  ];
  const asked = jest.spyOn(replica, 'read');
  await poke(replica, async () => 0, ['watch_state', uid(1), uid(22)]);
  await poke(replica, async () => 0, ['watch_state', uid(1), uid(11)]);
  c.advance(120_000);
  await settle();
  expect(reads).toBe(0);
  expect(items).toEqual([]);
  expect(asked).not.toHaveBeenCalled();
  gate.set(true);
  await settle();
  expect(reads).toBe(1);
  expect(items).toEqual([[uid(22), uid(11)]]);
  c.advance(120_000);
  await settle();
  expect(reads).toBe(1);
  expect(items).toHaveLength(1);
  offs.forEach((off) => off());
});

// Home reads its watch rows for both: one read when the gate opens on a burst and an aggregate's
// minute that both ended while it was covered.
test.each([
  ['the burst', 59_000],
  ['the aggregate', 59_900],
])('one function as item and aggregate runs once when %s came due first', async (_, at) => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const c = clock();
  const gate = new Gate();
  let refreshes = 0;
  const refresh = () => refreshes++;
  const off = onWatch(
    replica,
    {shows: (id) => id === uid(20), item: refresh, aggregate: refresh},
    gated(gate, c),
  );
  await poke(replica, async () => 0, ['watch_state', uid(1), uid(11)]);
  c.advance(300);
  await settle();
  expect(refreshes).toBe(0);
  gate.set(false);
  c.advance(at - 300);
  await poke(replica, async () => 0, ['watch_state', uid(1), uid(22)]);
  c.advance(120_000);
  await settle();
  expect(refreshes).toBe(0);
  gate.set(true);
  await settle();
  expect(refreshes).toBe(1);
  off();
});
