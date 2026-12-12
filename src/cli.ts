#!/usr/bin/env node
import { parseArgs } from "node:util";
import { isMain } from "./is-main.js";
import { Cliniko, ClinikoError, q, sinceToDate, todayIn, type Filter } from "./index.js";
import { isId, reasonCode, redact, slimAppointment, slimPatient } from "./resolve.js";

const HELP = `cliniko - command line for the Cliniko practice management API (unofficial)

Auth: set CLINIKO_API_KEY (Cliniko > My info > Manage API keys; the -au1/-uk2 ending picks
your region) and CLINIKO_USER_AGENT as "App name (you@example.com)". Cliniko requires a
real contact email in the User-Agent and may block requests without one.

Read commands (safe, change nothing):
  me                                         The user who owns the key (checks key and region)
  businesses
  practitioners [--business ID] [--type ID] [--inactive]
  appointment-types
  patients search <name> [--limit 20]
  patients get <id> [--archived]
  schedule [--date YYYY-MM-DD] [--practitioner ID] [--business ID] [--tz Area/City]
  appointments get <id>
  available --business ID --practitioner ID --type ID [--from DATE] [--to DATE] [--limit 50]
  first-available --business ID --type ID [--from DATE] [--to DATE]
  no-shows [--since 30d]
  cancellations [--since 30d]
  unpaid [--older-than DAYS]
  invoices list [--patient ID] [--since 30d] [--limit 50]
  changes --since 1d                         How many records changed (Cliniko has no webhooks)

Write commands (each needs --yes, otherwise it only says what it would do):
  book --business ID --practitioner ID --type ID --patient ID --at 2026-12-14T09:00:00Z [--notes "..."] [--force] --yes
  cancel <appointment id> --reason sick|away|work|better|worse|other [--note "..."] [--repeats] --yes
  arrived <appointment id> --yes
  memo <patient id> "<text>" [--kind call|sms|email|other] --yes    Records a note; sends nothing

Options: --json (compact output), --contact (show emails, phones, addresses, dates of birth),
--clinical (show notes), --help
Requests are paced to stay under Cliniko's 200 per minute; the request count goes to stderr.
`;

function out(value: unknown, compact: boolean) {
  process.stdout.write(JSON.stringify(value, null, compact ? 0 : 2) + "\n");
}

function need(v: string | undefined, what: string): string {
  if (!v) throw new Error(`Missing ${what}. Run cliniko --help.`);
  return v;
}

function id(v: string | undefined, what: string): string {
  const s = need(v, what);
  if (!isId(s)) throw new Error(`${what} must be a Cliniko id (digits only). Got: ${s}`);
  return s.trim();
}

function gate(yes: boolean, description: string): boolean {
  if (yes) return true;
  process.stderr.write(`${description}\nNothing was changed. Run again with --yes to do it.\n`);
  return false;
}

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const MEMO_KIND = { sms: 1, email: 2, call: 3, other: 4 } as const;

