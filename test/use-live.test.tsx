import {renderHook, waitFor} from '@testing-library/react-native';
import type {AppModel} from '../src/app/model';
import {useLive, type WatchOf} from '../src/ui/screens/lists/use-live';
import {Fixture, poke, uid} from './support/fixture';
import {world} from './detail-world';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

async function screen(watching?: WatchOf<number>) {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  const model = {session: {replica}, profile: {id: uid(1)}, fail: jest.fn()} as unknown as AppModel;
  let reads = 0;
  const hook = renderHook(() => useLive(model, async () => ++reads, ['library'], 'k', watching));
  await waitFor(() => expect(hook.result.current.value).toBe(1));
  const change = (profile: number, item: number) =>
    poke(replica, async () => 0, ['watch_state', uid(profile), uid(item)]);
  return {replica, change, reads: () => reads, hook};
}

const quiet = () => new Promise((r) => setTimeout(r, 700));

test('a screen ignores another profile’s change and an item it does not show, and reads again on one it does', async () => {
  const {change, reads, hook} = await screen({watch: () => (id) => id === uid(11)});
  await change(2, 11);
  await change(1, 12);
  await quiet();
  expect(reads()).toBe(1);
  await change(1, 11);
  await waitFor(() => expect(hook.result.current.value).toBe(2));
  expect(reads()).toBe(2);
});

test('a screen that shows nothing by watch state does not read on a watch change', async () => {
  const {change, reads} = await screen();
  await change(1, 11);
  await quiet();
  expect(reads()).toBe(1);
});

test('a patch replaces the value without reading it all again', async () => {
  const patch = jest.fn(async (_r, _p, value: number, ids: string[]) => value + ids.length * 100);
  const {change, reads, hook} = await screen({watch: () => (id) => id === uid(11), patch});
  await change(1, 11);
  await waitFor(() => expect(hook.result.current.value).toBe(101));
  expect(reads()).toBe(1);
  expect(patch.mock.calls[0][3]).toEqual([uid(11)]);
});

test('an aggregate screen waits out its minute after a change', async () => {
  const {change, reads} = await screen({watch: () => 'aggregate'});
  await change(1, 11);
  await quiet();
  expect(reads()).toBe(1);
});
