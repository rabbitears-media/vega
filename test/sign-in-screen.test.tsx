// The sign-in pages: the link screen's countdown ticks without the code's
// picture being drawn again, and the remote's Back returns to the server.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import {Image} from 'react-native';
import type {AppModel} from '../src/app/model';
import type {Found} from '../src/app/server';
import {ModelContext} from '../src/ui/model-context';
import {ServerScreen, UnencryptedScreen} from '../src/ui/screens/ServerScreen';
import {SignInScreen} from '../src/ui/screens/SignInScreen';
import {pressBack, trapBack} from './support/back';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';

const found = {base: BASE, health: {}} as unknown as Found;

trapBack();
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

function mount(screenEl: React.ReactElement, extra: object = {}) {
  const server = new FakeServer();
  const model = {
    anonymous: () => server.api(),
    subscribe: () => () => {},
    signOut: jest.fn(async () => {}),
    ...extra,
  } as unknown as AppModel;
  render(<ModelContext.Provider value={model}>{screenEl}</ModelContext.Provider>);
  return model;
}

test('the remote’s Back on the link and password pages goes back to the server, as Apple’s does', () => {
  const linking = mount(<SignInScreen found={found} />);
  act(() => pressBack());
  expect(linking.signOut).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByText('Sign in with a password instead'));
  act(() => pressBack());
  expect(linking.signOut).toHaveBeenCalledTimes(2);
});

test('the remote’s Back on the unencrypted warning goes back to the server', () => {
  const model = mount(<UnencryptedScreen />, {phase: {kind: 'unencrypted', found}});
  act(() => pressBack());
  expect(model.signOut).toHaveBeenCalled();
});

test('the link and password pages of a plain-http server say it is not encrypted, as Apple’s do', () => {
  mount(<SignInScreen found={{...found, encrypted: false}} />);
  expect(screen.getByText('Not encrypted')).toBeTruthy();
  fireEvent.press(screen.getByText('Sign in with a password instead'));
  expect(screen.getByText('Not encrypted')).toBeTruthy();
  screen.unmount();
  mount(<SignInScreen found={{...found, encrypted: true}} />);
  expect(screen.queryByText('Not encrypted')).toBeNull();
  fireEvent.press(screen.getByText('Sign in with a password instead'));
  expect(screen.queryByText('Not encrypted')).toBeNull();
});

test('the keyboard’s Done signs in once, and only with both fields, as the button does', () => {
  const signInWithPassword = jest.fn(() => new Promise<void>(() => {}));
  mount(<SignInScreen found={found} />, {signInWithPassword});
  fireEvent.press(screen.getByText('Sign in with a password instead'));
  const password = screen.getByLabelText('Password');
  fireEvent.changeText(password, 'secret-secret');
  fireEvent(password, 'submitEditing');
  expect(signInWithPassword).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Email'), 'a@example.com');
  fireEvent(password, 'submitEditing');
  fireEvent(password, 'submitEditing');
  expect(signInWithPassword).toHaveBeenCalledTimes(1);
});

test('the keyboard’s Done checks an address once, and none while it is empty, as the button does', async () => {
  const send = jest.fn(() => new Promise<Response>(() => {}));
  mount(<ServerScreen />, {send});
  const address = screen.getByTestId('server-address');
  fireEvent(address, 'submitEditing');
  await act(async () => {});
  expect(screen.queryByText('That isn’t a server address.')).toBeNull();
  fireEvent.changeText(address, 'media.example.com');
  fireEvent(address, 'submitEditing');
  await act(async () => {});
  const asked = send.mock.calls.length;
  expect(asked).toBeGreaterThan(0);
  fireEvent(address, 'submitEditing');
  await act(async () => {});
  expect(send).toHaveBeenCalledTimes(asked);
});
