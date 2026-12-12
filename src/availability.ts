import { pathId, type HttpClient, type Id } from "./client.js";
import { ClinikoError } from "./errors.js";

/**
 * Seen live: Cliniko answers available_times and next_available_time with a
 * bare 404 (not an empty list) when online bookings are off for the account
 * or the business, practitioner or appointment type is not shown in online
 * bookings. Keep the 404 status but say what it usually means.
 */
async function explainBooking404<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (e instanceof ClinikoError && e.status === 404) {
      throw new ClinikoError({
        status: 404,
        method: e.method,
        path: e.path,
        body: e.body,
        message:
          "404: Cliniko has no available times here. This usually means online bookings are off for the account " +
          "(Settings > Online bookings) or the business, practitioner or appointment type is not shown in online bookings. " +
          "If those are on, check the ids.",
      });
    }
    throw e;
  }
}

/** YYYY-MM-DD for "today" in a time zone (IANA), or in UTC if none is given. */
export function todayIn(timeZone?: string, now = new Date()): string {
  if (!timeZone) return now.toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Cliniko only answers windows of up to 7 days that do not start in the past
 * (in the account's time zone). This splits any range into such windows and
 * moves a past start up to today. An empty list means the range is all past.
 */
export function windows(from: string, to: string, today: string, maxDays = 7): { from: string; to: string }[] {
  if (!DATE.test(from) || !DATE.test(to)) throw new Error("from and to must be dates like 2026-12-14.");
  if (to < from) throw new Error("to is before from.");
  let start = from < today ? today : from;
  const out: { from: string; to: string }[] = [];
  while (start <= to) {
    const end = addDays(start, maxDays - 1) < to ? addDays(start, maxDays - 1) : to;
    out.push({ from: start, to: end });
    start = addDays(end, 1);
  }
  return out;
}

export interface AvailabilityOptions {
  from: string;
  to: string;
  /** IANA zone used to decide "today". Defaults to the business's own time zone (one extra call, cached). */
  timeZone?: string;
  /** Stop after this many start times. */
  max?: number;
}

export class Availability {
  private readonly zones = new Map<string, string | undefined>();
  constructor(private readonly http: HttpClient) {}

  private async zoneFor(businessId: Id, given?: string): Promise<string | undefined> {
    if (given) return given;
    const key = pathId(businessId);
    if (!this.zones.has(key)) {
      const b = await this.http.get<{ time_zone_identifier?: string }>(`/businesses/${key}`);
      this.zones.set(key, b?.time_zone_identifier || undefined);
    }
    return this.zones.get(key);
  }

  private base(businessId: Id, practitionerId: Id, appointmentTypeId: Id) {
    return `/businesses/${pathId(businessId)}/practitioners/${pathId(practitionerId)}/appointment_types/${pathId(appointmentTypeId)}`;
  }

  /** Bookable start times (UTC) for any range; long ranges become several 7-day calls. Honours online-booking settings. */
  async times(businessId: Id, practitionerId: Id, appointmentTypeId: Id, opts: AvailabilityOptions): Promise<string[]> {
    const today = todayIn(await this.zoneFor(businessId, opts.timeZone));
    const out: string[] = [];
    for (const w of windows(opts.from, opts.to, today)) {
      const rows = await explainBooking404(() =>
        this.http.all<{ appointment_start: string }>(
          `${this.base(businessId, practitionerId, appointmentTypeId)}/available_times`,
          {},
          { max: opts.max === undefined ? undefined : opts.max - out.length },
          { from: w.from, to: w.to },
        ),
      );
      out.push(...rows.map((r) => r.appointment_start));
      if (opts.max !== undefined && out.length >= opts.max) return out.slice(0, opts.max);
    }
    return out;
  }

  /** The first bookable start time in the range, or undefined. Checks one 7-day window at a time. */
  async next(businessId: Id, practitionerId: Id, appointmentTypeId: Id, opts: AvailabilityOptions): Promise<string | undefined> {
    const today = todayIn(await this.zoneFor(businessId, opts.timeZone));
    for (const w of windows(opts.from, opts.to, today)) {
      const r = await explainBooking404(() =>
        this.http.get<{ appointment_start?: string | null }>(
          `${this.base(businessId, practitionerId, appointmentTypeId)}/next_available_time`,
          `from=${w.from}&to=${w.to}`,
        ),
      );
      if (r?.appointment_start) return r.appointment_start;
    }
    return undefined;
  }
}
