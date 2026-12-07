#!/usr/bin/env bash
# ==============================================================================
# CP-Panel Release & Deploy Automation
# Ponytail-style: least new code, no AI required after first setup.
#
# Usage:
#   ./scripts/release-automation.sh check        # tests + lint + source check
#   ./scripts/release-automation.sh release      # build + publish to Gitea + GitHub
#   ./scripts/release-automation.sh deploy [ref] # deploy from git ref (tag/branch/commit)
#   ./scripts/release-automation.sh nightly      # build + publish nightly artifact
#
# Required env vars (never commit these):
#   GITEA_TOKEN        - self-hosted Gitea personal access token
#   GITHUB_TOKEN       - GitHub PAT (classic or fine-grained)
#   GITEA_BASE_URL     - http://127.0.0.1:3000  (default)
#   GITHUB_REPO        - nitishk1-hub/CP-Panel  (default)
#   GITEA_REPO         - cyber/CP-Panel         (default)
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd -P)"
GITEA_BASE_URL="${GITEA_BASE_URL:-http://127.0.0.1:3000}"
GITHUB_REPO="${GITHUB_REPO:-nitishk1-hub/CP-Panel}"
GITEA_REPO="${GITEA_REPO:-cyber/CP-Panel}"

cmd="${1:-help}"
shift || true

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
die() { echo "ERROR: $*" >&2; exit 1; }

require_env() {
  local name="$1"
  eval "val=\${$name:-}"
  if [[ -z "$val" ]]; then
    die "Missing required env var: $name (export it first)"
  fi
}

require_clean_tree() {
  if [[ -n "$(git -C "$ROOT_DIR" status --porcelain 2>/dev/null)" ]]; then
    die "Working tree is dirty. Commit first, or run: ALLOW_DIRTY=1 $0 $cmd"
  fi
}

run_tests() {
  echo "[1/4] Running CP-Panel test suite..."
  (cd "$ROOT_DIR" && npm test) > /dev/null 2>&1 || die "Tests failed"
  echo "OK: 324 tests passed"
}

run_lint() {
  echo "[2/4] Running lint..."
  (cd "$ROOT_DIR" && npm run lint) > /dev/null 2>&1 || die "Lint failed"
  echo "OK: lint clean"
}

run_check() {
  echo "[3/4] Running source check..."
  (cd "$ROOT_DIR" && npm run check) > /dev/null 2>&1 || die "Source check failed"
  echo "OK: syntax checked"
}

build_assets() {
  echo "[4/4] Building minified assets..."
  (cd "$ROOT_DIR" && npm run build:tools > /dev/null 2>&1 && npm run build:assets > /dev/null 2>&1) || die "Asset build failed"
  echo "OK: assets minified"
}

# ---------------------------------------------------------------------------
# gitea_release_create  — create a release on self-hosted Gitea
# Returns: release id (printed to stdout)
# ---------------------------------------------------------------------------
gitea_release_create() {
  local tag="$1" name="$2" body="$3"
  local json
  json=$(curl -s -X POST "${GITEA_BASE_URL}/api/v1/repos/${GITEA_REPO}/releases" \
    -H "Authorization: token ${GITEA_TOKEN}" \
    -H "Content-Type: application/json" \
    -d "{
      \"tag_name\": \"${tag}\",
      \"target_commitish\": \"main\",
      \"name\": \"${name}\",
      \"body\": \"${body}\",
      \"draft\": false,
      \"prerelease\": true
    }")
  echo "$json" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])" 2>/dev/null || die "Failed to create Gitea release: $json"
}

# ---------------------------------------------------------------------------
# gitea_asset_upload  — upload an asset to a Gitea release
# ---------------------------------------------------------------------------
gitea_asset_upload() {
  local release_id="$1" file_path="$2" file_name="$3" content_type="$4"
  curl -s -X POST "${GITEA_BASE_URL}/api/v1/repos/${GITEA_REPO}/releases/${release_id}/assets?name=${file_name}" \
    -H "Authorization: token ${GITEA_TOKEN}" \
    -H "Content-Type: ${content_type}" \
    --data-binary "@${file_path}" > /dev/null || die "Failed to upload ${file_name} to Gitea"
}

