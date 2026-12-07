#!/usr/bin/env bash
set -euo pipefail

SRC="${CP_PANEL_SRC:-$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)}"
BASE="/opt/server-panel"
RELEASES="${BASE}/releases"
DST="${BASE}/app"
SKIP_TESTS=0
GIT_REF=""
if [[ "${1:-}" == "--skip-tests" ]]; then
  SKIP_TESTS=1
elif [[ -n "${1:-}" ]]; then
  GIT_REF="$1"
fi

# [0/6] Optional: deploy from a specific git ref (tag, branch, or commit).
if [[ -n "$GIT_REF" ]]; then
  echo "[0/6] Checking out git ref: $GIT_REF..."
  git -C "$SRC" fetch --quiet origin
  git -C "$SRC" checkout --quiet "$GIT_REF"
fi

# Dirty-worktree guard — never deploy an uncommitted working tree.
if [[ "${ALLOW_DIRTY:-0}" != "1" ]] && [[ -n "$(git status --porcelain 2>/dev/null)" ]]; then
  echo "WORKING TREE IS DIRTY (see git status above); aborting until committed or ALLOW_DIRTY=1." >&2
  exit 1
fi

if [[ "$SKIP_TESTS" -eq 0 ]]; then
  echo "[1/6] Running CP-Panel test suite..."
  if [[ "$(id -u)" -eq 0 && -n "${SUDO_USER:-}" ]]; then
    sudo -u "$SUDO_USER" bash -c "cd '$SRC' && npm test"
  else
    (cd "$SRC" && npm test)
  fi
else
  echo "[1/6] Skipping tests (--skip-tests)."
fi

STAMP="$(date +%s).$$"
RELEASE_DIR="${RELEASES}/${STAMP}"
LINK_TMP="${BASE}/.app.next.${STAMP}"
PREV_TARGET=""
MIGRATED_DIR=""

cleanup_tmp() {
  rm -f "$LINK_TMP"
}
trap cleanup_tmp EXIT

mkdir -p "$RELEASES"

echo "[2/6] Staging complete versioned release in ${RELEASE_DIR}..."
mkdir -p "$RELEASE_DIR"
rsync -a --delete \
  --exclude='.git' \
  --exclude='.agents' \
  --exclude='node_modules' \
  --exclude='var' \
  --exclude='tests' \
  --exclude='*.deb' \
  "$SRC/src" "$SRC/public" "$SRC/scripts" "$SRC/package.json" "$RELEASE_DIR/"

if [[ -f "$SRC/package-lock.json" ]]; then
  install -m 0644 -o root -g root "$SRC/package-lock.json" "$RELEASE_DIR/package-lock.json"
fi

if [[ -d "$DST/node_modules" && -f "$DST/package-lock.json" && -f "$RELEASE_DIR/package-lock.json" ]] && cmp -s "$DST/package-lock.json" "$RELEASE_DIR/package-lock.json"; then
  cp -a "$DST/node_modules" "$RELEASE_DIR/node_modules"
elif [[ -d "$DST/node_modules" && ! -f "$DST/package-lock.json" && -d "$SRC/node_modules" ]]; then
  cp -a "$SRC/node_modules" "$RELEASE_DIR/node_modules"
else
  (cd "$RELEASE_DIR" && npm ci --omit=dev --no-audit --no-fund)
fi

# Build minified assets in the release directory.
(cd "$RELEASE_DIR" && echo "Skipping minification per Ponytail rule")

if [[ -d "$SRC/graphify-out" ]]; then
  mkdir -p "$RELEASE_DIR/graphify-out"
  install -m 0644 -o root -g root "$SRC/graphify-out/graph.json" "$RELEASE_DIR/graphify-out/graph.json"
  install -m 0644 -o root -g root "$SRC/graphify-out/GRAPH_REPORT.md" "$RELEASE_DIR/graphify-out/GRAPH_REPORT.md"
fi

