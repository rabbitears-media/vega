import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {StarButton, Tabs, WatchedButton} from '../src/ui/controls';

test('the watched button names what it sets from its status unless told otherwise', () => {
  const press = jest.fn();
  render(
    <>
      <WatchedButton status="watched" onPress={press} />
      <WatchedButton status="partial" onPress={press} />
      <WatchedButton status="unwatched" label="Mark all" onPress={press} />
    </>,
  );
  expect(screen.getByLabelText('Mark as unwatched')).toBeTruthy();
  expect(screen.getByLabelText('Mark as watched')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Mark all'));
  expect(press).toHaveBeenCalledTimes(1);
});

test('the star button says what it sets, its hint apart from its label', () => {
  const press = jest.fn();
  render(
    <>
      <StarButton on label="Unstar" hint="Takes it out" onPress={press} />
      <StarButton on={false} onPress={press} />
    </>,
  );
  expect(screen.getByLabelText('Unstar').props.accessibilityHint).toBe('Takes it out');
  fireEvent.press(screen.getByLabelText('Favorite'));
  expect(press).toHaveBeenCalledTimes(1);
});

test('a tab row selects the pressed view and asks focus for its preferred one', () => {
  const select = jest.fn();
  render(
    <Tabs
      options={[
        {key: 'a', title: 'Alpha'},
        {key: 'b', title: 'Beta'},
      ]}
      selected="a"
      preferred="b"
      onSelect={select}
    />,
  );
  expect(screen.getByLabelText('Beta').props.hasTVPreferredFocus).toBe(true);
  expect(screen.getByLabelText('Alpha').props.hasTVPreferredFocus).toBe(false);
  fireEvent.press(screen.getByLabelText('Beta'));
  expect(select).toHaveBeenCalledWith('b');
  expect(screen.getByLabelText('Beta').props.accessibilityHint).toBe('Shows Beta');
});
