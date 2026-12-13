# Security

## Supported versions

Version 0.2.x receives security fixes.

## Reporting a vulnerability

Use GitHub private vulnerability reporting: open the Security tab of [danishashko/cliniko-sdk](https://github.com/danishashko/cliniko-sdk/security) and choose "Report a vulnerability". Please do not open a public issue for a vulnerability.

## Scope

- The API key goes only to the host its region selects. Paging links that point elsewhere are refused.
- Requests that create records are never retried.
- `redact`, `slimPatient` and `slimAppointment` leave out contact details and clinical notes unless the caller asks for them. cliniko-mcp and cliniko-cli depend on that.
- Reports about the MCP server or the command line go to [cliniko-mcp](https://github.com/danishashko/cliniko-mcp/security) or [cliniko-cli](https://github.com/danishashko/cliniko-cli/security).
- Never put a real API key in an issue, a pull request or a test.
