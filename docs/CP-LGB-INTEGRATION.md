# CyberPross Legacy GPU Bridge (CP-LGB) — CP-Panel Integration

## Overview

CP-LGB (`CyberPross Legacy GPU Bridge`) is integrated natively into **CP-Panel** as the **AI Engine** module. It preserves CP-LGB's low-overhead Rust core (`Axum`, `Tokio`, `Reqwest`, `Serde`) and isolated `llama-server` CPU/GPU inference worker processes while reusing CP-Panel's authentication, role-based access control, audit trail, design system, and deployment model.

### Architecture

```text
Browser / Admin UI (CP-Panel 12 AI Engine Pages)
        │  Cookie session + CSRF (Admin RBAC)
        ▼
CP-Panel Node.js Backend (127.0.0.1:8787)
  ├── /api/ai-engine/*          ──(X-CP-LGB-Mgmt-Token)──▶ CP-LGB Rust Gateway (127.0.0.1:17400)
  ├── /api/ai-engine/v1/*       ──(Bearer cp_lgb_...)────▶   ├── CPU Worker: llama-server (127.0.0.1:17401)
  └── Scoped systemd controller ──(cp-lgb.service only)──▶   └── GPU Worker: llama-server Vulkan (127.0.0.1:17402)
```

### Rust Core Modules (`/home/cyber/CyberPross/CP-LGB/rust-bridge/src/`)

| Module | Responsibility |
| --- | --- |
| `config.rs` | Versioned `/etc/cp-lgb/config.toml` loader, schema migrations, strict validation, atomic write + `.bak` rollback, hardware profiles |
| `storage.rs` | Atomic `0600` JSON persistence in `/var/lib/cp-lgb` and bounded `audit.jsonl` trail |
| `auth.rs` | Separate management token (`mgmt.token`) and SHA-256 hashed inference API keys (`cp_lgb_*` shown once), scopes, expiration, 60s RPM rate limits |
| `hardware.rs` | CPU feature detection (AVX2/FMA), RAM/swap, Vulkan device discovery distinguishing physical GPUs vs `llvmpipe`, `fp16` detection via `llama-bench --list-devices`, cached 5s `nvidia-smi` telemetry preserving `N/A` utilization |
| `models.rs` | Storage-confined GGUF registry, binary GGUF header parser, symlink/path-traversal protection, active-model delete guard, SSRF-protected resumable `.part` downloader with optional SHA-256 verification and atomic rename |
| `worker.rs` | Process-isolated `llama-server` supervisor (`cpu` + `gpu`), Kepler safe flags (`GGML_VK_DISABLE_F16=1`, `-fa off`, `-ub 16`), health probes, thermal throttling, auto-recovery, graceful child termination |
| `scheduler.rs` | Bounded request queue, `OwnedSemaphorePermit` worker reservation held across full SSE streams, no auto-retry after partial stream chunks, benchmark-informed `AUTO` routing |
| `mapping.rs` | External alias mapping (`AUTO`, `CPU`, `GPU`, `HYBRID`, `PARALLEL`, `COMPATIBILITY`) with explicit fallback policies (`fallback_to_cpu`, `fail_fast`, `queue_wait`) |
| `metrics.rs` | Live active/queued/completed/failed counters, prompt & generation tok/s, TTFT, P50/P95/P99 latency, bounded 5s time-series history, Prometheus `/metrics` output |
| `benchmark.rs` | Controlled `llama-bench -o json` comparison (CPU-only sequential, CPU-only concurrent, CPU+GPU concurrent) blocked during active inference unless explicitly forced |
| `logging.rs` | Secret redaction (`cp_lgb_*`, `Bearer`, `Authorization`), in-memory ring buffer, bounded file tailing |
| `routes.rs` | OpenAI-compatible `/v1/models`, `/v1/chat/completions`, `/v1/embeddings` (embedding models only), `/health`, `/metrics`, and authenticated `/api/v1/*` management endpoints |
| `error.rs` | Structured `AppError` JSON responses |

---

## Filesystem Layout

- **Executable**: `/opt/cp-lgb/bin/cp-lgb` (rollback copy: `/opt/cp-lgb/bin/cp-lgb.previous`)
- **Configuration**: `/etc/cp-lgb/config.toml` (rollback copy: `/etc/cp-lgb/config.toml.bak`)
- **Persistent State**: `/var/lib/cp-lgb/` (`mgmt.token`, `keys.json`, `aliases.json`, `benchmarks.json`, `audit.jsonl`)
- **Managed Model Storage**: `/home/cyber/CyberPross/CP-LGB/models`
- **Inference Binaries**: `/home/cyber/CyberPross/CP-LGB/src/llama.cpp/build-legacy-vulkan/bin/{llama-server,llama-bench}`
- **Systemd Unit**: `/etc/systemd/system/cp-lgb.service` (`KillMode=control-group` ensures all child `llama-server` processes stop when `cp-lgb.service` stops)

---

## Configuration Schema (`/etc/cp-lgb/config.toml`)

Key sections validated on load and before atomic updates:

