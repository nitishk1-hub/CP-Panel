# CyberPross Unified Infrastructure Architecture

CyberPross is a self-hosted, zero-external-API-cost Linux server control plane and local AI workbench composed of three tightly integrated components:

```mermaid
flowchart LR
  User["User / Browser"] --> CF["Cloudflare Tunnel (HTTPS)"]
  CF --> Nginx["Nginx Edge Reverse Proxy + Auth Rate Limiting"]
  Nginx -->|"cyber.cyberpross.cc"| Panel["CP-Panel (Node 24 · 127.0.0.1:8787)"]
  Nginx -->|"ii.cyberpross.cc (Hardened Allowlist)"| Panel
  Nginx -->|"ft.cyberpross.cc (Portal + WebDAV)"| Panel
  Nginx -->|"TCP :21 / :990 Stream"| FTP["Pure-FTPd (127.0.0.1:2121)"]
  Panel -->|"Mgmt Token + SSE"| LGB["CP-LGB Rust Gateway (127.0.0.1:17400)"]
  LGB --> W1["cpu:17401 (Qwen2.5-Coder-3B + 0.5B Draft)"]
  LGB --> W2["deep:17404 (Qwen2.5-Coder-7B + 0.5B Draft)"]
  LGB --> W3["hybrid:17403 (Qwen2.5-1.5B · 8 GPU + 10C)"]
  LGB --> W4["gpu:17402 (Qwen2.5-Coder-0.5B · GT 740)"]
  LGB --> W5["embed:17405 (bge-small-en-v1.5)"]
  Panel -->|"Sandbox Token"| SB["CP-Sandbox Rust Daemon (127.0.0.1:17420)"]
  SB -->|"Loopback SSH :17422"| VM["KVM Micro-VM cp-ai-vm (Ubuntu 24.04)"]
  SB -->|"On-Demand CDP"| Chrome["Ephemeral Headless Chrome (0 MiB idle)"]
  SB -->|"Read-Only NS"| Bwrap["Bubblewrap Host Sandbox"]
  Panel --> SQLite["SQLite WAL: knowledge.db + ai-chat.db"]
  Panel --> Grafana["Embedded Grafana + Unified /prometheus"]
```

## Components

| Component | Path | Language / Runtime | Responsibility |
| --- | --- | --- | --- |
| **CP-Panel** | `/home/cyber/Documents/ChatGPT/1PanelServer` (`/opt/server-panel/app`) | Node.js 24 ESM + SQLite | Control plane, RBAC (`admin`, `operator`, `viewer`, `ai-user`), MFA, `ii.cyberpross.cc` AI Workbench, Multi-Step Agent, Hybrid RAG, Native FTP, MCP Server |
| **CP-LGB** | `/home/cyber/CyberPross/CP-LGB/rust-bridge` (`/opt/cp-lgb/bin/cp-lgb`) | Rust (`axum` + `tokio`) | Multi-worker OpenAI-compatible inference gateway, thermal watchdog, Prometheus `/metrics`, API keys & aliases |
| **CP-Sandbox** | `/home/cyber/CyberPross/CP-Sandbox` (`/opt/cp-sandbox/bin/cp-sandbox`) | Rust (`axum` + `tokio-tungstenite`) | Isolated KVM Micro-VM exec/control, on-demand Headless Chrome + CDP interactive browsing, SSRF guard, Bubblewrap sandbox, JSONL audit log, Prometheus `/metrics` |

## Security Boundaries
- **Edge Rate Limiting**: Nginx `limit_req_zone cp_auth` (`10r/m`, burst `5`) on `/api/login` and `/api/login/mfa` across both `cyber.cyberpross.cc` and `ii.cyberpross.cc`.
- **CLI-Only Password Recovery**: Web password reset (`POST /api/account/reset`) returns `403`; passwords can only be reset via `sudo PANEL_DATA_DIR=/var/lib/server-panel /opt/server-panel/bin/node /opt/server-panel/app/src/recover.mjs <username>`.
- **Hardened AI Portal (`ii.cyberpross.cc`)**: Nginx strictly allowlists auth, AI chat, Agent, Knowledge Base, and Sandbox endpoints; all other CP-Panel admin endpoints return `404`. Supports scoped `ai-user` accounts with zero host-admin access.
- **SSRF & Sandbox Isolation**: All browser URLs (initial and post-navigation final URLs) are resolved and validated against loopback, RFC1918 private, CGNAT, and cloud metadata ranges. KVM VM uses a read-only golden base image (`/mnt/Main1/AI-VM/golden-cp-ai-vm.qcow2`) with instant overlay reset.

## Operations & Backups
- **Atomic Deployment**: `sudo /home/cyber/Documents/ChatGPT/1PanelServer/scripts/deploy-panel.sh` (runs full test suite → snapshots previous app → rsyncs → restarts → verifies `/api/health` → retains 3 newest backups).
- **Nightly Backups**: `cyberpross-backup.timer` (`03:15` daily) writes verified snapshots (`tar -tzf`, `gzip -t`, SQLite `PRAGMA integrity_check`) to `/mnt/Main1/Backups/daily/YYYY-MM-DD/` with 7-day rotation.
