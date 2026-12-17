// A library tile reads the model once per draw and does not follow its notices.
import {act, render} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {Tile} from '../src/ui/screens/library/Tile';

function fakeModel() {
  const listeners = new Set<() => void>();
  const image = jest.fn((path?: string) =>
    path ? {uri: `https://server.test${path}`} : undefined,
  );
  const model = {
    image,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return {model: model as unknown as AppModel, image, notify: () => listeners.forEach((l) => l())};
}

const tile = (model: AppModel, art: string) => (
  <ModelContext.Provider value={model}>
    <Tile title="Antenna" art={art} onPress={() => {}} />
  </ModelContext.Provider>
);

test('a notice does not redraw the tile, and a new path does', () => {
  const {model, image, notify} = fakeModel();
  const view = render(tile(model, '/a.jpg'));
  expect(image).toHaveBeenCalledTimes(1);

  act(() => notify());
  expect(image).toHaveBeenCalledTimes(1);

  view.rerender(tile(model, '/b.jpg'));
  expect(image).toHaveBeenLastCalledWith('/b.jpg');
});
