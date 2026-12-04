# CP-Panel Improvement Highlights 2026-12

## High-Priority Issues (Must Fix)

### H1. Root Web Process Security Boundary
**Problem**: `server-panel.service` runs as root with `NoNewPrivileges=false` in `terminal.conf`, creating a full host takeover surface.

**Recommendation**:
- Run panel as unprivileged user with `NoNewPrivileges=true`, `ProtectSystem=strict`, `ProtectHome=read-only`
- Move all privileged operations (PTY, package, service, file management) behind the operation-agent socket with typed RPC
- Keep root only in small operation-agent unit with strict access controls
- If root design is retained, document "single-host, full-trust administrator" in README

### H2. Client Identity Behind Tunnel
**Problem**: `req.socket.remoteAddress` = 127.0.0.1 for all requests (cloudflared → local WAF → nginx), so securityCenter throttling blocks all admins for 1 minute; X-Forwarded-For is spoofable.

**Recommendation**:
- Add trusted-proxy list (loopback + WAF only)
- Use CF-Connecting-IP or right-most X-Forwarded-For hop for client IP
- Record resolved client IP in audit logs
- Add layered throttling: per-IP, per-account, per-ASN with exponential backoff
- Add tests simulating tunnel headers and verifying distinct clients get distinct buckets

### H3. AI/MCP Scope Names Overstate Isolation
**Problem**: `read` and `manage` scopes permit file/container access that can lead to host code execution without `command` scope.

**Recommendation**:
- Rename scopes to trust tiers (e.g., "panel read (may include secrets)")
- Add resource allow-lists, path roots, secret exclusions
- Redact known secrets from AI reads; add deny-list for keys/tokens
- Add scope-escape regression tests through files, Compose bind mounts, app deploy

### H4. Production Deploys from Dirty Working Tree
**Problem**: `deploy-panel.sh` rsyncs working tree without checking git status or committing; six modified files in active release.

**Recommendation**:
- Refuse deploy when `git status --porcelain` non-empty unless `--allow-dirty` explicit
- Deploy from `git archive <sha>` or signed release tarball with embedded SHA
- Embed SHA in `/api/health` and UI footer
- Add post-deploy `verifyRelease` check when signed manifest exists
- Pin public key out-of-band; rebuild `dist/` from current commit
- Make paths/ports configurable; run `npm run check` over all of `src/` and `public/`

### H5. High-Risk Modules Lack Tests
**Problem**: 15 modules have no direct test import (mcp-http.mjs, deployment-controller.mjs, project-editor.mjs, security-service.mjs, interactive-terminal.mjs, etc.)

**Recommendation**:
- Prioritize integration tests for: OAuth discovery/token/audience, deploy preview→apply→rollback, agent tool loop (VM/browse/fetch), terminal session authorization
- Add `c8`/`node --test --experimental-test-coverage` with ratchet (start at current number, never decrease)
- Add one Playwright smoke path: login → MFA → dashboard → AI chat → agent step rendering

## Medium-Priority Issues

### M1. In-Memory Sessions and Throttles
- Sessions, attempts, challenges, enrollments in `Map`s → restart signs everyone out
- `attempts.size > 2000` calls `attempts.clear()`, wiping lockouts for all users
- `sessions.size > 1000` calls `sessions.clear()`, signing out all users

**Fix**: Persist sessions or use signed tokens with revocation table; use LRU eviction instead of `clear()`; back throttles with persistent store or bounded LRU

### M2. Partial-Failure Security Reconciliation
- `createThreatSecurity().mode()` changes provider mode, IDS, response rules, routing; catch path only partially restores state
- Model as transaction with recorded previous-state snapshot and unconditional rollback

### M3. Agent Step Budget Too Small
- `maxSteps` capped at 6, `max_tokens = 768`, one tool per turn, no retry on malformed JSON, no approval gate

**Fix**:
- Make budgets configurable per request/role
- Add plan → approve → execute mode with dry-run previews
- Stream partial tool arguments and step artifacts; persist observations as task records
- Add retry/repair pass for malformed `TOOL_CALL` JSON, parallelize independent read-only calls
- Bridge sandbox audit entries into panel audit stream

