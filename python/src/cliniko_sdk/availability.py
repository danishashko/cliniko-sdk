"""Open appointment times, with Cliniko's 7-day window rule handled."""

from __future__ import annotations

import re
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone
from typing import Any, TypeVar
from zoneinfo import ZoneInfo

from .client import HttpClient, Id, path_id
from .errors import ClinikoError

T = TypeVar("T")


def _explain_booking_404(call: Callable[[], T]) -> T:
    """Keep the 404 status but say what it usually means.

    Seen live: Cliniko answers available_times and next_available_time with a
    bare 404 (not an empty list) when online bookings are off for the account
    or the business, practitioner or appointment type is not shown in online
    bookings.
    """
    try:
        return call()
    except ClinikoError as e:
        if e.status != 404:
            raise
        raise ClinikoError(
            status=404,
            method=e.method,
            path=e.path,
            body=e.body,
            message=(
                "404: Cliniko has no available times here. This usually means online bookings are off for the account "
                "(Settings > Online bookings) or the business, practitioner or appointment type is not shown in online "
                "bookings. If those are on, check the ids."
            ),
        ) from e


def today_in(time_zone: str | None = None, now: datetime | None = None) -> str:
    """YYYY-MM-DD for "today" in a time zone (IANA), or in UTC if none is given."""
    moment = now if now is not None else datetime.now(timezone.utc)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    zone = ZoneInfo(time_zone) if time_zone else timezone.utc
    return moment.astimezone(zone).date().isoformat()


_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", re.ASCII)


def _add_days(day: str, n: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def windows(from_date: str, to_date: str, today: str, max_days: int = 7) -> list[dict[str, str]]:
    """Split a date range into windows Cliniko will answer.

    Cliniko only answers windows of up to 7 days that do not start in the past
    (in the account's time zone). This splits any range into such windows and
    moves a past start up to today. An empty list means the range is all past.
    """
    if not _DATE.fullmatch(from_date) or not _DATE.fullmatch(to_date):
        raise ValueError("from and to must be dates like 2026-12-14.")
    if to_date < from_date:
        raise ValueError("to is before from.")
    start = max(from_date, today)
    out: list[dict[str, str]] = []
    while start <= to_date:
        last = _add_days(start, max_days - 1)
        end = min(to_date, last)
        out.append({"from": start, "to": end})
        start = _add_days(end, 1)
    return out


class Availability:
    def __init__(self, http: HttpClient) -> None:
        self._http = http
        self._zones: dict[str, str | None] = {}

    def _zone_for(self, business_id: Id, given: str | None = None) -> str | None:
        """The given zone, or the business's own time zone (one extra call, cached)."""
        if given:
            return given
        key = path_id(business_id)
        if key not in self._zones:
            b = self._http.get(f"/businesses/{key}")
            self._zones[key] = (b.get("time_zone_identifier") if isinstance(b, dict) else None) or None
        return self._zones[key]

    def _base(self, business_id: Id, practitioner_id: Id, appointment_type_id: Id) -> str:
        return (
            f"/businesses/{path_id(business_id)}/practitioners/{path_id(practitioner_id)}"
            f"/appointment_types/{path_id(appointment_type_id)}"
        )

    def times(
        self,
        business_id: Id,
        practitioner_id: Id,
        appointment_type_id: Id,
        *,
        from_date: str,
        to_date: str,
        time_zone: str | None = None,
        max: int | None = None,
    ) -> list[str]:
        """Bookable start times (UTC) for any range.

        Long ranges become several 7-day calls. Honours online-booking settings.
        """
        today = today_in(self._zone_for(business_id, time_zone))
        out: list[str] = []
        for w in windows(from_date, to_date, today):
            rows: list[dict[str, Any]] = _explain_booking_404(
                lambda w=w: self._http.all(
                    f"{self._base(business_id, practitioner_id, appointment_type_id)}/available_times",
                    max=None if max is None else max - len(out),
                    extra={"from": w["from"], "to": w["to"]},
                )
            )
            out.extend(r["appointment_start"] for r in rows)
            if max is not None and len(out) >= max:
                return out[:max]
        return out

    def next(
        self,
        business_id: Id,
        practitioner_id: Id,
        appointment_type_id: Id,
        *,
        from_date: str,
        to_date: str,
        time_zone: str | None = None,
    ) -> str | None:
        """The first bookable start time in the range, or None. Checks one 7-day window at a time."""
        today = today_in(self._zone_for(business_id, time_zone))
        for w in windows(from_date, to_date, today):
            r = _explain_booking_404(
                lambda w=w: self._http.get(
                    f"{self._base(business_id, practitioner_id, appointment_type_id)}/next_available_time",
                    f"from={w['from']}&to={w['to']}",
                )
            )
            if isinstance(r, dict) and r.get("appointment_start"):
                return r["appointment_start"]
        return None
