import {createContext, useContext, useEffect, useReducer} from 'react';
import type {AppModel} from '../app/model';

export const ModelContext = createContext<AppModel | undefined>(undefined);

/** The app model, drawing again on each of its changes. */
export function useModel(): AppModel {
  const model = useContext(ModelContext);
  if (!model) throw new Error('No AppModel above this screen.');
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => model.subscribe(redraw), [model]);
  return model;
}