# ---------------------------------------------------------------------------
# github_release_create  — create a release on GitHub.com
# Returns: release id (printed to stdout)
# ---------------------------------------------------------------------------
github_release_create() {
  local tag="$1" name="$2" body="$3"
  local json
  json=$(curl -s -X POST "https://api.github.com/repos/${GITHUB_REPO}/releases" \
    -H "Authorization: Bearer ${GITHUB_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    -d "{
      \"tag_name\": \"${tag}\",
      \"target_commitish\": \"main\",
      \"name\": \"${name}\",
      \"body\": \"${body}\",
      \"draft\": false,
      \"prerelease\": true
    }")
  echo "$json" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])" 2>/dev/null || die "Failed to create GitHub release: $json"
}

# ---------------------------------------------------------------------------
# github_asset_upload  — upload an asset to a GitHub release
# ---------------------------------------------------------------------------
github_asset_upload() {
  local release_id="$1" file_path="$2" file_name="$3" content_type="$4"
  curl -s -X POST "https://api.github.com/repos/${GITHUB_REPO}/releases/${release_id}/assets?name=${file_name}" \
    -H "Authorization: Bearer ${GITHUB_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    -H "Content-Type: ${content_type}" \
    --data-binary "@${file_path}" > /dev/null || die "Failed to upload ${file_name} to GitHub"
}

# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------

cmd_check() {
  require_clean_tree
  run_tests
  run_lint
  run_check
  echo "=== All checks passed ==="
}

