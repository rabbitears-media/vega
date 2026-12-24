// The watched and star buttons' marks: the Lucide icon each state draws.
import {render} from '@testing-library/react-native';
import React from 'react';
import {Icon} from '../src/ui/icon';
import {StarButton, WatchedButton} from '../src/ui/controls';
import {colors} from '../src/ui/theme';

const icons = (ui: React.ReactElement) => render(ui).UNSAFE_getAllByType(Icon);
const drawn = (ui: React.ReactElement) => icons(ui).map((i) => i.props.name);

test('the watched button draws its step in the accent, and at 100 the ring an unset star draws', () => {
  const as = (step: number) => {
    const [icon] = icons(<WatchedButton step={step} onPress={() => {}} />);
    return [icon.props.name, icon.props.color];
  };
  expect(as(0)).toEqual(['circle-filled', colors.accent]);
  expect(as(5)).toEqual(['circle-wedge-5', colors.accent]);
  expect(as(65)).toEqual(['circle-wedge-65', colors.accent]);
  expect(as(95)).toEqual(['circle-wedge-95', colors.accent]);
  const [star] = icons(<StarButton on={false} onPress={() => {}} />);
  expect(as(100)).toEqual(['circle', star.props.color]);
  expect(star.props.color).not.toBe(colors.accent);
});

test('the star button draws a solid star while on and an outline while off', () => {
  expect(drawn(<StarButton on onPress={() => {}} />)).toEqual(['star-filled']);
  expect(drawn(<StarButton on={false} onPress={() => {}} />)).toEqual(['star']);
});
