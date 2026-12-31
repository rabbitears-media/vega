// What the D-pad lands on. Focus is the platform's: each of these is a
// Pressable the remote moves between, drawn lifted while it holds focus.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {TVFocusGuideView, useTVEventHandler} from '@amazon-devices/react-native-kepler';
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import type {HWEvent} from '@amazon-devices/react-native-kepler';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import {Icon, type IconName} from './icon';
import {colors, type, sheet} from './theme';

/** A callback that never changes and always runs the latest `fn`, so a memoized child holding it need not draw again. */
export function useStable<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

/**
 * The remote's keys while the screen it is used in is shown, heard through one registration
 * however often `handler` changes.
 */
export function useRemote(handler: (e: HWEvent) => void) {
  const shown = useContext(Shown);
  useTVEventHandler(
    useStable((e: HWEvent) => {
      if (shown) handler(e);
    }),
  );
}

/**
 * Whether the tab bar holds focus, as a Focusable reads it when it mounts: a
 * tab's screen shown then leaves focus on the bar, its preferred controls
 * asking only when preferred again. A ref, so moving along the bar draws
 * nothing again.
 */
export const BarFocus = createContext<{readonly current: boolean}>({current: false});

/**
 * Bumped to send focus back into the shown screen, as at launch: each
 * preferred Focusable under it asks for focus again.
 */
export const Refocus = createContext(0);

/**
 * False while the screen under it is kept but not shown, as a tab behind another or under a
 * pushed screen: its controls leave the remote's keys to the screen shown.
 */
export const Shown = createContext(true);

/**
 * The Focusable that last took focus under a pushed page or a tab. Back then asks that one for
 * focus, not the preferred control, which only a page where nothing took focus falls back on.
 */
export const Resume = createContext<{current?: unknown} | undefined>(undefined);

/** Asked when anything under it takes focus: a page's header, so the page scrolls the whole header into view. */
export const HeaderFocus = createContext<(() => void) | undefined>(undefined);

/** A page's ScrollView `ref` and the `toTop` its HeaderFocus asks for. */
export function useHeaderScroll() {
  const ref = useRef<ScrollView>(null);
  const toTop = useCallback(() => ref.current?.scrollTo({y: 0, animated: true}), []);
  return {ref, toTop};
}

export interface FocusableProps {
  onPress?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** Takes focus when its screen shows. */
  preferred?: boolean;
  /**
   * What the remote's Play/Pause does while it holds focus. Only for what starts playback:
   * the player hears the key too, and its seek bar is a Focusable.
   */
  onPlayKey?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  focusedStyle?: StyleProp<ViewStyle>;
  label?: string;
  /** What pressing it does, for the screen reader. */
  hint?: string;
  testID?: string;
  children: (focused: boolean) => ReactNode;
}

/** The focused Focusable's play key, for RemoteKeys; true when it took the press. */
const focusedPlay: {current?: () => boolean} = {};

export function Focusable(p: FocusableProps) {
  const [focused, setFocused] = useState(false);
  // Kepler re-applies hasTVPreferredFocus whenever the Pressable's props change
  // (its focused style among them), pulling focus back as the remote moves on,
  // so the prop holds only until first focus; turning preferred later asks
  // for focus outright.
  const quiet = useRef(useContext(BarFocus).current);
  const [held, setHeld] = useState(quiet.current);
  const ref = useRef<View & {requestTVFocus?: () => void}>(null);
  useEffect(() => {
    if (quiet.current) quiet.current = false;
    else if (p.preferred) ref.current?.requestTVFocus?.();
  }, [p.preferred]);
  const header = useContext(HeaderFocus);
  const shown = useContext(Shown);
  const refocus = useContext(Refocus);
  const resume = useContext(Resume);
  const asked = useRef(refocus);
  useEffect(() => {
    if (refocus === asked.current) return;
    asked.current = refocus;
    if (resume?.current ? resume.current !== ref : !p.preferred) return;
    setHeld(false);
    ref.current?.requestTVFocus?.();
  }, [refocus, p.preferred, resume]);
  useEffect(
    () => () => {
      if (resume?.current === ref) resume.current = undefined;
    },
    [resume],
  );
  // What Play/Pause presses while this holds focus, as last drawn: a screen kept but not shown
  // leaves the key to the screen shown.
  const play = useRef<(() => void) | undefined>(undefined);
  play.current = shown && !p.disabled ? p.onPlayKey : undefined;
  const take = useCallback(() => {
    const press = play.current;
    press?.();
    return !!press;
  }, []);
  useEffect(
    () => () => {
      if (focusedPlay.current === take) focusedPlay.current = undefined;
    },
    [take],
  );
  return (
    <Pressable
      ref={ref}
      testID={p.testID}
      role="button"
      aria-label={p.label}
      accessibilityHint={p.hint}
      disabled={p.disabled}
      hasTVPreferredFocus={!!p.preferred && !held}
      onPress={p.onPress}
      onFocus={() => {
        setFocused(true);
        setHeld(true);
        focusedPlay.current = take;
        if (resume) resume.current = ref;
        header?.();
        p.onFocus?.();
      }}
      onBlur={() => {
        setFocused(false);
        if (focusedPlay.current === take) focusedPlay.current = undefined;
        p.onBlur?.();
      }}
      style={[p.style, focused && (p.focusedStyle ?? styles.lift)]}>
      {p.children(focused)}
    </Pressable>
  );
}

