// A tile of a library or search grid: art with the watch dot and progress bar
// over it, then its title and line.
import type {WatchStatus} from '@rabbit-ears/core/watched';
import React from 'react';
import {Image, Text, View} from 'react-native';
import {Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {colors, type, sheet} from '../../theme';

export type Shape = 'poster' | 'square' | 'wide' | 'round';

export interface TileProps {
  title: string;
  line?: string;
  /** Server-relative. */
  art?: string;
  shape?: Shape;
  status?: WatchStatus;
  progress?: number;
  preferred?: boolean;
  onPress: () => void;
}

const DOT = {unwatched: 'Unwatched', partial: 'Partly watched'} as const;

/** The corner mark of an unwatched or partly watched title; none once watched. */
export function WatchDot({status}: {status?: WatchStatus}) {
  if (!status || status === 'watched') return null;
  return (
    <View
      accessible
      aria-label={DOT[status]}
      style={[styles.dot, status === 'unwatched' && styles.dotFilled]}>
      {status === 'partial' ? <View style={styles.dotHalf} /> : null}
    </View>
  );
}

export function Tile(p: TileProps) {
  const model = useModel();
  const shape = p.shape ?? 'poster';
  const progress = p.progress && p.status !== 'watched' ? p.progress : 0;
  return (
    <Focusable
      preferred={p.preferred}
      label={p.title}
      hint="Opens it"
      focusedStyle={styles.none}
      style={[styles.tile, shape === 'wide' && styles.tileWide]}
      onPress={p.onPress}>
      {(focused) => (
        <>
          <View style={[styles.art, styles[shape], focused && styles.focused]}>
            {p.art ? (
              <Image
                source={{uri: model.url(p.art), headers: model.auth}}
                style={styles.image}
                aria-label={p.title}
                resizeMode="cover"
              />
            ) : null}
            <WatchDot status={p.status} />
            {progress ? <View style={[styles.progress, {width: `${progress * 100}%`}]} /> : null}
          </View>
          <Text
            numberOfLines={1}
            style={[styles.caption, shape === 'round' && styles.centered, focused && styles.lit]}>
            {p.title}
          </Text>
          {p.line ? (
            <Text numberOfLines={1} style={[styles.line, shape === 'round' && styles.centered]}>
              {p.line}
            </Text>
          ) : null}
        </>
      )}
    </Focusable>
  );
}

/** A poster's row in a grid: its art, two lines of text and the gap below, scaled to the window. */
export const posterRow = sheet({row: {height: 330 + 10 + 30 + 30 + 40}}).row;

const styles = sheet({
  tile: {width: 220, marginRight: 28},
  tileWide: {width: 340},
  none: {},
  // The art's border shows focus; a lift would clip at the grid's edge.
  art: {
    borderRadius: 10,
    backgroundColor: colors.raised,
    overflow: 'hidden',
    borderWidth: 4,
    borderColor: 'transparent',
  },
  poster: {width: 220, height: 330},
  square: {width: 220, height: 220},
  wide: {width: 340, height: 191},
  round: {width: 220, height: 220, borderRadius: 110},
  focused: {borderColor: colors.focus},
  image: {width: '100%', height: '100%'},
  progress: {position: 'absolute', left: 0, bottom: 0, height: 8, backgroundColor: colors.accent},
  caption: {color: colors.secondary, fontSize: type.small, lineHeight: 30, marginTop: 10},
  lit: {color: colors.text},
  centered: {textAlign: 'center'},
  line: {color: colors.secondary, fontSize: type.small, lineHeight: 30, opacity: 0.7},
  dot: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: colors.accent,
    overflow: 'hidden',
  },
  dotFilled: {backgroundColor: colors.accent},
  dotHalf: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 9,
    backgroundColor: colors.accent,
  },
});
