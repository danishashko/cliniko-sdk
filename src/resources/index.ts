import { pathId, type HttpClient, type Id, type IterateOptions } from "../client.js";
import { q, type ListOptions } from "../filters.js";
import type {
  AppointmentType,
  Attendee,
  Booking,
  Business,
  CancellationReasonCode,
  Communication,
  Contact,
  DailyAvailability,
  GroupAppointment,
  IndividualAppointment,
  IndividualAppointmentInput,
  Invoice,
  InvoiceItem,
  Loose,
  MedicalAlert,
  Patient,
  PatientInput,
  Practitioner,
  Product,
  TreatmentNote,
  UnavailableBlock,
  User,
} from "../types.js";
import { Archivable, Deletable, ListOnly, ReadOnly, Unarchivable, Writable } from "./base.js";

export * from "./base.js";

export interface CancelOptions {
  /** Required by Cliniko: use CancellationReason.Sick and so on. */
  reason: CancellationReasonCode;
  note?: string;
  /** Also cancel the later repeats of a repeating appointment. */
  applyToRepeats?: boolean;
}

const cancelBody = (o: CancelOptions) => ({
  cancellation_reason: o.reason,
  cancellation_note: o.note,
  apply_to_repeats: o.applyToRepeats ?? false,
});

export class IndividualAppointments extends Archivable<IndividualAppointment, IndividualAppointmentInput> {
  constructor(http: HttpClient) {
    super(http, "/individual_appointments");
  }
  /** Cancel. Cliniko answers 204; this re-reads the appointment so you get the result. */
  async cancel(id: Id, opts: CancelOptions): Promise<IndividualAppointment> {
    await this.http.patch<void>(`${this.path}/${pathId(id)}/cancel`, cancelBody(opts));
    return this.get(id, { includeCancelled: true });
  }
  async hasConflicts(id: Id): Promise<boolean> {
    const r = await this.http.get<{ conflicts?: { exist?: boolean } }>(`${this.path}/${pathId(id)}/conflicts`);
    return Boolean(r?.conflicts?.exist);
  }
  /** Appointments that start between two times (UTC). */
  between(from: Date | string, to: Date | string, opts: ListOptions = {}, it: IterateOptions = {}) {
    return this.all({ sort: "starts_at", ...opts, filters: [...(opts.filters ?? []), ...q.between("starts_at", from, to)] }, it);
  }
}

export class GroupAppointments extends Archivable<GroupAppointment> {
  constructor(http: HttpClient) {
    super(http, "/group_appointments");
  }
  async hasConflicts(id: Id): Promise<boolean> {
    const r = await this.http.get<{ conflicts?: { exist?: boolean } }>(`${this.path}/${pathId(id)}/conflicts`);
    return Boolean(r?.conflicts?.exist);
  }
}

export class Attendees extends Archivable<Attendee, { booking_id?: Id; patient_id?: Id; patient_case_id?: Id | null; arrived?: boolean; notes?: string | null }> {
  constructor(http: HttpClient) {
    super(http, "/attendees");
  }
  /** Cancel one patient's place in a group appointment. For individual appointments use individualAppointments.cancel. */
  async cancel(id: Id, opts: CancelOptions): Promise<Attendee> {
    await this.http.patch<void>(`${this.path}/${pathId(id)}/cancel`, cancelBody(opts));
    return this.get(id, { includeCancelled: true });
  }
  forBooking(bookingId: Id, opts: ListOptions = {}) {
    return this.by("booking_id", bookingId, opts);
  }
}

export class UnavailableBlocks extends Archivable<UnavailableBlock> {
  constructor(http: HttpClient) {
    super(http, "/unavailable_blocks");
  }
  async hasConflicts(id: Id): Promise<boolean> {
    const r = await this.http.get<{ conflicts?: { exist?: boolean } }>(`${this.path}/${pathId(id)}/conflicts`);
    return Boolean(r?.conflicts?.exist);
  }
}

