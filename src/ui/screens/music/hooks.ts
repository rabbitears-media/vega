import {useCallback, useEffect, useMemo, useState} from 'react';
import {MusicCatalog, NotFound} from '../../../app/music';
import {setFavorite} from '../../../app/watch';
import type {Group} from '../../../sync/replica';
import {useSessionModel} from '../../model-context';
import {useReplicaChanges, useWatchChanges, type Watch} from '../lists/use-live';

/** The catalog of the active profile, over the replica. */
export function useCatalog(): MusicCatalog | undefined {
  const model = useSessionModel();
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  return useMemo(
    () =>
      replica && profileId ? new MusicCatalog({api: model.api, replica, profileId}) : undefined,
    [model, replica, profileId],
  );
}

/** Runs load again, a burst of changes at a time, when the replica changes in one of groups. */
export function useReload(load: () => Promise<unknown>, groups: Group[]) {
  const model = useSessionModel();
  useReplicaChanges(
    model.session?.replica,
    groups,
    () => load().catch((e) => model.fail('music.reload', e)),
    500,
  );
}

export interface Favorites {
  has(id: string): boolean;
  toggle(id: string): void;
}

/** The profile's stars, shown at once as they are put on or taken off. */
export function useFavorites(catalog: MusicCatalog | undefined): Favorites {
  const model = useSessionModel();
  const [ids, setIds] = useState<Set<string>>(new Set());
  const load = useCallback(() => catalog?.favorites().then(setIds) ?? Promise.resolve(), [catalog]);
  useEffect(() => {
    load().catch((e) => model.fail('music.favorites', e));
  }, [load, model]);
  useReload(load, ['favorites']);
  const toggle = useCallback(
    (id: string) => {
      const session = model.session;
      const profileId = model.profile?.id;
      if (!session || !profileId) return;
      setFavorite(session.queue, session.replica, profileId, id, !ids.has(id)).catch((e) =>
        model.fail('music.favorite', e, 'That star couldn’t be saved.'),
      );
    },
    [model, ids],
  );
  return useMemo(() => ({has: (id: string) => ids.has(id), toggle}), [ids, toggle]);
}

/** A detail read from the catalog, read again as the replica changes and as `watch` says its watch states do; not loaded until the first answer, absent when it is not available. */
export function useDetail<T>(
  catalog: MusicCatalog | undefined,
  read: (c: MusicCatalog) => Promise<T>,
  key: string,
  watch?: Watch,
): {value?: T; loaded: boolean} {
  const model = useSessionModel();
  const [state, setState] = useState<{value?: T; loaded: boolean}>({loaded: false});
  const load = useCallback(async () => {
    if (!catalog) return;
    try {
      setState({value: await read(catalog), loaded: true});
    } catch (e) {
      if (!(e instanceof NotFound)) model.fail('music.detail', e);
      setState((s) => ({value: s.value, loaded: true}));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, key, model]);
  useEffect(() => {
    setState({loaded: false});
    load();
  }, [load]);
  useReload(load, ['library']);
  useWatchChanges(model.session?.replica, watch, () => {
    load();
  });
  return state;
}
