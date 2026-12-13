#!/usr/bin/env node
// Release gate: version, labelling, packaging, cross-link and parity checks. Prints PASS, FAIL or SKIP per check, exit 1 on any FAIL.
//   node scripts/check-release.mjs                        every check
//   node scripts/check-release.mjs --dev                  C9 becomes SKIP (local link to an unpublished SDK). Never use it in CI or at release.
//   node scripts/check-release.mjs --print-repo-description   prints the GitHub repo description and exits
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Everything that differs between the three Cliniko repos lives in this block.
const PROFILE = {
  name: "cliniko-sdk",
  repoDescription: "Unofficial TypeScript and Python SDK for the Cliniko practice management API. Not affiliated with Cliniko.",
  others: ["cliniko-mcp", "cliniko-cli"],
  bin: null,
  mcpName: null,
  nodeDeps: null,
  pyDeps: ["httpx>=0.27,<1", "tzdata; sys_platform == 'win32'"],
  pyScripts: null,
  pyModule: "cliniko_sdk",
  distOnly: null,
  sdkDep: false,
  serverJson: false,
  registryName: null,
  instructions: false,
  help: false,
  pitch: true,
};

const U = /\bunofficial\b/i;
const A = /\bnot affiliated with (or endorsed by )?Cliniko\b/i;
const OWN = `https://github.com/danishashko/${PROFILE.name}`;

