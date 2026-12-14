// A control on a library screen's top line and the list of choices it opens
// over the grid, which Back closes.
import React, {useEffect, type ReactNode} from 'react';
import {BackHandler, ScrollView, Text, View} from 'react-native';
import {Focusable} from '../../focus';
import {colors, type, sheet} from '../../theme';

/** A button saying what it holds: `Sort  Title`. */
export function Chip(p: {
  name: string;
  value: string;
  onPress: () => void;
  preferred?: boolean;
  testID?: string;
}) {
  return (
    <Focusable
      testID={p.testID}
      preferred={p.preferred}
      label={`${p.name}: ${p.value}`}
      hint={`Changes ${p.name}`}
      onPress={p.onPress}
      style={styles.chip}
      focusedStyle={styles.chipFocused}>
      {(focused) => (
        <Text style={[styles.chipText, focused && styles.chipTextFocused]} numberOfLines={1}>
          <Text style={styles.chipName}>{`${p.name}  `}</Text>
          {`${p.value} ▾`}
        </Text>
      )}
    </Focusable>
  );
}

export function Panel(p: {onClose: () => void; children: ReactNode}) {
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      p.onClose();
      return true;
    });
    return () => sub.remove();
  }, [p]);
  return (
    <View style={styles.panel}>
      <ScrollView>{p.children}</ScrollView>
    </View>
  );
}

export function Heading({children}: {children: string}) {
  return <Text style={styles.heading}>{children}</Text>;
}

export function Option(p: {
  title: string;
  selected?: boolean;
  preferred?: boolean;
  onPress: () => void;
}) {
  return (
    <Focusable
      preferred={p.preferred}
      label={p.title}
      hint={p.selected ? 'Chosen' : 'Chooses it'}
      onPress={p.onPress}
      style={styles.option}
      focusedStyle={styles.optionFocused}>
      {(focused) => (
        <Text style={[styles.optionText, focused && styles.optionTextFocused]} numberOfLines={1}>
          {`${p.selected ? '✓' : '  '}  ${p.title}`}
        </Text>
      )}
    </Focusable>
  );
}

const styles = sheet({
  chip: {
    height: 56,
    paddingHorizontal: 26,
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.raised,
    marginLeft: 16,
  },
  chipFocused: {backgroundColor: colors.focus},
  chipText: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  chipTextFocused: {color: colors.ground},
  chipName: {opacity: 0.6},
  panel: {
    position: 'absolute',
    top: 70,
    right: 0,
    width: 640,
    maxHeight: 760,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.raised,
    zIndex: 10,
    borderWidth: 2,
    borderColor: '#33333f',
  },
  heading: {
    color: colors.secondary,
    fontSize: type.small,
    fontWeight: '700',
    marginTop: 14,
    marginBottom: 6,
    marginLeft: 16,
  },
  option: {paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10},
  optionFocused: {backgroundColor: colors.focus},
  optionText: {color: colors.text, fontSize: type.body},
  optionTextFocused: {color: colors.ground},
});
