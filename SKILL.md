# Ponytail Skill — CP-Panel Release & Deploy Automation

**Purpose:** Single-command release creation, GitHub/Gitea publishing, and local deployment — following ponytail rules (least new code, ranked findings, exact paths, behavior → fix → risk).

**Level:** full  
**Active until:** user says "stop ponytail" or "normal mode"

---

## Before you write

Read the task and the code it touches. List every place your change must reach: callers, tests, fixtures, config, exports. Check what your change could break for users: data it would destroy or expose, callers that stop working. That is scope. Extra features are not.

## The smallest complete change

Take the first option that fully works:

1. Does it need to exist? Skip features, options and flexibility nobody asked for, and name them in one line.
2. Already in this codebase (a helper, component, service, pattern)? Use it the way the surrounding code does.
3. Standard library or a platform feature? Use it, unless the project has its own. A house component beats a native widget.
4. An installed dependency? Use it. Never add a dependency for a few lines.
5. Can it be one line a reader gets at a glance? One line.
6. Otherwise: the minimum code that works.

- Be lazy about the solution, never about the change itself: finish every part the task needs, including the callers, tests and fixtures your change breaks.
- No abstraction, wrapper, type conversion, option, config, boilerplate or "for later" code nobody asked for. Keep values in the form the platform already gives you. Deletion beats addition. Keep the structure the codebase already has: its layers, interfaces and conventions.
- The shortest working diff wins, once you know everything it must touch. A one-liner that needs decoding is not short.
- Comment only the why the code cannot show, in one line.
- Bug fix: before you edit, grep every caller of the function you touch, then fix the root cause once in the shared code.
- Code you move or merge keeps its error handling and validation.
- Between options of equal size, take the one that is correct on edge cases.
- Lazy code without its check is unfinished: new non-trivial logic (a branch, a loop, a parser, money or security, or a whole new script or app) leaves one small test or an assert-based self-check. Trivial changes need none.
- A shortcut with a known limit gets a code comment in this form: `shortcut: <the limit>, <when to upgrade>`.

Never cut: validation at trust boundaries, error handling that prevents data loss, security, accessibility, the calibration real hardware needs, anything the user asked for.

---

## Commands this skill provides

| Command | What it does |
|---------|--------------|
| `./scripts/release-automation.sh release` | Run tests, build assets, package release, publish to Gitea + GitHub |
| `./scripts/release-automation.sh deploy [<tag>]` | Deploy from git ref (default: current HEAD) |
| `./scripts/release-automation.sh nightly` | Build and publish nightly artifact |
| `./scripts/release-automation.sh check` | Run tests + lint + source check |

---

## Required environment variables

Never commit these to the repo. Set them in your shell or CI:

```bash
export GITEA_TOKEN="your_gitea_personal_access_token"   # for http://127.0.0.1:3000
export GITHUB_TOKEN="your_github_pat"                   # github_pat_... or ghp_...
export GITEA_BASE_URL="http://127.0.0.1:3000"           # your self-hosted Gitea
export GITHUB_REPO="nitishk1-hub/CP-Panel"              # your GitHub repo
export GITEA_REPO="cyber/CP-Panel"                      # your Gitea repo
```

## How to generate tokens

**Gitea (self-hosted):**
1. `http://127.0.0.1:3000/user/settings/tokens`
2. Generate token with `write:repository` and `write:release` scopes

**GitHub.com:**
1. `github.com/settings/tokens/new` (classic) or fine-grained
2. Scope: `repo` (full control) or Contents:write + Releases:write

---

## Release flow (what the script does)

1. **Pre-flight:** `git status --porcelain` must be clean (commit first)
2. **Tests:** `npm test` (324 tests must pass)
3. **Lint:** `npm run lint` (must be clean)
4. **Check:** `npm run check` (syntax check)
5. **Assets:** `npm run build:tools` + `npm run build:assets` (minify JS/CSS)
6. **Package:** `npm run release` (builds `.tar.gz` + `.sha256` in `dist/`)
7. **Publish:** Create release on Gitea + GitHub, upload both assets

## Deploy flow (what the script does)

1. **Git ref:** Accept tag, branch, or commit SHA (default: `HEAD`)
2. **Checkout:** `git fetch origin && git checkout <ref>`
3. **Dirty guard:** Abort if working tree dirty (set `ALLOW_DIRTY=1` to override)
4. **Tests:** Run `npm test`
5. **Stage:** `scripts/deploy-panel.sh` → atomic symlink switch, systemd restart, health check

---

## End your reply

End every reply with one or two lines: what you skipped or did not check, and any risk the user must know.
