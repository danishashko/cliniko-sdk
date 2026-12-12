import { test } from "node:test";
import assert from "node:assert/strict";
import { CancellationReason, isGroupAppointment, isIndividualAppointment, isUnavailableBlock, todayIn, windows, type Booking } from "../src/index.js";
import { dayBounds } from "../src/reports.js";
import { BASE, cliniko, link, list, path, query } from "./helpers.js";

test("get can reach archived and cancelled records", async () => {
  const { c, calls } = cliniko([{ body: { id: "5" } }, { body: { id: "6" } }]);
  await c.patients.get("5", { includeArchived: true });
  await c.individualAppointments.get("6", { includeCancelled: true });
  assert.equal(query(calls[0]!.url), "q[]=archived_at:*");
  assert.equal(query(calls[1]!.url), "q[]=cancelled_at:*");
});

test("archive and a real delete are different calls, and only some records can be deleted", async () => {
  const { c, calls } = cliniko([{ status: 204 }, { status: 204 }, { body: { id: "5" } }]);
  await c.patients.archive("5");
  await c.medicalAlerts.destroy("8");
  await c.patients.unarchive("5");
  assert.deepEqual(calls.map((x) => `${x.method} ${path(x.url)}`), ["POST /v1/patients/5/archive", "DELETE /v1/medical_alerts/8", "POST /v1/patients/5/unarchive"]);
  assert.equal((c.patients as unknown as { destroy?: unknown }).destroy, undefined);
  assert.equal((c.invoices as unknown as { create?: unknown }).create, undefined);
});

test("updates are partial PATCHes", async () => {
  const { c, calls } = cliniko([{ body: { id: "6" } }]);
  await c.individualAppointments.update("6", { ends_at: null });
  assert.equal(calls[0]!.method, "PATCH");
  assert.deepEqual(calls[0]!.body, { ends_at: null });
});

test("cancel sends the reason code, then reads the cancelled appointment back", async () => {
  const { c, calls } = cliniko([{ status: 204 }, { body: { id: "6", cancelled_at: "2026-12-12T08:00:00Z" } }]);
  const a = await c.individualAppointments.cancel("6", { reason: CancellationReason.Sick, note: "Flu" });
  assert.equal(a.cancelled_at, "2026-12-12T08:00:00Z");
  assert.equal(`${calls[0]!.method} ${path(calls[0]!.url)}`, "PATCH /v1/individual_appointments/6/cancel");
  assert.deepEqual(calls[0]!.body, { cancellation_reason: 30, cancellation_note: "Flu", apply_to_repeats: false });
  assert.equal(query(calls[1]!.url), "q[]=cancelled_at:*");
});

test("nested lists use the top-level list with an id filter", async () => {
  const { c, calls } = cliniko([{ body: list("invoice_items", [{ id: "1" }]) }, { body: list("medical_alerts", []) }]);
  await c.invoices.items("9");
  await c.medicalAlerts.forPatient("3");
  assert.equal(`${path(calls[0]!.url)}?${query(calls[0]!.url)}`, "/v1/invoice_items?q[]=invoice_id:=9&per_page=100");
  assert.equal(`${path(calls[1]!.url)}?${query(calls[1]!.url)}`, "/v1/medical_alerts?q[]=patient_id:=3&per_page=100");
});

test("a memo is recorded as a communication and sends nothing", async () => {
  const { c, calls } = cliniko([{ body: { id: "1" } }]);
  await c.communications.createMemo({ patient_id: "3", content: "Called about Tuesday", type_code: 3 });
  assert.deepEqual(calls[0]!.body, { category_code: 12, type_code: 3, patient_id: "3", content: "Called about Tuesday" });
});

test("searching one name looks at last and first names and merges the results", async () => {
  const { c, calls } = cliniko([
    { body: list("patients", [{ id: "1", last_name: "Lee" }]) },
    { body: list("patients", [{ id: "1" }, { id: "2", first_name: "Leena" }]) },
  ]);
  const found = await c.patients.search({ name: "lee" });
  assert.deepEqual(found.map((p) => p.id), ["1", "2"]);
  assert.match(query(calls[0]!.url), /q\[\]=last_name:~lee/);
  assert.match(query(calls[1]!.url), /q\[\]=first_name:~lee/);
});

test("date ranges are cut into 7-day windows that never start in the past", () => {
  assert.deepEqual(windows("2026-12-01", "2026-12-20", "2026-12-05"), [
    { from: "2026-12-05", to: "2026-12-11" },
    { from: "2026-12-12", to: "2026-12-18" },
    { from: "2026-12-19", to: "2026-12-20" },
  ]);
  assert.deepEqual(windows("2026-12-01", "2026-12-03", "2026-12-05"), []);
  assert.throws(() => windows("2026-12-09", "2026-12-01", "2026-12-01"), /before/);
  assert.throws(() => windows("12/9/2026", "2026-12-10", "2026-12-01"), /dates like/);
});

