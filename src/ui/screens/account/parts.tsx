// What the account screens share, as Android TV draws them: a page (its title,
// then its rows, beside an optional left column), a row that fills light under the remote's
// focus, a profile's face, and a dialog card.
import {color} from '@rabbit-ears/core/data';
import React, {useEffect, type ReactNode} from 'react';
import {BackHandler, Dimensions, ScrollView, Text, View, type ViewStyle} from 'react-native';
import {Focusable} from '../../focus';
import {Icon, type IconName} from '../../icon';
import {colors, gutter, type, sheet} from '../../theme';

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

/** The color of a row's secondary text: its rest color, or a tint of the dark content on a lit row. */
export const detailColor = (lit: boolean, rest: string = colors.secondary) =>
  lit ? 'rgba(28,28,30,0.7)' : rest;

export function SettingsPage(p: {
  title: string;
  detail?: string;
  /** A left column beside the page: the avatar and name, or the screen's glyph. */
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const main = (
    <>
      <Text style={styles.title}>{p.title}</Text>
      {p.detail ? <Text style={styles.detail}>{p.detail}</Text> : null}
      <ScrollView style={styles.rows} contentContainerStyle={styles.rowsContent}>
        {p.children}
      </ScrollView>
    </>
  );
  if (!p.aside) return <View style={styles.page}>{main}</View>;
  return (
    <View style={[styles.page, styles.split]}>
      <View testID="page-aside" style={styles.aside}>
        {p.aside}
      </View>
      <View testID="page-main" style={styles.main}>
        {main}
      </View>
    </View>
  );
}

/** A group's heading within a page. */
export function Heading(p: {text: string}) {
  return <Text style={styles.heading}>{p.text}</Text>;
}

/** A rule across the page, setting off what follows it from the rest. */
export function Separator(p: {testID?: string}) {
  return <View testID={p.testID} style={styles.separator} />;
}

/**
 * A row the remote opens or flips: its name, with what it is set to (`summary`)
 * under it and the current choice (`value`) after it. `on` draws a switch;
 * `selected` a check.
 */
export function Row(p: {
  title: string;
  value?: string;
  summary?: string;
  /** What the row is for, under it. */
  detail?: string;
  /** Beneath the detail, as a warning. */
  callout?: string;
  on?: boolean;
  selected?: boolean;
  danger?: boolean;
  preferred?: boolean;
  disabled?: boolean;
  /** The last of a card, with no rule under it. */
  last?: boolean;
  testID?: string;
  hint?: string;
  onPress: () => void;
}) {
  const state = p.on === undefined ? p.value : p.on ? 'On' : 'Off';
  const label = [p.title, p.summary, state].filter(Boolean).join(', ');
  return (
    <View style={styles.rowBox}>
      <Focusable
        testID={p.testID}
        label={label}
        hint={p.hint ?? p.title}
        preferred={p.preferred}
        disabled={p.disabled}
        onPress={p.onPress}
        style={styles.row}
        focusedStyle={styles.rowFocused}>
        {(lit) => (
          <>
            <View style={styles.rowText}>
              <Text
                style={[
                  styles.rowTitle,
                  p.danger && styles.danger,
                  p.disabled && styles.dim,
                  lit && styles.onLight,
                ]}>
                {p.title}
              </Text>
              {p.summary ? (
                <Text style={[styles.rowDetail, {color: detailColor(lit)}]}>{p.summary}</Text>
              ) : null}
              {p.detail ? (
                <Text style={[styles.rowDetail, {color: detailColor(lit)}]}>{p.detail}</Text>
              ) : null}
              {p.callout ? <Text style={styles.callout}>{p.callout}</Text> : null}
            </View>
            {p.on !== undefined ? <Switch on={p.on} lit={lit} /> : null}
            {p.value && p.on === undefined ? (
              <Text style={[styles.rowValue, {color: detailColor(lit)}]}>{p.value}</Text>
            ) : null}
            {p.selected ? (
              <Icon name="check" size={40} color={lit ? colors.ground : colors.accent} />
            ) : null}
          </>
        )}
      </Focusable>
      {p.last ? null : <View style={styles.divider} />}
    </View>
  );
}

/** A card of rows, each set off from the next by a rule. */
export function Group(p: {testID?: string; children: ReactNode}) {
  return (
    <View testID={p.testID} style={styles.group}>
      {p.children}
    </View>
  );
}

/** A row of a Group: a glyph in its group's color, the name, and a chevron. `last` has no rule under it. */
export function SectionRow(p: {
  title: string;
  icon: IconName;
  tint: string;
  last?: boolean;
  preferred?: boolean;
  testID?: string;
  onPress: () => void;
}) {
  return (
    <Focusable
      testID={p.testID}
      label={p.title}
      hint={p.title}
      preferred={p.preferred}
      onPress={p.onPress}
      style={styles.sectionRow}
      focusedStyle={styles.rowFocused}>
      {(lit) => (
        <>
          <View style={styles.glyph}>
            <Icon name={p.icon} size={44} color={p.tint} />
          </View>
          <View style={[styles.sectionBody, !p.last && styles.sectionRule, lit && styles.noRule]}>
            <Text style={[styles.rowTitle, lit && styles.onLight]}>{p.title}</Text>
            <Icon name="chevron-right" size={36} color={lit ? colors.ground : colors.secondary} />
          </View>
        </>
      )}
    </Focusable>
  );
}

function Switch(p: {on: boolean; lit: boolean}) {
  return (
    <View
      style={[
        styles.track,
        p.on
          ? {backgroundColor: colors.accent}
          : {borderColor: p.lit ? colors.dim : colors.secondary},
      ]}>
      <View
        style={[
          styles.thumb,
          p.on ? styles.thumbOn : styles.thumbOff,
          !p.on && {backgroundColor: p.lit ? colors.dim : colors.secondary},
        ]}
      />
    </View>
  );
}

/**
 * A block of text the remote can rest on, so a long page scrolls to the next;
 * its content is drawn for the light fill it takes while it holds focus.
 */
export function Block(p: {children: (lit: boolean) => ReactNode; last?: boolean; testID?: string}) {
  return (
    <View style={styles.rowBox}>
      <Focusable
        testID={p.testID}
        style={styles.block}
        focusedStyle={styles.rowFocused}
        hint="Scrolls"
        onPress={() => {}}>
        {(lit) => <View>{p.children(lit)}</View>}
      </Focusable>
      {p.last ? null : <View style={styles.divider} />}
    </View>
  );
}

/** A profile's initial on its color, as Who's watching draws it; a lock badge marks a PIN. */
export function Face(p: {
  id: string;
  name: string;
  color?: string;
  size: number;
  locked?: boolean;
  style?: ViewStyle;
}) {
  // Drawn at 1920 wide, as sheet() does, and scaled to the window.
  const k = Dimensions.get('window').width / 1920;
  const size = p.size * k;
  const badge = 56 * k;
  return (
    <View aria-label={p.name} style={{width: size, height: size}}>
      <View
        style={[
          styles.face,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: p.color ?? color(p.id),
          },
          p.style,
        ]}>
        <Text style={[styles.initial, {fontSize: size * 0.42}]}>
          {p.name.slice(0, 1).toUpperCase()}
        </Text>
      </View>
      {p.locked ? (
        <View style={[styles.badge, {width: badge, height: badge, borderRadius: badge / 2}]}>
          <Icon name="lock-filled" size={28} color={colors.accent} />
        </View>
      ) : null}
    </View>
  );
}

