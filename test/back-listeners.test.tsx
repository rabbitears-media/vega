// A menu or list that closes on the remote's Back registers once however often it is drawn
// again, so it keeps its place among the listeners, and closes with the latest callback.
import {act, render} from '@testing-library/react-native';
import React, {useState} from 'react';
import {BackHandler} from 'react-native';
import {Shown} from '../src/ui/focus';
import {NavProvider, useNav, useStack} from '../src/ui/nav';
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

test('Choices kept under another screen leave Back to the screen shown, until shown again', () => {
  const close = jest.fn();
  const view = (shown: boolean) => (
    <Shown.Provider value={shown}>
      <Choices title="More" rows={[]} onClose={close} />
    </Shown.Provider>
  );
  const r = render(view(false));
  pressBack();
  expect(close).not.toHaveBeenCalled();
  r.rerender(view(true));
  pressBack();
  expect(close).toHaveBeenCalledTimes(1);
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

test('a Panel opened over the navigator keeps Back as the navigator draws again', () => {
  const closed = jest.fn();
  const root = jest.fn(() => true);
  let open = () => {};
  let push = () => {};
  function Owner() {
    const nav = useNav();
    const [shown, setShown] = useState(false);
    open = () => setShown(true);
    push = () => nav.push({name: 'detail'});
    return shown ? <Panel onClose={closed}>{null}</Panel> : null;
  }
  // Shell passes a new onRootBack each time it draws.
  const tree = () => (
    <NavProvider onRootBack={() => root()}>
      <Owner />
    </NavProvider>
  );
  const r = render(tree());
  act(() => push());
  act(() => open());
  r.rerender(tree());
  pressBack();
  expect(closed).toHaveBeenCalledTimes(1);
  expect(root).not.toHaveBeenCalled();
});

test('the navigator pops with the latest stack and leaves the root to the latest onRootBack', () => {
  const first = jest.fn(() => true);
  const latest = jest.fn(() => true);
  let push = () => {};
  let depth = 0;
  function Probe() {
    const nav = useNav();
    push = () => nav.push({name: 'detail'});
    depth = useStack().length;
    return null;
  }
  const tree = (rootBack: () => boolean) => (
    <NavProvider onRootBack={rootBack}>
      <Probe />
    </NavProvider>
  );
  const r = render(tree(first));
  act(() => push());
  r.rerender(tree(latest));
  act(() => pressBack());
  expect(depth).toBe(0);
  act(() => pressBack());
  expect(latest).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});
