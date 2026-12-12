import { test } from "node:test";
import assert from "node:assert/strict";
import { Cliniko, ClinikoError, basicAuth, buildQuery, idFromLink, parseApiKey, pathId, q } from "../src/index.js";
import { parseJson } from "../src/json.js";
import { BASE, KEY, UA, cliniko, list, path, query } from "./helpers.js";

test("the key's suffix picks the region, and old keys without one use au1", () => {
  assert.deepEqual(parseApiKey("abc-uk2"), { shard: "uk2", baseUrl: "https://api.uk2.cliniko.com/v1" });
  assert.equal(parseApiKey("abc-CA1").shard, "ca1");
  assert.equal(parseApiKey("abcdef").shard, "au1");
  assert.equal(parseApiKey("abc-notashard").shard, "au1");
  assert.equal(basicAuth("k1"), "Basic " + Buffer.from("k1:").toString("base64"));
});

test("a User-Agent with a contact email is required, as Cliniko asks", () => {
  const prev = process.env.CLINIKO_USER_AGENT;
  delete process.env.CLINIKO_USER_AGENT;
  try {
    assert.throws(() => new Cliniko({ apiKey: KEY }), /User-Agent/);
    assert.throws(() => new Cliniko({ apiKey: KEY, userAgent: "curl/8" }), /App name/);
    assert.equal(new Cliniko({ apiKey: KEY, appName: "My app", contactEmail: "me@example.com" }).http.userAgent, "My app (me@example.com)");
    assert.throws(() => new Cliniko({ userAgent: UA, apiKey: "" }), /key/i);
  } finally {
    if (prev !== undefined) process.env.CLINIKO_USER_AGENT = prev;
  }
});

test("requests go to the key's region with Basic auth, Accept and User-Agent", async () => {
  const { c, calls } = cliniko([{ body: { id: "1", first_name: "Ana" } }]);
  const me = await c.me();
  assert.equal(me.first_name, "Ana");
  assert.equal(calls[0]!.url, `${BASE}/user`);
  assert.equal(calls[0]!.headers.Authorization, basicAuth(KEY));
  assert.equal(calls[0]!.headers["User-Agent"], UA);
  assert.equal(calls[0]!.headers.Accept, "application/json");
  assert.equal(calls[0]!.headers["Content-Type"], undefined);
});

test("64-bit ids survive JSON parsing as exact strings", () => {
  const r = parseJson<{ id: unknown; n: number; s: string; list: unknown[] }>(
    '{"id": 1234567890123456789, "n": 42, "s": "9007199254740993 in text", "list": [9007199254740993, -1.5e3]}',
  );
  assert.equal(r.id, "1234567890123456789");
  assert.equal(r.n, 42);
  assert.equal(r.s, "9007199254740993 in text");
  assert.deepEqual(r.list, ["9007199254740993", -1500]);
});

test("ids are checked before they go into a path", () => {
  assert.equal(pathId("1234567890123456789"), "1234567890123456789");
  assert.equal(pathId(42), "42");
  assert.throws(() => pathId("12/../../user"), /Not a Cliniko id/);
  assert.throws(() => pathId(2 ** 60), /precision/);
  assert.equal(idFromLink({ links: { self: `${BASE}/patients/77` } }), "77");
  assert.equal(idFromLink(`${BASE}/practitioners/5/`), "5");
  assert.equal(idFromLink(null), undefined);
});

test("filters become repeated q[] with Cliniko's operators, and per_page is capped at 100", () => {
  const qs = decodeURIComponent(
    buildQuery({
      filters: [...q.between("starts_at", new Date("2026-12-01T00:00:00.000Z"), new Date("2026-12-02T00:00:00Z")), q.eq("practitioner_id", ["1", "2"]), q.like("last_name", "Sm%th")],
      sort: "starts_at:desc",
      perPage: 500,
      includeArchived: true,
    }),
  );
  assert.equal(
    qs,
    "q[]=starts_at:>=2026-12-01T00:00:00Z&q[]=starts_at:<=2026-12-02T00:00:00Z&q[]=practitioner_id:=1,2&q[]=last_name:~~Sm%th&q[]=archived_at:*&sort=starts_at:desc&per_page=100",
  );
  assert.throws(() => q.eq("name; drop", "x"), /Bad filter field/);
});