const argv = process.argv.slice(2);
if (argv.includes("--print-repo-description")) {
  console.log(PROFILE.repoDescription);
  process.exit(0);
}
const dev = argv.includes("--dev");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const read = (p) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
const json = (p) => JSON.parse(read(p));
const has = (p) => existsSync(join(root, p));
const head = (p, n) => read(p).split("\n").slice(0, n).join("\n");
const squash = (s) => s.replace(/["'`+()\\]/g, " ").replace(/\s+/g, " ").trim();
const sorted = (a) => [...a].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const results = [];
function check(name, fn, { skip } = {}) {
  if (skip) {
    console.log(`SKIP ${name} (${skip})`);
    return;
  }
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

function labels(where, text) {
  const out = [];
  if (!U.test(text)) out.push(`${where}: lacks the word "unofficial"`);
  if (!A.test(text)) out.push(`${where}: lacks "not affiliated with Cliniko"`);
  return out;
}

const tomlBlock = (text, header) => text.match(new RegExp(`^\\[${header.replace(/\./g, "\\.")}\\]\\n([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`, "m"))?.[1];
const tomlPairs = (block) => Object.fromEntries([...(block ?? "").matchAll(/^([A-Za-z0-9_.-]+)\s*=\s*"([^"]*)"/gm)].map((m) => [m[1], m[2]]));

// Pulls the text of a constant out of a source file so its words can be tested.
const tsConst = (file, name) => read(file).match(new RegExp(`const ${name}\\b[^=]*=\\s*([\\s\\S]*?);[ \\t]*\\n`))?.[1];
const pyConst = (file, name) => read(file).match(new RegExp(`^${name}\\b[^=]*=\\s*([\\s\\S]*?)\\n\\n`, "m"))?.[1];
const tsHelp = (file) => read(file).match(/const HELP\b[^=]*=\s*`([\s\S]*?)`;/)?.[1];
const pyHelp = (file) => read(file).match(/^HELP\b[^=]*=\s*"""(?:\\\n)?([\s\S]*?)"""/m)?.[1];

// C1
check("C1 versions agree", () => {
  const found = {
    "package.json": json("package.json").version,
    "python/pyproject.toml": read("python/pyproject.toml").match(/^version\s*=\s*"([^"]+)"/m)?.[1],
    "CHANGELOG.md first heading": read("CHANGELOG.md").match(/^## \[(\d+\.\d+\.\d+[^\]]*)\]/m)?.[1],
  };
  if (PROFILE.serverJson) {
    const s = json("server.json");
    found["server.json version"] = s.version;
    s.packages.forEach((p, i) => (found[`server.json packages[${i}] ${p.registryType}`] = p.version));
    found["src/mcp.ts version literal"] = read("src/mcp.ts").match(/version:\s*"([^"]+)"/)?.[1];
  }
  const want = found["package.json"];
  return Object.entries(found).filter(([, v]) => v !== want).map(([k, v]) => `${k} is ${v ?? "absent"}, package.json says ${want}`);
});

// C2: the labels a reader or a registry sees first
check("C2 unofficial labelling (README files, repo description, server.json)", () => {
  const out = [];
  out.push(...labels("README.md first 15 lines", head("README.md", 15)));
  out.push(...labels("python/README.md first 15 lines", head("python/README.md", 15)));
  out.push(...labels("REPO_DESCRIPTION", PROFILE.repoDescription));
  if (PROFILE.serverJson) {
    const s = json("server.json");
    out.push(...labels("server.json description", s.description ?? ""));
    if (!U.test(s.title ?? "")) out.push('server.json title lacks the word "unofficial"');
  }
  return out;
});

check("C2b unofficial labelling (package metadata and strings in the code)", () => {
  const out = [];
  out.push(...labels("package.json description", json("package.json").description ?? ""));
  out.push(...labels("python/pyproject.toml description", tomlPairs(tomlBlock(read("python/pyproject.toml"), "project")).description ?? ""));
  if (PROFILE.instructions) {
    for (const [file, get] of [
      ["src/mcp.ts", () => tsConst("src/mcp.ts", "INSTRUCTIONS")],
      [`python/src/${PROFILE.pyModule}/server.py`, () => pyConst(`python/src/${PROFILE.pyModule}/server.py`, "INSTRUCTIONS")],
    ]) {
      const c = get();
      if (c === undefined) out.push(`${file}: no INSTRUCTIONS constant`);
      else out.push(...labels(`${file} INSTRUCTIONS`, squash(c)));
    }
  }
  if (PROFILE.help) {
    for (const [file, get] of [
      ["src/cli.ts", () => tsHelp("src/cli.ts")],
      [`python/src/${PROFILE.pyModule}/cli.py`, () => pyHelp(`python/src/${PROFILE.pyModule}/cli.py`)],
    ]) {
      const h = get();
      if (h === undefined) out.push(`${file}: no HELP constant`);
      else out.push(...labels(`${file} first line of HELP`, h.split("\n")[0]));
    }
  }
  return out;
});

// C3
check("C3 package.json shape", () => {
  const p = json("package.json");
  const out = [];
  if ("private" in p) out.push("private is set");
  if (p.name !== PROFILE.name) out.push(`name is ${p.name}`);
  if (!same(p.bin ?? null, PROFILE.bin)) out.push(`bin is ${JSON.stringify(p.bin ?? null)}, expected ${JSON.stringify(PROFILE.bin)}`);
  if ((p.mcpName ?? null) !== PROFILE.mcpName) out.push(`mcpName is ${p.mcpName ?? "absent"}, expected ${PROFILE.mcpName ?? "absent"}`);
  const deps = p.dependencies ? sorted(Object.keys(p.dependencies)) : null;
  if (!same(deps, PROFILE.nodeDeps && sorted(PROFILE.nodeDeps))) out.push(`dependencies are ${JSON.stringify(deps)}, expected ${JSON.stringify(PROFILE.nodeDeps)}`);
  if (!/rmSync/.test(p.scripts?.clean ?? "")) out.push("scripts.clean does not remove dist");
  if (!/npm run clean/.test(p.scripts?.build ?? "")) out.push("scripts.build does not run clean first");
  if (p.repository?.url !== `git+${OWN}.git`) out.push(`repository.url is ${p.repository?.url}`);
  if (p.homepage !== `${OWN}#readme`) out.push(`homepage is ${p.homepage}`);
  if (p.bugs?.url !== `${OWN}/issues`) out.push(`bugs.url is ${p.bugs?.url}`);
  return out;
});

// C4
check("C4 pyproject shape", () => {
  const text = read("python/pyproject.toml");
  const out = [];
  const project = tomlBlock(text, "project") ?? "";
  if (tomlPairs(project).name !== PROFILE.name) out.push(`name is ${tomlPairs(project).name}`);
  const deps = [...(project.match(/^dependencies\s*=\s*\[([\s\S]*?)\]\s*$/m)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (!same(sorted(deps), sorted(PROFILE.pyDeps))) out.push(`dependencies are ${JSON.stringify(deps)}, expected ${JSON.stringify(PROFILE.pyDeps)}`);
  const scripts = tomlBlock(text, "project.scripts");
  if (PROFILE.pyScripts) {
    if (!same(tomlPairs(scripts), PROFILE.pyScripts)) out.push(`[project.scripts] is ${JSON.stringify(tomlPairs(scripts))}, expected ${JSON.stringify(PROFILE.pyScripts)}`);
  } else if (scripts !== undefined) out.push("[project.scripts] must not exist");
  const urls = tomlPairs(tomlBlock(text, "project.urls"));
  for (const k of ["Homepage", "Repository", "Issues"]) {
    const v = urls[k];
    if (!v || !(v === OWN || v.startsWith(`${OWN}/`))) out.push(`[project.urls] ${k} is ${v ?? "absent"}, expected ${OWN}`);
  }
  return out;
});

// C5
check("C5 npm tarball contents", () => {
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
    else if (PROFILE.distOnly) {
      const m = f.match(/^dist\/src\/([^/.]+)\.(js|d\.ts)$/);
      if (!m || !PROFILE.distOnly.includes(m[1])) out.push(`not part of this package: ${f}`);
    } else if (/^dist\/src\/(cli|mcp|is-main)\./.test(f)) out.push(`belongs to another package: ${f}`);
  }
  for (const need of ["package.json", "README.md", "LICENSE"]) if (!files.includes(need)) out.push(`absent: ${need}`);
  if (!files.some((f) => f.startsWith("dist/src/"))) out.push("no dist/src files (run npm run build)");
  return out;
});

// C6
check("C6 LICENSE copies are byte-equal", () => {
  const a = readFileSync(join(root, "LICENSE"));
  const b = readFileSync(join(root, "python", "LICENSE"));
  return a.equals(b) ? [] : ["LICENSE and python/LICENSE differ"];
});

// C7
check("C7 every TS test title has a Python test", () => {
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

// C8
check("C8 .gitignore covers .env* and HANDOFF.md, and no .env file is tracked", () => {
  const out = [];
  const lines = read(".gitignore").split("\n").map((l) => l.trim());
  if (!lines.some((l) => l === ".env*" || l === "/.env*")) out.push(".gitignore lacks .env*");
  if (!lines.some((l) => l === "HANDOFF.md" || l === "/HANDOFF.md")) out.push(".gitignore lacks HANDOFF.md");
  const isEnv = (p) => /(^|\/)\.env(\.|$)/.test(p) && !/(^|\/)\.env\.example$/.test(p);
  let tracked;
  if (has(".git")) {
    try {
      tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
    } catch {}
  }
  if (!tracked) {
    // No repository yet: every .env file in the tree would be committed by `git add -A` unless ignored, and .gitignore is checked above.
    tracked = [];
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", ".git", ".venv", "dist"].includes(e.name)) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else tracked.push(p.slice(root.length + 1).replace(/\\/g, "/"));
      }
    };
    walk(root);
  }
  for (const f of tracked.filter(isEnv)) out.push(`env file is tracked or would be added: ${f}`);
  if (PROFILE.pitch) for (const f of tracked.filter((p) => /pitch/i.test(p))) out.push(`pitch file in tree: ${f}`);
  return out;
});

// C9
check(
  "C9 cliniko-sdk comes from the registry",
  () => {
    const out = [];
    const p = json("package.json");
    if (p.dependencies?.["cliniko-sdk"] !== "^0.2.0") out.push(`package.json cliniko-sdk is ${p.dependencies?.["cliniko-sdk"]}, expected ^0.2.0`);
    for (const sec of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const [k, v] of Object.entries(p[sec] ?? {})) if (/^(file|link|workspace|git|github):|^\.{1,2}\//.test(v)) out.push(`package.json ${sec}.${k} is ${v}`);
    }
    const lock = json("package-lock.json");
    const e = lock.packages?.["node_modules/cliniko-sdk"];
    if (!e) out.push("package-lock.json has no node_modules/cliniko-sdk entry");
    else {
      if (e.link) out.push("package-lock.json links cliniko-sdk to a folder");
      if (!/^https:\/\/registry\.npmjs\.org\//.test(e.resolved ?? "")) out.push(`package-lock.json cliniko-sdk resolved is ${e.resolved ?? "absent"}`);
      if (!/^0\.2\.\d+$/.test(e.version ?? "")) out.push(`package-lock.json cliniko-sdk version is ${e.version ?? "absent"}`);
    }
    for (const [k, v] of Object.entries(lock.packages ?? {})) if (k && v.link) out.push(`package-lock.json entry ${k} is a link`);
    if (lock.packages?.[""]?.dependencies?.["cliniko-sdk"] !== "^0.2.0") out.push("package-lock.json root entry does not list cliniko-sdk ^0.2.0");
    if (/^\[tool\.uv\.sources\]/m.test(read("python/pyproject.toml"))) out.push("python/pyproject.toml has a [tool.uv.sources] table");
    const lockText = read("python/uv.lock");
    const block = lockText.split(/\n\[\[package\]\]\n/).find((b) => /^name = "cliniko-sdk"$/m.test(b));
    if (!block) out.push("python/uv.lock has no cliniko-sdk package");
    else {
      if (!/^source = \{ registry = "https:\/\/pypi\.org\/simple" \}$/m.test(block)) out.push("python/uv.lock cliniko-sdk source is not the PyPI registry");
      if (!/^version = "0\.2\.\d+"$/m.test(block)) out.push(`python/uv.lock cliniko-sdk version is ${block.match(/^version = "([^"]+)"/m)?.[1] ?? "absent"}`);
    }
    if (/(editable|directory|path)\s*=\s*"\.\./.test(lockText)) out.push("python/uv.lock records a local path");
    return out;
  },
  { skip: !PROFILE.sdkDep ? "not applicable to the SDK" : dev ? "--dev, local link in use" : undefined },
);

// C10
if (PROFILE.serverJson) {
  check("C10 registry entry", () => {
    const s = json("server.json");
    const out = [];
    if (s.name !== PROFILE.registryName) out.push(`server.json name is ${s.name}, expected ${PROFILE.registryName}`);
    const marker = `mcp-name: ${PROFILE.registryName}`;
    const py = read("python/README.md").split(marker).length - 1;
    if (py !== 1) out.push(`python/README.md has ${py} copies of "${marker}", expected 1`);
    const rootCopies = read("README.md").split(marker).length - 1;
    if (rootCopies !== 1) out.push(`README.md has ${rootCopies} copies of "${marker}", expected 1`);
    const d = s.description ?? "";
    if (d.length > 100) out.push(`description is ${d.length} characters, limit is 100`);
    if (s.repository?.url !== OWN) out.push(`repository.url is ${s.repository?.url}`);
    const types = (s.packages ?? []).map((p) => p.registryType).sort();
    if (!same(types, ["npm", "pypi"])) out.push(`packages are ${JSON.stringify(types)}, expected npm and pypi`);
    const want = ["CLINIKO_API_KEY", "CLINIKO_MCP_ALLOW_WRITES", "CLINIKO_MCP_INCLUDE_CLINICAL", "CLINIKO_MCP_INCLUDE_CONTACT", "CLINIKO_USER_AGENT"];
    for (const p of s.packages ?? []) {
      if (p.identifier !== PROFILE.name) out.push(`${p.registryType} identifier is ${p.identifier}, expected ${PROFILE.name}`);
      const names = (p.environmentVariables ?? []).map((v) => v.name).sort();
      if (!same(names, want)) out.push(`${p.registryType} environment variables are ${JSON.stringify(names)}`);
    }
    return out;
  });
} else {
  check("C10 no registry entry", () => (has("server.json") || has("scripts/mcp-probe.mjs") ? ["server.json or scripts/mcp-probe.mjs is still present"] : []));
}

// C11
if (PROFILE.help) {
  check("C11 HELP text is identical in both editions", () => {
    const ts = tsHelp("src/cli.ts");
    const py = pyHelp(`python/src/${PROFILE.pyModule}/cli.py`);
    if (ts === undefined || py === undefined) return [`HELP not found in ${ts === undefined ? "src/cli.ts" : `python/src/${PROFILE.pyModule}/cli.py`}`];
    const norm = (s) => s.replace(/[ \t]+\n/g, "\n").trimEnd();
    return norm(ts) === norm(py) ? [] : ["HELP differs between src/cli.ts and the Python cli.py"];
  });
}

// C12
check("C12 no code of another package", () => {
  const out = [];
  const files = (dir, test) => {
    const found = [];
    const walk = (d) => {
      if (!has(d)) return;
      for (const e of readdirSync(join(root, d), { withFileTypes: true })) {
        const rel = `${d}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (test(e.name)) found.push(rel);
      }
    };
    walk(dir);
    return found;
  };
  const code = [...files("src", (n) => /\.ts$/.test(n)), ...files("python/src", (n) => /\.py$/.test(n))];
  const scan = (list, re, why) => {
    for (const f of list) {
      read(f).split("\n").forEach((line, i) => {
        if (re.test(line)) out.push(`${f}:${i + 1}: ${why}`);
      });
    }
  };
  if (PROFILE.name === "cliniko-sdk") {
    for (const f of ["src/cli.ts", "src/mcp.ts", "src/is-main.ts", "python/src/cliniko_sdk/cli.py", "python/src/cliniko_sdk/mcp_server.py", "python/src/cliniko_sdk/__main__.py"]) {
      if (has(f)) out.push(`${f} belongs to another package`);
    }
    scan(code, /modelcontextprotocol|from ["']zod["']|^from mcp|^import mcp/, "MCP code in the SDK");
    for (const f of ["README.md", "python/README.md"]) if (/mcp-name:/.test(read(f))) out.push(`${f} carries an mcp-name marker`);
  } else if (PROFILE.name === "cliniko-mcp") {
    scan([...code, "package.json", "python/pyproject.toml"], /cliniko[-_]cli/, "reference to cliniko-cli");
  } else {
    scan([...code, "package.json", "python/pyproject.toml"], /modelcontextprotocol|\bzod\b|^from mcp|^import mcp/, "MCP dependency in the CLI");
    scan(code, /function formatError|def format_error/, "formatError belongs to cliniko-sdk");
  }
  return out;
});

// C13
check("C13 related packages", () => {
  const out = [];
  const urls = (n) => [`https://github.com/danishashko/${n}`, `https://www.npmjs.com/package/${n}`, `https://pypi.org/project/${n}/`];
  const need = (where, text, names) => {
    for (const n of names) for (const u of urls(n)) if (!text.includes(u)) out.push(`${where}: missing ${u}`);
  };
  const readme = read("README.md");
  const lines = readme.split("\n");
  const at = lines.findIndex((l) => /^## Related packages\s*$/.test(l));
  if (at < 0 || at >= 40) out.push(`README.md: "## Related packages" ${at < 0 ? "is absent" : `starts on line ${at + 1}, expected within the first 40 lines`}`);
  else {
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((l) => /^## /.test(l));
    need("README.md Related packages section", (end < 0 ? rest : rest.slice(0, end)).join("\n"), PROFILE.others);
  }
  need("python/README.md", read("python/README.md"), PROFILE.others);
  need("llms.txt", read("llms.txt"), PROFILE.others);
  need("AGENTS.md", read("AGENTS.md"), PROFILE.others);
  if (PROFILE.sdkDep) {
    for (const f of ["README.md", "python/README.md"]) {
      const t = read(f);
      if (!/built on \[?cliniko-sdk/i.test(t)) out.push(`${f}: no "built on cliniko-sdk" line`);
      if (!t.includes("https://github.com/danishashko/cliniko-sdk")) out.push(`${f}: no link to https://github.com/danishashko/cliniko-sdk`);
    }
  }
  return out;
});

const failed = results.filter((r) => !r).length;
console.log(failed ? `${failed} of ${results.length} checks failed` : `all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