echo "[3/6] Validating staged syntax, dependencies & entrypoints..."
NODE_BIN="/opt/server-panel/bin/node"
[[ -x "$NODE_BIN" ]] || NODE_BIN="$(command -v node)"
"$NODE_BIN" --check "$RELEASE_DIR/src/server.mjs"
"$NODE_BIN" --check "$RELEASE_DIR/src/routes/ai-engine-routes.mjs"
"$NODE_BIN" --check "$RELEASE_DIR/src/routes/ai-workspace-routes.mjs"
"$NODE_BIN" --check "$RELEASE_DIR/src/routes/ftp-routes.mjs"
"$NODE_BIN" --check "$RELEASE_DIR/src/routes/findings-routes.mjs"
"$NODE_BIN" -e "const fs=require('fs'),p=require('${RELEASE_DIR}/package.json'); for(const dep of Object.keys(p.dependencies||{})){ if(!fs.existsSync('${RELEASE_DIR}/node_modules/'+dep)){ console.error('Missing staged dependency:',dep); process.exit(1); } }"
test -f "$RELEASE_DIR/public/index.html"
test -f "$RELEASE_DIR/public/ai-chat.html"
test -f "$RELEASE_DIR/public/ai-login.html"

rollback_release() {
  echo "[ROLLBACK] Deployment failed! Restoring previous release..." >&2
  if [[ -n "$PREV_TARGET" && -d "$PREV_TARGET" ]]; then
    local rb_link="${BASE}/.app.rollback.${STAMP}"
    ln -s "$PREV_TARGET" "$rb_link"
    mv -Tf "$rb_link" "$DST"
  fi
  systemctl restart server-panel.service || true
  sleep 2
  local rb_health
  rb_health="$(curl -fsS -m 5 http://127.0.0.1:8787/api/health 2>/dev/null || echo 'UNHEALTHY')"
  echo "[ROLLBACK] Restored ${PREV_TARGET:-unknown}. Health: ${rb_health}" >&2
}

echo "[4/6] Switching ${DST} atomically to ${RELEASE_DIR}..."
ln -s "$RELEASE_DIR" "$LINK_TMP"
if [[ -L "$DST" ]]; then
  PREV_TARGET="$(readlink -f "$DST")"
  mv -Tf "$LINK_TMP" "$DST"
elif [[ -d "$DST" ]]; then
  # One-time migration of legacy directory into /opt/server-panel/releases/ with immediate restore on switch error
  MIGRATED_DIR="${RELEASES}/migrated.${STAMP}"
  mv "$DST" "$MIGRATED_DIR"
  PREV_TARGET="$MIGRATED_DIR"
  if ! mv -Tf "$LINK_TMP" "$DST"; then
    echo "[ROLLBACK] Symlink switch failed during legacy migration; restoring ${MIGRATED_DIR} -> ${DST}..." >&2
    mv "$MIGRATED_DIR" "$DST" || true
    exit 1
  fi
else
  mv -Tf "$LINK_TMP" "$DST"
fi

echo "[5/6] Restarting server-panel.service and verifying health..."
if ! systemctl restart server-panel.service; then
  rollback_release
  exit 1
fi

HEALTH=""
for _ in $(seq 1 10); do
  sleep 1
  if HEALTH="$(curl -fsS -m 3 http://127.0.0.1:8787/api/health 2>/dev/null)"; then
    break
  fi
done

if [[ -z "$HEALTH" ]]; then
  rollback_release
  exit 1
fi
echo "Health: ${HEALTH}"

echo "[6/6] Pruning old releases (keeping 4 newest)..."
ACTIVE_REAL="$(readlink -f "$DST")"
COUNT="$(ls -1d "${RELEASES}"/* 2>/dev/null | wc -l || echo 0)"
if [[ "$COUNT" -gt 4 ]]; then
  while IFS= read -r rel; do
    [[ "$rel" == "$ACTIVE_REAL" ]] && continue
    rm -rf "$rel"
  done < <(ls -1dt "${RELEASES}"/* | tail -n +5)
fi

echo "Deployment complete (active release: ${ACTIVE_REAL})."