- `[server]`: `bind_host` (restricted to `127.0.0.1` by default), `port` (`17400`), optional `docker_bridge_enabled` (`false` by default) + `docker_bridge_host` (`172.17.0.1`), `max_body_bytes`, `log_prompts` (`false` by default)
- `[paths]`: `llama_server_bin`, `llama_bench_bin`, `model_storage_dir`, `state_dir`, `log_dir`
- `[auth]`: `require_inference_key` (`true`), `default_rate_limit_rpm` (`120`)
- `[scheduler]`: `default_policy` (`AUTO`), `max_queue_size`, `queue_timeout_secs`, `request_timeout_secs`, `health_check_interval_secs`, `worker_startup_timeout_secs`, `max_worker_restarts`, `auto_recover_workers`
- `[monitoring]`: `sample_interval_secs` (`5`), `history_retention_samples` (`720`), `gpu_cache_ttl_secs` (`5`), `prometheus_enabled`
- `[thermal]`: `warning_temp_c` (`78.0`), `throttle_temp_c` (`85.0`), `resume_temp_c` (`75.0`), `throttle_action` (`fallback_cpu`)
- `[[workers]]`: per-worker definitions (`cpu` on `17401`, `gpu` on `17402`, `hybrid` partial offload on `17403`) with `enabled`, `device`, `profile`, `gpu_layers`, `threads`, `context_size`, `batch_size`, `ubatch_size`, `parallel_slots`, `flash_attn`, `disable_fp16`, `memory_limit_mb`
- `[[hardware_profiles]]`: named profiles (`cpu-balanced`, `hybrid-kepler`, `kepler-safe`) for multi-GPU/legacy compatibility without assuming FP16 support.

---

## API Reference

### OpenAI-Compatible Inference Endpoints

Authenticated via `Authorization: Bearer cp_lgb_...` (SHA-256 verified against `/var/lib/cp-lgb/keys.json`):

- `GET /v1/models` (or via CP-Panel: `GET /api/ai-engine/v1/models`)
- `POST /v1/chat/completions` (or `POST /api/ai-engine/v1/chat/completions`) — supports streaming SSE (`"stream": true`) and non-streaming JSON
- `POST /v1/embeddings` (or `POST /api/ai-engine/v1/embeddings`) — permitted only for compatible embedding models

### CP-Panel Authenticated Management Endpoints

Protected by CP-Panel admin authentication + CSRF + audit logging (`src/server.mjs` + `src/ai-engine.mjs`):

- `GET /api/ai-engine/overview` — Live service health, workers, models, telemetry, recent failures
- `GET /api/ai-engine/service` & `POST /api/ai-engine/service` — Scoped `start|stop|restart|enable|disable` on `cp-lgb.service` only
- `GET /api/ai-engine/hardware` & `POST /api/ai-engine/hardware/profile` — CPU/GPU/Vulkan discovery and profile updates
- `GET /api/ai-engine/models`, `POST /api/ai-engine/models/{activate,unload,download,delete}` — GGUF lifecycle
- `GET /api/ai-engine/workers` & `POST /api/ai-engine/workers/action` — Individual CPU/GPU worker control
- `GET /api/ai-engine/keys`, `POST /api/ai-engine/keys/{create,rotate,revoke}` — Inference API key management
- `GET /api/ai-engine/aliases`, `POST /api/ai-engine/aliases/{upsert,delete,test}` — Alias & fallback mapping
- `GET /api/ai-engine/benchmarks` & `POST /api/ai-engine/benchmarks/run` — Controlled `llama-bench` execution
- `GET /api/ai-engine/monitoring` & `GET /api/ai-engine/prometheus` — 5s telemetry history and Prometheus metrics
- `GET /api/ai-engine/logs` — Redacted gateway and systemd journal logs
- `GET /api/ai-engine/config`, `POST /api/ai-engine/config`, `POST /api/ai-engine/config/rollback` — Validated TOML management
- `POST /api/ai-engine/playground` — Built-in streaming/non-streaming playground
- `GET /api/ai-engine/updates`, `POST /api/ai-engine/updates/{upgrade,rollback}` — Staged build, test, swap, and rollback

---

## Client Configuration (Docker, n8n, Open WebUI, ODS)

Because `127.0.0.1:17400` inside a Docker container refers to the container itself, configure external or containerized OpenAI clients with CP-Panel's authenticated inference bridge:

- **HTTPS (via Nginx / public panel domain)**: `https://cyber.cyberpross.cc/api/ai-engine/v1`
- **Local Docker container (same host)**: `http://172.17.0.1:8787/api/ai-engine/v1` (or enable `docker_bridge_enabled = true` in Settings for `http://172.17.0.1:17400/v1`)
- **API Key**: Create a scoped key in **AI Engine → API Management** (`cp_lgb_...`)
- **Model**: Use any discovered GGUF model name or alias created in **AI Engine → API Mapping**

---

## Install, Upgrade, and Rollback

All scripts leave legacy NVIDIA drivers (`470.256.02`), CUDA, Docker, UFW, Cloudflare Tunnel, SSH, and Nginx untouched.

1. **Initial Install**:
   ```bash
   sudo /bin/bash /opt/server-panel/app/scripts/install-cp-lgb.sh
   ```
2. **Staged Upgrade** (compiles in `/opt/cp-lgb/staging`, runs `cargo test`, backs up `.previous`, swaps atomically, verifies `/health`, and auto-rolls back on failure):
   ```bash
   sudo /bin/bash /opt/server-panel/app/scripts/cp-lgb-upgrade.sh
   ```
3. **Manual Rollback**:
   ```bash
   sudo /bin/bash /opt/server-panel/app/scripts/cp-lgb-rollback.sh [--restore-config]
   ```

---

## Legacy Kepler GT 740 Notes

- NVIDIA Driver `470.256.02` on GK107 (GT 740) does **not** support Vulkan FP16 (`fp16: 0`) and reports `[N/A]` for GPU utilization.
- CP-LGB automatically enforces `GGML_VK_DISABLE_F16=1`, `-fa off`, and `-ub 16` on the GPU worker and displays `N/A` rather than fabricated utilization values.
- Use **AI Engine → Performance** (`llama-bench`) to compare CPU-only sequential, CPU-only concurrent, and CPU+GPU concurrent throughput before choosing default routing policies.
