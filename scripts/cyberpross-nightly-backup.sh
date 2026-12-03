#!/usr/bin/env bash
set -euo pipefail

BACKUP_ROOT="/mnt/Main1/Backups/daily"
TODAY="$(date +%F)"
DEST="${BACKUP_ROOT}/${TODAY}"
RETENTION_DAYS=7
NODE_BIN="/opt/server-panel/bin/node"
[[ -x "$NODE_BIN" ]] || NODE_BIN="$(command -v node)"

umask 077
mkdir -p "$DEST"
WORK_TMP="$(mktemp -d /tmp/cyberpross-backup.XXXXXX)"
cleanup() {
  rm -rf "$WORK_TMP"
}
trap cleanup EXIT

MISSING=()
EXPECTED_DBS=()
echo "[backup] Starting CyberPross daily snapshot -> ${DEST}"

# 1. CP-Panel persistent state with atomic online SQLite snapshots placed at exact restore paths
if [[ -d /var/lib/server-panel ]]; then
  SNAP_ROOT="${WORK_TMP}/snap-tree/server-panel"
  mkdir -p "$SNAP_ROOT"
  for db_name in ai-chat.db findings.db; do
    if [[ -f "/var/lib/server-panel/${db_name}" ]]; then
      EXPECTED_DBS+=("$db_name")
      "$NODE_BIN" --input-type=module -e "
        import { DatabaseSync } from 'node:sqlite';
        const d = new DatabaseSync('/var/lib/server-panel/${db_name}', { readOnly: true });
        d.exec(\"VACUUM INTO '${SNAP_ROOT}/${db_name}'\");
        d.close();
      "
      test -s "${SNAP_ROOT}/${db_name}"
    fi
  done

  # Step 1a: tar state files excluding live WAL DBs (anchored to server-panel/*)
  tar -cf "${WORK_TMP}/server-panel-state.tar" \
    --anchored \
    --exclude='server-panel/knowledge.db*' \
    --exclude='server-panel/ai-chat.db*' \
    --exclude='server-panel/findings.db*' \
    -C /var/lib server-panel

  # Step 1b: append atomic SQLite snapshots at their exact restore paths (no --exclude active!)
  if [[ "${#EXPECTED_DBS[@]}" -gt 0 ]]; then
    SNAP_REL=()
    for db_name in "${EXPECTED_DBS[@]}"; do
      SNAP_REL+=("server-panel/${db_name}")
    done
    tar -rf "${WORK_TMP}/server-panel-state.tar" -C "${WORK_TMP}/snap-tree" "${SNAP_REL[@]}"
  fi
  gzip -c "${WORK_TMP}/server-panel-state.tar" > "${DEST}/server-panel-state.tar.gz"
  rm -f "${WORK_TMP}/server-panel-state.tar"
else
  MISSING+=("/var/lib/server-panel")
fi

# 2. CP-LGB config, aliases, and API keys (archive only existing paths, fail on real tar errors)
LGB_ITEMS=()
for p in /etc/cp-lgb /var/lib/cp-lgb/aliases.json /var/lib/cp-lgb/keys.json /var/lib/cp-lgb/boot-verify.json; do
  if [[ -e "$p" ]]; then
    LGB_ITEMS+=("$p")
  else
    MISSING+=("$p")
  fi
done
if [[ "${#LGB_ITEMS[@]}" -gt 0 ]]; then
  tar -czf "${DEST}/cp-lgb-config.tar.gz" "${LGB_ITEMS[@]}"
fi

# 3. Custom AI Knowledge Base playbooks
if [[ -d /mnt/Main1/AI-Knowledge/custom ]]; then
  tar -czf "${DEST}/ai-knowledge-custom.tar.gz" -C /mnt/Main1/AI-Knowledge custom
else
  MISSING+=("/mnt/Main1/AI-Knowledge/custom")
fi

# 4. Nginx + Pure-FTPd configs & user DB
NET_ITEMS=()
for p in /etc/nginx/conf.d /etc/nginx/stream.d /etc/pure-ftpd; do
  if [[ -e "$p" ]]; then
    NET_ITEMS+=("$p")
  else
    MISSING+=("$p")
  fi
done
if [[ "${#NET_ITEMS[@]}" -gt 0 ]]; then
  tar -czf "${DEST}/network-ftp-configs.tar.gz" "${NET_ITEMS[@]}"
fi

# 5. n8n PostgreSQL database dump (if container is running)
if docker ps --format '{{.Names}}' | grep -qx 'cyberpross-n8n-postgres-1'; then
  PG_USER="$(docker exec cyberpross-n8n-postgres-1 printenv POSTGRES_USER 2>/dev/null || echo postgres)"
  docker exec cyberpross-n8n-postgres-1 pg_dumpall -U "$PG_USER" | gzip -c > "${DEST}/n8n-postgres.sql.gz"
else
  MISSING+=("docker:cyberpross-n8n-postgres-1")
fi

# 6. Strict integrity verification on EVERY archive and EVERY expected SQLite snapshot
echo "[backup] Verifying archives and extracted SQLite backup copies..."
for f in "${DEST}"/*.tar.gz; do
  [[ -f "$f" ]] && tar -tzf "$f" >/dev/null
done
if [[ -f "${DEST}/n8n-postgres.sql.gz" ]]; then
  gzip -t "${DEST}/n8n-postgres.sql.gz"
  test -s "${DEST}/n8n-postgres.sql.gz"
fi
if [[ "${#EXPECTED_DBS[@]}" -gt 0 ]]; then
  VERIFY_DIR="${WORK_TMP}/verify"
  mkdir -p "$VERIFY_DIR"
  for db_name in "${EXPECTED_DBS[@]}"; do
    tar -xzf "${DEST}/server-panel-state.tar.gz" -C "$VERIFY_DIR" "server-panel/${db_name}"
    EXTRACTED="${VERIFY_DIR}/server-panel/${db_name}"
    if [[ ! -s "$EXTRACTED" ]]; then
      echo "[backup] ERROR: Expected archived SQLite snapshot missing or empty: ${db_name}" >&2
      exit 1
    fi
    "$NODE_BIN" --input-type=module -e "
      import { DatabaseSync } from 'node:sqlite';
      const d = new DatabaseSync('${EXTRACTED}', { readOnly: true });
      const row = d.prepare('PRAGMA integrity_check').get();
      d.close();
      if (row?.integrity_check !== 'ok') { console.error('Archived SQLite integrity failed:', '${db_name}', row); process.exit(1); }
    "
    echo "[backup] Verified archived SQLite DB: ${db_name} ($(du -h "$EXTRACTED" | cut -f1))"
  done
fi

# Write structured manifest recording exact covered paths, verified DBs, and missing optional components
COVERED_ITEMS=()
[[ -f "${DEST}/server-panel-state.tar.gz" ]] && COVERED_ITEMS+=("/var/lib/server-panel")
[[ -f "${DEST}/cp-lgb-config.tar.gz" ]] && COVERED_ITEMS+=("/etc/cp-lgb")
[[ -f "${DEST}/ai-knowledge-custom.tar.gz" ]] && COVERED_ITEMS+=("/mnt/Main1/AI-Knowledge/custom")
[[ -f "${DEST}/network-ftp-configs.tar.gz" ]] && COVERED_ITEMS+=("/etc/nginx/conf.d" "/etc/pure-ftpd")
[[ -f "${DEST}/n8n-postgres.sql.gz" ]] && COVERED_ITEMS+=("container:cyberpross-n8n-postgres-1")

{
  echo "backup_date=${TODAY}"
  echo "verified_at=$(date -Is)"
  echo "last_restore_check=$(date -Is)"
  echo "covered_assets=${COVERED_ITEMS[*]:-none}"
  echo "verified_sqlite_dbs=${EXPECTED_DBS[*]:-none}"
  echo "missing_components=${MISSING[*]:-none}"
} > "${DEST}/manifest.txt"

# 7. Prune backups older than retention window (ONLY after verification passes)
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +"$RETENTION_DAYS" -exec rm -rf {} +

echo "[backup] Verified & completed (verified DBs: ${EXPECTED_DBS[*]:-none}; missing optional: ${MISSING[*]:-none}):"
ls -lh "$DEST"