test("today is worked out in the clinic's time zone", () => {
  const now = new Date("2026-12-12T20:00:00Z");
  assert.equal(todayIn("Australia/Melbourne", now), "2026-12-13");
  assert.equal(todayIn(undefined, now), "2026-12-12");
  assert.deepEqual(dayBounds("2026-12-14", "Australia/Melbourne"), { from: new Date("2026-12-13T13:00:00Z"), to: new Date("2026-12-14T13:00:00Z") });
  assert.deepEqual(dayBounds("2026-12-14"), { from: new Date("2026-12-14T00:00:00Z"), to: new Date("2026-12-15T00:00:00Z") });
});

test("available times use the business time zone once, then one call per window", async () => {
  const far = "2099-01-01";
  const { c, calls } = cliniko([
    { body: { id: "1", time_zone_identifier: "Europe/London" } },
    { body: list("available_times", [{ appointment_start: "2099-01-02T09:00:00Z" }]) },
    { body: list("available_times", [{ appointment_start: "2099-01-09T10:00:00Z" }]) },
    { body: list("available_times", []) },
  ]);
  const times = await c.availability.times("1", "2", "3", { from: far, to: "2099-01-10" });
  assert.deepEqual(times, ["2099-01-02T09:00:00Z", "2099-01-09T10:00:00Z"]);
  assert.equal(path(calls[1]!.url), "/v1/businesses/1/practitioners/2/appointment_types/3/available_times");
  assert.match(query(calls[1]!.url), /from=2099-01-01&to=2099-01-07/);
  assert.match(query(calls[2]!.url), /from=2099-01-08&to=2099-01-10/);
  await c.availability.times("1", "2", "3", { from: far, to: far });
  assert.equal(calls.length, 4, "time zone is cached");
});

test("a 404 from available times says online bookings are probably off", async () => {
  const notFound = { status: 404, body: { message: "The requested resource could not be found" } };
  const { c } = cliniko([{ body: { id: "1", time_zone_identifier: "UTC" } }, notFound, notFound]);
  const opts = { from: "2099-01-01", to: "2099-01-03" };
  await assert.rejects(c.availability.times("1", "2", "3", opts), (e: any) => e.status === 404 && /online bookings/.test(e.message));
  await assert.rejects(c.availability.next("1", "2", "3", opts), (e: any) => e.status === 404 && /online bookings/.test(e.message));
});

test("first available looks across the practitioners who offer the type", async () => {
  const { c } = cliniko([
    { body: list("practitioners", [{ id: "10", display_name: "Dr A" }, { id: "11", display_name: "Dr B" }, { id: "12", display_name: "Dr C" }]) },
    { body: list("practitioners", [{ id: "10" }, { id: "11" }]) },
    { body: { id: "1", time_zone_identifier: "UTC" } },
    { body: { appointment_start: "2099-01-05T09:00:00Z" } },
    { body: { appointment_start: "2099-01-03T15:00:00Z" } },
  ]);
  const best = await c.reports.firstAvailable("1", "3", { from: "2099-01-01", to: "2099-01-07" });
  assert.deepEqual(best, { practitioner_id: "11", practitioner: "Dr B", appointment_start: "2099-01-03T15:00:00Z" });
});

test("unpaid invoices add decimal strings in cents", async () => {
  const { c, calls } = cliniko([
    { body: list("invoices", [{ id: "1", number: 7, total_amount: "10.10", patient: link("/patients/3") }, { id: "2", total_amount: "20.20" }]) },
  ]);
  const r = await c.reports.unpaidInvoices();
  assert.equal(r.total, "30.30");
  assert.equal(r.items[0]!.patient_id, "3");
  assert.match(query(calls[0]!.url), /q\[\]=status:=10/);
});

test("day schedule asks for one day in clinic time and needs no call per patient", async () => {
  const { c, calls } = cliniko([
    { body: list("individual_appointments", [{ id: "1", starts_at: "2026-12-14T22:00:00Z", patient_name: "Ana Lee", patient: link("/patients/3"), practitioner: link("/practitioners/10") }]) },
  ]);
  const rows = await c.reports.daySchedule("2026-12-15", { timeZone: "Australia/Sydney", practitionerId: "10" });
  assert.deepEqual(rows[0], {
    id: "1", starts_at: "2026-12-14T22:00:00Z", ends_at: undefined, patient_name: "Ana Lee", patient_id: "3", practitioner_id: "10",
    appointment_type_id: undefined, business_id: undefined, arrived: undefined, did_not_arrive: undefined,
  });
  assert.equal(calls.length, 1);
  assert.match(query(calls[0]!.url), /starts_at:>=2026-12-14T13:00:00Z&q\[\]=starts_at:<2026-12-15T13:00:00Z&q\[\]=practitioner_id:=10&sort=starts_at/);
});

test("booking records are told apart without a type field", () => {
  const group = { id: "1", max_attendees: 6 } as Booking;
  const block = { id: "2", unavailable_block_type: link("/unavailable_block_types/1") } as Booking;
  const appt = { id: "3", patient: link("/patients/1") } as Booking;
  assert.ok(isGroupAppointment(group) && !isIndividualAppointment(group));
  assert.ok(isUnavailableBlock(block) && !isIndividualAppointment(block));
  assert.ok(isIndividualAppointment(appt));
  assert.equal(BASE.startsWith("https://api.uk2."), true);
});
