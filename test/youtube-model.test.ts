// The YouTube catalog read from the replica of test/support/youtube-fixture.ts.
import {ID} from '../src/sync/db';
import {patchVideos, VIDEO_SORTS, type Video} from '../src/app/youtube';
import {Changes} from '../src/sync/replica';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {build as buildWith} from './support/youtube-fixture';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());
const build = (profile = 1) => buildWith(fixture, profile);

const titles = (xs: {title: string}[]) => xs.map((x) => x.title);

test('videos list the newest first with the profile’s watch state, and page by offset', async () => {
  const {model} = await build();
  const page = await model.videos({limit: 2});
  expect(titles(page.items)).toEqual(['Secret', 'Hush']);
  expect(page.next).toBe(2);
  const rest = await model.videos({limit: 2, offset: 2});
  expect(titles(rest.items)).toEqual(['Vises', 'Chisels']);
  expect(rest.next).toBe(4);
  const last = await model.videos({limit: 2, offset: 4});
  expect(titles(last.items)).toEqual(['Dovetails']);
  expect(last.next).toBeUndefined();
  const [dovetails] = last.items;
  expect(dovetails).toMatchObject({
    id: uid(21),
    channelId: uid(11),
    channelTitle: 'Workbench',
    overview: 'About 21',
    durationMs: 600_000,
    publishedOn: '2026-01-02',
    watched: true,
    positionMs: 0,
    watchStep: 100,
  });
  const chisels = rest.items[1];
  expect(chisels).toMatchObject({
    watched: false,
    positionMs: 300_000,
    durationMs: 1_200_000,
    watchStep: 25,
  });
});

test('pages read one after another are the rows of one read, in every sort and its reverse', async () => {
  const {model} = await build();
  for (const sort of VIDEO_SORTS.map((s) => s.sort))
    for (const reversed of [false, true])
      for (const unwatched of [false, true]) {
        const q = {sort, reversed, unwatched};
        const pages: Video[] = [];
        for (let offset: number | undefined = 0; offset !== undefined; ) {
          const page = await model.videos({...q, limit: 2, offset});
          pages.push(...page.items);
          offset = page.next;
        }
        expect(pages).toEqual((await model.videos({...q, limit: 50})).items);
      }
});

test('videos sort by title, length and oldest, reversed, and keep the unwatched', async () => {
  const {model} = await build();
  const all = async (q: Parameters<typeof model.videos>[0]) =>
    titles((await model.videos({limit: 50, ...q})).items);
  expect(await all({sort: 'oldest'})).toEqual(['Dovetails', 'Chisels', 'Vises', 'Hush', 'Secret']);
  expect(await all({sort: 'title'})).toEqual(['Chisels', 'Dovetails', 'Hush', 'Secret', 'Vises']);
  expect(await all({sort: 'title', reversed: true})).toEqual([
    'Vises',
    'Secret',
    'Hush',
    'Dovetails',
    'Chisels',
  ]);
  expect((await all({sort: 'length'})).slice(0, 3)).toEqual(['Chisels', 'Dovetails', 'Vises']);
  expect(await all({unwatched: true, sort: 'oldest'})).toEqual([
    'Chisels',
    'Vises',
    'Hush',
    'Secret',
  ]);
  expect(await all({channelId: uid(11)})).toEqual(['Vises', 'Chisels', 'Dovetails']);
});

test('reversed, videos lacking a date, length or last play stay last, as tvOS keeps them', async () => {
  const {model, replica} = await build();
  // Vises (23) loses its date; Dovetails (21) was played before Chisels (22); none of the rest was.
  await poke(replica, async (db) => {
    await db.run(`UPDATE item_metadata SET published_at = NULL WHERE item_id = ${sqlId(23)}`);
    await db.run(`UPDATE watch_state SET last_played_at = 1 WHERE item_id = ${sqlId(21)}`);
    await db.run(`UPDATE watch_state SET last_played_at = 2 WHERE item_id = ${sqlId(22)}`);
  });
  const all = async (q: Parameters<typeof model.videos>[0]) =>
    titles((await model.videos({limit: 50, reversed: true, ...q})).items);
  expect(await all({sort: 'newest'})).toEqual(['Dovetails', 'Chisels', 'Hush', 'Secret', 'Vises']);
  expect(await all({sort: 'length'})).toEqual(['Vises', 'Dovetails', 'Chisels', 'Secret', 'Hush']);
  expect(await all({sort: 'played'})).toEqual(['Dovetails', 'Chisels', 'Secret', 'Hush', 'Vises']);
});

