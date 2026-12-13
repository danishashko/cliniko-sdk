# Cliniko public REST API: reference for an SDK

Compiled 2026-12-12 from documentation only. No Cliniko API endpoint was called.

Sources used, in order of authority:

1. **Current official docs portal**: https://docs.api.cliniko.com (Redocly portal, "Cliniko API (v1)", OpenAPI bundle at `https://docs.api.cliniko.com/_bundle/openapi.yaml?download` and `.../openapi.json?download`). This is the source of truth for paths, methods, filters and fields below.
2. **Archived GitHub docs repo** `redguava/cliniko-api` (archived 2025-05-15, says it has not been kept up to date since 2022-11-15). Used for verbatim wording of auth/transport rules, guides, and older behaviour notes. Anything taken only from the repo is marked **(repo 2022)**.

Conventions in this document:

- Endpoint lines use the form `` `METHOD /path`: description `` so they can be grepped. Path parameters use the portal's `{name}` style. All paths are relative to the base URL `https://api.{shard}.cliniko.com/v1`.
- **(deprecated)** means the portal marks the operation deprecated. They still exist and are listed so an SDK can map them, but new code should use the replacement named.
- **inferred** marks anything I concluded rather than read.
- Field lists come from the portal's schema panels as read through a fetch tool that summarises pages. Field names were copied as shown. A few schemas were collapsed on the page and are noted as such. Before code generation, regenerate types from the OpenAPI bundle itself (see Quirk 25).

---

## 1. Authentication

### 1.1 API key

- Each Cliniko **user** has their own API key(s). "The API Key will have the same permissions as the user it belongs to." A key is a user credential, not an app credential.
- How a user creates one (help.cliniko.com article 1023957, dated 2026-09-02): **My info** → in **API keys** set "Allow yourself to create and use API keys" to **Yes** → **Update user** → re-verify with password or passkey → **Manage API keys** → **Add an API Key** → name it → **Create API Key**. The key "won't be shown again". Keys can be **archived** (Archive button), which revokes that app's access. Expiry is not mentioned.
- Format: an opaque token followed by a hyphen and the **shard id**. Repo examples: `MS0xLWl4SzYYYYdtR3V2HNOTAREALKEYwvNHdeW0pd-au2`, `MxJrZXkiOiI1Njd1amJmZTQ1NyJ9-au2`. Treat the token part as opaque.

### 1.2 Shard suffix → base URL

- Base URL: `https://api.{shard}.cliniko.com/v1` (portal guide "Base URL and Shards").
- The shard is the suffix after the last `-` in the key: a key ending `-uk1` must call `https://api.uk1.cliniko.com/v1`.
- Current shards (portal guide `guides/urls`):

| Region | Shards |
|---|---|
| AU | `au1`, `au2`, `au3`, `au4`, `au5` |
| CA | `ca1` |
| UK | `uk1`, `uk2`, `uk3` |
| US | `us1` |
| EU | `eu1` |

  (The 2022 repo listed only au1, au2, au3, ca1, uk1, eu1. The list grows, so do not hard-fail on an unknown but well-formed shard.)
- Validation advice from the docs: the shard should be one of the listed values **or** match `/\w{2}\d{1,2}/i`. The repo sharding guide's sample parser splits on `-` and checks `^\w{2}\d{1,2}$`.
- **Keys with no suffix**: "If your API key was generated some time ago and has no shard on it, your shard will be `au1`."
- `au1` aliases: "Requests to `https://api.cliniko.com` and `https://api.au1.cliniko.com` are the same" (repo 2022 sharding guide). Prefer the explicit shard host.
- An account can be moved between regions on request (repo sharding guide). A stored key's suffix could then be stale. That a moved account gets a new key is **inferred**.

### 1.3 HTTP Basic auth

- "The Cliniko API uses HTTP Basic authentication." The API key is the **username**. The password is **empty**.
- Header pseudocode, verbatim: `"Basic " + base64_encode(api_key + ":")`.
- Worked example from the docs: key `MxJrZXkiOiI1Njd1amJmZTQ1NyJ9-au2` → `Authorization: Basic TXhKclpYa2lPaUkxTmpkMWFtSm1aVFExTnlKOS1hdTI6`.
- The key may be sent **with or without** the `-shard` suffix. Both authenticate, provided the request goes to the right shard host (repo sharding guide).
- HTTPS only. "HTTP is not supported." Clients need TLS 1.2+ (required since 2018-05-01). The docs advise against hard-coding TLS versions or ciphers.

### 1.4 Required `User-Agent`

- Format, verbatim: `APP_VENDOR_NAME (APP_VENDOR_EMAIL)`. Example: `Really helpful app (devs@helpfulapp.com)`.
- "If your requests do not include a User-Agent that contains a name and valid contact email, future requests may be automatically blocked."

### 1.5 `Accept` / `Content-Type`

- Send `Accept: application/json` on every request. "We only support JSON for serialization of data."
- Send `Content-Type: application/json` on requests with a body (all repo examples do).

Canonical request (docs):

```shell
curl https://api.au1.cliniko.com/v1/patients \
  -u API_KEY: \
  -H 'Accept: application/json' \
  -H 'User-Agent: APP_VENDOR_NAME (APP_VENDOR_EMAIL)'
```

---

## 2. Transport

### 2.1 Base URL and versioning

- `https://api.{shard}.cliniko.com/v1`. "If we change the API in backward-incompatible ways, we'll bump the version marker and maintain stable support for the old URLs." The OpenAPI `info.version` is `v1`. The spec's single `servers` entry is `https://api.au1.cliniko.com/v1` ("Production"), so generated clients must override the host per shard.

### 2.2 Pagination

- List endpoints page at **50** by default. `per_page` accepts **1 to 100**. `page` is ≥ 1.
- Each list response has a top-level array named after the resource (e.g. `patients`), plus `total_entries` (integer) and a `links` object with `self`, and `next` / `previous` only when relevant: "The pagination links will only be included if they are relevant (eg. there will be no `next` link if you are on the last page)."
- The docs recommend following `links.next` "instead of constructing your own URLs".

```json
{
  "appointments": [ ... ],
  "total_entries": 400,
  "links": {
    "next": "https://api.au1.cliniko.com/v1/appointments?page=4&per_page=100",
    "self": "https://api.au1.cliniko.com/v1/appointments?page=3&per_page=100",
    "previous": "https://api.au1.cliniko.com/v1/appointments?page=2&per_page=100"
  }
}
```

- Available-times endpoints also paginate (`page`, `per_page`). `next_available_time` does not.

### 2.3 Filtering (`q[]`)

- Format: `q[]=FIELDNAME:OPERATORVALUE`, with no space between operator and value. Example: `q[]=appointment_start:>2014-03-04T20:37:17Z`.
- Multiple filters: repeat `q[]` (AND semantics, **inferred** from the examples). URL-encode `q[]` as `q%5B%5D` where needed. The 2022 docs also allowed a bare `q=` for a single filter. The current portal documents only `q[]`, so the SDK should always send `q[]`.
- Each endpoint accepts filters only on the fields it lists (given per endpoint in §3). Most single-record GET `/x/{id}` endpoints accept `q[]` on `archived_at` (plus `cancelled_at` / `deleted_at` where relevant). This exists so the `*` operator can fetch an archived or cancelled record by id.
- Operators by field type (portal intro):

| Type | Operators |
|---|---|
| Date (`YYYY-MM-DD`) | `=` `>=` `>` `<=` `<` `?` (is not null) `!?` (is null). Wildcards with `*` inside the value, e.g. `date_of_birth:=****-05-**` (born in May). |
| DateTime (UTC, `2014-08-30T18:00:00Z`) | `>=` `>` `<=` `<` `?` `!?` and `*` (any value). |
| Numeric | `=` `!=` `>=` `>` `<=` `<` `?` `!?`. `=` takes a list: `practitioner_id:=1,2,3`. |
| String | `=` `!=` `~` (contains) `~~` (wildcard with `%`) `?` `!?` |
| Boolean | `=` `!=` `?` `!?` |
| Array | `~` (contains) only |

- The DateTime `*` operator: "The `*` operator can be used to find cancelled or archived records on an endpoint that would usually exclude them." Example: GET `/individual_appointments?q[]=archived_at:*`.
- Filtering tips (docs): `%` is the wildcard for `~~` and may need escaping as `%25`. Several `%` are allowed. `~value` equals `~~%value%`. For incremental sync, filter `q[]=updated_at:>2014-08-30T18:00:00Z`.
- Encoding: build the value as `field:op value` and percent-encode the whole query value. Encode `>`, `<`, `:`, `%`, `,` and spaces safely. That `+` in timestamps needs encoding is **inferred**, but the docs require `Z` UTC timestamps, so it should not arise.

### 2.4 Sorting

- Default: ascending by `created_at`.
- `sort` takes a comma-separated list of columns, each optionally suffixed `:desc` or `:asc`: `sort=appointment_start,created_at:desc`. The portal types `sort` as an array of strings, comma-separated, example `created_at:desc`.
- `order=asc|desc` is still accepted but **deprecated** in the portal. Put the direction in `sort` instead.
- "Availability times are not able to be custom ordered, they are always returned chronologically."

### 2.5 Dates and times

- "All dates and times are expected to be in UTC." Date-times are ISO 8601 with `Z` (e.g. `2014-08-30T18:00:00Z`). Dates are `YYYY-MM-DD`.
- Exceptions to UTC (see §5): daily-availability `availabilities[].starts_at` / `ends_at` are local wall-clock `"09:00"` strings. The `available_times` `from`/`to` limits are evaluated in the **account's time zone**.
- Time zone fields: businesses, users and daily availabilities carry `time_zone` (human-readable label, e.g. `"Melbourne"`) and `time_zone_identifier` (IANA, e.g. `"Australia/Melbourne"`). Patients carry `time_zone` as an **IANA identifier or null** (repo 2022 note). Writing (guide `time_zone_support`): sending the `time_zone` label is preferred, and Cliniko fills the identifier. Sending only an identifier maps it to a supported label with the same offset and DST rules, which may not be the label you meant. Sending both ignores `time_zone_identifier`. Per-business time zones need "advanced time zone support" enabled in General Settings. The `settings.account.time_zone_support` boolean is **inferred** to reflect this setting.

### 2.6 Rate limits

- "API requests are rate limited to 200 per minute per user." This is **per user**, so every key and integration of the same user shares the budget (inferred from the wording).
- On excess: HTTP **429** with `X-RateLimit-Reset`, "formatted as a UNIX timestamp of elapsed seconds since the start of the UNIX epoch in the UTC timezone". No other rate-limit headers are documented.
- "Requests that exceed our fair use allocation may be blocked. If you require a higher rate limit, please contact us."

