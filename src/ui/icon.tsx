// The app's icons: the Lucide icons src/ui/lucide-icons.json lists, by name, and the brand mark.
import {
  Circle,
  Ellipse,
  Line,
  Path,
  Polygon,
  Polyline,
  Rect,
  Svg,
  // eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
} from '@amazon-devices/react-native-svg';
import React from 'react';
import {Dimensions} from 'react-native';
import {LUCIDE, type LucideName, type LucideTag} from './lucide';
import {colors} from './theme';

export type IconName = LucideName;

const SHAPES: Record<LucideTag, React.ElementType> = {
  path: Path,
  circle: Circle,
  rect: Rect,
  line: Line,
  polyline: Polyline,
  polygon: Polygon,
  ellipse: Ellipse,
};

/** An icon [size] units across at 1920 wide, scaled to the window as `sheet` scales. */
export function Icon(p: {name: IconName; size?: number; color?: string}) {
  const px = ((p.size ?? 40) * Dimensions.get('window').width) / 1920;
  const color = p.color ?? colors.text;
  return (
    <Svg viewBox="0 0 24 24" width={px} height={px} aria-hidden>
      {LUCIDE[p.name].map(([tag, attrs], i) => {
        const Shape = SHAPES[tag];
        return (
          <Shape
            key={i}
            {...attrs}
            fill={attrs.fill === 'currentColor' ? color : 'none'}
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </Svg>
  );
}

/** The brand mark: rabbit ears over a set. */
export function Logo({size = 48}: {size?: number}) {
  const px = (size * Dimensions.get('window').width) / 1920;
  return (
    <Svg viewBox="0 0 24 24" width={px} height={px} aria-hidden>
      <Path
        d="M12 13 6 3M12 13l6-10"
        fill="none"
        stroke={colors.accent}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Rect
        x={4}
        y={13}
        width={16}
        height={8}
        rx={2}
        fill="none"
        stroke={colors.accent}
        strokeWidth={2}
      />
    </Svg>
  );
}
