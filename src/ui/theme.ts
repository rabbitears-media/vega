// The TV's look, at 1920×1080: dark ground, light text, a lift on focus.
import {Dimensions, StyleSheet} from 'react-native';
export const colors = {
  ground: '#0b0b0f',
  raised: '#1c1c24',
  focus: '#ffffff',
  text: '#ffffff',
  secondary: '#a7a7b3',
  accent: '#f5c518',
  error: '#ff6b6b',
};

/** The server's eight profile colors, by tint(id, 8) where a profile names none. */
export const profileColors = [
  '#3C4170',
  '#2E6B5B',
  '#6B3A2E',
  '#5B4A8A',
  '#8A5A2B',
  '#2E5B8A',
  '#6B2E5A',
  '#4A6B2E',
];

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

/**
 * StyleSheet.create with sizes given at 1920×1080, scaled to the window,
 * which is smaller on Vega (960 wide on the Virtual Device).
 */
export function sheet<T extends StyleSheet.NamedStyles<T>>(styles: T): T {
  const k = Dimensions.get('window').width / 1920;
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
