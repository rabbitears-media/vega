// Linking this TV: the server gives a code, the TV shows it with its QR
// image, and polls until an adult approves it elsewhere, which signs it in.
import {API_BASE, ok, type Api, type Schemas} from '@rabbit-ears/core';

export type LinkState =
  | {kind: 'starting'}
  | {kind: 'waiting'; link: Schemas['DeviceLinkCreated']; qr: string}
  | {kind: 'expired'}
  | {kind: 'denied'}
  | {kind: 'failed'; message: string}
  | {kind: 'approved'; signIn: Schemas['SignInResult']};

export interface LinkOptions {
  api: Api;
  /** The server's origin. */
  base: string;
  deviceName: string;
  onState(state: LinkState): void;
  sleep?: (ms: number) => Promise<void>;
}

/** The server asks for a poll every 5 seconds. */
const INTERVAL = 5000;

/** Runs one link until it ends or the function returned is called. */
export function runLink(o: LinkOptions): () => void {
  let stopped = false;
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const tell = (s: LinkState) => !stopped && o.onState(s);
  (async () => {
    tell({kind: 'starting'});
    let link: Schemas['DeviceLinkCreated'];
    try {
      link = await ok(
        o.api.POST('/device-links', {body: {deviceName: o.deviceName, platform: PLATFORM}}),
      );
    } catch (e) {
      return tell({kind: 'failed', message: e instanceof Error ? e.message : String(e)});
    }
    const qr = `${o.base}${API_BASE}/device-links/${link.id}/qr?token=${encodeURIComponent(
      link.pollToken,
    )}`;
    tell({kind: 'waiting', link, qr});
    while (!stopped) {
      await sleep(INTERVAL);
      if (stopped) return;
      // An unreachable server or a server error keeps waiting; the code may still be approved.
      const poll = await ok(
        o.api.GET('/device-links/{linkId}', {
          params: {path: {linkId: link.id}, query: {token: link.pollToken}},
        }),
      ).catch(() => undefined);
      if (!poll || poll.status === 'pending') continue;
      if (poll.status === 'approved' && poll.signIn)
        return tell({kind: 'approved', signIn: poll.signIn});
      if (poll.status === 'denied') return tell({kind: 'denied'});
      if (poll.status === 'expired') return tell({kind: 'expired'});
    }
  })();
  return () => {
    stopped = true;
  };
}

/** `media.example.com:8477/link`: where to type the code when the QR cannot be scanned. */
export function linkAddress(base: string, publicUrl?: string): string {
  const url = publicUrl || base;
  return (
    url
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '')
      .replace(/:443$|:80$/, '') + '/link'
  );
}

/**
 * The platform this device reports to the server, the only place the app names
 * one. The server's shared Platform enum has no `vega`, and released Apple and
 * Android apps cannot decode an enum value they do not know; Android is the
 * nearest value. Switch this to `'vega'` once the server's enum has it and the
 * Apple and Android releases that decode unknown values are out.
 */
export const PLATFORM: Schemas['Platform'] = 'android';
