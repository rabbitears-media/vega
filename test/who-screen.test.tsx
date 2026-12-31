// Who's watching: the household line, signing out, and the PIN pad.
import {ApiError} from '@rabbit-ears/core';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel, Profile} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {WhoScreen} from '../src/ui/screens/WhoScreen';
import {pressBack, trapBack} from './support/back';
import {uid} from './support/fixture';

const avery = {id: uid(1), name: 'Avery', kind: 'adult', hasPin: true} as Profile;
const sam = {id: uid(3), name: 'Sam', kind: 'kid', hasPin: false} as Profile;

trapBack();

const helgas = {id: uid(7), name: 'The Helgas', adultId: avery.id};

/** me: the kept Me, its household and the signed-in account; null when none is kept. */
function mount(
  extra: Partial<AppModel> = {},
  me: {household?: typeof helgas; account: Profile} | null = {household: helgas, account: avery},
) {
  const model = {
    subscribe: () => () => {},
    phase: {kind: 'who'},
    profiles: [avery, sam],
    me: me ?? undefined,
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
  expect(screen.getByText('This Fire TV is in The Helgas.')).toBeTruthy();
  fireEvent.press(screen.getByText('Sign in as someone else'));
  expect(model.signOut).toHaveBeenCalled();
});

test('a household not known is named by the owner, a name ending in s taking ’ alone, as on the PIN pad', () => {
  const james = {id: uid(2), name: 'James', kind: 'adult', hasPin: true} as Profile;
  mount({profiles: [james]}, {account: james});
  expect(screen.getByText('This Fire TV is in James’ household.')).toBeTruthy();
  fireEvent.press(screen.getByTestId('profile-James'));
  expect(screen.getByText('Enter James’ PIN')).toBeTruthy();
});

test('a device that keeps no Me says “your”', () => {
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

test('the remote’s Back leaves the PIN pad for the profiles, and a stale error goes with it', async () => {
  const choose = jest.fn().mockRejectedValue(new ApiError('No.', 403));
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  for (const k of ['1', '2', '3', '4']) fireEvent.press(screen.getByLabelText(k));
  expect(await screen.findByText('That PIN isn’t right.')).toBeTruthy();
  act(() => pressBack());
  expect(screen.getByText('Who’s watching?')).toBeTruthy();
  expect(screen.queryByText('That PIN isn’t right.')).toBeNull();
});

test('the on-screen Back clears a wrong PIN too', async () => {
  const choose = jest.fn().mockRejectedValue(new ApiError('No.', 403));
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  for (const k of ['1', '2', '3', '4']) fireEvent.press(screen.getByLabelText(k));
  await screen.findByText('That PIN isn’t right.');
  fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.queryByText('That PIN isn’t right.')).toBeNull();
});

test('a locked profile says so, as the other clients do', async () => {
  const choose = jest.fn().mockRejectedValue(new ApiError('Locked.', 403, [], 'pin_locked'));
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  for (const k of ['1', '2', '3', '4']) fireEvent.press(screen.getByLabelText(k));
  expect(await screen.findByText('Too many tries. Try again in 15 minutes.')).toBeTruthy();
});

test('a plain-http server is marked not encrypted, as Apple marks it', () => {
  mount({plain: true});
  expect(screen.getByText('Not encrypted')).toBeTruthy();
  screen.unmount();
  mount({plain: false});
  expect(screen.queryByText('Not encrypted')).toBeNull();
});

const typePin = (pin: string) => {
  for (const k of pin) fireEvent.press(screen.getByLabelText(k));
};

test('while a PIN is checked its four dots stay and the keys send nothing more, as Apple’s pad does', () => {
  const choose = jest.fn(() => new Promise<void>(() => {}));
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  typePin('1234');
  expect(screen.getByLabelText('4 of 4 digits entered')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Delete'));
  typePin('5678');
  expect(choose).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('4 of 4 digits entered')).toBeTruthy();
});

test('a wrong PIN clears the dots for another try', async () => {
  const choose = jest.fn().mockRejectedValue(new ApiError('No.', 403));
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  typePin('1234');
  await screen.findByText('That PIN isn’t right.');
  expect(screen.getByLabelText('0 of 4 digits entered')).toBeTruthy();
  typePin('5678');
  expect(choose).toHaveBeenLastCalledWith(avery, '5678');
});

test('once the server locks the PIN, the keys send nothing more', async () => {
  const choose = jest.fn().mockRejectedValue(new ApiError('Locked.', 403, [], 'pin_locked'));
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  typePin('1234');
  await screen.findByText('Too many tries. Try again in 15 minutes.');
  typePin('5678');
  expect(choose).toHaveBeenCalledTimes(1);
});

test('a launch that remembers a PIN profile opens on its pad, and Back leaves it for the faces', () => {
  mount({phase: {kind: 'who', pin: avery}});
  expect(screen.getByText('Enter Avery’s PIN')).toBeTruthy();
  act(() => pressBack());
  expect(screen.getByText('Who’s watching?')).toBeTruthy();
});

test('a PIN answer that lands after Back is dropped, as Apple’s pad drops it', async () => {
  let refuse!: () => void;
  const choose = jest.fn(
    () => new Promise<void>((_, reject) => (refuse = () => reject(new ApiError('No.', 403)))),
  );
  mount({choose});
  fireEvent.press(screen.getByTestId('profile-Avery'));
  typePin('1234');
  act(() => pressBack());
  await act(async () => refuse());
  expect(screen.getByText('Who’s watching?')).toBeTruthy();
  expect(screen.queryByText('That PIN isn’t right.')).toBeNull();
});
