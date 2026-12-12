"""Redaction, short views and name lookups used by the CLI and the MCP server."""

from __future__ import annotations

import re
from typing import Any

from .client import id_from_link
from .types import CancellationReason

#: Personal contact and identity details: hidden by default in the CLI and MCP server.
CONTACT = frozenset(
    {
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
    }
)
_CONTACT_RE = re.compile(r"phone|mobile|^accepted_.*_marketing$", re.IGNORECASE)

#: Health information: hidden unless clinical access is turned on.
CLINICAL = frozenset({"notes", "appointment_notes", "content", "cancellation_note", "medical_alerts", "body_chart"})


def redact(value: Any, *, contact: bool = False, clinical: bool = False) -> Any:
    """Remove contact and clinical fields from any record or list, at any depth. Phone lists go as a whole."""
    if isinstance(value, list):
        return [redact(v, contact=contact, clinical=clinical) for v in value]
    if not isinstance(value, dict):
        return value
    out: dict[str, Any] = {}
    for k, v in value.items():
        if not contact and (k in CONTACT or _CONTACT_RE.search(k)):
            continue
        if not clinical and k in CLINICAL:
            continue
        out[k] = redact(v, contact=contact, clinical=clinical)
    return out


def _first(*values: Any) -> Any:
    """The first value that is not None (a null-coalescing chain)."""
    for v in values:
        if v is not None:
            return v
    return None


def slim_patient(p: dict[str, Any]) -> dict[str, Any]:
    """A short patient view for lists."""
    given = p.get("preferred_first_name") or p.get("first_name")
    name = " ".join(x for x in (given, p.get("last_name")) if x) or p.get("label")
    return {
        "id": p.get("id"),
        "name": name,
        "first_name": p.get("first_name"),
        "last_name": p.get("last_name"),
        "date_of_birth": p.get("date_of_birth"),
        "email": p.get("email"),
        "patient_phone_numbers": p.get("patient_phone_numbers"),
        "archived_at": p.get("archived_at"),
        "updated_at": p.get("updated_at"),
    }


def slim_appointment(a: dict[str, Any]) -> dict[str, Any]:
    """A short appointment view with ids instead of links."""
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
        "cancelled_at": a.get("cancelled_at"),
        "cancellation_reason": _first(a.get("cancellation_reason_description"), a.get("cancellation_reason")),
        "notes": a.get("notes"),
        "telehealth_url": a.get("telehealth_url"),
    }


_REASONS = {
    "feeling-better": CancellationReason.FeelingBetter,
    "better": CancellationReason.FeelingBetter,
    "condition-worse": CancellationReason.ConditionWorse,
    "worse": CancellationReason.ConditionWorse,
    "sick": CancellationReason.Sick,
    "away": CancellationReason.Away,
    "other": CancellationReason.Other,
    "work": CancellationReason.Work,
}
_CODES = frozenset(_REASONS.values())
_DIGITS = re.compile(r"[0-9]+", re.ASCII)


def reason_code(v: str | int) -> int:
    """ "sick", "Away", "40" -> the code Cliniko wants."""
    if (isinstance(v, int) and not isinstance(v, bool)) or _DIGITS.fullmatch(str(v)):
        n = int(v)
        if n in _CODES:
            return n
    code = _REASONS.get(re.sub(r"[\s_]+", "-", str(v).strip().lower()))
    if code is None:
        raise ValueError(f'Unknown cancellation reason "{v}". Use one of: {", ".join(_REASONS)}.')
    return code


def is_id(v: str) -> bool:
    return bool(_DIGITS.fullmatch(v.strip()))
