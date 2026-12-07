#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
PANEL_DIR="${PANEL_DIR:-$(cd -- "$SCRIPT_DIR/.." && pwd -P)}"
CP_LGB_DIR="${CP_LGB_DIR:-$(cd -- "$SCRIPT_DIR/../cp-lgb/rust-bridge" 2>/dev/null && pwd -P || echo "$SCRIPT_DIR/../cp-lgb/rust-bridge")}"
CP_SANDBOX_DIR="${CP_SANDBOX_DIR:-$(cd -- "$SCRIPT_DIR/../cp-sandbox" 2>/dev/null && pwd -P || echo "$SCRIPT_DIR/../cp-sandbox")}"

echo "=== [1/4] Secret-Leak Guard (CI check for embedded credentials in src/) ==="
if grep -rnE "Authorization['\"]?\s*:\s*['\"]Basic\s+['\"]?\s*\+|Buffer\.from\(['\"][^'\"]+:[^'\"]+['\"]\)|AKIA[0-9A-Z]{16}|ghp_[0-9A-Za-z]{36}" \
  "$PANEL_DIR/src/"; then
  echo "FAIL: Embedded credentials or Basic auth strings detected in src/!" >&2
  exit 1
fi
echo "OK: No embedded authentication credentials found in src/."

echo "=== [2/4] CP-Panel Node.js Test Suite ==="
(cd "$PANEL_DIR" && npm test)

echo "=== [3/4] CP-LGB Rust Test Suite ==="
(cd "$CP_LGB_DIR" && cargo test)

echo "=== [4/4] CP-Sandbox Rust Test Suite ==="
(cd "$CP_SANDBOX_DIR" && cargo test)

echo "ALL 4 CI CHECKS & STACK TEST SUITES PASSED."
