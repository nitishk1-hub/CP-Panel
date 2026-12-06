# CP-Panel Codebase Review Report

**Repository:** `/home/cyber/Documents/ChatGPT/1PanelServer` (CyberPross CP-Panel)
**Version:** `0.2.0-rc.1` (Apache-2.0, Node.js >=24 ESM)
**Review scope:** All source, frontend, scripts, tests, and docs in the working tree (excluding `node_modules/`, `.git/`, and generated `graphify-out/cache/`).

---

## 1. Executive Summary / Understanding

CP-Panel is a **self-hosted, zero-trust Linux server control plane** with an integrated **AI DevOps control plane** (MCP + OAuth). It is positioned as an open-source alternative to cPanel / 1Panel / aaPanel / CyberPanel.

**Core value proposition (from README):**
- **0 open inbound ports** — management access only via loopback + Cloudflare Tunnel (`127.0.0.1:8787`)
- **Inline Coraza WAF** with OWASP CRS v4 + CrowdSec threat-intel mesh
- **Automated Cloudflare DNS** + 1-click email DNS (MX/SPF/DKIM/DMARC)
- **Isolated Docker orchestration** with container/runtime sandboxing
- **56+ production MCP tools** with OAuth 2.0 PKCE + Streamable HTTP for external AI clients
- **Embedded Grafana 11 + Prometheus** observability
- **Native FTP, WireGuard VPN, ACME/SSL, Git (Gitea) mirrors, self-hosted Docker registry**
- **AI workbench** (chat, knowledge base, sandboxed KVM VM, headless Chrome, local LLM gateway via CP-LGB)

**How it works (architecture):**
- Browser → Cloudflare Tunnel → Nginx edge → CP-Panel (Node 24, Express/native HTTP, loopback `8787`)
- Panel talks to local companions: CP-LGB (Rust LLM gateway, `:17400`), CP-Sandbox (Rust, `:17420`), Gitea (`:3000`), Docker registry (`:5001`)
- Data: SQLite WAL (`knowledge.db`, `ai-chat.db`), JSON state files under `var/`
- Auth: local accounts + MFA (TOTP), role-based access (`admin`/`operator`/`viewer`/`ai-user`), session cookies, recent-auth gates for sensitive changes

**Scale of the codebase:**
| Area | Files | Approx. lines |
|------|-------|---------------|
| `src/` (Node + Python) | 123 | ~19,100 |
| `public/` (frontend HTML/JS/CSS) | 31 | ~17,200 |
| `scripts/` (install/verify/build) | 46 | several thousand |
| `tests/` | 96 | several thousand |
| `docs/` | 36 | ~60+ pages |
| Binary assets (previews, fonts, .deb, release manifest) | ~70 | ~7 MB |

The README badge claims **325/325 tests passing**.

---

## 2. Domain map — what each part does

