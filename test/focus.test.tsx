// Kepler re-applies hasTVPreferredFocus whenever a Pressable's props change, as
// its focused style does on blur, so a preferred one must stop asking once focused.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React, {useState} from 'react';
import {Text} from 'react-native';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';
import {
  BarFocus,
  Button,
  Field,
  FocusRow,
  Focusable,
  Refocus,
  RemoteKeys,
  Shown,
} from '../src/ui/focus';
import {askedFocus, trappingRow} from './support/focus';

afterEach(() => jest.restoreAllMocks());

/**
 * Each handler given to useTVEventHandler from now on. Kepler's hook is an effect on the handler:
 * each new one removes the native listener and adds another.
 */
function keyHandlers() {
  // The module object itself, which the app's imports read the hook from.
  const kepler = jest.requireActual<typeof import('@amazon-devices/react-native-kepler')>(
    '@amazon-devices/react-native-kepler',
  );
  const seen = new Set<unknown>();
  const real = kepler.useTVEventHandler;
  jest.spyOn(kepler, 'useTVEventHandler').mockImplementation((h) => {
    seen.add(h);
    real(h);
  });
  return seen;
}

test('a preferred Focusable asks for focus only until it first has it', () => {
  render(
    <Focusable preferred testID="f">
      {() => <Text>Seek</Text>}
    </Focusable>,
  );
  const f = () => screen.getByTestId('f');
  expect(f().props.hasTVPreferredFocus).toBe(true);
  fireEvent(f(), 'focus');
  fireEvent(f(), 'blur');
  expect(f().props.hasTVPreferredFocus).toBe(false);
});

// The tab bar switches tabs as focus moves along it; the tab's screen must not
// pull focus off the bar as it shows, or Right never reaches the next tab.
test('a preferred Focusable shown while the bar holds focus waits until preferred again', () => {
  const view = (preferred: boolean) => (
    <BarFocus.Provider value={{current: true}}>
      <Focusable preferred={preferred} testID="f">
        {() => <Text>Videos</Text>}
      </Focusable>
    </BarFocus.Provider>
  );
  render(view(true));
  expect(screen.getByTestId('f').props.hasTVPreferredFocus).toBe(false);
  screen.rerender(view(false));
  screen.rerender(view(true));
  expect(screen.getByTestId('f').props.hasTVPreferredFocus).toBe(false);
});

// Focus sent back to the shown screen, as when the Watch Together banner holding
// it goes away: its preferred control asks again, and no other.
test('a Refocus bump makes a preferred Focusable ask for focus again', () => {
  const asked = askedFocus();
  const view = (n: number) => (
    <Refocus.Provider value={n}>
      <Focusable preferred testID="first">
        {() => <Text>Antenna</Text>}
      </Focusable>
      <Focusable testID="other">{() => <Text>Comet</Text>}</Focusable>
    </Refocus.Provider>
  );
  render(view(0));
  fireEvent(screen.getByTestId('first'), 'focus');
  fireEvent(screen.getByTestId('first'), 'blur');
  asked.length = 0;
  screen.rerender(view(0));
  expect(asked).toEqual([]);
  screen.rerender(view(1));
  expect(asked).toEqual(['first']);
  expect(screen.getByTestId('first').props.hasTVPreferredFocus).toBe(true);
});

// Past a row's ends the platform carries focus to whatever is nearest, such as
// a tab; on Apple TV nothing lies past them.
test('a row keeps Left and Right at its ends, and a row in it leaves that to the outer one', () => {
  render(
    <FocusRow testID="outer">
      <Focusable label="Play">{() => <Text>Play</Text>}</Focusable>
      <FocusRow testID="inner">
        <Focusable label="Star">{() => <Text>Star</Text>}</Focusable>
      </FocusRow>
    </FocusRow>,
  );
  const outer = screen.getByTestId('outer');
  expect(trappingRow(screen.getByLabelText('Play'))).toBe(outer);
  expect(trappingRow(screen.getByLabelText('Star'))).toBe(outer);
});

