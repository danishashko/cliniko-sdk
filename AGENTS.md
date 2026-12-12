# AGENTS.md

Unofficial SDK, CLI and MCP server for the Cliniko API. Not affiliated with Cliniko.

## Layout

- `src/`, `test/`, `scripts/smoke.mjs`: TypeScript edition (npm `cliniko-sdk`). Build output goes to `dist/`.
- `python/`: Python edition (PyPI `cliniko-sdk`), same behaviour. Sources in `python/src/cliniko_sdk/`, tests in `python/tests/`.
- `scripts/check-release.mjs`: versions, mcpName, license copies and test parity.
- `scripts/mcp-probe.mjs`: boots an MCP server over stdio and lists its tools. `--compare` diffs both editions.
- `docs/api-reference.md`: resource methods.

## Commands

TypeScript, from the repo root:

```
npm ci
npm test            # builds, then runs 39 offline tests
npm run typecheck
```

Python, from `python/`:

```
uv sync
uv run pytest -q
uv run ruff check .
```

Release gates, from the repo root: `node scripts/check-release.mjs` and `node scripts/mcp-probe.mjs --compare`.

## Parity rule

A change in one edition is owed to the other. Every TypeScript test title has a Python test with the same first docstring line. `check-release.mjs` and `mcp-probe.mjs --compare` fail when the editions drift.

## Safety defaults that stay as they are

- The MCP server is read-only by default. Write tools appear only with `CLINIKO_MCP_ALLOW_WRITES=true`, and booking and cancelling also need `confirm: true`.
- Contact details and clinical notes are redacted unless `CLINIKO_MCP_INCLUDE_CONTACT` or `CLINIKO_MCP_INCLUDE_CLINICAL` is `true`.
- There are no delete, archive, settings or user admin MCP tools.
- A POST is never retried. A create may already have gone through.
- The API key is never sent to a host other than the account's own. Paging links to another host are refused.
- Ids stay strings. Cliniko ids exceed JavaScript's safe integer range.
- The CLI request count and all logs go to stderr. On the MCP server, stdout carries JSON-RPC only.

## Secrets

Never commit `.env` or any file holding a real API key. Tests use mocked transports and need no credentials. Live smoke runs read only, print counts and ids, and run from a developer machine.

## Docs voice

Plain sentences. No em or en dashes, no exclamation marks, no marketing words. Headings name the thing.
