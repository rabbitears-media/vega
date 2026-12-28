// Whether what answered at the server's address is the server. A proxy in
// front of a server that is down, or a captive portal, answers in its place;
// to the app such an answer is no answer, as when the network is down. An
// answer is the server's when the caller can use it, or once Health at that
// address answers the server's id.
import {API_BASE, createApi, ok, type Schemas} from '@rabbit-ears/core';

type Fetch = (req: Request) => Promise<Response>;

/** How long Health has to answer. */
const PATIENCE = 5_000;
/** How long Health's verdict on an address stands. */
export const REST = 15_000;

/** A call something other than the server answered; callers read it as a failed connection. */
export class NotTheServer extends TypeError {
  constructor() {
    super('Can’t reach the server.');
  }
}

export interface CheckOptions {
  /** Sends a request as it is; Health is asked through it alone, with no token. */
  fetch: Fetch;
  /** The server's id once known; until then every answer stands as it came. */
  serverId(): string | undefined;
}

export class ServerCheck {
  private verdicts = new Map<string, {proved: boolean; at: number}>();
  private proving = new Map<string, Promise<boolean>>();

  constructor(private o: CheckOptions) {}

  /** fetch to base, failing with NotTheServer an answer that is not the server's. */
  wrap(base: string): Fetch {
    return async (req) => {
      const res = await this.o.fetch(req);
      if (usable(res, req) || req.signal?.aborted) return res;
      await this.stands(base);
      return res;
    };
  }

  /** Throws NotTheServer unless base is the server, or the server's id is not yet known. */
  async stands(base: string): Promise<void> {
    if ((await this.proves(base)) === false) throw new NotTheServer();
  }

  /** Whether Health at base answers the server's id; undefined, unasked, before the id is known. */
  private async proves(base: string): Promise<boolean | undefined> {
    const id = this.o.serverId();
    if (!id) return undefined;
    const verdict = this.verdicts.get(base);
    if (verdict && Date.now() - verdict.at < REST) return verdict.proved;
    let check = this.proving.get(base);
    if (!check) {
      check = answers(this.o.fetch, base, id).then((proved) => {
        this.proving.delete(base);
        this.verdicts.set(base, {proved, at: Date.now()});
        return proved;
      });
      this.proving.set(base, check);
    }
    return check;
  }
}

async function answers(fetch: Fetch, base: string, id: string): Promise<boolean> {
  try {
    const health = await patientHealth(fetch, base);
    return health.serverId?.toLowerCase() === id.toLowerCase();
  } catch {
    return false;
  }
}

/** Health at base, given PATIENCE to answer; its failure is the call's, or an Error once PATIENCE runs out. */
export async function patientHealth(fetch: Fetch, base: string): Promise<Schemas['Health']> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const api = createApi({baseUrl: base + API_BASE, fetch});
    return await Promise.race([
      ok(api.GET('/health', {signal: abort.signal})),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new Error('Health did not answer.'));
        }, PATIENCE);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A 2xx with no body, or whose Content-Type, when it names one, is one the
 * request's Accept takes: JSON, which every call of this app reads, when it
 * names none. A proxy's or captive portal's page is not.
 */
function usable(res: Response, req: Request): boolean {
  if (!res.ok) return false;
  const type = res.headers.get('Content-Type');
  if (!type || res.status === 204 || res.headers.get('Content-Length') === '0') return true;
  const t = mediaType(type);
  return (req.headers.get('Accept') ?? 'application/json')
    .split(',')
    .map(mediaType)
    .some((r) => r === '*/*' || r === t || (r.endsWith('/*') && t.startsWith(r.slice(0, -1))));
}

/** The type/subtype of a media type or range, without its parameters. */
const mediaType = (value: string) => value.split(';')[0].trim().toLowerCase();
