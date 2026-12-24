import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {QUEUED_OPERATIONS} from '../src/sync/queue';
import {API_VERSION, REPLAY_FINGERPRINT, REPLAY_VERSION} from '../src/sync/version';

interface Surface {
  version: string;
  operations: Record<string, Record<string, unknown>>;
}

const surface: Surface = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'resources', 'replay-surface.json'), 'utf8'),
);

const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v !== null && typeof v === 'object'
    ? `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
        .join(',')}}`
    : JSON.stringify(v);

/** The batch request and every request the queue sends, as the spec has them. */
function fingerprint(s: Surface): string {
  const requests = Object.fromEntries(
    ['replaySyncActions', ...QUEUED_OPERATIONS].map((op) => [op, s.operations[op]]),
  );
  return crypto.createHash('sha256').update(canonical(requests)).digest('hex').slice(0, 16);
}

const numbers = (v: string) => v.split('.').map(Number);

test('the replay surface is of the spec the core package was built from', () => {
  if (surface.version !== API_VERSION)
    throw new Error(
      `test/resources/replay-surface.json is of ${surface.version}; run make replay-surface.`,
    );
});

test('every queued operation is one the server replays', () => {
  for (const op of QUEUED_OPERATIONS)
    expect([op, surface.operations[op]?.['x-replayable']]).toEqual([op, true]);
});

test('the replay version is no newer than the spec', () => {
  const [a, b] = [numbers(REPLAY_VERSION), numbers(surface.version)];
  const order = a.map((n, i) => n - b[i]).find((d) => d !== 0) ?? 0;
  expect(order).toBeLessThanOrEqual(0);
});

test('the requests queued actions replay as are those of the replay version', () => {
  const now = fingerprint(surface);
  if (now !== REPLAY_FINGERPRINT)
    throw new Error(
      `A queued request changed: set REPLAY_VERSION in src/sync/version.ts to ${surface.version} ` +
        `and REPLAY_FINGERPRINT to '${now}'.`,
    );
});