### 2.7 Errors

- Docs: 2xx success. 4xx "an error resulting from the provided information (eg. missing a required parameter)". 5xx "an error with our Cliniko servers".
- The portal documents only `200`, `201` (create), `204` (archive, cancel, delete) and `422` (validation, on create/update). **The 422 body schema is not shown anywhere in the docs.**
- Documented special case: GET `/patients/{patient_id}/referral_source` "Returns `404` if the patient has no referral source" (repo 2022).
- Body-chart images: the image URL answers **303** to the storage URL, or **404** when unavailable.
- SDK guidance (**inferred**): map 401 (bad key / wrong shard), 403 (role lacks permission, e.g. `/settings`), 404, 422, 429 (honour `X-RateLimit-Reset`) and 5xx to typed errors. Keep the raw JSON body as an opaque `details` object, and surface `errors` / `message` keys if present. Their names are **not documented**.

### 2.8 Archived, cancelled and deleted records

- Current model: most resources are **archived**, not deleted. Use POST `/{resource}/{id}/archive` (204). Some support POST `/{resource}/{id}/unarchive` (patients, businesses, treatment notes).
- Many resources still expose DELETE `/{resource}/{id}`, marked **deprecated**. The portal titles it "Archive …" and it returns 204 "Resource was archived". So DELETE = archive on: appointment types, attendees, billable items, businesses, contacts, group appointments, individual appointments, patients, patient attachments, products, treatment notes, treatment note templates, unavailable blocks.
- A **true delete** (`DELETE`, not deprecated, titled "Delete …") exists only on: medical alerts, taxes, practitioner reference numbers, product suppliers, appointment type billable items, appointment type products. Whether medical alerts are hard-deleted is not stated. They carry `deleted_at`, which suggests a soft delete (**inferred**).
- Default list behaviour: list endpoints exclude archived records, and appointment lists exclude cancelled ones. Include them with `q[]=archived_at:*` or `q[]=cancelled_at:*`. Lists also accept `deleted_at` filters. Whether `deleted_at:*` returns deleted records is **inferred, not documented**.
- Legacy collection routes (`/patients/archived`, `/patients/deleted`, `/individual_appointments/cancelled`, `/…/deleted`) appear only in the 2022 repo and are absent from the current portal. See §3.7.
- Fields: `archived_at`, `deleted_at` and `cancelled_at` (all nullable date-time) are on most records. Patients also have `merged_at` / `merged_with_patient`.

### 2.9 Linked resources

- Relations are returned as link objects, not embedded records or bare ids: `"patient": { "links": { "self": "https://api.au1.cliniko.com/v1/patients/1" } }`. Collections hang off the record the same way: `"attendees": { "links": { "self": ".../individual_appointments/1/attendees" } }`. Every record has its own `links.self`.
- To get an id, parse the last path segment of `links.self` (**inferred**, as no `*_id` field is returned for most relations). Exceptions with explicit ids: `patient_ids` on group appointments and bookings, `appointment_type_ids` on businesses, `attendee_ids` on patient cases, `product_supplier_id` on products, the `*_template_ids` arrays on appointment types, and `body_chart_ids` inside treatment-note content.
- Link URLs embed the shard host. Some link targets are not documented routes. Examples: the Signature example's `self` is `/v1/signatures/1`, and links to deprecated nested lists such as `/individual_appointments/{id}/attendees`.
- Writes use plain ids (`patient_id`, `practitioner_id` …) as **strings** (portal type `string`, format `int64`).

### 2.10 IDs

- Every `id` and every `*_id` / `*_ids` value is typed `string` with format `int64` in the portal. Real ids are large: repo examples include `"507944033264337974"`, `"479516700664923158"` and `"543342507652548177"` (18 digits, above JS `Number.MAX_SAFE_INTEGER` 9007199254740991).
- Some old 2022 examples show numeric ids (`"id": 1`). Never parse ids as numbers. Keep them as strings end to end, including path params and filter values.
- Other numerics: money and quantities are **decimal strings** (`price`, `total_amount`, `quantity`, `rate` …). `invoice.number` is an integer. `invoice_item.total_including_tax` is typed `number`. Status, enum and reason codes are integers.

### 2.11 Other headers and behaviour

- `Location` header on create (repo example: `Headers { Location: https://api.au1.cliniko.com/v1/patient_form_templates/507944033264337974 }`).
- Partial updates: the current portal documents **PATCH** for every update. The 2022 repo documented **PUT** with partial bodies (e.g. PUT `/individual_appointments/1` sending only `ends_at`). Treat PATCH as a partial update. Whether PUT still works is **inferred / undocumented**. Do not use it.

---

## 3. Resources and endpoints

Shared list parameters (all `GET` list endpoints unless noted): `page`, `per_page` (1 to 100), `sort`, `q[]`, `order` (deprecated). Each list returns `{ <resource_plural>: [...], total_entries, links }`. Below, "filters" lists the fields `q[]` accepts on the list endpoint.

### 3.1 Scheduling

#### Individual appointments (`individual_appointments`)

- `GET /individual_appointments`: List individual appointments. Filters: `appointment_type_id`, `business_id`, `id`, `patient_id`, `practitioner_id`, `repeated_from_id`, `did_not_arrive`, `archived_at`, `cancelled_at`, `created_at`, `deleted_at`, `ends_at`, `starts_at`, `updated_at`.
- `POST /individual_appointments`: Create individual appointment (201/422). Body: `appointment_type_id`, `business_id`, `patient_id`, `patient_case_id`, `practitioner_id`, `starts_at`, `ends_at` (optional: "If not provided, the ends_at is automatically set based upon the duration of the appointment_type"), `notes`, `repeat_rule` (`{number_of_repeats, repeat_type (e.g. "Daily"), repeating_interval}` or null).
- `GET /individual_appointments/{id}`: Get individual appointment. Filters: `archived_at`, `cancelled_at`, `deleted_at`.
- `PATCH /individual_appointments/{id}`: Update individual appointment (200/422). Same body as create. Sending `ends_at: null` resets it to the type's duration (repo 2022).
- `POST /individual_appointments/{id}/archive`: Archive individual appointment (204).
- `PATCH /individual_appointments/{id}/cancel`: Cancel individual appointment (204, no body). Body: `cancellation_reason` (integer, **mandatory** per repo: `10` Feeling better, `20` Condition worse, `30` Sick, `40` Away, `50` Other, `60` Work), `cancellation_note`, `apply_to_repeats` (boolean).
- `GET /individual_appointments/{id}/conflicts`: Get conflicts. Returns `{ "conflicts": { "exist": true|false } }`.
- `DELETE /individual_appointments/{id}`: Archive individual appointment (deprecated; use `/archive`).
- Fields: `id`, `appointment_type`, `business`, `practitioner`, `patient`, `patient_case`, `attendees`, `conflicts`, `repeated_from`, `repeats` (links), `starts_at`, `ends_at`, `notes`, `patient_name`, `repeat_rule`, `archived_at`, `cancelled_at`, `deleted_at`, `cancellation_note`, `cancellation_reason`, `cancellation_reason_description` ("Feeling Better", "Condition Worse", "Sick", "COVID-19 related", "Away", "Other", "Work"), `did_not_arrive`, `patient_arrived`, `email_reminder_sent`, `sms_reminder_sent`, `has_patient_appointment_notes`, `invoice_status` (int), `treatment_note_status` (int), `online_booking_policy_accepted`, `booking_ip_address`, `telehealth_url`, `created_at`, `updated_at`, `links`.

#### Group appointments (`group_appointments`)

- `GET /group_appointments`: List group appointments. Filters: `appointment_type_id`, `archived_at`, `business_id`, `created_at`, `deleted_at`, `ends_at`, `id`, `patient_ids`, `practitioner_id`, `repeated_from_id`, `starts_at`, `updated_at`.
- `POST /group_appointments`: Create group appointment (201/422). Body: `appointment_type_id`, `business_id`, `practitioner_id`, `starts_at`, `ends_at` (defaults from the type), `max_attendees` (defaults from the type), `notes`, `repeat_rule`.
- `GET /group_appointments/{id}`: Get group appointment. Filters: `archived_at`, `deleted_at`.
- `PATCH /group_appointments/{id}`: Update group appointment (200/422). `ends_at: null` resets it to the type duration.
- `POST /group_appointments/{id}/archive`: Archive group appointment (204).
- `GET /group_appointments/{id}/conflicts`: Get conflicts (`conflicts.exist`).
- `DELETE /group_appointments/{id}`: Archive group appointment (deprecated).
- Fields: `id`, `appointment_type`, `attendees`, `business`, `practitioner`, `conflicts`, `repeated_from`, `repeats`, `starts_at`, `ends_at`, `max_attendees` (1 to 100), `notes`, `patient_ids` (string[]), `repeat_rule`, `telehealth_url`, `archived_at`, `deleted_at`, `created_at`, `updated_at`, `links`.
- A group appointment has no cancel endpoint. Cancel its attendees individually (see Attendees).

#### Attendees (`attendees`)

An attendee joins a patient to a booking (individual or group).

- `GET /attendees`: List attendees. Filters: `appointment_id`, `archived_at`, `booking_id`, `cancelled_at`, `created_at`, `deleted_at`, `id`, `invoice_status`, `patient_case_id`, `patient_id`, `sent_email_reminders_count`, `sent_sms_reminders_count`, `treatment_note_status`, `updated_at`.
- `POST /attendees`: Create attendee (adds a patient to a group appointment) (201/422). Body: `booking_id`, `patient_id`, `patient_case_id`, `arrived`, `notes`.
- `GET /attendees/{id}`: Get attendee. Filters: `archived_at`, `cancelled_at`, `deleted_at`.
- `PATCH /attendees/{id}`: Update attendee (200/422). Body: `arrived`, `notes`, `patient_case_id`.
- `POST /attendees/{id}/archive`: Archive attendee (204).
- `PATCH /attendees/{id}/cancel`: Cancel attendee (204). Body: `cancellation_reason` (mandatory, same codes), `cancellation_note`, `apply_to_repeats`. "Only attendees of group appointments can be cancelled via this endpoint." Use `PATCH /individual_appointments/{id}/cancel` for individual appointments.
- `DELETE /attendees/{id}`: Archive attendee (deprecated).
- `GET /group_appointments/{group_appointment_id}/attendees`: List attendees for a group appointment (deprecated; use `GET /attendees?q[]=booking_id:=…`).
- `GET /individual_appointments/{individual_appointment_id}/attendees`: List attendees for an individual appointment (deprecated).
- `GET /patient_cases/{patient_case_id}/attendees`: List attendees for a patient case (deprecated).
- Fields: `id`, `booking`, `patient`, `patient_case`, `invoices`, `patient_forms`, `treatment_notes` (links), `arrived`, `notes`, `archived_at`, `cancelled_at`, `deleted_at`, `cancellation_note`, `cancellation_reason`, `cancellation_reason_description`, `cancellation_url`, `invoice_status` (`10` Open, `20` Paid, `30` Closed, `40` Open credit), `treatment_note_status` (`10` Draft, `90` Final), `sent_email_reminders_count`, `sent_sms_reminders_count`, `sent_email_follow_ups_count`, `sent_sms_follow_ups_count`, `email_reminder_sent` / `sms_reminder_sent` (deprecated; use the counts), `online_booking_policy_accepted`, `booking_ip_address`, `telehealth_url` (**patient** link), `created_at`, `updated_at`, `links`.

