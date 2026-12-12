"""Read-only live check against your own Cliniko account (the free 30-day trial works).

Needs CLINIKO_API_KEY (My info > Manage API keys) and CLINIKO_USER_AGENT, for example
  CLINIKO_USER_AGENT="Cliniko kit smoke test (you@example.com)"
Every call below is a GET: it creates nothing and changes nothing. It prints counts
and ids only, no patient names or contact details. About 15 to 25 calls.

Run from the python folder: uv run python scripts/smoke.py
"""

from __future__ import annotations

import sys
from collections.abc import Callable
from datetime import date, datetime, timedelta, timezone
from typing import Any

from cliniko_sdk import Cliniko, ClinikoError, q, today_in

try:
    c = Cliniko(max_retries=2)
except ValueError as err:
    sys.stderr.write(f"{err}\n")
    sys.exit(1)

ctx: dict[str, Any] = {}


def check_me() -> str:
    u = c.me()
    return f"user {u.get('id')} ({u.get('role') or 'role ?'}) on shard {c.http.shard}"


def check_ids_are_strings() -> str:
    u = c.me()
    if not isinstance(u.get("id"), str):
        raise RuntimeError(f"id came back as {type(u.get('id')).__name__}")
    return f"id is a {len(u['id'])}-digit string"


def check_businesses() -> str:
    b = c.businesses.all()
    ctx["business"] = b[0] if b else None
    zone = b[0].get("time_zone_identifier") if b else None
    return f"{len(b)}; first uses {zone or '?'}"


def check_practitioners() -> str:
    p = c.practitioners.all()
    ctx["practitioners"] = p
    return f"{len(p)} active"


def check_appointment_types() -> str:
    t = c.appointment_types.all()
    ctx["types"] = t
    return f"{len(t)}"


def check_patient_count() -> str:
    return f"{c.patients.count()} patients"


def check_pagination() -> str:
    p1 = c.patients.list(per_page=2)
    if not p1.next:
        return f"only {len(p1.items)} patients, no second page"
    p2 = c.http.get(p1.next)
    rows = next((v for v in p2.values() if isinstance(v, list)), [])
    return f"page 2 has {len(rows)} patients"


def check_filter() -> str:
    since = datetime.now(timezone.utc) - timedelta(days=30)
    return f"{c.patients.count(filters=[q.updated_since(since)])} patients"


def check_archived() -> str:
    return f"{c.patients.count(include_archived=True)} patients including archived"


def check_schedule() -> str:
    tz = (ctx.get("business") or {}).get("time_zone_identifier")
    return f"{len(c.reports.day_schedule(today_in(tz), time_zone=tz))} appointments"


def check_cancellations() -> str:
    r = c.reports.cancellations("30d")
    return f"{r['total']}; reasons: {r['byReason']}"


def check_unpaid() -> str:
    r = c.reports.unpaid_invoices()
    return f"{r['count']}, total {r['total']}"


def check_available() -> str:
    b = ctx.get("business")
    t = (ctx.get("types") or [None])[0]
    if not b or not t or not ctx.get("practitioners"):
        return "skipped: needs a business, a practitioner and an appointment type"
    if b.get("show_in_online_bookings") is False:
        return "skipped: this business is not shown in online bookings, so Cliniko answers 404"
    offering = c.practitioners.offering(t["id"])
    if not offering:
        return "skipped: no practitioner offers the first appointment type"
    start = today_in(b.get("time_zone_identifier"))
    end = (date.fromisoformat(start) + timedelta(days=9)).isoformat()
    times = c.availability.times(b["id"], offering[0]["id"], t["id"], from_date=start, to_date=end)
    return f"{len(times)} open times (online booking settings apply; 0 can be normal)"


def check_settings() -> str:
    try:
        s = c.settings.get()
        return f"read {len(s)} top-level keys"
    except ClinikoError as e:
        if e.status == 403:
            return "403 as expected for a non-admin key"
        raise


CHECKS: list[tuple[str, Callable[[], str]]] = [
    ("key, region and User-Agent (GET /user)", check_me),
    ("64-bit ids kept as strings", check_ids_are_strings),
    ("businesses and time zone", check_businesses),
    ("practitioners", check_practitioners),
    ("appointment types", check_appointment_types),
    ("patient count (per_page=1, total_entries)", check_patient_count),
    ("pagination by links.next (per_page=2, 2 pages)", check_pagination),
    ("filter with q[] (updated in the last 30 days)", check_filter),
    ("archived records reachable (archived_at:*)", check_archived),
    ("today's schedule in clinic time", check_schedule),
    ("cancellations, last 30 days", check_cancellations),
    ("unpaid invoices", check_unpaid),
    ("available times, next 10 days (two 7-day windows)", check_available),
    ("settings (needs an administrator key)", check_settings),
]

failed = 0
for name, fn in CHECKS:
    try:
        print(f"ok   {name}: {fn()}")
    except Exception as err:
        failed += 1
        print(f"FAIL {name}: {err}")

print(f"\n{c.request_count} requests made.")
print(f"{failed} check(s) failed." if failed else "All read-only checks passed. Nothing was changed in Cliniko.")
sys.exit(1 if failed else 0)