// Vega's native field cuts its text on Backspace but raises no change event; the field must pass
// the shorter text on, and only while it holds focus.
test('Backspace on a focused Field passes the shorter text on', () => {
  const seen: string[] = [];
  function Typed() {
    const [text, setText] = useState('toyx');
    return (
      <Field
        testID="field"
        value={text}
        onChangeText={(t) => {
          seen.push(t);
          setText(t);
        }}
      />
    );
  }
  render(<Typed />);
  const press = () =>
    act(() => {
      remote({eventType: 'backspace', eventKeyAction: 0});
      remote({eventType: 'backspace', eventKeyAction: 1});
    });
  press();
  expect(seen).toEqual([]);
  fireEvent(screen.getByTestId('field'), 'focus');
  press();
  press();
  expect(seen).toEqual(['toy', 'to']);
  expect(screen.getByTestId('field').props.value).toBe('to');
});

test('a Field keeps one key listener as it draws again', () => {
  const handlers = keyHandlers();
  function Typed() {
    const [text, setText] = useState('');
    return <Field testID="field" value={text} onChangeText={setText} />;
  }
  render(<Typed />);
  const field = () => screen.getByTestId('field');
  fireEvent.changeText(field(), 't');
  fireEvent(field(), 'focus');
  fireEvent.changeText(field(), 'to');
  fireEvent(field(), 'blur');
  expect(field().props.value).toBe('to');
  expect(handlers.size).toBe(1);
});

// Vega opens its keyboard on Select; opening it on focus too would cover the screen whenever
// focus lands on a field, as at launch or when a pressed button disables itself.
test('a Field leaves the keyboard closed until Select', () => {
  render(<Field testID="field" />);
  expect(screen.getByTestId('field').props.showSoftInputOnFocus).toBe(false);
});

// The remote's Play/Pause starts what the focused Play control plays, as Select does; every
// mounted key handler hears each key, so only the focused, enabled one may act on it.
const playPause = () =>
  act(() => {
    remote({eventType: 'playpause', eventKeyAction: 0});
    remote({eventType: 'playpause', eventKeyAction: 1});
  });

test('Play/Pause presses the focused play Button and no other', () => {
  const pressed: string[] = [];
  const press = (title: string) => () => pressed.push(title);
  render(
    <>
      <RemoteKeys />
      <Button title="Play" icon="play-filled" testID="play" onPress={press('Play')} />
      <Button title="Resume" icon="play-filled" testID="resume" onPress={press('Resume')} />
      <Button title="Shuffle" icon="shuffle" testID="shuffle" onPress={press('Shuffle')} />
      <Focusable testID="seek" onPress={press('Seek')}>
        {() => <Text>Seek</Text>}
      </Focusable>
    </>,
  );
  playPause();
  expect(pressed).toEqual([]);
  for (const id of ['play', 'shuffle', 'seek']) {
    fireEvent(screen.getByTestId(id), 'focus');
    playPause();
    fireEvent(screen.getByTestId(id), 'blur');
  }
  playPause();
  expect(pressed).toEqual(['Play']);
});

test('focus moving between play keys adds and removes no key listener', () => {
  const handlers = keyHandlers();
  const pressed: string[] = [];
  render(
    <>
      <RemoteKeys />
      <Button title="Play" icon="play-filled" testID="a" onPress={() => pressed.push('a')} />
      <Focusable testID="b" onPlayKey={() => pressed.push('b')}>
        {() => <Text>Antenna</Text>}
      </Focusable>
    </>,
  );
  for (const id of ['a', 'b', 'a']) {
    fireEvent(screen.getByTestId(id), 'focus');
    playPause();
    fireEvent(screen.getByTestId(id), 'blur');
  }
  expect(pressed).toEqual(['a', 'b', 'a']);
  expect(handlers.size).toBe(1);
});