test("lists follow links.next, stop at max, and count reads total_entries", async () => {
  const { c, calls } = cliniko([
    { body: list("patients", [{ id: "1" }, { id: "2" }], `${BASE}/patients?page=2&per_page=100`, 3) },
    { body: list("patients", [{ id: "3" }]) },
    { body: list("patients", [{ id: "1" }], undefined, 1234) },
    { body: list("patients", [{ id: "1" }, { id: "2" }], `${BASE}/patients?page=2`) },
  ]);
  const all = await c.patients.all();
  assert.deepEqual(all.map((p) => p.id), ["1", "2", "3"]);
  assert.equal(query(calls[0]!.url), "per_page=100");
  assert.equal(calls[1]!.url, `${BASE}/patients?page=2&per_page=100`);
  assert.equal(await c.patients.count(), 1234);
  assert.match(query(calls[2]!.url), /per_page=1$/);
  const two = await c.patients.all({}, { max: 2 });
  assert.equal(two.length, 2);
  assert.equal(calls.length, 4);
});

test("the key is never sent to a host other than the account's", async () => {
  const { c, calls } = cliniko([{ body: list("patients", [{ id: "1" }], "https://evil.example/steal") }]);
  await assert.rejects(c.patients.all(), /another host/);
  assert.equal(calls.length, 1);
});

test("429 waits until X-RateLimit-Reset, then retries", async () => {
  const reset = String(Math.floor(Date.now() / 1000));
  const retries: number[] = [];
  const { c, calls } = cliniko([{ status: 429, headers: { "X-RateLimit-Reset": reset } }, { body: { id: "1" } }], { onRetry: (i) => retries.push(i.status) });
  await c.me();
  assert.equal(calls.length, 2);
  assert.deepEqual(retries, [429]);
});

test("a rate limit that resets too far away becomes a clear error", async () => {
  const reset = String(Math.floor(Date.now() / 1000) + 3600);
  const { c } = cliniko([{ status: 429, headers: { "X-RateLimit-Reset": reset }, body: "" }], { maxRetryWaitMs: 1000 });
  await assert.rejects(c.me(), (e: unknown) => e instanceof ClinikoError && e.isRateLimited && /200 requests per minute/.test(e.message));
});

test("a create is never repeated after a 503, but a read is", async () => {
  const one = cliniko([{ status: 503, body: "" }]);
  await assert.rejects(one.c.patients.create({ first_name: "A", last_name: "B" }), (e: unknown) => e instanceof ClinikoError && e.status === 503);
  assert.equal(one.calls.length, 1);
  const two = cliniko([{ status: 503, body: "" }, { body: { id: "9" } }]);
  assert.equal((await two.c.patients.get("9")).id, "9");
  assert.equal(two.calls.length, 2);
});

test("validation errors keep Cliniko's body and give a readable message", async () => {
  const { c } = cliniko([{ status: 422, body: { errors: { starts_at: ["is not available"] }, message: "Validation failed" } }]);
  await assert.rejects(c.individualAppointments.create({ starts_at: "x" }), (e: unknown) => {
    assert.ok(e instanceof ClinikoError && e.isValidationError);
    assert.match(e.message, /^422: /);
    assert.deepEqual((e.body as { errors: unknown }).errors, { starts_at: ["is not available"] });
    return true;
  });
});

test("401 explains the region suffix", async () => {
  const { c, calls } = cliniko([{ status: 401, body: "" }]);
  await assert.rejects(c.me(), (e: unknown) => e instanceof ClinikoError && e.isAuthError && /shard suffix/.test(e.message));
  assert.equal(path(calls[0]!.url), "/v1/user");
});
