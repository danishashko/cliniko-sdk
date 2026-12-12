# Security

## Supported versions

Version 0.1.x receives security fixes.

## Reporting a vulnerability

Use GitHub private vulnerability reporting: open the Security tab of [danishashko/cliniko-sdk](https://github.com/danishashko/cliniko-sdk/security) and choose "Report a vulnerability". Please do not open a public issue for a vulnerability.

## Scope

- The API key goes only to the host its region selects. Paging links that point elsewhere are refused.
- The MCP server is read-only by default. Writes, contact details and clinical notes each need their own switch.
- Patient contact details and notes are redacted from tool output unless the matching switch is on.
- Never put a real API key in an issue, a pull request or a test.
