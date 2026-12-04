# CP-Panel — Full Review and Improvement Plan

Prepared 4 December 2026. Scope: architecture, security, AI/agent subsystem, operations, tests, and UI, based on direct inspection of the working tree at commit `59ad6e8` plus the existing readiness/production reviews. This is a code and design review, not a penetration test or clean-host install certification.

## 1. Snapshot

| Area | Finding |
| --- | --- |
| Size | 103 modules in `src/`, 88 test files, ~16k lines of front-end JS/CSS, 56 MCP tools |
| Tests | `npm test` passes 306/306; `npm run check` syntax-checks 261 files |
| Deploy | Atomic release symlink + health check + rollback (`scripts/deploy-panel.sh`) |
| Runtime | Panel runs as **root**; terminal drop-in sets `NoNewPrivileges=false` |
| AI | Local CP-LGB gateway on `127.0.0.1:17400`; lazy worker lanes + embed worker |
| Security | TOTP MFA, per-attempt throttling, CSP with nonce, Host allow-list, Ed25519 release signing, SBOM |
| Coverage gaps | 15 modules have no direct test import, including `mcp-http`, `deployment-controller`, `project-editor`, `security-service`, `interactive-terminal` |

**What is already strong:** defense-in-depth on the HTTP boundary (strict Host check, no-referrer, nonce CSP, `SameSite=Strict` cookies), signed release manifests with file-level hashes, atomic deploy/rollback, sandboxed VM/browser execution with separate audit log, transaction-backed file/component changes, and a genuinely broad MCP tool surface.

---

## 2. High-priority issues

### H1. Root web process is the dominant security boundary — split it

`server-panel.service` runs as `User=root`, and `terminal.conf` re-enables privilege escalation (`NoNewPrivileges=false`) so the web process can spawn a root PTY. Every API/UI parsing bug is therefore a host-takeover candidate. This is acknowledged in `docs/PRODUCTION-REVIEW.md` §10 and `OPEN-SOURCE-READINESS-REVIEW.md` §26.

**Why it matters:** the panel already ships a privileged operation agent (`PANEL_AGENT_SOCKET`, `server-panel-agent.service`) and `privileged-agent.mjs`. The architecture is most of the way there.

**Recommendation**
- Run `server-panel` as a dedicated unprivileged user with `NoNewPrivileges=true`, `ProtectSystem=strict`, `ProtectHome=read-only`, `RestrictAddressFamilies`, and a narrow writable state dir.
- Move PTY, package, service, and privileged file operations behind the existing operation-agent socket with an allow-listed, typed RPC surface (command + argv, no shell strings where possible).
- Keep root only in the small agent unit; audit every RPC with actor/request ID.
- If the root design is retained short-term, state the "single-host, full-trust administrator" contract in the README and gate public exposure behind that warning.

### H2. Client identity is wrong behind the tunnel — login throttling is a global lockout

`src/server.mjs:350` uses `req.socket.remoteAddress` as the rate-limit and audit key. In this deployment `cloudflared` → local WAF/nginx → `127.0.0.1:8787`, so **every** request appears to come from loopback. `identity.mjs:23` allows 5 attempts per minute per key, so five failed logins from anywhere block **all** administrators for a minute (repeatable DoS), and session/audit records store `127.0.0.1` instead of the real client.

Additionally, `src/ftp.mjs:1057` trusts `X-Forwarded-For` directly, which is spoofable if anything can reach the FTP HTTP surface without a trusted proxy.

**Recommendation**
- Add an explicit trusted-proxy list (loopback + WAF only). Derive client IP from `CF-Connecting-IP` / the right-most untrusted `X-Forwarded-For` hop, and reject/normalize malformed values.
- Use layered buckets: per real IP, per account, and per ASN/global, with exponential backoff and a persistent counter store. Never let one bucket block all logins.
- Record the resolved client IP and `X-Request-Id` in the audit record.
- Add a test that simulates tunnel headers (`CF-Connecting-IP`, `X-Forwarded-For`) and asserts distinct clients get distinct buckets.

### H3. AI/MCP scope names overstate isolation

