// A Lucide icon draws its listed shapes as Lucide strokes them, in the icon's color.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {Path, Rect} from '@amazon-devices/react-native-svg';
import {render} from '@testing-library/react-native';
import React from 'react';
import {Icon} from '../src/ui/icon';

const stroke = {
  stroke: '#123456',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
};

test('an icon draws its shapes stroked in its color', () => {
  const {UNSAFE_getAllByType} = render(<Icon name="chevron-left" color="#123456" />);
  expect(UNSAFE_getAllByType(Path).map((s) => s.props)).toEqual([
    {d: 'm15 18-6-6 6-6', fill: 'none', ...stroke},
  ]);
});

test('a filled icon fills its closed shapes in its color and keeps the stroke', () => {
  const square = render(<Icon name="square-filled" color="#123456" />);
  expect(square.UNSAFE_getAllByType(Rect).map((s) => s.props)).toEqual([
    {width: '18', height: '18', x: '3', y: '3', rx: '2', fill: '#123456', ...stroke},
  ]);
  const skip = render(<Icon name="skip-forward-filled" color="#123456" />);
  expect(skip.UNSAFE_getAllByType(Path).map((s) => s.props.fill)).toEqual(['none', '#123456']);
});
