// A library tile reads the model once per draw and does not follow its notices.
import {act, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {Icon} from '../src/ui/icon';
import {colors} from '../src/ui/theme';
import {Tile, WatchDot} from '../src/ui/screens/library/Tile';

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

test('the watch mark draws its step in the accent, named by how much is watched, and none at 100', () => {
  for (const [step, icon, label] of [
    [0, 'circle-filled', 'Unwatched'],
    [5, 'circle-wedge-5', '5% watched'],
    [70, 'circle-wedge-70', '70% watched'],
  ] as const) {
    const view = render(<WatchDot step={step} />);
    const [drawn] = view.UNSAFE_getAllByType(Icon);
    expect([drawn.props.name, drawn.props.color]).toEqual([icon, colors.accent]);
    expect(screen.getByLabelText(label)).toBeTruthy();
    view.unmount();
  }
  expect(render(<WatchDot step={100} />).toJSON()).toBeNull();
  expect(render(<WatchDot />).toJSON()).toBeNull();
});
