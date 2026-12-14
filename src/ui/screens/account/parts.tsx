// What the account screens share: a settings page laid out as Settings is
// (the page on the left, its rows on the right), a row, a profile's face.
import {tint} from '@rabbit-ears/core/uid';
import React, {useEffect, type ReactNode} from 'react';
import {BackHandler, Dimensions, ScrollView, Text, View} from 'react-native';
import {Focusable} from '../../focus';
import {colors, gutter, profileColors, type, sheet} from '../../theme';

/** Calls back on the remote's Back while this screen shows, ahead of the screen under it. */
export function useBack(back: (() => void) | undefined) {
  useEffect(() => {
    if (!back) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back]);
}

export function SettingsPage(p: {
  title: string;
  detail?: string;
  side?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <View style={styles.page}>
      <View style={styles.side}>
        {p.side}
        <Text style={styles.title}>{p.title}</Text>
        {p.detail ? <Text style={styles.detail}>{p.detail}</Text> : null}
      </View>
      <ScrollView style={styles.rows} contentContainerStyle={styles.rowsContent}>
        {p.children}
      </ScrollView>
    </View>
  );
}

/** A row the remote opens or flips: its name, and beside it what it is set to. */
export function Row(p: {
  title: string;
  value?: string;
  /** What the row is for, under it. */
  detail?: string;
  danger?: boolean;
  preferred?: boolean;
  disabled?: boolean;
  testID?: string;
  hint?: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.rowBox}>
      <Focusable
        testID={p.testID}
        label={p.value ? `${p.title}, ${p.value}` : p.title}
        hint={p.hint ?? p.title}
        preferred={p.preferred}
        disabled={p.disabled}
        onPress={p.onPress}
        style={styles.row}
        focusedStyle={styles.rowFocused}>
        {(focused) => (
          <>
            <Text
              style={[
                styles.rowTitle,
                p.danger && styles.danger,
                p.disabled && styles.dim,
                focused && styles.rowTitleFocused,
              ]}>
              {p.title}
            </Text>
            {p.value ? (
              <Text style={[styles.rowValue, focused && styles.rowTitleFocused]}>{p.value}</Text>
            ) : null}
          </>
        )}
      </Focusable>
      {p.detail ? <Text style={styles.rowDetail}>{p.detail}</Text> : null}
    </View>
  );
}

/** A line of text the remote can rest on, so a long page scrolls to the next. */
export function Block(p: {children: ReactNode; testID?: string}) {
  return (
    <Focusable
      testID={p.testID}
      style={styles.block}
      focusedStyle={styles.blockFocused}
      hint="Scrolls"
      onPress={() => {}}>
      {() => <View>{p.children}</View>}
    </Focusable>
  );
}

/** A profile's initial on its color, as Who's watching draws it. */
export function Face(p: {id: string; name: string; color?: string; size: number}) {
  // Drawn at 1920 wide, as sheet() does, and scaled to the window.
  const size = (p.size * Dimensions.get('window').width) / 1920;
  return (
    <View
      aria-label={p.name}
      style={[
        styles.face,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: p.color ?? profileColors[tint(p.id, profileColors.length)],
        },
      ]}>
      <Text style={[styles.initial, {fontSize: size * 0.48}]}>
        {p.name.slice(0, 1).toUpperCase()}
      </Text>
    </View>
  );
}

export const styles = sheet({
  page: {flex: 1, flexDirection: 'row', backgroundColor: colors.ground, padding: gutter},
  side: {width: 520, alignItems: 'center', paddingTop: 60, marginRight: 80},
  title: {
    color: colors.text,
    fontSize: type.title,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 32,
  },
  detail: {color: colors.secondary, fontSize: type.body, textAlign: 'center', marginTop: 20},
  rows: {flex: 1},
  rowsContent: {paddingVertical: 24},
  rowBox: {marginBottom: 20},
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.raised,
    borderRadius: 12,
    paddingHorizontal: 32,
    paddingVertical: 20,
  },
  rowFocused: {backgroundColor: colors.focus},
  rowTitle: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  rowTitleFocused: {color: colors.ground},
  rowValue: {color: colors.secondary, fontSize: type.body},
  rowDetail: {color: colors.secondary, fontSize: type.small, marginTop: 10, marginLeft: 8},
  face: {alignItems: 'center', justifyContent: 'center'},
  initial: {color: colors.text, fontWeight: '700'},
  danger: {color: colors.error},
  dim: {opacity: 0.4},
  block: {padding: 24, borderRadius: 12, marginBottom: 12},
  blockFocused: {backgroundColor: colors.raised},
});