#### Bookings (`bookings`)

A read-only union view over the calendar. The `Booking` schema is `oneOf` `GroupAppointment` | `IndividualAppointment` | `UnavailableBlock`. These are calendar bookings, not a separate "online bookings" resource. Online-booking configuration lives in GET `/settings` → `online_bookings`.

- `GET /bookings`: List bookings (appointments and unavailable blocks together). Filters: `appointment_type_id`, `archived_at`, `business_id`, `cancelled_at`, `created_at`, `deleted_at`, `did_not_arrive`, `email_reminder_sent`, `ends_at`, `id`, `invoice_status`, `patient_ids`, `practitioner_id`, `repeated_from_id`, `sms_reminder_sent`, `starts_at`, `treatment_note_status`, `updated_at`.
- `GET /bookings/{id}`: Get booking. Filters: `archived_at`, `cancelled_at`, `deleted_at`.
- `GET /patient_cases/{patient_case_id}/bookings`: List bookings for a patient case (deprecated).
- The response does not obviously carry a type discriminator. Whether a booking is an individual appointment, group appointment or unavailable block must be inferred from the fields present (e.g. `max_attendees` / `patient_ids` versus `unavailable_block_type`) (**inferred**).

#### Unavailable blocks (`unavailable_blocks`)

- `GET /unavailable_blocks`: List unavailable blocks. Filters: `archived_at`, `business_id`, `created_at`, `deleted_at`, `ends_at`, `id`, `practitioner_id`, `repeated_from_id`, `starts_at`, `unavailable_block_type_id`, `updated_at`.
- `POST /unavailable_blocks`: Create unavailable block (201/422). Required: `business_id`, `practitioner_id`, `starts_at`, `ends_at`, `unavailable_block_type_id`. Optional: `notes`, `repeat_rule`.
- `GET /unavailable_blocks/{id}`: Get unavailable block. Filters: `archived_at`, `deleted_at`.
- `PATCH /unavailable_blocks/{id}`: Update unavailable block (200/422).
- `POST /unavailable_blocks/{id}/archive`: Archive unavailable block (204).
- `GET /unavailable_blocks/{id}/conflicts`: Get conflicts (`conflicts.exist`).
- `DELETE /unavailable_blocks/{id}`: Archive unavailable block (deprecated).
- Fields: `id`, `business`, `practitioner`, `unavailable_block_type`, `conflicts`, `repeated_from`, `repeats`, `starts_at`, `ends_at`, `notes`, `repeat_rule`, `archived_at`, `deleted_at`, `created_at`, `updated_at`, `links`.

#### Unavailable block types (`unavailable_block_types`)

- `GET /unavailable_block_types`: List unavailable block types. Filters: `archived_at`, `created_at`, `id`, `updated_at`.
- `POST /unavailable_block_types`: Create unavailable block type. Body: `name`, `color` (`#RGB`/`#RRGGBB`), `duration_in_minutes` (0 to 1440).
- `GET /unavailable_block_types/{id}`: Get unavailable block type. Filters: `archived_at`.
- `PATCH /unavailable_block_types/{id}`: Update unavailable block type.
- `POST /unavailable_block_types/{id}/archive`: Archive unavailable block type (204).
- Fields: `id`, `name`, `color`, `duration_in_minutes`, `system_controlled`, `archived_at`, `created_at`, `updated_at`, `links`.

#### Availability blocks (`availability_blocks`)

Extra one-off or repeating availability added on top of normal hours (**inferred** meaning).

- `GET /availability_blocks`: List availability blocks. Filters: `business_id`, `created_at`, `id`, `practitioner_id`, `starts_at`, `updated_at`.
- `POST /availability_blocks`: Create availability block. Body: `business_id`, `practitioner_id`, `starts_at`, `ends_at`, `repeat_rule`.
- `GET /availability_blocks/{id}`: Get availability block.
- There is no update, archive or delete.
- Fields: `id`, `business`, `practitioner`, `starts_at`, `ends_at`, `repeat_rule`, `created_at`, `updated_at`, `links`.

#### Available times

- `GET /businesses/{business_id}/practitioners/{practitioner_id}/appointment_types/{appointment_type_id}/available_times`: Get all available appointment start times. Query: `from` and `to` (dates, **required**). `to` may be at most **7 days** after `from`, and neither may be earlier than today in the **account's time zone**. Also `page`, `per_page`. Response: `available_times: [{ appointment_start }]`, `total_entries`, `links`.
- `GET /businesses/{business_id}/practitioners/{practitioner_id}/appointment_types/{appointment_type_id}/next_available_time`: Get the next available start time. Query: `from`, `to` (same rules). Response: `{ appointment_start, total_entries, links.self }`.
- Results honour online-booking settings: max appointments per day segment, minimum advance notice, how far ahead bookings open, and which businesses, practitioners and appointment types are enabled for online booking. Disabled combinations return a 404 with `{"message":"The requested resource could not be found"}`, not an empty list (seen live, Dec 2026, with online bookings off for the account and business). Results are always chronological.

#### Daily availabilities (`daily_availabilities`), read-only