export async function main(argv = process.argv.slice(2), env = process.env, client?: Cliniko): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      yes: { type: "boolean", default: false },
      contact: { type: "boolean", default: false },
      clinical: { type: "boolean", default: false },
      archived: { type: "boolean", default: false },
      inactive: { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      repeats: { type: "boolean", default: false },
      limit: { type: "string" },
      since: { type: "string" },
      date: { type: "string" },
      tz: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      business: { type: "string" },
      practitioner: { type: "string" },
      type: { type: "string" },
      patient: { type: "string" },
      at: { type: "string" },
      notes: { type: "string" },
      reason: { type: "string" },
      note: { type: "string" },
      kind: { type: "string" },
      "older-than": { type: "string" },
    },
  });
  const [cmd, sub, ...rest] = positionals;
  if (values.help || !cmd) {
    process.stdout.write(HELP);
    return 0;
  }
  const c = client ?? new Cliniko({ apiKey: env.CLINIKO_API_KEY, userAgent: env.CLINIKO_USER_AGENT });
  const compact = values.json;
  const limit = Math.max(1, Number(values.limit ?? 50) || 50);
  const show = (v: unknown) => out(redact(v, { contact: values.contact, clinical: values.clinical }), compact);
  const yes = values.yes;

  try {
    switch (cmd) {
      case "me":
        show({ shard: c.http.shard, user: await c.me() });
        return 0;
      case "businesses":
        show(await c.businesses.all());
        return 0;
      case "practitioners": {
        if (values.inactive) show(await c.practitioners.inactive());
        else if (values.business) show(await c.practitioners.atBusiness(id(values.business, "--business")));
        else if (values.type) show(await c.practitioners.offering(id(values.type, "--type")));
        else show(await c.practitioners.all());
        return 0;
      }
      case "appointment-types":
        show(await c.appointmentTypes.all());
        return 0;
      case "patients":
        if (sub === "search") {
          const name = rest.join(" ").trim();
          show((await c.patients.search({ name: need(name || undefined, "a name to search for") }, { max: Math.min(limit, 100) })).map(slimPatient));
          return 0;
        }
        if (sub === "get") {
          show(await c.patients.get(id(rest[0], "patient id"), { includeArchived: values.archived }));
          return 0;
        }
        break;
      case "schedule": {
        const date = values.date ?? todayIn(values.tz);
        show(await c.reports.daySchedule(date, { practitionerId: values.practitioner, businessId: values.business, timeZone: values.tz }));
        return 0;
      }
      case "appointments":
        if (sub === "get") {
          show(slimAppointment(await c.individualAppointments.get(id(rest[0], "appointment id"), { includeCancelled: true, includeArchived: true })));
          return 0;
        }
        break;
      case "available": {
        const from = values.from ?? todayIn(values.tz);
        const times = await c.availability.times(id(values.business, "--business"), id(values.practitioner, "--practitioner"), id(values.type, "--type"), {
          from,
          to: values.to ?? addDays(from, 6),
          timeZone: values.tz,
          max: limit,
        });
        show(times);
        return 0;
      }
      case "first-available": {
        const from = values.from ?? todayIn(values.tz);
        show(
          (await c.reports.firstAvailable(id(values.business, "--business"), id(values.type, "--type"), {
            from,
            to: values.to ?? addDays(from, 13),
            timeZone: values.tz,
          })) ?? "No bookable time in that range (online booking settings apply).",
        );
        return 0;
      }
      case "no-shows":
        show(await c.reports.noShows(values.since ?? "30d"));
        return 0;
      case "cancellations":
        show(await c.reports.cancellations(values.since ?? "30d"));
        return 0;
      case "unpaid":
        show(await c.reports.unpaidInvoices({ olderThanDays: values["older-than"] ? Number(values["older-than"]) : undefined }));
        return 0;
      case "invoices":
        if (sub === "list") {
          const filters: Filter[] = [];
          if (values.patient) filters.push(q.eq("patient_id", id(values.patient, "--patient")));
          if (values.since) filters.push(q.gte("issue_date", sinceToDate(values.since).toISOString().slice(0, 10)));
          show(await c.invoices.all({ filters, sort: "issue_date:desc" }, { max: limit }));
          return 0;
        }
        break;
      case "changes":
        show(await c.reports.changedSince(need(values.since, "--since")));
        return 0;

      case "book": {
        const businessId = id(values.business, "--business");
        const practitionerId = id(values.practitioner, "--practitioner");
        const typeId = id(values.type, "--type");
        const patientId = id(values.patient, "--patient");
        const at = new Date(need(values.at, "--at (UTC time, for example 2026-12-14T09:00:00Z)"));
        if (Number.isNaN(at.getTime())) throw new Error("--at is not a valid time.");
        const startsAt = at.toISOString().replace(/\.\d{3}Z$/, "Z");
        if (!values.force) {
          const day = startsAt.slice(0, 10);
          const free = await c.availability.times(businessId, practitionerId, typeId, { from: addDays(day, -1), to: addDays(day, 1) });
          if (!free.some((t) => new Date(t).getTime() === at.getTime())) {
            process.stderr.write(
              `${startsAt} is not one of the open times Cliniko offers for this practitioner and appointment type (online booking rules apply).\n` +
                `Run "cliniko available" to see open times, or pass --force to book it anyway.\n`,
            );
            return 2;
          }
        }
        const patient = await c.patients.get(patientId);
        const who = [patient.first_name, patient.last_name].filter(Boolean).join(" ");
        if (!gate(yes, `This would book ${who} (patient ${patientId}) at ${startsAt} with practitioner ${practitionerId}, appointment type ${typeId}, business ${businessId}.`)) return 2;
        const appt = await c.individualAppointments.create({
          business_id: businessId,
          practitioner_id: practitionerId,
          appointment_type_id: typeId,
          patient_id: patientId,
          starts_at: startsAt,
          notes: values.notes,
        });
        const clash = await c.individualAppointments.hasConflicts(appt.id).catch(() => false);
        show({ booked: slimAppointment(appt), conflicts: clash });
        return 0;
      }
      case "cancel": {
        const apptId = id(sub, "appointment id");
        const reason = reasonCode(need(values.reason, "--reason"));
        const a = await c.individualAppointments.get(apptId);
        const desc = `This would cancel appointment ${apptId} (${a.patient_name ?? "patient"} at ${a.starts_at})${values.repeats ? " and its later repeats" : ""}, reason ${values.reason}.`;
        if (!gate(yes, desc)) return 2;
        show(slimAppointment(await c.individualAppointments.cancel(apptId, { reason, note: values.note, applyToRepeats: values.repeats })));
        return 0;
      }
      case "arrived": {
        const apptId = id(sub, "appointment id");
        if (!gate(yes, `This would mark appointment ${apptId} as arrived.`)) return 2;
        show(slimAppointment(await c.individualAppointments.update(apptId, { patient_arrived: true })));
        return 0;
      }
      case "memo": {
        const patientId = id(sub, "patient id");
        const content = need(rest.join(" ").trim() || undefined, "memo text");
        const kind = (values.kind ?? "other") as keyof typeof MEMO_KIND;
        if (!(kind in MEMO_KIND)) throw new Error("--kind must be call, sms, email or other.");
        if (!gate(yes, `This would add a ${kind} memo to patient ${patientId}'s communications (nothing is sent to the patient).`)) return 2;
        show(await c.communications.createMemo({ patient_id: patientId, content, type_code: MEMO_KIND[kind] }));
        return 0;
      }
    }
    throw new Error(`Unknown command: ${[cmd, sub].filter(Boolean).join(" ")}. Run cliniko --help.`);
  } finally {
    process.stderr.write(`(${c.requestCount} Cliniko request${c.requestCount === 1 ? "" : "s"})\n`);
  }
}

export function formatError(err: unknown): string {
  if (err instanceof ClinikoError) return `Cliniko API error on ${err.method} ${err.path}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

if (isMain(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(formatError(err) + "\n");
      process.exit(1);
    },
  );
}
