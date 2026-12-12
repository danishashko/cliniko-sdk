import { idFromLink, type Id } from "./client.js";
import { q, sinceToDate, type Filter } from "./filters.js";
import type { Cliniko } from "./index.js";
import type { IndividualAppointment, Invoice } from "./types.js";
import { InvoiceStatus } from "./types.js";

export interface ScheduleRow {
  id: Id;
  starts_at?: string;
  ends_at?: string;
  patient_name?: string;
  patient_id?: Id;
  practitioner_id?: Id;
  appointment_type_id?: Id;
  business_id?: Id;
  arrived?: boolean;
  did_not_arrive?: boolean;
}

function row(a: IndividualAppointment): ScheduleRow {
  return {
    id: a.id,
    starts_at: a.starts_at,
    ends_at: a.ends_at,
    patient_name: a.patient_name,
    patient_id: idFromLink(a.patient),
    practitioner_id: idFromLink(a.practitioner),
    appointment_type_id: idFromLink(a.appointment_type),
    business_id: idFromLink(a.business),
    arrived: a.patient_arrived,
    did_not_arrive: a.did_not_arrive,
  };
}

/** Start and end of a calendar day (UTC instants) in a time zone. */
export function dayBounds(date: string, timeZone?: string): { from: Date; to: Date } {
  const midnightUtc = new Date(`${date}T00:00:00Z`);
  if (!timeZone) return { from: midnightUtc, to: new Date(midnightUtc.getTime() + 86_400_000) };
  const offset = (at: Date) => {
    const p = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(at);
    const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - at.getTime();
  };
  const start = (d: Date) => new Date(d.getTime() - offset(new Date(d.getTime() - offset(d))));
  const next = new Date(midnightUtc.getTime() + 86_400_000);
  return { from: start(midnightUtc), to: start(next) };
}

/** Answers to everyday front-desk questions, in as few calls as Cliniko allows. */
export class Reports {
  constructor(private readonly c: Cliniko) {}

  /** One day's appointments, in order, with patient names (no extra call per patient). */
  async daySchedule(date: string, opts: { practitionerId?: Id; businessId?: Id; timeZone?: string } = {}): Promise<ScheduleRow[]> {
    const { from, to } = dayBounds(date, opts.timeZone);
    const filters: Filter[] = [q.gte("starts_at", from), q.lt("starts_at", to)];
    if (opts.practitionerId) filters.push(q.eq("practitioner_id", opts.practitionerId));
    if (opts.businessId) filters.push(q.eq("business_id", opts.businessId));
    const appts = await this.c.individualAppointments.all({ filters, sort: "starts_at" });
    return appts.map(row);
  }

  /** Appointments marked "did not arrive" since a time ("30d", "2026-12-01"). */
  async noShows(since: string | Date = "30d", until: string | Date = new Date()): Promise<ScheduleRow[]> {
    const appts = await this.c.individualAppointments.all({
      filters: [...q.between("starts_at", sinceToDate(since), sinceToDate(until)), q.eq("did_not_arrive", true)],
      sort: "starts_at",
    });
    return appts.map(row);
  }

  /** Cancellations since a time, with counts by reason. */
  async cancellations(since: string | Date = "30d") {
    const appts = await this.c.individualAppointments.all({
      filters: [q.gte("cancelled_at", sinceToDate(since))],
      includeCancelled: true,
      sort: "cancelled_at:desc",
    });
    const byReason: Record<string, number> = {};
    for (const a of appts) {
      const k = a.cancellation_reason_description ?? String(a.cancellation_reason ?? "unknown");
      byReason[k] = (byReason[k] ?? 0) + 1;
    }
    return {
      total: appts.length,
      byReason,
      items: appts.map((a) => ({ ...row(a), cancelled_at: a.cancelled_at, reason: a.cancellation_reason_description ?? a.cancellation_reason })),
    };
  }

  /** Open invoices, oldest first, with the total still open (sum of decimal strings, in cents). */
  async unpaidInvoices(opts: { olderThanDays?: number } = {}) {
    const filters: Filter[] = [q.eq("status", InvoiceStatus.Open)];
    if (opts.olderThanDays) filters.push(q.lte("issue_date", new Date(Date.now() - opts.olderThanDays * 86_400_000).toISOString().slice(0, 10)));
    const invoices: Invoice[] = await this.c.invoices.all({ filters, sort: "issue_date" });
    const cents = invoices.reduce((sum, i) => sum + Math.round(Number(i.total_amount ?? "0") * 100), 0);
    return {
      count: invoices.length,
      total: (cents / 100).toFixed(2),
      items: invoices.map((i) => ({ id: i.id, number: i.number, issue_date: i.issue_date, total_amount: i.total_amount, patient_id: idFromLink(i.patient) })),
    };
  }

  /**
   * The soonest bookable time for an appointment type at a business, across
   * every practitioner who offers it. Checks practitioners one by one.
   */
  async firstAvailable(businessId: Id, appointmentTypeId: Id, opts: { from: string; to: string; timeZone?: string }) {
    const [atBusiness, offering] = await Promise.all([
      this.c.practitioners.atBusiness(businessId),
      this.c.practitioners.offering(appointmentTypeId),
    ]);
    const ok = new Set(offering.map((p) => p.id));
    let best: { practitioner_id: Id; practitioner: string | undefined; appointment_start: string } | undefined;
    for (const p of atBusiness.filter((p) => ok.has(p.id) && p.active !== false)) {
      const t = await this.c.availability.next(businessId, p.id, appointmentTypeId, opts);
      if (t && (!best || t < best.appointment_start)) best = { practitioner_id: p.id, practitioner: p.display_name ?? p.label, appointment_start: t };
    }
    return best;
  }

  /** What changed since a time, per resource. Cliniko has no webhooks, so poll this. */
  async changedSince(since: string | Date, kinds: ("patients" | "individualAppointments" | "invoices" | "treatmentNotes")[] = ["patients", "individualAppointments", "invoices"]) {
    const when = sinceToDate(since);
    const out: Record<string, number> = {};
    for (const k of kinds) {
      out[k] = await this.c[k].count({ filters: [q.updatedSince(when)], includeArchived: true });
    }
    return out;
  }
}