/** A card over a dimmed screen, for what asks the person something. */
export function DialogCard(p: {
  title: string;
  body?: string;
  /** Drawn at the top, as the waiting list is, rather than in the middle. */
  top?: boolean;
  passive?: boolean;
  children?: ReactNode;
}) {
  return (
    <View
      style={[styles.scrim, p.top && styles.scrimTop]}
      pointerEvents={p.passive ? 'none' : 'auto'}>
      <View style={styles.dialog}>
        <Text style={styles.dialogTitle}>{p.title}</Text>
        {p.body ? <Text style={styles.dialogBody}>{p.body}</Text> : null}
        {p.children}
      </View>
    </View>
  );
}

/** One answer in a dialog: the first, preferred answer in the accent, a destructive one in red. */
export function Choice(p: {
  title: string;
  preferred?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Focusable
      label={p.title}
      hint={p.title}
      preferred={p.preferred}
      disabled={p.disabled}
      onPress={p.onPress}
      style={[styles.choice, p.disabled && styles.dim]}
      focusedStyle={styles.choiceFocused}>
      {(focused) => (
        <Text
          style={[
            styles.choiceText,
            p.preferred && {color: colors.accent},
            p.danger && {color: colors.error},
            focused && {color: colors.ground},
          ]}>
          {p.title}
        </Text>
      )}
    </Focusable>
  );
}

