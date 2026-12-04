# Security Policy

## Supported versions

CP-Panel is a single-host control plane with full administrative authority over its host.
Only the latest release line receives security fixes.

## Reporting a vulnerability

**Do not open a public GitHub issue for security reports.**

Use GitHub's private vulnerability reporting on this repository, or contact the maintainers
directly through the repository owner's listed contact channel. Include:

- Affected component and route (e.g. `/api/...`, MCP tool name, installer script)
- Reproduction steps and impact assessment
- Whether the issue requires an authenticated administrator, operator, viewer, AI/MCP credential, or no authentication

## Scope and trust boundary

CP-Panel intentionally runs its web service with full host authority
(`server-panel.service` runs as root with terminal privileges). Every panel
administrator is, by design, trusted with complete host control. Reports that
simply restate this design boundary are valid only if they show an
**escalation path that bypasses authentication or role checks** — for example:

- A viewer/operator reaching an admin-only route
- An AI/MCP `read` credential reaching host command execution without the `command` scope
- CSRF, session fixation, or MFA bypass
- Path traversal out of the configured file root
- Injection into privileged shell commands, nginx/Apache configs, Compose files, or systemd units

## Out of scope

- Denial of service from a trusted administrator's own actions
- Vulnerabilities in underlying dependencies — report upstream, but tell us if a fix is needed in our pin
- The isolated AI sandbox VM (single-tenant by design; it is not a security boundary against its own user)

## Disclosure timeline

1. Acknowledgement within 7 days
2. Triage and severity assignment within 14 days
3. Fix and coordinated disclosure for high/critical issues
