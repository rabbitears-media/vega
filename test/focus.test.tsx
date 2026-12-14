// Kepler re-applies hasTVPreferredFocus whenever a Pressable's props change, as
// its focused style does on blur, so a preferred one must stop asking once focused.
import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import {Focusable} from '../src/ui/focus';

test('a preferred Focusable asks for focus only until it first has it', () => {
  render(
    <Focusable preferred testID="f">
      {() => <Text>Seek</Text>}
    </Focusable>,
  );
  const f = () => screen.getByTestId('f');
  expect(f().props.hasTVPreferredFocus).toBe(true);
  fireEvent(f(), 'focus');
  fireEvent(f(), 'blur');
  expect(f().props.hasTVPreferredFocus).toBe(false);
});
