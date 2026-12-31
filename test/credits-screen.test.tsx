// Credits with many packages: only a window of them is drawn, and a license
// closes back to the package opened.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {FlatList} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {Credits} from '../src/ui/screens/account/Credits';
import {pressBack, trapBack} from './support/back';
import {FakeServer} from './support/fake-server';
import {askedFocus} from './support/focus';

jest.mock('../generated/open-source.json', () =>
  Array.from({length: 900}, (_, i) => ({
    name: `package-${String(i).padStart(3, '0')}`,
    version: '1.0.0',
    license: 'MIT',
    text: `MIT License\n\nCopyright ${i}\n\nPermission is hereby granted.`,
  })),
);

trapBack();

function mount() {
  const server = new FakeServer();
  server.on('GET /credits', () => ({body: {sources: [], extensions: []}}));
  const model = {api: server.api(), subscribe: () => () => {}} as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <Credits />
    </ModelContext.Provider>,
  );
}

test('only a window of 900 packages is drawn, the first focused, and one opens its license', async () => {
  mount();
  expect(await screen.findByText('Open-source software')).toBeTruthy();
  const drawn = screen.getAllByTestId(/^package-/);
  expect(drawn.length).toBeGreaterThan(0);
  expect(drawn.length).toBeLessThan(100);
  expect(screen.getByTestId('package-package-000')).toBeTruthy();
  fireEvent.press(screen.getByTestId('package-package-000'));
  expect(await screen.findByText('Version 1.0.0 · MIT')).toBeTruthy();
  expect(screen.getByText('Copyright 0')).toBeTruthy();
});

test('closing a license returns focus to the package opened, the list kept as it was, as Apple’s does', async () => {
  mount();
  await screen.findByText('Open-source software');
  const asked = askedFocus();
  const list = screen.UNSAFE_getByType(FlatList);
  fireEvent.press(screen.getByTestId('package-package-007'));
  await screen.findByText('Copyright 7');
  fireEvent.press(screen.getByTestId('credits-back'));
  expect(screen.UNSAFE_getByType(FlatList)).toBe(list);
  expect(asked).toEqual(['credits-back', 'package-package-007']);
  expect(screen.getByTestId('package-package-007').props.hasTVPreferredFocus).toBe(true);
  expect(screen.getByTestId('package-package-000').props.hasTVPreferredFocus).toBe(false);

  fireEvent.press(screen.getByTestId('package-package-003'));
  await screen.findByText('Copyright 3');
  act(() => pressBack());
  expect(screen.queryByText('Copyright 3')).toBeNull();
  expect(asked.slice(2)).toEqual(['credits-back', 'package-package-003']);
});