/** Extra availability; Cliniko has no update or archive for these. */
export class AvailabilityBlocks extends ReadOnly<Loose> {
  constructor(http: HttpClient) {
    super(http, "/availability_blocks");
  }
  create(body: { business_id: Id; practitioner_id: Id; starts_at: string; ends_at: string; repeat_rule?: unknown }) {
    return this.http.post<Loose>(this.path, body);
  }
}

export class AppointmentTypes extends Archivable<AppointmentType> {
  constructor(http: HttpClient) {
    super(http, "/appointment_types");
  }
  forPractitioner(practitionerId: Id, opts: ListOptions = {}) {
    return this.http.all<AppointmentType>(`/practitioners/${pathId(practitionerId)}/appointment_types`, opts);
  }
}

export class Patients extends Unarchivable<Patient, PatientInput> {
  constructor(http: HttpClient) {
    super(http, "/patients");
  }
  /** Search by name (contains), email (exact) or date of birth. */
  search(opts: { name?: string; firstName?: string; lastName?: string; email?: string; dateOfBirth?: string } & ListOptions, it: IterateOptions = {}) {
    const filters = [...(opts.filters ?? [])];
    if (opts.firstName) filters.push(q.contains("first_name", opts.firstName));
    if (opts.lastName) filters.push(q.contains("last_name", opts.lastName));
    if (opts.email) filters.push(q.eq("email", opts.email));
    if (opts.dateOfBirth) filters.push(q.eq("date_of_birth", opts.dateOfBirth));
    const name = opts.name?.trim();
    if (name) {
      const parts = name.split(/\s+/);
      if (parts.length > 1) {
        filters.push(q.contains("first_name", parts[0]!), q.contains("last_name", parts.slice(1).join(" ")));
        return this.all({ ...opts, filters }, it);
      }
      // One word: last name or first name. Cliniko ANDs filters, so this takes two lists.
      return Promise.all([
        this.all({ ...opts, filters: [...filters, q.contains("last_name", name)] }, it),
        this.all({ ...opts, filters: [...filters, q.contains("first_name", name)] }, it),
      ]).then(([a, b]) => {
        const seen = new Set(a.map((p) => p.id));
        return [...a, ...b.filter((p) => !seen.has(p.id))].slice(0, it.max ?? Infinity);
      });
    }
    return this.all({ ...opts, filters }, it);
  }
  /** The patient's referral source, or undefined if none (Cliniko answers 404). */
  async referralSource(patientId: Id): Promise<Loose | undefined> {
    try {
      return await this.http.get<Loose>(`/patients/${pathId(patientId)}/referral_source`);
    } catch (e) {
      if ((e as { status?: number }).status === 404) return undefined;
      throw e;
    }
  }
  updateReferralSource(patientId: Id, body: Record<string, unknown>) {
    return this.http.patch<Loose>(`/patients/${pathId(patientId)}/referral_source`, body);
  }
}

export interface PresignedPost {
  url: string;
  fields: Record<string, string>;
}

export class PatientAttachments extends Archivable<Loose> {
  constructor(http: HttpClient, private readonly fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)) {
    super(http, "/patient_attachments");
  }
  presignedPost(patientId: Id) {
    return this.http.get<PresignedPost>(`/patients/${pathId(patientId)}/attachment_presigned_post`);
  }
  /**
   * Upload a file in Cliniko's three steps: get a presigned S3 form, post the
   * file to S3 (no Cliniko key is sent there), then register the attachment.
   * Cliniko processes it afterwards; filename stays empty until then.
   */
  async upload(patientId: Id, file: { data: Uint8Array | Blob; filename: string; contentType?: string }, description?: string) {
    const presigned = await this.presignedPost(patientId);
    if (!/^https:\/\//i.test(presigned.url)) throw new Error("Presigned upload URL is not https.");
    const form = new FormData();
    for (const [k, v] of Object.entries(presigned.fields)) form.append(k, v);
    const blob = file.data instanceof Blob ? file.data : new Blob([new Uint8Array(file.data)], { type: file.contentType ?? "application/octet-stream" });
    form.append("file", blob, file.filename);
    const res = await this.fetchImpl(presigned.url, { method: "POST", body: form });
    if (!res.ok) throw new Error(`Upload to storage failed: ${res.status}`);
    const text = await res.text();
    const key = /<Key>([^<]+)<\/Key>/.exec(text)?.[1] ?? presigned.fields.key;
    const location = /<Location>([^<]+)<\/Location>/.exec(text)?.[1];
    return this.create({ patient_id: patientId, upload_url: location ?? `${presigned.url.replace(/\/$/, "")}/${key}`, description } as Partial<Loose>);
  }
}

