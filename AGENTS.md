# AGENTS.md

Unofficial SDK for the Cliniko API. Not affiliated with Cliniko.

## Related packages

- cliniko-mcp, the MCP server: [GitHub](https://github.com/danishashko/cliniko-mcp), [npm](https://www.npmjs.com/package/cliniko-mcp), [PyPI](https://pypi.org/project/cliniko-mcp/).
- cliniko-cli, the command line: [GitHub](https://github.com/danishashko/cliniko-cli), [npm](https://www.npmjs.com/package/cliniko-cli), [PyPI](https://pypi.org/project/cliniko-cli/).

Both import their shared helpers from this package. In development they link this folder (`file:../cliniko-kit` for npm, a path source for uv), so an export change here shows up there at once. A change to an exported name needs a matching change in both.

## Layout

- `src/`, `test/`, `scripts/smoke.mjs`: TypeScript edition (npm `cliniko-sdk`). Build output goes to `dist/`, and `npm run build` deletes `dist/` first.
- `python/`: Python edition (PyPI `cliniko-sdk`), same behaviour. Sources in `python/src/cliniko_sdk/`, tests in `python/tests/`.
- `scripts/check-release.mjs`: versions, labelling, tarball contents, license copies, related-package links and test parity.
- `docs/api-reference.md`: the Cliniko API notes and the SDK helper functions.

There is no CLI and no MCP server in this repo. They live in the related packages.

## Commands

TypeScript, from the repo root:

```
npm ci
npm test            # builds, then runs 31 offline tests
npm run typecheck
```

Python, from `python/`:

```
uv sync
uv run pytest -q
uv run ruff check .
```

Release gate, from the repo root: `node scripts/check-release.mjs`. The sibling repos run the same script with `--dev` while they link a local SDK. This repo has no link to switch, and `--dev` changes nothing here. Never pass `--dev` in CI or at release.

## Parity rule

A change in one edition is owed to the other. Every TypeScript test title has a Python test with the same first docstring line. `check-release.mjs` fails when the editions drift.

## Safety defaults that stay as they are

- A POST is never retried. A create may already have gone through.
- The API key is never sent to a host other than the account's own. Paging links to another host are refused.
- Ids stay strings. Cliniko ids exceed JavaScript's safe integer range.
- `redact`, `slimPatient` and `slimAppointment` hide contact details and clinical notes unless the caller asks. Their tests guard that rule for every package built on the SDK.
- Logs and the request count go to stderr.

## Secrets

Never commit `.env` or any file holding a real API key. Tests use mocked transports and need no credentials. Live smoke runs read only, print counts and ids, and run from a developer machine.

## Docs voice

Plain sentences. No em or en dashes, no exclamation marks, no marketing words. Headings name the thing.
