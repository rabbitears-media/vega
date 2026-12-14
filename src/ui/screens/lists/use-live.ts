// A screen's reads of the replica: drawn once, then again, a burst at a time,
// as the groups it names change.
import {useCallback, useEffect, useRef, useState} from 'react';
import type {AppModel} from '../../../app/model';
import type {Group, Replica} from '../../../sync/replica';

const BURST_MS = 300;

/** Calls run once a burst of commits in one of groups has passed. */
export function useReplicaChanges(
  replica: Replica | undefined,
  groups: Group[],
  run: () => void,
  ms = BURST_MS,
) {
  const latest = useRef(run);
  latest.current = run;
  const watched = groups.join();
  useEffect(() => {
    if (!replica) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = replica.subscribe((g) => {
      if (!watched.split(',').includes(g)) return;
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), ms);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [replica, watched, ms]);
}

/**
 * What load answers for the active profile, read again when key changes or
 * the replica changes in groups. `loaded` turns true at the first answer or
 * failure; a failure is reported and leaves what was drawn.
 */
export function useLive<T>(
  model: AppModel,
  load: (replica: Replica, profileId: string) => Promise<T>,
  groups: Group[],
  key: string,
): {value: T | undefined; loaded: boolean; reload: () => void} {
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const [state, setState] = useState<{value?: T; loaded: boolean}>({loaded: false});
  const run = useRef(0);
  const loader = useRef(load);
  loader.current = load;
  const reload = useCallback(() => {
    if (!replica || !profileId) return;
    const mine = ++run.current;
    loader.current(replica, profileId).then(
      (value) => mine === run.current && setState({value, loaded: true}),
      (e) => {
        model.fail('lists.load', e);
        if (mine === run.current) setState((s) => ({...s, loaded: true}));
      },
    );
  }, [replica, profileId, model]);
  useEffect(() => {
    reload();
    const runs = run;
    return () => {
      runs.current++;
    };
  }, [key, reload]);
  useReplicaChanges(replica, groups, reload);
  return {value: state.value, loaded: state.loaded, reload};
}
