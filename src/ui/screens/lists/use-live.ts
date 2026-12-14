// A screen's reads of the replica: drawn once, then again, a burst at a time,
// as the groups it names change.
import {useCallback, useEffect, useRef, useState} from 'react';
import type {AppModel} from '../../../app/model';
import type {Group, Replica} from '../../../sync/replica';

const BURST_MS = 300;

export function useLive<T>(
  model: AppModel,
  load: (replica: Replica, profileId: string) => Promise<T>,
  groups: Group[],
  key: string,
): {value: T | undefined; reload: () => void} {
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const [value, setValue] = useState<T>();
  const run = useRef(0);
  const loader = useRef(load);
  loader.current = load;
  const stale = useCallback(() => {
    run.current++;
  }, []);
  const reload = useCallback(() => {
    if (!replica || !profileId) return;
    const mine = ++run.current;
    loader
      .current(replica, profileId)
      .then((v) => mine === run.current && setValue(() => v))
      .catch((e) => model.fail('lists.load', e));
  }, [replica, profileId, model]);
  useEffect(() => {
    reload();
    if (!replica) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = replica.subscribe((g) => {
      if (!groups.includes(g)) return;
      clearTimeout(timer);
      timer = setTimeout(reload, BURST_MS);
    });
    return () => {
      off();
      clearTimeout(timer);
      stale();
    };
    // groups is a constant list at each call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replica, profileId, key, reload, stale]);
  return {value, reload};
}
