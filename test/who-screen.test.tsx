// Who's watching: the household line, signing out, and the PIN pad.
import {ApiError} from '@rabbit-ears/core';
import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel, Profile} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {WhoScreen} from '../src/ui/screens/WhoScreen';
import {uid} from './support/fixture';

const avery = {id: uid(1), name: 'Avery', kind: 'adult', hasPin: true} as Profile;
const sam = {id: uid(3), name: 'Sam', kind: 'kid', hasPin: false} as Profile;

function mount(extra: Partial<AppModel> = {}, household: string | null = 'Rivera') {
  const model = {
    subscribe: () => () => {},
    profiles: [avery, sam],
    me: household ? {household: {id: uid(7), name: household}} : undefined,
    choose: jest.fn(async () => {}),
    signOut: jest.fn(async () => {}),
    ...extra,
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <WhoScreen />
    </ModelContext.Provider>,
  );
  return model;
}

test('it names the household this Fire TV is in, and signing in as someone else signs out', () => {
  const model = mount();
  expect(screen.getByText('This Fire TV is in Rivera’s household.')).toBeTruthy();
  fireEvent.press(screen.getByText('Sign in as someone else'));
  expect(model.signOut).toHaveBeenCalled();
});

test('a name ending in s takes ’ alone, in the household line and on the PIN pad', () => {
  const james = {id: uid(2), name: 'James', kind: 'adult', hasPin: true} as Profile;
  mount({profiles: [james]}, 'The Riveras');
  expect(screen.getByText('This Fire TV is in The Riveras’ household.')).toBeTruthy();
  fireEvent.press(screen.getByTestId('profile-James'));
  expect(screen.getByText('Enter James’ PIN')).toBeTruthy();
});

test('a device without a household name says “your”', () => {
  mount({}, null);
  expect(screen.getByText('This Fire TV is in your household.')).toBeTruthy();
});

test('a profile without a PIN is chosen at once', () => {
  const model = mount();
  fireEvent.press(screen.getByTestId('profile-Sam'));
  expect(model.choose).toHaveBeenCalledWith(sam, undefined);
});

test('a PIN profile asks for four digits, sent on the fourth, and a wrong PIN is shown', async () => {
  const choose = jest.fn().mockRejectedValue(new ApiError('No.', 403));
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  expect(screen.getByText('Enter Avery’s PIN')).toBeTruthy();
  for (const k of ['1', '2', '3']) fireEvent.press(screen.getByLabelText(k));
  expect(choose).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('4'));
  expect(choose).toHaveBeenCalledWith(avery, '1234');
  expect(await screen.findByText('That PIN isn’t right.')).toBeTruthy();
});

test('Delete takes back the last digit', () => {
  const choose = jest.fn();
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  for (const k of ['1', '2']) fireEvent.press(screen.getByLabelText(k));
  fireEvent.press(screen.getByLabelText('Delete'));
  for (const k of ['3', '4', '5']) fireEvent.press(screen.getByLabelText(k));
  expect(choose).toHaveBeenCalledWith(avery, '1345');
});

test('Back leaves the PIN pad for the profiles', () => {
  mount();
  fireEvent.press(screen.getByTestId('profile-Avery'));
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.getByText('Who’s watching?')).toBeTruthy();
});
