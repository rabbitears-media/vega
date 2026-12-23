// The watched and star buttons' marks: the Lucide icon each state draws.
import {render} from '@testing-library/react-native';
import React from 'react';
import {Icon} from '../src/ui/icon';
import {StarButton, WatchedButton} from '../src/ui/controls';

const drawn = (ui: React.ReactElement) =>
  render(ui)
    .UNSAFE_getAllByType(Icon)
    .map((i) => i.props.name);

test('the watched button draws a filled dot, a left-shaded circle and a ring', () => {
  expect(drawn(<WatchedButton status="unwatched" onPress={() => {}} />)).toEqual(['circle-filled']);
  expect(drawn(<WatchedButton status="partial" onPress={() => {}} />)).toEqual([
    'contrast-filled-mirrored',
  ]);
  expect(drawn(<WatchedButton status="watched" onPress={() => {}} />)).toEqual(['circle']);
});

test('the star button draws a solid star while on and an outline while off', () => {
  expect(drawn(<StarButton on onPress={() => {}} />)).toEqual(['star-filled']);
  expect(drawn(<StarButton on={false} onPress={() => {}} />)).toEqual(['star']);
});
