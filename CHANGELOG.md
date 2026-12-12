# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-12

### Added

- TypeScript SDK (npm `cliniko-sdk`) with a typed client for 42 Cliniko resources, availability windows and reports.
- Python SDK (PyPI `cliniko-sdk`) with the same resources, methods and behaviour.
- `cliniko` command line tool in both editions. Writes need `--yes`.
- MCP server in both editions: 16 read tools, plus clinical and write tools behind environment switches. Start it with `npx -y cliniko-sdk` or `uvx cliniko-sdk`.
- 39 offline tests in each edition.
- `AGENTS.md`, `llms.txt` and `SECURITY.md`.

[0.1.0]: https://github.com/danishashko/cliniko-sdk/releases/tag/v0.1.0
