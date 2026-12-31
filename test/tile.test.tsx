// Tiles and art read the model once per draw and do not follow its notices.
import {act, render, screen} from '@testing-library/react-native';
import React from 'react';
import {StyleSheet, View} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {Icon} from '../src/ui/icon';
import {colors} from '../src/ui/theme';
import {Tile, WatchDot} from '../src/ui/screens/library/Tile';
import {Art as DetailArt} from '../src/ui/screens/detail/parts';
import {Art as MusicArt} from '../src/ui/screens/music/parts';
import {VideoArt} from '../src/ui/screens/youtube/parts';
import {useMusicPlayKey} from '../src/ui/play-key';
import type {Video} from '../src/app/youtube';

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

const ARTS: [string, (art: string) => React.ReactElement][] = [
  ['library tile', (art) => <Tile title="Antenna" art={art} onPress={() => {}} />],
  [
    'YouTube art',
    (art) => <VideoArt video={{title: 'Antenna', posterUrl: art} as Video} style={{}} />,
  ],
  ['music art', (art) => <MusicArt path={art} size={100} />],
  ['detail art', (art) => <DetailArt path={art} style={{}} />],
];

test.each(ARTS)('a notice does not redraw the %s, and a new path does', (_, draw) => {
  const {model, image, notify} = fakeModel();
  const tile = (m: AppModel, art: string) => (
    <ModelContext.Provider value={m}>{draw(art)}</ModelContext.Provider>
  );
  const view = render(tile(model, '/a.jpg'));
  expect(image).toHaveBeenCalledTimes(1);

  act(() => notify());
  expect(image).toHaveBeenCalledTimes(1);

  view.rerender(tile(model, '/b.jpg'));
  expect(image).toHaveBeenLastCalledWith('/b.jpg');
});

test('a notice does not redraw what holds the music Play key', () => {
  const {model, notify} = fakeModel();
  let draws = 0;
  function Holder() {
    useMusicPlayKey();
    draws++;
    return null;
  }
  render(
    <ModelContext.Provider value={model}>
      <Holder />
    </ModelContext.Provider>,
  );
  act(() => notify());
  expect(draws).toBe(1);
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

test('a watched title with a position draws its progress bar, as on Apple', () => {
  const view = render(
    <ModelContext.Provider value={fakeModel().model}>
      <Tile title="Antenna" step={100} progress={0.4} onPress={() => {}} />
    </ModelContext.Provider>,
  );
  const bar = view
    .UNSAFE_getAllByType(View)
    .find((v) => StyleSheet.flatten(v.props.style)?.width === '40%');
  expect(bar).toBeTruthy();
});
