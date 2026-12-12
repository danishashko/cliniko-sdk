import { Cliniko, type ClientOptions } from "../src/index.js";

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}
type R = { status?: number; body?: unknown; headers?: Record<string, string> };
type Reply = R | ((c: Call) => R);

/** A fetch stand-in that answers from a queue and records every request. */
export function mockFetch(replies: Reply[]) {
  const calls: Call[] = [];
  const queue = [...replies];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>)),
    };
    if (init.body) call.body = JSON.parse(String(init.body));
    calls.push(call);
    const next = queue.shift();
    if (!next) throw new Error(`Unexpected request ${call.method} ${call.url}`);
    const r = typeof next === "function" ? next(call) : next;
    const status = r.status ?? 200;
    const text = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return new Response(status === 204 ? null : text, { status, headers: r.headers });
  }) as typeof fetch;
  return { fetch: fn, calls, left: () => queue.length };
}

export const KEY = "MS0xMjM0NTY3ODkwLWFiY2RlZg-uk2";
export const UA = "Kit tests (dev@example.com)";

export function cliniko(replies: Reply[], opts: Partial<ClientOptions> = {}) {
  const m = mockFetch(replies);
  const c = new Cliniko({ apiKey: KEY, userAgent: UA, fetch: m.fetch, requestsPerMinute: 0, ...opts });
  return { c, calls: m.calls, left: m.left };
}

/** A Cliniko list envelope. */
export function list<T>(key: string, items: T[], next?: string, total = items.length) {
  return { [key]: items, total_entries: total, links: { self: "https://api.uk2.cliniko.com/v1/x", ...(next ? { next } : {}) } };
}

export const BASE = "https://api.uk2.cliniko.com/v1";
export const path = (url: string) => new URL(url).pathname;
/** Query string with q[] decoded, for readable asserts. */
export const query = (url: string) => decodeURIComponent(new URL(url).search.replace(/^\?/, ""));
export const link = (p: string) => ({ links: { self: `${BASE}${p}` } });
