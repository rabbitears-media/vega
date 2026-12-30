// Credits with many packages: only a window of them is drawn.
import {fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {Credits} from '../src/ui/screens/account/Credits';
import {FakeServer} from './support/fake-server';

jest.mock('../generated/open-source.json', () =>
  Array.from({length: 900}, (_, i) => ({
    name: `package-${String(i).padStart(3, '0')}`,
    version: '1.0.0',
    license: 'MIT',
    text: `MIT License\n\nCopyright ${i}\n\nPermission is hereby granted.`,
  })),
);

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
