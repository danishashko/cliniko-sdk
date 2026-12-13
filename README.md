# cliniko-sdk

Unofficial. Not affiliated with or endorsed by Cliniko.

A typed client for the [Cliniko](https://www.cliniko.com) practice management API, in TypeScript (npm) and Python (PyPI). Cliniko publishes API documentation and an OpenAPI file, but no official SDK, CLI or MCP server.

## Related packages

Two more packages by the same author are built on this SDK:

- **cliniko-mcp** is an MCP server that lets an AI agent read a clinic's schedule, patients and invoices. [GitHub](https://github.com/danishashko/cliniko-mcp), [npm](https://www.npmjs.com/package/cliniko-mcp), [PyPI](https://pypi.org/project/cliniko-mcp/).
- **cliniko-cli** is a command line for the same API. [GitHub](https://github.com/danishashko/cliniko-cli), [npm](https://www.npmjs.com/package/cliniko-cli), [PyPI](https://pypi.org/project/cliniko-cli/).

## TL;DR

- One typed client for 42 Cliniko resources, with the same behaviour in TypeScript and Python.
- Region, User-Agent, 64-bit ids, rate limits and paging are handled for you.
- Reports cover a day's schedule, no-shows, cancellations, unpaid invoices and the soonest open time.
- The TypeScript edition has no runtime dependencies.
- 31 offline tests in each edition.

## Install

TypeScript or JavaScript (Node 20 or newer):

```
npm i cliniko-sdk
```

Python (3.10 or newer):

```
pip install cliniko-sdk
uv add cliniko-sdk
```

The Python edition is documented in [python/README.md](python/README.md).

You need two values. `CLINIKO_API_KEY` comes from Cliniko under My info > Manage API keys, and its ending (`-au1`, `-uk2`, `-ca1`) picks your region. `CLINIKO_USER_AGENT` is your app name and a real contact email, such as `Front desk tools (you@example.com)`. Cliniko asks for both.

## Quickstart

```ts
import { Cliniko, q, sinceToDate } from "cliniko-sdk";

const cliniko = new Cliniko({ appName: "Front desk tools", contactEmail: "you@example.com" }); // key from CLINIKO_API_KEY

const today = await cliniko.reports.daySchedule("2026-12-14", { timeZone: "Australia/Melbourne" });

for await (const p of cliniko.patients.iterate({ filters: [q.updatedSince(sinceToDate("7d"))] })) {
  console.log(p.id, p.last_name);
}

const times = await cliniko.availability.times(businessId, practitionerId, typeId, { from: "2026-12-14", to: "2026-12-31" });
```

The resource methods are listed in [docs/api-reference.md](docs/api-reference.md).

## Moved in 0.2.0

Version 0.1.x also shipped a command line and an MCP server. Each now has its own package:

- MCP server: [cliniko-mcp](https://github.com/danishashko/cliniko-mcp). Start it with `npx -y cliniko-mcp` or `uvx cliniko-mcp`.
- Command line: [cliniko-cli](https://github.com/danishashko/cliniko-cli). Run it with `npx -y cliniko-cli` or `uvx --from cliniko-cli cliniko`.

From 0.2.0 this package has no commands, so `npx -y cliniko-sdk` and `uvx cliniko-sdk` stop working. Change any config that uses them. If you installed 0.1.x globally, remove it first so the new commands can install: `npm uninstall -g cliniko-sdk` or `uv tool uninstall cliniko-sdk`.

## Helpers for tools built on the SDK

The package root exports the helpers that cliniko-mcp and cliniko-cli share: `formatError` (`format_error` in Python), `redact`, `slimPatient`, `slimAppointment`, `reasonCode` and `isId`. They are listed in [docs/api-reference.md](docs/api-reference.md#9-sdk-helper-functions).

## What the SDK handles for you

- **Regions.** The key's ending (`-au2`, `-uk1`, `-ca1` ...) picks the host. Keys without one use `au1`.
- **User-Agent.** Cliniko asks every app to send its name and a real contact email, and may block requests that do not. The client refuses to start without one.
- **64-bit ids.** Cliniko ids are larger than JavaScript numbers can hold. The JSON parser keeps them as exact strings, and ids are checked before they go into a path.
- **Filters.** Repeated `q[]=field:<op>value` built by `q.eq`, `q.gte`, `q.between`, `q.contains`, `q.like`, `q.updatedSince` and others, so nothing is hand-formatted.
- **Archived and cancelled records.** Lists and reads hide them unless you ask (`includeArchived`, `includeCancelled`).
- **Archive versus delete.** Most records can only be archived (`archive()`); the six that Cliniko truly deletes have `destroy()`. Read-only records have no write methods at all.
- **Paging.** `iterate()` follows `links.next` and refuses any link to another host, so the key is never sent elsewhere. `count()` costs one small call.
- **Rate limit.** Requests are paced under Cliniko's 200 per minute per user. A 429 waits until `X-RateLimit-Reset`. 502, 503 and 504 are retried for reads, updates and deletes, but never for a create, which may already have booked the appointment.
- **Nested lists.** Cliniko is retiring many nested routes. The SDK uses the top-level list with an id filter instead.
- **Memos.** `createMemo()` records a call, SMS or email in a patient's file. It sends nothing; the name says so.
- **Errors.** One `ClinikoError` with status, method, path, the raw body (Cliniko does not document its error shape) and a readable message.

The SDK covers appointments (individual and group), attendees, bookings, availability, patients, attachments, medical alerts, cases, recalls, referral sources, contacts, communications, treatment notes, forms, practitioners, users, businesses, settings, billable items, concessions, taxes, invoices, products and stock. Reports add a day's schedule in clinic time, no-shows, cancellations by reason, unpaid invoices, the soonest open time across practitioners, and change counts for polling.

## Testing

```
npm install
npm test          # 31 offline tests against a mocked API
npm run smoke     # read-only checks against your own account
```

`npm run smoke` needs `CLINIKO_API_KEY` and `CLINIKO_USER_AGENT`. A free 30-day Cliniko trial works and needs no card. Every call is a GET, and it prints counts and ids only. The Python edition has the same 31 tests: `cd python && uv run pytest`.

## Not covered yet

- Group appointment booking helpers (the raw resources are there).
- Body chart and attachment downloads, which redirect to storage.

## License

MIT. See [LICENSE](LICENSE). Security reports go through [SECURITY.md](SECURITY.md).
