import { Availability } from "./availability.js";
import { HttpClient, type ClientOptions } from "./client.js";
import { Reports } from "./reports.js";
import { resources } from "./resources/index.js";

export * from "./errors.js";
export * from "./client.js";
export * from "./filters.js";
export * from "./types.js";
export * from "./auth.js";
export * from "./resolve.js";
export { Availability, todayIn, windows, type AvailabilityOptions } from "./availability.js";
export { Reports } from "./reports.js";
export * from "./resources/index.js";

type Resources = ReturnType<typeof resources>;
export interface Cliniko extends Resources {}

/**
 * Cliniko API client (unofficial).
 *
 *   const cliniko = new Cliniko({ apiKey, appName: "My app", contactEmail: "me@example.com" });
 *   for await (const p of cliniko.patients.iterate()) console.log(p.first_name);
 */
export class Cliniko {
  readonly http: HttpClient;
  readonly availability: Availability;
  readonly reports: Reports;

  constructor(opts: ClientOptions = {}) {
    this.http = new HttpClient(opts);
    Object.assign(this, resources(this.http, opts.fetch));
    this.availability = new Availability(this.http);
    this.reports = new Reports(this);
  }

  /** The user who owns this key. A cheap call to check the key, shard and User-Agent. */
  me() {
    return this.users.me();
  }
  /** Requests sent so far (each retry counts). */
  get requestCount() {
    return this.http.requestCount;
  }
}

export default Cliniko;
