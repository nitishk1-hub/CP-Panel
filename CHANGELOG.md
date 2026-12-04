# Changelog

All notable changes to CP-Panel are documented here. Format based on Keep a Changelog; versions follow `0.2.0-rc.N` during the release-candidate series.

## [Unreleased]

### Added
- **Agent plan-preview (dry-run) mode**: a "Plan first" toggle in the Modes menu makes the agent emit every intended action as a reviewable plan (`agent_plan` SSE event) without executing anything; the chat shows the plan with a "Run for real" button that re-runs with execution enabled.
- **Predictive disk capacity forecast**: 30-minute disk samples with a 7-day least-squares trend, exposed as `GET /api/capacity` and a "Full in ~N days" chip on the host overview (`ops addition`).
- **Hash-chained audit log** (`M4`): every audit record carries `prev`/`hash` fields; `GET /api/audit/verify` validates the chain across rotated files; tampering with any retained record is detected.
- **ESLint security/correctness linting** (`M6`): `npm run lint` + CI step, 0-error baseline.
- **State-schema migration framework** (`M11`): versioned migrations with automatic backup and a no-downgrade guard.
- **PWA manifest + SVG icon**, theme-color and description meta registered in static assets.
- `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`.
- `docs/CP-PANEL-KNOWLEDGE-MAP.md` — codebase map for maintainers and AI assistants.
- `docs/CP-PANEL-IMPROVEMENT-HIGHLIGHTS.md` — prioritized issue and feature backlog.
- Dirty-worktree guard in `scripts/deploy-panel.sh` so production always maps to a committed revision (`H4`).

### Fixed
- **Runtime bugs found by the new linter**: `src/grafana.mjs` referenced an undefined `recreateContainer()` (changing Grafana auth-proxy/port settings threw ReferenceError); `src/deployment-controller.mjs` and `src/secret-manager.mjs` were missing the `node:os` import (non-root data paths crashed).
- **Client identity behind reverse proxies and Cloudflare Tunnel** (`H2`): rate limiting, audit records and session metadata now use the real client address instead of `127.0.0.1`, preventing a single attacker from locking out every administrator.
- **Bounded eviction everywhere** (`M1`/`M10`): login throttling, session storage, MFA enrollment, security-center limits and database plan caches now evict expired/oldest entries instead of wiping all state, so flooding keys can no longer reset other users' lockouts or sign everyone out.
- **Threat-security rollback failures** (`M2`): subsystems that fail to roll back are now persisted as a `rollbackAttention` flag so operators see the inconsistency in the security center.
- **Worker health counter** (`M5`): standby (lazy on-demand) workers no longer count as "not ready" in the AI engine dashboard.
- **Sync compression off the request path** (`M9`): static brotli/gzip, HTML gzip and JSON response gzip all run asynchronously.
- **AI credential exfiltration hardened** (`H3`): AI connections are denied reads of the secrets store, audit log, engine keys, WireGuard and Grafana settings even with the read scope.
- **Theme FOUC**: CSS now matches the OS color-scheme preference before `app.js` sets `data-theme`.
- **Command palette ARIA**: full combobox semantics (`aria-expanded`, `aria-controls`, `aria-activedescendant`, per-option ids, `role="status"` empty state).
- **Mobile table overflow**: cells wrap instead of forcing horizontal scroll under 700px.
- **systemd hardening** (`H1` step): `ProtectKernelTunables/Modules/Logs`, `ProtectClock`, `ProtectHostname`, `ProtectProc=invisible`, `RestrictRealtime`, `LockPersonality` applied via drop-in and verified live.
- Agent mode: tool-call parsing accepts bare JSON, imperative requests are nudged to execute, attachments reach the agent, and the system prompt is execution-focused.
- Remote scan requests in chat no longer fall back to local Kali inventory.

## [0.2.0-rc.1] — 2026-11

### Added
- AI Chat Workbench with model lanes (coder, fast, gpu, deep, uncensored) and `/vm`, `/browse`, `/fetch`, `/kali` slash commands.
- Autonomous agent mode executing tasks in the isolated KVM VM and sandboxed browser.
- 56 production MCP tools with OAuth-based remote connections.
- Container isolation audit, live outbound socket audit, Gitea CI/CD auto-deploy, SMART health, backup restore drill, log explorer, SSE streaming.
- Uptime & SSL monitoring with notification command center.
- Dolphin 3.0 model lanes (8B uncensored, 1B instant).
- Release signing (Ed25519), SBOM generation, and MANIFEST.sha256 verification.
- Atomic deploy with health check and automatic rollback.

### Security
- TOTP MFA with remembered-browser tokens, recovery codes, and re-authentication.
- Per-attempt throttling on login, MFA, and enrollment.
- Strict CSP with per-request nonce, `SameSite=Strict` cookies, Host and Origin allow-lists.
- Transaction-backed file and component changes with rollback.

## Earlier

See `git log` for the full history of the installer, security center, web engine, WireGuard, FTP, database, Docker workspace, and app catalog work that predates this changelog.