/**
 * The app's one listener for the remote's keys, which every mounted listener hears: Play/Pause
 * presses the focused control's play key, and every key that control does not take goes to
 * `rest`. A held key may repeat its key-down; only the first before its key-up acts.
 */
export function RemoteKeys(p: {rest?: (key: HWEvent['eventType']) => void}) {
  const down = useRef<string | undefined>(undefined);
  useRemote((e) => {
    if (e.eventKeyAction === 1) {
      if (down.current === e.eventType) down.current = undefined;
      return;
    }
    if (e.eventKeyAction !== 0 || down.current === e.eventType) return;
    down.current = e.eventType;
    if (e.eventType === 'playpause' && focusedPlay.current?.()) return;
    p.rest?.(e.eventType);
  });
  return null;
}

/**
 * A control, as on Android TV: tonal at rest, amber when `primary`, lifted onto a light fill
 * on focus. `iconOnly` shows only the icon, square or `round`; `title` is then still its label.
 */
export function Button(p: {
  title: string;
  onPress: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  preferred?: boolean;
  /** Play/Pause presses it while focused; on by default for the play icon. */
  playKey?: boolean;
  disabled?: boolean;
  hint?: string;
  testID?: string;
  icon?: IconName;
  /** Shows only the icon. */
  iconOnly?: boolean;
  primary?: boolean;
  /** A circle when icon-only, else a pill. */
  round?: boolean;
  /** What a screen reader says, when more than the title, as "See all Halloween". */
  label?: string;
  /** The icon's color at rest, as the accent of a partly watched mark. */
  tint?: string;
}) {
  const rest = p.primary ? colors.ground : colors.text;
  return (
    <Focusable
      onPress={p.onPress}
      onFocus={p.onFocus}
      onBlur={p.onBlur}
      preferred={p.preferred}
      onPlayKey={p.playKey ?? p.icon === 'play-filled' ? p.onPress : undefined}
      disabled={p.disabled}
      label={p.label ?? p.title}
      hint={p.hint ?? p.title}
      testID={p.testID}
      style={[
        styles.button,
        p.primary && styles.primary,
        p.iconOnly && styles.square,
        p.round && styles.round,
        p.disabled && styles.disabled,
      ]}
      focusedStyle={styles.buttonFocused}>
      {(focused) => (
        <>
          {p.icon ? (
            <Icon
              name={p.icon}
              size={p.iconOnly ? 40 : 36}
              color={focused ? colors.ground : p.tint ?? rest}
            />
          ) : null}
          {p.iconOnly ? null : (
            <Text style={[styles.buttonText, {color: focused ? colors.ground : rest}]}>
              {p.title}
            </Text>
          )}
        </>
      )}
    </Focusable>
  );
}

const InRow = createContext(false);

/**
 * A row of controls or tiles that Left and Right never leave at its ends, as
 * on Apple TV, where nothing lies past them; the platform's own search would
 * carry focus on to whatever is nearest, such as a tab. A row inside another
 * is laid out alone, and the outer one keeps the ends.
 */
export function FocusRow(p: ViewProps) {
  const inner = useContext(InRow);
  if (inner) return <View {...p} />;
  return (
    <InRow.Provider value>
      <TVFocusGuideView trapFocusLeft trapFocusRight {...p} />
    </InRow.Provider>
  );
}

/** A text field that shows when it holds focus, as the remote moves onto it. */
export function Field(p: TextInputProps) {
  const [focused, setFocused] = useState(false);
  // Backspace from a remote or keyboard cuts the native text but raises no change event on Vega;
  // only the TV event handler hears it, so the field passes the shorter text on itself, on key up,
  // once the native cut has landed (on key down the native cut overtakes it and cuts twice).
  // shortcut: cuts the last character, wrong once the caret can leave the end; track it then.
  useRemote((e) => {
    if (!focused || e.eventKeyAction !== 1 || e.eventType !== 'backspace') return;
    const text = p.value ?? '';
    if (text) p.onChangeText?.(text.slice(0, -1));
  });
  return (
    <TextInput
      placeholderTextColor={colors.secondary}
      // Select opens the keyboard; on focus it would cover the screen whenever focus lands here.
      showSoftInputOnFocus={false}
      {...p}
      onFocus={(e) => {
        setFocused(true);
        p.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        p.onBlur?.(e);
      }}
      style={[p.style, focused && styles.fieldFocused]}
    />
  );
}

const styles = sheet({
  fieldFocused: {borderColor: colors.focus},
  lift: {transform: [{scale: 1.08}]},
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 76,
    paddingHorizontal: 32,
    borderRadius: 12,
    backgroundColor: colors.tonal,
    marginRight: 24,
    gap: 16,
  },
  primary: {backgroundColor: colors.accent},
  square: {width: 76, paddingHorizontal: 0},
  round: {borderRadius: 38},
  disabled: {opacity: 0.38},
  buttonFocused: {backgroundColor: colors.focus, transform: [{scale: 1.08}]},
  buttonText: {fontSize: type.body, fontWeight: '600'},
});
