// The TV's look, at 1920×1080: every client's dark palette, light text, a
// lift and a light fill on focus.
import {Dimensions, StyleSheet} from 'react-native';
export const colors = {
  ground: '#1c1c1e',
  raised: '#2a2a2d',
  /** A control's fill at rest. */
  tonal: 'rgba(255,255,255,0.12)',
  /** The tab bar's pill. */
  bar: 'rgba(72,72,76,0.7)',
  /** The current tab's tint within the bar. */
  tabCurrent: 'rgba(255,255,255,0.26)',
  tabText: '#d1d1d6',
  focus: '#f2f2f7',
  text: '#f2f2f7',
  secondary: '#c7c7cc',
  /** Secondary text on a focused light fill. */
  onLight: 'rgba(28,28,30,0.7)',
  dim: '#98989d',
  /** Goldenrod: the primary action, progress, and what costs the server work. */
  accent: '#f2b33d',
  /** Green: direct play and anything free. */
  ok: '#5bd47a',
  error: '#ff6b6b',
};

export const type = {
  title: 72,
  heading: 40,
  body: 28,
  small: 22,
};

/** The screen's side gutter, where TV overscan may cut. */
export const gutter = 96;

const UNSCALED = new Set([
  'flex',
  'flexGrow',
  'flexShrink',
  'opacity',
  'zIndex',
  'aspectRatio',
  'elevation',
]);

/** A size given at 1920×1080, scaled to the window as `sheet` scales a style's. */
export const scale = (n: number) => (n * Dimensions.get('window').width) / 1920;

/**
 * StyleSheet.create with sizes given at 1920×1080, scaled to the window,
 * which is smaller on Vega (960 wide on the Virtual Device).
 */
export function sheet<T extends StyleSheet.NamedStyles<T>>(styles: T): T {
  const k = scale(1);
  const scaled = Object.fromEntries(
    Object.entries(styles).map(([name, style]) => [
      name,
      Object.fromEntries(
        Object.entries(style as object).map(([key, v]) => [
          key,
          typeof v === 'number' && !UNSCALED.has(key) ? v * k : v,
        ]),
      ),
    ]),
  );
  return StyleSheet.create(scaled as T);
}
