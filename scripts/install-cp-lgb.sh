#!/usr/bin/env bash
set -euo pipefail

# CyberPross Legacy GPU Bridge (CP-LGB) Idempotent Installer & Service Setup
# Never modifies NVIDIA drivers, CUDA installations, Docker, firewall, or Cloudflare Tunnel.

SRC_DIR="${CP_LGB_SRC_DIR:-/home/cyber/CyberPross/CP-LGB/rust-bridge}"
INSTALL_ROOT="/opt/cp-lgb"
BIN_DIR="${INSTALL_ROOT}/bin"
BACKUP_DIR="${INSTALL_ROOT}/backups"
ETC_DIR="/etc/cp-lgb"
STATE_DIR="/var/lib/cp-lgb"
LOG_DIR="${STATE_DIR}/logs"
SERVICE_FILE="/etc/systemd/system/cp-lgb.service"
CONFIG_FILE="${ETC_DIR}/config.toml"
RUN_USER="${CP_LGB_USER:-cyber}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: install-cp-lgb.sh must be executed as root (use sudo)." >&2
  exit 1
fi

echo "[CP-LGB] Preparing directories..."
mkdir -p "${BIN_DIR}" "${BACKUP_DIR}" "${ETC_DIR}" "${STATE_DIR}" "${LOG_DIR}"
chown -R "${RUN_USER}:${RUN_USER}" "${ETC_DIR}" "${STATE_DIR}" "${LOG_DIR}"
chmod 0750 "${ETC_DIR}" "${STATE_DIR}" "${LOG_DIR}"

BINARY_SRC="${SRC_DIR}/target/release/cp-lgb"
if [[ ! -x "${BINARY_SRC}" ]]; then
  echo "[CP-LGB] Release binary not found at ${BINARY_SRC}; building with cargo..."
  su - "${RUN_USER}" -c "cd '${SRC_DIR}' && cargo test && cargo build --release"
fi

if [[ ! -x "${BINARY_SRC}" ]]; then
  echo "ERROR: Failed to locate compiled binary ${BINARY_SRC}" >&2
  exit 1
fi
if ! head -c 4 "${BINARY_SRC}" | grep -q $'\x7fELF'; then
  echo "ERROR: Compiled binary ${BINARY_SRC} is not a valid ELF executable" >&2
  exit 1
fi

echo "[CP-LGB] Installing binary atomically to ${BIN_DIR}/cp-lgb..."
if [[ -f "${BIN_DIR}/cp-lgb" ]]; then
  cp -a "${BIN_DIR}/cp-lgb" "${BIN_DIR}/cp-lgb.previous"
fi
install -m 0755 -o root -g root "${BINARY_SRC}" "${BIN_DIR}/cp-lgb.new"
mv -f "${BIN_DIR}/cp-lgb.new" "${BIN_DIR}/cp-lgb"

if [[ ! -f "${CONFIG_FILE}" ]]; then
  echo "[CP-LGB] Writing default Kepler-safe configuration to ${CONFIG_FILE}..."
  cat > "${CONFIG_FILE}" <<'TOML'
schema_version = 1
active_model = "qwen2.5-coder-3b-instruct-q4_k_m.gguf"

[server]
bind_host = "127.0.0.1"
port = 17400
docker_bridge_enabled = false
docker_bridge_host = "172.17.0.1"
max_body_bytes = 4194304
log_prompts = false

[paths]
llama_server_bin = "/home/cyber/CyberPross/CP-LGB/src/llama.cpp/build-legacy-vulkan/bin/llama-server"
llama_bench_bin = "/home/cyber/CyberPross/CP-LGB/src/llama.cpp/build-legacy-vulkan/bin/llama-bench"
model_storage_dir = "/home/cyber/CyberPross/CP-LGB/models"
state_dir = "/var/lib/cp-lgb"
log_dir = "/var/lib/cp-lgb/logs"

[auth]
require_inference_key = true
default_rate_limit_rpm = 120

