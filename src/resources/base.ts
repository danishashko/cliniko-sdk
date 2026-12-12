import { pathId, type HttpClient, type Id, type IterateOptions, type Page } from "../client.js";
import { q, type ListOptions } from "../filters.js";

export interface GetOptions {
  /** Find the record even if it is archived (adds q[]=archived_at:*). */
  includeArchived?: boolean;
  /** Find the record even if it is cancelled (appointments and attendees). */
  includeCancelled?: boolean;
}

function getQuery(opts: GetOptions): string {
  const parts: string[] = [];
  if (opts.includeArchived) parts.push(`q%5B%5D=${encodeURIComponent("archived_at:*")}`);
  if (opts.includeCancelled) parts.push(`q%5B%5D=${encodeURIComponent("cancelled_at:*")}`);
  return parts.join("&");
}

/** A list endpoint: one page, every page, or a count. */
export class ListOnly<T> {
  constructor(
    protected readonly http: HttpClient,
    readonly path: string,
  ) {}
  list(opts: ListOptions = {}): Promise<Page<T>> {
    return this.http.page<T>(this.path, opts);
  }
  iterate(opts: ListOptions = {}, it: IterateOptions = {}): AsyncGenerator<T> {
    return this.http.paginate<T>(this.path, opts, it);
  }
  all(opts: ListOptions = {}, it: IterateOptions = {}): Promise<T[]> {
    return this.http.all<T>(this.path, opts, it);
  }
  count(opts: ListOptions = {}): Promise<number> {
    return this.http.count(this.path, opts);
  }
  /** Shortcut for a top-level list filtered by one id field (Cliniko's replacement for nested lists). */
  protected by(field: string, id: Id, opts: ListOptions = {}, it: IterateOptions = {}): Promise<T[]> {
    return this.all({ ...opts, filters: [...(opts.filters ?? []), q.eq(field, pathId(id))] }, it);
  }
}

/** List and read one. */
export class ReadOnly<T> extends ListOnly<T> {
  get(id: Id, opts: GetOptions = {}): Promise<T> {
    return this.http.get<T>(`${this.path}/${pathId(id)}`, getQuery(opts));
  }
}

/** Create and partial update (PATCH: only the fields you send change). */
export class Writable<T, I = Partial<T>> extends ReadOnly<T> {
  create(body: I): Promise<T> {
    return this.http.post<T>(this.path, body);
  }
  update(id: Id, changes: Partial<I>): Promise<T> {
    return this.http.patch<T>(`${this.path}/${pathId(id)}`, changes);
  }
}

/** Records that Cliniko archives rather than deletes. */
export class Archivable<T, I = Partial<T>> extends Writable<T, I> {
  /** Archive (Cliniko's "delete"). Returns nothing. */
  archive(id: Id): Promise<void> {
    return this.http.post<void>(`${this.path}/${pathId(id)}/archive`);
  }
}

export class Unarchivable<T, I = Partial<T>> extends Archivable<T, I> {
  unarchive(id: Id): Promise<T> {
    return this.http.post<T>(`${this.path}/${pathId(id)}/unarchive`);
  }
}

/** The few records Cliniko really deletes. */
export class Deletable<T, I = Partial<T>> extends Writable<T, I> {
  /** Permanent delete. */
  destroy(id: Id): Promise<void> {
    return this.http.delete<void>(`${this.path}/${pathId(id)}`);
  }
}
