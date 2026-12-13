import { test } from "node:test";
import assert from "node:assert/strict";
import { ClinikoError, formatError, reasonCode, redact } from "../src/index.js";
import * as sdk from "../src/index.js";
import { path } from "./helpers.js";

test("reason names map to Cliniko's codes, and redaction reaches nested records", () => {
  assert.equal(reasonCode("Sick"), 30);
  assert.equal(reasonCode("feeling better"), 10);
  assert.equal(reasonCode("60"), 60);
  assert.throws(() => reasonCode("bored"), /Unknown cancellation reason/);
  assert.deepEqual(redact({ items: [{ id: "1", email: "x@y.z", telehealth_url: "https://t", number: 12 }] }), { items: [{ id: "1", number: 12 }] });
  assert.equal(path("https://api.uk2.cliniko.com/v1/user"), "/v1/user");
});

test("error text names the request for API errors and passes other messages through", () => {
  const api = new ClinikoError({ status: 404, method: "GET", path: "/v1/patients/1", message: "404: Not found." });
  assert.equal(formatError(api), "Cliniko API error on GET /v1/patients/1: 404: Not found.");
  assert.equal(formatError(new Error("Cliniko API key missing.")), "Cliniko API key missing.");
  assert.equal(formatError("plain"), "plain");
});

test("the package root exports the helpers the MCP server and CLI use", () => {
  const need = ["Cliniko", "ClinikoError", "formatError", "redact", "slimPatient", "slimAppointment", "reasonCode", "isId", "q", "sinceToDate", "todayIn"];
  assert.deepEqual(need.filter((n) => !(n in sdk)), []);
});
