// Kepler re-applies hasTVPreferredFocus whenever a Pressable's props change, as
// its focused style does on blur, so a preferred one must stop asking once focused.
import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Text} from 'react-native';
import {BarFocus, Focusable} from '../src/ui/focus';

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

// The tab bar switches tabs as focus moves along it; the tab's screen must not
// pull focus off the bar as it shows, or Right never reaches the next tab.
test('a preferred Focusable shown while the bar holds focus waits until preferred again', () => {
  const view = (preferred: boolean) => (
    <BarFocus.Provider value>
      <Focusable preferred={preferred} testID="f">
        {() => <Text>Videos</Text>}
      </Focusable>
    </BarFocus.Provider>
  );
  render(view(true));
  expect(screen.getByTestId('f').props.hasTVPreferredFocus).toBe(false);
  screen.rerender(view(false));
  screen.rerender(view(true));
  expect(screen.getByTestId('f').props.hasTVPreferredFocus).toBe(false);
});
