#!/usr/bin/env node
// Release gate: version, registry, packaging and parity checks. Prints PASS or FAIL per check, exit 1 on any FAIL.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const read = (p) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
const json = (p) => JSON.parse(read(p));

const results = [];
function check(name, fn) {
  let problems;
  try {
    problems = fn();
  } catch (e) {
    problems = [e.code === "ENOENT" ? `missing file: ${e.path ? e.path.replace(root, "").replace(/^[\\/]/, "") : e.message}` : e.message];
  }
  const ok = problems.length === 0;
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  for (const p of problems) console.log(`     ${p}`);
}

check("1 versions agree", () => {
  const found = {
    "package.json": json("package.json").version,
    "python/pyproject.toml": read("python/pyproject.toml").match(/^version\s*=\s*"([^"]+)"/m)?.[1],
    "server.json version": json("server.json").version,
    "CHANGELOG.md first heading": read("CHANGELOG.md").match(/^## \[(\d+\.\d+\.\d+[^\]]*)\]/m)?.[1],
    "src/mcp.ts version literal": read("src/mcp.ts").match(/version:\s*"([^"]+)"/)?.[1],
  };
  json("server.json").packages.forEach((p, i) => (found[`server.json packages[${i}] ${p.registryType}`] = p.version));
  const want = found["package.json"];
  return Object.entries(found).filter(([, v]) => v !== want).map(([k, v]) => `${k} is ${v ?? "absent"}, package.json says ${want}`);
});

check("2 registry name matches mcpName and the PyPI marker", () => {
  const name = json("server.json").name;
  const out = [];
  const mcpName = json("package.json").mcpName;
  if (name !== mcpName) out.push(`server.json name ${name} differs from package.json mcpName ${mcpName}`);
  const hits = read("python/README.md").split(`mcp-name: ${name}`).length - 1;
  if (hits !== 1) out.push(`python/README.md has ${hits} copies of "mcp-name: ${name}", expected 1`);
  return out;
});

check("3 server.json description", () => {
  const d = json("server.json").description ?? "";
  const out = [];
  if (d.length > 100) out.push(`description is ${d.length} characters, limit is 100`);
  if (!d.includes("Unofficial")) out.push('description lacks the word "Unofficial"');
  return out;
});

check("4 package.json shape", () => {
  const p = json("package.json");
  const out = [];
  if ("private" in p) out.push("private is set");
  if (p.name !== "cliniko-sdk") out.push(`name is ${p.name}`);
  const bin = p.bin ?? {};
  if (bin.cliniko !== "./dist/src/cli.js") out.push(`bin.cliniko is ${bin.cliniko}`);
  for (const k of ["cliniko-mcp", "cliniko-sdk"]) if (bin[k] !== "./dist/src/mcp.js") out.push(`bin.${k} is ${bin[k]}`);
  return out;
});

check("5 npm tarball contents", () => {
  const raw = execFileSync(win ? "npm.cmd" : "npm", ["pack", "--dry-run", "--json"], {
    cwd: root,
    encoding: "utf8",
    shell: win,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const files = JSON.parse(raw.slice(raw.indexOf("[")))[0].files.map((f) => f.path.replace(/\\/g, "/"));
  const fixed = new Set(["package.json", "README.md", "LICENSE", "CHANGELOG.md"]);
  const out = [];
  for (const f of files) {
    if (fixed.has(f)) continue;
    if (/\.map$|(^|\/)test\/|(^|\/)\.env|pitch/i.test(f)) out.push(`must not ship: ${f}`);
    else if (!/^dist\/src\/.+(\.js|\.d\.ts)$/.test(f)) out.push(`outside the allowlist: ${f}`);
  }
  for (const need of ["package.json", "README.md", "LICENSE"]) if (!files.includes(need)) out.push(`absent: ${need}`);
  if (!files.some((f) => f.startsWith("dist/src/"))) out.push("no dist/src files (run npm run build)");
  return out;
});

check("6 LICENSE copies are byte-equal", () => {
  const a = readFileSync(join(root, "LICENSE"));
  const b = readFileSync(join(root, "python", "LICENSE"));
  return a.equals(b) ? [] : ["LICENSE and python/LICENSE differ"];
});

check("7 every TS test title has a Python test", () => {
  const titles = [];
  for (const f of readdirSync(join(root, "test")).filter((n) => n.endsWith(".test.ts"))) {
    for (const m of read(`test/${f}`).matchAll(/\btest\(\s*"((?:[^"\\]|\\.)*)"/g)) titles.push(JSON.parse(`"${m[1]}"`));
  }
  const docs = new Set();
  for (const f of readdirSync(join(root, "python", "tests")).filter((n) => /^test_.*\.py$/.test(n))) {
    for (const m of read(`python/tests/${f}`).matchAll(/"""\s*([^\n]*)/g)) docs.add(m[1].replace(/"""$/, "").trim());
  }
  const out = titles.filter((t) => !docs.has(t.trim())).map((t) => `no Python docstring for: ${t}`);
  if (!titles.length) out.push("found no TS test titles");
  return out;
});

check("8 no pitch file, .gitignore covers .env and PITCH.md", () => {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", ".git", ".venv", "dist"].includes(e.name)) continue;
      const p = join(dir, e.name);
      if (/pitch/i.test(e.name)) out.push(`pitch file in tree: ${p.replace(root, "").replace(/^[\\/]/, "")}`);
      if (e.isDirectory()) walk(p);
    }
  };
  walk(root);
  const lines = read(".gitignore").split(/\r?\n/).map((l) => l.trim());
  for (const need of [".env", "PITCH.md"]) {
    if (!lines.some((l) => l === need || l === `${need}*` || l === `/${need}`)) out.push(`.gitignore lacks ${need}`);
  }
  return out;
});

const failed = results.filter((r) => !r).length;
console.log(failed ? `${failed} of ${results.length} checks failed` : `all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
