import { idFromLink, type Id } from "./client.js";
import { CancellationReason, type CancellationReasonCode, type IndividualAppointment, type Patient } from "./types.js";

/** Personal contact and identity details: hidden by default in the CLI and MCP server. */
const CONTACT = new Set([
  "email",
  "invoice_email",
  "date_of_birth",
  "address_1",
  "address_2",
  "address_3",
  "city",
  "state",
  "post_code",
  "medicare",
  "medicare_reference_number",
  "dva_card_number",
  "emergency_contact",
  "guardian_name",
  "invoice_extra_information",
  "telehealth_url",
  "phone_number",
]);
const CONTACT_RE = /phone|mobile|^accepted_.*_marketing$/i;

/** Health information: hidden unless clinical access is turned on. */
const CLINICAL = new Set(["notes", "appointment_notes", "content", "cancellation_note", "medical_alerts", "body_chart"]);

export interface RedactOptions {
  contact?: boolean;
  clinical?: boolean;
}

/** Remove contact and clinical fields from any record or list, at any depth. Phone lists go as a whole. */
export function redact<T>(value: T, opts: RedactOptions = {}): T {
  if (Array.isArray(value)) return value.map((v) => redact(v, opts)) as T;
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (!opts.contact && (CONTACT.has(k) || CONTACT_RE.test(k))) continue;
    if (!opts.clinical && CLINICAL.has(k)) continue;
    out[k] = typeof v === "object" ? redact(v, opts) : v;
  }
  return out as T;
}

/** A short patient view for lists. */
export function slimPatient(p: Patient) {
  return {
    id: p.id,
    name: [p.preferred_first_name || p.first_name, p.last_name].filter(Boolean).join(" ") || p.label,
    first_name: p.first_name,
    last_name: p.last_name,
    date_of_birth: p.date_of_birth,
    email: p.email,
    patient_phone_numbers: p.patient_phone_numbers,
    archived_at: p.archived_at,
    updated_at: p.updated_at,
  };
}

/** A short appointment view with ids instead of links. */
export function slimAppointment(a: IndividualAppointment) {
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
    cancelled_at: a.cancelled_at,
    cancellation_reason: a.cancellation_reason_description ?? a.cancellation_reason,
    notes: a.notes,
    telehealth_url: a.telehealth_url,
  };
}

const REASONS: Record<string, CancellationReasonCode> = {
  "feeling-better": CancellationReason.FeelingBetter,
  better: CancellationReason.FeelingBetter,
  "condition-worse": CancellationReason.ConditionWorse,
  worse: CancellationReason.ConditionWorse,
  sick: CancellationReason.Sick,
  away: CancellationReason.Away,
  other: CancellationReason.Other,
  work: CancellationReason.Work,
};

/** "sick", "Away", "40" -> the code Cliniko wants. */
export function reasonCode(v: string | number): CancellationReasonCode {
  if (typeof v === "number" || /^\d+$/.test(String(v))) {
    const n = Number(v) as CancellationReasonCode;
    if (Object.values(CancellationReason).includes(n)) return n;
  }
  const code = REASONS[String(v).trim().toLowerCase().replace(/[\s_]+/g, "-")];
  if (code === undefined) throw new Error(`Unknown cancellation reason "${v}". Use one of: ${Object.keys(REASONS).join(", ")}.`);
  return code;
}

export function isId(v: string): v is Id {
  return /^\d+$/.test(v.trim());
}