[scheduler]
default_policy = "AUTO"
max_queue_size = 32
queue_timeout_secs = 45
request_timeout_secs = 180
health_check_interval_secs = 5
worker_startup_timeout_secs = 120
max_worker_restarts = 5
auto_recover_workers = true

[monitoring]
sample_interval_secs = 5
history_retention_samples = 720
gpu_cache_ttl_secs = 5
prometheus_enabled = true

[thermal]
warning_temp_c = 78.0
throttle_temp_c = 85.0
resume_temp_c = 75.0
throttle_action = "fallback_cpu"

[[workers]]
name = "cpu"
enabled = true
port = 17401
device = "none"
profile = "cpu"
gpu_layers = 0
threads = 10
context_size = 4096
batch_size = 512
ubatch_size = 256
parallel_slots = 1
flash_attn = true
disable_fp16 = false
kv_cache_type = "q8_0"
cache_reuse = 256
draft_model = "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"
spec_draft_n_max = 8
spec_draft_p_min = 0.5

[[workers]]
name = "gpu"
enabled = true
port = 17402
device = "Vulkan0"
profile = "compatibility"
gpu_layers = 99
threads = 2
context_size = 2048
batch_size = 256
ubatch_size = 64
parallel_slots = 1
flash_attn = false
disable_fp16 = true
memory_limit_mb = 3600
cache_reuse = 256
model_override = "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"

[[workers]]
name = "hybrid"
enabled = true
port = 17403
device = "Vulkan0"
profile = "hybrid"
gpu_layers = 8
threads = 10
context_size = 2048
batch_size = 256
ubatch_size = 64
parallel_slots = 1
flash_attn = false
disable_fp16 = true
memory_limit_mb = 1800
cache_reuse = 256
model_override = "qwen2.5-1.5b-instruct-q4_k_m.gguf"

[[hardware_profiles]]
id = "cpu-balanced"
name = "CPU Max Throughput (Xeon 10C AVX2+F16C+FA)"
description = "10 physical cores AVX2/FMA/F16C, Flash Attention on, Q8_0 KV cache, 4096 ctx"
device = "none"
gpu_layers = 0
threads = 10
context_size = 4096
batch_size = 512
ubatch_size = 256
flash_attn = true
disable_fp16 = false
temp_limit_c = 85.0

[[hardware_profiles]]
id = "hybrid-kepler"
name = "Hybrid Tuned Split (8 GPU Layers + 10 Xeon Cores)"
description = "8 layers on Vulkan0 FP32 (ub=64 sweet spot) + remaining layers on 10 Xeon AVX2 cores"
device = "Vulkan0"
gpu_layers = 8
threads = 10
context_size = 2048
batch_size = 256
ubatch_size = 64
flash_attn = false
disable_fp16 = true
temp_limit_c = 85.0

[[hardware_profiles]]
id = "kepler-safe"
name = "Kepler Legacy Tuned (GT 740 FP32 · ub64)"
description = "Quantized weights + native FP32 Vulkan FMA, ub=64 48KiB SM sweet spot (4.1x faster prompt eval)"
device = "Vulkan0"
gpu_layers = 99
threads = 2
context_size = 2048
batch_size = 256
ubatch_size = 64
flash_attn = false
disable_fp16 = true
temp_limit_c = 85.0
TOML
fi
chown "${RUN_USER}:${RUN_USER}" "${CONFIG_FILE}"
chmod 0640 "${CONFIG_FILE}"

echo "[CP-LGB] Installing boot preparation and post-boot verification helpers..."
cat > "${BIN_DIR}/cp-lgb-boot-prep.sh" <<'BOOTPREP'
#!/usr/bin/env bash
set -euo pipefail

# Runs as root via systemd ExecStartPre=+ before privileges drop to User=cyber with NoNewPrivileges=true.
# Initializes existing NVIDIA character devices on headless cold boot without modifying drivers.
if [[ -x /usr/bin/nvidia-modprobe ]] && [[ ! -e /dev/nvidia0 || ! -e /dev/nvidiactl ]]; then
  /usr/bin/nvidia-modprobe >/dev/null 2>&1 || true
  /usr/bin/nvidia-modprobe -u -c=0 >/dev/null 2>&1 || true