### Core runtime (`src/`)
- `server.mjs` (1,178 lines) — **monolithic HTTP server + every API route inline.** Express is a dependency but the panel uses a raw `http.createServer` with one giant `if/else` route dispatcher (~100 endpoints).
- `management.mjs` — host metrics (CPU, RAM, disk, Docker, GPU), `containerAction`, `dockerPackages`, etc.
- `identity.mjs` — accounts, sessions, password, MFA, recovery
- `mcp-tools.mjs` — **61 MCP tool definitions** (`panel_discover`, `panel_read`, `panel_manage`, `panel_command`, plus domain tools)
- `mcp-oauth.mjs` / `mcp-http.mjs` — OAuth protected-resource discovery, authorize/token/revoke, Streamable HTTP `/mcp`
- `ai-access.mjs`, `ai-engine.mjs`, `ai-agent.mjs`, `ai-operations.mjs`, `ai-chat-store.mjs`, `ai-workspace.mjs`, `ai-command.mjs`, `knowledge.mjs` — AI workbench, LLM gateway proxy, RAG knowledge base, chat store
- `security-center/*` (10 modules) — Coraza WAF, CrowdSec, GeoIP, rules, events, store, tiles, provider, http-access
- `threat-security.mjs`, `firewall.mjs`, `network-security.mjs`, `network-ids.mjs`, `waf.mjs`, `security-scanner.mjs`, `container-audit.mjs`, `security-service.mjs`, `threat-response.mjs` — overlapping security surface
- `docker-maintenance.mjs`, `docker-workspace.mjs`, `docker-registries.mjs`, `docker-security-audit.mjs`, `docker-model.mjs` — Docker lifecycle, registry, compose, images/volumes/networks
- `websites.mjs`, `web-engine.mjs`, `nginx-config.mjs`, `existing-websites.mjs` — site creation, proxy/static sites, native web engine, OpenResty existing-site management
- `databases.mjs` — native MySQL/PostgreSQL/Redis/MariaDB plan + apply
- `cloudflare.mjs`, `cloudflare-dns.mjs`, `acme-ssl.mjs` — Tunnel, DNS sync, email DNS, TLS issuance
- `git-deploy.mjs` — Gitea mirror + deploy pipelines/webhooks
- `wireguard.mjs` — VPN
- `ftp.mjs` — FTP portal (Pure-FTPd backend)
- `cron-manager.mjs`, `notifications.mjs`, `cloud-backup.mjs`, `uptime-monitor.mjs`, `capacity-forecast.mjs`, `smart-health.mjs`, `health-check.mjs`, `health-monitor.mjs`, `gpu-monitor.mjs` — scheduling, alerts, backups, monitoring
- `readiness-automation.mjs`, `detect.mjs`, `install-preflight.mjs`, `first-run.mjs`, `recover.mjs`, `panel-build.mjs`, `release-integrity.mjs` — installer, readiness, recovery, build/release
- `graphify-bridge.mjs` — code-graph digest/query for AI context reduction
- `operations/*` and `routes/*` — a small set of split route modules (ai-engine, ai-workspace, findings, ftp, system-resources) that `server.mjs` does **not** consistently use

### Frontend (`public/`)
- `app.js` (2,454 lines) — **monolithic SPA:** router, all five views (Overview, Docker, Websites, System, Users & identity), auth forms, modals, tables, charts, terminal wiring, job polling, icons (inline SVG path map), API client
- `style.css` (4,469 lines) — single stylesheet, light + dark themes, accumulated overrides
- Page-specific JS: `ai-chat.js`, `ai-engine.js`, `databases.js`, `ftp.js`, `host-overview.js`, `network-system.js`, `system-resources-ui.js`, `system-tools.js`, `tasks.js`, `websites.js`, `docker-workspace.js` (only 50 lines — mostly unused), `ai-login.js`
- HTML: `index.html`, `ai-login.html`, `ai-chat.html`
- CSS: `ai-chat.css`, `ai-login.css`, `xterm.css`
- Assets: 6 Fira fonts, `panel-icon.svg`, `manifest.webmanifest`, `third-party-notices.txt`
- `tools-bundle.js` — esbuild bundle of `web/tools.mjs` (build step exists in `package.json`)

### Scripts (`scripts/`)
Installer (`install.sh`, `scripts/install.sh`), first-run, finish-install, preflight, deploy-panel, build-release, sign-release, verify-*, CI (`ci-all.sh`), WAF hotfix, nightly backup, operation-agent setup, diagnostics.

### Tests (`tests/`)
96 test files covering nearly every domain (network-security, docker, MFA, AI, databases, firewall, WAF, MCP, installations, etc.).

### Docs (`docs/`)
36 pages: ARCHITECTURE, INSTALLATION, UI, UI-UX-IMPROVEMENT-PLAN, AI-CONNECTIONS, WAF-IDS-CONSOLE, DATABASES, GRAFANA-PANEL-ARCHITECTURE, CLOUDFLARE-TUNNEL-ARCHITECTURE, SECURITY-CENTER implementation/threat-model/network-flows, plus history/delivery/changelog/review docs.

---

## 3. What can be merged / consolidated

The codebase is **feature-complete but fragmented**. The strongest consolidation opportunities:

### 3.1 Split `src/server.mjs` into route modules (highest impact)
`server.mjs` is a 1,178-line god file containing ~100 inline route handlers. The project already has a `src/routes/` directory but only uses 4 of them. Every other endpoint is inlined.

