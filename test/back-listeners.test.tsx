// A menu or list that closes on the remote's Back registers once however often it is drawn
// again, so it keeps its place among the listeners, and closes with the latest callback.
import {render} from '@testing-library/react-native';
import React from 'react';
import {BackHandler} from 'react-native';
import {Shown} from '../src/ui/focus';
import {Choices} from '../src/ui/screens/detail/parts';
import {Panel} from '../src/ui/screens/library/Menu';
import {pressBack, trapBack} from './support/back';

trapBack();
beforeEach(() => (BackHandler.addEventListener as jest.Mock).mockClear());

const registrations = () => (BackHandler.addEventListener as jest.Mock).mock.calls.length;

test('a Panel registers Back once across draws and closes with the latest onClose', () => {
  const first = jest.fn();
  const latest = jest.fn();
  const r = render(<Panel onClose={() => first()}>{null}</Panel>);
  r.rerender(<Panel onClose={() => latest()}>{null}</Panel>);
  expect(registrations()).toBe(1);
  pressBack();
  expect(latest).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});

test('a Panel kept under another screen leaves Back to the screen shown', () => {
  const close = jest.fn();
  render(
    <Shown.Provider value={false}>
      <Panel onClose={close}>{null}</Panel>
    </Shown.Provider>,
  );
  expect(registrations()).toBe(0);
});

test('Choices register Back once across draws and close with the latest onClose', () => {
  const first = jest.fn();
  const latest = jest.fn();
  const r = render(<Choices title="More" rows={[]} onClose={() => first()} />);
  r.rerender(<Choices title="More" rows={[]} onClose={() => latest()} />);
  expect(registrations()).toBe(1);
  pressBack();
  expect(latest).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});
