// The app's icons, the web client's: one 24-unit stroke path each, and the
// Lucide icons src/ui/lucide-icons.json lists, named `lucide:<name>`.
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

const PATHS = {
  play: 'M7 4v16l13-8z',
  pause: 'M6 4h3v16H6zM15 4h3v16h-3z',
  back: 'M15 5l-7 7 7 7',
  ahead: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  check: 'M5 12l5 5 9-10',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  moreV: 'M12 5h.01M12 12h.01M12 19h.01',
  ring: 'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16z',
  half: 'M12 4a8 8 0 0 0 0 16z',
  cc: 'M3 6h18v12H3zM8 11h3M14 11h3M8 14h3M14 14h3',
  next: 'M5 5l9 7-9 7zM17 5v14',
  prev: 'M19 5l-9 7 9 7zM7 5v14',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  lockOpen: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 7.5-2',
  backspace: 'M9 5h12v14H9l-6-7zM13 9.5l4 5M17 9.5l-4 5',
  home: 'M4 11l8-7 8 7M6 10v10h12V10M10 20v-5h4v5',
  up: 'M6 15l6-6 6 6',
  plus: 'M12 5v14M5 12h14',
  filter: 'M4 6h16M7 12h10M10 18h4',
  tv: 'M3 5h18v13H3zM8 21h8',
  vol: 'M4 9v6h4l5 4V5L8 9zM16 8a5 5 0 0 1 0 8',
  shuffle: 'M3 7h4l10 10h4M3 17h4l10-10h4M18 4l3 3-3 3M18 14l3 3-3 3',
  repeat: 'M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3',
  repeatOne:
    'M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3M11 10.5l1.5-1v5.5',
  x: 'M6 6l12 12M18 6L6 18',
  stop: 'M7 7h10v10H7z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 11v6M12 7.5v.01',
  users:
    'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 0 1 0 6M18 14c2 .5 3 2 3 5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 1 0 0-14zM20 20l-4-4',
  movie: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
  album: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4z',
  song: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  video: 'M3 6h18v12H3zM10 9l5 3-5 3z',
  playlist: 'M4 6h16M4 11h16M4 16h8M17 20a2 2 0 1 0 0-4 2 2 0 1 0 0 4zM19 18v-6l3 1',
  station:
    'M12 10a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM7.5 8a6 6 0 0 0 0 8M16.5 8a6 6 0 0 1 0 8M4.5 5a10 10 0 0 0 0 14M19.5 5a10 10 0 0 1 0 14',
  collection: 'M8 8h12v12H8zM4 16V4h12',
  order: 'M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4',
  person: 'M12 4a4 4 0 1 0 0 8 4 4 0 1 0 0-8zM4 20c0-4 4-6 8-6s8 2 8 6',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
  sparkle:
    'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z',
};

/** Marks drawn as an outline over a solid shape: a set star, an unwatched dot, a partly watched half. */
const SOLIDS = {
  starOn: {line: PATHS.star, solid: PATHS.star},
  dot: {line: PATHS.ring, solid: PATHS.ring},
  ringHalf: {line: PATHS.ring, solid: PATHS.half},
};

export type IconName = keyof typeof PATHS | keyof typeof SOLIDS | `lucide:${LucideName}`;

const SHAPES: Record<LucideTag, React.ElementType> = {
  path: Path,
  circle: Circle,
  rect: Rect,
  line: Line,
  polyline: Polyline,
  polygon: Polygon,
  ellipse: Ellipse,
};

/** Drawn filled rather than outlined. */
const FILLED = new Set(['play', 'pause', 'stop']);

/** An icon [size] units across at 1920 wide, scaled to the window as `sheet` scales. */
export function Icon(p: {name: IconName; size?: number; color?: string; filled?: boolean}) {
  const px = ((p.size ?? 40) * Dimensions.get('window').width) / 1920;
  const color = p.color ?? colors.text;
  if (p.name.startsWith('lucide:')) {
    return (
      <Svg viewBox="0 0 24 24" width={px} height={px} aria-hidden>
        {LUCIDE[p.name.slice('lucide:'.length) as LucideName].map(([tag, attrs], i) => {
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
  const solid = p.name in SOLIDS ? SOLIDS[p.name as keyof typeof SOLIDS] : undefined;
  const filled = p.filled ?? FILLED.has(p.name);
  return (
    <Svg viewBox="0 0 24 24" width={px} height={px} aria-hidden>
      {solid ? <Path d={solid.solid} fill={color} /> : null}
      <Path
        d={solid?.line ?? PATHS[p.name as keyof typeof PATHS]}
        fill={filled && !solid ? color : 'none'}
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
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
