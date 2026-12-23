// The controls on a library screen's top lines, after Android TV's: view tabs, check tags, Filter
// and Sort buttons, and the menus they open over the grid, which Back closes.
import React, {useContext, useEffect, type ReactNode} from 'react';
import {BackHandler, ScrollView, Text, View} from 'react-native';
import {Focusable, Shown} from '../../focus';
import {Icon} from '../../icon';
import {colors, type, sheet} from '../../theme';

const LIT_DIM = 'rgba(28,28,30,0.7)';

/** Content color: dark on a focused light fill, else [rest]. */
export const ink = (focused: boolean, rest: string = colors.text) =>
  focused ? colors.ground : rest;

/** Secondary content color, readable on the light fill too. */
export const faint = (focused: boolean) => (focused ? LIT_DIM : colors.dim);

export function Box({on}: {on: boolean}) {
  return (
    <View style={[styles.glyph, on ? styles.glyphOn : styles.glyphOff]}>
      {on ? <Icon name="lucide:check" size={28} color={colors.ground} /> : null}
    </View>
  );
}

/** A filter as a tag: a box that fills with the accent while `on`, and a chevron when it opens a list. */
export function Tag(p: {
  title: string;
  hint: string;
  on: boolean;
  chevron?: boolean;
  preferred?: boolean;
  testID?: string;
  onPress: () => void;
}) {
  return (
    <Focusable
      testID={p.testID}
      preferred={p.preferred}
      label={p.title}
      hint={p.hint}
      onPress={p.onPress}
      style={[styles.control, p.on && styles.tagOn]}
      focusedStyle={styles.controlLit}>
      {(focused) => (
        <>
          <Box on={p.on} />
          <Text style={[styles.controlText, styles.bold, {color: ink(focused)}]} numberOfLines={1}>
            {p.title}
          </Text>
          {p.chevron ? <Icon name="lucide:chevron-down" size={36} color={ink(focused)} /> : null}
        </>
      )}
    </Focusable>
  );
}

/** A button on the controls' line: tonal at rest, light when focused. */
export function Control(p: {
  label: string;
  hint: string;
  testID?: string;
  preferred?: boolean;
  onPress: () => void;
  children: (focused: boolean) => ReactNode;
}) {
  return (
    <Focusable
      testID={p.testID}
      preferred={p.preferred}
      label={p.label}
      hint={p.hint}
      onPress={p.onPress}
      style={styles.control}
      focusedStyle={styles.controlLit}>
      {p.children}
    </Focusable>
  );
}

/** The count of what is on, on the Filter button. */
export function Badge({count}: {count: number}) {
  return (
    <View style={styles.badge}>
      <Text style={styles.badgeText}>{String(count)}</Text>
    </View>
  );
}

/** The text of a control, in its focused or resting color. */
export function ControlText(p: {children: string; color: string}) {
  return (
    <Text style={[styles.controlText, {color: p.color}]} numberOfLines={1}>
      {p.children}
    </Text>
  );
}

/** A menu hung under the control beside it, at its start or end edge. */
export function Panel(p: {
  onClose: () => void;
  end?: boolean;
  testID?: string;
  children: ReactNode;
}) {
  // Kept under another tab or a pushed screen, it leaves Back to the screen shown.
  const shown = useContext(Shown);
  useEffect(() => {
    if (!shown) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      p.onClose();
      return true;
    });
    return () => sub.remove();
  }, [p, shown]);
  return (
    <View testID={p.testID} style={[styles.panel, p.end ? styles.panelEnd : styles.panelStart]}>
      <ScrollView>{p.children}</ScrollView>
    </View>
  );
}

/** A menu row: light with dark content when focused. */
export function Item(p: {
  label: string;
  hint: string;
  preferred?: boolean;
  onPress: () => void;
  children: (focused: boolean) => ReactNode;
}) {
  return (
    <Focusable
      preferred={p.preferred}
      label={p.label}
      hint={p.hint}
      onPress={p.onPress}
      style={styles.item}
      focusedStyle={styles.itemLit}>
      {p.children}
    </Focusable>
  );
}

export function ItemText(p: {children: string; color: string}) {
  return (
    <Text style={[styles.itemText, {color: p.color}]} numberOfLines={1}>
      {p.children}
    </Text>
  );
}

/** A menu row's mark of what is chosen. */
export function Chosen() {
  return <Icon name="lucide:check" size={48} color={colors.accent} />;
}

export function Divider() {
  return <View style={styles.divider} />;
}

const styles = sheet({
  control: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 76,
    paddingHorizontal: 24,
    borderRadius: 12,
    backgroundColor: colors.tonal,
    gap: 16,
  },
  controlLit: {backgroundColor: colors.focus, transform: [{scale: 1.08}]},
  tagOn: {backgroundColor: 'rgba(242,179,61,0.18)'},
  controlText: {fontSize: 30, fontWeight: '600'},
  bold: {fontWeight: '700'},
  glyph: {width: 34, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center'},
  glyphOn: {backgroundColor: colors.accent},
  glyphOff: {borderWidth: 3, borderColor: colors.dim},
  badge: {
    minWidth: 32,
    height: 32,
    borderRadius: 16,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  badgeText: {color: colors.ground, fontSize: type.small, fontWeight: '700'},
  panel: {
    position: 'absolute',
    top: '100%',
    marginTop: 8,
    width: 520,
    maxHeight: 760,
    paddingVertical: 16,
    borderRadius: 12,
    backgroundColor: colors.raised,
    zIndex: 10,
    elevation: 8,
  },
  panelStart: {left: 0},
  panelEnd: {right: 0},
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 96,
    paddingHorizontal: 24,
    marginHorizontal: 8,
    borderRadius: 12,
    gap: 24,
  },
  itemLit: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  itemText: {flex: 1, fontSize: 30},
  divider: {height: 2, marginVertical: 8, backgroundColor: 'rgba(255,255,255,0.08)'},
});
