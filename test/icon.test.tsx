// A Lucide icon draws its listed shapes as Lucide strokes them, in the icon's color.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {Path, Rect} from '@amazon-devices/react-native-svg';
import {render} from '@testing-library/react-native';
import React from 'react';
import {Icon} from '../src/ui/icon';

const stroke = {
  fill: 'none',
  stroke: '#123456',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
};

test('a Lucide icon draws its shapes stroked in its color', () => {
  const {UNSAFE_getAllByType} = render(<Icon name="lucide:tv" color="#123456" />);
  expect(UNSAFE_getAllByType(Path).map((s) => s.props)).toEqual([{d: 'm17 2-5 5-5-5', ...stroke}]);
  expect(UNSAFE_getAllByType(Rect).map((s) => s.props)).toEqual([
    {width: '20', height: '15', x: '2', y: '7', rx: '2', ...stroke},
  ]);
});

test('a filled Lucide icon fills its closed shapes in its color', () => {
  const {UNSAFE_getAllByType} = render(<Icon name="lucide:play-filled" color="#123456" />);
  expect(UNSAFE_getAllByType(Path).map((s) => s.props.fill)).toEqual(['#123456']);
});
