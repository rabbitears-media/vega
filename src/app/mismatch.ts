// A server that answered, but with what this build can't use, named by the
// version its Health gives. It is told apart from no answer at all: a
// mismatch keeps the sign-in and says which side to update. What each
// usable check requires is what the app reads of that answer without a
// check of its own; every other field defaults when absent, and fields and
// values a newer server adds are passed by.
import {ApiError, type Schemas} from '@rabbit-ears/core';
import {API_VERSION, REPLAY_VERSION, precedes} from '../sync/version';
import {patientHealth} from './reach';

export type Mismatch =
  /** The server is older than REPLAY_VERSION. */
  | {kind: 'server-behind'; host: string; server: string}
  /** The server is not too old, yet its answers don't read; no server is a Health that did not read either. */
  | {kind: 'differs'; host: string; server?: string};

export function mismatchTitle(m: Mismatch): string {
  return m.kind === 'server-behind'
    ? 'This server needs an update'
    : 'This app and the server don’t match';
}

export function mismatchDetail(m: Mismatch): string {
  if (m.kind === 'server-behind')
    return `${m.host} runs Rabbit Ears ${m.server}. This app needs ${REPLAY_VERSION} or later.`;
  const runs = m.server ? `runs Rabbit Ears ${m.server}` : 'runs a Rabbit Ears this app can’t read';
  return `${m.host} ${runs}; this app was built for ${API_VERSION}. Update whichever is older.`;
}

export class MismatchError extends Error {
  constructor(readonly mismatch: Mismatch) {
    super(`${mismatchTitle(mismatch)}. ${mismatchDetail(mismatch)}`);
  }
}

/** An answer that can't be used, from a server whose Health then gave no answer. */
export class Unreadable extends Error {
  constructor() {
    super('The server’s answer couldn’t be read.');
  }
}

/** The server at base as a person reads it: without its scheme. */
export const host = (base: string) => base.replace(/^https?:\/\//, '');

/**
 * The mismatch the server at base names now, by the version its Health
 * gives; none when Health gets no answer, or answers an error status.
 */
export async function serverMismatch(
  fetch: (req: Request) => Promise<Response>,
  base: string,
): Promise<Mismatch | undefined> {
  let version: unknown;
  try {
    version = ((await patientHealth(fetch, base)) as {version?: unknown} | undefined)?.version;
  } catch (e) {
    return e instanceof SyntaxError ? {kind: 'differs', host: host(base)} : undefined;
  }
  if (typeof version !== 'string') return {kind: 'differs', host: host(base)};
  return precedes(version, REPLAY_VERSION)
    ? {kind: 'server-behind', host: host(base), server: version}
    : {kind: 'differs', host: host(base), server: version};
}

/**
 * The server's own refusal, in its error format, that a launch's read takes
 * as a mismatch: below 500, and neither unauthorized nor internal. A proxy's
 * error page has no code.
 */
export function refusedOwn(e: unknown): boolean {
  return (
    e instanceof ApiError &&
    !!e.code &&
    e.status < 500 &&
    e.code !== 'unauthorized' &&
    e.code !== 'internal'
  );
}

/**
 * call's answer when usable; else the mismatch the server names, else
 * Unreadable. A refusal, which says why in its own words, and no answer
 * throw as they came.
 */
export async function checked<T>(
  call: () => Promise<unknown>,
  usable: (answer: unknown) => answer is T,
  mismatch: () => Promise<Mismatch | undefined>,
): Promise<T> {
  let answer: unknown;
  try {
    answer = await call();
  } catch (e) {
    // A success whose body is not JSON.
    if (!(e instanceof SyntaxError)) throw e;
  }
  if (usable(answer)) return answer;
  const m = await mismatch();
  throw m ? new MismatchError(m) : new Unreadable();
}

const text = (v: unknown): v is string => typeof v === 'string';
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function usableProfile(p: unknown): boolean {
  return (
    object(p) &&
    text(p.id) &&
    text(p.name) &&
    text(p.kind) &&
    typeof p.hasPin === 'boolean' &&
    typeof p.pending === 'boolean'
  );
}

export function usableMe(me: unknown): me is Schemas['Me'] {
  return (
    object(me) &&
    text(me.activeProfileId) &&
    object(me.device) &&
    text(me.device.id) &&
    text(me.device.name) &&
    object(me.account) &&
    text(me.account.id) &&
    text(me.account.name) &&
    Array.isArray(me.profiles) &&
    me.profiles.every(usableProfile)
  );
}

export function usableSignIn(result: unknown): result is Schemas['SignInResult'] {
  return (
    object(result) &&
    text(result.token) &&
    usableMe(result.me) &&
    (result.households === undefined ||
      (Array.isArray(result.households) &&
        result.households.every((h) => object(h) && text(h.id) && text(h.name))))
  );
}

export function usableLink(link: unknown): link is Schemas['DeviceLinkCreated'] {
  return (
    object(link) && text(link.id) && text(link.code) && text(link.pollToken) && text(link.expiresAt)
  );
}

/** A poll whose status is any text: one a newer server adds keeps the link waiting. */
export function usablePoll(poll: unknown): poll is Schemas['DeviceLinkPoll'] {
  return (
    object(poll) && text(poll.status) && (poll.signIn === undefined || usableSignIn(poll.signIn))
  );
}
