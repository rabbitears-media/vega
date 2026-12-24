// A tile of a library or search grid: art with the watch dot and progress bar
// over it, then its title and line.
import {stepLabel, watchIcon, type WatchStep} from '@rabbit-ears/core/watched';
import React from 'react';
import {Dimensions, Image, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import {Focusable} from '../../focus';
import {Icon} from '../../icon';
import {useStaticModel} from '../../model-context';
import {colors, sheet} from '../../theme';

export type Shape = 'poster' | 'square' | 'wide' | 'round';

export interface TileProps {
  title: string;
  line?: string;
  /** Server-relative. */
  art?: string;
  shape?: Shape;
  step?: WatchStep;
  progress?: number;
  preferred?: boolean;
  /** What Play/Pause does while it holds focus, as play a title in progress or up next. */
  onPlayKey?: () => void;
  /** The tile's width in 1920 units, for a grid that fills its row; else the shape's own. */
  width?: number;
  onPress: () => void;
}

const ASPECT: Record<Shape, number> = {poster: 1.5, square: 1, wide: 9 / 16, round: 1};

/**
 * The corner mark of a title or container by how much is watched, in the
 * accent: a dot, then a ring with a wedge of what is left; none once watched.
 * `size` is the mark's, and `style` places it elsewhere than a tile's corner.
 */
export function WatchDot(p: {step?: WatchStep; size?: number; style?: StyleProp<ViewStyle>}) {
  if (p.step === undefined || p.step >= 100) return null;
  return (
    <View accessible aria-label={stepLabel(p.step)} style={[styles.dot, p.style]}>
      <Icon name={watchIcon(p.step)} size={p.size ?? 24} color={colors.accent} />
    </View>
  );
}

export function Tile(p: TileProps) {
  const source = useStaticModel().image(p.art);
  const shape = p.shape ?? 'poster';
  const progress = p.progress && (p.step ?? 0) < 100 ? p.progress : 0;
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
            <WatchDot step={p.step} />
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
    padding: 2,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
});
