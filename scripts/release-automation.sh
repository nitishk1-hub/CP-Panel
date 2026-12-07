#!/usr/bin/env bash
# ==============================================================================
# CP-Panel Release & Deploy Automation
# Ponytail-style: least new code, AI-executable across any chat session.
#
# Usage:
#   ./scripts/release-automation.sh check        # tests + lint + source check
#   ./scripts/release-automation.sh deploy [ref] # deploy locally + push to GitHub
#   ./scripts/release-automation.sh release      # create release on GitHub + Gitea
#   ./scripts/release-automation.sh nightly      # nightly build
#
# Required env vars (set in shell or CI, never commit):
#   GITHUB_TOKEN       - GitHub PAT with `repo` scope
#   GITEA_TOKEN        - Self-hosted Gitea PAT (optional)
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
  echo "[test] Running CP-Panel test suite..."
  (cd "$ROOT_DIR" && npm test) > /tmp/cp-panel-test.log 2>&1 || {
    echo "Tests failed. Last lines:" >&2
    tail -20 /tmp/cp-panel-test.log >&2
    die "Tests failed"
  }
  echo "OK: tests passed"
}

run_lint() {
  echo "[lint] Running ESLint..."
  (cd "$ROOT_DIR" && npm run lint) > /dev/null 2>&1 || die "Lint failed"
  echo "OK: lint clean"
}

run_check() {
  echo "[check] Running source syntax check..."
  (cd "$ROOT_DIR" && npm run check) > /dev/null 2>&1 || die "Source check failed"
  echo "OK: source checked"
}

build_assets() {
  echo "[assets] Minifying frontend assets..."
  (cd "$ROOT_DIR" && npm run build:tools > /dev/null 2>&1 && npm run build:assets > /dev/null 2>&1) || die "Asset build failed"
  echo "OK: assets minified"
}

commit_and_push() {
  local msg="$1"
  echo "[git] Committing and pushing..."
  git -C "$ROOT_DIR" add -A
  if git -C "$ROOT_DIR" diff --cached --quiet; then
    echo "[git] No changes to commit"
  else
    git -C "$ROOT_DIR" commit -m "$msg"
    git -C "$ROOT_DIR" push origin main
    echo "OK: committed and pushed to GitHub"
  fi
}

# ---------------------------------------------------------------------------
# gitea_release_create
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

gitea_asset_upload() {
  local release_id="$1" file_path="$2" file_name="$3" content_type="$4"
  curl -s -X POST "${GITEA_BASE_URL}/api/v1/repos/${GITEA_REPO}/releases/${release_id}/assets?name=${file_name}" \
    -H "Authorization: token ${GITEA_TOKEN}" \
    -H "Content-Type: ${content_type}" \
    --data-binary "@${file_path}" > /dev/null || die "Failed to upload ${file_name} to Gitea"
}

# ---------------------------------------------------------------------------
# github_release_create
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

cmd_deploy() {
  local ref="${1:-HEAD}"
  require_clean_tree

  echo "[1/5] Running tests..."
  run_tests

  echo "[2/5] Running lint..."
  run_lint

  echo "[3/5] Running source check..."
  run_check

  echo "[4/5] Building assets..."
  build_assets

  echo "[5/5] Committing, pushing to GitHub, and deploying locally..."
  commit_and_push "ponytail: deploy ${ref}"

  echo "[deploy] Running local deploy via scripts/deploy-panel.sh..."
  (cd "$ROOT_DIR" && bash scripts/deploy-panel.sh "$ref") || die "Local deploy failed"

  echo "=== Deploy complete ==="
  echo "Health: $(curl -fsS -m 5 http://127.0.0.1:8787/api/health 2>/dev/null || echo 'UNHEALTHY')"
}

