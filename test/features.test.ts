import {FEATURES, followKinds, hasFeature} from '../src/app/features';
import {REPLAY_VERSION, precedes} from '../src/sync/version';
import {FakeServer, quietEvents} from './support/fake-server';

const health = {status: 'ok', version: '0.62.0'};

test('a feature is on only when the server lists its name', () => {
  const newer = {...health, features: ['diagnostic-report', 'future-feature']};
  expect(hasFeature(newer, 'diagnostic-report')).toBe(true);
  expect(hasFeature(newer, 'watch-parties')).toBe(false);
});

test('a server that lists none, or sends what is no list, has none', () => {
  expect(hasFeature(health, 'diagnostic-report')).toBe(false);
  expect(hasFeature({...health, features: 'diagnostic-report'}, 'diagnostic-report')).toBe(false);
  expect(hasFeature(undefined, 'diagnostic-report')).toBe(false);
});

/** Throws naming each gate every supported server passes: introduced at or before REPLAY_VERSION. */
function noDeadGates(features: Record<string, string>) {
  const dead = Object.entries(features).filter(([, since]) => !precedes(REPLAY_VERSION, since));
  if (dead.length)
    throw new Error(
      `${dead.map(([name, since]) => `${name} (${since})`).join(', ')}: every server from ` +
        `${REPLAY_VERSION}, the oldest this build supports, has it, so the gate is dead code and ` +
        'should be removed.',
    );
}

test('each feature gated is one some supported server lacks', () => {
  noDeadGates(FEATURES);
});

test('a gate introduced at or before the oldest supported server fails as dead code', () => {
  expect(() => noDeadGates({...FEATURES, synthetic: REPLAY_VERSION})).toThrow(
    'the gate is dead code and should be removed',
  );
  expect(() => noDeadGates({...FEATURES, synthetic: '0.59.0'})).toThrow('synthetic (0.59.0)');
  expect(() => noDeadGates({...FEATURES, synthetic: '0.60.1'})).not.toThrow();
});

/** The `kinds` and `exact` the follow's first `GET /events` asked, after letting it start. */
async function firstAsk(server: FakeServer, kinds: Parameters<typeof followKinds>[1]) {
  server.on('GET /events', quietEvents);
  const stop = followKinds(server.api(), kinds, {onEvents: () => {}});
  await new Promise((r) => setTimeout(r, 20));
  stop();
  const ask = server.sent.find((s) => s.path === '/events');
  return ask && {kinds: ask.query.getAll('kinds'), exact: ask.query.get('exact')};
}

test('events are followed by exactly the kinds named on a server that lists events-exact-kinds', async () => {
  const server = new FakeServer();
  server.on('GET /health', () => ({body: {...health, features: ['events-exact-kinds']}}));
  expect(await firstAsk(server, ['playback', 'watch_together'])).toEqual({
    kinds: ['playback', 'watch_together'],
    exact: 'true',
  });
});

test('events are followed by the default kinds on a server without it, or one whose Health fails', async () => {
  const older = new FakeServer();
  older.on('GET /health', () => ({body: health}));
  expect(await firstAsk(older, ['playback'])).toEqual({
    kinds: ['library', 'household', 'progress'],
    exact: null,
  });
  const failing = new FakeServer();
  failing.on('GET /health', () => ({status: 500, body: {code: 'internal', message: 'No.'}}));
  expect(await firstAsk(failing, ['playback'])).toMatchObject({exact: null});
});

test('a follow stopped before Health answers never asks for events', async () => {
  const server = new FakeServer();
  server.on('GET /health', () => ({body: {...health, features: ['events-exact-kinds']}}));
  server.on('GET /events', quietEvents);
  followKinds(server.api(), ['playback'], {onEvents: () => {}})();
  await new Promise((r) => setTimeout(r, 20));
  expect(server.paths('GET')).not.toContain('/events');
});
