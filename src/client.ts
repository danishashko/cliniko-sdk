import { basicAuth, buildUserAgent, isValidUserAgent, parseApiKey } from "./auth.js";
import { ClinikoError, messageFrom } from "./errors.js";
import { buildQuery, type ListOptions } from "./filters.js";
import { parseJson } from "./json.js";

export interface ClientOptions {
  /** Defaults to env CLINIKO_API_KEY. The shard suffix (-au2, -uk1 ...) picks the host. */
  apiKey?: string;
  /** Full User-Agent, "App name (you@example.com)". Defaults to env CLINIKO_USER_AGENT. */
  userAgent?: string;
  /** Or give these two and the User-Agent is built for you. */
  appName?: string;
  contactEmail?: string;
  /** Override the host, for example for a proxy in tests. */
  baseUrl?: string;
  /** Cliniko allows 200 per minute per user, shared by all that user's keys. Default 180 leaves room for other apps. 0 turns pacing off. */
  requestsPerMinute?: number;
  /** Retries for 429 and (for GET, PATCH, DELETE) 502, 503, 504 and network errors. Default 3. */
  maxRetries?: number;
  /** Longest wait for a rate limit reset before giving up. Default 65 s. */
  maxRetryWaitMs?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  onRetry?: (info: { attempt: number; delayMs: number; status: number; method: string; path: string }) => void;
}

export type Id = string;

/** Ids are 64-bit integers kept as strings. A number is only accepted when it is exact. */
export function pathId(id: Id | number): string {
  if (typeof id === "number") {
    if (!Number.isSafeInteger(id)) throw new Error(`Id ${id} has lost precision. Keep Cliniko ids as strings.`);
    return String(id);
  }
  const s = String(id).trim();
  if (!/^\d+$/.test(s)) throw new Error(`Not a Cliniko id: "${s}"`);
  return s;
}

export interface Page<T> {
  items: T[];
  total?: number;
  page: number;
  /** URL of the next page, when there is one. */
  next?: string;
  hasMore: boolean;
}

export interface IterateOptions {
  /** Stop after this many items. */
  max?: number;
}

/** A list envelope: one array named after the resource, plus total_entries and links. */
interface Envelope {
  total_entries?: number;
  links?: { self?: string; next?: string; previous?: string };
  [key: string]: unknown;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spreads requests so a burst does not use the whole per-minute budget at once. */
class Pacer {
  private tokens: number;
  private last = Date.now();
  private readonly perMs: number;
  private readonly burst: number;
  constructor(private readonly perMinute: number) {
    this.perMs = perMinute / 60_000;
    this.burst = Math.max(1, Math.min(10, perMinute));
    this.tokens = this.burst;
  }
  async take() {
    if (this.perMinute <= 0) return;
    for (;;) {
      const now = Date.now();
      this.tokens = Math.min(this.burst, this.tokens + (now - this.last) * this.perMs);
      this.last = now;
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await sleep(Math.ceil((1 - this.tokens) / this.perMs));
    }
  }
}

export class HttpClient {
  readonly baseUrl: string;
  readonly shard: string;
  readonly userAgent: string;
  requestCount = 0;
  private readonly origin: string;
  private readonly auth: string;
  private readonly fetchImpl: typeof fetch;
  private readonly pacer: Pacer;
  private readonly maxRetries: number;
  private readonly maxRetryWaitMs: number;
  private readonly timeoutMs: number;
  private readonly onRetry?: ClientOptions["onRetry"];

