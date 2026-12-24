// Against a real server, skipped unless RE_COMPAT_SERVER_URL, RE_COMPAT_USER
// and RE_COMPAT_PASSWORD name one: the app's own sign-in, initial sync and
// reads, as a device of a server of any release would run them. Point it only
// at a throwaway server: it signs in a new device and marks a title watched,
// then unwatched again.
import {Reporter} from '@rabbit-ears/core/report';
import {readTitles} from '../src/app/library';
import {AppModel, type Storage} from '../src/app/model';
import {MusicCatalog} from '../src/app/music';
import {findServer} from '../src/app/server';
import {setWatched} from '../src/app/watch';
import {YouTubeModel} from '../src/app/youtube';
import {ID} from '../src/sync/db';
import {nodeFolder} from './support/node-folder';

const url = process.env.RE_COMPAT_SERVER_URL;
const user = process.env.RE_COMPAT_USER;
const password = process.env.RE_COMPAT_PASSWORD;
const live = url && user && password ? describe : describe.skip;

jest.setTimeout(120000);

live('a real server', () => {
  const folder = nodeFolder();
  const kept = new Map<string, string>();
  const storage: Storage = {
    get: (k) => kept.get(k),
    set: (k, v) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
  };
  const m = new AppModel({storage, folder, reporter: new Reporter(), deviceModel: 'Jest'});

  afterAll(async () => {
    await m.session?.end(false);
  });

  test('syncs, lists every tab, and keeps or delivers a change made here', async () => {
    const found = await findServer(url!);
    await m.signInWithPassword(found, user!, password!);
    const session = m.session!;
    await session.engine.catchUp();
    const adult = m.profiles.find((p) => p.kind === 'adult')!;
    await m.choose(adult);
    await session.engine.catchUp();
    const replica = session.replica;
    const me = adult.id;

    expect(session.engine.unsupported).toBe(false);
    const kinds = (
      await replica.read((db) => db.all('SELECT DISTINCT kind FROM library ORDER BY kind'))
    ).map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(['movies', 'music', 'tv', 'youtube']));

    const movies = await readTitles(replica, me, {kind: 'movie'});
    const shows = await readTitles(replica, me, {kind: 'show'});
    const catalog = new MusicCatalog({api: m.api, replica, profileId: me, popularWaitMs: 1});
    const songs = (await catalog.songs()).items;
    const albums = (await catalog.albums()).items;
    const tube = new YouTubeModel({api: m.api, replica, queue: session.queue, profileId: me});
    const videos = (await tube.videos()).items;
    const channels = await tube.channels();
    for (const list of [movies, shows, songs, albums, videos, channels])
      expect(list.length).toBeGreaterThan(0);

    // A change made here: marked at once, then delivered, or kept in the queue with a notice.
    const target = movies.find((t) => t.step !== 100)!;
    const queued = () =>
      replica.read((db) =>
        db.all('SELECT operation_id FROM queue.action WHERE profile_id = ' + ID, [me]),
      );
    await setWatched(session.queue, replica, me, [target.id], true);
    const marked = (await readTitles(replica, me, {ids: [target.id]}))[0].step;
    const flush = await session.queue.flush();
    await session.engine.catchUp().catch((e) => e);
    const left = await queued();
    console.log(
      JSON.stringify({
        server: found.health.version,
        kinds,
        counts: {
          movies: movies.length,
          shows: shows.length,
          songs: songs.length,
          albums: albums.length,
          videos: videos.length,
          channels: channels.length,
        },
        write: {title: target.title, markedStep: marked, flush: flush.kind, left, notice: m.notice},
      }),
    );
    expect(marked).toBe(100);
    if (left.length) {
      expect(flush.kind).toBe('unsupported');
      expect(m.notice).toBe('Update the Rabbit Ears server to keep this device in sync.');
    } else {
      expect(flush.kind).toBe('done');
      await setWatched(session.queue, replica, me, [target.id], false);
      expect((await session.queue.flush()).kind).toBe('done');
    }
  });
});
