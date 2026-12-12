#!/usr/bin/env node
// Read-only live check against your own Cliniko account (the free 30-day trial works).
// Needs CLINIKO_API_KEY (My info > Manage API keys) and CLINIKO_USER_AGENT, for example
//   CLINIKO_USER_AGENT="Cliniko kit smoke test (you@example.com)"
// Every call below is a GET: it creates nothing and changes nothing. It prints counts
// and ids only, no patient names or contact details. About 15 to 25 calls.
import { Cliniko, q, todayIn } from "../dist/src/index.js";

const c = new Cliniko({ maxRetries: 2 });
const ctx = {};
const checks = [
  ["key, region and User-Agent (GET /user)", async () => {
    const u = await c.me();
    return `user ${u.id} (${u.role ?? "role ?"}) on shard ${c.http.shard}`;
  }],
  ["64-bit ids kept as strings", async () => {
    const u = await c.me();
    if (typeof u.id !== "string") throw new Error(`id came back as ${typeof u.id}`);
    return `id is a ${u.id.length}-digit string`;
  }],
  ["businesses and time zone", async () => {
    const b = await c.businesses.all();
    ctx.business = b[0];
    return `${b.length}; first uses ${b[0]?.time_zone_identifier ?? "?"}`;
  }],
  ["practitioners", async () => {
    const p = await c.practitioners.all();
    ctx.practitioners = p;
    return `${p.length} active`;
  }],
  ["appointment types", async () => {
    const t = await c.appointmentTypes.all();
    ctx.types = t;
    return `${t.length}`;
  }],
  ["patient count (per_page=1, total_entries)", async () => `${await c.patients.count()} patients`],
  ["pagination by links.next (per_page=2, 2 pages)", async () => {
    const p1 = await c.patients.list({ perPage: 2 });
    if (!p1.next) return `only ${p1.items.length} patients, no second page`;
    const p2 = await c.http.get(p1.next);
    return `page 2 has ${Object.values(p2).find(Array.isArray)?.length ?? 0} patients`;
  }],
  ["filter with q[] (updated in the last 30 days)", async () => `${await c.patients.count({ filters: [q.updatedSince(new Date(Date.now() - 30 * 86_400_000))] })} patients`],
  ["archived records reachable (archived_at:*)", async () => `${await c.patients.count({ includeArchived: true })} patients including archived`],
  ["today's schedule in clinic time", async () => {
    const tz = ctx.business?.time_zone_identifier;
    return `${(await c.reports.daySchedule(todayIn(tz), { timeZone: tz })).length} appointments`;
  }],
  ["cancellations, last 30 days", async () => {
    const r = await c.reports.cancellations("30d");
    return `${r.total}; reasons: ${JSON.stringify(r.byReason)}`;
  }],
  ["unpaid invoices", async () => {
    const r = await c.reports.unpaidInvoices();
    return `${r.count}, total ${r.total}`;
  }],
  ["available times, next 10 days (two 7-day windows)", async () => {
    const b = ctx.business;
    const t = ctx.types?.[0];
    if (!b || !t || !ctx.practitioners?.length) return "skipped: needs a business, a practitioner and an appointment type";
    if (b.show_in_online_bookings === false) return "skipped: this business is not shown in online bookings, so Cliniko answers 404";
    const offering = await c.practitioners.offering(t.id);
    const p = offering[0];
    if (!p) return "skipped: no practitioner offers the first appointment type";
    const from = todayIn(b.time_zone_identifier);
    const to = new Date(Date.parse(`${from}T00:00:00Z`) + 9 * 86_400_000).toISOString().slice(0, 10);
    const times = await c.availability.times(b.id, p.id, t.id, { from, to });
    return `${times.length} open times (online booking settings apply; 0 can be normal)`;
  }],
  ["settings (needs an administrator key)", async () => {
    try {
      const s = await c.settings.get();
      return `read ${Object.keys(s).length} top-level keys`;
    } catch (e) {
      if (e?.status === 403) return "403 as expected for a non-admin key";
      throw e;
    }
  }],
];

let failed = 0;
for (const [name, fn] of checks) {
  try {
    console.log(`ok   ${name}: ${await fn()}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}: ${err?.message ?? err}`);
  }
}
console.log(`\n${c.requestCount} requests made.`);
console.log(failed ? `${failed} check(s) failed.` : "All read-only checks passed. Nothing was changed in Cliniko.");
process.exit(failed ? 1 : 0);