### M4. Audit Log Too Small and Not Tamper-Evident
- Rotates at 4 MB with 3 files, stores small fixed fields
- No hash-chain, no SIEM export, no anomaly detection on login/command patterns

**Fix**: configurable retention/size, hash-chain each record, ship to syslog/OTel/SIEM, include `requestId`, resolved IP, actor, target, outcome, redacted args; alert on write failure

### M5. Worker Health Semantics Create False Alerts
- Lazy workers (`deep`, `hybrid`, `uncensored`) report `healthy:false` while idle
- Dashboard maps `healthy` to alert → pages on normal idle state
- GPU lane limited to 0.5B model (3.6 GB Kepler VRAM), 7B lane CPU-only at 4–8 threads

**Fix**: expose `state: idle|loading|ready|failed`; `healthy` means "no failure", not "loaded"; add per-model benchmark history; route by latency/quality; consider larger GPU or quantized 3B/7B

### M6. Front-End Monolith with No Static Checks
- `public/app.js` 2317 lines, `style.css` 3907 lines, string-template `innerHTML`
- No linter, formatter, typecheck, component test; `server.mjs` 27 lines over 400 characters
- Duplicate CSS asset manifests

**Fix**: incremental ES module migration with esbuild, JSDoc + `tsc --checkJs` or ESLint with `no-unsanitized`, split CSS into tokens/components, add DOM test harness, keep nonce-based CSP

### M7. Command Palette Missing ARIA
- `listbox` role but no `aria-activedescendant`/`aria-controls`; palette input lacks combobox semantics; sub-navigation buttons not links/ARIA tabs

**Fix**: add proper ARIA roles/labels, focus trapping, roving tabindex, skip link, keyboard shortcuts

### M8. Operations Not Resumable
Task history persisted but callbacks/plans not reconciled with APT/Docker/service state; restarted jobs marked interrupted

**Fix**: Write intent before ACK, assign operation IDs/idempotency keys, add per-operation reconcilers, define cancellation/timeouts/process-group behavior, serialize conflicting package operations

### M9. Synchronous Work on Request Path
- `server.mjs:196-197` sync brotli/gzip blocks event loop
- `server.mjs:210` re-gzips HTML synchronously
- `server.mjs:249` sync gzips JSON responses >2KB
- `tasks.mjs:185-188` fsync/rename task state synchronously before ACK

**Fix**: async compression via worker thread or build-time pre-compression; cache compressed assets; move task-intent persistence off response path

### M10. Map-Wide Eviction Silently Disables Limits
- `securityLimits.clear()` at 100 keys (attacker rotates 101 → resets all counters)
- `databasePlans.clear()` at 25 plans (outstanding plans vanish → 404)

**Fix**: bounded LRU/TTL eviction with per-key cleanup, explicit "plan expired" errors instead of clearing

### M11. No State-Schema Migration Path
- Pins schema 1, throws on mismatch; `update-service.sh:136` defers migrations
- Manual intervention required for upgrades → risky

**Fix**: versioned migrations with backup, dry-run/report mode, upgrade gate; add fixture-upgrade test from each prior version

## Low-Priority / Polish