**Merge/split into:**
- `src/routes/auth.mjs` — login, MFA, account, sessions, password, recovery, me, logout
- `src/routes/websites.mjs` — all `/api/websites/*` handlers
- `src/routes/docker.mjs` — all `/api/docker/*`, `/api/compose/*` handlers
- `src/routes/security.mjs` — `/api/security-center/*`, `/api/protection/*`, WAF/IDS
- `src/routes/ai.mjs` — `/api/ai/*`, `/api/ai-engine/*`, knowledge, sandbox
- `src/routes/git.mjs` — `/api/git/*`
- `src/routes/cloudflare.mjs` — `/api/cloudflare/*`
- `src/routes/operations.mjs` — `/api/operations/*`
- `src/routes/health.mjs` — `/api/health`, `/api/version`, `/api/metrics`, `/api/capacity`, `/api/gpus`

This makes `server.mjs` a thin composition root (middleware + mounting) and makes each route testable in isolation.

### 3.2 Consolidate the overlapping security surface
There are **17 security-related files** with blurred boundaries:
- `security-center/*` (10 modules), `threat-security.mjs`, `security-service.mjs`, `threat-response.mjs`, `firewall.mjs`, `network-security.mjs`, `network-ids.mjs`, `waf.mjs`, `security-scanner.mjs`, `container-audit.mjs`, `docker-security-audit.mjs`

**Consolidate into:** a single `src/security/` package:
- `security/index.mjs` — facade (already exists in security-center)
- `security/waf.mjs` — Coraza + rules (merge `waf.mjs` + `security-center/coraza.mjs` + `rules.mjs`)
- `security/ids.mjs` — CrowdSec + network IDS (merge `network-ids.mjs` + `security-center/crowdsec.mjs`)
- `security/firewall.mjs` — UFW/firewall rules (merge `firewall.mjs` + `network-security.mjs`)
- `security/events.mjs` — event store + stream (merge `events.mjs` + `store.mjs`)
- `security/scan.mjs` — security scan + container audit + docker security audit (merge `security-scanner.mjs` + `container-audit.mjs` + `docker-security-audit.mjs`)
- `security/threat.mjs` — threat response/decisions (merge `threat-security.mjs` + `threat-response.mjs` + `security-service.mjs`)

### 3.3 Consolidate Docker tooling
6 Docker files with overlapping concerns:
- `docker-workspace.mjs`, `docker-maintenance.mjs`, `docker-registries.mjs`, `docker-security-audit.mjs`, `docker-model.mjs`, `container-audit.mjs`

**Merge into:** `src/docker/` package (`workspace.mjs`, `maintenance.mjs`, `registries.mjs`, `audit.mjs`). Move `container-audit.mjs` into `security/` (see 3.2).

### 3.4 Consolidate AI tooling
8 AI files:
- `ai-engine.mjs`, `ai-agent.mjs`, `ai-operations.mjs`, `ai-access.mjs`, `ai-chat-store.mjs`, `ai-workspace.mjs`, `ai-command.mjs`, `knowledge.mjs`, plus 2 route files

**Merge into:** `src/ai/` package:
- `ai/engine.mjs` — LLM gateway proxy (existing `ai-engine.mjs`)
- `ai/agent.mjs` — autonomous agent + operations (`ai-agent.mjs` + `ai-operations.mjs`)
- `ai/chat.mjs` — chat store + workspace (`ai-chat-store.mjs` + `ai-workspace.mjs`)
- `ai/access.mjs` — AI credentials/authorization (`ai-access.mjs`)
- `ai/command.mjs` — host command execution (`ai-command.mjs`)
- `ai/knowledge.mjs` — RAG knowledge base (keep separate, well-bounded)

### 3.5 Remove duplicate `install.sh`
`install.sh` exists at repo root **and** `scripts/install.sh` (different sizes: 14,014 vs 3,868 bytes). Keep one canonical location (`scripts/install.sh`) and remove/redirect the other.

### 3.6 Frontend: bundle small page scripts
`public/` has 11 small JS files (50–2,454 lines). `web/tools.mjs` is already bundled via esbuild into `tools-bundle.js`. Consider bundling the page scripts too, or at least moving `docker-workspace.js` (50 lines) — likely dead or superseded — into `app.js` or removing it.

### 3.7 Style sheet
`style.css` (4,469 lines) is one monolithic file with accumulated overrides. Split into scoped partials (`base.css`, `layout.css`, `components.css`, `tables.css`, `forms.css`, `theme-dark.css`) and import them, or keep one file but organize into clearly commented token/component sections (the UI-UX plan already proposes a token system).

---

## 4. What can be optimized