  constructor(opts: ClientOptions = {}) {
    const env = typeof process !== "undefined" ? process.env : {};
    const apiKey = opts.apiKey ?? env.CLINIKO_API_KEY;
    if (!apiKey) throw new Error("Cliniko API key missing. Pass { apiKey } or set CLINIKO_API_KEY (My info > Manage API keys in Cliniko).");
    const parsed = parseApiKey(apiKey);
    this.shard = parsed.shard;
    this.baseUrl = (opts.baseUrl ?? parsed.baseUrl).replace(/\/+$/, "");
    this.origin = new URL(this.baseUrl).origin;
    this.auth = basicAuth(apiKey);
    const ua =
      opts.userAgent ?? (opts.appName && opts.contactEmail ? buildUserAgent(opts.appName, opts.contactEmail) : env.CLINIKO_USER_AGENT);
    if (!ua) {
      throw new Error(
        'Cliniko requires a User-Agent with your app name and a real contact email, or it may block requests. ' +
          'Pass { userAgent: "My app (me@example.com)" } or { appName, contactEmail }, or set CLINIKO_USER_AGENT.',
      );
    }
    if (!isValidUserAgent(ua)) throw new Error(`User-Agent must look like "App name (you@example.com)". Got: ${ua}`);
    this.userAgent = ua;
    this.fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.pacer = new Pacer(opts.requestsPerMinute ?? 180);
    this.maxRetries = opts.maxRetries ?? 3;
    this.maxRetryWaitMs = opts.maxRetryWaitMs ?? 65_000;
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.onRetry = opts.onRetry;
  }

