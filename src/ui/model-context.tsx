import {createContext, useContext, useEffect, useReducer, useRef} from 'react';
import type {AppModel} from '../app/model';

export const ModelContext = createContext<AppModel | undefined>(undefined);

/** The app model, read as it is now: the caller draws again only for its own reasons. */
export function useStaticModel(): AppModel {
  const model = useContext(ModelContext);
  if (!model) throw new Error('No AppModel above this screen.');
  return model;
}

/** The app model, drawing again on each of its changes. */
export function useModel(): AppModel {
  const model = useStaticModel();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => model.subscribe(redraw), [model]);
  return model;
}

const sessionOf = (m: AppModel) => [m.session?.replica, m.profile?.id, m.profile?.kind];

/**
 * The app model, drawing again only when the replica or the active profile's id or kind
 * changes: what a screen built over the replica for one profile depends on.
 */
export function useSessionModel(): AppModel {
  const model = useStaticModel();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const drawn = useRef(sessionOf(model));
  drawn.current = sessionOf(model);
  useEffect(() => {
    const check = () => sessionOf(model).some((x, i) => x !== drawn.current[i]) && redraw();
    check();
    return model.subscribe(check);
  }, [model]);
  return model;
}
