import {ActionQueue, TOUCHED_LIMIT, Unreachable, type Touched} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import {FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
  server.on('POST /sync/actions', (_u, body) => ({
    body: {
      results: (body as {actions: {id: string}[]}).actions.map((a) => ({
        id: a.id,
        result: 'accepted',
      })),
    },
  }));
});
afterEach(() => fixture.remove());

const profile = uid(1);
const BATCH = `/profiles/${profile}/watch-state/batch`;

async function setup() {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  let kicks = 0;
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    afterFlush: () => kicks++,
    debounce: () => new Promise(() => {}),
  });
  return {replica, queue, kicks: () => kicks};
}

/** putWatchStates of count items, each touched; its local write runs `applied`. */
function mark(queue: ActionQueue, count: number, applied = async () => {}) {
  const itemIds = Array.from({length: count}, (_, i) => uid(i + 1000));
  const touched: Touched[] = itemIds.map((i) => ({table: 'watch_state', key: [profile, i]}));
  return queue.act(
    'putWatchStates',
    profile,
    touched,
    (api) =>
      api.PUT('/profiles/{profileId}/watch-state/batch', {
        params: {path: {profileId: profile}},
        body: {itemIds, watched: true},
      }),
    applied,
  );
}

const queued = (replica: Replica) =>
  replica.read((db) => db.all('SELECT operation_id FROM queue.action ORDER BY seq'));

test('an action over the touched limit is sent at once, after the queue, and not applied', async () => {
  server.on(`PUT ${BATCH}`, () => ({status: 204}));
  const {replica, queue, kicks} = await setup();
  await mark(queue, 1);
  await mark(queue, TOUCHED_LIMIT);
  let applied = false;

  await mark(queue, TOUCHED_LIMIT + 1, async () => {
    applied = true;
  });

  expect(server.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
    'POST /sync/actions',
    `PUT ${BATCH}`,
  ]);
  const actions = (server.sent[0].body as {actions: {touched: unknown[]}[]}).actions;
  expect(actions.map((a) => a.touched.length)).toEqual([1, TOUCHED_LIMIT]);
  expect((server.sent[1].body as {itemIds: string[]}).itemIds).toHaveLength(TOUCHED_LIMIT + 1);
  expect(applied).toBe(false);
  expect(await queued(replica)).toEqual([]);
  expect(kicks()).toBe(2);
});

test('an action over the touched limit is not sent while the queue before it is unsent', async () => {
  server.on(`PUT ${BATCH}`, () => ({status: 204}));
  const {replica, queue, kicks} = await setup();
  await mark(queue, 1);
  server.on('POST /sync/actions', () => ({status: 503, body: {message: 'down'}}));

  await expect(mark(queue, TOUCHED_LIMIT + 1)).rejects.toBeInstanceOf(Unreachable);

  expect(server.paths()).toEqual(['/sync/actions']);
  expect(await queued(replica)).toEqual([{operation_id: 'putWatchStates'}]);
  expect(kicks()).toBe(0);
});

test('an action at the touched limit is queued, not sent at once', async () => {
  const {replica, queue} = await setup();
  await mark(queue, TOUCHED_LIMIT);
  expect(server.sent).toEqual([]);
  expect(await queued(replica)).toEqual([{operation_id: 'putWatchStates'}]);
});

test('a batch refused whole is sent one at a time, then in batches again once the refused action is dropped', async () => {
  const {replica, queue} = await setup();
  await mark(queue, 2);
  for (let i = 0; i < 3; i++) await mark(queue, 1);
  server.on('POST /sync/actions', (_u, body) => {
    const actions = (body as {actions: {id: string; touched: unknown[]}[]}).actions;
    if (actions.some((a) => a.touched.length === 2))
      return {status: 400, body: {code: 'bad_request', message: 'refused'}};
    return {body: {results: actions.map((a) => ({id: a.id, result: 'accepted'}))}};
  });

  expect((await queue.flush()).kind).toBe('done');

  expect(server.sent.map((s) => (s.body as {actions: unknown[]}).actions.length)).toEqual([
    4, 1, 3,
  ]);
  expect(await queued(replica)).toEqual([]);
});
