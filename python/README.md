# cliniko-sdk (Python)

Unofficial. Not affiliated with or endorsed by Cliniko.

A Python SDK for the [Cliniko](https://www.cliniko.com) practice management API. Cliniko publishes API documentation and an OpenAPI file, but no official SDK, CLI or MCP server. A TypeScript edition with the same behaviour is on npm as `cliniko-sdk`. The full feature list is in the [main README](https://github.com/danishashko/cliniko-sdk#readme).

## Related packages

Two more packages by the same author are built on this SDK:

- **cliniko-mcp** is an MCP server that lets an AI agent read a clinic's schedule, patients and invoices. [GitHub](https://github.com/danishashko/cliniko-mcp), [npm](https://www.npmjs.com/package/cliniko-mcp), [PyPI](https://pypi.org/project/cliniko-mcp/).
- **cliniko-cli** is a command line for the same API. [GitHub](https://github.com/danishashko/cliniko-cli), [npm](https://www.npmjs.com/package/cliniko-cli), [PyPI](https://pypi.org/project/cliniko-cli/).

## Install

Python 3.10 or newer:

```
pip install cliniko-sdk
uv add cliniko-sdk
```

You need two values. `CLINIKO_API_KEY` comes from Cliniko under My info > Manage API keys, and its ending (`-au1`, `-uk2`, `-ca1`) picks your region. `CLINIKO_USER_AGENT` is your app name and a real contact email, such as `Front desk tools (you@example.com)`. Cliniko asks for both.

## Quickstart

```python
from cliniko_sdk import Cliniko, CancellationReason, ClinikoError, q

# Reads CLINIKO_API_KEY and CLINIKO_USER_AGENT when the arguments are left out.
with Cliniko(api_key="MS0x...-au2", app_name="Front desk tools", contact_email="you@example.com") as cliniko:
    print(cliniko.me()["email"])

    # Lists: one page, a generator, every item, or a count.
    page = cliniko.patients.list(per_page=20)
    for patient in cliniko.patients.iterate(max=10):
        print(patient["first_name"], patient["last_name"])
    smiths = cliniko.patients.search(name="Smith", max=20)
    open_invoices = cliniko.invoices.count(filters=[q.eq("status", 10)])

    # One day's appointments in the clinic's time zone, in one call.
    rows = cliniko.reports.day_schedule("2026-12-14", time_zone="Australia/Melbourne")

    # Open times for any date range. Long ranges become several 7-day calls.
    times = cliniko.availability.times("1", "2", "3", from_date="2026-12-14", to_date="2026-12-28")

    # The soonest open time across every practitioner who offers the type.
    best = cliniko.reports.first_available("1", "3", from_date="2026-12-14", to_date="2026-12-28")

    # Filters are repeated q[] parameters, built with q.*.
    recent = cliniko.individual_appointments.between("2026-12-01", "2026-12-07")
    changed = cliniko.patients.all(filters=[q.updated_since("2026-12-01")], include_archived=True)

    try:
        cliniko.individual_appointments.cancel("123", reason=CancellationReason.Sick, note="Flu")
    except ClinikoError as e:
        print(e.status, e)  # e.is_not_found, e.is_rate_limited, e.body and so on
```

Every Cliniko resource is an attribute, named in snake_case: `individual_appointments`, `patients`, `invoices`, `treatment_notes` and so on (42 in all). The same names and options exist in the TypeScript edition, with camelCase turned into snake_case, milliseconds into seconds, and option objects into keyword arguments.

- Records are plain dicts. Ids are strings, because Cliniko ids are 64-bit integers. Any bare integer above 2**53 - 1 in a response is returned as a string too.
- List options are `filters`, `include_archived`, `include_cancelled`, `sort`, `per_page` and `page`.
- Requests are paced to 180 a minute (Cliniko allows 200 per user), a 429 waits for the reset time, and reads are retried on 502, 503 and 504. A create is never repeated.
- The key is only ever sent to your account's host. A paging link that points elsewhere raises an error.
- In a create body, a key set to `None` is left out. In an update body, `None` is sent as JSON null so a field can be cleared. Leave a key out to keep it unchanged.
- For tests, pass `transport=` with an `httpx.MockTransport`.

## Helpers for tools built on the SDK

`format_error`, `parse_iso`, `redact`, `slim_patient`, `slim_appointment`, `reason_code` and `is_id` are exported from `cliniko_sdk`. cliniko-mcp and cliniko-cli share them.

## Moved in 0.2.0

Version 0.1.x also shipped a command line and an MCP server. Each now has its own package:

- MCP server: [cliniko-mcp](https://github.com/danishashko/cliniko-mcp). Start it with `uvx cliniko-mcp` or `npx -y cliniko-mcp`.
- Command line: [cliniko-cli](https://github.com/danishashko/cliniko-cli). Run it with `uvx --from cliniko-cli cliniko` or `npx -y cliniko-cli`.

From 0.2.0 this package has no commands, so `uvx cliniko-sdk` and `python -m cliniko_sdk` stop working. Change any config that uses them. If you installed 0.1.x as a tool, remove it first so the new commands can install: `uv tool uninstall cliniko-sdk`.

## Licence

MIT. Copyright (c) 2026 Daniel Shashko.
