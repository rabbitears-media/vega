// The app's one MusicPlayer, which the integrator provides above the shell;
// without one the screens browse and offer no playback.
import {createContext, useContext, useEffect, useReducer, useRef} from 'react';
import type {MusicPlayer, MusicState} from '../../../app/music-player';

export const MusicPlayerContext = createContext<MusicPlayer | undefined>(undefined);

export const useMusicPlayer = () => useContext(MusicPlayerContext);

const IDLE: MusicState = {
  active: false,
  playing: false,
  loading: false,
  positionMs: 0,
  shuffle: false,
  repeat: 'off',
  from: '',
  upNext: [],
};

/** The player's state, drawing again on each change. */
export function useMusicState(): MusicState {
  const player = useMusicPlayer();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => player?.subscribe(redraw), [player]);
  return player?.state ?? IDLE;
}

/** One value of the player's state, drawing again only when it changes: a row asks the one thing it shows. */
export function useMusicSelect<T>(select: (s: MusicState) => T): T {
  const player = useMusicPlayer();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const chosen = useRef(select);
  chosen.current = select;
  const seen = useRef<T | undefined>(undefined);
  const value = select(player?.state ?? IDLE);
  seen.current = value;
  useEffect(
    () =>
      player?.subscribe(() => {
        if (!Object.is(chosen.current(player.state), seen.current)) redraw();
      }),
    [player],
  );
  return value;
}
