/**
 * Loose models of the main Cliniko records. Every field is optional because
 * Cliniko adds fields often; unknown fields pass through. Ids are strings
 * (64-bit integers). Money and quantities are decimal strings. Relations
 * are link objects: use idFromLink() or client.follow().
 */
import type { Id } from "./client.js";
export type { Id };
export type DateTime = string; // UTC, "2026-12-12T09:00:00Z"
export type DateOnly = string; // "2026-12-12"
export type Decimal = string; // "120.00"

export interface Link {
  links: { self: string };
}

export interface Base {
  /** Always present on records Cliniko returns. */
  id: Id;
  created_at?: DateTime;
  updated_at?: DateTime;
  archived_at?: DateTime | null;
  links?: { self?: string };
  [key: string]: unknown;
}

export interface RepeatRule {
  number_of_repeats?: number;
  repeat_type?: string;
  repeating_interval?: number;
}

/** Codes Cliniko accepts in cancellation_reason. */
export const CancellationReason = {
  FeelingBetter: 10,
  ConditionWorse: 20,
  Sick: 30,
  Away: 40,
  Other: 50,
  Work: 60,
} as const;
export type CancellationReasonCode = (typeof CancellationReason)[keyof typeof CancellationReason];

export const InvoiceStatus = { Open: 10, Paid: 20, Closed: 30, OpenCredit: 40 } as const;
export const TreatmentNoteStatus = { Draft: 10, Final: 90 } as const;

export interface IndividualAppointment extends Base {
  starts_at?: DateTime;
  ends_at?: DateTime;
  notes?: string | null;
  patient_name?: string;
  appointment_type?: Link;
  business?: Link;
  practitioner?: Link;
  patient?: Link;
  patient_case?: Link | null;
  attendees?: Link;
  repeat_rule?: RepeatRule | null;
  cancelled_at?: DateTime | null;
  cancellation_reason?: number | null;
  cancellation_reason_description?: string | null;
  cancellation_note?: string | null;
  did_not_arrive?: boolean;
  patient_arrived?: boolean;
  invoice_status?: number | null;
  treatment_note_status?: number | null;
  telehealth_url?: string | null;
  deleted_at?: DateTime | null;
}

export interface IndividualAppointmentInput {
  appointment_type_id?: Id;
  business_id?: Id;
  patient_id?: Id;
  practitioner_id?: Id;
  patient_case_id?: Id | null;
  starts_at?: DateTime;
  /** Leave out (or send null on update) to use the appointment type's duration. */
  ends_at?: DateTime | null;
  notes?: string | null;
  repeat_rule?: RepeatRule | null;
  patient_arrived?: boolean;
  did_not_arrive?: boolean;
}

export interface GroupAppointment extends Base {
  starts_at?: DateTime;
  ends_at?: DateTime;
  max_attendees?: number;
  patient_ids?: Id[];
  notes?: string | null;
  appointment_type?: Link;
  business?: Link;
  practitioner?: Link;
  attendees?: Link;
}

export interface Attendee extends Base {
  booking?: Link;
  patient?: Link;
  patient_case?: Link | null;
  arrived?: boolean;
  notes?: string | null;
  cancelled_at?: DateTime | null;
  cancellation_reason?: number | null;
  invoice_status?: number | null;
  treatment_note_status?: number | null;
}

export interface UnavailableBlock extends Base {
  starts_at?: DateTime;
  ends_at?: DateTime;
  notes?: string | null;
  business?: Link;
  practitioner?: Link;
  unavailable_block_type?: Link;
}

/** GET /bookings returns any of these, with no type field. */
export type Booking = IndividualAppointment | GroupAppointment | UnavailableBlock;

export interface PhoneNumber {
  number?: string;
  phone_type?: string;
}

export interface Patient extends Base {
  first_name?: string;
  last_name?: string;
  preferred_first_name?: string | null;
  title?: string | null;
  label?: string;
  date_of_birth?: DateOnly | null;
  sex?: string | null;
  gender_identity?: string | null;
  email?: string | null;
  patient_phone_numbers?: PhoneNumber[];
  address_1?: string | null;
  city?: string | null;
  state?: string | null;
  post_code?: string | null;
  country_code?: string | null;
  time_zone?: string | null;
  notes?: string | null;
  appointment_notes?: string | null;
  medicare?: string | null;
  merged_at?: DateTime | null;
  custom_fields?: unknown;
}

