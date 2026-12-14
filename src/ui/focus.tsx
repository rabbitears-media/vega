// What the D-pad lands on. Focus is the platform's: each of these is a
// Pressable the remote moves between, drawn lifted while it holds focus.
import React, {useState, type ReactNode} from 'react';
import {Pressable, StyleSheet, Text, type StyleProp, type ViewStyle} from 'react-native';
import {colors, type} from './theme';

export interface FocusableProps {
  onPress?: () => void;
  onFocus?: () => void;
  /** Takes focus when its screen shows. */
  preferred?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  focusedStyle?: StyleProp<ViewStyle>;
  label?: string;
  /** What pressing it does, for the screen reader. */
  hint?: string;
  testID?: string;
  children: (focused: boolean) => ReactNode;
}

export function Focusable(p: FocusableProps) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      testID={p.testID}
      role="button"
      aria-label={p.label}
      accessibilityHint={p.hint}
      disabled={p.disabled}
      hasTVPreferredFocus={p.preferred}
      onPress={p.onPress}
      onFocus={() => {
        setFocused(true);
        p.onFocus?.();
      }}
      onBlur={() => setFocused(false)}
      style={[p.style, focused && (p.focusedStyle ?? styles.lift)]}>
      {p.children(focused)}
    </Pressable>
  );
}

export function Button(p: {
  title: string;
  onPress: () => void;
  preferred?: boolean;
  disabled?: boolean;
  hint?: string;
  testID?: string;
}) {
  return (
    <Focusable
      onPress={p.onPress}
      preferred={p.preferred}
      disabled={p.disabled}
      label={p.title}
      hint={p.hint ?? p.title}
      testID={p.testID}
      style={styles.button}
      focusedStyle={styles.buttonFocused}>
      {(focused) => (
        <Text style={[styles.buttonText, focused && styles.buttonTextFocused]}>{p.title}</Text>
      )}
    </Focusable>
  );
}

const styles = StyleSheet.create({
  lift: {transform: [{scale: 1.08}]},
  button: {
    paddingHorizontal: 36,
    paddingVertical: 16,
    borderRadius: 12,
    backgroundColor: colors.raised,
    marginRight: 20,
  },
  buttonFocused: {backgroundColor: colors.focus, transform: [{scale: 1.05}]},
  buttonText: {color: colors.text, fontSize: type.body},
  buttonTextFocused: {color: colors.ground},
});