- `GET /daily_availabilities`: List daily availabilities (a practitioner's regular weekly hours per business). Filters: `business_id`, `created_at`, `id`, `practitioner_id`, `updated_at`.
- `GET /daily_availabilities/{id}`: Get daily availability.
- `GET /businesses/{business_id}/daily_availabilities`: List daily availabilities for a business.
- `GET /practitioners/{practitioner_id}/daily_availabilities`: List daily availabilities for a practitioner.
- Fields: `id`, `business`, `practitioner`, `day_of_week` (0 to 6), `availabilities` (`[{ "starts_at": "09:00", "ends_at": "13:00" }]`, local time), `time_zone`, `time_zone_identifier`, `created_at`, `updated_at`, `links`.

#### Appointment types (`appointment_types`)

- `GET /appointment_types`: List appointment types. Filters: `appointment_confirmation_template_ids`, `appointment_follow_up_template_ids`, `appointment_reminder_template_ids` (array `~`), `archived_at`, `created_at`, `updated_at`, `category`, `online_payments_mode`, `id`, `max_attendees`, `show_in_online_bookings`.
- `POST /appointment_types`: Create appointment type. Body: `name`, `category`, `color`, `description`, `duration_in_minutes` (0 to 1440), `max_attendees` (0 to 100; >1 for group types), `show_in_online_bookings`, `online_bookings_lead_time_hours`, `online_payments_mode` (`deposit_required` | `optional` | `required`), `deposit_price`, `add_deposit_to_account_credit`, `telehealth_enabled`, `treatment_note_template_id`, `appointment_confirmation_template_ids`, `appointment_follow_up_template_ids`, `appointment_reminder_template_ids`, `business_ids`, `practitioner_ids`, `billable_item_id` (deprecated), `product_id` (deprecated).
- `GET /appointment_types/{id}`: Get appointment type. Filters: `archived_at`.
- `PATCH /appointment_types/{id}`: Update appointment type.
- `POST /appointment_types/{id}/archive`: Archive appointment type (204).
- `GET /practitioners/{practitioner_id}/appointment_types`: List appointment types offered by a practitioner.
- `DELETE /appointment_types/{id}`: Archive appointment type (deprecated).
- Fields: the request fields plus `id`, `online_payments_enabled`, `appointment_type_billable_items`, `appointment_type_products`, `practitioners`, `treatment_note_template` (links), `billable_item` / `product` (deprecated), `archived_at`, `created_at`, `updated_at`, `links`.

#### Appointment type billable items (`appointment_type_billable_items`)

Default billable items attached to an appointment type. This replaces the deprecated `billable_item_id`.

- `GET /appointment_type_billable_items`: List appointment type billable items. Filters: `appointment_type_id`, `billable_item_id`, `created_at`, `id`, `updated_at`.
- `POST /appointment_type_billable_items`: Create appointment type billable item. Body: `appointment_type_id`, `billable_item_id`, `quantity` (decimal string), `discount_percentage` (0 to 100), `discounted_amount`.
- `GET /appointment_type_billable_items/{id}`: Get appointment type billable item.
- `PATCH /appointment_type_billable_items/{id}`: Update appointment type billable item (`billable_item_id`, `quantity`, `discount_percentage`, `discounted_amount`).
- `DELETE /appointment_type_billable_items/{id}`: Delete appointment type billable item (204, real delete).
- Fields: `id`, `appointment_type`, `billable_item`, `quantity`, `discount_percentage`, `discounted_amount`, `is_monetary_discount`, `created_at`, `updated_at`, `links`.

#### Appointment type products (`appointment_type_products`)

- `GET /appointment_type_products`: List appointment type products. Filters: `appointment_type_id`, `created_at`, `id`, `product_id`, `updated_at`.
- `POST /appointment_type_products`: Create appointment type product. Body: `appointment_type_id`, `product_id`, `quantity`, `discount_percentage`, `discounted_amount`.
- `GET /appointment_type_products/{id}`: Get appointment type product.
- `PATCH /appointment_type_products/{id}`: Update appointment type product (no `appointment_type_id` in body).
- `DELETE /appointment_type_products/{id}`: Delete appointment type product (204).
- Fields: `id`, `appointment_type`, `product`, `quantity`, `discount_percentage`, `discounted_amount`, `is_monetary_discount`, `created_at`, `updated_at`, `links`.

#### Services (`services`), read-only

- `GET /services`: List services (business × appointment type × practitioners offerings). No filters listed.
- `GET /businesses/{business_id}/services`: List services for a business.
- Fields: `appointment_type`, `business` (links), `practitioners` (array of link objects or null).

### 3.2 Patients and people around them

#### Patients (`patients`)

- `GET /patients`: List patients. Filters: `accepted_privacy_policy`, `archived_at`, `created_at`, `updated_at`, `date_of_birth`, `email`, `first_name`, `last_name`, `preferred_first_name`, `old_reference_id`, `id`.
- `POST /patients`: Create patient (201/422). Body: `first_name`, `last_name`, `preferred_first_name`, `title`, `date_of_birth`, `sex`, `gender_identity`, `pronouns` (`{accusative, nominative, predicative_possessive, pronominal_possessive, reflexive}`), `email`, `patient_phone_numbers` (`[{number, phone_type}]`), `address_1`, `address_2`, `address_3`, `city`, `state`, `post_code`, `country` (deprecated in the response), `country_code`, `time_zone` (IANA), `occupation`, `emergency_contact` (string ≤255), `notes`, `appointment_notes`, `medicare`, `medicare_reference_number`, `dva_card_number`, `concession_type_id`, `referring_doctor_id`, `referral_source`, `invoice_default_to`, `invoice_email`, `invoice_extra_information`, `old_reference_id`, `accepted_privacy_policy` (null/true/false), `accepted_email_marketing`, `unsubscribe_sms_marketing`, `receives_confirmation_emails`, `receives_cancellation_emails`, `reminders_communication_channels` (int[]: `1` SMS, `2` Email), `follow_ups_communication_channels`, `reminder_type` (deprecated), `custom_fields`.
- `GET /patients/{id}`: Get patient. Filters: `archived_at`.
- `PATCH /patients/{id}`: Update patient (200/422). Same body as create.
- `POST /patients/{id}/archive`: Archive patient (204).
- `POST /patients/{id}/unarchive`: Unarchive patient (200, returns the patient).
- `DELETE /patients/{id}`: Archive patient (deprecated).
- Response-only fields: `id`, `label`, `accepted_sms_marketing`, `concession_type`, `referring_doctor`, `latest_booking`, `appointments`, `attendees`, `invoices`, `medical_alerts`, `patient_attachments`, `relationships` (links), `gender` (deprecated since 2018-12-03; use `sex` / `gender_identity`), `merged_at`, `merged_with_patient`, `reminders_communication_channels_description` ("None", "SMS", "Email", "SMS & Email"), `follow_ups_communication_channels_description`, `archived_at`, `created_at`, `updated_at`, `links`.
- `custom_fields` (repo 2022 rules, still the shape on the portal): `{ sections: [{ token, name, archived, fields: [{ token, name, type, archived, value | options[] | other }] }] }`. Field `type` ∈ `text`, `paragraph`, `checkboxes`, `radiobuttons`, `date`. On write only `token` values matter, and they must match GET `/settings` → `patient_custom_fields_definition`. `value` is for text, paragraph and date (`YYYY-MM-DD`). Omit empty values. `options[].selected` and `other{selected,value}` are for checkbox and radio fields.

#### Patient attachments (`patient_attachments`)

- `GET /patient_attachments`: List patient attachments. Filters: `archived_at`, `category`, `content_type`, `created_at`, `description`, `filename`, `id`, `patient_id`, `processed_at`, `size`, `updated_at`, `user_id`.
- `GET /patients/{patient_id}/attachment_presigned_post`: Get a presigned S3 POST for uploading a file. Returns `{ url, fields: { key, policy, success_action_status, x-amz-algorithm, x-amz-credential, x-amz-signature, … } }`.
- `POST /patient_attachments`: Create uploaded patient attachment (201/422). Body: `patient_id`, `upload_url` (= presigned `url` + S3 response `Key`), `description` (≤255), `filename` (≤255).
- `GET /patient_attachments/{id}`: Get patient attachment. Filters: `archived_at`.
- `PATCH /patient_attachments/{id}`: Update patient attachment (`description` only).
- `POST /patient_attachments/{id}/archive`: Archive patient attachment (204).
- `GET /patient_cases/{patient_case_id}/patient_attachments`: List patient attachments for a patient case.
- `DELETE /patient_attachments/{id}`: Archive patient attachment (deprecated).
- `GET /patients/{patient_id}/patient_attachments`: List patient attachments for a patient (deprecated; use the `patient_id` filter).
- Upload flow (guide): (1) get the presigned post. (2) multipart `POST` to `url` with every returned field plus `file`. S3 answers 201 with XML `Location`/`Bucket`/`Key`/`ETag`. (3) POST `/patient_attachments` with `upload_url`. (4) poll until `processing_completed` is true. `filename` etc. stay blank until then, and the temp file is removed. (5) download through the record's `content.links` URL. Trial accounts have limited file storage, and uploads beyond it error.
- Fields: `id`, `patient`, `user`, `content` (links), `category` (`audio` | `data` | `document` | `image` | `other` | `video`), `content_type`, `description`, `filename`, `size` (string int64), `pinned_at`, `processed_at`, `processing_completed`, `archived_at`, `created_at`, `updated_at`, `links`. The schema is `oneOf` `UploadedPatientAttachment` | `FullPatientExport` | `TreatmentNoteHistoryExport`.

#### Medical alerts (`medical_alerts`)

- `GET /medical_alerts`: List medical alerts. Filters: `archived_at`, `created_at`, `deleted_at`, `id`, `patient_id`, `updated_at`.
- `POST /medical_alerts`: Create medical alert. Body: `name` (1 to 255), `patient_id`.
- `GET /medical_alerts/{id}`: Get medical alert. Filters: `archived_at`, `deleted_at`.
- `PATCH /medical_alerts/{id}`: Update medical alert.
- `DELETE /medical_alerts/{id}`: Delete medical alert (204; not deprecated).
- `GET /patients/{patient_id}/medical_alerts`: List medical alerts for a patient (deprecated).
- Fields: `id`, `name`, `patient`, `archived_at`, `deleted_at`, `created_at`, `updated_at`, `links`.

#### Patient cases (`patient_cases`)

- `GET /patient_cases`: List patient cases. Filters: `archived_at`, `closed_at`, `created_at`, `expiry_date`, `id`, `issue_date`, `name`, `patient_id`, `referral_type`, `updated_at`.
- `GET /patient_cases/active`: List active patient cases (same filters; "active" is not defined, presumably not closed and not archived: **inferred**).
- `POST /patient_cases`: Create patient case. Body: `patient_id`, `name`, `notes`, `issue_date`, `expiry_date`, `closed` (deprecated), `contact_id`, `referral`, `referral_type` (`dva` | `medicare`), `max_sessions` (1 to 300), `max_invoiceable_amount`, `include_cancelled_attendees`, `include_dna_attendees`, `attendee_ids`, `patient_attachment_ids`.
- `GET /patient_cases/{id}`: Get patient case. Filters: `archived_at`.
- `PATCH /patient_cases/{id}`: Update patient case.
- `POST /patient_cases/{id}/archive`: Archive patient case (204).
- Fields: the request fields plus `id`, `closed_at`, `attendees`, `bookings`, `contact`, `invoices`, `patient`, `patient_attachments` (links), `archived_at`, `created_at`, `updated_at`, `links`.

#### Relationships (`relationships`)

- `GET /relationships`: List patient relationships. Filters: `archived_at`, `created_at`, `id`, `patient_id`, `updated_at`.
- `POST /relationships`: Create relationship. Body: `patient_id`, `related_patient_id`, `relation` (`10` Parent, `20` Child, `30` Sibling, `40` Spouse, `50` Partner, `60` Relative, `70` Other).
- `GET /relationships/{id}`: Get relationship. Filters: `archived_at`.
- `PATCH /relationships/{id}`: Update relationship.
- `POST /relationships/{id}/archive`: Archive relationship (204).
- Fields: `id`, `patient`, `related_patient`, `relation`, `relation_description`, `archived_at`, `created_at`, `updated_at`, `links`.

#### Recalls (`recalls`) and recall types (`recall_types`)

- `GET /recalls`: List recalls. Filters: `archived_at`, `created_at`, `id`, `patient_id`, `recalled_at`, `updated_at`.
- `POST /recalls`: Create recall. Body: `patient_id`, `recall_type_id`, `recall_at` (date), `recalled`, `notes`.
- `GET /recalls/{id}`: Get recall. Filters: `archived_at`.
- `PATCH /recalls/{id}`: Update recall.
- `POST /recalls/{id}/archive`: Archive recall (204).
- Recall fields: `id`, `patient`, `recall_type`, `recalled_by_user`, `recall_at`, `recalled`, `recalled_at`, `notes`, `archived_at`, `created_at`, `updated_at`, `links`.
- `GET /recall_types`: List recall types. Filters: `archived_at`, `created_at`, `id`, `updated_at`.
- `POST /recall_types`: Create recall type. Body: `name`, `default_duration` (>0), `default_duration_type` (`10` Day, `20` Week, `30` Month).
- `GET /recall_types/{id}`: Get recall type. Filters: `archived_at`.
- `PATCH /recall_types/{id}`: Update recall type.
- `POST /recall_types/{id}/archive`: Archive recall type (204).
- RecallType fields: `id`, `name`, `default_duration`, `default_duration_type`, `default_duration_type_description`, `archived_at`, `created_at`, `updated_at`, `links`.

#### Referral sources (`referral_sources`) and types (`referral_source_types`)

- `GET /referral_sources`: List referral sources. Filters: `archived_at`, `created_at`, `id`, `referral_source_type_id`, `referrer_id`, `updated_at`.
- `GET /patients/{patient_id}/referral_source`: Get a patient's referral source (404 if none, repo 2022). Filters: `archived_at`.
- `PATCH /patients/{patient_id}/referral_source`: Update a patient's referral source. Body: `referral_source_type_id`, `referrer_id`, `subcategory`, `notes`.
- Fields: `id`, `patient`, `referral_source_type`, `referrer` (link or null), `referrer_type` (`Patient` | `Contact`), `subcategory`, `notes`, `archived_at`, `created_at`, `updated_at`, `links`.
- `GET /referral_source_types`: List referral source types. Filters: `archived_at`, `created_at`, `id`, `updated_at`.
- `GET /referral_source_types/{id}`: Get referral source type. Filters: `archived_at`.
- ReferralSourceType fields: `id`, `name`, `referrer_type` (`Contact` | `Patient` | null), `referrers`, `subcategories` (string[]), `archived_at`, `created_at`, `updated_at`, `links`.

#### Contacts (`contacts`)

Doctors, third-party payers and other non-patient contacts.

- `GET /contacts`: List contacts. Filters: `archived_at`, `company_name`, `created_at`, `deleted_at`, `email`, `first_name`, `id`, `last_name`, `occupation`, `type_code`, `updated_at`.
- `POST /contacts`: Create contact. Body: `title`, `first_name`, `last_name`, `preferred_name`, `company_name`, `occupation`, `email`, `phone_numbers` (`[{number, phone_type}]`), `address_1`, `address_2`, `address_3`, `city`, `state`, `post_code`, `country_code`, `notes`, `provider_number`, `doctor_type` (`general_practitioner` | `specialist`), `type_code` (0/1/2 ↔ `type` "Doctor" / "3rd Party Payer" / "Standard"; the exact pairing of codes to labels is **inferred** from order).
- `GET /contacts/{id}`: Get contact. Filters: `archived_at`, `deleted_at`.
- `PATCH /contacts/{id}`: Update contact.
- `POST /contacts/{id}/archive`: Archive contact (204).
- `DELETE /contacts/{id}`: Archive contact (deprecated).
- Response-only: `id`, `country`, `type`, `phone_numbers[].normalized_number`, `archived_at`, `deleted_at`, `created_at`, `updated_at`, `links`.

#### Communications (`communications`)

- `GET /communications`: List communications (memos and the SMS/email log). Filters: `archived_at`, `category_code`, `created_at`, `id`, `letter_id`, `patient_id`, `type_code`, `updated_at`.
- `POST /communications`: Create memo communication. Records a communication and **sends nothing**. Body (`MemoCommunicationBody`, changed 2026-12-09): `patient_id`, `category_code` (`12` Memo), `type_code` (`1` SMS, `2` Email, `3` Phone call, `4` Other), `direction_code` (`1` Sent, `2` Received), `from`, `to`, `content`, `confidential`.
- `GET /communications/{id}`: Get communication. Filters: `archived_at`.
- `PATCH /communications/{id}`: Update memo communication. Since 2026-12-09 these fields are non-nullable: `category_code`, `confidential`, `content`, `direction_code`, `from`, `to`, `type_code`.
- `POST /communications/{id}/archive`: Archive memo communication (204).
- Fields (Memo variant): `id`, `patient`, `category`, `category_code`, `type`, `type_code`, `direction_code`, `direction_description`, `from`, `to`, `content`, `confidential`, `archived_at`, `created_at`, `updated_at`, `links`. The schema is `anyOf` `MemoCommunication` | `EmailCommunication` | `SmsCommunication`. The Email/SMS category enums were not visible. One value is known: `53` "Appointment time shift complete notification" (added 2026-10-27).

### 3.3 Clinical records

#### Treatment notes (`treatment_notes`)

- `GET /treatment_notes`: List treatment notes. Filters: `archived_at`, `attendee_id`, `booking_id`, `created_at`, `deleted_at`, `draft`, `id`, `patient_id`, `practitioner_id`, `treatment_note_template_id`, `updated_at`.
- `POST /treatment_notes`: Create treatment note. Body: `patient_id`, `treatment_note_template_id`, `title`, `draft` (boolean), `content`, `attendee_id`, `booking_id`.
- `GET /treatment_notes/{id}`: Get treatment note. Filters: `archived_at`, `deleted_at`.
- `PATCH /treatment_notes/{id}`: Update treatment note.
- `GET /patients/{patient_id}/treatment_notes`: List treatment notes for a patient (not deprecated).
- `POST /treatment_notes/{id}/archive`: Archive treatment note (204).
- `POST /treatment_notes/{id}/unarchive`: Unarchive treatment note (200).
- `DELETE /treatment_notes/{id}`: Archive treatment note (deprecated).
- Fields: `id`, `title`, `draft`, `finalized_at`, `author_name`, `content`, `attendee`, `booking`, `patient`, `practitioner`, `treatment_note_template`, `body_charts` (links), `pinned_at`, `archived_at`, `deleted_at`, `created_at`, `updated_at`, `links`.
- `content` = `{ sections: [{ name, description, questions: [{ name, type, answer, … }] }] }`. Body-chart questions carry `body_chart_ids` (string[]). HTML is allowed **only** in paragraph answers and is sanitised to `p`, `div`, `br`, `ul`, `ol`, `li`, `blockquote`, `h1`, `h2`, `b`, `i`, `u`, `a`. Angle brackets must be HTML-encoded, or the content may be stripped.

#### Treatment note templates (`treatment_note_templates`)

- `GET /treatment_note_templates`: List treatment note templates. Filters: `archived_at`, `created_at`, `deleted_at`, `id`, `updated_at`.
- `POST /treatment_note_templates`: Create treatment note template. Body: `name`, `content` (required), `print_settings` (`{include_patient_address, include_patient_dob, include_patient_medicare, include_patient_occupation, include_patient_reference_number, title}`).
- `GET /treatment_note_templates/{id}`: Get treatment note template. Filters: `archived_at`, `deleted_at`.
- `PATCH /treatment_note_templates/{id}`: Update treatment note template.
- `POST /treatment_note_templates/{id}/archive`: Archive treatment note template (204).
- `DELETE /treatment_note_templates/{id}`: Archive treatment note template (deprecated).

#### Body charts (`body_charts`), read-only

- `GET /body_charts`: List body charts. Filters: `archived_at`, `created_at`, `id`, `treatment_note_id`, `updated_at`.
- `GET /body_charts/{id}`: Get body chart. Filters: `archived_at`.
- Fields: `id`, `treatment_note`, `images: { thumbnail: { url, height, width }, full_size: { url } }`, `archived_at`, `created_at`, `updated_at`, `links`. Image URLs are null while processing. Fetch them **with API auth**. They answer 303 to storage, or 404.

#### Patient forms (`patient_forms`) and signatures

- `GET /patient_forms`: List patient forms. Filters: `archived_at`, `attendee_id`, `completed_at`, `created_at`, `id`, `patient_form_template_id`, `patient_id`, `updated_at`.
- `POST /patient_forms`: Create patient form. Body: `patient_id`, `patient_form_template_id` (supplies `name`, `content`, `restricted_to_practitioner` unless you override them), `attendee_id`, `business_id`, `name`, `content`, `completed`, `expired`, `email_to_patient_on_completion`, `restricted_to_practitioner`.
- `GET /patient_forms/{id}`: Get patient form. Filters: `archived_at`.
- `PATCH /patient_forms/{id}`: Update patient form.
- `POST /patient_forms/{id}/archive`: Archive patient form (204).
- `GET /attendees/{attendee_id}/patient_forms`: List patient forms for an attendee (deprecated).
- `GET /patient_forms/{patient_form_id}/signatures/{id}`: Get a signature on a patient form. Fields: `id`, `image` (string), `user`, `created_at`, `updated_at`, `links`.
- PatientForm fields: `id`, `name`, `url` (patient-facing form URL), `content`, `completed_at`, `edited_at`, `expired`, `expires_at`, `email_to_patient_on_completion`, `restricted_to_practitioner`, `attendee`, `booking`, `business`, `patient`, `patient_form_template`, `signatures`, `archived_at`, `created_at`, `updated_at`, `links`.

#### Patient form templates (`patient_form_templates`)

- `GET /patient_form_templates`: List patient form templates. Filters: `archived_at`, `created_at`, `id`, `updated_at`.
- `POST /patient_form_templates`: Create patient form template. Body: `name`, `content` (`sections[].questions[]` with `name`, `type`, `required`, `custom_field_token`, `patient_field_connection`), `email_to_patient_on_completion`, `restricted_to_practitioner`.
- `GET /patient_form_templates/{id}`: Get patient form template. Filters: `archived_at`.
- `PATCH /patient_form_templates/{id}`: Update patient form template.
- `POST /patient_form_templates/{id}/archive`: Archive patient form template (204).

### 3.4 Practice: practitioners, users, businesses, settings

#### Practitioners (`practitioners`), read-only

"You can only create appointments for practitioners (not for users)." Every practitioner has a user, but not every user is a practitioner.

- `GET /practitioners`: List active practitioners. Filters (all practitioner lists): `active`, `created_at`, `id`, `show_in_online_bookings`, `updated_at`, `user_id`.
- `GET /practitioners/inactive`: List inactive practitioners.
- `GET /practitioners/{id}`: Get practitioner.
- `GET /appointment_types/{appointment_type_id}/practitioners`: List practitioners offering an appointment type.
- `GET /appointment_types/{appointment_type_id}/practitioners/inactive`: List inactive practitioners for an appointment type.
- `GET /businesses/{business_id}/practitioners`: List practitioners at a business.
- `GET /businesses/{business_id}/practitioners/inactive`: List inactive practitioners at a business.
- Fields: `id`, `title`, `first_name`, `last_name`, `display_name`, `label`, `designation`, `description`, `active`, `show_in_online_bookings`, `user`, `default_appointment_type`, `appointment_types`, `appointments`, `invoices`, `practitioner_reference_numbers` (links), `created_at`, `updated_at`, `links`.

#### Practitioner reference numbers (`practitioner_reference_numbers`)

Provider numbers per practitioner and business.

- `GET /practitioner_reference_numbers`: List practitioner reference numbers. Filters: `business_id`, `created_at`, `id`, `practitioner_id`, `reference_number`, `updated_at`.
- `POST /practitioner_reference_numbers`: Create practitioner reference number. Body: `practitioner_id`, `business_id`, `name`, `reference_number`.
- `GET /practitioner_reference_numbers/{id}`: Get practitioner reference number.
- `PATCH /practitioner_reference_numbers/{id}`: Update practitioner reference number.
- `DELETE /practitioner_reference_numbers/{id}`: Delete practitioner reference number (204).
- `GET /practitioners/{practitioner_id}/practitioner_reference_numbers`: List reference numbers for a practitioner (deprecated).
- Fields: `id`, `name`, `reference_number`, `business`, `practitioner`, `created_at`, `updated_at`, `links`.

#### Users (`users`), read-only

- `GET /user`: Get the user who owns the API key (use it to verify a key and the shard).
- `GET /users`: List users. Filters: `created_at`, `id`, `updated_at`.
- `GET /users/{id}`: Get user.
- Fields: `id`, `title`, `first_name` (≤50), `last_name`, `email`, `phone_numbers`, `role` (`administrator` | `bookkeeper` | `power receptionist` | `practitioner` | `receptionist` | `scheduler`), `active`, `user_active`, `time_zone`, `time_zone_identifier`, `created_at`, `updated_at`, `links`.

#### Businesses (`businesses`)

A business is a clinic location.

- `GET /businesses`: List businesses. Filters: `appointment_type_ids`, `archived_at`, `created_at`, `updated_at`, `id`, `show_in_online_bookings`.
- `POST /businesses`: Create business. Body: `business_name`, `display_name`, `address_1`, `address_2`, `city`, `state`, `post_code`, `country_code`, `time_zone`, `time_zone_identifier`, `contact_information`, `email_reply_to`, `website_address`, `additional_information` (≤5000), `additional_invoice_information` (≤5000), `business_registration_name`, `business_registration_value`, `appointment_reminders_enabled`, `appointment_type_ids`, `show_in_online_bookings`, `logo` (base64, write-only), `logo_height`, `remove_logo`.
- `GET /businesses/{id}`: Get business. Filters: `archived_at`.
- `PATCH /businesses/{id}`: Update business.
- `POST /businesses/{id}/archive`: Archive business (204).
- `POST /businesses/{id}/unarchive`: Unarchive business (200).
- `DELETE /businesses/{id}`: Archive business (deprecated).
- Response-only: `id`, `label`, `country`, `appointments`, `practitioners` (links), `archived_at`, `created_at`, `updated_at`, `links`.

#### Settings

- `GET /settings`: Get account settings. "Only accessible to users with a role that can view settings." Top-level objects: `account` (`id`, `name`, `subdomain`, `country`, `country_code`, `currency_symbol`, `email_from`, `time_zone_support`, `compliance`, …), `calendar`, `documents_and_printing`, `integrations` (`mail_chimp`, `medipass`, `xero`), `online_bookings` (enabled, policy, limits, `practitioner_order`, analytics ids, …), `online_payments` (`activated`), `patient_custom_fields_definition` (`sections`), `patient_privacy`, `reminders`, `sms`, `terminology`, `wait_list`.
- `GET /settings/public`: Get public settings (any authenticated user). The schema was collapsed on the page and its fields were not captured.

### 3.5 Billing and stock

#### Billable items (`billable_items`)

- `GET /billable_items`: List billable items. Filters: `archived_at`, `created_at`, `id`, `tax_id`, `updated_at`.
- `POST /billable_items`: Create billable item. Body: `name` (≤255), `item_code` (≤100), `item_type` (`Product` | `Service` | `Other`), `price` (decimal string), `tax_id`.
- `GET /billable_items/{id}`: Get billable item. Filters: `archived_at`.
- `PATCH /billable_items/{id}`: Update billable item.
- `POST /billable_items/{id}/archive`: Archive billable item (204).
- `DELETE /billable_items/{id}`: Archive billable item (deprecated).
- Fields: request fields plus `id`, `tax`, `concession_prices` (links), `archived_at`, `created_at`, `updated_at`, `links`.

#### Concession types (`concession_types`) and concession prices (`concession_prices`)

- `GET /concession_types`: List concession types. Filters: `archived_at`, `created_at`, `id`, `updated_at`.
- `POST /concession_types`: Create concession type. Body: `name` (≤80).
- `GET /concession_types/{id}`: Get concession type. Filters: `archived_at`.
- `PATCH /concession_types/{id}`: Update concession type.
- ConcessionType fields: `id`, `name`, `concession_prices` (links), `archived_at`, `created_at`, `updated_at`, `links`. There is no archive or delete endpoint.
- `GET /concession_prices`: List concession prices. Filters: `billable_item_id`, `concession_type_id`, `created_at`, `id`, `updated_at`.
- `POST /concession_prices`: Create concession price (billable item × concession type). Body: `billable_item_id`, `concession_type_id`, `price`.
- `GET /concession_prices/{id}`: Get concession price.
- `PATCH /concession_prices/{id}`: Update concession price (`price` only).
- ConcessionPrice fields: `id`, `billable_item`, `concession_type`, `price`, `created_at`, `updated_at`, `links`. There is no delete endpoint.

#### Taxes (`taxes`)

- `GET /taxes`: List taxes. Filters: `created_at`, `id`, `updated_at`.
- `POST /taxes`: Create tax. Body: `name`, `rate` (decimal string), `amount` (deprecated).
- `GET /taxes/{id}`: Get tax.
- `PATCH /taxes/{id}`: Update tax.
- `DELETE /taxes/{id}`: Delete tax (204; not deprecated).
- Fields: `id`, `name`, `rate`, `amount` (deprecated), `created_at`, `updated_at`, `links`.

#### Invoices (`invoices`), read-only

- `GET /invoices`: List invoices. Filters: `appointment_id`, `archived_at`, `attendee_id`, `business_id`, `closed_at`, `created_at`, `deleted_at`, `id`, `issue_date`, `number`, `original_invoice_id`, `patient_id`, `practitioner_id`, `status`, `updated_at`.
- `GET /invoices/{id}`: Get invoice. Filters: `archived_at`, `deleted_at`.
- `GET /appointments/{appointment_id}/invoices`: List invoices for an appointment (not deprecated).
- `GET /patient_cases/{patient_case_id}/invoices`: List invoices for a patient case.
- `GET /attendees/{attendee_id}/invoices`: List invoices for an attendee (deprecated).
- `GET /patients/{patient_id}/invoices`: List invoices for a patient (deprecated).
- `GET /practitioners/{practitioner_id}/invoices`: List invoices for a practitioner (deprecated).
- Fields: `id`, `number` (integer), `issue_date` (date), `status` (`10` Open, `20` Paid, `30` Closed, `40` Open credit), `status_description`, `calculation_method` (`1` Legacy, `2` Tax exclusive, `3` Tax inclusive), `calculation_method_description`, `net_amount`, `tax_amount`, `discounted_amount`, `total_amount` (decimal strings), `invoice_to`, `notes`, `patient_extra_information`, `online_payment_url`, `closed_at`, `attendee`, `booking`, `business`, `patient`, `practitioner`, `original_invoice`, `reversed_invoices`, `invoice_items`, `signature` (links), `appointment` (deprecated), `archived_at`, `deleted_at`, `created_at`, `updated_at`, `links`.

#### Invoice items (`invoice_items`), read-only

- `GET /invoice_items`: List invoice items. Filters: `archived_at`, `created_at`, `deleted_at`, `id`, `invoice_id`, `source_item_id`, `updated_at`.
- `GET /invoice_items/{id}`: Get invoice item. Filters: `archived_at`, `deleted_at`.
- `GET /invoices/{invoice_id}/invoice_items`: List items of an invoice (deprecated; use the `invoice_id` filter).
- Fields: `id`, `invoice`, `billable_item`, `product`, `name`, `code`, `quantity`, `unit_price`, `discount_percentage`, `discounted_amount`, `is_monetary_discount`, `net_price`, `tax_name`, `tax_rate`, `tax_amount` (deprecated), `total_including_tax` (**number**, not a string), `concession_type_name`, `archived_at`, `deleted_at`, `created_at`, `updated_at`, `links`.

#### Payments

- **No payments endpoint is documented** in the current portal or the 2022 repo. Payment state is visible only through `invoice.status` (Paid / Open credit), `invoice.online_payment_url` and the invoice amounts. Third-party MCP servers that advertise "payments" tools (§6) are calling undocumented routes or describing something else (**inferred**).

#### Products (`products`)

- `GET /products`: List products. Filters: `archived_at`, `created_at`, `id`, `name`, `tax_id`, `updated_at`.
- `POST /products`: Create product. Body: `name`, `item_code`, `serial_number`, `price`, `price_includes_tax` (only with the Legacy tax calculation method; then `tax_id` is required), `tax_id`, `cost_price`, `stock_level`, `product_supplier_id`, `notes`.
- `GET /products/{id}`: Get product. Filters: `archived_at`.
- `PATCH /products/{id}`: Update product.
- `POST /products/{id}/archive`: Archive product (204).
- `DELETE /products/{id}`: Archive product (deprecated).
- Response-only: `id`, `price_ex_tax`, `price_including_tax`, `product_supplier`, `stock_adjustments`, `tax` (links), `archived_at`, `created_at`, `updated_at`, `links`.

#### Product suppliers (`product_suppliers`)

- `GET /product_suppliers`: List product suppliers. Filters: `created_at`, `id`, `name`, `updated_at`.
- `POST /product_suppliers`: Create product supplier. Body: `name`.
- `GET /product_suppliers/{id}`: Get product supplier.
- `PATCH /product_suppliers/{id}`: Update product supplier.
- `DELETE /product_suppliers/{id}`: Delete product supplier (204).
- Fields: `id`, `name`, `created_at`, `updated_at`, `links`.

#### Stock adjustments (`stock_adjustments`)

These are append-only. There is no update, archive or delete.

- `GET /stock_adjustments`: List stock adjustments. Filters: `archived_at`, `created_at`, `id`, `product_id`, `updated_at`.
- `POST /stock_adjustments`: Create stock adjustment. Body: `product_id`, `quantity`, `adjustment_type`, `notes`. Positive quantities need an increase type (`Stock Purchase`, `Returned`, `Other`). Negative quantities need a decrease type (`Damaged`, `Out of Date`, `Item Sold`, `Other`, `Correction`).
- `GET /stock_adjustments/{id}`: Get stock adjustment. Filters: `archived_at`.
- Fields: `id`, `product`, `user`, `quantity`, `adjustment_type`, `notes`, `archived_at`, `created_at`, `updated_at`, `links`.

### 3.6 Things that do not exist (so the SDK should not invent them)

- No payments, receipts, letters, waitlist, SMS-send, email-send, account-credit or webhook-subscription endpoints. The `letter_id` filter on communications implies letters exist in the product but are not exposed.
- No standalone "online booking" write endpoint. Online booking is configured in `/settings` and consumed through `available_times`. Appointments are created via POST `/individual_appointments` or POST `/attendees`.
- No OAuth. Auth is per-user API keys only.
- No bulk or batch endpoints and no `include=` / embed expansion.

### 3.7 Legacy URLs worth knowing

The ones in the 2022 repo were dropped from the portal and are not counted as endpoints above. Treat them as unsupported (**inferred**). Use `q[]` with `archived_at:*`, `cancelled_at:*` and `deleted_at` filters instead.

- GET /patients/archived, GET /patients/deleted
- GET /individual_appointments/cancelled, GET /individual_appointments/deleted, GET /group_appointments/deleted
- GET /attendees/cancelled, GET /attendees/deleted
- GET /invoices/deleted (and nested …/invoices/deleted under appointments, patients, practitioners), GET /invoice_items/deleted, GET /invoice/{id}/invoice_items/deleted
- GET /medical_alerts/deleted, GET /patients/{id}/medical_alerts/deleted
- GET /treatment_notes/deleted, GET /treatment_note_templates/deleted, GET /unavailable_blocks/deleted
- GET /appointment_types/archived
- PUT on every update route (now PATCH)

---

## 4. Webhooks

**None.** Neither the current portal (no webhook resource, guide or changelog mention) nor the archived repo documents webhooks or any push mechanism. The ecosystem confirms it: Pipedream's Cliniko triggers are polling, Unified.to advertises "virtual webhooks", and Zapier staff pointed users to "Webhooks by Zapier" plus polling. For change detection, poll each list endpoint with `q[]=updated_at:>LAST_SYNC` and `sort=updated_at`. Add `q[]=archived_at:*` / `q[]=cancelled_at:*` to see archivals and cancellations, which also bump `updated_at` (**inferred**). Stay within 200 requests/min/user.

---

## 5. Quirks (each: what happens → consequence for the SDK)

1. **The shard is inside the API key** (`…-au2`), and the wrong host fails → derive the base URL from the key suffix, validate it with `/^\w{2}\d{1,2}$/i`, and allow a host override. Do not hard-code a shard list (au4, au5, uk2, uk3 and us1 were added after 2022).
2. **A key with no suffix means `au1`**, and `api.cliniko.com` is an alias of `api.au1.cliniko.com` → default to `au1` for bare keys and always build the explicit-shard host.
3. **Basic auth uses the key as username and an empty password**, with or without the shard suffix → send `base64(key + ":")`, keeping the full key is fine, and never log the header.
4. **`User-Agent` must be `Name (email)`**, or requests "may be automatically blocked" → make vendor name and contact email required client options, and validate the format at construction.
5. **IDs are strings holding 64-bit integers** (e.g. `"507944033264337974"` > 2^53) → type every id as `string` in TypeScript, never `Number()` them, and if raw JSON could contain numeric ids (older payloads did), parse with a bigint-safe reviver.
6. **Money and quantities are decimal strings** (`"price": "120.00"`), but `invoice_item.total_including_tax` is a JSON number → model them as strings (or a Decimal type), and do not assume consistency across fields.
7. **Rate limit is 200 req/min per user**, shared across all that user's keys and apps. A 429 carries `X-RateLimit-Reset` (epoch seconds) → implement a client-side token bucket keyed by user, and on 429 sleep until the reset time before retrying.
8. **Relations come back as `{ "links": { "self": URL } }`, not ids or embedded objects** → provide helpers that extract the id from `links.self` and follow links lazily. Expect N+1 request patterns, so budget for the rate limit.
9. **Lists hide archived (and cancelled) records by default**. You see them only by filtering `archived_at:*` / `cancelled_at:*` → expose `includeArchived` / `includeCancelled` options that add these filters, and default to off.
10. **"DELETE" mostly means archive**. On 13 resources `DELETE` is deprecated and archives (204). Only 6 resources have a real delete → the SDK's `delete()` should map to `POST …/archive` where that exists, and the true-delete method should be named distinctly.
11. **Cancelling is a `PATCH …/cancel` with a mandatory integer `cancellation_reason`**, returns 204 with no body, and only individual appointments and group-appointment attendees can be cancelled → use an enum for the reason codes, expose `apply_to_repeats`, re-fetch after cancel if the caller needs the updated record, and route individual-appointment cancels to the appointment endpoint, not the attendee.
12. **Updates are `PATCH` (partial)**. Old docs used `PUT`, and the portal documents only PATCH → generate PATCH with `Partial<Body>`. Note that some fields reset to defaults when sent as `null` (`ends_at: null` → type duration).
13. **All date-times are UTC `Z`**, but daily-availability hours are local `"HH:MM"` strings and the `available_times` date window is evaluated in the account's time zone → keep UTC types for timestamps, a separate local-time type for availability, and document the tz caveat on `from`/`to`.
14. **`available_times` needs both `from` and `to`**, at most 7 days apart and not in the past (account tz) → chunk longer ranges into 7-day windows client-side, and clamp `from` to "today".
15. **Time zone writes**: sending `time_zone` (label) wins over `time_zone_identifier`, and an identifier alone may map to a different label. Patients use an IANA string in `time_zone` → document the per-resource meaning and prefer sending one field only.
16. **Filter syntax is `field:opvalue` inside repeated `q[]`**, operators differ by type, list values use commas, and `%` must be escaped as `%25` for `~~` → build filters with a typed builder (per-endpoint allowed fields) that handles encoding, rather than raw strings.
17. **Sorting uses `sort=a,b:desc`; `order` is deprecated** → only emit `sort`.
18. **Pagination**: max `per_page` 100, `next` is absent on the last page, and `total_entries` is present → paginate by following `links.next`, and expose async iterators.
19. **The 422 error body shape is undocumented** → keep the raw body, and expose `status`, `body` and a best-effort `message`.
20. **`telehealth_url` is always populated**, even when the appointment type has telehealth off. The attendee's URL is the **patient** link and works for anyone who has it. The appointment URL is the practitioner/admin link → check `appointment_type.telehealth_enabled` before surfacing a link, and treat attendee telehealth URLs as secrets.
21. **Attachment upload is a 3-step S3 flow**, with async processing (`processing_completed`) and an empty `filename` until processing finishes → provide a single `uploadAttachment()` helper that does presign → S3 multipart → create → optional poll, with no API auth on the S3 request (**inferred**).
22. **Body-chart and attachment content URLs need API auth and answer 303 to storage** → follow the redirect manually, or with auth on the first hop only, and do not forward the Authorization header to the storage host.
23. **Communications POST/PATCH create or edit memos only, and do not send SMS or email** → name the SDK method `createMemo`, not `send`.
24. **Invoices, invoice items, practitioners, users, services, daily availabilities and bookings are read-only, and there is no payments API** → do not generate create/update methods for them. Keep any MCP tool for "take a payment" out of scope.
25. **The official OpenAPI spec is published** (`/_bundle/openapi.json?download`) and changes often (68 changelog entries 2025-01 to 2026-12, e.g. 2026-12-09 tightened memo nullability) → generate types from the bundle in CI, pin a snapshot, and diff it on update.
26. **Many nested list routes are deprecated** (e.g. `/patients/{id}/invoices`, `/invoices/{id}/invoice_items`, `/patients/{id}/medical_alerts`) in favour of top-level lists with an id filter → implement nested helpers as top-level list + filter.
27. **`Booking` is a `oneOf` of individual appointment, group appointment and unavailable block, with no documented discriminator** (and `PatientAttachment` and `Communication` are unions too) → write type guards based on distinguishing fields.
28. **Keys are per user with that user's permissions** (e.g. `/settings` requires a settings-capable role), and only users who switched on "Allow yourself to create and use API keys" can make keys → surface 403 clearly, and call GET `/user` at setup to show whose key it is and its role.
29. **Old repo routes (`/patients/deleted`, `/attendees/cancelled`, `PUT …`) are gone from the docs** → do not generate them. If a user needs deleted records, try `q[]=deleted_at:*` and test it.
30. **Patient `gender`, `country`, `reminder_type` and attendee/appointment `email_reminder_sent` / `sms_reminder_sent` are deprecated** → mark them `@deprecated` in types, and write `sex` / `gender_identity`, `country_code` and the `*_communication_channels` arrays instead.

---

## 6. Landscape (as of 2026-12-12)

### Official

- **No official Cliniko SDK, CLI or MCP server exists.** I found none from Cliniko / Red Guava on the docs portal, cliniko.com, npm, PyPI, RubyGems or GitHub. Third parties state the same: Carly's article (2026-07-19) says the community MCP server is "not built or endorsed by Cliniko" and that Cliniko "has not shipped its own AI". Official developer assets are:
  - the docs portal https://docs.api.cliniko.com with a downloadable **OpenAPI 3 bundle** (JSON/YAML; the best starting point for codegen);
  - the archived docs repo `redguava/cliniko-api` (78 stars, 512 commits, archived 2025-05-15, docs unmaintained since 2022-11-15);
  - a Google Group (cliniko-api) and status page status.cliniko.com.

### Third-party SDKs and clients

| Package / repo | Ecosystem | Version / date | Notes |
|---|---|---|---|
| `cliniko` (hagen/cliniko-js) | npm | 0.0.33, last publish 2018-07-16 (33 versions, first 2017-12-06) | "Cliniko API wrapper", stale |
| `cliniko-api-client` (cryptoleek-eth) | npm | 1.0.2, 2025-08-27 (2 versions) | "TypeScript client for Cliniko API with full type safety", MIT |
| `@pipedream/cliniko` | npm | 0.2.0, 2025-04-08 | Pipedream components, not a general SDK |
| `github.com/BenKluwe/cliniko-api-client` | Go | not read (search result only) | |
| limx0/cliniko-python | GitHub (Python) | 0 stars, 1 commit | not on PyPI |
| kevinglasson/cliniko-py | GitHub | "Placeholder" (search result only) | |
| clinikapi/sdk | GitHub | **not read** (fetch-service rate limit twice) | unknown whether it targets Cliniko |
| PyPI `cliniko`, `cliniko-api`, `cliniko-sdk`, `pycliniko` | PyPI | not found (404) | |
| RubyGems `cliniko`, `cliniko-api`, `cliniko_api` | RubyGems | not found | |

### CLI

- **None found** (no `cliniko-cli` on npm, and no CLI on PyPI or GitHub search).

### MCP servers and hosted gateways (all community or commercial, none official)

| Name | Type | Details |
|---|---|---|
| BoabAI/mcp-cliniko | local, TypeScript, MIT | 27 tools (patients, appointments incl. cancel and available times, invoices, "payments", products, taxes, cases, test-data). Auth: `CLINIKO_API_KEY`. Stars not shown. Listed on Glama ("Maintained") and LobeHub. Its "payments" tools target an undocumented API area. |
| andymillar84-cyber/mcp-cliniko | local, TypeScript, MIT | 27 tools, `CLINIKO_API_KEY`. Glama marks it "Inactive" (apparently a copy of the above) |
| yasboop/new-cliniko-mcp | local, Python | 10 tools (patients, appointments), API key in `.env`. About 10 stars per mcpmarket.com |
| PyPI `cliniko-mcp-server` | Python package | 0.1.1 and 0.1.0 both 2026-03-27, maintainer `jarrydhennequin`, no repo link, Python ≥3.11 |
| io.usefulapi/cliniko (m190/usefulapi-mcp) | hosted, `https://cliniko.usefulapi.io/mcp` (Streamable HTTP) | 17 tools (15 read, create appointment, create patient). First seen 2026-07-18. Glama showed it **unhealthy** (last test 2026-10-01). 0 stars |
| cotlet-connect/cliniko-mcp ("Cliniko by Cotlet") | hosted `cotlet.dev/mcp/v1` | Drives the Cliniko **web UI in a cloud browser** (34 tools, mostly generic browser tools), no Cliniko API key. Claims `pip install cliniko-mcp`, but that package is **not on PyPI** (404). 0 stars |
| Pipedream | hosted MCP `remote.mcp.pipedream.net/v3`, app `cliniko` | 1 action (Get Patient) + 3 polling triggers (new appointment updated, new booking created, new contact created) |
| Unified.to | unified API + MCP | Cliniko mapped to Patient, Practitioner, Location, Appointment, Slot, Encounter, Document, Invoice, Tax rate, Item objects, plus passthrough. "Virtual webhooks" |
| Carly (usecarly.com) | commercial hosted assistant/MCP | uses the customer's Cliniko API key. AI agents from $35/month |
| Make | verified partner app by Synergetic GmbH | triggers (new/updated appointments, contacts, invoices, patients) and archive actions. No MCP mention captured |
| APIANT | integration platform | lists Cliniko connections and an "MCP server" page (not read in detail) |
| **Zapier** | none | no native Cliniko app. Zapier staff (2022-04-28): "we don't currently offer a Cliniko integration". So no Zapier MCP for Cliniko (inferred from that and the absence of any zapier.com/apps/cliniko page in search) |
| **Composio** | none found | no Cliniko toolkit in search results |

**Conclusion:** As of December 2026 Cliniko has **no official MCP server, SDK or CLI**. The only official developer artefacts are the REST docs, the OpenAPI bundle and an archived docs repo. Community MCP servers are small, unaffiliated and mostly early-stage (0 to 10 stars, several inactive or unhealthy), and the general-purpose TS client `cliniko-api-client` is a single 2025 release.

---

## 7. Free trial and API access

- **Length: 30 days.** cliniko.com/pricing: "free to try for the first 30 days". FAQ: "Free for 30 days". Help article "Create an account": "our free 30-day trial". Partner promotions offer 60 to 90 days (e.g. APA, BACP, Physio Network, ESSA pages in search results).
- **No card needed to start.** "You don't even need to enter any payment details!" Without a card the account closes itself at the end of the trial. Some features stay locked until a card is entered, e.g. Telehealth.
- **API access is included.** The official API docs say verbatim: "To obtain an API key for testing, sign up for a free trial and go to the 'My Info' link", then "Manage API keys", and "If you need your trial extended just let us know." The FAQ says "Your Cliniko trial is exactly the same as the full version", and the help article says it includes "all of the features that a 'real' account includes". One documented limit: trial accounts have restricted **file storage** for patient attachments.
- Pricing pages do not mention the API in the trial. That API access is available on all paid plans is **inferred** from "Every Cliniko feature" being included in all subscriptions.

---

## 8. Sources (every URL read)

Official docs portal (via fetch tool; direct download was blocked by the network proxy):
- https://docs.api.cliniko.com/ (intro: auth, UA, errors, rate limits, pagination, filtering, ordering; read three times with different prompts)
- https://docs.api.cliniko.com/openapi
- https://docs.api.cliniko.com/_bundle/openapi.yaml?download (truncated at 120k chars; `components` only)
- https://docs.api.cliniko.com/_bundle/openapi.json?download (truncated; `components` only)
- https://docs.api.cliniko.com/openapi/patient (the full operation list for all resources came from this page's sidebar render; read twice)
- https://docs.api.cliniko.com/openapi/individual-appointment
- https://docs.api.cliniko.com/openapi/attendee
- https://docs.api.cliniko.com/openapi/patient-attachment
- https://docs.api.cliniko.com/openapi/treatment-note
- https://docs.api.cliniko.com/openapi/group-appointment
- https://docs.api.cliniko.com/openapi/appointment-type
- https://docs.api.cliniko.com/openapi/booking
- https://docs.api.cliniko.com/openapi/unavailable-block
- https://docs.api.cliniko.com/openapi/available-time
- https://docs.api.cliniko.com/openapi/invoice
- https://docs.api.cliniko.com/openapi/invoice-item
- https://docs.api.cliniko.com/openapi/business
- https://docs.api.cliniko.com/openapi/practitioner
- https://docs.api.cliniko.com/openapi/billable-item
- https://docs.api.cliniko.com/openapi/patient-case
- https://docs.api.cliniko.com/openapi/patient-form
- https://docs.api.cliniko.com/openapi/contact
- https://docs.api.cliniko.com/openapi/communication (read twice)
- https://docs.api.cliniko.com/openapi/patient-form-template
- https://docs.api.cliniko.com/openapi/medical-alert
- https://docs.api.cliniko.com/openapi/product
- https://docs.api.cliniko.com/openapi/stock-adjustment
- https://docs.api.cliniko.com/openapi/treatment-note-template
- https://docs.api.cliniko.com/openapi/user
- https://docs.api.cliniko.com/openapi/product-supplier
- https://docs.api.cliniko.com/openapi/recall
- https://docs.api.cliniko.com/openapi/recall-type
- https://docs.api.cliniko.com/openapi/relationship
- https://docs.api.cliniko.com/openapi/concession-price
- https://docs.api.cliniko.com/openapi/concession-type
- https://docs.api.cliniko.com/openapi/unavailable-block-type
- https://docs.api.cliniko.com/openapi/signature
- https://docs.api.cliniko.com/openapi/body-chart
- https://docs.api.cliniko.com/openapi/daily-availability
- https://docs.api.cliniko.com/openapi/availability-block
- https://docs.api.cliniko.com/openapi/appointment-type-billable-item
- https://docs.api.cliniko.com/openapi/appointment-type-product
- https://docs.api.cliniko.com/openapi/settings
- https://docs.api.cliniko.com/openapi/referral-source
- https://docs.api.cliniko.com/openapi/referral-source-type
- https://docs.api.cliniko.com/openapi/service
- https://docs.api.cliniko.com/openapi/tax
- https://docs.api.cliniko.com/openapi/practitioner-reference-number
- https://docs.api.cliniko.com/guides/urls
- https://docs.api.cliniko.com/guides/time_zone_support
- https://docs.api.cliniko.com/guides/telehealth_links
- https://docs.api.cliniko.com/guides/uploading_patient_attachments
- https://docs.api.cliniko.com/changelog
- https://docs.api.cliniko.com/changelog.rss
- https://docs.api.cliniko.com/changelog/2026-12-09-073536
- https://docs.api.cliniko.com/changelog/2026-10-27-233108

Archived GitHub repo (markdown read locally from a clone; nothing executed):
- https://github.com/redguava/cliniko-api (repo page)
- https://github.com/redguava/cliniko-api.git (clone: `readme.md` at HEAD and at commit 10cce8b; `sections/*.md` (37 files); `guides/sharding.md`, `guides/uploading_patient_attachments.md`, `guides/telehealth_links.md`, `guides/custom_patient_buttons.md`)
- https://raw.githubusercontent.com/redguava/cliniko-api/main/readme.md
- https://raw.githubusercontent.com/redguava/cliniko-api/master/README.md (404)
- https://api.github.com/repos/redguava/cliniko-api (blocked by the session's GitHub settings)

Cliniko product and help pages:
- https://cliniko.com/pricing/
- https://www.cliniko.com/faq/
- https://help.cliniko.com/en/articles/984724-create-an-account
- https://help.cliniko.com/en/articles/1023957-generate-a-cliniko-api-key

Landscape:
- https://registry.npmjs.org/cliniko, https://registry.npmjs.org/cliniko-api-client, https://registry.npmjs.org/@pipedream%2fcliniko (and 404s for cliniko-mcp, mcp-cliniko, cliniko-mcp-server, @cliniko/sdk, cliniko-sdk, cliniko-cli)
- https://pypi.org/pypi/cliniko-mcp-server/json, https://pypi.org/project/cliniko-mcp-server (and 404s for cliniko, cliniko-mcp, cliniko-python, cliniko-api, pycliniko, mcp-cliniko, cliniko-sdk)
- https://rubygems.org/api/v1/gems/cliniko.json, …/cliniko-api.json, …/cliniko_api.json (not found)
- https://www.jsdelivr.com/package/npm/cliniko-api-client
- https://npmmirror.com/package/cliniko (empty)
- https://www.npmjs.com/package/@pipedream/cliniko (fetch failed)
- https://github.com/cotlet-connect/cliniko-mcp
- https://github.com/limx0/cliniko-python
- https://github.com/clinikapi/sdk (not readable: fetch-service rate limit, twice)
- https://glama.ai/mcp/servers/BoabAI/mcp-cliniko
- https://glama.ai/mcp/servers/andymillar84-cyber/mcp-cliniko
- https://glama.ai/mcp/servers/yasboop/new-cliniko-mcp
- https://glama.ai/mcp/connectors/io.usefulapi/cliniko
- https://glama.ai/mcp/connectors/dev.cotlet/cliniko
- https://mcpmarket.com/server/cliniko
- https://pipedream.com/apps/cliniko.md
- https://unified.to/integrations/cliniko
- https://www.make.com/integrations/cliniko
- https://www.usecarly.com/blog/cliniko-ai/
- https://community.zapier.com/how-do-i-3/integration-with-cliniko-15361
- Web searches (results pages only): "Cliniko MCP server"; "cliniko API SDK npm OR pypi OR rubygems OR github client library"; "Cliniko free trial API access how many days trial"; "Zapier Cliniko integration MCP"; "Composio Cliniko toolkit"; "Pipedream Cliniko app integration"; "\"cliniko\" package npmjs.com"; "\"cliniko\" pypi.org project python"; "cliniko gem rubygems OR cliniko CLI command line"; "Cliniko official AI MCP connector announcement 2026 Claude ChatGPT"; "zapier.com apps cliniko integrations triggers actions"; "help.cliniko.com generate API key …"; "Cliniko API webhooks support"; "cliniko" (zapier.com, composio.dev); "github cliniko mcp server typescript OR python stars".

---

## 9. SDK helper functions

Exported from the package root of `cliniko-sdk` 0.2.0 and used by cliniko-mcp and cliniko-cli. Behaviour is the same in both editions.

TypeScript:

```ts
formatError(err: unknown): string;               // "Cliniko API error on GET /patients: ..." for a ClinikoError, else the message
redact<T>(value: T, opts?: { contact?: boolean; clinical?: boolean }): T;   // hides contact details and clinical notes unless asked
slimPatient(p: Patient): { id; name; first_name; last_name; date_of_birth; email; patient_phone_numbers; archived_at; updated_at };
slimAppointment(a: IndividualAppointment): { id; starts_at; ends_at; patient_name; patient_id; practitioner_id; appointment_type_id; business_id; arrived; did_not_arrive; cancelled_at; cancellation_reason; notes; telehealth_url };
reasonCode(v: string | number): CancellationReasonCode;   // "sick", "away", "work", "better", "worse", "other" or a code
isId(v: string): v is Id;                        // digits only, safe to put in a path
```

Python, from `cliniko_sdk`:

```python
format_error(err: BaseException) -> str
parse_iso(text: str) -> datetime
redact(value, *, contact=False, clinical=False)
slim_patient(p); slim_appointment(a); reason_code(v); is_id(v)
```
