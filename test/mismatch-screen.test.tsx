// The page a launch shows when the server answered with what this build can't use.
import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {MismatchScreen} from '../src/ui/screens/ServerScreen';
import {REPLAY_VERSION} from '../src/sync/version';

test('it says which side to update, and offers Try again and Sign out', () => {
  const model = {
    subscribe: () => () => {},
    phase: {
      kind: 'mismatched',
      mismatch: {kind: 'server-behind', host: 'media.example.com', server: '0.59.1'},
    },
    retry: jest.fn(async () => {}),
    signOut: jest.fn(async () => {}),
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <MismatchScreen />
    </ModelContext.Provider>,
  );
  expect(screen.getByText('This server needs an update')).toBeTruthy();
  expect(
    screen.getByText(
      `media.example.com runs Rabbit Ears 0.59.1. This app needs ${REPLAY_VERSION} or later.`,
    ),
  ).toBeTruthy();
  fireEvent.press(screen.getByText('Try again'));
  expect(model.retry).toHaveBeenCalled();
  fireEvent.press(screen.getByText('Sign out'));
  expect(model.signOut).toHaveBeenCalled();
});

test('a server that refuses this build says the app needs an update', () => {
  const model = {
    subscribe: () => () => {},
    phase: {kind: 'mismatched', mismatch: {kind: 'client-behind', host: 'media.example.com'}},
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <MismatchScreen />
    </ModelContext.Provider>,
  );
  expect(screen.getByText('This app needs an update')).toBeTruthy();
  expect(
    screen.getByText(
      'media.example.com no longer supports this version. Update Rabbit Ears to continue.',
    ),
  ).toBeTruthy();
});

test('a plain-http server is marked not encrypted', () => {
  const model = {
    subscribe: () => () => {},
    plain: true,
    phase: {kind: 'mismatched', mismatch: {kind: 'client-behind', host: 'media.example.com'}},
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <MismatchScreen />
    </ModelContext.Provider>,
  );
  expect(screen.getByText('Not encrypted')).toBeTruthy();
});
