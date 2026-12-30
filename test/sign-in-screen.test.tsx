// The link screen: the countdown ticks without the code's picture being drawn again.
import {act, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Image} from 'react-native';
import type {AppModel} from '../src/app/model';
import type {Found} from '../src/app/server';
import {ModelContext} from '../src/ui/model-context';
import {SignInScreen} from '../src/ui/screens/SignInScreen';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';

const found = {base: BASE, health: {}} as unknown as Found;

afterEach(() => jest.useRealTimers());

test('each second the countdown changes and the QR picture keeps its source', async () => {
  jest.useFakeTimers({now: new Date('2030-01-01T00:00:00Z')});
  const server = new FakeServer().queue('POST /device-links', {
    status: 201,
    body: {
      id: uid(9),
      code: 'K7QX2M',
      link: `${BASE}/link`,
      pollToken: 'poll',
      expiresAt: '2030-01-01T00:10:00Z',
    },
  });
  const model = {anonymous: () => server.api(), subscribe: () => () => {}} as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <SignInScreen found={found} />
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('K7QX2M')).toBeTruthy();
  const before = screen.UNSAFE_getByType(Image).props.source;
  expect(screen.getByText(/expires in 9:59/)).toBeTruthy();
  act(() => jest.advanceTimersByTime(1000));
  expect(screen.getByText(/expires in 9:58/)).toBeTruthy();
  expect(screen.UNSAFE_getByType(Image).props.source).toBe(before);
});
