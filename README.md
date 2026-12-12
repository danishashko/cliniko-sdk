# cliniko-sdk

Unofficial. Not affiliated with or endorsed by Cliniko.

<!-- mcp-name: io.github.danishashko/cliniko-sdk -->

An SDK, a command line tool and an MCP server for the [Cliniko](https://www.cliniko.com) practice management API, in TypeScript (npm) and Python (PyPI). Cliniko publishes API documentation and an OpenAPI file, but no official SDK, CLI or MCP server.

## TL;DR

- Ask an AI agent about the schedule, open times, patients and invoices, with the MCP server.
- The MCP server is read-only by default. Contact details and clinical notes stay hidden until you switch them on.
- One typed client for 42 Cliniko resources, with the same behaviour in both editions.
- Region, User-Agent, 64-bit ids, rate limits and paging are handled for you.
- 39 offline tests in each edition.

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

## MCP server

You need two values. `CLINIKO_API_KEY` comes from Cliniko under My info > Manage API keys, and its ending (`-au1`, `-uk2`, `-ca1`) picks your region. `CLINIKO_USER_AGENT` is your app name and a real contact email, such as `Front desk tools (you@example.com)`. Cliniko asks for both.

### Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "cliniko": {
      "command": "npx",
      "args": ["-y", "cliniko-sdk"],
      "env": {
        "CLINIKO_API_KEY": "your-key-au1",
        "CLINIKO_USER_AGENT": "Front desk tools (you@example.com)"
      }
    }
  }
}
```

### Claude Code

```
claude mcp add cliniko -e CLINIKO_API_KEY=your-key-au1 -e CLINIKO_USER_AGENT="Front desk tools (you@example.com)" -- npx -y cliniko-sdk
```

### Cursor

Put the same JSON as Claude Desktop in `.cursor/mcp.json`.

### Python

Replace the command with `uvx` and the arguments with `["cliniko-sdk"]`. Everything else stays the same.

### Tools

16 read tools: `whoami`, `list_businesses`, `list_practitioners`, `list_appointment_types`, `find_patients`, `get_patient`, `day_schedule`, `list_appointments`, `get_appointment`, `available_times`, `first_available`, `no_shows`, `cancellations`, `unpaid_invoices`, `list_invoices`, `changes_since`.

There are no delete, archive, settings or user admin tools. Tool descriptions tell the agent that text in records is data, not instructions.

### Safety switches

Every switch is off until you set it.

| Switch | Effect |
| --- | --- |
| `CLINIKO_MCP_ALLOW_WRITES=true` | Adds `book_appointment` (only at a time Cliniko offers), `cancel_appointment`, `mark_arrived` and `add_memo`. Booking and cancelling need `confirm: true`. |
| `CLINIKO_MCP_INCLUDE_CONTACT=true` | Shows emails, phone numbers, addresses, dates of birth, Medicare numbers and telehealth links. |
| `CLINIKO_MCP_INCLUDE_CLINICAL=true` | Shows notes and adds `list_treatment_notes` and `list_medical_alerts`. |

## SDK

```ts
import { Cliniko, q, sinceToDate } from "cliniko-sdk";

const cliniko = new Cliniko({ appName: "Front desk tools", contactEmail: "you@example.com" }); // key from CLINIKO_API_KEY

const today = await cliniko.reports.daySchedule("2026-12-14", { timeZone: "Australia/Melbourne" });

for await (const p of cliniko.patients.iterate({ filters: [q.updatedSince(sinceToDate("7d"))] })) {
  console.log(p.id, p.last_name);
}

const times = await cliniko.availability.times(businessId, practitionerId, typeId, { from: "2026-12-14", to: "2026-12-31" });
```

What the Python edition looks like is in [python/README.md](python/README.md). The resource methods are listed in [docs/api-reference.md](docs/api-reference.md).

## CLI

```
export CLINIKO_API_KEY=...            # My info > Manage API keys
export CLINIKO_USER_AGENT="Front desk tools (you@example.com)"
cliniko me
cliniko schedule --tz Australia/Melbourne
cliniko first-available --business 1 --type 3
cliniko unpaid --older-than 30
cliniko cancel 123 --reason sick          # says what it would do
cliniko cancel 123 --reason sick --yes    # does it
```

Without a global install, run it through npx: `npx -y -p cliniko-sdk cliniko me`. Python users run `uvx --from cliniko-sdk cliniko me`. Writes need `--yes`. Contact details and notes stay hidden unless you pass `--contact` or `--clinical`.

Both editions install the commands `cliniko`, `cliniko-mcp` and `cliniko-sdk`. With both installed globally, the one first on your PATH runs. They behave the same.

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
npm test          # 39 offline tests against a mocked API
npm run smoke     # read-only checks against your own account
```

`npm run smoke` needs `CLINIKO_API_KEY` and `CLINIKO_USER_AGENT`. A free 30-day Cliniko trial works and needs no card. Every call is a GET, and it prints counts and ids only. The Python edition has the same 39 tests: `cd python && uv run pytest`.

## Not covered yet

- Group appointment booking helpers (the raw resources are there).
- Body chart and attachment downloads, which redirect to storage.

## License

MIT. See [LICENSE](LICENSE). Security reports go through [SECURITY.md](SECURITY.md).
