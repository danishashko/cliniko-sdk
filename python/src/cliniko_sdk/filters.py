"""Filter and query building.

Cliniko filters are repeated q[] parameters shaped "field:<op><value>", for
example q[]=starts_at:>2026-12-01T00:00:00Z. Several q[] are combined with
AND. These helpers build them so callers never hand-format strings.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Sequence
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

Scalar = str | int | float | bool | date | datetime

MAX_PER_PAGE = 100


def _utc(d: datetime) -> datetime:
    """A naive datetime is read as UTC."""
    return d.replace(tzinfo=timezone.utc) if d.tzinfo is None else d.astimezone(timezone.utc)


def fmt(v: Scalar) -> str:
    """Datetimes become UTC "Z" timestamps, as Cliniko requires; plain dates stay dates."""
    if isinstance(v, datetime):
        u = _utc(v)
        stamp = u.isoformat(timespec="seconds" if u.microsecond == 0 else "milliseconds")
        return stamp.replace("+00:00", "Z")
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


_FIELD = re.compile(r"[a-z_]+")


def _make(field: str, op: str, v: Scalar | Sequence[Scalar] | None = None) -> str:
    if not _FIELD.fullmatch(field):
        raise ValueError(f"Bad filter field: {field}")
    if v is None:
        value = ""
    elif isinstance(v, (list, tuple)):
        value = ",".join(fmt(x) for x in v)
    else:
        value = fmt(v)  # type: ignore[arg-type]
    return f"{field}:{op}{value}"


class _Filters:
    """The q object: one method per Cliniko operator."""

    def eq(self, field: str, v: Scalar | Sequence[Scalar]) -> str:
        """Equals. A list means "any of" for numeric and id fields: practitioner_id:=1,2,3."""
        return _make(field, "=", v)

    def ne(self, field: str, v: Scalar) -> str:
        return _make(field, "!=", v)

    def gt(self, field: str, v: Scalar) -> str:
        return _make(field, ">", v)

    def gte(self, field: str, v: Scalar) -> str:
        return _make(field, ">=", v)

    def lt(self, field: str, v: Scalar) -> str:
        return _make(field, "<", v)

    def lte(self, field: str, v: Scalar) -> str:
        return _make(field, "<=", v)

    def contains(self, field: str, v: Scalar) -> str:
        """String or array contains."""
        return _make(field, "~", v)

    def like(self, field: str, pattern: str) -> str:
        """String wildcard match with % (for example "Sm%th")."""
        return _make(field, "~~", pattern)

    def present(self, field: str) -> str:
        """Field is set (not null)."""
        return _make(field, "?")

    def missing(self, field: str) -> str:
        """Field is null."""
        return _make(field, "!?")

    def any(self, field: str) -> str:
        """Any value, including null: the way to include archived or cancelled records."""
        return _make(field, "*")

    def between(self, field: str, from_value: Scalar, to_value: Scalar) -> list[str]:
        """Between two values, inclusive. Returns two filters."""
        return [_make(field, ">=", from_value), _make(field, "<=", to_value)]

    def updated_since(self, v: Scalar) -> str:
        """Changed after a time: for incremental sync (Cliniko has no webhooks)."""
        return _make("updated_at", ">", v)


q = _Filters()

_RELATIVE = re.compile(r"([0-9]+)\s*([dhm])", re.IGNORECASE | re.ASCII)
_DATE_ONLY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", re.ASCII)
_UNITS = {"d": timedelta(days=1), "h": timedelta(hours=1), "m": timedelta(minutes=1)}


def parse_iso(text: str) -> datetime:
    """Parse an ISO 8601 string as an aware UTC datetime. Python 3.10 rejects a trailing Z, so it is swapped."""
    s = text.strip()
    if s[-1:] in ("Z", "z"):
        s = s[:-1] + "+00:00"
    return _utc(datetime.fromisoformat(s))


def since_to_date(v: str | date | datetime, now: datetime | None = None) -> datetime:
    """Turn "7d", "12h", "30m" or a date into an aware UTC datetime."""
    if isinstance(v, datetime):
        return _utc(v)
    if isinstance(v, date):
        return datetime(v.year, v.month, v.day, tzinfo=timezone.utc)
    current = _utc(now) if now is not None else datetime.now(timezone.utc)
    m = _RELATIVE.fullmatch(v.strip())
    if m:
        return current - int(m.group(1)) * _UNITS[m.group(2).lower()]
    try:
        return parse_iso(f"{v}T00:00:00Z" if _DATE_ONLY.fullmatch(v) else v)
    except ValueError:
        raise ValueError(f"Not a date or a relative time like 7d: {v}") from None


def to_date_string(d: date | datetime) -> str:
    """YYYY-MM-DD in UTC."""
    if isinstance(d, datetime):
        return _utc(d).date().isoformat()
    return d.isoformat()


def clamp_per_page(n: float) -> int:
    if isinstance(n, float) and not math.isfinite(n):
        return 50
    return min(max(math.floor(n), 1), MAX_PER_PAGE)


def _text(v: Any) -> str:
    return fmt(v) if isinstance(v, (bool, float, date)) else str(v)


def _enc(s: str) -> str:
    """Same escaping as JavaScript encodeURIComponent."""
    return quote(s, safe="!~*'()")


def build_query(
    *,
    filters: Iterable[Any] | None = None,
    include_archived: bool = False,
    include_cancelled: bool = False,
    sort: str | Sequence[str] | None = None,
    per_page: int | None = None,
    page: int | None = None,
    extra: dict[str, Any] | None = None,
) -> str:
    """Build the query string, in a stable order, with q[] repeated.

    filters takes strings from q.*, lists of them (q.between), or raw
    "field:opvalue" strings. None, False and empty entries are skipped.
    """
    flat: list[str] = []
    for f in filters or []:
        for item in f if isinstance(f, (list, tuple)) else [f]:
            if isinstance(item, str) and item:
                flat.append(item)
    if include_archived and not any(f.startswith("archived_at:") for f in flat):
        flat.append("archived_at:*")
    if include_cancelled and not any(f.startswith("cancelled_at:") for f in flat):
        flat.append("cancelled_at:*")
    parts = [f"q%5B%5D={_enc(f)}" for f in flat]
    if sort:
        parts.append(f"sort={_enc(sort if isinstance(sort, str) else ','.join(sort))}")
    if page is not None:
        parts.append(f"page={max(1, math.floor(page))}")
    if per_page is not None:
        parts.append(f"per_page={clamp_per_page(per_page)}")
    for k, v in (extra or {}).items():
        if v is not None:
            parts.append(f"{_enc(k)}={_enc(_text(v))}")
    return "&".join(parts)
