// What the seek bar shows and does beyond the position: the file's chapters,
// the server's seek-preview frames, and how far a held key scans, as the
// Apple TV player has them.
import type {Schemas} from '@rabbit-ears/core';

export type Chapter = Schemas['Chapter'];
type Previews = Schemas['PreviewFrames'];

/** A key held this long starts scanning, one step each SCAN_MS. */
export const HOLD_MS = 500;
export const SCAN_MS = 250;

/** In start order; fewer than two are none. */
export function chapterList(chapters: Chapter[]): Chapter[] {
  const sorted = [...chapters].sort((a, b) => a.startMs - b.startMs || a.position - b.position);
  return sorted.length < 2 ? [] : sorted;
}

/** The last chapter to start by ms; none before the first starts. */
export function chapterAt(list: Chapter[], ms: number): number | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].startMs <= ms) return i;
  return undefined;
}

/** "3 · Lighthouse Keeper", or "Chapter 3" without a title. */
export function chapterLabel(list: Chapter[], index: number): string {
  const title = list[index].title?.trim();
  return title ? `${index + 1} · ${title}` : `Chapter ${index + 1}`;
}

/** The chapter at ms, or "Chapters" before the first starts. */
export function chapterLine(list: Chapter[], ms: number): string {
  const at = chapterAt(list, ms);
  return at === undefined ? 'Chapters' : chapterLabel(list, at);
}

/** The server-relative frame nearest ms. */
export function previewFrame(previews: Previews | undefined, ms: number): string | undefined {
  if (!previews?.count || !previews.intervalMs) return undefined;
  const n = Math.min(previews.count - 1, Math.max(0, Math.round(ms / previews.intervalMs)));
  return previews.frameUrl.replace('{n}', String(n));
}

/** One scan step for a key held heldMs: 10 s, then 30, 60 and 150 s from 2, 4 and 8 s held. */
export function scanStep(heldMs: number): number {
  if (heldMs >= 8000) return 150_000;
  if (heldMs >= 4000) return 60_000;
  if (heldMs >= 2000) return 30_000;
  return 10_000;
}