export class MedicalAlerts extends Deletable<MedicalAlert, { name?: string; patient_id?: Id }> {
  constructor(http: HttpClient) {
    super(http, "/medical_alerts");
  }
  forPatient(patientId: Id, opts: ListOptions = {}) {
    return this.by("patient_id", patientId, opts);
  }
}

export class PatientCases extends Archivable<Loose> {
  constructor(http: HttpClient) {
    super(http, "/patient_cases");
  }
  active(opts: ListOptions = {}, it: IterateOptions = {}) {
    return this.http.all<Loose>("/patient_cases/active", opts, it);
  }
}

export class Communications extends Archivable<Communication> {
  constructor(http: HttpClient) {
    super(http, "/communications");
  }
  /**
   * Record a memo (a note of a call, SMS or email). This sends nothing to the
   * patient. type: 1 SMS, 2 Email, 3 Phone call, 4 Other. direction: 1 Sent, 2 Received.
   */
  createMemo(body: { patient_id: Id; content: string; type_code?: 1 | 2 | 3 | 4; direction_code?: 1 | 2; from?: string; to?: string; confidential?: boolean }) {
    return this.create({ category_code: 12, type_code: 4, ...body } as Partial<Communication>);
  }
}

export class TreatmentNotes extends Unarchivable<TreatmentNote> {
  constructor(http: HttpClient) {
    super(http, "/treatment_notes");
  }
  forPatient(patientId: Id, opts: ListOptions = {}) {
    return this.by("patient_id", patientId, opts);
  }
}

export class PatientForms extends Archivable<Loose> {
  constructor(http: HttpClient) {
    super(http, "/patient_forms");
  }
  signature(patientFormId: Id, signatureId: Id) {
    return this.http.get<Loose>(`/patient_forms/${pathId(patientFormId)}/signatures/${pathId(signatureId)}`);
  }
}

export class Practitioners extends ReadOnly<Practitioner> {
  constructor(http: HttpClient) {
    super(http, "/practitioners");
  }
  inactive(opts: ListOptions = {}) {
    return this.http.all<Practitioner>("/practitioners/inactive", opts);
  }
  atBusiness(businessId: Id, opts: ListOptions = {}) {
    return this.http.all<Practitioner>(`/businesses/${pathId(businessId)}/practitioners`, opts);
  }
  offering(appointmentTypeId: Id, opts: ListOptions = {}) {
    return this.http.all<Practitioner>(`/appointment_types/${pathId(appointmentTypeId)}/practitioners`, opts);
  }
}

export class Users extends ReadOnly<User> {
  constructor(http: HttpClient) {
    super(http, "/users");
  }
  /** The user who owns the API key: a cheap way to check the key and shard. */
  me() {
    return this.http.get<User>("/user");
  }
}

export class DailyAvailabilities extends ReadOnly<DailyAvailability> {
  constructor(http: HttpClient) {
    super(http, "/daily_availabilities");
  }
  forPractitioner(practitionerId: Id, opts: ListOptions = {}) {
    return this.by("practitioner_id", practitionerId, opts);
  }
}

