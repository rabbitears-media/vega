// Marks written to Avery's replica at once and queued as the calls the server replays.
import {startOf} from '../src/player/controller';
import {ActionQueue} from '../src/sync/queue';
import {
  countdown,
  dismiss,
  playRoute,
  isFavorite,
  readWatchStates,
  setAudience,
  setFavorite,
  setWatched,
  toggled,
} from '../src/app/watch';
import {FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {world} from './detail-world';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

async function setup() {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const queue = new ActionQueue({
    replica,
    api: new FakeServer().api(),
    debounce: () => new Promise(() => {}),
  });
  return {replica, queue};
}

const queued = (replica: Awaited<ReturnType<typeof setup>>['replica']) =>
  replica.read((db) =>
    db.all('SELECT operation_id, method, path, body FROM queue.action ORDER BY seq'),
  );

test('marking a movie watched counts a play, names its default edition and queues putWatchState', async () => {
  const {replica, queue} = await setup();
  await setWatched(queue, replica, uid(1), [uid(11)], true);
  const state = (await readWatchStates(replica, uid(1), [uid(11)])).get(uid(11))!;
  expect(state).toMatchObject({watched: true, playCount: 1, positionMs: 0, editionId: uid(111)});
  const [action] = await queued(replica);
  expect(action).toMatchObject({operation_id: 'putWatchState', method: 'PUT'});
  expect(action.path).toBe(`/profiles/${uid(1)}/watch-state/${uid(11)}`);
  expect(JSON.parse(String(action.body))).toMatchObject({watched: true});
});

test('marking half-watched Burn unwatched clears its position and leaves its play count', async () => {
  const {replica, queue} = await setup();
  await setWatched(queue, replica, uid(1), [uid(22)], false);
  const state = (await readWatchStates(replica, uid(1), [uid(22)])).get(uid(22))!;
  expect(state).toMatchObject({watched: false, positionMs: 0, playCount: 1});
});

test('a show is marked as each of its episodes, specials included, in one batch', async () => {
  const {replica, queue} = await setup();
  await setWatched(queue, replica, uid(1), [uid(20)], true);
  const states = await readWatchStates(replica, uid(1), [uid(22), uid(23), uid(25), uid(27)]);
  expect([uid(22), uid(23), uid(25), uid(27)].map((i) => states.get(i)?.watched)).toEqual([
    true,
    true,
    true,
    true,
  ]);
  // Launch was already watched: its play is not counted twice.
  expect(states.get(uid(22))?.playCount).toBe(1);
  expect(states.get(uid(23))?.playCount).toBe(1);
  const actions = await queued(replica);
  expect(actions.map((a) => a.operation_id)).toEqual(['putWatchStates']);
  expect(JSON.parse(String(actions[0].body)).itemIds.sort()).toEqual([
    uid(22),
    uid(23),
    uid(25),
    uid(27),
  ]);
});

test('a season marks only its own episodes', async () => {
  const {replica, queue} = await setup();
  await setWatched(queue, replica, uid(1), [uid(24)], true);
  const states = await readWatchStates(replica, uid(1), [uid(23), uid(25)]);
  expect(states.get(uid(25))?.watched).toBe(true);
  expect(states.get(uid(23))?.watched).toBe(false);
});

test('a title the profile may not see is refused and nothing is queued', async () => {
  const {replica, queue} = await setup();
  await expect(setWatched(queue, replica, uid(1), [uid(999)], true)).rejects.toThrow(
    'no longer available',
  );
  expect(await queued(replica)).toEqual([]);
});

test('dismissing a title in progress keeps whether it was watched', async () => {
  const {replica, queue} = await setup();
  await dismiss(queue, uid(1), uid(23));
  expect((await readWatchStates(replica, uid(1), [uid(23)])).get(uid(23))).toMatchObject({
    positionMs: 0,
    watched: false,
  });
  const [action] = await queued(replica);
  expect(action.operation_id).toBe('dismissWatchState');
  expect(action.method).toBe('DELETE');
  expect(String(action.path)).toContain(`/watch-state/${uid(23)}/position?at=`);
});

test('a star lands in the table of its kind and an unstar takes it away', async () => {
  const {replica, queue} = await setup();
  await setFavorite(queue, replica, uid(1), uid(11), true);
  await setFavorite(queue, replica, uid(1), uid(60), true);
  expect(await isFavorite(replica, uid(1), uid(11))).toBe(true);
  expect(await isFavorite(replica, uid(1), uid(60))).toBe(true);
  expect(
    await replica.read((db) => db.all('SELECT count(*) AS n FROM favorite_collection')),
  ).toEqual([{n: 1}]);
  await setFavorite(queue, replica, uid(1), uid(11), false);
  expect(await isFavorite(replica, uid(1), uid(11))).toBe(false);
  expect(await isFavorite(replica, uid(1), uid(60))).toBe(true);
  expect((await queued(replica)).map((a) => a.operation_id)).toEqual([
    'putFavorite',
    'putFavorite',
    'deleteFavorite',
  ]);
});

test('each write reports the rows it touched', async () => {
  const {replica, queue} = await setup();
  const heard: [string, unknown][] = [];
  replica.subscribe((g, scope) => heard.push([g, scope]));
  await setWatched(queue, replica, uid(1), [uid(11)], true);
  await setWatched(queue, replica, uid(1), [uid(20)], true);
  await dismiss(queue, uid(1), uid(23));
  await setFavorite(queue, replica, uid(1), uid(11), true);
  await setAudience(queue, uid(1), uid(11), 'kids');
  const rows = (g: string) =>
    heard.filter(([group]) => group === g).map(([, scope]) => (scope as {rows: object}).rows);
  expect(rows('watched')).toEqual([
    {watch_state: [[uid(1), uid(11)]]},
    {
      watch_state: expect.arrayContaining(
        [uid(22), uid(23), uid(25), uid(27)].map((i) => [uid(1), i]),
      ),
    },
    {watch_state: [[uid(1), uid(23)]]},
  ]);
  expect(rows('favorites')).toEqual([{favorite: [[uid(1), uid(11)]]}]);
  expect(rows('library')).toEqual([{item: [[uid(11)]]}]);
});

test('a watched mark is not undone by an older write', async () => {
  const {replica} = await setup();
  // Burn changed on 2026-01-02; a write at an earlier instant leaves it.
  const queueEarly = new ActionQueue({
    replica,
    api: new FakeServer().api(),
    debounce: () => new Promise(() => {}),
    now: () => Date.parse('2025-01-01T00:00:00Z'),
  });
  await setWatched(queueEarly, replica, uid(1), [uid(23)], true);
  expect((await readWatchStates(replica, uid(1), [uid(23)])).get(uid(23))).toMatchObject({
    watched: false,
    positionMs: 600000,
  });
});

test('the toggle marks watched below step 100 and unwatched at 100', () => {
  expect([toggled(0), toggled(95), toggled(100)]).toEqual([true, true, false]);
});

test('play names the item, its resume position and its edition as strings', () => {
  expect(
    playRoute({id: uid(11), positionMs: 600000, editionId: uid(112), audioTrackId: uid(301)}),
  ).toEqual({
    name: 'player',
    params: {id: uid(11), startMs: '600000', edition: uid(112), audio: uid(301)},
  });
  expect(playRoute({id: uid(12), run: [uid(12), uid(13)], positionMs: 0}).params).toEqual({
    id: uid(12),
    startMs: '0',
    run: `${uid(12)},${uid(13)}`,
  });
});

test('every play route the screens push is the start the player makes of it', () => {
  const snap = async () => ({} as never);
  const start = (r: Parameters<typeof playRoute>[0]) => startOf(playRoute(r).params, uid(1), snap);
  expect(start({id: uid(11), playlistId: uid(70), index: 3, editionId: uid(112)})).toMatchObject({
    profileId: uid(1),
    itemId: uid(11),
    playlistId: uid(70),
    index: 3,
    editionId: uid(112),
    positionMs: undefined,
  });
  expect(start({id: uid(12), collectionId: uid(80), index: 1, positionMs: 0})).toMatchObject({
    itemId: uid(12),
    collectionId: uid(80),
    index: 1,
    positionMs: 0,
  });
  expect(playRoute({id: uid(13), together: uid(90)}).params).toEqual({
    id: uid(13),
    together: uid(90),
  });
  expect(start({stationId: uid(60)})).toEqual({stationId: uid(60), snapshot: snap});
});

test('the countdown runs ten seconds and plays, stops when autoplay turns off', async () => {
  const ticks: (number | undefined)[] = [];
  expect(
    await countdown(
      () => true,
      (n) => ticks.push(n),
      async () => {},
    ),
  ).toBe(true);
  expect(ticks).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  let on = true;
  const seen: (number | undefined)[] = [];
  const played = await countdown(
    () => on,
    (n) => {
      seen.push(n);
      if (n === 8) on = false;
    },
    async () => {},
  );
  expect(played).toBe(false);
  expect(seen).toEqual([10, 9, 8]);
  expect(
    await countdown(
      () => false,
      (n) => ticks.push(n),
      async () => {},
    ),
  ).toBe(false);
});