test('channels list those with videos, by title or latest video, with counts', async () => {
  const {model} = await build();
  const byTitle = await model.channels();
  expect(titles(byTitle)).toEqual(['Hidden', 'Quiet', 'Workbench']);
  const workbench = byTitle[2];
  expect(workbench).toMatchObject({
    id: uid(11),
    videoCount: 3,
    unwatchedCount: 2,
    watchStep: 35,
    lastVideoOn: '2026-01-04',
    shownAudience: 'everyone',
  });
  expect(byTitle[1].watchStep).toBe(0);
  expect(titles(await model.channels('latest'))).toEqual(['Hidden', 'Quiet', 'Workbench']);
  expect(titles(await model.channels('title', true))).toEqual(['Workbench', 'Quiet', 'Hidden']);
});

test('a kid sees only the channels for everyone and their videos', async () => {
  const {model} = await build(2);
  expect(titles(await model.channels())).toEqual(['Quiet', 'Workbench']);
  expect(titles((await model.videos({limit: 50})).items)).not.toContain('Secret');
  expect(await model.channel(uid(13))).toBeUndefined();
});

test('a channel carries its videos newest first; an unknown one is none', async () => {
  const {model} = await build();
  const detail = await model.channel(uid(11));
  expect(detail?.channel.title).toBe('Workbench');
  expect(titles(detail!.videos)).toEqual(['Vises', 'Chisels', 'Dovetails']);
  expect(await model.channel(uid(99))).toBeUndefined();
});

test('a video carries more from its channel and its neighbors oldest first', async () => {
  const {model} = await build();
  const detail = await model.video(uid(22));
  expect(detail?.video.title).toBe('Chisels');
  expect(titles(detail!.more)).toEqual(['Vises', 'Dovetails']);
  expect(detail?.previous?.title).toBe('Dovetails');
  expect(detail?.next?.title).toBe('Vises');
  const first = await model.video(uid(21));
  expect(first?.previous).toBeUndefined();
  expect(await model.video(uid(99))).toBeUndefined();
});

test('a video reads no channel counts', async () => {
  const {model} = await build();
  const channels = jest.spyOn(model, 'channels');
  await model.video(uid(22));
  expect(channels).not.toHaveBeenCalled();
});

test('marking a video watched changes the replica at once and queues the call', async () => {
  const {model, replica, queue, server} = await build();
  server.on('POST /sync/actions', (_u, body) => ({
    body: {
      results: (body as {actions: {id: string}[]}).actions.map((a) => ({
        id: a.id,
        result: 'applied',
      })),
    },
  }));
  const [chisels] = (
    await model.videos({channelId: uid(11), sort: 'oldest', limit: 2})
  ).items.slice(1);
  await model.setWatched(chisels, true);
  expect((await model.video(uid(22)))?.video).toMatchObject({watched: true});
  const [row] = await replica.read((db) =>
    db.all(`SELECT watched FROM watch_state WHERE account_id = ${ID} AND item_id = ${ID}`, [
      uid(1),
      uid(22),
    ]),
  );
  expect(row).toEqual({watched: 1});
  await queue.flush();
  const [batch] = server.sent.filter((s) => s.path === '/sync/actions');
  expect((batch.body as {actions: unknown[]}).actions).toMatchObject([
    {
      operationId: 'putWatchState',
      path: `/profiles/${uid(1)}/watch-state/${uid(22)}`,
      body: {watched: true, positionMs: 0},
    },
  ]);
});

