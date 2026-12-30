// A server answering the core API client from a table of routes, keeping
// every request it was sent.
import {API_BASE, createApi} from '@rabbit-ears/core';

type Answer = {status?: number; body?: unknown};
type Route = (url: URL, body: unknown) => Answer | Promise<Answer>;

export const BASE = 'http://server.test';

export class FakeServer {
  readonly sent: {method: string; path: string; query: URLSearchParams; body: unknown}[] = [];
  private routes = new Map<string, Route>();

  /** Answers method path, as `GET /sync/changes`, with route from now on. */
  on(route: string, answer: Route) {
    this.routes.set(route, answer);
    return this;
  }

  /** Answers each request to route with the next of answers, the last for every one after. */
  queue(route: string, ...answers: Answer[]) {
    return this.on(route, () => (answers.length > 1 ? answers.shift()! : answers[0]));
  }

  fetch = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname.slice(API_BASE.length);
    const text = await req.text();
    const body = text ? JSON.parse(text) : undefined;
    this.sent.push({method: req.method, path, query: url.searchParams, body});
    const route = this.routes.get(`${req.method} ${path}`);
    if (!route) return json(404, {code: 'not_found', message: `${req.method} ${path}`});
    const a = await route(url, body);
    return json(a.status ?? 200, a.body ?? {});
  };

  api(token = 'token') {
    return createApi({baseUrl: BASE + API_BASE, fetch: this.fetch, tokens: {get: () => token}});
  }

  paths(method?: string) {
    return this.sent.filter((s) => !method || s.method === method).map((s) => s.path);
  }
}

const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });

/** A quiet event stream, for `GET /events`: the cursor at once, then held with nothing to tell. */
export const quietEvents = (url: URL): Answer | Promise<Answer> =>
  url.searchParams.has('after')
    ? new Promise(() => {})
    : {body: {cursor: '0', resync: false, events: []}};

export const RANGES = {apiMin: '0.40.0', apiMax: '0.99.0', schemaMin: 1, schemaMax: 1};
