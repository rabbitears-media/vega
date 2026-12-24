// Against a real server, skipped unless RE_COMPAT_SERVER_URL, RE_COMPAT_USER
// and RE_COMPAT_PASSWORD name one: the app's own sign-in, initial sync and
// reads, as a device of a server of any release would run them. Point it only
// at a throwaway server: it signs in a new device, makes changes from here and
// on the server, then undoes them.
import {ok} from '@rabbit-ears/core';
import {Reporter} from '@rabbit-ears/core/report';
import {readProfile, savePreferences, SKIPS} from '../src/app/account';
import {readTitles} from '../src/app/library';
import {AppModel, type Storage} from '../src/app/model';
import {MusicCatalog} from '../src/app/music';
import {findServer} from '../src/app/server';
import {readFavorites, setFavorite, setWatched} from '../src/app/watch';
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

  test('syncs, lists every tab, delivers the changes made here and takes one made there', async () => {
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

    const queued = () =>
      replica.read((db) =>
        db.all('SELECT operation_id FROM queue.action WHERE profile_id = ' + ID, [me]),
      );
    const params = (itemId: string) => ({params: {path: {profileId: me, itemId}}});
    const serverWatched = async (itemId: string) =>
      (await ok(m.api.GET('/profiles/{profileId}/watch-state/{itemId}', params(itemId)))).watched;
    const serverFavorites = async () =>
      (
        await ok(m.api.GET('/profiles/{profileId}/favorites', {params: {path: {profileId: me}}}))
      ).items.map((f) => f.itemId);
    const serverSkip = async () =>
      (await ok(m.api.GET('/me'))).profiles.find((p) => p.id === me)!.skipForwardSeconds;

    // Changes made here, each queued, then taken by the server.
    const unwatched = movies.filter((t) => t.step !== 100);
    const favorites = await serverFavorites();
    const unstarred = movies.filter((t) => !favorites.includes(t.id));
    const watchTarget = unwatched[0];
    const starTarget = unstarred[0];
    const remoteTarget = unstarred[1];
    const skip = (await readProfile(m, adult)).skipForward;
    const otherSkip = SKIPS.find((s) => s !== skip)!;
    const undo: (() => Promise<unknown>)[] = [];
    try {
      await setWatched(session.queue, replica, me, [watchTarget.id], true);
      undo.push(() => setWatched(session.queue, replica, me, [watchTarget.id], false));
      await setFavorite(session.queue, replica, me, starTarget.id, true);
      undo.push(() => setFavorite(session.queue, replica, me, starTarget.id, false));
      await savePreferences(m, adult, {skipForwardSeconds: otherSkip});
      undo.push(() => savePreferences(m, adult, {skipForwardSeconds: skip}));
      const marked = (await readTitles(replica, me, {ids: [watchTarget.id]}))[0].step;
      const flush = await session.queue.flush();
      const left = await queued();
      const taken = {
        watched: await serverWatched(watchTarget.id),
        favorite: (await serverFavorites()).includes(starTarget.id),
        skipForward: await serverSkip(),
      };

      // A change made on the server, through its API: the replica still takes it.
      await ok(m.api.PUT('/profiles/{profileId}/favorites/{itemId}', params(remoteTarget.id)));
      undo.push(() =>
        ok(m.api.DELETE('/profiles/{profileId}/favorites/{itemId}', params(remoteTarget.id))),
      );
      await session.engine.catchUp();
      const pulled = (await readFavorites(replica, me)).has(remoteTarget.id);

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
          writes: {
            watched: watchTarget.title,
            favorite: starTarget.title,
            skipForward: [skip, otherSkip],
            markedStep: marked,
            flush: flush.kind,
            left,
            taken,
            notice: m.notice,
          },
          serverChange: {favorite: remoteTarget.title, inReplica: pulled},
        }),
      );
      expect(marked).toBe(100);
      expect(flush.kind).toBe('done');
      expect(left).toEqual([]);
      expect(taken).toEqual({watched: true, favorite: true, skipForward: otherSkip});
      expect(m.notice).toBeUndefined();
      expect(pulled).toBe(true);
    } finally {
      for (const u of undo.reverse()) await u();
      const flushed = await session.queue.flush();
      await session.engine.catchUp();
      console.log(
        JSON.stringify({
          undone: {
            flush: flushed.kind,
            left: await queued(),
            watched: await serverWatched(watchTarget.id),
            favorites: (await serverFavorites()).filter((f) =>
              [starTarget.id, remoteTarget.id].includes(f),
            ),
            skipForward: await serverSkip(),
            remoteInReplica: (await readFavorites(replica, me)).has(remoteTarget.id),
          },
        }),
      );
    }
  });
});
