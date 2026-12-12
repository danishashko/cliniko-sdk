"""The 42 Cliniko resources."""

from __future__ import annotations

import re
from typing import Any

import httpx

from ..client import HttpClient, Id, path_id
from ..errors import ClinikoError
from ..filters import q
from ..types import (
    AppointmentType,
    Attendee,
    Booking,
    Business,
    Communication,
    Contact,
    DailyAvailability,
    GroupAppointment,
    IndividualAppointment,
    Invoice,
    InvoiceItem,
    Loose,
    MedicalAlert,
    Patient,
    Practitioner,
    Product,
    TreatmentNote,
    UnavailableBlock,
    User,
)
from .base import Archivable, Deletable, ListOnly, ReadOnly, Unarchivable, Writable

__all__ = [
    "AppointmentTypes",
    "Archivable",
    "Attendees",
    "AvailabilityBlocks",
    "Communications",
    "DailyAvailabilities",
    "Deletable",
    "GroupAppointments",
    "IndividualAppointments",
    "Invoices",
    "ListOnly",
    "MedicalAlerts",
    "PatientAttachments",
    "PatientCases",
    "PatientForms",
    "Patients",
    "Practitioners",
    "ReadOnly",
    "Settings",
    "StockAdjustments",
    "TreatmentNotes",
    "Unarchivable",
    "UnavailableBlocks",
    "Users",
    "Writable",
    "build_resources",
]


def _cancel_body(reason: int, note: str | None, apply_to_repeats: bool) -> dict[str, Any]:
    body: dict[str, Any] = {"cancellation_reason": reason}
    if note is not None:
        body["cancellation_note"] = note
    body["apply_to_repeats"] = apply_to_repeats
    return body


def _has_conflicts(http: HttpClient, path: str) -> bool:
    r = http.get(f"{path}/conflicts")
    conflicts = r.get("conflicts") if isinstance(r, dict) else None
    return bool(conflicts.get("exist")) if isinstance(conflicts, dict) else False


