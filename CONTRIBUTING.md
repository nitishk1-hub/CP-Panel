# Contributing to CP-Panel

## Development setup

```bash
# Node 24+ required
node --version

# Install dependencies
npm install

# Run the test suite (306+ tests)
npm test

# Syntax-check all source files
npm run check

# Rebuild the browser tools bundle after editing web/tools.mjs
npm run build:tools
```

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/` | Server modules (Node 24, ES modules, no transpiler) |
| `src/routes/` | Extracted route families (ai-engine, findings, ftp) |
| `public/` | Static front-end served by the panel |
| `web/` | Browser tool sources bundled into `public/tools-bundle.js` |
| `scripts/` | Installer, deploy, release signing, verification utilities |
| `tests/` | Node test-runner suites (`node --test`) |
| `docs/` | Architecture, operations, and readiness documentation |

## Coding conventions

- ES modules (`.mjs`), no TypeScript, no build step for `src/`
- Keep the existing dense single-line style inside existing modules; new modules may use normal formatting
- Every privileged operation must be behind role checks and, where mutations occur, `confirm === true`
- Never log secrets; redact `cp_lgb_*` keys and Bearer tokens
- File operations must go through `anchored-path.mjs` confinement helpers

## Testing requirements

All pull requests must:

1. Pass `npm test` and `npm run check`
2. Include tests for new behaviour — prefer `node:test` with temporary directories under `os.tmpdir()`
3. Not reduce coverage of authentication, role boundaries, or file confinement
4. Pass the secret-leak guard in `.github/workflows/check.yml`

## Commit style

- Present-tense imperative subject line, e.g. `Add bounded eviction to identity attempts`
- Reference the review item when applicable, e.g. `M4: hash-chain audit records`

## Security-sensitive changes

Changes touching any of the following require extra scrutiny and a maintainer review:

- `src/server.mjs` request pipeline and host validation
- `src/identity.mjs` sessions, throttling, MFA
- `src/anchored-path.mjs` file confinement
- `src/ai-access.mjs` AI/MCP scope resolution
- `src/release-integrity.mjs` release verification
- Anything invoking privileged commands or writing nginx/systemd/Compose configuration

## Release process

Releases are built with `npm run release`, which runs the suite, audits dependencies,
bundles tools, and produces a signed manifest via `scripts/sign-release.mjs`.
Do not bump versions without updating `docs/` where behaviour changes.