`read` is not read-only in a security sense: admin GET file/download routes can return root-readable config, panel state, and credentials when `PANEL_FILE_ROOT=/`. `manage` permits deployment/file/container operations that can reach host code execution without the `command` scope. This is documented (`OPEN-SOURCE-READINESS-REVIEW.md` §25) but remains surprising to integrators.

**Recommendation**
- Rename/label scopes as trust tiers, not security boundaries: `read` → "panel read (may include secrets)", or better, add resource allow-lists.
- Introduce a real capability model: `{resource, action}` with per-connection grants, path roots, secret exclusions, and a `command`-only host tier.
- Redact known secret paths/values from AI reads; add an explicit deny-list for keys, tokens, and `/etc/server-panel`.
- Add scope-escape regression tests through files, Compose bind mounts, and app deploy.

### H4. Production deploys from a dirty working tree

`scripts/deploy-panel.sh:39` rsyncs the source directory (excluding `.git`) and never checks the commit or dirty state. The currently active release was built from six modified, uncommitted files. Meanwhile `build-release.mjs` / `sign-release.mjs` already produce signed, hashed artifacts — the deploy path bypasses that strength.

Related release-integrity gaps found during this review:
- Install/update verify the bundled `RELEASE-PUBLIC.pem` against the same bundle (trust-on-first-use), not an independently provisioned trust anchor.
- The checked-in `dist/*.tar.gz` predates the signed manifest by two days, so the artifact cannot be assumed to match the signature.
- `BUILD.json`, `SECURITY-AUDIT.json`, and `MANIFEST.sha256` are excluded from the signed `entries` list, yet `diagnostics.mjs` reports `BUILD.json` as build identity.
- `deploy-panel.sh` hard-codes `SRC`, `/opt/server-panel`, and health-check port `8787`, and only syntax-checks four files.

**Recommendation**
- Refuse to deploy when `git status --porcelain` is non-empty unless `--allow-dirty` is explicit.
- Deploy from `git archive <sha>` (or the signed release tarball), embed the SHA in `build`, and expose it in `/api/health` and the UI footer.
- Keep the current atomic symlink + health + rollback; add a post-deploy `verifyRelease` check when a signed manifest exists.
- Pin the public key out-of-band (installer arg or `/etc/server-panel/release-public.pem` shipped separately), include `BUILD.json`/`SECURITY-AUDIT.json` in the manifest, and rebuild `dist/` from the current commit.
- Make paths/ports configurable and run `npm run check` over all of `src/` and `public/` in the deploy script.
- Add CI that builds the release artifact and uploads it, so production never compiles ad hoc.

### H5. High-risk modules have no tests

Modules with no direct test import: `mcp-http.mjs` (OAuth/MCP transport), `deployment-controller.mjs`, `project-editor.mjs`, `security-service.mjs`, `interactive-terminal.mjs`, `acme-ssl.mjs`, `recover.mjs`, `nginx-config.mjs`, `operation-agent-unit.mjs`, `operation-client.mjs`, `protection-edge-cli.mjs`, `log-correlator.mjs`, `docker-security-audit.mjs`, `kali-inventory.mjs`, `routes/ftp-routes.mjs`.