class IndividualAppointments(Archivable[IndividualAppointment]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/individual_appointments")

    def cancel(
        self, id: Id, *, reason: int, note: str | None = None, apply_to_repeats: bool = False
    ) -> IndividualAppointment:
        """Cancel. Cliniko answers 204, so this re-reads the appointment and returns the result.

        reason is required by Cliniko: use CancellationReason.Sick and so on.
        apply_to_repeats also cancels the later repeats of a repeating appointment.
        """
        self._http.patch(f"{self.path}/{path_id(id)}/cancel", _cancel_body(reason, note, apply_to_repeats))
        return self.get(id, include_cancelled=True)

    def has_conflicts(self, id: Id) -> bool:
        return _has_conflicts(self._http, f"{self.path}/{path_id(id)}")

    def between(
        self, from_date: Any, to_date: Any, *, max: int | None = None, **opts: Any
    ) -> list[IndividualAppointment]:
        """Appointments that start between two times (UTC), sorted by start time."""
        filters = [*(opts.pop("filters", None) or []), *q.between("starts_at", from_date, to_date)]
        return self.all(max=max, **{"sort": "starts_at", **opts, "filters": filters})


class GroupAppointments(Archivable[GroupAppointment]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/group_appointments")

    def has_conflicts(self, id: Id) -> bool:
        return _has_conflicts(self._http, f"{self.path}/{path_id(id)}")


class Attendees(Archivable[Attendee]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/attendees")

    def cancel(self, id: Id, *, reason: int, note: str | None = None, apply_to_repeats: bool = False) -> Attendee:
        """Cancel one patient's place in a group appointment.

        For individual appointments use individual_appointments.cancel.
        """
        self._http.patch(f"{self.path}/{path_id(id)}/cancel", _cancel_body(reason, note, apply_to_repeats))
        return self.get(id, include_cancelled=True)

    def for_booking(self, booking_id: Id, **opts: Any) -> list[Attendee]:
        return self._by("booking_id", booking_id, **opts)


class UnavailableBlocks(Archivable[UnavailableBlock]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/unavailable_blocks")

    def has_conflicts(self, id: Id) -> bool:
        return _has_conflicts(self._http, f"{self.path}/{path_id(id)}")


class AvailabilityBlocks(ReadOnly[Loose]):
    """Extra availability. Cliniko has no update or archive for these."""

    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/availability_blocks")

    def create(self, body: dict[str, Any]) -> Loose:
        """body: business_id, practitioner_id, starts_at, ends_at and optionally repeat_rule."""
        return self._http.post(self.path, body)


class AppointmentTypes(Archivable[AppointmentType]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/appointment_types")

    def for_practitioner(self, practitioner_id: Id, **opts: Any) -> list[AppointmentType]:
        return self._http.all(f"/practitioners/{path_id(practitioner_id)}/appointment_types", **opts)


class Patients(Unarchivable[Patient]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/patients")

    def search(
        self,
        *,
        name: str | None = None,
        first_name: str | None = None,
        last_name: str | None = None,
        email: str | None = None,
        date_of_birth: str | None = None,
        max: int | None = None,
        **opts: Any,
    ) -> list[Patient]:
        """Search by name (contains), email (exact) or date of birth."""
        filters = list(opts.pop("filters", None) or [])
        if first_name:
            filters.append(q.contains("first_name", first_name))
        if last_name:
            filters.append(q.contains("last_name", last_name))
        if email:
            filters.append(q.eq("email", email))
        if date_of_birth:
            filters.append(q.eq("date_of_birth", date_of_birth))
        term = name.strip() if name else ""
        if term:
            parts = re.split(r"\s+", term)
            if len(parts) > 1:
                filters.extend([q.contains("first_name", parts[0]), q.contains("last_name", " ".join(parts[1:]))])
                return self.all(max=max, filters=filters, **opts)
            # One word: last name or first name. Cliniko ANDs filters, so this takes two lists.
            by_last = self.all(max=max, filters=[*filters, q.contains("last_name", term)], **opts)
            by_first = self.all(max=max, filters=[*filters, q.contains("first_name", term)], **opts)
            seen = {p.get("id") for p in by_last}
            merged = [*by_last, *(p for p in by_first if p.get("id") not in seen)]
            return merged if max is None else merged[:max]
        return self.all(max=max, filters=filters, **opts)

    def referral_source(self, patient_id: Id) -> Loose | None:
        """The patient's referral source, or None if there is none (Cliniko answers 404)."""
        try:
            return self._http.get(f"/patients/{path_id(patient_id)}/referral_source")
        except ClinikoError as e:
            if e.status == 404:
                return None
            raise

    def update_referral_source(self, patient_id: Id, body: dict[str, Any]) -> Loose:
        return self._http.patch(f"/patients/{path_id(patient_id)}/referral_source", body)


class PatientAttachments(Archivable[Loose]):
    def __init__(self, http: HttpClient, upload_transport: httpx.BaseTransport | None = None) -> None:
        super().__init__(http, "/patient_attachments")
        self._upload_transport = upload_transport

    def presigned_post(self, patient_id: Id) -> dict[str, Any]:
        """A presigned S3 form: {"url": ..., "fields": {...}}."""
        return self._http.get(f"/patients/{path_id(patient_id)}/attachment_presigned_post")

    def upload(
        self,
        patient_id: Id,
        *,
        data: bytes,
        filename: str,
        content_type: str | None = None,
        description: str | None = None,
    ) -> Loose:
        """Upload a file in Cliniko's three steps.

        Get a presigned S3 form, post the file to S3 (no Cliniko key is sent
        there), then register the attachment. Cliniko processes it afterwards,
        and filename stays empty until then.
        """
        presigned = self.presigned_post(patient_id)
        url = presigned["url"]
        if not re.match(r"https://", url, re.IGNORECASE):
            raise ValueError("Presigned upload URL is not https.")
        fields = dict(presigned.get("fields") or {})
        with httpx.Client(transport=self._upload_transport, timeout=self._http.timeout, follow_redirects=False) as s3:
            res = s3.post(
                url,
                data=fields,
                files={"file": (filename, data, content_type or "application/octet-stream")},
            )
        if not res.is_success:
            raise RuntimeError(f"Upload to storage failed: {res.status_code}")
        key_match = re.search(r"<Key>([^<]+)</Key>", res.text)
        location_match = re.search(r"<Location>([^<]+)</Location>", res.text)
        key = key_match.group(1) if key_match else fields.get("key")
        upload_url = location_match.group(1) if location_match else f"{url.rstrip('/')}/{key}"
        return self.create({"patient_id": patient_id, "upload_url": upload_url, "description": description})


class MedicalAlerts(Deletable[MedicalAlert]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/medical_alerts")

    def for_patient(self, patient_id: Id, **opts: Any) -> list[MedicalAlert]:
        return self._by("patient_id", patient_id, **opts)


class PatientCases(Archivable[Loose]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/patient_cases")

    def active(self, *, max: int | None = None, **opts: Any) -> list[Loose]:
        return self._http.all("/patient_cases/active", max=max, **opts)


class Communications(Archivable[Communication]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/communications")

    def create_memo(self, body: dict[str, Any]) -> Communication:
        """Record a memo (a note of a call, SMS or email). This sends nothing to the patient.

        body: patient_id and content, and optionally type_code (1 SMS, 2 Email,
        3 Phone call, 4 Other), direction_code (1 Sent, 2 Received), from, to
        and confidential.
        """
        return self.create({"category_code": 12, "type_code": 4, **body})


class TreatmentNotes(Unarchivable[TreatmentNote]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/treatment_notes")

    def for_patient(self, patient_id: Id, **opts: Any) -> list[TreatmentNote]:
        return self._by("patient_id", patient_id, **opts)


class PatientForms(Archivable[Loose]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/patient_forms")

    def signature(self, patient_form_id: Id, signature_id: Id) -> Loose:
        return self._http.get(f"/patient_forms/{path_id(patient_form_id)}/signatures/{path_id(signature_id)}")


class Practitioners(ReadOnly[Practitioner]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/practitioners")

    def inactive(self, **opts: Any) -> list[Practitioner]:
        return self._http.all("/practitioners/inactive", **opts)

    def at_business(self, business_id: Id, **opts: Any) -> list[Practitioner]:
        return self._http.all(f"/businesses/{path_id(business_id)}/practitioners", **opts)

    def offering(self, appointment_type_id: Id, **opts: Any) -> list[Practitioner]:
        return self._http.all(f"/appointment_types/{path_id(appointment_type_id)}/practitioners", **opts)


class Users(ReadOnly[User]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/users")

    def me(self) -> User:
        """The user who owns the API key: a cheap way to check the key and shard."""
        return self._http.get("/user")


class DailyAvailabilities(ReadOnly[DailyAvailability]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/daily_availabilities")

    def for_practitioner(self, practitioner_id: Id, **opts: Any) -> list[DailyAvailability]:
        return self._by("practitioner_id", practitioner_id, **opts)


class Invoices(ReadOnly[Invoice]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/invoices")

    def for_patient(self, patient_id: Id, **opts: Any) -> list[Invoice]:
        return self._by("patient_id", patient_id, **opts)

    def items(self, invoice_id: Id, **opts: Any) -> list[InvoiceItem]:
        filters = [*(opts.pop("filters", None) or []), q.eq("invoice_id", path_id(invoice_id))]
        return self._http.all("/invoice_items", filters=filters, **opts)


class StockAdjustments(ReadOnly[Loose]):
    def __init__(self, http: HttpClient) -> None:
        super().__init__(http, "/stock_adjustments")

    def create(self, body: dict[str, Any]) -> Loose:
        """Append-only.

        body: product_id, quantity, adjustment_type and optionally notes. A
        positive quantity takes "Stock Purchase", "Returned" or "Other". A
        negative one takes "Damaged", "Out of Date", "Item Sold", "Other" or
        "Correction".
        """
        return self._http.post(self.path, body)


class Settings:
    def __init__(self, http: HttpClient) -> None:
        self._http = http

    def get(self) -> Loose:
        """Needs a role that can view settings."""
        return self._http.get("/settings")

    def public(self) -> Loose:
        return self._http.get("/settings/public")


def build_resources(http: HttpClient, upload_transport: httpx.BaseTransport | None = None) -> dict[str, Any]:
    """All 42 resources, keyed by their snake_case attribute name on Cliniko."""
    return {
        "individual_appointments": IndividualAppointments(http),
        "group_appointments": GroupAppointments(http),
        "attendees": Attendees(http),
        "bookings": ReadOnly[Booking](http, "/bookings"),
        "unavailable_blocks": UnavailableBlocks(http),
        "unavailable_block_types": Archivable[Loose](http, "/unavailable_block_types"),
        "availability_blocks": AvailabilityBlocks(http),
        "daily_availabilities": DailyAvailabilities(http),
        "appointment_types": AppointmentTypes(http),
        "appointment_type_billable_items": Deletable[Loose](http, "/appointment_type_billable_items"),
        "appointment_type_products": Deletable[Loose](http, "/appointment_type_products"),
        "services": ListOnly[Loose](http, "/services"),
        "patients": Patients(http),
        "patient_attachments": PatientAttachments(http, upload_transport),
        "medical_alerts": MedicalAlerts(http),
        "patient_cases": PatientCases(http),
        "relationships": Archivable[Loose](http, "/relationships"),
        "recalls": Archivable[Loose](http, "/recalls"),
        "recall_types": Archivable[Loose](http, "/recall_types"),
        "referral_sources": ListOnly[Loose](http, "/referral_sources"),
        "referral_source_types": ReadOnly[Loose](http, "/referral_source_types"),
        "contacts": Archivable[Contact](http, "/contacts"),
        "communications": Communications(http),
        "treatment_notes": TreatmentNotes(http),
        "treatment_note_templates": Archivable[Loose](http, "/treatment_note_templates"),
        "body_charts": ReadOnly[Loose](http, "/body_charts"),
        "patient_forms": PatientForms(http),
        "patient_form_templates": Archivable[Loose](http, "/patient_form_templates"),
        "practitioners": Practitioners(http),
        "practitioner_reference_numbers": Deletable[Loose](http, "/practitioner_reference_numbers"),
        "users": Users(http),
        "businesses": Unarchivable[Business](http, "/businesses"),
        "settings": Settings(http),
        "billable_items": Archivable[Loose](http, "/billable_items"),
        "concession_types": Writable[Loose](http, "/concession_types"),
        "concession_prices": Writable[Loose](http, "/concession_prices"),
        "taxes": Deletable[Loose](http, "/taxes"),
        "invoices": Invoices(http),
        "invoice_items": ReadOnly[InvoiceItem](http, "/invoice_items"),
        "products": Archivable[Product](http, "/products"),
        "product_suppliers": Deletable[Loose](http, "/product_suppliers"),
        "stock_adjustments": StockAdjustments(http),
    }