test('marking a channel watched marks each video it shows at once and queues them', async () => {
  const {model, replica} = await build();
  await model.setChannelWatched(uid(11), true);
  const rows = await replica.read((db) =>
    db.all(
      `SELECT watched FROM watch_state WHERE account_id = ${ID} AND item_id IN (${ID}, ${ID}, ${ID})`,
      [uid(1), uid(21), uid(22), uid(23)],
    ),
  );
  expect(rows).toEqual([{watched: 1}, {watched: 1}, {watched: 1}]);
  const [action] = await replica.read((db) =>
    db.all('SELECT operation_id, path FROM queue.action'),
  );
  expect(action).toEqual({
    operation_id: 'putWatchStates',
    path: `/profiles/${uid(1)}/watch-state/batch`,
  });
});

test('favorites star and unstar a video in the replica and queue the call', async () => {
  const {model, replica} = await build();
  expect(await model.isFavorite(uid(21))).toBe(false);
  await model.setFavorite(uid(21), true);
  expect(await model.isFavorite(uid(21))).toBe(true);
  await model.setFavorite(uid(21), false);
  expect(await model.isFavorite(uid(21))).toBe(false);
  expect(await replica.read((db) => db.all('SELECT count(*) AS n FROM queue.action'))).toEqual([
    {n: 2},
  ]);
});

test('a channel’s audience shows at once and is queued', async () => {
  const {model, replica} = await build();
  await model.setAudience(uid(11), 'kids');
  const [row] = await replica.read((db) =>
    db.all(`SELECT audience FROM item WHERE id = ${ID}`, [uid(11)]),
  );
  expect(row).toEqual({audience: 'kids'});
  const [action] = await replica.read((db) => db.all('SELECT operation_id FROM queue.action'));
  expect(action).toEqual({operation_id: 'setAudience'});
});

test('patching a video list reads only the changed videos’ states, and none for another', async () => {
  const {model, replica} = await build();
  const {items} = await model.videos({limit: 50});
  const before = items.find((v) => v.id === uid(22))!;
  expect(before.watched).toBe(false);
  await replica.write(async (db) => {
    await db.run(
      `UPDATE watch_state SET watched = 1, position_ms = 0 WHERE account_id = ${ID} AND item_id = ${ID}`,
      [uid(1), uid(22)],
    );
    // Not named as changed, so not read.
    await db.run(
      `INSERT OR REPLACE INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) VALUES (${ID}, ${ID}, 0, 1, 1, 0)`,
      [uid(1), uid(23)],
    );
    return [undefined, new Changes()];
  });
  const patched = await patchVideos(replica, uid(1), items, [uid(22), uid(99)]);
  expect(patched.map((v) => v.id)).toEqual(items.map((v) => v.id));
  expect(patched.find((v) => v.id === uid(22))).toMatchObject({watched: true, positionMs: 0});
  expect(patched.find((v) => v.id === uid(23))).toEqual(items.find((v) => v.id === uid(23)));
  expect(await patchVideos(replica, uid(1), items, [uid(99)])).toBe(items);
});

test('patching a channel rereads its header and the changed videos, not the list', async () => {
  const {model, replica} = await build();
  const detail = (await model.channel(uid(11)))!;
  expect(detail.channel.unwatchedCount).toBe(2);
  await replica.write(async (db) => {
    await db.run(
      `UPDATE watch_state SET watched = 1, position_ms = 0 WHERE account_id = ${ID} AND item_id = ${ID}`,
      [uid(1), uid(22)],
    );
    return [undefined, new Changes()];
  });
  const videos = jest.spyOn(model, 'videos');
  const patched = await model.patchChannel(detail, [uid(22)]);
  expect(videos).not.toHaveBeenCalled();
  expect(patched.channel.unwatchedCount).toBe(1);
  expect(patched.videos.map((v) => v.id)).toEqual(detail.videos.map((v) => v.id));
  expect(patched.videos.find((v) => v.id === uid(22))).toMatchObject({watched: true});
  expect(patched.videos.find((v) => v.id === uid(21))).toBe(
    detail.videos.find((v) => v.id === uid(21)),
  );
});

test('a channel none of whose videos is watched is started by one with a resume position', async () => {
  const {model, replica} = await build();
  await poke(replica, (db) =>
    db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
        `VALUES (${sqlId(1)}, ${sqlId(24)}, 1000, 0, 0, 6)`,
    ),
  );
  const [, quiet] = await model.channels();
  expect(quiet).toMatchObject({title: 'Quiet', unwatchedCount: 1, watchStep: 5});
});
