# H1 Boundary Split Plan (staged, no big-bang)

## Goal
Move privileged execution out of the public-facing web process into a typed local operation agent, so the web process can run unprivileged with strict systemd hardening.

## Current state
- `src/server.mjs` runs as the web/API process and also performs privileged/local operations (Docker, systemd, files, backups, security engines, sandbox control, etc.).
- `src/operation-agent.mjs` (new foundation) defines a typed RPC command registry and local request/response envelope. It is **not** yet the execution boundary.

## Staged cutover
1. **Foundation (this slice):** typed operation registry + local Unix-socket RPC client/server skeleton; no behavior change.
2. **Read-only extraction:** route selected read-only privileged reads (health/metrics/docker snapshot/grafana status) through RPC when `PANEL_OPERATION_SOCKET` is enabled; fallback to in-process for dev.
3. **Mutating extraction:** move mutating operations (service actions, backup run, docker actions, web-engine, security mode) behind RPC with explicit command names, validated payload schemas, and audit actor propagation.
4. **Process split:** run `server-panel-web.service` (unprivileged, `NoNewPrivileges=yes`, `ProtectSystem=strict`, no docker/socket group) and `server-panel-ops.service` (privileged, minimal surface, Unix socket only).
5. **Hardening/cleanup:** remove direct privileged imports from web process; add contract tests; enforce systemd sandboxing and socket ACL.

## Safety rules
- No big-bang switch: RPC path is opt-in via env/socket presence.
- Every RPC command has a fixed name + input validation + explicit audit metadata.
- Web process never receives raw shell execution capability; only typed commands.
- Rollback = unset `PANEL_OPERATION_SOCKET` / restart old single-process service.

## Status
- [x] Plan document
- [x] Typed RPC skeleton (`src/operation-agent.mjs`)
- [ ] Read-only command pilot
- [ ] Mutating command pilot
- [ ] Dual-systemd cutover
- [ ] Hardening/contract tests
