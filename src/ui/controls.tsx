// The controls several screens share beyond Button: the watched and star marks
// of a controls row, and the pill row of a screen's views.
import {MARK_UNWATCHED, MARK_WATCHED} from '@rabbit-ears/core/copy';
import type {WatchStatus} from '@rabbit-ears/core/watched';
import React from 'react';
import {Text, type StyleProp, type ViewStyle} from 'react-native';
import {Button, Focusable, FocusRow} from './focus';
import type {IconName} from './icon';
import {colors, sheet} from './theme';

const WATCHED_ICON: Record<WatchStatus, IconName> = {
  unwatched: 'lucide:circle-filled',
  partial: 'lucide:contrast-filled-mirrored',
  watched: 'lucide:circle',
};

/** The watched toggle, as the mark of its status in the accent; `label` names what it sets. */
export function WatchedButton(p: {status: WatchStatus; label?: string; onPress: () => void}) {
  return (
    <Button
      iconOnly
      icon={WATCHED_ICON[p.status]}
      tint={colors.accent}
      title={p.label ?? (p.status === 'watched' ? MARK_UNWATCHED : MARK_WATCHED)}
      onPress={p.onPress}
    />
  );
}

/** The star, solid in the accent while on; `label` and `hint` name what it sets. */
export function StarButton(p: {
  on: boolean;
  label?: string;
  hint?: string;
  round?: boolean;
  onPress: () => void;
}) {
  return (
    <Button
      iconOnly
      round={p.round}
      icon={p.on ? 'lucide:star-filled' : 'lucide:star'}
      tint={p.on ? colors.accent : undefined}
      title={p.label ?? (p.on ? 'Unfavorite' : 'Favorite')}
      hint={p.hint}
      onPress={p.onPress}
    />
  );
}

/** A view of a screen, as the top bar's tabs: tinted while it shows, light while focused. */
export function Chip(p: {
  title: string;
  active?: boolean;
  preferred?: boolean;
  onPress: () => void;
}) {
  return (
    <Focusable
      label={p.title}
      hint={`Shows ${p.title}`}
      preferred={p.preferred}
      onPress={p.onPress}
      style={[styles.tab, p.active && styles.tabOn]}
      focusedStyle={styles.tabFocused}>
      {(focused) => (
        <Text
          style={[styles.tabText, p.active && styles.tabTextOn, focused && styles.tabTextFocused]}>
          {p.title}
        </Text>
      )}
    </Focusable>
  );
}

/** The views along the top of a screen as pills, the one showing tinted; `style` places the row. */
export function Tabs<T extends string>(p: {
  options: {key: T; title: string}[];
  selected: T;
  /** The view that takes focus when the screen shows. */
  preferred?: T;
  onSelect: (key: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <FocusRow style={[styles.tabs, p.style]}>
      {p.options.map((o) => (
        <Chip
          key={o.key}
          title={o.title}
          active={o.key === p.selected}
          preferred={o.key === p.preferred}
          onPress={() => p.onSelect(o.key)}
        />
      ))}
    </FocusRow>
  );
}

const styles = sheet({
  tabs: {flexDirection: 'row'},
  tab: {paddingHorizontal: 26, paddingVertical: 12, borderRadius: 40, marginRight: 4},
  tabOn: {backgroundColor: colors.tabCurrent},
  tabFocused: {backgroundColor: colors.focus, transform: [{scale: 1.08}]},
  tabText: {color: colors.tabText, fontSize: 26, fontWeight: '600', lineHeight: 36},
  tabTextOn: {color: '#ffffff'},
  tabTextFocused: {color: colors.ground},
});
