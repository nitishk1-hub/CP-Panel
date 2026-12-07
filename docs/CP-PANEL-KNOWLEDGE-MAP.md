# CP-Panel Knowledge Map 2026-12

## Project Structure

### Core Backend
- `src/server.mjs` — Single-node HTTP server (1133 lines), request handler `:240-1098`
- `src/state-schema.mjs` — Schema version 1, `ensureStateSchema()` at `:7-24`
- `src/identity.mjs` — Sessions (`Map`), throttling, MFA (TOTP/remember browser), `limit()`, `issue()`, `resolve()`
- `src/audit.mjs` — Audit log: `write()`, `tail()`, file rotation `maxBytes=4MB`, retained=3 files
- `src/mcp-tools.mjs` — 56 MCP tool definitions with `toolScope()`, `mutating`, `requiresConfirmation`
- `src/mcp-http.mjs` — Express OAuth sub-app (trust proxy loopback)
- `src/mcp-oauth.mjs` — OAuth discovery/authorization/token/audience
- `src/knowledge.mjs` — RAG/embeddings: `createKnowledgeBase()`, `openDb()`, `chunkText()`, `embedTexts()`, `syncEmbeddings()`, `searchHybrid()`, `maxDocs=1500`

### AI & Agent Subsystem
- `src/ai-engine.mjs` — Gateway orchestrator, config, models, workers, health
- `src/ai-agent.mjs` — Agent loop: `parseToolCall()`, `isActionRequest()`, `runAgentStream()`, tool execution, `maxSteps=6`
- `src/ai-operations.mjs` — Operations runner: `automaticResult()`, host metrics, docker, apt, git, docker-build, security-inspect, network-inspect, test-runner, backup
- `src/routes/system-resources-routes.mjs` — Admin resource controls: AI stack status/stop/start/restart (`cp-lgb`, `cp-sandbox`, `cp-ai-vm`; excludes `kali-agent`/HexStrike), manual RAM disk-cache clear (`sync` + `drop_caches=3`) with rate limit, and a private persisted action history (`var/ai-stack-history.jsonl`, last 10, mode 0600). Injectable dependencies (`configureSystemResources`) make it host-independent for tests.
- `public/ai-chat.js` — Chat UI, agent toggle, SSE rendering, `/agent` vs `/chat` routing.
- `public/ai-chat.html` — "Autonomous Agent" toggle.
- `tests/ai-agent.test.mjs` — Parser/action/nudge tests
- `tests/vm-operations.test.mjs` — Chat scan guard and agent routing tests

### AI Engine & Gateway
- `src/ai-engine.mjs` — `createAiEngine()` with `run`, `privileged`, `gpuMetrics`; workers config from `/etc/cp-lgb/config.toml`
- `docs/AI-CONNECTIONS.md` — Remote MCP with OAuth
- `/api/ai-engine/*` routes: overview, service, models, keys, aliases, benchmarks, config, updates, sandbox, knowledge
- `/api/system/ai-stack/*` + `/api/system/memory/*` (admin): AI stack status/stop/start/restart and manual disk-cache clear; exposed in Overview resource controls and System → Resources & AI.

### Security Subsystem
- Security Center / Coraza WAF / CrowdSec were removed in December 2026; remaining protection lives in `src/threat-security.mjs`, `src/network-ids.mjs` and `src/waf.mjs`.
- `src/security-scanner.mjs` — Scanning surface
- `docs/PRODUCTION-REVIEW.md` — Production gates, root architecture, MFA, filesystem concurrency
- `OPEN-SOURCE-READINESS-REVIEW.md` — 50+ gap items (install, releases, security, backups)
- `scripts/security-review.mjs` — Security review utilities

### Operations & Infrastructure
- `src/tasks.mjs` — Job queue with fsync/rename persistence, `handleApt`, `handleGit`, `handleDockerBuild`, `handleBackup`, `handleSecurityScan`, `handleNetworkInspect`, `handleTestRunner`
- `src/deployment-controller.mjs` — Deploy/release orchestration
- `src/operations/` — Individual ops: apt, git, docker-build, security-inspect, network-inspect, test-runner, project-read, project-edit, deploy, secrets, backup, docker-security-inspect, logs-correlate, security-scan, app-inventory
- `scripts/deploy-panel.sh` — Deploy: tests → stage → atomic symlink → restart → health → rollback
- `scripts/cp-lgb-upgrade.sh`, `scripts/cp-lgb-rollback.sh` — Rust engine upgrade/rollback
- `docs/ARCHITECTURE.md` — Component/security-boundary overview

### File & Container Management
- `src/file-manager.mjs` — File operations (read, edit, restore, upload, owner, permissions)
- `src/file-transaction.mjs` — Transaction-backed file changes with rollback
- `src/ftp.mjs` — FTP server with X-Forwarded-For trust
- `src/websites.mjs` — Website/vhost management
- `src/web-engine.mjs` — Native web engine (proxy/static, install/recover/operate)
- `src/databases.mjs` — Database inventory, plans, prepare/apply/control