  /** Make an absolute URL from a path, or check that an absolute URL (a link Cliniko sent) is on this account's host. */
  url(pathOrUrl: string, query = ""): string {
    let u: string;
    if (/^https?:\/\//i.test(pathOrUrl)) {
      if (new URL(pathOrUrl).origin !== this.origin) throw new Error(`Refusing to send the API key to another host: ${new URL(pathOrUrl).origin}`);
      u = pathOrUrl;
    } else {
      u = this.baseUrl + (pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`);
    }
    if (!query) return u;
    return u + (u.includes("?") ? "&" : "?") + query;
  }

  async request<T>(method: string, pathOrUrl: string, opts: { query?: string; body?: unknown } = {}): Promise<T> {
    const url = this.url(pathOrUrl, opts.query);
    const path = url.slice(this.origin.length);
    const headers: Record<string, string> = {
      Authorization: this.auth,
      Accept: "application/json",
      "User-Agent": this.userAgent,
    };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    // A POST (create) may have gone through before a 5xx, so it is never repeated.
    // 429 means Cliniko did not run the request, so it is always retried.
    const idempotent = method === "GET" || method === "PATCH" || method === "DELETE";

    for (let attempt = 0; ; attempt++) {
      await this.pacer.take();
      this.requestCount++;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url, { method, headers, body, signal: controller.signal, redirect: "manual" });
      } catch (err) {
        clearTimeout(timer);
        if (idempotent && attempt < this.maxRetries) {
          const delayMs = this.backoff(attempt);
          this.onRetry?.({ attempt: attempt + 1, delayMs, status: 0, method, path });
          await sleep(delayMs);
          continue;
        }
        throw err;
      }
      clearTimeout(timer);

      if (res.ok) {
        const text = await res.text();
        if (!text) return undefined as T;
        try {
          return parseJson<T>(text);
        } catch {
          return text as T;
        }
      }

      const text = await res.text().catch(() => "");
      let parsed: unknown = text;
      try {
        parsed = text ? parseJson(text) : undefined;
      } catch {
        /* keep text */
      }
      const resetHeader = Number(res.headers.get("x-ratelimit-reset"));
      const resetAt = Number.isFinite(resetHeader) && resetHeader > 0 ? resetHeader * 1000 : undefined;

      const retryable = res.status === 429 || ([502, 503, 504].includes(res.status) && idempotent);
      if (retryable && attempt < this.maxRetries) {
        let delayMs = this.backoff(attempt);
        if (res.status === 429 && resetAt !== undefined) delayMs = Math.max(0, resetAt - Date.now()) + 250;
        if (delayMs <= this.maxRetryWaitMs) {
          this.onRetry?.({ attempt: attempt + 1, delayMs, status: res.status, method, path });
          await sleep(delayMs);
          continue;
        }
      }
      throw new ClinikoError({ status: res.status, method, path, body: parsed, message: messageFrom(res.status, parsed), resetAt });
    }
  }

  private backoff(attempt: number): number {
    return Math.min(1000 * 2 ** attempt + Math.floor(Math.random() * 250), 15_000);
  }

  get<T>(pathOrUrl: string, query?: string) {
    return this.request<T>("GET", pathOrUrl, { query });
  }
  post<T>(path: string, body?: unknown) {
    return this.request<T>("POST", path, { body });
  }
  patch<T>(path: string, body: unknown) {
    return this.request<T>("PATCH", path, { body });
  }
  delete<T = void>(path: string) {
    return this.request<T>("DELETE", path);
  }

  /** One page of a list endpoint. */
  async page<T>(path: string, opts: ListOptions = {}, extra: Record<string, string | number | boolean | undefined> = {}): Promise<Page<T>> {
    const env = await this.get<Envelope>(path, buildQuery(opts, extra));
    return toPage<T>(env, opts.page ?? 1);
  }

  /** Every item, following links.next (only on this account's host). */
  async *paginate<T>(path: string, opts: ListOptions = {}, it: IterateOptions = {}, extra: Record<string, string | number | boolean | undefined> = {}): AsyncGenerator<T> {
    let env = await this.get<Envelope>(path, buildQuery({ perPage: 100, ...opts }, extra));
    let yielded = 0;
    let page = opts.page ?? 1;
    for (;;) {
      const p = toPage<T>(env, page);
      for (const item of p.items) {
        yield item;
        if (it.max !== undefined && ++yielded >= it.max) return;
      }
      if (!p.next || p.items.length === 0) return;
      env = await this.get<Envelope>(p.next);
      page++;
    }
  }

  async all<T>(path: string, opts: ListOptions = {}, it: IterateOptions = {}, extra: Record<string, string | number | boolean | undefined> = {}): Promise<T[]> {
    const out: T[] = [];
    for await (const x of this.paginate<T>(path, opts, it, extra)) out.push(x);
    return out;
  }

  /** How many match, in one small call (per_page=1, total_entries). */
  async count(path: string, opts: ListOptions = {}): Promise<number> {
    const p = await this.page(path, { ...opts, perPage: 1, page: 1 });
    return p.total ?? p.items.length;
  }

  /** Follow a link object ({ links: { self } }) or URL that Cliniko returned. */
  follow<T>(link: LinkLike): Promise<T> {
    const url = linkUrl(link);
    if (!url) throw new Error("No link to follow.");
    return this.get<T>(url);
  }
}

export function toPage<T>(env: Envelope | T[] | undefined, page: number): Page<T> {
  if (Array.isArray(env)) return { items: env, page, hasMore: false };
  if (!env || typeof env !== "object") return { items: [], page, hasMore: false };
  const key = Object.keys(env).find((k) => k !== "links" && Array.isArray(env[k]));
  const items = (key ? env[key] : []) as T[];
  const next = typeof env.links?.next === "string" ? env.links.next : undefined;
  return { items, total: typeof env.total_entries === "number" ? env.total_entries : undefined, page, next, hasMore: Boolean(next) };
}

export type LinkLike = string | { links?: { self?: string } } | null | undefined;

export function linkUrl(link: LinkLike): string | undefined {
  if (!link) return undefined;
  if (typeof link === "string") return link;
  return link.links?.self;
}

/**
 * Cliniko returns relations as { links: { self: ".../patients/123" } }, not as
 * ids. This takes the id from the end of the link.
 */
export function idFromLink(link: LinkLike): Id | undefined {
  const url = linkUrl(link);
  if (!url) return undefined;
  const m = /\/(\d+)\/?(?:[?#].*)?$/.exec(url);
  return m?.[1];
}
