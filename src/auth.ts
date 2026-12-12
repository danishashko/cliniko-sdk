const SHARD = /^[a-z]{2}\d{1,2}$/i;
const UA = /^.+ \([^\s()@]+@[^\s()@]+\.[^\s()]+\)$/;

/**
 * Cliniko puts the data region ("shard") at the end of the API key:
 * "MS0x...-au2" must call https://api.au2.cliniko.com/v1. Keys made before
 * sharding have no suffix and belong to au1.
 */
export function parseApiKey(apiKey: string): { shard: string; baseUrl: string } {
  const key = apiKey.trim();
  if (!key) throw new Error("Cliniko API key is empty.");
  const dash = key.lastIndexOf("-");
  const suffix = dash > 0 ? key.slice(dash + 1) : "";
  const shard = SHARD.test(suffix) ? suffix.toLowerCase() : "au1";
  return { shard, baseUrl: `https://api.${shard}.cliniko.com/v1` };
}

/** Basic auth: the key is the user name and the password is empty. */
export function basicAuth(apiKey: string): string {
  return "Basic " + Buffer.from(`${apiKey.trim()}:`, "utf8").toString("base64");
}

/**
 * Cliniko asks for "App name (contact@email)" and may block requests
 * without a name and a valid contact email.
 */
export function buildUserAgent(appName: string, contactEmail: string): string {
  const ua = `${appName.trim()} (${contactEmail.trim()})`;
  if (!UA.test(ua)) throw new Error(`User-Agent must look like "App name (you@example.com)". Got: ${ua}`);
  return ua;
}

export function isValidUserAgent(ua: string): boolean {
  return UA.test(ua.trim());
}
