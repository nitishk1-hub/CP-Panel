# Changelog

All notable changes to CP-Panel are documented here. Format based on Keep a Changelog; versions follow `0.2.0-rc.N` during the release-candidate series.

## [Unreleased]

### Fixed
- Client identity behind reverse proxies and Cloudflare Tunnel: rate limiting, audit records and session metadata now use the real client address instead of `127.0.0.1`, preventing a single attacker from locking out every administrator (`H2`).
- Login throttling, session storage and MFA enrollment maps now evict expired/oldest entries instead of wiping all state, so flooding keys can no longer reset other users' lockouts or sign everyone out (`M1`).
- Security-center rate limiting and database plan caches evict per key instead of clearing the whole map (`M10`).
- Agent mode: tool-call parsing accepts bare JSON, imperative requests are nudged to execute, attachments reach the agent, and the system prompt is execution-focused.
- Remote scan requests in chat no longer fall back to local Kali inventory.

### Added
- Dirty-worktree guard in `scripts/deploy-panel.sh` so production always maps to a committed revision.
- Bounded-eviction tests for identity state and client-key resolution.
- `docs/CP-PANEL-KNOWLEDGE-MAP.md` — codebase map for maintainers and AI assistants.
- `docs/CP-PANEL-IMPROVEMENT-HIGHLIGHTS.md` — prioritized issue and feature backlog.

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
