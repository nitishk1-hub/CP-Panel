#!/usr/bin/env bash
set -euo pipefail

echo "=== [1/4] Secret-Leak Guard (CI check for embedded credentials in src/) ==="
if grep -rnE "Authorization['\"]?\s*:\s*['\"]Basic\s+['\"]?\s*\+|Buffer\.from\(['\"][^'\"]+:[^'\"]+['\"]\)|AKIA[0-9A-Z]{16}|ghp_[0-9A-Za-z]{36}" \
  /home/cyber/Documents/ChatGPT/1PanelServer/src/; then
  echo "FAIL: Embedded credentials or Basic auth strings detected in src/!" >&2
  exit 1
fi
echo "OK: No embedded authentication credentials found in src/."

echo "=== [2/4] CP-Panel Node.js Test Suite ==="
(cd /home/cyber/Documents/ChatGPT/1PanelServer && npm test)

echo "=== [3/4] CP-LGB Rust Test Suite ==="
(cd /home/cyber/CyberPross/CP-LGB/rust-bridge && cargo test)

echo "=== [4/4] CP-Sandbox Rust Test Suite ==="
(cd /home/cyber/CyberPross/CP-Sandbox && cargo test)

echo "ALL 4 CI CHECKS & STACK TEST SUITES PASSED."
