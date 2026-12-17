import {createContext, useContext, useEffect, useReducer} from 'react';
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
