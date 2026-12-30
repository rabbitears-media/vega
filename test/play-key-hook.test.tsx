// The play keys read the model when pressed, so a tile holding one does not follow the model.
import {render} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {usePlayKey} from '../src/ui/play-key';

function Tile() {
  usePlayKey();
  return null;
}

test('a tile with a play key listens to no model change', () => {
  const listeners = new Set<() => void>();
  const model = {
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <Tile />
    </ModelContext.Provider>,
  );
  expect(listeners.size).toBe(0);
});