// A screen hidden with its control still drawn focused never hears a blur; the focus that lands
// next has the key.
test('a key the focused control leaves goes on to rest, once a press', () => {
  const rest: string[] = [];
  const pressed = jest.fn();
  render(
    <>
      <RemoteKeys rest={(key) => rest.push(key)} />
      <Button title="Play" icon="play-filled" testID="play" onPress={pressed} />
      <Button title="Shuffle" icon="shuffle" testID="shuffle" onPress={() => {}} />
    </>,
  );
  playPause();
  fireEvent(screen.getByTestId('play'), 'focus');
  playPause();
  fireEvent(screen.getByTestId('shuffle'), 'focus');
  playPause();
  act(() => {
    remote({eventType: 'skip_forward', eventKeyAction: 0});
    remote({eventType: 'skip_forward', eventKeyAction: 0});
    remote({eventType: 'skip_forward', eventKeyAction: 1});
  });
  expect(pressed).toHaveBeenCalledTimes(1);
  expect(rest).toEqual(['playpause', 'playpause', 'skip_forward']);
});

// A control that disables itself once pressed, as Watch now while it tunes, keeps focus.
test('Play/Pause leaves a focused play Button alone while it is disabled', () => {
  const pressed = jest.fn();
  const view = (disabled: boolean) => (
    <>
      <RemoteKeys />
      <Button
        title="Watch now"
        icon="play-filled"
        testID="b"
        disabled={disabled}
        onPress={pressed}
      />
    </>
  );
  render(view(false));
  fireEvent(screen.getByTestId('b'), 'focus');
  screen.rerender(view(true));
  playPause();
  expect(pressed).not.toHaveBeenCalled();
});

// A tile opens its title on Select and may play it on Play/Pause.
test('a Focusable opts into Play/Pause with its own action', () => {
  const pressed = jest.fn();
  const played = jest.fn();
  render(
    <>
      <RemoteKeys />
      <Focusable onPlayKey={played} testID="tile" onPress={pressed}>
        {() => <Text>Antenna</Text>}
      </Focusable>
    </>,
  );
  fireEvent(screen.getByTestId('tile'), 'focus');
  act(() => remote({eventType: 'playpause', eventKeyAction: 0}));
  expect(played).toHaveBeenCalledTimes(1);
  expect(pressed).not.toHaveBeenCalled();
});

// A held key may arrive as repeated key-downs; one press is one action.
test('a held Play/Pause presses once until it is released', () => {
  const pressed = jest.fn();
  render(
    <>
      <RemoteKeys />
      <Button title="Play" icon="play-filled" testID="b" onPress={pressed} />
    </>,
  );
  fireEvent(screen.getByTestId('b'), 'focus');
  act(() => {
    remote({eventType: 'playpause', eventKeyAction: 0});
    remote({eventType: 'playpause', eventKeyAction: 0});
    remote({eventType: 'playpause', eventKeyAction: 0});
  });
  expect(pressed).toHaveBeenCalledTimes(1);
  playPause();
  expect(pressed).toHaveBeenCalledTimes(1);
  playPause();
  expect(pressed).toHaveBeenCalledTimes(2);
});

// A kept tab behind another, or under a pushed screen, may still hold its focused state; the
// screen shown has the keys.
test('a focused play Button in a screen kept but not shown leaves Play/Pause alone', () => {
  const pressed = jest.fn();
  // The shell's one listener, above the screens it shows and hides.
  const view = (shown: boolean) => (
    <>
      <RemoteKeys />
      <Shown.Provider value={shown}>
        <Button title="Play" icon="play-filled" testID="b" onPress={pressed} />
      </Shown.Provider>
    </>
  );
  render(view(true));
  fireEvent(screen.getByTestId('b'), 'focus');
  screen.rerender(view(false));
  playPause();
  expect(pressed).not.toHaveBeenCalled();
  screen.rerender(view(true));
  playPause();
  expect(pressed).toHaveBeenCalledTimes(1);
});

// A screen kept under a pushed one, or a tab behind another, leaves the remote's keys to the
// screen shown.
test('a remote listener in a screen kept but not shown hears no key until shown again', () => {
  const rest: string[] = [];
  const view = (shown: boolean) => (
    <Shown.Provider value={shown}>
      <RemoteKeys rest={(key) => rest.push(key)} />
    </Shown.Provider>
  );
  const right = () =>
    act(() => {
      remote({eventType: 'right', eventKeyAction: 0});
      remote({eventType: 'right', eventKeyAction: 1});
    });
  render(view(false));
  right();
  expect(rest).toEqual([]);
  screen.rerender(view(true));
  right();
  expect(rest).toEqual(['right']);
});
