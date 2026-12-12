"""Answers to everyday front-desk questions, in as few calls as Cliniko allows."""

from __future__ import annotations

import math
from collections.abc import Sequence
from datetime import date, datetime, time, timedelta, timezone
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from .client import Id, id_from_link
from .filters import q, since_to_date
from .types import InvoiceStatus

if TYPE_CHECKING:
    from . import Cliniko

# Keys in the answer of changed_since are the TypeScript names, so both editions return the same data.
_KINDS = {
    "patients": "patients",
    "individual_appointments": "individualAppointments",
    "invoices": "invoices",
    "treatment_notes": "treatmentNotes",
}


def _first(*values: Any) -> Any:
    for v in values:
        if v is not None:
            return v
    return None


def _row(a: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": a.get("id"),
        "starts_at": a.get("starts_at"),
        "ends_at": a.get("ends_at"),
        "patient_name": a.get("patient_name"),
        "patient_id": id_from_link(a.get("patient")),
        "practitioner_id": id_from_link(a.get("practitioner")),
        "appointment_type_id": id_from_link(a.get("appointment_type")),
        "business_id": id_from_link(a.get("business")),
        "arrived": a.get("patient_arrived"),
        "did_not_arrive": a.get("did_not_arrive"),
    }


def day_bounds(day: str, time_zone: str | None = None) -> tuple[datetime, datetime]:
    """Start and end of a calendar day (UTC instants) in a time zone."""
    d = date.fromisoformat(day)
    if not time_zone:
        start = datetime.combine(d, time.min, tzinfo=timezone.utc)
        return start, start + timedelta(days=1)
    zone = ZoneInfo(time_zone)

    def midnight(x: date) -> datetime:
        return datetime.combine(x, time.min, tzinfo=zone).astimezone(timezone.utc)

    return midnight(d), midnight(d + timedelta(days=1))


class Reports:
    def __init__(self, client: Cliniko) -> None:
        self._c = client

    def day_schedule(
        self,
        day: str,
        *,
        practitioner_id: Id | None = None,
        business_id: Id | None = None,
        time_zone: str | None = None,
    ) -> list[dict[str, Any]]:
        """One day's appointments, in order, with patient names (no extra call per patient)."""
        start, end = day_bounds(day, time_zone)
        filters = [q.gte("starts_at", start), q.lt("starts_at", end)]
        if practitioner_id:
            filters.append(q.eq("practitioner_id", practitioner_id))
        if business_id:
            filters.append(q.eq("business_id", business_id))
        appts = self._c.individual_appointments.all(filters=filters, sort="starts_at")
        return [_row(a) for a in appts]

    def no_shows(
        self, since: str | date | datetime = "30d", until: str | date | datetime | None = None
    ) -> list[dict[str, Any]]:
        """Appointments marked "did not arrive" since a time ("30d", "2026-12-01")."""
        end = since_to_date(until) if until is not None else datetime.now(timezone.utc)
        appts = self._c.individual_appointments.all(
            filters=[*q.between("starts_at", since_to_date(since), end), q.eq("did_not_arrive", True)],
            sort="starts_at",
        )
        return [_row(a) for a in appts]

    def cancellations(self, since: str | date | datetime = "30d") -> dict[str, Any]:
        """Cancellations since a time, with counts by reason."""
        appts = self._c.individual_appointments.all(
            filters=[q.gte("cancelled_at", since_to_date(since))],
            include_cancelled=True,
            sort="cancelled_at:desc",
        )
        by_reason: dict[str, int] = {}
        for a in appts:
            k = a.get("cancellation_reason_description")
            if k is None:
                k = str(_first(a.get("cancellation_reason"), "unknown"))
            by_reason[k] = by_reason.get(k, 0) + 1
        return {
            "total": len(appts),
            "byReason": by_reason,
            "items": [
                {
                    **_row(a),
                    "cancelled_at": a.get("cancelled_at"),
                    "reason": _first(a.get("cancellation_reason_description"), a.get("cancellation_reason")),
                }
                for a in appts
            ],
        }

    def unpaid_invoices(self, *, older_than_days: float | None = None) -> dict[str, Any]:
        """Open invoices, oldest first, with the total still open (sum of decimal strings, in cents)."""
        filters = [q.eq("status", InvoiceStatus.Open)]
        if older_than_days:
            cutoff = datetime.now(timezone.utc) - timedelta(days=older_than_days)
            filters.append(q.lte("issue_date", cutoff.date().isoformat()))
        invoices = self._c.invoices.all(filters=filters, sort="issue_date")
        cents = sum(_to_cents(i.get("total_amount")) for i in invoices)
        return {
            "count": len(invoices),
            "total": f"{cents / 100:.2f}",
            "items": [
                {
                    "id": i.get("id"),
                    "number": i.get("number"),
                    "issue_date": i.get("issue_date"),
                    "total_amount": i.get("total_amount"),
                    "patient_id": id_from_link(i.get("patient")),
                }
                for i in invoices
            ],
        }

    def first_available(
        self,
        business_id: Id,
        appointment_type_id: Id,
        *,
        from_date: str,
        to_date: str,
        time_zone: str | None = None,
    ) -> dict[str, Any] | None:
        """The soonest bookable time for an appointment type at a business, across every practitioner who offers it.

        Checks practitioners one by one. Returns None when nothing is open.
        """
        at_business = self._c.practitioners.at_business(business_id)
        offering = self._c.practitioners.offering(appointment_type_id)
        ok = {p.get("id") for p in offering}
        best: dict[str, Any] | None = None
        for p in at_business:
            if p.get("id") not in ok or p.get("active") is False:
                continue
            t = self._c.availability.next(
                business_id, p["id"], appointment_type_id, from_date=from_date, to_date=to_date, time_zone=time_zone
            )
            if t and (best is None or t < best["appointment_start"]):
                best = {
                    "practitioner_id": p["id"],
                    "practitioner": _first(p.get("display_name"), p.get("label")),
                    "appointment_start": t,
                }
        return best

    def changed_since(
        self,
        since: str | date | datetime,
        kinds: Sequence[str] = ("patients", "individual_appointments", "invoices"),
    ) -> dict[str, int]:
        """What changed since a time, per resource. Cliniko has no webhooks, so poll this."""
        when = since_to_date(since)
        out: dict[str, int] = {}
        for k in kinds:
            if k not in _KINDS:
                raise ValueError(f"Unknown kind {k!r}. Use one of: {', '.join(_KINDS)}.")
            out[_KINDS[k]] = getattr(self._c, k).count(filters=[q.updated_since(when)], include_archived=True)
        return out


def _to_cents(amount: Any) -> int:
    try:
        return math.floor(float(amount if amount is not None else "0") * 100 + 0.5)
    except (TypeError, ValueError):
        return 0
