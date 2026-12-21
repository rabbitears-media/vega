// A tile of a library or search grid: art with the watch dot and progress bar
// over it, then its title and line.
import type {WatchStatus} from '@rabbit-ears/core/watched';
import React from 'react';
import {Dimensions, Image, Text, View} from 'react-native';
import {Focusable} from '../../focus';
import {useStaticModel} from '../../model-context';
import {colors, sheet} from '../../theme';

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
  /** What Play/Pause does while it holds focus, as play a title in progress or up next. */
  onPlayKey?: () => void;
  /** The tile's width in 1920 units, for a grid that fills its row; else the shape's own. */
  width?: number;
  onPress: () => void;
}

const ASPECT: Record<Shape, number> = {poster: 1.5, square: 1, wide: 9 / 16, round: 1};

const DOT = {unwatched: 'Unwatched', partial: 'Partly watched'} as const;

/** The corner mark of an unwatched or partly watched title; none once watched. */
export function WatchDot({status}: {status?: WatchStatus}) {
  if (!status || status === 'watched') return null;
  return (
    <View accessible aria-label={DOT[status]} style={styles.dot}>
      <View style={[styles.mark, status === 'unwatched' && styles.markFilled]}>
        {status === 'partial' ? <View style={styles.markHalf} /> : null}
      </View>
    </View>
  );
}

export function Tile(p: TileProps) {
  const source = useStaticModel().image(p.art);
  const shape = p.shape ?? 'poster';
  const progress = p.progress && p.status !== 'watched' ? p.progress : 0;
  return (
    <Focusable
      preferred={p.preferred}
      onPlayKey={p.onPlayKey}
      label={p.title}
      hint="Opens it"
      focusedStyle={styles.lift}
      style={[styles.tile, shape === 'wide' && styles.tileWide, p.width ? sized(p.width) : null]}
      onPress={p.onPress}>
      {() => (
        <>
          <View style={[styles.art, styles[shape], p.width ? sized(p.width, shape) : null]}>
            {source ? (
              <Image source={source} style={styles.image} aria-label={p.title} resizeMode="cover" />
            ) : null}
            <WatchDot status={p.status} />
            {progress ? (
              <View style={styles.track}>
                <View style={[styles.progress, {width: `${progress * 100}%`}]} />
              </View>
            ) : null}
          </View>
          <Text numberOfLines={1} style={[styles.caption, shape === 'round' && styles.centered]}>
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

/** A tile [width] wide, or its art in [shape], scaled to the window. */
function sized(width: number, shape?: Shape) {
  const k = Dimensions.get('window').width / 1920;
  return shape ? {width: width * k, height: width * ASPECT[shape] * k} : {width: width * k};
}

/** A grid row of posters [width] wide: art, two lines of text and the gap below, scaled to the window. */
export function posterRowOf(width = 220) {
  return {height: ((width * 1.5 + 12 + 34 + 32 + 40) * Dimensions.get('window').width) / 1920};
}

const styles = sheet({
  tile: {width: 220, marginRight: 40},
  tileWide: {width: 380},
  // A lift with no fill, as on Android TV; the grid leaves room for it.
  lift: {transform: [{scale: 1.1}]},
  art: {borderRadius: 16, backgroundColor: colors.raised, overflow: 'hidden'},
  poster: {width: 220, height: 330},
  square: {width: 220, height: 220},
  wide: {width: 380, height: 214},
  round: {width: 220, height: 220, borderRadius: 110},
  image: {width: '100%', height: '100%'},
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 6,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  progress: {height: 6, backgroundColor: colors.accent},
  caption: {color: colors.text, fontSize: 26, fontWeight: '500', lineHeight: 34, marginTop: 12},
  centered: {textAlign: 'center'},
  line: {color: colors.dim, fontSize: 24, lineHeight: 32},
  dot: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 28,
    height: 28,
    borderRadius: 14,
    padding: 4,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  mark: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 3,
    borderColor: colors.accent,
    overflow: 'hidden',
  },
  markFilled: {backgroundColor: colors.accent},
  markHalf: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: '50%',
    backgroundColor: colors.accent,
  },
});
