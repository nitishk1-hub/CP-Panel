#!/usr/bin/env bash
set -euo pipefail

# Staged Upgrade Script for CP-LGB Rust Binary
# Compiles and tests in a staging directory, preserves previous binary/config,
# deploys atomically, verifies /health, and rolls back automatically on failure.
# Never modifies NVIDIA drivers or CUDA installations.

SRC_DIR="${CP_LGB_SRC_DIR:-$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)/cp-lgb/rust-bridge}"
INSTALL_ROOT="/opt/cp-lgb"
BIN_PATH="${INSTALL_ROOT}/bin/cp-lgb"
PREV_PATH="${INSTALL_ROOT}/bin/cp-lgb.previous"
STAGE_DIR="${INSTALL_ROOT}/staging"
CONFIG_FILE="/etc/cp-lgb/config.toml"
CONFIG_BACKUP="/etc/cp-lgb/config.toml.pre-upgrade"
RUN_USER="${CP_LGB_USER:-cyber}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: cp-lgb-upgrade.sh must be run as root." >&2
  exit 1
fi

if [[ ! -f "${SRC_DIR}/Cargo.toml" ]]; then
  echo "ERROR: Rust source directory not found: ${SRC_DIR}" >&2
  exit 1
fi

echo "[CP-LGB Upgrade] Staging build workspace in ${STAGE_DIR}..."
rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}"
cp -a "${SRC_DIR}/Cargo.toml" "${SRC_DIR}/Cargo.lock" "${SRC_DIR}/src" "${STAGE_DIR}/"
chown -R "${RUN_USER}:${RUN_USER}" "${STAGE_DIR}"

echo "[CP-LGB Upgrade] Running Rust unit tests in staging..."
su - "${RUN_USER}" -c "cd '${STAGE_DIR}' && cargo test"

echo "[CP-LGB Upgrade] Building release binary in staging..."
su - "${RUN_USER}" -c "cd '${STAGE_DIR}' && cargo build --release"

CANDIDATE="${STAGE_DIR}/target/release/cp-lgb"
if [[ ! -x "${CANDIDATE}" ]]; then
  echo "ERROR: Staged binary missing after build." >&2
  exit 1
fi

NEW_SHA=$(sha256sum "${CANDIDATE}" | awk '{print $1}')
echo "[CP-LGB Upgrade] Candidate SHA-256: ${NEW_SHA}"

echo "[CP-LGB Upgrade] Preserving previous binary & configuration..."
mkdir -p "${INSTALL_ROOT}/bin"
if [[ -f "${BIN_PATH}" ]]; then
  cp -a "${BIN_PATH}" "${PREV_PATH}"
fi
if [[ -f "${CONFIG_FILE}" ]]; then
  cp -a "${CONFIG_FILE}" "${CONFIG_BACKUP}"
fi

echo "[CP-LGB Upgrade] Activating staged binary atomically..."
install -m 0755 -o root -g root "${CANDIDATE}" "${BIN_PATH}.new"
mv -f "${BIN_PATH}.new" "${BIN_PATH}"

echo "[CP-LGB Upgrade] Restarting cp-lgb.service..."
systemctl restart cp-lgb.service

HEALTH_OK=0
for i in $(seq 1 45); do
  if curl -fsS http://127.0.0.1:17400/health >/dev/null 2>&1; then
    HEALTH_OK=1
    break
  fi
  sleep 1
done

if [[ "${HEALTH_OK}" -ne 1 ]]; then
  echo "[CP-LGB Upgrade] ERROR: Health check failed! Rolling back to previous binary..." >&2
  if [[ -x "${PREV_PATH}" ]]; then
    cp -a "${PREV_PATH}" "${BIN_PATH}.rollback"
    mv -f "${BIN_PATH}.rollback" "${BIN_PATH}"
    if [[ -f "${CONFIG_BACKUP}" ]]; then
      cp -a "${CONFIG_BACKUP}" "${CONFIG_FILE}"
    fi
    systemctl restart cp-lgb.service || true
  fi
  exit 1
fi

rm -rf "${STAGE_DIR}"
echo "[CP-LGB Upgrade] Upgrade verified and active (SHA-256: ${NEW_SHA})."
