# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-13

### Removed

- The `cliniko` command line. It moved to [cliniko-cli](https://github.com/danishashko/cliniko-cli).
- The MCP server. It moved to [cliniko-mcp](https://github.com/danishashko/cliniko-mcp).
- The npm bins `cliniko`, `cliniko-mcp` and `cliniko-sdk`, the Python console scripts, and `python -m cliniko_sdk`. `npx -y cliniko-sdk` and `uvx cliniko-sdk` stop working because the package has no commands.
- The `mcp` dependency in Python, and the `@modelcontextprotocol/sdk` and `zod` dependencies in npm. The TypeScript edition has no runtime dependencies.

### Added

- `formatError` (TypeScript) and `format_error` (Python) in the package root. Both return the same text as before.
- The resolve helpers `redact`, `slimPatient`, `slimAppointment`, `reasonCode` and `isId` are exported from the TypeScript package root. Python already exported them.
- `parse_iso` is exported from `cliniko_sdk`.
- `npm run build` deletes `dist/` first, so removed files cannot ship.
- 31 offline tests in each edition.

## [0.1.0] - 2026-12-12

### Added

- TypeScript SDK (npm `cliniko-sdk`) with a typed client for 42 Cliniko resources, availability windows and reports.
- Python SDK (PyPI `cliniko-sdk`) with the same resources, methods and behaviour.
- `cliniko` command line tool in both editions. Writes need `--yes`.
- MCP server in both editions: 16 read tools, plus clinical and write tools behind environment switches. Start it with `npx -y cliniko-sdk` or `uvx cliniko-sdk`.
- 39 offline tests in each edition.
- `AGENTS.md`, `llms.txt` and `SECURITY.md`.

[0.2.0]: https://github.com/danishashko/cliniko-sdk/releases/tag/v0.2.0
[0.1.0]: https://github.com/danishashko/cliniko-sdk/releases/tag/v0.1.0
