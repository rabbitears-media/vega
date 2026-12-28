/** The server API this build is written against: the core package's version, which a unit test holds it to. */
export const API_VERSION = '0.61.1';

/**
 * The API version each batch of queued actions claims: the oldest server
 * release whose spec has the same requests the queue sends, so every server
 * from it on replays them. REPLAY_FINGERPRINT hashes those requests in the
 * core package's spec, and a unit test fails when they change.
 */
export const REPLAY_VERSION = '0.60.0';
export const REPLAY_FINGERPRINT = '6fc739ddccc90402';

/** Whether version is older than floor, part by part; a version that ends where another goes on is the older. */
export function precedes(version: string, floor: string): boolean {
  const a = numbers(version);
  const b = numbers(floor);
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i];
  return a.length < b.length;
}

const numbers = (v: string) => v.split('.').map((p) => parseInt(p, 10) || 0);