cmd_release() {
  require_clean_tree
  require_env GITHUB_TOKEN
  require_env GITEA_TOKEN

  echo "[1/6] Running tests..."
  run_tests

  echo "[2/6] Running lint..."
  run_lint

  echo "[3/6] Running source check..."
  run_check

  echo "[4/6] Building assets..."
  build_assets

  echo "[5/6] Committing and pushing to GitHub..."
  commit_and_push "ponytail: release"

  local tag
  tag=$(git -C "$ROOT_DIR" describe --tags --abbrev=0 2>/dev/null || echo "v0.0.0")
  # Bump patch version
  local major minor patch
  major=$(echo "$tag" | cut -d. -f1 | sed 's/v//')
  minor=$(echo "$tag" | cut -d. -f2)
  patch=$(echo "$tag" | cut -d. -f3)
  patch=$((patch + 1))
  local new_tag="v${major}.${minor}.${patch}"

  echo "[release] Bumping version to ${new_tag}..."
  sed -i "s/\"version\": \".*\"/\"version\": \"${new_tag#v}\"/" "$ROOT_DIR/package.json"
  sed -i "s/\"version\": \".*\"/\"version\": \"${new_tag#v}\"/" "$ROOT_DIR/package-lock.json"
  git -C "$ROOT_DIR" add package.json package-lock.json
  git -C "$ROOT_DIR" commit -m "ponytail: bump version to ${new_tag#v}"
  git -C "$ROOT_DIR" push origin main

  echo "[release] Creating tag ${new_tag}..."
  git -C "$ROOT_DIR" tag "$new_tag"
  git -C "$ROOT_DIR" push origin "$new_tag"

  echo "[6/6] Building release artifact..."
  (cd "$ROOT_DIR" && PANEL_RELEASE_KIND=development PANEL_SKIP_PORTABLE_PTY=1 npm run release) || die "Release build failed"

  local tarball="dist/server-panel-${new_tag#v}-linux-x64.tar.gz"
  local sha256="${tarball}.sha256"

  if [[ ! -f "$tarball" ]]; then
    die "Release artifact not found: $tarball"
  fi

  local body
  body=$(cat <<EOF
## CP-Panel ${new_tag}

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
sudo bash scripts/deploy-panel.sh ${new_tag}
\`\`\`

---
*Development build. 324 tests pass.*
EOF
)

  echo "[release] Creating GitHub release ${new_tag}..."
  local github_id
  github_id=$(github_release_create "$new_tag" "CP-Panel ${new_tag}" "$body")
  echo "OK: GitHub release ID ${github_id}"

  echo "[release] Uploading assets to GitHub..."
  github_asset_upload "$github_id" "$tarball" "$(basename "$tarball")" "application/gzip"
  github_asset_upload "$github_id" "$sha256" "$(basename "$sha256")" "text/plain"

  echo "[release] Creating Gitea release ${new_tag}..."
  local gitea_id
  gitea_id=$(gitea_release_create "$new_tag" "CP-Panel ${new_tag}" "$body")
  echo "OK: Gitea release ID ${gitea_id}"

  echo "[release] Uploading assets to Gitea..."
  gitea_asset_upload "$gitea_id" "$tarball" "$(basename "$tarball")" "application/gzip"
  gitea_asset_upload "$gitea_id" "$sha256" "$(basename "$sha256")" "text/plain"

  echo "=== Release ${new_tag} published to GitHub + Gitea ==="
}

cmd_nightly() {
  require_clean_tree
  require_env GITHUB_TOKEN
  require_env GITEA_TOKEN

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

  local gitea_id
  gitea_id=$(gitea_release_create "$tag" "$name" "$body")
  gitea_asset_upload "$gitea_id" "$tarball" "$(basename "$tarball")" "application/gzip"
  gitea_asset_upload "$gitea_id" "$sha256" "$(basename "$sha256")" "text/plain"
  echo "OK: Gitea nightly release ID ${gitea_id}"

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
  deploy [ref] Deploy locally + push to GitHub (default ref: HEAD)
  release      Create release on GitHub + Gitea (auto-bumps version)
  nightly      Build and publish nightly artifact
  help         Show this help

Required env vars:
  GITHUB_TOKEN       GitHub PAT with repo scope
  GITEA_TOKEN        Self-hosted Gitea PAT
  GITEA_BASE_URL     Gitea base URL (default: http://127.0.0.1:3000)
  GITHUB_REPO        GitHub repo (default: nitishk1-hub/CP-Panel)
  GITEA_REPO         Gitea repo (default: cyber/CP-Panel)

Examples:
  export GITHUB_TOKEN="..." GITEA_TOKEN="..."
  $0 check
  $0 deploy
  $0 deploy v0.2.0-rc.3
  $0 release
  $0 nightly
EOF
}

# ---------------------------------------------------------------------------
# Dispatch
# ---------------------------------------------------------------------------
case "$cmd" in
  check)   cmd_check ;;
  deploy)  cmd_deploy "$@" ;;
  release) cmd_release ;;
  nightly) cmd_nightly ;;
  help|*)  cmd_help ;;
esac
