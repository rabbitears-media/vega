import {FEATURES, hasFeature} from '../src/app/features';
import {REPLAY_VERSION, precedes} from '../src/sync/version';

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