fi

for _ in $(seq 1 15); do
  if [[ -e /dev/nvidia0 || -e /dev/dri/renderD128 ]]; then
    break
  fi
  sleep 1
done

exit 0
BOOTPREP
chmod 0755 "${BIN_DIR}/cp-lgb-boot-prep.sh"
chown root:root "${BIN_DIR}/cp-lgb-boot-prep.sh"

cat > "${BIN_DIR}/cp-lgb-boot-verify.sh" <<'BOOTVERIFY'
#!/usr/bin/env bash
set -euo pipefail

STATE_DIR="/var/lib/cp-lgb"
OUT_FILE="${STATE_DIR}/boot-verify.json"
TMP_FILE="${STATE_DIR}/boot-verify.json.tmp"
HEALTH_URL="http://127.0.0.1:17400/health"
NODE_BIN="/opt/server-panel/bin/node"
[[ -x "${NODE_BIN}" ]] || NODE_BIN="$(command -v node)"

HEALTH_JSON=""
for _ in $(seq 1 60); do
  if HEALTH_JSON=$(curl -fsS --max-time 3 "${HEALTH_URL}" 2>/dev/null); then
    if echo "${HEALTH_JSON}" | grep -q '"status":"ok"'; then
      READY_COUNT=$(echo "${HEALTH_JSON}" | "${NODE_BIN}" -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); const en=(d.workers||[]).filter(w=>w.enabled); console.log(en.length>0 && en.every(w=>w.healthy)?'1':'0');" 2>/dev/null || echo "0")
      if [[ "${READY_COUNT}" == "1" ]]; then
        break
      fi
    fi
  fi
  sleep 1
done

BOOT_ID=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null || echo "unknown")
BOOT_TIME=$(uptime -s 2>/dev/null || echo "")
UPTIME_SEC=$(awk '{print int($1)}' /proc/uptime 2>/dev/null || echo "0")
SVC_ACTIVE=$(systemctl is-active cp-lgb.service 2>/dev/null || echo "inactive")
SVC_ENABLED=$(systemctl is-enabled cp-lgb.service 2>/dev/null || echo "disabled")
PANEL_ACTIVE=$(systemctl is-active server-panel.service 2>/dev/null || echo "inactive")
LOOPBACK_CHECK=$(ss -ltn 2>/dev/null | awk '$4 ~ /:(17400|17401|17402|17403)$/ {print $4}')
NVIDIA_NODE="false"; [[ -e /dev/nvidia0 ]] && NVIDIA_NODE="true"
DRI_NODE="false"; [[ -e /dev/dri/renderD128 ]] && DRI_NODE="true"

"${NODE_BIN}" - "${HEALTH_JSON}" "${BOOT_ID}" "${BOOT_TIME}" "${UPTIME_SEC}" "${SVC_ACTIVE}" "${SVC_ENABLED}" "${PANEL_ACTIVE}" "${LOOPBACK_CHECK}" "${NVIDIA_NODE}" "${DRI_NODE}" "${TMP_FILE}" <<'NODEJS'
const fs = require('node:fs');
const [healthRaw, bootId, bootTime, uptimeSec, svcActive, svcEnabled, panelActive, listenersRaw, nvidiaNode, driNode, outPath] = process.argv.slice(2);
let health = null;
try { health = JSON.parse(healthRaw || 'null'); } catch {}
const workers = (health?.workers || []).map(w => ({
  name: w.name,
  enabled: Boolean(w.enabled),
  healthy: Boolean(w.healthy),
  state: w.state || 'unknown',
  pid: w.pid || null,
  port: w.port || null
}));
const listeners = String(listenersRaw || '').split('\n').map(s => s.trim()).filter(Boolean);
const workerListeners = listeners.filter(a => a.endsWith(':17401') || a.endsWith(':17402') || a.endsWith(':17403'));
const workersLoopbackOnly = workerListeners.length > 0 && workerListeners.every(a => a.startsWith('127.0.0.1:') || a.startsWith('[::1]:'));
const enabledWorkers = workers.filter(w => w.enabled);
const allWorkersHealthy = enabledWorkers.length > 0 && enabledWorkers.every(w => w.healthy);
const gatewayHealthy = health?.status === 'ok';
const passed = svcActive === 'active' && svcEnabled === 'enabled' && gatewayHealthy && allWorkersHealthy && workersLoopbackOnly;
const payload = {
  verified_at: new Date().toISOString(),
  boot_id: bootId,
  boot_time: bootTime || null,
  uptime_seconds: Number(uptimeSec) || 0,
  service_active: svcActive === 'active',
  service_enabled: svcEnabled === 'enabled',
  panel_active: panelActive === 'active',
  gateway_healthy: gatewayHealthy,
  all_workers_healthy: allWorkersHealthy,
  loopback_only: workersLoopbackOnly,
  listeners,
  gpu_nodes: {
    nvidia0: nvidiaNode === 'true',
    dri_render: driNode === 'true'
  },
  workers,
  passed
};
fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n', {mode: 0o640});
NODEJS

