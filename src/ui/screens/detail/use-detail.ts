import {useEffect, useMemo, useReducer} from 'react';
import {DetailModel, type DetailOptions} from '../../../app/detail';
import type {AppModel} from '../../../app/model';
import {
  WatchRefusal,
  dismiss,
  setAudience,
  setFavorite,
  setWatched,
  type Audience,
} from '../../../app/watch';
import {useSessionModel} from '../../model-context';
import {useReplicaChanges, useWatchChanges} from '../lists/use-live';

/** The page of one title for the active profile, read again as its library changes, and its star and watch states as they do. */
export function useDetail(
  model: AppModel,
  itemId: string,
  snapshot?: DetailOptions['snapshot'],
): DetailModel | undefined {
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const detail = useMemo(
    () =>
      replica && profileId
        ? new DetailModel({api: model.api, replica, profileId, itemId, snapshot})
        : undefined,
    [model, replica, profileId, itemId, snapshot],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!detail) return;
    const off = detail.subscribe(redraw);
    detail.load().catch((e) => model.fail('detail.load', e));
    return off;
  }, [detail, model]);
  const fail = (e: unknown) => model.fail('detail.load', e);
  useReplicaChanges(replica, ['library'], () => detail?.reload().catch(fail));
  useReplicaChanges(replica, ['favorites'], () => detail?.readFavorite().catch(fail));
  useWatchChanges(replica, detail && ((id) => detail.shows(id)), (ids) => {
    detail?.patchWatch(ids).catch((e) => model.fail('detail.load', e));
  });
  return detail;
}

/** The writes a page makes for the active profile; each shows at once and is queued for the server. */
export function useMarks() {
  const model = useSessionModel();
  const session = model.session;
  const profileId = model.profile?.id;
  const run = (context: string, write: () => Promise<void>) =>
    write().catch((e) =>
      e instanceof WatchRefusal
        ? model.tell(e.message)
        : model.fail(context, e, 'Couldn’t save that.'),
    );
  return {
    watched: (ids: string[], watched: boolean) =>
      session && profileId
        ? run('detail.watched', () =>
            setWatched(session.queue, session.replica, profileId, ids, watched),
          )
        : Promise.resolve(),
    dismiss: (id: string) =>
      session && profileId
        ? run('detail.dismiss', () => dismiss(session.queue, profileId, id))
        : Promise.resolve(),
    favorite: (id: string, on: boolean) =>
      session && profileId
        ? run('detail.favorite', () =>
            setFavorite(session.queue, session.replica, profileId, id, on),
          )
        : Promise.resolve(),
    audience: (id: string, audience?: Audience) =>
      session && profileId
        ? run('detail.audience', () => setAudience(session.queue, profileId, id, audience))
        : Promise.resolve(),
  };
}