export const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 60},
  title: {color: colors.text, fontSize: 48, fontWeight: '700'},
  detail: {color: colors.secondary, fontSize: type.body, marginTop: 12},
  split: {flexDirection: 'row', gap: 90},
  aside: {width: 620, alignItems: 'center', gap: 28, paddingTop: 60},
  main: {flex: 1},
  rows: {flex: 1, marginTop: 24},
  rowsContent: {paddingBottom: 60},
  heading: {
    color: colors.accent,
    fontSize: type.body,
    fontWeight: '600',
    marginTop: 40,
    marginBottom: 12,
    marginLeft: 28,
  },
  rowBox: {},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 144,
    paddingVertical: 16,
    paddingHorizontal: 28,
    borderRadius: 20,
    gap: 32,
  },
  rowFocused: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  rowText: {flex: 1},
  rowTitle: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  onLight: {color: colors.ground},
  rowValue: {color: colors.secondary, fontSize: type.body},
  rowDetail: {color: colors.secondary, fontSize: type.body},
  callout: {color: '#ff9f0a', fontSize: type.body},
  divider: {height: 2, backgroundColor: 'rgba(255,255,255,0.08)'},
  group: {backgroundColor: colors.raised, borderRadius: 22, marginBottom: 34},
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 96,
    paddingLeft: 26,
    borderRadius: 22,
  },
  glyph: {width: 44, alignItems: 'center', justifyContent: 'center', marginRight: 24},
  sectionBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 30,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  sectionRule: {borderBottomColor: 'rgba(255,255,255,0.08)'},
  noRule: {borderBottomColor: 'transparent'},
  separator: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.24)',
    marginTop: 40,
    marginBottom: 16,
  },
  track: {
    width: 104,
    height: 64,
    borderRadius: 32,
    borderWidth: 4,
    borderColor: 'transparent',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  thumb: {width: 40, height: 40, borderRadius: 20},
  thumbOn: {backgroundColor: colors.ground, alignSelf: 'flex-end'},
  thumbOff: {width: 24, height: 24},
  block: {minHeight: 96, paddingVertical: 16, paddingHorizontal: 28, borderRadius: 20},
  face: {alignItems: 'center', justifyContent: 'center'},
  initial: {color: '#fff', fontWeight: '700'},
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  danger: {color: colors.error},
  dim: {opacity: 0.4},
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrimTop: {justifyContent: 'flex-start', paddingTop: 144},
  dialog: {width: 820, backgroundColor: colors.raised, borderRadius: 28, padding: 48},
  dialogTitle: {color: colors.text, fontSize: type.heading, fontWeight: '700'},
  dialogBody: {color: colors.secondary, fontSize: type.body, marginTop: 8, marginBottom: 24},
  choice: {backgroundColor: colors.ground, borderRadius: 12, padding: 20, marginBottom: 16},
  choiceFocused: {backgroundColor: colors.focus},
  choiceText: {color: colors.text, fontSize: type.body, textAlign: 'center', fontWeight: '600'},
});
