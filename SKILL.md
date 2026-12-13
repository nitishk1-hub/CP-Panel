# CP-Panel Ponytail Skill — Release & Deploy (AI-Executable)

**Purpose:** Any AI model, in any chat session, can perform a full deploy or release with zero manual steps. No prior context needed — read this file, follow the steps.

**Ponytail rules (always apply):**
- Least new code. Do not rewrite working code.
- If tests fail, stop and report — do not force deploy.
- If lint fails, stop and report.
- Never commit secrets/tokens to the repo.
- End every reply with: what was skipped / not checked + residual risk.
- **NO MINIFICATION:** Never minify JS/CSS. Serve source code as-is from git. Do not run esbuild or any minifier on frontend assets.

**Prerequisites (one-time):**
- Set these environment variables in your shell before asking the AI to deploy/release:

```bash
export GITHUB_TOKEN="your_github_pat_with_repo_scope"       # GitHub.com PAT
export GITEA_TOKEN="your_gitea_pat"                          # Self-hosted Gitea PAT (http://127.0.0.1:3000)
export GITEA_BASE_URL="http://127.0.0.1:3000"               # Your Gitea instance URL
export GITHUB_REPO="nitishk1-hub/CP-Panel"                  # GitHub repo
export GITEA_REPO="cyber/CP-Panel"                          # Gitea repo
```

**How to generate tokens:**
- **GitHub.com:** Settings → Developer settings → Personal access tokens → Tokens (classic) → scope: `repo`
- **Gitea (self-hosted):** http://127.0.0.1:3000/user/settings/tokens → `write:repository` and `write:release`

---

## Command 1: Deploy (say: "deploy")

**Behavior:** Runs locally, pushes to GitHub, deploys to server.

**Steps:**
1. **Verify clean working tree:** `git -C /home/cyber/Documents/ChatGPT/1PanelServer status --porcelain` must be empty
2. **Run tests:** `cd /home/cyber/Documents/ChatGPT/1PanelServer && npm test` → 324 tests must pass, 0 fail
3. **Run lint:** `npm run lint` → clean
4. **Run source check:** `npm run check` → passes
5. **Skip minification:** Do NOT run `npm run build:assets` or any esbuild/minification. Serve JS/CSS as-is from git.
6. **Commit + push:** `git add -A && git commit -m "ponytail: deploy" && git push origin main`
7. **Deploy locally:** `cd /home/cyber/Documents/ChatGPT/1PanelServer && echo 'PASSWORD' | sudo -S bash scripts/deploy-panel.sh` (use actual sudo password)
8. **Verify health:** `curl -s http://127.0.0.1:8787/api/health` → `{"status":"ready", ...}`

---

## Command 2: Create Release (say: "create release")

**Behavior:** Creates a release on GitHub.com and self-hosted Gitea.

**Steps:**
1. **Verify clean working tree**
2. **Run tests + lint + check** (same as deploy)
3. **Skip minification:** Do NOT run any esbuild/minification
4. **Commit + push:** `git add -A && git commit -m "ponytail: release" && git push origin main`
5. **Create tag:** `git tag v0.X.Y && git push origin v0.X.Y` (auto-bump patch version from last tag)
6. **Build release artifact:** `cd /home/cyber/Documents/ChatGPT/1PanelServer && PANEL_RELEASE_KIND=development PANEL_SKIP_PORTABLE_PTY=1 npm run release`
7. **Create GitHub release:** POST to `https://api.github.com/repos/${GITHUB_REPO}/releases` with tag, name, body
8. **Upload assets to GitHub:** Upload `dist/*.tar.gz` and `dist/*.sha256`
9. **Create Gitea release:** POST to `${GITEA_BASE_URL}/api/v1/repos/${GITEA_REPO}/releases`
10. **Upload assets to Gitea:** Upload same tarball + SHA256

---

## Command 3: Check (say: "check")

**No nightly builds.** There is no scheduled/automatic nightly workflow. Releases are created only when the user explicitly asks the AI to release (Command 2). Never run or recreate a nightly build.


**Behavior:** Runs tests + lint + source check only.

```
cd /home/cyber/Documents/ChatGPT/1PanelServer && npm test && npm run lint && npm run check
```

---

## Files involved

| Path | Purpose |
|------|---------|
| `/home/cyber/Documents/ChatGPT/1PanelServer/SKILL.md` | This skill document |
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/release-automation.sh` | Shell automation (check/deploy/release/nightly) |
| `/home/cyber/Documents/ChatGPT/1PanelServer/package.json` | npm scripts (release:auto, deploy:auto, nightly:auto) |
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/deploy-panel.sh` | Local deploy script (atomic switch + systemd restart) |
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/build-release.mjs` | Release artifact builder (tar.gz + sha256) |
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/build-assets.mjs` | **NOT USED** — minification is disabled |

---

## .gitignore (private files — never commit)

```
SKILL.md
scripts/release-automation.sh
```

---

## Session-agnostic note

This file is self-contained. Any AI model in any new chat session can read this SKILL.md and execute deploy or release commands without asking for context beyond the sudo password and confirming tokens are set.

---

## Example session

User: "deploy"
AI: Reads SKILL.md → runs tests → lint → check → commits → pushes → deploys → reports health

User: "create release"
AI: Reads SKILL.md → runs tests → lint → check → commits → pushes → tags → builds artifact → creates GitHub + Gitea releases → uploads assets → reports release URLs

---

## What NOT to do

- ❌ Do NOT run `npm run build:assets` or any esbuild minification
- ❌ Do NOT modify `public/app.js` or any frontend source to work around minification bugs
- ❌ Do NOT commit tokens/keys to the repo
- ❌ Do NOT force-push to main (use PRs instead)
- ❌ Do NOT deploy if tests or lint fail