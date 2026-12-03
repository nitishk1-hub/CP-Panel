#!/usr/bin/env bash
set -euo pipefail

# Atomic Rollback Script for CP-LGB Rust Binary & Optional Config

BIN_PATH="/opt/cp-lgb/bin/cp-lgb"
PREV_PATH="/opt/cp-lgb/bin/cp-lgb.previous"
CONFIG_FILE="/etc/cp-lgb/config.toml"
CONFIG_BACKUP="/etc/cp-lgb/config.toml.pre-upgrade"
RESTORE_CONFIG="${1:-}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: cp-lgb-rollback.sh must be run as root." >&2
  exit 1
fi

if [[ ! -x "${PREV_PATH}" ]]; then
  echo "ERROR: No previous CP-LGB binary found at ${PREV_PATH}." >&2
  exit 1
fi

echo "[CP-LGB Rollback] Restoring ${PREV_PATH} -> ${BIN_PATH}..."
cp -a "${PREV_PATH}" "${BIN_PATH}.restore"
mv -f "${BIN_PATH}.restore" "${BIN_PATH}"
chmod 0755 "${BIN_PATH}"

if [[ "${RESTORE_CONFIG}" == "--restore-config" && -f "${CONFIG_BACKUP}" ]]; then
  echo "[CP-LGB Rollback] Restoring configuration backup ${CONFIG_BACKUP}..."
  cp -a "${CONFIG_BACKUP}" "${CONFIG_FILE}"
fi

systemctl restart cp-lgb.service

for i in $(seq 1 45); do
  if curl -fsS http://127.0.0.1:17400/health >/dev/null 2>&1; then
    echo "[CP-LGB Rollback] Rollback complete and service verified healthy."
    exit 0
  fi
  sleep 1
done

echo "WARNING: Rollback applied but health check did not return 200 within 45s." >&2
exit 1
