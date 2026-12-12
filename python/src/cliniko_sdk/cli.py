"""The cliniko command line: the same commands, flags, output and exit codes as the TypeScript edition."""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta, timezone
from typing import Any, NoReturn

from . import Cliniko, ClinikoError, q, since_to_date, today_in
from .filters import parse_iso
from .resolve import is_id, reason_code, redact, slim_appointment, slim_patient

HELP = """cliniko - command line for the Cliniko practice management API (unofficial)

Auth: set CLINIKO_API_KEY (Cliniko > My info > Manage API keys; the -au1/-uk2 ending picks
your region) and CLINIKO_USER_AGENT as "App name (you@example.com)". Cliniko requires a
real contact email in the User-Agent and may block requests without one.

Read commands (safe, change nothing):
  me                                         The user who owns the key (checks key and region)
  businesses
  practitioners [--business ID] [--type ID] [--inactive]
  appointment-types
  patients search <name> [--limit 20]
  patients get <id> [--archived]
  schedule [--date YYYY-MM-DD] [--practitioner ID] [--business ID] [--tz Area/City]
  appointments get <id>
  available --business ID --practitioner ID --type ID [--from DATE] [--to DATE] [--limit 50]
  first-available --business ID --type ID [--from DATE] [--to DATE]
  no-shows [--since 30d]
  cancellations [--since 30d]
  unpaid [--older-than DAYS]
  invoices list [--patient ID] [--since 30d] [--limit 50]
  changes --since 1d                         How many records changed (Cliniko has no webhooks)

Write commands (each needs --yes, otherwise it only says what it would do):
  book --business ID --practitioner ID --type ID --patient ID --at 2026-12-14T09:00:00Z [--notes "..."] [--force] --yes
  cancel <appointment id> --reason sick|away|work|better|worse|other [--note "..."] [--repeats] --yes
  arrived <appointment id> --yes
  memo <patient id> "<text>" [--kind call|sms|email|other] --yes    Records a note; sends nothing

Options: --json (compact output), --contact (show emails, phones, addresses, dates of birth),
--clinical (show notes), --help
Requests are paced to stay under Cliniko's 200 per minute; the request count goes to stderr.
"""

MEMO_KIND = {"sms": 1, "email": 2, "call": 3, "other": 4}

_FLAGS = ("json", "yes", "contact", "clinical", "archived", "inactive", "force", "repeats")
_VALUES = (
    "limit",
    "since",
    "date",
    "tz",
    "from",
    "to",
    "business",
    "practitioner",
    "type",
    "patient",
    "at",
    "notes",
    "reason",
    "note",
    "kind",
    "older-than",
)


class _Parser(argparse.ArgumentParser):
    """An argparse parser that raises ValueError, so a bad flag exits 1 and never 2 (2 means a gated write)."""

    def error(self, message: str) -> NoReturn:
        raise ValueError(f"{message}. Run cliniko --help.")


def _parser() -> argparse.ArgumentParser:
    p = _Parser(add_help=False, allow_abbrev=False, prog="cliniko")
    p.add_argument("-h", "--help", dest="help", action="store_true")
    for name in _FLAGS:
        p.add_argument(f"--{name}", dest=name, action="store_true")
    for name in _VALUES:
        p.add_argument(f"--{name}", dest=name.replace("-", "_") + ("_" if name == "from" else ""), default=None)
    p.add_argument("positionals", nargs="*")
    return p


def _out(value: Any, compact: bool) -> None:
    text = (
        json.dumps(value, separators=(",", ":"), ensure_ascii=False)
        if compact
        else json.dumps(value, indent=2, ensure_ascii=False)
    )
    sys.stdout.write(text + "\n")


def _need(v: str | None, what: str) -> str:
    if not v:
        raise ValueError(f"Missing {what}. Run cliniko --help.")
    return v


def _id(v: str | None, what: str) -> str:
    s = _need(v, what)
    if not is_id(s):
        raise ValueError(f"{what} must be a Cliniko id (digits only). Got: {s}")
    return s.strip()


def _gate(yes: bool, description: str) -> bool:
    if yes:
        return True
    sys.stderr.write(f"{description}\nNothing was changed. Run again with --yes to do it.\n")
    return False


