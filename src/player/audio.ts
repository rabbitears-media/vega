// The music player's AudioOutput on a platform Output: what the Output says
// becomes the music player's states, which carry the position, told again
// every half second while a song plays.
import type {AudioOutput, AudioState} from '../app/music-player';
import type {Output} from './player';

export const TICK_MS = 500;

export function audioOutput(out: Output): AudioOutput {
  const listeners = new Set<(s: AudioState) => void>();
  const tell = (s: AudioState) => listeners.forEach((l) => l(s));
  const at = (kind: 'playing' | 'paused') =>
    tell({kind, positionMs: out.positionMs(), durationMs: out.durationMs()});
  let ticker: ReturnType<typeof setInterval> | undefined;
  out.subscribe(({state, reason}) => {
    clearInterval(ticker);
    ticker = undefined;
    switch (state) {
      case 'playing':
        at('playing');
        ticker = setInterval(() => at('playing'), TICK_MS);
        return;
      case 'paused':
        return at('paused');
      case 'loading':
      case 'buffering':
        return tell({kind: 'loading'});
      case 'ended':
        return tell({kind: 'ended'});
      case 'failed':
        return tell({kind: 'failed', message: reason ?? 'The player failed.'});
    }
  });
  return {
    load: (url, startMs, o) =>
      out.load({url, startMs, kind: o?.kind ?? 'file', live: o?.live}, false),
    play: () => out.play(),
    pause: () => out.pause(),
    seek: (ms) => out.seek(ms),
    stop: () => out.stop(),
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
