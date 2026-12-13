"""cliniko-sdk: an unofficial Python SDK for the Cliniko practice management API.

    from cliniko_sdk import Cliniko

    with Cliniko(api_key="...-au2", app_name="My app", contact_email="me@example.com") as cliniko:
        for p in cliniko.patients.iterate(max=10):
            print(p["first_name"])

Not affiliated with or endorsed by Cliniko.
"""

from __future__ import annotations

from collections.abc import Callable
from importlib.metadata import PackageNotFoundError, version
from types import TracebackType
from typing import Any

import httpx

from .auth import basic_auth, build_user_agent, is_valid_user_agent, parse_api_key
from .availability import Availability, today_in, windows
from .client import HttpClient, Id, Page, id_from_link, link_url, path_id, to_page
from .errors import ClinikoError, format_error, message_from
from .filters import MAX_PER_PAGE, build_query, clamp_per_page, fmt, parse_iso, q, since_to_date, to_date_string
from .jsonutil import parse_json
from .reports import Reports, day_bounds
from .resolve import is_id, reason_code, redact, slim_appointment, slim_patient
from .resources import (
    AppointmentTypes,
    Archivable,
    Attendees,
    AvailabilityBlocks,
    Communications,
    DailyAvailabilities,
    Deletable,
    GroupAppointments,
    IndividualAppointments,
    Invoices,
    ListOnly,
    MedicalAlerts,
    PatientAttachments,
    PatientCases,
    PatientForms,
    Patients,
    Practitioners,
    ReadOnly,
    Settings,
    StockAdjustments,
    TreatmentNotes,
    Unarchivable,
    UnavailableBlocks,
    Users,
    Writable,
    build_resources,
)
from .types import (
    CancellationReason,
    InvoiceStatus,
    TreatmentNoteStatus,
    is_group_appointment,
    is_individual_appointment,
    is_unavailable_block,
)

try:
    __version__ = version("cliniko-sdk")
except PackageNotFoundError:  # running from a source tree that was never installed
    __version__ = "0.0.0"


class Cliniko:
    """Cliniko API client (unofficial).

    Every resource is an attribute: patients, individual_appointments,
    invoices and so on. All 42 are listed in docs/api-reference.md of the repo.
    """

    http: HttpClient
    availability: Availability
    reports: Reports

    individual_appointments: IndividualAppointments
    group_appointments: GroupAppointments
    attendees: Attendees
    bookings: ReadOnly
    unavailable_blocks: UnavailableBlocks
    unavailable_block_types: Archivable
    availability_blocks: AvailabilityBlocks
    daily_availabilities: DailyAvailabilities
    appointment_types: AppointmentTypes
    appointment_type_billable_items: Deletable
    appointment_type_products: Deletable
    services: ListOnly
    patients: Patients
    patient_attachments: PatientAttachments
    medical_alerts: MedicalAlerts
    patient_cases: PatientCases
    relationships: Archivable
    recalls: Archivable
    recall_types: Archivable
    referral_sources: ListOnly
    referral_source_types: ReadOnly
    contacts: Archivable
    communications: Communications
    treatment_notes: TreatmentNotes
    treatment_note_templates: Archivable
    body_charts: ReadOnly
    patient_forms: PatientForms
    patient_form_templates: Archivable
    practitioners: Practitioners
    practitioner_reference_numbers: Deletable
    users: Users
    businesses: Unarchivable
    settings: Settings
    billable_items: Archivable
    concession_types: Writable
    concession_prices: Writable
    taxes: Deletable
    invoices: Invoices
    invoice_items: ReadOnly
    products: Archivable
    product_suppliers: Deletable
    stock_adjustments: StockAdjustments

    def __init__(
        self,
        *,
        api_key: str | None = None,
        user_agent: str | None = None,
        app_name: str | None = None,
        contact_email: str | None = None,
        base_url: str | None = None,
        requests_per_minute: float = 180,
        max_retries: int = 3,
        max_retry_wait: float = 65.0,
        timeout: float = 60.0,
        transport: httpx.BaseTransport | None = None,
        on_retry: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        """Defaults: api_key from CLINIKO_API_KEY and the User-Agent from CLINIKO_USER_AGENT.

        The shard suffix of the key (-au2, -uk1 and so on) picks the host.
        Cliniko allows 200 requests per minute per user, shared by all that
        user's keys, so requests_per_minute defaults to 180 to leave room for
        other apps (0 turns pacing off). max_retries covers 429 and, for GET,
        PATCH and DELETE, 502, 503, 504 and network errors. max_retry_wait is
        the longest wait, in seconds, for a rate limit reset before giving up.
        """
        self.http = HttpClient(
            api_key=api_key,
            user_agent=user_agent,
            app_name=app_name,
            contact_email=contact_email,
            base_url=base_url,
            requests_per_minute=requests_per_minute,
            max_retries=max_retries,
            max_retry_wait=max_retry_wait,
            timeout=timeout,
            transport=transport,
            on_retry=on_retry,
        )
        for name, resource in build_resources(self.http, transport).items():
            setattr(self, name, resource)
        self.availability = Availability(self.http)
        self.reports = Reports(self)

    def me(self) -> Any:
        """The user who owns this key. A cheap call to check the key, shard and User-Agent."""
        return self.users.me()

    @property
    def request_count(self) -> int:
        """Requests sent so far (each retry counts)."""
        return self.http.request_count

    def close(self) -> None:
        self.http.close()

    def __enter__(self) -> "Cliniko":
        return self

    def __exit__(
        self, exc_type: type[BaseException] | None, exc: BaseException | None, tb: TracebackType | None
    ) -> None:
        self.close()


__all__ = [
    "MAX_PER_PAGE",
    "Availability",
    "CancellationReason",
    "Cliniko",
    "ClinikoError",
    "HttpClient",
    "Id",
    "InvoiceStatus",
    "Page",
    "Reports",
    "TreatmentNoteStatus",
    "__version__",
    "basic_auth",
    "build_query",
    "build_user_agent",
    "clamp_per_page",
    "day_bounds",
    "fmt",
    "format_error",
    "id_from_link",
    "is_group_appointment",
    "is_id",
    "is_individual_appointment",
    "is_unavailable_block",
    "is_valid_user_agent",
    "link_url",
    "message_from",
    "parse_api_key",
    "parse_iso",
    "parse_json",
    "path_id",
    "q",
    "reason_code",
    "redact",
    "since_to_date",
    "slim_appointment",
    "slim_patient",
    "to_date_string",
    "to_page",
    "today_in",
    "windows",
]
