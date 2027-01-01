import {ok, type Api} from '@rabbit-ears/core';
import {follow, type FollowOptions, type LiveKind} from '@rabbit-ears/core/live';

// Server features this build turns on only for a server whose Health lists
// them, each with the server release that introduced it. A gate stays only
// while some server from REPLAY_VERSION on lacks it.

export const FEATURES: Record<string, string> = {
  'events-exact-kinds': '0.63.0',
  'request-withdraw': '0.64.0',
};

/** Whether the server whose Health is health lists feature name; an absent list lists none. */
export function hasFeature(health: unknown, name: string): boolean {
  const features = (health as {features?: unknown} | undefined)?.features;
  return Array.isArray(features) && features.includes(name);
}

const exactKinds = new WeakMap<Api, Promise<boolean>>();

/**
 * Follows the server's events like `follow`, asking only for kinds on a server that lists
 * events-exact-kinds and for the default kinds on any other, or when its Health can't be read.
 * A Health the caller holds spares the follow its own read.
 */
export function followKinds(
  api: Api,
  kinds: LiveKind[],
  o: Omit<FollowOptions, 'kinds'>,
  health?: unknown,
): () => void {
  let exact = exactKinds.get(api);
  if (!exact) {
    exact = (health ? Promise.resolve(health) : ok(api.GET('/health'))).then((h) =>
      hasFeature(h, 'events-exact-kinds'),
    );
    exactKinds.set(api, exact);
    // A failed read is asked again by the next follow.
    exact.catch(() => exactKinds.delete(api));
  }
  let stop: (() => void) | undefined;
  let stopped = false;
  exact
    .catch(() => false)
    .then((yes) => {
      if (!stopped) stop = follow(api, yes ? {...o, kinds} : o);
    });
  return () => {
    stopped = true;
    stop?.();
  };
}