### 4.1 Performance
- **Static asset caching:** `server.mjs` caches raw/brotli/gzip in memory maps — good. But HTML files are re-read and gzipped **per request** (nonce prevents caching). Acceptable for an admin panel, but consider caching the gzipped HTML shell separately from the nonce injection.
- **Docker snapshot cache invalidation:** `invalidateDockerSnapshotCache()` is called in many places; verify it's not causing thundering-herd refetches on rapid UI polling.
- **Rate limiting:** AI connections have per-connection limits (concurrency cap of 4) and security endpoints have IP-based limits — good. Ensure `/api/metrics`, `/api/docker`, and overview charts are also guarded since they're polled every 2s.
- **SQLite:** knowledge/chat use SQLite WAL — good. Confirm `ai-chat-store` and `knowledge` use prepared statements and bounded page sizes.
- **MCP concurrency cap of 4** is documented — raise or make configurable if multiple AI clients connect simultaneously.

### 4.2 Code quality / maintainability
- `server.mjs` mixes concerns (HTTP middleware, auth, rate limiting, audit logging, business logic). Extract audit logging and `X-Panel-Intent` enforcement into middleware.
- Repeated `admin()` + `b.confirm !== true` guard pattern across ~30 endpoints — extract into a `requireConfirm` / `requireAdmin` helper.
- `catch{}` swallow blocks in `getGiteaAuthHeaders`, registry status, mirror loops, etc. — add structured logging so silent failures are observable.
- `body()` parser used inconsistently (some endpoints parse `Object.fromEntries(url.searchParams)` for POST). Normalize to always read the body for POST/PUT.

### 4.3 Reliability
- `install.sh` at root vs `scripts/install.sh` divergence — unify so documentation and the README one-liner point to the same script.
- Nightly backup script path defaults to `/usr/local/sbin/cyberpross-nightly-backup.sh` — verify it's packaged/installed by `install.sh` or document the dependency.
- `PANEL_REQUIRE_SETUP` guard blocks startup until seeded — ensure the installer always seeds, otherwise fresh installs fail to start (a known recovery path exists via `recover.mjs`).

### 4.4 Test coverage
96 test files is strong. As `server.mjs` is split into route modules, port the inline handlers into route-level tests so coverage doesn't regress.

---

## 5. How to make it more attractive & more useful

There is already a **`docs/UI-UX-IMPROVEMENT-PLAN.md`** (prepared 13 Nov 2026, not yet applied) and a **`docs/UI.md`** describing the target design. The implementation has not caught up to the plan. Key gaps:

### 5.1 Accessibility (P1 per the UI plan)
| Issue | Location | Fix |
|-------|----------|-----|
| Body text at 13px; labels at 10–12px; subtitle at 7px | `public/style.css` | Enforce ≥12px operational text, 14–16px normal, tokenized type scale |
| Contrast failures: `#778091` ≈3.98:1, `#98a1af` ≈2.61:1 (need 4.5:1) | `public/style.css` | Replace muted/chart text tokens; verify both themes |
| Icon controls 33×33px; identity tabs ~30px | `style.css`, `app.js` | 44×44px touch targets |
| Modal has heading but no accessible name association; focus on Close | `public/app.js:37` | Link dialog to heading/description; manage initial/return focus |
| Custom form errors lack field association & first-error focus | `public/app.js:20` | `aria-invalid`/`aria-describedby`, focusable error summary |
| App state held in JS variables; URL stays `/` | `public/app.js:3,22,70,79` | URL-backed view/tab/filter state + browser Back/Forward |
| Docker table ~954px wide in 339px viewport at 390px | `docker-workspace.js`, `style.css` | Mobile rows: name/status/action menu; expandable details |
| No skip-to-content link | `public/index.html` | Add keyboard-visible skip link + main focus destination |

### 5.2 Visual / UI polish
The UI-UX plan proposes a calm, token-based design:
- **Tokens:** workspace `#F4F6F9`, surface `#FFF`, primary text `#182230`, secondary `#475569`, primary action `#1D4ED8`, separators `#CBD5E1`; self-hosted IBM Plex Sans / IBM Plex Mono (no Google Fonts)
- **Layout:** single page heading, one primary action per area, status summary, search/filters, resource table, result + last-updated; mobile labeled rows with expandable details
- **Remove:** repeated workspace slogans, decorative dropdown affordances, "Local connection" labels that don't reflect real health, hero/marketing sections