- `package.json` is `private: true`, but no `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, issue/PR templates, or code of conduct
- README claims "54 production MCP tools" but exposes **56**; also says "all 254 tests must pass" while 88 test files exist — doc drift
- `GET /api/health` returns worker PIDs/ports; fine on loopback but trim if proxied
- No ESLint/Prettier/EditorConfig; `server.mjs` routing is one large 1,133-line function — extract route modules incrementally
- Add `SECURITY.md` with private disclosure instructions and supported-version policy
- Add `docs/` index and machine-readable API/OpenAPI spec generated from route registry rather than runtime source scraping
- Accessibility gaps: command palette `role="listbox"` but no `aria-activedescendant`/`aria-controls`; forms lack field-level `aria-invalid`/`aria-describedby`; dynamic tables lack `<caption>`/`scope`; sub-navigation is buttons not links/tabs
- Theme FOUC: CSS defaults to light (`style.css:1`) while JS defaults to dark (`app.js:208`) → flash before `applyAppearanceSettings()`; resolve initial theme via inline script or `prefers-color-scheme`
- Mobile: global `white-space: nowrap` on tables guarantees horizontal overflow on narrow screens; card/stack layout under breakpoint
- No web app manifest/service worker; add PWA if offline/installable is a goal
- Installer/upgrade/backup completeness: installer resumability, root privilege architecture, AI read/manage scope ambiguity, audit log rotation, backup/DR completeness, release provenance/CI, filesystem races flagged in readiness review

## Advanced Feature Additions

### AI & Agent
1. Approval-gated autonomous agent — plan preview, per-step diffs, dry-run mode, signed action log
2. Durable agent tasks — queue, resume after restart, cancellation, artifact retention; "Tasks" tab with replay
3. Workflow recorder → playbook — successful run → schedulable workflow with parameters
4. RAG upgrades — structure-aware chunking, reranker (`bge-reranker`), query expansion, citation chips, per-document ACLs, golden eval harness
5. Model router with evals — route by task class (code, ops, recon, writing), track latency/quality/cost per lane, A/B dashboard
6. Multi-agent roles — SRE, recon, reporter agents with separate tool allow-lists and hand-off summaries
7. Agent memory — per-user workspace notes, pinned facts, tool-result TTL caching

### Security
1. Phishing-resistant MFA — WebAuthn/passkeys in addition to TOTP
2. Policy-as-code for AI/MCP scopes (OPA/Cedar-style), mandatory confirmation for high-risk actions
3. Tamper-evident audit + SIEM export + anomaly detection on login/commands
4. Secret scanning and egress control — scan inputs/outputs, DNS-rebinding-safe egress allow-lists for browse/fetch, file integrity monitoring
5. Continuous SBOM/CVE monitoring with patch windows and auto-remediation guardrails
6. Per-user sandbox isolation — verify `ownerKey` end-to-end, expose in UI

### Operations
1. GitOps desired-state reconciliation — declarative config, drift detection, guarded auto-remediation
2. Operation timeline with one-click rollback — every transaction visible and reversible
3. Predictive capacity — CPU/RAM/disk trends with "days until full" and right-sizing suggestions
4. Fleet mode — multi-host enrollment behind one panel with per-host agents and scoped credentials
5. Maintenance windows and change calendar with approval and automatic alert suppression
6. Automated restore drills on schedule with pass/fail evidence in UI

### UI/UX
1. Command palette + global search (sites, containers, files, docs, operations)
2. Incident timeline combining findings, logs, operations, alerts
3. Live topology map with dependency health and blast-radius hints
4. "Explain this" AI affordance on every card with context + confirm step
5. WCAG 2.2 AA audit — focus management, reduced motion, contrast, keyboard traps in modals/terminal
6. PWA + push notifications for incidents and long-running operations
7. Design tokens for theming/density and component gallery for consistency

### Docs and Test Coverage
- API reference generated from route registry, not self-scrape
- State-migration runbook: versioned migrations, backup, dry-run/report, upgrade gate
- Deploy script documentation: configurable paths/ports, verify release signature, CI builds/uploads artifact
- Migration-upgrade test: fixture upgrades from each prior version
- Signature/deploy test: prove `deploy-panel.sh` refuses unsigned/tampered tree
- i18n, PWA/offline, keyboard navigation, mobile overflow tests

## Suggested Sequence

**Next 2 weeks (stabilize)**
- H2 trusted-proxy client identity + layered throttling
- H4 clean-tree/signed deploy with embedded commit
- H5 integration tests for OAuth, deploy rollback, agent loop
- M1 bounded/persistent sessions and throttles

**Next 30–60 days (harden)**
- H1 unprivileged panel + privileged operation agent
- H3 capability model for AI/MCP scopes
- M2/M3 resumable operations and transactional security state
- M5 hash-chained audit + shipping
- M6 worker state semantics and benchmark routing

**60–90 days (advance)**
- Approval-gated agent + durable tasks
- RAG reranker + eval harness
- GitOps reconciliation, operation timeline rollback, restore drills
- UI command palette, incident timeline, accessibility pass

## Repository State

The working tree currently has six modified files from the agent-mode fix:
```
public/ai-chat.html
public/ai-chat.js
src/ai-agent.mjs
src/routes/ai-engine-routes.mjs
tests/ai-agent.test.mjs
tests/vm-operations.test.mjs
```

The deployed release was built from this dirty tree. Committing and pushing before the next deploy is recommended so production maps to a reviewable commit.
