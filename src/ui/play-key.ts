// The Play/Pause actions of tiles and rows, which start playback where Select opens the tile.
import {
  collectionPlay,
  playlistPlay,
  resumeOrStart,
  titlePlay,
  videoPlay,
  type Reach,
} from '../app/play-key';
import {playRoute, type PlayRequest} from '../app/watch';
import {useModel} from './model-context';
import {useNav} from './nav';

/** Each returns an `onPlayKey` that plays the thing it names, once it knows what to play. */
export function usePlayKey() {
  const model = useModel();
  const nav = useNav();
  const reach = (): Reach => ({
    api: model.api,
    replica: model.session!.replica,
    profileId: model.profile!.id,
  });
  const run = (find: () => Promise<PlayRequest | undefined> | PlayRequest) => () => {
    Promise.resolve()
      .then(find)
      .then((r) => r && nav.push(playRoute(r)))
      .catch((e) => model.fail('play.key', e, 'Couldn’t play it.'));
  };
  return {
    title: (id: string) => run(() => titlePlay(reach(), id)),
    video: (v: {id: string; positionMs: number; watched: boolean}) => run(() => videoPlay(v)),
    /** A video known only by whether it resumes, as a search hit. */
    resumable: (id: string, resumes: boolean) => run(() => resumeOrStart(id, resumes)),
    collection: (id: string) => run(() => collectionPlay(reach(), id)),
    playlist: (id: string) => run(() => playlistPlay(reach(), id)),
  };
}
