// The Play/Pause actions of tiles and rows, which start playback where Select opens the tile.
import {
  channelPlay,
  collectionPlay,
  collectionRowPlay,
  playlistPlay,
  playlistRowPlay,
  resumeOrStart,
  titlePlay,
  videoPlay,
  type Reach,
} from '../app/play-key';
import {readPlayOrder, readPlaylist} from '../app/lists';
import {playRoute, type PlayRequest} from '../app/watch';
import {MusicCatalog} from '../app/music';
import {YouTubeModel} from '../app/youtube';
import {useStaticModel} from './model-context';
import {useNav} from './nav';
import {useMusicPlayer} from './screens/music/context';

/**
 * Each returns an `onPlayKey` that plays the thing it names, once it knows what to play. `alone`,
 * as Search plays, lets nothing follow it.
 */
export function usePlayKey(o: {alone?: boolean} = {}) {
  const model = useStaticModel();
  const nav = useNav();
  const reach = (): Reach => ({
    api: model.api,
    replica: model.session!.replica,
    profileId: model.profile!.id,
  });
  const run = (find: () => Promise<PlayRequest | undefined> | PlayRequest) => () => {
    Promise.resolve()
      .then(find)
      .then((r) => r && nav.push(playRoute(o.alone ? {...r, alone: true} : r)))
      .catch((e) => model.fail('play.key', e, 'Couldn’t play it.'));
  };
  return {
    title: (id: string) => run(() => titlePlay(reach(), id)),
    video: (v: {id: string; positionMs: number; watched: boolean}) => run(() => videoPlay(v)),
    /** A video known only by whether it resumes, as a search hit. */
    resumable: (id: string, resumes: boolean) => run(() => resumeOrStart(id, resumes)),
    collection: (id: string) => run(() => collectionPlay(reach(), id)),
    /** A movie of a collection, with the collection playing on from it. */
    collectionRow: (collectionId: string, movieId: string) =>
      run(() => collectionRowPlay(reach(), collectionId, movieId)),
    channel: (id: string) =>
      run(() => channelPlay(new YouTubeModel({...reach(), queue: model.session!.queue}), id)),
    playlist: (id: string) => run(() => playlistPlay(reach(), id)),
    /** An entry of a video playlist, with the playlist playing on from it. */
    playlistRow: (playlistId: string, entryId: string) =>
      run(() => playlistRowPlay(reach(), playlistId, entryId)),
  };
}

/**
 * The music tiles' Play, as their menus on the other clients: a song alone, an album or an
 * artist's songs, a music playlist from its top. It plays on, with no Now playing pushed.
 */
export function useMusicPlayKey() {
  const model = useStaticModel();
  const player = useMusicPlayer();
  const run = (play: (c: MusicCatalog) => Promise<unknown>) => () => {
    const replica = model.session?.replica;
    const profileId = model.profile?.id;
    if (!replica || !profileId || !player) return;
    play(new MusicCatalog({api: model.api, replica, profileId})).catch((e) =>
      model.fail('play.key', e, 'Couldn’t play it.'),
    );
  };
  return {
    /** A song alone, as Search plays it. */
    song: (id: string) =>
      run(async (c) => {
        const [s] = (await c.songs({ids: [id], limit: 1})).items;
        if (s) await player!.play([s], {from: 'Search'});
      }),
    album: (id: string) =>
      run(async (c) => {
        const {album, songs} = await c.album(id);
        await player!.play(songs, {from: album.title});
      }),
    artist: (id: string, name: string) =>
      run(async (c) => player!.play(await c.songsByArtist(id), {from: name})),
    playlist: (id: string) =>
      run(async (c) => {
        const {replica} = model.session!;
        const profileId = model.profile!.id;
        const playlist = await readPlaylist(replica, profileId, id);
        if (!playlist) return;
        const {songs} = await c.inOrder(await readPlayOrder(replica, profileId, id));
        if (songs.length) await player!.play(songs, {from: playlist.name, playlistId: id});
      }),
  };
}
