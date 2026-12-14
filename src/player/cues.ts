// Sidecar subtitles drawn by the player screen itself, as on Apple TV: one
// path for HLS and direct play, and a track switch needs no reload.
export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

const TIME = /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;

const ms = (t: string) =>
  Math.round(
    t
      .replace(',', '.')
      .split(':')
      .reduce((a, p) => a * 60 + parseFloat(p), 0) * 1000,
  );

/** WebVTT or SRT; markup tags are dropped, line breaks kept. */
export function parseCues(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => TIME.test(l));
    if (at < 0) continue;
    const [, from, to] = TIME.exec(lines[at])!;
    const body = lines
      .slice(at + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (body) cues.push({startMs: ms(from), endMs: ms(to), text: body});
  }
  return cues.sort((a, b) => a.startMs - b.startMs);
}

/** The text of every cue showing at positionMs, joined; undefined when none. */
export function cueAt(cues: Cue[], positionMs: number): string | undefined {
  const on = cues.filter((c) => c.startMs <= positionMs && positionMs < c.endMs);
  return on.length ? on.map((c) => c.text).join('\n') : undefined;
}