export type PatientInput = Partial<Omit<Patient, "id" | "links" | "created_at" | "updated_at" | "archived_at" | "label">> & {
  concession_type_id?: Id | null;
  referring_doctor_id?: Id | null;
};

export interface Practitioner extends Base {
  title?: string | null;
  first_name?: string;
  last_name?: string;
  display_name?: string;
  label?: string;
  designation?: string | null;
  active?: boolean;
  show_in_online_bookings?: boolean;
  user?: Link;
}

export interface Business extends Base {
  business_name?: string;
  display_name?: string;
  label?: string;
  time_zone?: string;
  time_zone_identifier?: string;
  show_in_online_bookings?: boolean;
  appointment_type_ids?: Id[];
}

export interface AppointmentType extends Base {
  name?: string;
  category?: string | null;
  color?: string;
  description?: string | null;
  duration_in_minutes?: number;
  max_attendees?: number;
  show_in_online_bookings?: boolean;
  telehealth_enabled?: boolean;
  online_payments_mode?: string | null;
  deposit_price?: Decimal | null;
}

export interface Invoice extends Base {
  number?: number;
  issue_date?: DateOnly;
  status?: number;
  status_description?: string;
  net_amount?: Decimal;
  tax_amount?: Decimal;
  discounted_amount?: Decimal;
  total_amount?: Decimal;
  closed_at?: DateTime | null;
  deleted_at?: DateTime | null;
  patient?: Link;
  practitioner?: Link;
  business?: Link;
  appointment?: Link;
}

export interface InvoiceItem extends Base {
  invoice?: Link;
  name?: string;
  code?: string | null;
  quantity?: Decimal;
  unit_price?: Decimal;
  net_price?: Decimal;
  tax_name?: string | null;
  tax_rate?: Decimal | null;
  /** A JSON number here, unlike the other amounts. */
  total_including_tax?: number;
}

export interface TreatmentNote extends Base {
  title?: string;
  draft?: boolean;
  finalized_at?: DateTime | null;
  author_name?: string;
  content?: unknown;
  patient?: Link;
  practitioner?: Link;
  attendee?: Link | null;
  booking?: Link | null;
}

export interface MedicalAlert extends Base {
  name?: string;
  patient?: Link;
  deleted_at?: DateTime | null;
}

export interface Contact extends Base {
  first_name?: string;
  last_name?: string;
  company_name?: string | null;
  email?: string | null;
  occupation?: string | null;
  type_code?: number;
}

export interface User extends Base {
  first_name?: string;
  last_name?: string;
  email?: string;
  role?: string;
  active?: boolean;
  time_zone?: string;
  time_zone_identifier?: string;
}

export interface DailyAvailability extends Base {
  day_of_week?: number;
  /** Local wall-clock times, not UTC: [{ starts_at: "09:00", ends_at: "13:00" }]. */
  availabilities?: { starts_at: string; ends_at: string }[];
  time_zone?: string;
  time_zone_identifier?: string;
  business?: Link;
  practitioner?: Link;
}

export interface Communication extends Base {
  category?: string;
  category_code?: number;
  type?: string;
  type_code?: number;
  content?: string;
  confidential?: boolean;
  patient?: Link;
}

export interface Product extends Base {
  name?: string;
  item_code?: string | null;
  price?: Decimal;
  stock_level?: number;
  [key: string]: unknown;
}

export type Loose = Base;

export function isGroupAppointment(b: Booking): b is GroupAppointment {
  return "max_attendees" in b || "patient_ids" in b;
}
export function isUnavailableBlock(b: Booking): b is UnavailableBlock {
  return "unavailable_block_type" in b;
}
export function isIndividualAppointment(b: Booking): b is IndividualAppointment {
  return !isGroupAppointment(b) && !isUnavailableBlock(b);
}
