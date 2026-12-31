// A screen's reads of the replica: drawn once, then again, a burst at a time,
// as the groups it names change. Watch states and progress are not groups a
// screen names: it says how a change to them reaches it, as a Watch. A screen
// not shown reads nothing; shown again, it reads once for what it missed.
import {useCallback, useContext, useEffect, useRef, useState} from 'react';
import type {AppModel} from '../../../app/model';
import {Gate, gated, onWatch} from '../../../app/watch-changes';
import type {Group, Replica} from '../../../sync/replica';
import {Shown} from '../../focus';

const BURST_MS = 300;

/**
 * How a change to the active profile's watch states reaches a screen: 'aggregate'
 * for what derives from them across many items, read at most once a minute; a
 * function for what shows only some items, which says whether id is one; none
 * for what does not derive from them.
 */
export type Watch = 'aggregate' | ((id: string) => boolean) | undefined;

/** A gate open while the screen it is used in is shown. */
export function useShownGate(): Gate {
  const shown = useContext(Shown);
  const [gate] = useState(() => new Gate(shown));
  useEffect(() => gate.set(shown), [gate, shown]);
  return gate;
}

/** Calls run, with the ids changed when the screen shows items, as watch says a change reaches it. */
export function useWatchChanges(
  replica: Replica | undefined,
  watch: Watch,
  run: (ids: string[] | undefined) => void,
) {
  const kind = watch === undefined ? 'none' : watch === 'aggregate' ? 'aggregate' : 'items';
  const latest = useRef({watch, run});
  latest.current = {watch, run};
  const gate = useShownGate();
  useEffect(() => {
    if (!replica || kind === 'none') return;
    if (kind === 'aggregate')
      return onWatch(replica, {aggregate: () => latest.current.run(undefined)}, gated(gate));
    return onWatch(
      replica,
      {
        shows: (id) => {
          const w = latest.current.watch;
          return typeof w === 'function' && w(id);
        },
        item: (ids) => latest.current.run(ids),
      },
      gated(gate),
    );
  }, [replica, kind, gate]);
}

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
  const gate = useShownGate();
  useEffect(() => {
    if (!replica) return;
    const clock = gated(gate);
    let cancel: (() => void) | undefined;
    const off = replica.subscribe((g) => {
      if (!watched.split(',').includes(g)) return;
      cancel?.();
      cancel = clock.wait(ms, () => latest.current());
    });
    return () => {
      off();
      cancel?.();
    };
  }, [replica, watched, ms, gate]);
}

/** A screen's reaction to watch changes; its items change in place, by patch, when it has one. */
export interface WatchOf<T> {
  watch: (value: T | undefined) => Watch;
  /** The value with the watch states of ids read again, in place of reading all of it. */
  patch?: (replica: Replica, profileId: string, value: T, ids: string[]) => Promise<T>;
}

/**
 * What load answers for the active profile, read again when key changes or
 * the replica changes in groups, or as `watching` says a change to its watch
 * states does. `loaded` turns true at the first answer or failure; a failure
 * is reported and leaves what was drawn.
 */
export function useLive<T>(
  model: AppModel,
  load: (replica: Replica, profileId: string) => Promise<T>,
  groups: Group[],
  key: string,
  watching?: WatchOf<T>,
): {value: T | undefined; loaded: boolean; reload: () => void} {
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const [state, setState] = useState<{value?: T; loaded: boolean}>({loaded: false});
  /** The state set last, drawn or not yet. */
  const asked = useRef(state);
  const run = useRef(0);
  /**
   * The value made last, by a reload or a patch, undefined when that failed:
   * what a patch begun since patches, though it lands later.
   */
  const made = useRef<Promise<T | undefined>>(Promise.resolve(undefined));
  const loader = useRef(load);
  loader.current = load;
  const reload = useCallback(() => {
    if (!replica || !profileId) return;
    const mine = ++run.current;
    const loading = loader.current(replica, profileId);
    made.current = loading.catch(() => undefined);
    loading.then(
      (value) => {
        const now = asked.current;
        // A read answering as the last, a boolean or null kept, say, draws nothing again.
        if (mine === run.current && !(now.loaded && Object.is(now.value, value)))
          setState((asked.current = {value, loaded: true}));
      },
      (e) => {
        model.fail('lists.load', e);
        if (mine === run.current) setState((asked.current = {...asked.current, loaded: true}));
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
  const latest = useRef({state, watching});
  latest.current = {state, watching};
  useWatchChanges(replica, watching?.watch(state.value), (ids) => {
    const {state: now, watching: w} = latest.current;
    const patch = w?.patch;
    const drawn = now.value;
    if (!ids || !patch || drawn === undefined || !replica || !profileId) return reload();
    const mine = run.current;
    const patching = made.current.then((value) => patch(replica, profileId, value ?? drawn, ids));
    made.current = patching.catch(() => undefined);
    patching.then(
      (value) => mine === run.current && setState((asked.current = {value, loaded: true})),
      (e) => model.fail('lists.load', e),
    );
  });
  return {value: state.value, loaded: state.loaded, reload};
}
