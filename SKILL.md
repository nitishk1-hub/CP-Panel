# CP-Panel Ponytail Skill — Release & Deploy (AI-Executable)

**Purpose:** Any AI model, in any chat session, can perform a full deploy or release with zero manual steps. No prior context needed — read this file, follow the steps.

**Prerequisites (one-time):**
- Set these environment variables in your shell before asking the AI to deploy/release:
  - `GITHUB_TOKEN` — GitHub PAT with `repo` scope
  - `GITEA_TOKEN` — Self-hosted Gitea PAT (if applicable)
  - `GITEA_BASE_URL` — e.g. `http://127.0.0.1:3000`
  - `GITHUB_REPO` — e.g. `nitishk1-hub/CP-Panel`
  - `GITEA_REPO` — e.g. `cyber/CP-Panel`

---

## Command 1: Deploy

**User says:** "deploy" or "deploy to local server"

**AI must do (in order):**

1. **Verify clean working tree**
   ```
   git -C /home/cyber/Documents/ChatGPT/1PanelServer status --porcelain
   ```
   If not empty → commit first or tell user: `ALLOW_DIRTY=1`

2. **Run tests**
   ```
   cd /home/cyber/Documents/ChatGPT/1PanelServer && npm test
   ```
   Must pass 324 tests, 0 fail.

3. **Run lint**
   ```
   cd /home/cyber/Documents/ChatGPT/1PanelServer && npm run lint
   ```
   Must be clean.

4. **Run source check**
   ```
   cd /home/cyber/Documents/ChatGPT/1PanelServer && npm run check
   ```

5. **Build minified assets**
   ```
   cd /home/cyber/Documents/ChatGPT/1PanelServer && npm run build:tools && npm run build:assets
   ```

6. **Commit all changes**
   ```
   cd /home/cyber/Documents/ChatGPT/1PanelServer && git add -A && git commit -m "ponytail: pre-deploy changes" && git push origin main
   ```

7. **Deploy locally**
   ```
   cd /home/cyber/Documents/ChatGPT/1PanelServer && echo 'PASSWORD' | sudo -S bash scripts/deploy-panel.sh
   ```
   Replace `PASSWORD` with the actual sudo password (user provides it).

8. **Verify health**
   ```
   curl -s http://127.0.0.1:8787/api/health
   ```
   Must return `{"status":"ready", ...}`.

---

## Command 2: Create Release

**User says:** "create release" or "release v0.2.0-rc.X"

**AI must do (in order):**

1. **Verify clean working tree** (same as deploy step 1)

2. **Run tests + lint + check** (same as deploy steps 2-4)

3. **Build assets** (same as deploy step 5)

4. **Bump version** in `package.json` and `package-lock.json` (update `"version"` field)

5. **Commit version bump**
   ```
   git add -A && git commit -m "ponytail: bump version to X.Y.Z" && git push origin main
   ```

6. **Create git tag**
   ```
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```

7. **Build release artifact**
   ```
   cd /home/cyber/Documents/ChatGPT/1PanelServer && PANEL_RELEASE_KIND=development PANEL_SKIP_PORTABLE_PTY=1 npm run release
   ```
   This produces `dist/server-panel-X.Y.Z-linux-x64.tar.gz` and `.sha256`.

8. **Create GitHub release via API**
   ```
   curl -s -X POST "https://api.github.com/repos/${GITHUB_REPO}/releases" \
     -H "Authorization: Bearer ${GITHUB_TOKEN}" \
     -H "Accept: application/vnd.github+json" \
     -d @release-payload.json
   ```
   Where `release-payload.json` contains `tag_name`, `target_commitish: "main"`, `name`, `body`, `draft: false`, `prerelease: true`.

9. **Upload assets to GitHub release**
   ```
   curl -s -X POST "https://api.github.com/repos/${GITHUB_REPO}/releases/${RELEASE_ID}/assets?name=${FILENAME}" \
     -H "Authorization: Bearer ${GITHUB_TOKEN}" \
     -H "Content-Type: application/gzip" \
     --data-binary "@dist/server-panel-X.Y.Z-linux-x64.tar.gz"
   ```
   Same for `.sha256` file.

10. **Create Gitea release via API** (if self-hosted)
    ```
    curl -s -X POST "${GITEA_BASE_URL}/api/v1/repos/${GITEA_REPO}/releases" \
      -H "Authorization: token ${GITEA_TOKEN}" \
      -H "Content-Type: application/json" \
      -d @gitea-release-payload.json
    ```
    Upload both assets similarly.

11. **Verify release exists**
    Check GitHub.com releases page and Gitea releases page both show the new release with assets.

---

## Command 3: Check

**User says:** "check" or "run checks"

**AI must do:**
```
cd /home/cyber/Documents/ChatGPT/1PanelServer && npm test && npm run lint && npm run check
```

---

## Ponytail Rules (always apply)

- Least new code. Do not rewrite working code.
- If tests fail, stop and report — do not force deploy.
- If lint fails, stop and report.
- Never commit secrets/tokens to the repo.
- End every reply with: what was skipped / not checked + residual risk.

---

## Files involved

| Path | Purpose |
|------|---------|
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/release-automation.sh` | Shell automation (check/release/deploy/nightly) |
| `/home/cyber/Documents/ChatGPT/1PanelServer/SKILL.md` | This skill document |
| `/home/cyber/Documents/ChatGPT/1PanelServer/package.json` | npm scripts (release:auto, deploy:auto, nightly:auto) |
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/deploy-panel.sh` | Local deploy script (atomic switch + systemd restart) |
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/build-release.mjs` | Release artifact builder |
| `/home/cyber/Documents/ChatGPT/1PanelServer/scripts/build-assets.mjs` | Frontend minification |

---

## Session-agnostic note

This file is self-contained. Any AI model in any new chat session can read this SKILL.md and execute the deploy or release commands without asking the user for context beyond the sudo password and confirming tokens are set.
