/**
 * Cliniko filters are repeated q[] parameters shaped "field:<op><value>",
 * for example q[]=starts_at:>2026-12-01T00:00:00Z. Several q[] are combined
 * with AND. These helpers build them so callers never hand-format strings.
 */
export type Filter = string & { readonly __filter?: true };

type Scalar = string | number | boolean | Date;

/** Dates become UTC "Z" timestamps, as Cliniko requires; plain YYYY-MM-DD stays a date. */
export function fmt(v: Scalar): string {
  if (v instanceof Date) return v.toISOString().replace(/\.\d{3}Z$/, "Z");
  return String(v);
}

const make = (field: string, op: string, v?: Scalar | Scalar[]) => {
  if (!/^[a-z_]+$/.test(field)) throw new Error(`Bad filter field: ${field}`);
  const value = v === undefined ? "" : Array.isArray(v) ? v.map(fmt).join(",") : fmt(v);
  return `${field}:${op}${value}` as Filter;
};

export const q = {
  /** Equals. A list means "any of" for numeric and id fields: practitioner_id:=1,2,3. */
  eq: (field: string, v: Scalar | Scalar[]) => make(field, "=", v),
  ne: (field: string, v: Scalar) => make(field, "!=", v),
  gt: (field: string, v: Scalar) => make(field, ">", v),
  gte: (field: string, v: Scalar) => make(field, ">=", v),
  lt: (field: string, v: Scalar) => make(field, "<", v),
  lte: (field: string, v: Scalar) => make(field, "<=", v),
  /** String or array contains. */
  contains: (field: string, v: Scalar) => make(field, "~", v),
  /** String wildcard match with % (for example "Sm%th"). */
  like: (field: string, pattern: string) => make(field, "~~", pattern),
  /** Field is set (not null). */
  present: (field: string) => make(field, "?"),
  /** Field is null. */
  missing: (field: string) => make(field, "!?"),
  /** Any value, including null: the way to include archived or cancelled records. */
  any: (field: string) => make(field, "*"),
  /** Between two values, inclusive. */
  between: (field: string, from: Scalar, to: Scalar) => [make(field, ">=", from), make(field, "<=", to)],
  /** Changed after a time: for incremental sync (Cliniko has no webhooks). */
  updatedSince: (v: Scalar) => make("updated_at", ">", v),
};

/** Turn "7d", "12h", "30m" or a date into a Date. */
export function sinceToDate(v: string | Date, now = Date.now()): Date {
  if (v instanceof Date) return v;
  const m = /^(\d+)\s*([dhm])$/i.exec(v.trim());
  if (m) {
    const ms = { d: 86_400_000, h: 3_600_000, m: 60_000 }[m[2]!.toLowerCase() as "d" | "h" | "m"];
    return new Date(now - Number(m[1]) * ms);
  }
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) throw new Error(`Not a date or a relative time like 7d: ${v}`);
  return d;
}

/** YYYY-MM-DD in UTC. */
export const toDateString = (d: Date) => d.toISOString().slice(0, 10);

export interface ListOptions {
  /** q[] filters, built with q.* or as raw "field:opvalue" strings. */
  filters?: (Filter | string | (Filter | string)[] | undefined | false)[];
  /** Add q[]=archived_at:* so archived records are included. */
  includeArchived?: boolean;
  /** Add q[]=cancelled_at:* so cancelled appointments and attendees are included. */
  includeCancelled?: boolean;
  /** "starts_at" or ["starts_at", "created_at:desc"]. */
  sort?: string | string[];
  /** 1 to 100. Default 50 (Cliniko's default). */
  perPage?: number;
  page?: number;
}

/** Build the query string, in a stable order, with q[] repeated. */
export function buildQuery(opts: ListOptions = {}, extra: Record<string, string | number | boolean | undefined> = {}): string {
  const parts: string[] = [];
  const add = (k: string, v: string | number | boolean) => parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  const flat = (opts.filters ?? []).flat().filter((f): f is string => typeof f === "string" && f.length > 0);
  if (opts.includeArchived && !flat.some((f) => f.startsWith("archived_at:"))) flat.push("archived_at:*");
  if (opts.includeCancelled && !flat.some((f) => f.startsWith("cancelled_at:"))) flat.push("cancelled_at:*");
  for (const f of flat) parts.push(`q%5B%5D=${encodeURIComponent(f)}`);
  if (opts.sort) add("sort", Array.isArray(opts.sort) ? opts.sort.join(",") : opts.sort);
  if (opts.page !== undefined) add("page", Math.max(1, Math.floor(opts.page)));
  if (opts.perPage !== undefined) add("per_page", clampPerPage(opts.perPage));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) add(k, v);
  return parts.join("&");
}

export const MAX_PER_PAGE = 100;
export function clampPerPage(n: number): number {
  if (!Number.isFinite(n)) return 50;
  return Math.min(Math.max(Math.floor(n), 1), MAX_PER_PAGE);
}
