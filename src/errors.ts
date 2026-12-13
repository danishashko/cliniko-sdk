/** One error type for everything the Cliniko API can answer with. */
export class ClinikoError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  /** Parsed JSON body, or raw text. Cliniko does not document its error body shape. */
  readonly body: unknown;
  /** For 429: when the limit resets (ms since epoch), from X-RateLimit-Reset. */
  readonly resetAt?: number;

  constructor(opts: { status: number; method: string; path: string; body?: unknown; message: string; resetAt?: number }) {
    super(opts.message);
    this.name = "ClinikoError";
    this.status = opts.status;
    this.method = opts.method;
    this.path = opts.path;
    this.body = opts.body;
    this.resetAt = opts.resetAt;
  }
  /** 401: wrong key, archived key, or the key's shard does not match the host. */
  get isAuthError() {
    return this.status === 401;
  }
  /** 403: the key's user role cannot do this (for example /settings needs an administrator). */
  get isForbidden() {
    return this.status === 403;
  }
  get isNotFound() {
    return this.status === 404;
  }
  get isValidationError() {
    return this.status === 422;
  }
  get isRateLimited() {
    return this.status === 429;
  }
}

const HINTS: Record<number, string> = {
  401: "Not authorised. Check the API key, and that its shard suffix (for example -au2) matches the host.",
  403: "This user's role is not allowed to do this.",
  404: "Not found. It may be archived: add includeArchived, or check the id.",
  422: "Cliniko rejected the request body.",
  429: "Rate limit reached (200 requests per minute per Cliniko user).",
};

/** Pull a readable message out of whatever Cliniko sent. */
export function messageFrom(status: number, body: unknown): string {
  const hint = HINTS[status] ?? (status >= 500 ? "Cliniko server error." : "Request failed.");
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    for (const k of ["message", "error", "errors", "error_description", "detail"]) {
      const v = b[k];
      if (typeof v === "string" && v.trim()) return `${status}: ${v.trim()}`;
      if (Array.isArray(v) && v.length) return `${status}: ${v.map(String).join("; ")}`;
      if (v && typeof v === "object") {
        const parts = Object.entries(v as Record<string, unknown>).map(([f, m]) => `${f} ${Array.isArray(m) ? m.join(", ") : String(m)}`);
        if (parts.length) return `${status}: ${parts.join("; ")}`;
      }
    }
  }
  if (typeof body === "string" && body.trim() && !body.trim().startsWith("<")) return `${status}: ${body.trim().slice(0, 300)}`;
  return `${status}: ${hint}`;
}

/** The one-line text for an error, the same as the Python edition. */
export function formatError(err: unknown): string {
  if (err instanceof ClinikoError) return `Cliniko API error on ${err.method} ${err.path}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}