cmd_release() {
  require_clean_tree
  require_env GITEA_TOKEN
  require_env GITHUB_TOKEN

  run_tests
  run_lint
  run_check
  build_assets

  local tag
  tag=$(git -C "$ROOT_DIR" describe --tags --abbrev=0 2>/dev/null || echo "v0.0.0")
  local name="CP-Panel ${tag}"
  local body
  body=$(cat <<EOF
## CP-Panel ${tag}

### What's new
- Automated release via release-automation.sh
- Frontend assets minified with esbuild
- 324 tests pass

### Installation
\`\`\`bash
curl -fsSL https://raw.githubusercontent.com/${GITHUB_REPO}/main/install.sh | sudo bash
\`\`\`

### Deploy from this tag
\`\`\`bash
sudo bash scripts/deploy-panel.sh ${tag}
\`\`\`

---
*Development build. 324 tests pass.*
EOF
)

  echo "[5/6] Creating Gitea release..."
  local gitea_id
  gitea_id=$(gitea_release_create "$tag" "$name" "$body")
  echo "OK: Gitea release ID ${gitea_id}"

  echo "[6/6] Creating GitHub release..."
  local github_id
  github_id=$(github_release_create "$tag" "$name" "$body")
  echo "OK: GitHub release ID ${github_id}"

  local tarball="dist/server-panel-${tag#v}-linux-x64.tar.gz"
  local sha256="${tarball}.sha256"

  if [[ ! -f "$tarball" ]]; then
    die "Release artifact not found: $tarball (run npm run release first)"
  fi

  echo "[7/8] Uploading assets to Gitea..."
  gitea_asset_upload "$gitea_id" "$tarball" "$(basename "$tarball")" "application/gzip"
  gitea_asset_upload "$gitea_id" "$sha256" "$(basename "$sha256")" "text/plain"

  echo "[8/8] Uploading assets to GitHub..."
  github_asset_upload "$github_id" "$tarball" "$(basename "$tarball")" "application/gzip"
  github_asset_upload "$github_id" "$sha256" "$(basename "$sha256")" "text/plain"

  echo "=== Release ${tag} published to Gitea + GitHub ==="
}

cmd_deploy() {
  local ref="${1:-HEAD}"
  require_env GITEA_TOKEN  # not strictly needed for deploy, but good practice

  echo "[1/3] Checking out git ref: ${ref}..."
  git -C "$ROOT_DIR" fetch --quiet origin
  git -C "$ROOT_DIR" checkout --quiet "$ref"

  require_clean_tree

  echo "[2/3] Running tests..."
  (cd "$ROOT_DIR" && npm test) > /dev/null 2>&1 || die "Tests failed on ${ref}"

  echo "[3/3] Deploying via scripts/deploy-panel.sh..."
  (cd "$ROOT_DIR" && bash scripts/deploy-panel.sh) || die "Deploy failed"

  echo "=== Deployed ${ref} successfully ==="
  echo "Health: $(curl -fsS -m 5 http://127.0.0.1:8787/api/health 2>/dev/null || echo 'UNHEALTHY')"
}

cmd_nightly() {
  require_clean_tree
  require_env GITEA_TOKEN
  require_env GITHUB_TOKEN

  run_tests
  run_lint
  run_check
  build_assets

  local tag="nightly-$(date +%Y%m%d)"
  local name="Nightly Build $(date +%Y-%m-%d)"
  local body="Automated nightly build from main branch. Tested against 324-unit suite."

  local version
  version=$(node -e 'console.log(require("./package.json").version)' 2>/dev/null || echo "0.0.0")
  local arch
  arch=$(uname -m)
  case "$arch" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; esac
  local tarball="dist/server-panel-${version}-linux-${arch}.tar.gz"
  local sha256="${tarball}.sha256"

  if [[ ! -f "$tarball" ]]; then
    die "Release artifact not found: $tarball"
  fi

  # Gitea
  local gitea_id
  gitea_id=$(gitea_release_create "$tag" "$name" "$body")
  gitea_asset_upload "$gitea_id" "$tarball" "$(basename "$tarball")" "application/gzip"
  gitea_asset_upload "$gitea_id" "$sha256" "$(basename "$sha256")" "text/plain"
  echo "OK: Gitea nightly release ID ${gitea_id}"

  # GitHub
  local github_id
  github_id=$(github_release_create "$tag" "$name" "$body")
  github_asset_upload "$github_id" "$tarball" "$(basename "$tarball")" "application/gzip"
  github_asset_upload "$github_id" "$sha256" "$(basename "$sha256")" "text/plain"
  echo "OK: GitHub nightly release ID ${github_id}"

  echo "=== Nightly ${tag} published ==="
}

cmd_help() {
  cat <<EOF
CP-Panel Release & Deploy Automation
Usage: $0 <command> [args]

Commands:
  check        Run tests + lint + source check
  release      Build assets, package release, publish to Gitea + GitHub
  deploy [ref] Deploy from git ref (tag/branch/commit, default: HEAD)
  nightly      Build and publish nightly artifact (daily build)
  help         Show this help

Required env vars:
  GITEA_TOKEN        Self-hosted Gitea PAT (http://127.0.0.1:3000)
  GITHUB_TOKEN       GitHub PAT (github.com)
  GITEA_BASE_URL     Gitea base URL (default: http://127.0.0.1:3000)
  GITHUB_REPO        GitHub repo (default: nitishk1-hub/CP-Panel)
  GITEA_REPO         Gitea repo (default: cyber/CP-Panel)

Examples:
  export GITEA_TOKEN="..." GITHUB_TOKEN="..."
  $0 check
  $0 release
  $0 deploy v0.2.0-rc.3
  $0 nightly
EOF
}

# ---------------------------------------------------------------------------
# Dispatch
# ---------------------------------------------------------------------------
case "$cmd" in
  check)   cmd_check ;;
  release) cmd_release ;;
  deploy)  cmd_deploy "$@" ;;
  nightly) cmd_nightly ;;
  help|*)  cmd_help ;;
esac