### 5.3 Feature improvements that add real value
1. **Dark theme refinement** — a user-selected dark theme is stored locally but needs verified contrast pairs (not auto-inversion).
2. **Historical metrics** — charts hold only 60 live readings; no server-side history. Add optional downsampled metric retention (e.g., in SQLite) so capacity-forecast and uptime trends are meaningful after refresh.
3. **Unified notifications center** — notifications exist (`notifications.mjs`, Telegram/Discord/Slack/webhooks) but the UI surfaces them weakly; add a notifications inbox + per-channel preference UI.
4. **Saved views / dashboard widgets** — let operators pin containers, sites, or security events to the Overview.
5. **Bulk actions** — multi-select for containers, websites, firewall rules (currently row-by-row).
6. **Search across resources** — global search for containers, sites, users, events.
7. **API docs in-panel** — the `/api/ai/catalog` endpoint lists paths; expose a browsable OpenAPI/Swagger or at least an in-panel API reference.
8. **Mobile app parity** — the mobile drawer exists but several tables are unusable narrow; apply the mobile row pattern from the UI plan.
9. **Onboarding checklist** — after first run, a guided setup (tunnel, WAF, backups, MFA, first site) instead of expecting the operator to discover each destination.

### 5.4 "More useful" — integration & extensibility
- **Plugin/module registry** — `scripts/remove-retired-modules.mjs` hints at a module concept; formalize it so community modules can register routes, UI tabs, and MCP tools without touching `server.mjs`.
- **MCP tool discovery UI** — show which of the 61 MCP tools are enabled, their scopes, and last-used timestamp in System → AI connections.
- **Export/import configuration** — backup/restore of panel settings (not just websites/databases) to JSON for disaster recovery and multi-server cloning.
- **Audit trail UI** — `createAudit` writes to `var/`; add a browsable audit log in the UI (currently export-only via API).

---

## 6. Recommended action plan (priority order)

| Phase | Work | Effort | Impact |
|-------|------|--------|--------|
| **P1 — Safety & structure** | Split `server.mjs` into `src/routes/*`; extract `requireAdmin`/`requireConfirm` helpers | High | High — enables everything else, reduces regression risk |
| **P1 — Security surface** | Consolidate 17 security files into `src/security/` package | Medium | High — clearer trust boundaries, easier to audit |
| **P2 — Dedupe** | Remove duplicate `install.sh`; merge Docker files into `src/docker/`; merge AI files into `src/ai/` | Medium | Medium |
| **P2 — Frontend** | Apply `docs/UI-UX-IMPROVEMENT-PLAN.md`: tokenized CSS, type scale, contrast, touch targets, skip link, focus management, URL-backed routing | High | High — accessibility + perceived quality |
| **P2 — Mobile** | Rework Docker/Websites/System tables into labeled mobile rows with expandable details | Medium | High |
| **P3 — Polish** | Dark-theme contrast verification, notification inbox, bulk actions, global search, in-panel API reference | Medium | Medium |
| **P3 — Value** | Historical metrics retention, onboarding checklist, config export/import, plugin registry | Medium | Medium |

**Suggested first commit:** Split `server.mjs` routes only (no behavior change), add lint/CI gate to prevent the god file from regrowing. Then apply the accessibility fixes from the UI plan before adding new features.

---

## 7. Files worth keeping as-is (do not merge)
- `docs/` — excellent documentation; keep and update as code changes.
- `tests/` — strong coverage; preserve and extend when refactoring routes.
- `public/style.css` structure — keep the dark/light theme mechanism; reorganize, don't rewrite.
- `src/identity.mjs`, `src/mcp-oauth.mjs` — well-bounded auth concerns; keep separate.
- `src/graphify-bridge.mjs` — unique AI context-reduction feature; keep.
- `public/xterm.css` + terminal integration — keep; xterm is a strength.

---

**Bottom line:** CP-Panel is a genuinely ambitious, feature-rich control plane. Its biggest weakness is not missing features but **organizational**: a monolithic server, fragmented security/Docker/AI modules, and a frontend that hasn't caught up to its own documented UI/UX plan. Splitting `server.mjs`, consolidating the security surface, and applying the accessibility/tokenized design from `docs/UI-UX-IMPROVEMENT-PLAN.md` would make it significantly more maintainable, secure, attractive, and useful with relatively low risk.
