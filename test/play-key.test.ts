// What Play/Pause on a tile or row plays, over Avery's (1) catalog in detail-world: Resume where
// the title has progress, else Play from the start, as the tile menus of the other clients do.
import {
  channelTarget,
  collectionPlay,
  collectionRowPlay,
  titlePlay,
  videoPlay,
} from '../src/app/play-key';
import {FakeServer} from './support/fake-server';
import {Fixture, sqlId, uid} from './support/fixture';
import {world} from './detail-world';

let fixture: Fixture;
let server: FakeServer;
beforeEach(() => {
  fixture = new Fixture();
  server = new FakeServer();
});
afterEach(() => fixture.remove());

async function reach() {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  return {api: server.api(), replica, profileId: uid(1)};
}

test('a movie or episode resumes where it has progress, else plays from the start', async () => {
  const r = await reach();
  expect(await titlePlay(r, uid(23))).toEqual({id: uid(23)});
  expect(await titlePlay(r, uid(11))).toEqual({id: uid(11), positionMs: 0});
  // Watched to the end: played again from the start.
  expect(await titlePlay(r, uid(22))).toEqual({id: uid(22), positionMs: 0});
  expect(await titlePlay(r, uid(999))).toBeUndefined();
});

test('a show or season plays the episode its Play picks, resuming it where it has progress', async () => {
  const r = await reach();
  expect(await titlePlay(r, uid(20))).toEqual({id: uid(23)});
  expect(await titlePlay(r, uid(21))).toEqual({id: uid(23)});
  expect(await titlePlay(r, uid(24))).toEqual({id: uid(25), positionMs: 0});
});

test('a show plays the episode after the one watched last, even one already watched', async () => {
  const replica = await fixture.v1(async (db) => {
    await world(db);
    await db.run('DELETE FROM watch_state');
    for (const [id, day] of [
      [23, 2],
      [25, 3],
      [22, 4],
    ])
      await db.run(
        'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
          `last_played_at, changed_at) VALUES (${sqlId(1)}, ${sqlId(id)}, 0, 1, 1, ?, ?)`,
        [Date.parse(`2026-01-0${day}T00:00:00Z`), Date.parse(`2026-01-0${day}T00:00:00Z`)],
      );
  });
  replica.profile = uid(1);
  const r = {api: server.api(), replica, profileId: uid(1)};
  expect(await titlePlay(r, uid(20))).toEqual({id: uid(23), positionMs: 0});
  expect(await titlePlay(r, uid(21))).toEqual({id: uid(23), positionMs: 0});
});

test('a collection resumes its place, else plays its first movie from the start', async () => {
  const r = await reach();
  expect(await collectionPlay(r, uid(60))).toEqual({
    id: uid(11),
    collectionId: uid(60),
    index: 0,
    positionMs: 0,
  });
  server.on(`GET /profiles/${uid(1)}/collections/${uid(60)}/progress`, () => ({
    body: {status: 'resuming', index: 1, count: 3, itemId: uid(12)},
  }));
  expect(await collectionPlay(r, uid(60))).toEqual({
    id: uid(12),
    collectionId: uid(60),
    index: 1,
    positionMs: 0,
  });
  expect(await collectionPlay(r, uid(999))).toBeUndefined();
});

// As a playlist's rows: the collection plays on from the movie, which resumes where it has progress.
test('a collection’s movie plays the collection from it, resuming it where it has progress', async () => {
  const replica = await fixture.v1(async (db) => {
    await world(db);
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, ' +
        `last_played_at, changed_at) VALUES (${sqlId(1)}, ${sqlId(13)}, 90000, 0, 0, 1, 1)`,
    );
  });
  replica.profile = uid(1);
  const r = {api: server.api(), replica, profileId: uid(1)};
  expect(await collectionRowPlay(r, uid(60), uid(12))).toEqual({
    id: uid(12),
    collectionId: uid(60),
    index: 1,
    positionMs: 0,
  });
  expect(await collectionRowPlay(r, uid(60), uid(13))).toEqual({
    id: uid(13),
    collectionId: uid(60),
    index: 2,
  });
  expect(await collectionRowPlay(r, uid(60), uid(999))).toBeUndefined();
});

test('a video resumes where it was left unfinished, else plays from the start', () => {
  expect(videoPlay({id: uid(5), positionMs: 1000, watched: false})).toEqual({id: uid(5)});
  expect(videoPlay({id: uid(5), positionMs: 1000, watched: true})).toEqual({
    id: uid(5),
    positionMs: 0,
  });
  expect(videoPlay({id: uid(5), positionMs: 0, watched: false})).toEqual({
    id: uid(5),
    positionMs: 0,
  });
});

// A channel's videos come newest first: the newest in progress wins over the newest.
test('a channel resumes its newest video in progress, else plays its newest', () => {
  const v = (id: string, positionMs: number, watched = false) => ({id, positionMs, watched});
  const newest = v('new', 0);
  const done = v('done', 9000, true);
  const later = v('mid', 9000);
  const older = v('old', 5000);
  expect(channelTarget([newest, done, later, older])).toEqual({video: later, resume: true});
  expect(channelTarget([newest, done])).toEqual({video: newest, resume: false});
  expect(channelTarget([])).toBeUndefined();
});