def _add_days(day: str, n: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def _limit(v: str | None) -> int:
    """Number(v) || 50, at least 1."""
    try:
        n = float(v) if v is not None else 50.0
    except ValueError:
        n = 0.0
    if not math.isfinite(n) or n == 0:
        n = 50.0
    return max(1, int(n))


def _utc_stamp(at: datetime) -> str:
    """UTC ISO time without a zero millisecond part: 2026-12-14T09:00:00Z."""
    stamp = at.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return re.sub(r"\.000Z$", "Z", stamp)


def main(argv: Sequence[str] | None = None, env: Mapping[str, str] | None = None, client: Cliniko | None = None) -> int:
    """Run one command and return the exit code: 0 done, 2 a write that was not confirmed, 1 is raised as an error."""
    source = os.environ if env is None else env
    args, extra = _parser().parse_known_intermixed_args(list(sys.argv[1:] if argv is None else argv))
    unknown = [x for x in extra if x.startswith("-")]
    if unknown:
        raise ValueError(f"Unknown option {unknown[0]}. Run cliniko --help.")
    padded = [*args.positionals, None, None]
    cmd, sub, rest = padded[0], padded[1], args.positionals[2:]
    if args.help or not cmd:
        sys.stdout.write(HELP)
        return 0
    c = client or Cliniko(api_key=source.get("CLINIKO_API_KEY"), user_agent=source.get("CLINIKO_USER_AGENT"))
    compact = args.json
    limit = _limit(args.limit)
    yes = args.yes

    def show(v: Any) -> None:
        _out(redact(v, contact=args.contact, clinical=args.clinical), compact)

    try:
        if cmd == "me":
            show({"shard": c.http.shard, "user": c.me()})
            return 0
        if cmd == "businesses":
            show(c.businesses.all())
            return 0
        if cmd == "practitioners":
            if args.inactive:
                show(c.practitioners.inactive())
            elif args.business:
                show(c.practitioners.at_business(_id(args.business, "--business")))
            elif args.type:
                show(c.practitioners.offering(_id(args.type, "--type")))
            else:
                show(c.practitioners.all())
            return 0
        if cmd == "appointment-types":
            show(c.appointment_types.all())
            return 0
        if cmd == "patients":
            if sub == "search":
                name = " ".join(rest).strip()
                found = c.patients.search(name=_need(name or None, "a name to search for"), max=min(limit, 100))
                show([slim_patient(p) for p in found])
                return 0
            if sub == "get":
                show(c.patients.get(_id(rest[0] if rest else None, "patient id"), include_archived=args.archived))
                return 0
        elif cmd == "schedule":
            day = args.date or today_in(args.tz)
            show(
                c.reports.day_schedule(
                    day, practitioner_id=args.practitioner, business_id=args.business, time_zone=args.tz
                )
            )
            return 0
        elif cmd == "appointments":
            if sub == "get":
                appt = c.individual_appointments.get(
                    _id(rest[0] if rest else None, "appointment id"), include_cancelled=True, include_archived=True
                )
                show(slim_appointment(appt))
                return 0
        elif cmd == "available":
            start = args.from_ or today_in(args.tz)
            times = c.availability.times(
                _id(args.business, "--business"),
                _id(args.practitioner, "--practitioner"),
                _id(args.type, "--type"),
                from_date=start,
                to_date=args.to or _add_days(start, 6),
                time_zone=args.tz,
                max=limit,
            )
            show(times)
            return 0
        elif cmd == "first-available":
            start = args.from_ or today_in(args.tz)
            best = c.reports.first_available(
                _id(args.business, "--business"),
                _id(args.type, "--type"),
                from_date=start,
                to_date=args.to or _add_days(start, 13),
                time_zone=args.tz,
            )
            show(best or "No bookable time in that range (online booking settings apply).")
            return 0
        elif cmd == "no-shows":
            show(c.reports.no_shows(args.since or "30d"))
            return 0
        elif cmd == "cancellations":
            show(c.reports.cancellations(args.since or "30d"))
            return 0
        elif cmd == "unpaid":
            older: float | None = None
            if args.older_than:
                try:
                    older = float(args.older_than)
                except ValueError:
                    older = None
            show(c.reports.unpaid_invoices(older_than_days=older))
            return 0
        elif cmd == "invoices":
            if sub == "list":
                filters: list[str] = []
                if args.patient:
                    filters.append(q.eq("patient_id", _id(args.patient, "--patient")))
                if args.since:
                    filters.append(q.gte("issue_date", since_to_date(args.since).date().isoformat()))
                show(c.invoices.all(filters=filters, sort="issue_date:desc", max=limit))
                return 0
        elif cmd == "changes":
            show(c.reports.changed_since(_need(args.since, "--since")))
            return 0
        elif cmd == "book":
            business_id = _id(args.business, "--business")
            practitioner_id = _id(args.practitioner, "--practitioner")
            type_id = _id(args.type, "--type")
            patient_id = _id(args.patient, "--patient")
            raw_at = _need(args.at, "--at (UTC time, for example 2026-12-14T09:00:00Z)")
            try:
                at = parse_iso(raw_at)
            except ValueError:
                raise ValueError("--at is not a valid time.") from None
            starts_at = _utc_stamp(at)
            if not args.force:
                day = starts_at[:10]
                free = c.availability.times(
                    business_id,
                    practitioner_id,
                    type_id,
                    from_date=_add_days(day, -1),
                    to_date=_add_days(day, 1),
                )
                if not any(parse_iso(t) == at for t in free):
                    sys.stderr.write(
                        f"{starts_at} is not one of the open times Cliniko offers for this practitioner and "
                        "appointment type (online booking rules apply).\n"
                        'Run "cliniko available" to see open times, or pass --force to book it anyway.\n'
                    )
                    return 2
            patient = c.patients.get(patient_id)
            who = " ".join(x for x in (patient.get("first_name"), patient.get("last_name")) if x)
            if not _gate(
                yes,
                f"This would book {who} (patient {patient_id}) at {starts_at} with practitioner {practitioner_id}, "
                f"appointment type {type_id}, business {business_id}.",
            ):
                return 2
            appt = c.individual_appointments.create(
                {
                    "business_id": business_id,
                    "practitioner_id": practitioner_id,
                    "appointment_type_id": type_id,
                    "patient_id": patient_id,
                    "starts_at": starts_at,
                    "notes": args.notes,
                }
            )
            try:
                clash = c.individual_appointments.has_conflicts(appt["id"])
            except Exception:
                clash = False
            show({"booked": slim_appointment(appt), "conflicts": clash})
            return 0
        elif cmd == "cancel":
            appt_id = _id(sub, "appointment id")
            reason = reason_code(_need(args.reason, "--reason"))
            a = c.individual_appointments.get(appt_id)
            who = a.get("patient_name") or "patient"
            desc = (
                f"This would cancel appointment {appt_id} ({who} at {a.get('starts_at')})"
                f"{' and its later repeats' if args.repeats else ''}, reason {args.reason}."
            )
            if not _gate(yes, desc):
                return 2
            cancelled = c.individual_appointments.cancel(
                appt_id, reason=reason, note=args.note, apply_to_repeats=args.repeats
            )
            show(slim_appointment(cancelled))
            return 0
        elif cmd == "arrived":
            appt_id = _id(sub, "appointment id")
            if not _gate(yes, f"This would mark appointment {appt_id} as arrived."):
                return 2
            show(slim_appointment(c.individual_appointments.update(appt_id, {"patient_arrived": True})))
            return 0
        elif cmd == "memo":
            patient_id = _id(sub, "patient id")
            content = _need(" ".join(rest).strip() or None, "memo text")
            kind = args.kind or "other"
            if kind not in MEMO_KIND:
                raise ValueError("--kind must be call, sms, email or other.")
            if not _gate(
                yes,
                f"This would add a {kind} memo to patient {patient_id}'s communications "
                "(nothing is sent to the patient).",
            ):
                return 2
            show(
                c.communications.create_memo(
                    {"patient_id": patient_id, "content": content, "type_code": MEMO_KIND[kind]}
                )
            )
            return 0
        raise ValueError(f"Unknown command: {' '.join(x for x in (cmd, sub) if x)}. Run cliniko --help.")
    finally:
        n = c.request_count
        sys.stderr.write(f"({n} Cliniko request{'' if n == 1 else 's'})\n")


def format_error(err: BaseException) -> str:
    """The one-line text for an error, the same as the TypeScript edition."""
    if isinstance(err, ClinikoError):
        return f"Cliniko API error on {err.method} {err.path}: {err}"
    return str(err)


def run(argv: Sequence[str] | None = None) -> int:
    """The console script: main(), with errors printed to stderr and exit code 1."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
        except (AttributeError, ValueError):
            pass
    try:
        return main(argv)
    except Exception as err:
        sys.stderr.write(format_error(err) + "\n")
        return 1
