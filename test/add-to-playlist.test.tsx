// Add to playlist for Avery (1) over the lists household: the playlists she may add to read from
// the replica, and each add or new playlist shows there at once and queues for the server, which
// stays out of reach throughout.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {readEntries, readPlaylists} from '../src/app/lists';
import type {AppModel, Profile} from '../src/app/model';
import {ActionQueue} from '../src/sync/queue';
import type {Replica} from '../src/sync/replica';
import {ModelContext} from '../src/ui/model-context';
import {AddToPlaylist, type AddTarget} from '../src/ui/screens/detail/AddToPlaylist';
import {household} from './lists-support';
import {FakeServer} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';

const avery = {id: uid(1), name: 'Avery', kind: 'adult'} as Profile;

let fixture: Fixture;
let replica: Replica;
beforeEach(async () => {
  fixture = new Fixture();
  replica = await fixture.v1(async (db) => {
    await household(db);
    // Shared with Avery by Kit for reading only, and a smart one of her own: neither takes adds.
    await db.run(
      'INSERT INTO playlist(id, account_id, owner_id, name, kind, station_owned, created_at, modified_at) ' +
        `VALUES (${sqlId(33)}, ${sqlId(2)}, ${sqlId(2)}, 'Kit’s', 'movies', 0, 0, 0), ` +
        `(${sqlId(34)}, ${sqlId(1)}, ${sqlId(1)}, 'Smart', 'movies', 0, 0, 0), ` +
        `(${sqlId(35)}, ${sqlId(1)}, ${sqlId(1)}, 'Shows', 'tv', 0, 0, 0)`,
    );
    await db.run(`INSERT INTO playlist_share VALUES (${sqlId(33)}, ${sqlId(1)}, 'read', 0)`);
    await db.run(`INSERT INTO smart_list(id, playlist_id) VALUES (${sqlId(36)}, ${sqlId(34)})`);
  });
  replica.profile = uid(1);
});
afterEach(() => fixture.remove());

const listeners = new Set<() => void>();
const told: string[] = [];

function draw(target: AddTarget, onClose = () => {}) {
  const server = new FakeServer();
  server.on('POST /sync/actions', () => ({status: 503, body: {code: 'unavailable', message: ''}}));
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
  });
  const model = {
    api: server.api(),
    profile: avery,
    session: {replica, queue},
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    tell: (m: string) => told.push(m),
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <AddToPlaylist target={target} onClose={onClose} />
    </ModelContext.Provider>,
  );
  return {model, server};
}

const entries = async (playlist: number) =>
  (await readEntries(replica, uid(1), uid(playlist))).map((e) => e.title);

test('it lists the profile’s playlists of the kind it may add to, and an add shows at once', async () => {
  const onClose = jest.fn();
  const {server} = draw({kind: 'movies', itemId: uid(23)}, onClose);
  expect(await screen.findByText('Alpha', {}, {timeout: 10000})).toBeTruthy();
  expect(screen.getByText('weekend')).toBeTruthy();
  for (const other of ['Kit’s', 'Smart', 'Shows']) expect(screen.queryByText(other)).toBeNull();
  await act(async () => fireEvent.press(screen.getByLabelText('Alpha')));
  expect(await entries(32)).toEqual(['Comet']);
  expect(onClose).toHaveBeenCalled();
  expect(told).toContain('Added to Alpha.');
  expect(server.sent.filter((s) => s.path !== '/sync/actions')).toEqual([]);
});

test('a new playlist shows at once with the title in it', async () => {
  draw({kind: 'tv', itemId: uid(25)});
  const create = await screen.findByLabelText('New playlist');
  await act(async () => fireEvent.press(create));
  fireEvent.changeText(screen.getByPlaceholderText('Name'), 'Binge');
  await act(async () => fireEvent.press(screen.getByLabelText('Create')));
  const made = (await readPlaylists(replica, uid(1), 'tv')).find((p) => p.name === 'Binge');
  expect(made).toBeTruthy();
  expect((await readEntries(replica, uid(1), made!.id)).map((e) => e.title)).toEqual(['Saga']);
});

test('a second press on a playlist before the first add lands adds the title once', async () => {
  draw({kind: 'movies', itemId: uid(23)});
  const alpha = await screen.findByLabelText('Alpha', {}, {timeout: 10000});
  await act(async () => {
    fireEvent.press(alpha);
    fireEvent.press(alpha);
  });
  expect(await entries(32)).toEqual(['Comet']);
});

test('a second press on Create before the first lands makes one playlist', async () => {
  draw({kind: 'tv', itemId: uid(25)});
  await act(async () => fireEvent.press(await screen.findByLabelText('New playlist')));
  fireEvent.changeText(screen.getByPlaceholderText('Name'), 'Binge');
  const create = screen.getByLabelText('Create');
  await act(async () => {
    fireEvent.press(create);
    fireEvent.press(create);
  });
  const made = (await readPlaylists(replica, uid(1), 'tv')).filter((p) => p.name === 'Binge');
  expect(made).toHaveLength(1);
  expect((await readEntries(replica, uid(1), made[0].id)).map((e) => e.title)).toEqual(['Saga']);
});

test('a title of several editions with none chosen asks which, and adds the one picked', async () => {
  await poke(replica, async (db) => {
    await db.run(
      `INSERT INTO edition(id, item_id, tag, runtime_ms) VALUES (${sqlId(530)}, ${sqlId(
        23,
      )}, 'Extended', ?)`,
      [130 * 60000],
    );
    await db.run(
      `INSERT INTO media_file(id, size_bytes, duration_ms) VALUES (${sqlId(630)}, 1, 1)`,
    );
    await db.run(`INSERT INTO edition_file VALUES (${sqlId(530)}, ${sqlId(630)})`);
  });
  draw({kind: 'movies', itemId: uid(23)});
  const alpha = await screen.findByLabelText('Alpha', {}, {timeout: 10000});
  await act(async () => fireEvent.press(alpha));
  expect(screen.getByText('Which edition?')).toBeTruthy();
  expect(await entries(32)).toEqual([]);
  await act(async () => fireEvent.press(screen.getByLabelText('Extended · 2h 10m')));
  const [entry] = await readEntries(replica, uid(1), uid(32));
  expect(entry.editionId).toBe(uid(530));
});

test('a title of one edition is added in it', async () => {
  draw({kind: 'movies', itemId: uid(21)});
  const alpha = await screen.findByLabelText('Alpha', {}, {timeout: 10000});
  await act(async () => fireEvent.press(alpha));
  const [entry] = await readEntries(replica, uid(1), uid(32));
  expect(entry.editionId).toBe(uid(521));
});

test('a /me read replacing the profile object does not read the playlists again', async () => {
  const reads = jest.spyOn(replica, 'read');
  const {model} = draw({kind: 'movies', itemId: uid(23)});
  expect(await screen.findByText('Alpha', {}, {timeout: 10000})).toBeTruthy();
  const before = reads.mock.calls.length;
  model.profile = {...avery};
  await act(async () => listeners.forEach((l) => l()));
  expect(reads.mock.calls.length).toBe(before);
});
