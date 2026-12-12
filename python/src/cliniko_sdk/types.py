"""Loose models of the main Cliniko records.

Every field is optional because Cliniko adds fields often, and unknown fields
pass through. Ids are strings (64-bit integers). Money and quantities are
decimal strings. Relations are link objects: use id_from_link() or
client.follow(). Records are plain dicts; these TypedDicts are for editors and
type checkers only.
"""

from __future__ import annotations

from typing import Any, TypedDict

Id = str
DateTime = str  # UTC, "2026-12-12T09:00:00Z"
DateOnly = str  # "2026-12-12"
Decimal = str  # "120.00"


class Link(TypedDict):
    links: dict[str, str]


class Base(TypedDict, total=False):
    id: Id
    created_at: DateTime
    updated_at: DateTime
    archived_at: DateTime | None
    links: dict[str, str]


Loose = Base


class RepeatRule(TypedDict, total=False):
    number_of_repeats: int
    repeat_type: str
    repeating_interval: int


class CancellationReason:
    """Codes Cliniko accepts in cancellation_reason."""

    FeelingBetter = FEELING_BETTER = 10
    ConditionWorse = CONDITION_WORSE = 20
    Sick = SICK = 30
    Away = AWAY = 40
    Other = OTHER = 50
    Work = WORK = 60


CancellationReasonCode = int


class InvoiceStatus:
    Open = OPEN = 10
    Paid = PAID = 20
    Closed = CLOSED = 30
    OpenCredit = OPEN_CREDIT = 40


class TreatmentNoteStatus:
    Draft = DRAFT = 10
    Final = FINAL = 90


class IndividualAppointment(Base, total=False):
    starts_at: DateTime
    ends_at: DateTime
    notes: str | None
    patient_name: str
    appointment_type: Link
    business: Link
    practitioner: Link
    patient: Link
    patient_case: Link | None
    attendees: Link
    repeat_rule: RepeatRule | None
    cancelled_at: DateTime | None
    cancellation_reason: int | None
    cancellation_reason_description: str | None
    cancellation_note: str | None
    did_not_arrive: bool
    patient_arrived: bool
    invoice_status: int | None
    treatment_note_status: int | None
    telehealth_url: str | None
    deleted_at: DateTime | None


class IndividualAppointmentInput(TypedDict, total=False):
    appointment_type_id: Id
    business_id: Id
    patient_id: Id
    practitioner_id: Id
    patient_case_id: Id | None
    starts_at: DateTime
    #: Leave out (or send None on update) to use the appointment type's duration.
    ends_at: DateTime | None
    notes: str | None
    repeat_rule: RepeatRule | None
    patient_arrived: bool
    did_not_arrive: bool


class GroupAppointment(Base, total=False):
    starts_at: DateTime
    ends_at: DateTime
    max_attendees: int
    patient_ids: list[Id]
    notes: str | None
    appointment_type: Link
    business: Link
    practitioner: Link
    attendees: Link


class Attendee(Base, total=False):
    booking: Link
    patient: Link
    patient_case: Link | None
    arrived: bool
    notes: str | None
    cancelled_at: DateTime | None
    cancellation_reason: int | None
    invoice_status: int | None
    treatment_note_status: int | None


class UnavailableBlock(Base, total=False):
    starts_at: DateTime
    ends_at: DateTime
    notes: str | None
    business: Link
    practitioner: Link
    unavailable_block_type: Link


#: GET /bookings returns any of these, with no type field.
Booking = dict[str, Any]


class PhoneNumber(TypedDict, total=False):
    number: str
    phone_type: str


class Patient(Base, total=False):
    first_name: str
    last_name: str
    preferred_first_name: str | None
    title: str | None
    label: str
    date_of_birth: DateOnly | None
    sex: str | None
    gender_identity: str | None
    email: str | None
    patient_phone_numbers: list[PhoneNumber]
    address_1: str | None
    city: str | None
    state: str | None
    post_code: str | None
    country_code: str | None
    time_zone: str | None
    notes: str | None
    appointment_notes: str | None
    medicare: str | None
    merged_at: DateTime | None
    custom_fields: Any


class PatientInput(TypedDict, total=False):
    first_name: str
    last_name: str
    preferred_first_name: str | None
    title: str | None
    date_of_birth: DateOnly | None
    sex: str | None
    gender_identity: str | None
    email: str | None
    patient_phone_numbers: list[PhoneNumber]
    address_1: str | None
    city: str | None
    state: str | None
    post_code: str | None
    country_code: str | None
    time_zone: str | None
    notes: str | None
    appointment_notes: str | None
    medicare: str | None
    custom_fields: Any
    concession_type_id: Id | None
    referring_doctor_id: Id | None


class Practitioner(Base, total=False):
    title: str | None
    first_name: str
    last_name: str
    display_name: str
    label: str
    designation: str | None
    active: bool
    show_in_online_bookings: bool
    user: Link


class Business(Base, total=False):
    business_name: str
    display_name: str
    label: str
    time_zone: str
    time_zone_identifier: str
    show_in_online_bookings: bool
    appointment_type_ids: list[Id]


class AppointmentType(Base, total=False):
    name: str
    category: str | None
    color: str
    description: str | None
    duration_in_minutes: int
    max_attendees: int
    show_in_online_bookings: bool
    telehealth_enabled: bool
    online_payments_mode: str | None
    deposit_price: Decimal | None


class Invoice(Base, total=False):
    number: int
    issue_date: DateOnly
    status: int
    status_description: str
    net_amount: Decimal
    tax_amount: Decimal
    discounted_amount: Decimal
    total_amount: Decimal
    closed_at: DateTime | None
    deleted_at: DateTime | None
    patient: Link
    practitioner: Link
    business: Link
    appointment: Link


class InvoiceItem(Base, total=False):
    invoice: Link
    name: str
    code: str | None
    quantity: Decimal
    unit_price: Decimal
    net_price: Decimal
    tax_name: str | None
    tax_rate: Decimal | None
    #: A JSON number here, unlike the other amounts.
    total_including_tax: float


class TreatmentNote(Base, total=False):
    title: str
    draft: bool
    finalized_at: DateTime | None
    author_name: str
    content: Any
    patient: Link
    practitioner: Link
    attendee: Link | None
    booking: Link | None


class MedicalAlert(Base, total=False):
    name: str
    patient: Link
    deleted_at: DateTime | None


class Contact(Base, total=False):
    first_name: str
    last_name: str
    company_name: str | None
    email: str | None
    occupation: str | None
    type_code: int


class User(Base, total=False):
    first_name: str
    last_name: str
    email: str
    role: str
    active: bool
    time_zone: str
    time_zone_identifier: str


class DailyAvailability(Base, total=False):
    day_of_week: int
    #: Local wall-clock times, not UTC: [{"starts_at": "09:00", "ends_at": "13:00"}].
    availabilities: list[dict[str, str]]
    time_zone: str
    time_zone_identifier: str
    business: Link
    practitioner: Link


class Communication(Base, total=False):
    category: str
    category_code: int
    type: str
    type_code: int
    content: str
    confidential: bool
    patient: Link


class Product(Base, total=False):
    name: str
    item_code: str | None
    price: Decimal
    stock_level: int


def is_group_appointment(b: dict[str, Any]) -> bool:
    return "max_attendees" in b or "patient_ids" in b


def is_unavailable_block(b: dict[str, Any]) -> bool:
    return "unavailable_block_type" in b


def is_individual_appointment(b: dict[str, Any]) -> bool:
    return not is_group_appointment(b) and not is_unavailable_block(b)