export class Invoices extends ReadOnly<Invoice> {
  constructor(http: HttpClient) {
    super(http, "/invoices");
  }
  forPatient(patientId: Id, opts: ListOptions = {}) {
    return this.by("patient_id", patientId, opts);
  }
  items(invoiceId: Id, opts: ListOptions = {}) {
    return this.http.all<InvoiceItem>("/invoice_items", { ...opts, filters: [...(opts.filters ?? []), q.eq("invoice_id", pathId(invoiceId))] });
  }
}

export class StockAdjustments extends ReadOnly<Loose> {
  constructor(http: HttpClient) {
    super(http, "/stock_adjustments");
  }
  /** Append-only. Positive quantity: "Stock Purchase", "Returned" or "Other". Negative: "Damaged", "Out of Date", "Item Sold", "Other" or "Correction". */
  create(body: { product_id: Id; quantity: number; adjustment_type: string; notes?: string }) {
    return this.http.post<Loose>(this.path, body);
  }
}

export class Settings {
  constructor(private readonly http: HttpClient) {}
  /** Needs a role that can view settings. */
  get() {
    return this.http.get<Loose>("/settings");
  }
  public() {
    return this.http.get<Loose>("/settings/public");
  }
}

export function resources(http: HttpClient, fetchImpl?: typeof fetch) {
  return {
    individualAppointments: new IndividualAppointments(http),
    groupAppointments: new GroupAppointments(http),
    attendees: new Attendees(http),
    bookings: new ReadOnly<Booking>(http, "/bookings"),
    unavailableBlocks: new UnavailableBlocks(http),
    unavailableBlockTypes: new Archivable<Loose>(http, "/unavailable_block_types"),
    availabilityBlocks: new AvailabilityBlocks(http),
    dailyAvailabilities: new DailyAvailabilities(http),
    appointmentTypes: new AppointmentTypes(http),
    appointmentTypeBillableItems: new Deletable<Loose>(http, "/appointment_type_billable_items"),
    appointmentTypeProducts: new Deletable<Loose>(http, "/appointment_type_products"),
    services: new ListOnly<Loose>(http, "/services"),
    patients: new Patients(http),
    patientAttachments: new PatientAttachments(http, fetchImpl),
    medicalAlerts: new MedicalAlerts(http),
    patientCases: new PatientCases(http),
    relationships: new Archivable<Loose>(http, "/relationships"),
    recalls: new Archivable<Loose>(http, "/recalls"),
    recallTypes: new Archivable<Loose>(http, "/recall_types"),
    referralSources: new ListOnly<Loose>(http, "/referral_sources"),
    referralSourceTypes: new ReadOnly<Loose>(http, "/referral_source_types"),
    contacts: new Archivable<Contact>(http, "/contacts"),
    communications: new Communications(http),
    treatmentNotes: new TreatmentNotes(http),
    treatmentNoteTemplates: new Archivable<Loose>(http, "/treatment_note_templates"),
    bodyCharts: new ReadOnly<Loose>(http, "/body_charts"),
    patientForms: new PatientForms(http),
    patientFormTemplates: new Archivable<Loose>(http, "/patient_form_templates"),
    practitioners: new Practitioners(http),
    practitionerReferenceNumbers: new Deletable<Loose>(http, "/practitioner_reference_numbers"),
    users: new Users(http),
    businesses: new Unarchivable<Business>(http, "/businesses"),
    settings: new Settings(http),
    billableItems: new Archivable<Loose>(http, "/billable_items"),
    concessionTypes: new Writable<Loose>(http, "/concession_types"),
    concessionPrices: new Writable<Loose>(http, "/concession_prices"),
    taxes: new Deletable<Loose>(http, "/taxes"),
    invoices: new Invoices(http),
    invoiceItems: new ReadOnly<InvoiceItem>(http, "/invoice_items"),
    products: new Archivable<Product>(http, "/products"),
    productSuppliers: new Deletable<Loose>(http, "/product_suppliers"),
    stockAdjustments: new StockAdjustments(http),
  };
}