chown "${CP_LGB_USER:-cyber}:${CP_LGB_USER:-cyber}" "${TMP_FILE}"
mv -f "${TMP_FILE}" "${OUT_FILE}"
BOOTVERIFY
chmod 0755 "${BIN_DIR}/cp-lgb-boot-verify.sh"
chown root:root "${BIN_DIR}/cp-lgb-boot-verify.sh"

echo "[CP-LGB] Installing systemd service ${SERVICE_FILE}..."
cat > "${SERVICE_FILE}" <<UNIT
[Unit]
Description=CyberPross Legacy GPU Bridge (CP-LGB Rust AI Engine)
After=local-fs.target network-online.target systemd-udev-settle.service
Wants=network-online.target
StartLimitIntervalSec=120
StartLimitBurst=5

[Service]
Type=simple
User=${RUN_USER}
Group=${RUN_USER}
SupplementaryGroups=video render
Environment=CP_LGB_CONFIG=${CONFIG_FILE}
Environment=GGML_VK_DISABLE_F16=1
Environment=LD_LIBRARY_PATH=/home/cyber/CyberPross/CP-LGB/src/llama.cpp/build-legacy-vulkan/bin
WorkingDirectory=${STATE_DIR}
ExecStartPre=+${BIN_DIR}/cp-lgb-boot-prep.sh
ExecStart=${BIN_DIR}/cp-lgb
Restart=on-failure
RestartSec=3
KillMode=control-group
KillSignal=SIGTERM
TimeoutStopSec=15
NoNewPrivileges=true
PrivateTmp=true
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "${SERVICE_FILE}"

VERIFY_SERVICE_FILE="/etc/systemd/system/cp-lgb-boot-verify.service"
cat > "${VERIFY_SERVICE_FILE}" <<VERIFYUNIT
[Unit]
Description=Verify CP-LGB AI Engine Automatic Startup Health
After=cp-lgb.service server-panel.service
Wants=cp-lgb.service

[Service]
Type=oneshot
ExecStart=${BIN_DIR}/cp-lgb-boot-verify.sh
RemainAfterExit=yes
TimeoutStartSec=90

[Install]
WantedBy=multi-user.target
VERIFYUNIT
chmod 0644 "${VERIFY_SERVICE_FILE}"

systemctl daemon-reload
systemctl enable cp-lgb.service cp-lgb-boot-verify.service
systemctl restart cp-lgb.service
systemctl start cp-lgb-boot-verify.service || true

echo "[CP-LGB] Waiting for gateway health on http://127.0.0.1:17400/health ..."
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:17400/health >/dev/null 2>&1; then
    echo "[CP-LGB] Service is healthy and enabled for boot."
    exit 0
  fi
  sleep 1
done

echo "WARNING: Gateway started but workers may still be loading. Inspect: journalctl -u cp-lgb.service -n 50" >&2
exit 0
