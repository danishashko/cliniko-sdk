#!/usr/bin/env node
// Boots a stdio MCP server, runs initialize and tools/list over raw JSON-RPC and prints the tool names.
//   node scripts/mcp-probe.mjs -- <command> [args...]    one tool name per line
//   node scripts/mcp-probe.mjs --json -- <command> ...   [{name, required, properties, readOnlyHint}]
//   node scripts/mcp-probe.mjs --compare                 TS edition against the Python edition, exit 1 on mismatch
// tools/list makes no Cliniko API call. Dummy credentials are set when the caller has none.
import { spawn, execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const TIMEOUT_MS = 120_000;

const quote = (a) => (/[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

function probe(cmd, args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  env.CLINIKO_API_KEY ||= "probe-uk2";
  env.CLINIKO_USER_AGENT ||= "Probe (probe@example.com)";
  return new Promise((resolvePromise, reject) => {
    const child = win
      ? spawn([cmd, ...args].map(quote).join(" "), { cwd: root, env, shell: true, stdio: ["pipe", "pipe", "inherit"] })
      : spawn(cmd, args, { cwd: root, env, stdio: ["pipe", "pipe", "inherit"] });
    let buf = "";
    let done = false;
    const finish = (err, tools) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        child.stdin.end();
      } catch {}
      if (win && child.pid) {
        try {
          execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        } catch {}
      } else {
        child.kill();
      }
      err ? reject(err) : resolvePromise(tools);
    };
    const timer = setTimeout(() => finish(new Error(`timed out after ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS);
    const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
    child.on("error", (e) => finish(e));
    child.on("exit", (code) => finish(new Error(`server exited early (code ${code}) before tools/list answered`)));
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return finish(new Error(`non-JSON on stdout: ${line.slice(0, 120)}`));
        }
        if (msg.id === 1) {
          if (msg.error) return finish(new Error(`initialize failed: ${JSON.stringify(msg.error)}`));
          send({ method: "notifications/initialized" });
          send({ id: 2, method: "tools/list", params: {} });
        } else if (msg.id === 2) {
          if (msg.error) return finish(new Error(`tools/list failed: ${JSON.stringify(msg.error)}`));
          finish(null, msg.result.tools);
        }
      }
    });
    send({
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mcp-probe", version: "0.1.0" } },
    });
  });
}

const summarise = (tools) =>
  tools
    .map((t) => ({
      name: t.name,
      required: [...(t.inputSchema?.required ?? [])].sort(),
      properties: Object.keys(t.inputSchema?.properties ?? {}).sort(),
      readOnlyHint: t.annotations?.readOnlyHint ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

async function compare() {
  execFileSync(win ? "npm.cmd" : "npm", ["run", "build"], { cwd: root, stdio: ["ignore", "ignore", "inherit"], shell: win });
  const combos = [
    ["default", {}, 16],
    ["clinical", { CLINIKO_MCP_INCLUDE_CLINICAL: "true" }, 18],
    ["writes", { CLINIKO_MCP_ALLOW_WRITES: "true" }, 20],
  ];
  let bad = 0;
  for (const [label, flags, expected] of combos) {
    const env = { CLINIKO_MCP_ALLOW_WRITES: "", CLINIKO_MCP_INCLUDE_CONTACT: "", CLINIKO_MCP_INCLUDE_CLINICAL: "", ...flags };
    const ts = summarise(await probe("node", ["dist/src/mcp.js"], env));
    const py = summarise(await probe("uv", ["run", "--project", "python", "cliniko-mcp"], env));
    const problems = [];
    if (ts.length !== expected) problems.push(`ts has ${ts.length} tools, expected ${expected}`);
    if (py.length !== expected) problems.push(`python has ${py.length} tools, expected ${expected}`);
    const tsBy = new Map(ts.map((t) => [t.name, t]));
    const pyBy = new Map(py.map((t) => [t.name, t]));
    for (const n of tsBy.keys()) if (!pyBy.has(n)) problems.push(`${n}: missing in python`);
    for (const n of pyBy.keys()) if (!tsBy.has(n)) problems.push(`${n}: missing in ts`);
    for (const [n, a] of tsBy) {
      const b = pyBy.get(n);
      if (!b) continue;
      for (const k of ["required", "properties", "readOnlyHint"]) {
        if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
          problems.push(`${n}: ${k} differs, ts ${JSON.stringify(a[k])} python ${JSON.stringify(b[k])}`);
        }
      }
    }
    console.log(`${problems.length ? "FAIL" : "PASS"} ${label}: ts ${ts.length} tools, python ${py.length} tools`);
    for (const p of problems) console.log(`  ${p}`);
    if (problems.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
const flags = sep < 0 ? argv : argv.slice(0, sep);
const command = sep < 0 ? [] : argv.slice(sep + 1);

try {
  if (flags.includes("--compare")) await compare();
  else {
    if (!command.length) {
      console.error("usage: mcp-probe.mjs [--json] -- <command> [args...]   or   mcp-probe.mjs --compare");
      process.exit(2);
    }
    const tools = await probe(command[0], command.slice(1));
    if (flags.includes("--json")) console.log(JSON.stringify(summarise(tools), null, 2));
    else for (const t of tools) console.log(t.name);
    process.exit(0);
  }
} catch (e) {
  console.error(`mcp-probe: ${e.message}`);
  process.exit(1);
}
