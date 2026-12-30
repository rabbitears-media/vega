// The app's root, browsing: the platform's app state decides whether any screen is shown.
import {act, render, screen} from '@testing-library/react-native';
import React from 'react';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {appState} from '@amazon-devices/react-native-kepler';
import type {AppModel} from '../src/app/model';
import {Root} from '../src/ui/App';

jest.mock('../src/ui/Shell', () => {
  const {createElement, useContext} = jest.requireActual('react');
  const {Text} = jest.requireActual('react-native');
  const {Shown} = jest.requireActual('../src/ui/focus');
  return {Shell: () => createElement(Text, null, useContext(Shown) ? 'Shown' : 'Hidden')};
});

afterEach(() => appState('active'));

function draw() {
  const told: boolean[] = [];
  const model = {
    phase: {kind: 'browsing'},
    start: async () => {},
    subscribe: () => () => {},
    setBackground: (b: boolean) => {
      told.push(b);
    },
  } as unknown as AppModel;
  render(<Root model={model} />);
  return told;
}

test('only the background hides every screen, and the model hears each change', async () => {
  const told = draw();
  expect(screen.getByText('Shown')).toBeTruthy();
  await act(async () => appState('background'));
  expect(screen.getByText('Hidden')).toBeTruthy();
  await act(async () => appState('inactive'));
  expect(screen.getByText('Shown')).toBeTruthy();
  await act(async () => appState('background'));
  await act(async () => appState('active'));
  expect(screen.getByText('Shown')).toBeTruthy();
  expect(told).toEqual([false, true, false, true, false]);
});

test('an app started in the background shows nothing until it comes forward', async () => {
  appState('background');
  const told = draw();
  expect(screen.getByText('Hidden')).toBeTruthy();
  await act(async () => appState('active'));
  expect(screen.getByText('Shown')).toBeTruthy();
  expect(told).toEqual([true, false]);
});