### Network & System Services
- `src/network-security.mjs` — Network security controls
- `src/network-ids.mjs` — Intrusion detection
- `src/network-guard.mjs` / `network-guard-cli.mjs` — Guard policies
- `src/firewall.mjs` — Firewall management
- `src/wireguard.mjs` / `wg-rollback.mjs` — WireGuard VPN
- `src/host-resources.mjs` / `host-service.mjs` — Host resource monitoring and service control
- `src/gpu-monitor.mjs` — GPU worker monitoring

### Infrastructure & Deployment
- `scripts/install-cp-lgb.sh` — CP-LGB installation (workers, models, ports 17400-17407)
- `scripts/install.sh` — Full panel installer
- `scripts/deploy-panel.sh` — Deploy pipeline
- `scripts/sign-release.mjs` / `scripts/build-release.mjs` — Release signing (Ed25519), SBOM, hashes
- `src/release-integrity.mjs` — Release verification (fingerprint, source/node/manifest)
- `config/` — TOML configs in `/etc/cp-lgb/config.toml`
- `/opt/cp-sandbox/bin/cp-sandbox` — Rust KVM micro-VM + virtual browser daemon (port 17420)
- `cp-ai-vm.service` — AI VM auto-wake (1800s idle timeout)

### Frontend UI
- `public/app.js` — Main controller (view routing, rendering, modals, forms)
- `public/nav.js` — Sidebar navigation tree: chevron submenu toggles (persisted in localStorage), minimized-rail icon-only flyout positioning, and dynamic nav visibility from the API catalog
- `public/style.css` — Single stylesheet; the sidebar/rail section near the top is authoritative (icon-only rail with hover flyouts)
- `public/index.html` — Entry point, script tags, skip link, live region; nav markup wraps each parent + submenu pair in `.nav-item-group`
- `public/ai-chat.js` / `ai-chat.html` / `ai-chat.css` — AI chat UI
- `public/ai-login.js` / `ai-login.html` / `ai-login.css` — Login flow
- `public/tools-bundle.js` — Bundled tool definitions (107 bytes)
- `public/app.js` components: nav tabs, modals, tables, forms, tool rendering

### Test Suite
- `tests/` — 88 test files
- `tests/ai-agent.test.mjs` — Tool-call parsing, action request, nudge
- `tests/vm-operations.test.mjs` — Chat scan guard, agent routing
- `tests/state-schema.test.mjs` — Schema version enforcement
- Other test files: panel, operation-api, tasks, ftp, ai-engine, install, update, system-resources (AI stack control, rate limit, history persistence)

### Scripts & Tooling
- `scripts/` — 70+ scripts (deploy, install, upgrade, backup, sign, verify, diagnose, check, preflight, publication-check, etc.)
- `package.json` — Dependencies, scripts, `private: true`
- `package-lock.json` — Pinned dependencies
- `docs/` — 25+ documentation files
- `.github/workflows/check.yml` — CI: checkout, npm ci, secret-leak guard, npm check, npm test, npm build:tools, npm publication:check

### Deployment & Runtime
- `server-panel.service` — Root user, `NoNewPrivileges=false`, agent socket
- `cp-sandbox.service` — Runs as `cyber:cyber`, 1536M memory, 150% CPU quota
- `cp-ai-vm.service` — Inactive but auto-wake enabled (1800s idle timeout)
- Live: `https://ii.cyberpross.cc/`; local health: `http://127.0.0.1:8787/api/health`
- Active release: `/opt/server-panel/releases/1796407586.2113552`; `/opt/server-panel/app` is symlink
- Health: `{"status":"ready","build":"fd45331fda47"}`
- Sandbox: `127.0.0.1:17420`; VM SSH port `17422`; models in `/home/cyber/CyberPross/CP-LGB/models/`
- Node: `v24.22.3`; npm: `11.19.1`; 20 CPU cores, 30 GiB RAM, 1.8T disk (221G used)

### CP-LGB engine tuning (2026-12-05)
- `/etc/cp-lgb/config.toml` cpu worker: context_size=32768, parallel_slots=2 (→ 16384 per slot), cache_reuse=8192 (llama-server --cache-reuse, maps in rust-bridge/src/worker.rs:532)
- scheduler: request_timeout_secs=600 (CPU prefill ~25 tok/s at multi-k prompts), queue_timeout_secs=120
- All worker contexts raised (cpu/deep/uncensored 16384→32768 total; gpu 4096; hybrid/uncensored-fast 8192)
- OpenCode config with all lanes: docs/opencode-cyberpross.json (per-slot limits must match: context ≤16384 for cp-lgb lanes)
- Verified: first 7.3k-token prompt 282s, subsequent same-prefix requests ~4s with cached_tokens≈99% even with interleaved small clients