**Recommendation**
- Prioritize integration tests for: OAuth discovery/token/audience flow, deployment preview→apply→rollback, agent tool loop (VM/browse/fetch tools with a fake sandbox), and terminal session authorization.
- Add `c8`/`node --test --experimental-test-coverage` with a ratchet (start at today's number, never decrease).
- Add one Playwright smoke path: login → MFA → dashboard → AI chat → agent step rendering.

---

## 3. Architecture and maintainability

The backend is one raw `node:http` server built in a single factory: `createPanel()` spans almost all of `src/server.mjs:68-1118`, and the request handler spans `:240-1098` with ~109 inline path checks. Only FTP, AI-engine, and findings routes are delegated to `src/routes/`; everything else is inline.

**Concrete consequences**
- Cross-cutting policy is duplicated: `confirm !== true` appears 34 times in `server.mjs`, plus once in the FTP route and throughout the AI-engine route. There is no shared auth/admin/confirm/validation/audit/error middleware.
- `/api/ai/catalog` reads `server.mjs` source and regex-scrapes route strings (`server.mjs:388`), with a long hard-coded list for delegated routes. Renaming a route silently drops it from the advertised catalog.
- Static assets have three sources of truth: the server map (`server.mjs:66`), `panel-build.mjs:4`, and `index.html` script tags. Adding an asset requires editing several places.
- Error handling is inconsistent: one top-level catch converts unknown errors into a generic 500 (`server.mjs:1098`), while many `catch(() => {})` blocks discard diagnostics.
- Dead UI stubs remain (`dockerNavTabs`, `bindDockerSubnav`, `systemNavTabs`, `bindSystemSubnav` in `public/app.js:110-149`).

**Recommendation:** extract a route registry and a middleware chain (identity, role, mutation intent, `confirm`, schema validation, audit, error mapping) so `server.mjs` becomes composition plus lifecycle. Generate the catalog and static manifest from that registry, and add route-contract tests that exercise every advertised path.

---

## 4. Medium-priority issues

### M1. In-memory sessions and throttles

`identity.mjs` keeps sessions, attempts, MFA challenges, and enrollments in `Map`s. Restarting the panel signs everyone out. `attempts.size > 2000` calls `attempts.clear()`, which an attacker can trigger to wipe lockouts; `sessions.size > 1000` calls `sessions.clear()`, signing out every user.

**Fix:** persist sessions (or use signed tokens with a revocation table), use LRU eviction instead of `clear()`, and back throttles with a small persistent store or bounded LRU.

### M2. Operations are durable but not resumable

Acknowledged in `OPEN-SOURCE-READINESS-REVIEW.md` §33: task history is persisted, but callbacks/plans are not; restarted jobs are marked interrupted rather than reconciled with APT/Docker/service state. New queued jobs are acknowledged before their history write is guaranteed.

**Fix:** write intent before ACK, assign operation IDs/idempotency keys, add per-operation reconcilers, define cancellation/timeouts/process-group behavior, and serialize conflicting package operations.

### M3. Partial-failure security reconciliation

`createThreatSecurity().mode()` changes provider mode, IDS, response rules, and routing in several steps; the catch path only partially restores state (§34). Model this as a transaction with a recorded previous-state snapshot and a rollback that runs unconditionally, then verify the effective state.

### M4. Agent step budget is very small

`src/ai-agent.mjs`: last 12 messages, `maxSteps` capped at 6, default `max_tokens = 768`, one tool per turn, no retry on malformed tool JSON, no approval gate.

**Fix:**
- Make step/token budgets configurable per request and per role.
- Add a **plan → approve → execute** mode: show the planned tool sequence and command previews before running; require approval for destructive commands (`rm`, `dd`, package removal, `systemctl stop`, DB drops).
- Stream partial tool arguments and step artifacts; persist tool observations as task records.
- Add a retry/repair pass for malformed `TOOL_CALL` JSON, and parallelize independent read-only calls.
- Bridge sandbox audit entries into the panel audit stream so agent actions appear in one timeline.

### M5. Audit log is too small and not tamper-evident

`src/audit.mjs` rotates at 4 MB with 3 files and stores a small fixed field set. For a root-capable panel this is thin.

**Fix:** configurable retention/size, hash-chain each record (`prevHash`), ship to syslog/OTel/SIEM, include `requestId`, resolved IP, actor, target, outcome, and a redacted argument summary. Alert on write failure instead of silently dropping (`queue=next.catch(()=>{})`).

### M6. Worker health semantics create false alerts

Lazy workers (`deep`, `hybrid`, `uncensored`) report `healthy:false` and `loaded_model:null` while idle, because they are only started on demand. Any dashboard that maps `healthy` to an alert will page on normal idle state. The GPU lane is limited to a 0.5B model (3.6 GB Kepler VRAM), while the 7B lane is CPU-only at 4–8 threads.

**Fix:** expose `state: idle|loading|ready|failed` and a `healthy` that means "no failure", not "loaded". Add per-model benchmark history and route by latency/quality. Consider a larger GPU allocation or quantized 3B/7B if the card allows, and document the CPU-only fallback.

### M7. Front-end is a monolith with no static checks

`public/app.js` is 2,317 lines, `style.css` is 3,907 lines, and rendering is string-template `innerHTML` (mostly escaped with `esc()`, but easy to regress). There is no linter, formatter, typecheck, or component test; `server.mjs` has 27 lines over 400 characters.

Two concrete lifecycle bugs: modules assign the single global `poll` interval (`app.js:4`, `host-overview.js:95`, `ai-engine.js:219`, `databases.js:36`) so one interval can overwrite and leak another; and `confirmOperation()` adds a new dialog `cancel` listener on every call (`app.js:104`) that is only removed when cancel fires, so handlers accumulate.

**Fix:** incremental migration to ES modules bundled with esbuild (already a dependency), JSDoc + `tsc --checkJs` or ESLint with `no-unsanitized`, a central timer registry with disposal, split CSS into tokens/components, and a small DOM test harness. Keep the nonce-based CSP.

### M8. Installer/upgrade/backup completeness

Already flagged in the readiness review: installer resumability, upgrade rollback, backup/DR completeness, and filesystem races. The repo has good building blocks (`recovery-verification`, `backup-verification`, `component-transaction`, `deploy` rollback) — close the loop with automated restore drills and a documented RPO/RTO.

### M9. Synchronous work on the request path

`server.mjs:196-197` uses `brotliCompressSync`/`gzipSync` for static assets; HTML is re-gzipped on every request (`:210`); every JSON response over 2 KB is synchronously gzipped in `send()` (`:249`); and `tasks.mjs:185-188` fsyncs and renames task state before acknowledging. Large inventory responses and first-load bundles block the event loop, stalling WebSocket/SSE and every other request.

**Fix:** pre-compress static assets at build time or use async/worker-thread compression, cache compressed HTML, and move task-intent persistence off the response path (or batch/queue it). Keep fsync, but do it asynchronously with a bounded queue.

### M10. Map-wide eviction silently disables limits

Two limits reset by clearing the whole map rather than evicting one entry:
- `server.mjs:782`: `securityLimits.clear()` when the map exceeds 100 keys — an attacker rotating 101 keys resets every user's security-center counter.
- `server.mjs:762`: `databasePlans.clear()` when the map exceeds 25 — outstanding review plans vanish and users get a 404.

**Fix:** bounded LRU/TTL eviction with per-key cleanup, and return an explicit "plan expired" error instead of clearing everything.

### M11. No state-schema migration path

`state-schema.mjs:2` pins schema 1 and throws on any mismatch; `update-service.sh:136` explicitly defers migrations. A schema change currently requires manual state intervention, which is risky for an in-place upgrade product.

**Fix:** versioned migrations with backup, dry-run/report mode, and an upgrade gate; add a test that upgrades a fixture from each prior version.


---

## 5. Low-priority / polish

- `package.json` is `private: true`, but there is no `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, issue/PR templates, or code of conduct.
- README claims "54 production MCP tools"; the code exposes **56**, and README also says "all 254 tests must pass" while the suite now runs 306 — doc drift worth generating instead of hand-maintaining.
- `GET /api/health` returns worker PIDs/ports; fine on loopback, but trim if it is ever proxied.
- No ESLint/Prettier/EditorConfig.
- Add `SECURITY.md` with private disclosure instructions and a supported-version policy.
- Add a `docs/` index and a machine-readable API/OpenAPI spec generated from the route registry rather than runtime source scraping.
- Accessibility: command palette has `role="listbox"` but no `aria-activedescendant`/`aria-controls`; forms lack field-level `aria-invalid`/`aria-describedby`; dynamic tables lack `<caption>`/`scope`; sub-navigation is buttons rather than links/tabs. The project's own `docs/UI-UX-IMPROVEMENT-PLAN.md` already tracks several of these.
- Theme FOUC: CSS defaults to light (`style.css:1`) while JS defaults to dark (`app.js:208`), so dark-mode users see a flash before `applyAppearanceSettings()` runs. Resolve the initial theme in a tiny inline script or CSS `prefers-color-scheme`.
- Mobile: global `white-space: nowrap` on tables guarantees horizontal overflow on narrow screens; consider a card/stack layout under a breakpoint.
- No web app manifest/service worker; if offline or installable use is a goal, add a PWA. Otherwise leave it out and document that choice.

---

## 5. Advanced feature additions

### AI and agent
1. **Approval-gated autonomous agent** — plan preview, per-step diffs, dry-run mode, and a signed action log. This is the single biggest usability/safety upgrade for "agent mode".
2. **Durable agent tasks** — queue, resume after restart, cancellation, and artifact retention; surface as a "Tasks" tab with replay.
3. **Workflow recorder → playbook** — turn a successful agent run into a reusable, schedulable workflow with parameterized inputs.
4. **RAG upgrades** — structure-aware chunking, reranker (`bge-reranker`), query expansion, citation chips in chat, per-document ACLs, and a 50-question golden eval harness with regression scores.
5. **Model router with evals** — route by task class (code, ops, recon, writing), track latency/quality/cost per lane, and expose an A/B dashboard.
6. **Multi-agent roles** — SRE, recon, and reporter agents with separate tool allow-lists and hand-off summaries.
7. **Agent memory** — per-user workspace notes, pinned facts, and tool-result caching with TTL.

### Security
1. **Phishing-resistant MFA** — WebAuthn/passkeys in addition to TOTP.
2. **Policy-as-code** for AI/MCP scopes (OPA/Cedar-style), with per-tool risk levels and mandatory confirmation for high-risk actions.
3. **Tamper-evident audit + SIEM export**, plus anomaly detection on login and command patterns.
4. **Secret scanning and egress control** — scan agent inputs/outputs, enforce DNS-rebinding-safe egress allow-lists for `browse`/`fetch`, and add file-integrity monitoring.
5. **Continuous SBOM/CVE monitoring** with patch windows and auto-remediation guardrails.
6. **Per-user sandbox isolation** — verify `ownerKey` isolation end-to-end and expose it in the UI.

### Operations
1. **GitOps desired-state reconciliation** — declarative config, drift detection, guarded auto-remediation.
2. **Operation timeline with one-click rollback** — every transaction (file, package, service, deploy) visible and reversible.
3. **Predictive capacity** — CPU/RAM/disk trends with "days until full" and right-sizing suggestions.
4. **Fleet mode** — enroll multiple hosts behind one panel with per-host agents and scoped credentials.
5. **Maintenance windows and change calendar** with approval and automatic suppression of alerts.
6. **Automated restore drills** on a schedule, with pass/fail evidence in the UI.

### UI/UX
1. **Command palette + global search** (sites, containers, files, docs, operations).
2. **Incident timeline** combining findings, logs, operations, and alerts on one screen.
3. **Live topology map** (the graph bridge exists) with dependency health and blast-radius hints.
4. **"Explain this" AI affordance** on every card, with context and a confirm step before any action.
5. **WCAG 2.2 AA audit** — focus management, reduced motion, contrast, keyboard traps in modals/terminal.
6. **PWA + push notifications** for incidents and long-running operations.
7. **Design tokens** for theming/density (appearance controls already exist) and a component gallery for consistency.

---

## 6. Suggested sequence

**Next 2 weeks (stabilize)**
- H2 trusted-proxy client identity + layered throttling.
- H4 clean-tree/signed deploy with embedded commit.
- H5 integration tests for OAuth, deploy rollback, agent loop.
- M1 bounded/persistent sessions and throttles.

**Next 30–60 days (harden)**
- H1 unprivileged panel + privileged operation agent.
- H3 capability model for AI/MCP scopes.
- M2/M3 resumable operations and transactional security state.
- M5 hash-chained audit + shipping.
- M6 worker state semantics and benchmark routing.

**60–90 days (advance)**
- Approval-gated agent + durable tasks.
- RAG reranker + eval harness.
- GitOps reconciliation, operation timeline rollback, restore drills.
- UI command palette, incident timeline, accessibility pass.

---

## 7. Repository state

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
