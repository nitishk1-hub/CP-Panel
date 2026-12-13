# Hugging Face Repositories (local mirror + sync)

AI Engine → **Models** includes a **Hugging Face Repositories** manager. It is a
*repository* feature, not a built-in model: the panel ships with no AI model.
You add any Hugging Face repo id (`owner/name`), the panel mirrors the whole
repository to local disk, keeps it in sync with the Hub revision, and the mirror
stays fully usable offline. Inference itself (CP-LGB / `llama-server`) is always
local and never depends on the Hub.

## What you can do

- **Search the Hub** (GGUF models) or mirror by repo id, e.g.
  `Qwen/Qwen2.5-1.5B-Instruct-GGUF`.
- **Mirror a repository** — downloads all files (SHA-256 verified against the
  LFS hashes the Hub publishes) into the local mirror directory. Progress runs
  as a background panel job (Tasks), with resumable `.part` downloads.
- **Sync** — re-running fetches only files whose hash changed; **Check Sync**
  reports `up-to-date` / `update-available` per repo without downloading.
- **Browse files** of a mirrored (or remote) repo; mirror individual files, and
  **Expose to AI Engine** any `.gguf` — it is hardlinked (copied across
  filesystems) into the CP-LGB managed model directory so it appears in the
  local GGUF registry and can be activated like any other local model.
- **Import from HF cache** — repos already in `~/.cache/huggingface/hub` are
  detected and mirrored with no network at all.
- **Delete mirror** — removes the local mirror and any files exposed from it.
  The Hub copy is never touched.

## Offline behaviour (“if Hugging Face is not available, use local”)

- Set `PANEL_HF_OFFLINE=1` (or `HF_HUB_OFFLINE=1`) to force offline mode: the
  panel makes **zero** Hub requests.
- If the Hub is unreachable (DNS, outage, blocked), reads degrade gracefully:
  search falls back to mirrored/cached repos, repo info comes from the local
  mirror, sync checks report `offline-unknown`, and syncing an already-mirrored
  repo is a no-op that keeps using the local copy.
- Mirroring a *new* repo while offline fails with a clear error (unless it is
  importable from the local HF cache). Once mirrored, a repo works forever
  offline.

## Storage layout & drive selection

In **AI Engine → Models → Hugging Face Repositories**, pick the **Storage
drive** (detected mounts with free/total space; pseudo-filesystems excluded,
system mounts like `/boot` are shown but not selectable) and a subfolder
(default `cp-panel-hf-repos`). New mirrors are stored at
`<drive>/<subfolder>/<owner>__<name>/`. The choice is remembered in the
browser. A repository stays on the drive it was first mirrored to — delete its
mirror to move it. Free space on the chosen drive is checked before downloading.

| Path | Purpose |
|---|---|
| `<drive>/<subfolder>/<owner>__<name>/…` | Mirrored repository files on the drive selected in the panel (default before selection: `<PANEL_DATA_DIR>/hf-repos`, override: `PANEL_HF_MIRROR_DIR`) |
| `<PANEL_DATA_DIR>/hf-repos.json` | Manifest: repo revisions, per-file sizes/hashes, exposed files, last sync |
| CP-LGB `model_storage_dir` | Exposed `.gguf` files (override: `PANEL_MODEL_DIR`) |
| `~/.cache/huggingface/hub` | Standard HF cache scanned for imports (override: `HF_HUB_CACHE` / `HF_HOME`) |

The model directory is read from `model_storage_dir` in
`/etc/cp-lgb/config.toml` when present.

## Configuration

**Access token:** public repos need **no token at all**. For gated/private
repos (or higher rate limits) configure a token either in the panel —
**AI Engine → Models → Hugging Face Repositories → “Hugging Face access
token”** (stored owner-only in `<dataDir>/hf-token.txt`, never shown again,
clearable from the same form) — or via the `HF_TOKEN` environment variable as
a fallback (panel-stored token takes precedence). Create tokens at
huggingface.co/settings/tokens with read access.

```bash
# Optional fallback: read token for gated repos / higher rate limits (never logged)
HF_TOKEN=hf_...
PANEL_HF_MIRROR_DIR=/var/lib/server-panel/hf-repos
PANEL_MODEL_DIR=/var/lib/cp-lgb/models
PANEL_HF_OFFLINE=1   # force offline mode
```

Public repos need no token. Gated/private repos return an auth error unless a
token with access is configured.

## Security notes

- Repo ids and file paths are strictly validated (no traversal, no absolute
  paths); downloads only follow redirects to `*.huggingface.co` hosts.
- Every LFS file is SHA-256-checked when the Hub provides a hash; mismatches
  discard the partial file and register nothing.
- Disk space is checked before a mirror/sync starts.
- All endpoints are administrator-only, require confirmation for mutations,
  are audit-logged, and mirror jobs run through the panel task system.
- The existing direct-URL GGUF download (Rust gateway) keeps working unchanged.

## API (admin, authenticated panel session + `X-Panel-Intent: manage` for POSTs)

```
GET  /api/ai-engine/hf-repos/status     Hub reachability, mirror/model/cache dirs, tracked count, detected drives
GET  /api/ai-engine/hf-repos/drives     Detected drives (mount, fstype, free/total, selectable, default)
GET  /api/ai-engine/hf-repos/catalog    Mirrored repos + cached repos + local GGUF files
GET  /api/ai-engine/hf-repos/search?q=&limit=
GET  /api/ai-engine/hf-repos/repo?repo=owner/name&revision=main
GET  /api/ai-engine/hf-repos/check?repo=owner/name   (omit repo = all tracked)
POST /api/ai-engine/hf-repos/sync          {repoId, revision?, filenames?, storageBase?, confirm:true} → 202 job
POST /api/ai-engine/hf-repos/sync-many     {repoIds:[...], storageBase?, concurrency?(1-4, default 2), confirm:true} → 202 job (per-repo failures don't stop the batch)
POST /api/ai-engine/hf-repos/import-cache  {repoId?, storageBase?, confirm:true} → 202 job
POST /api/ai-engine/hf-repos/token         {token, confirm:true} → {hasToken, tokenSource} (value never returned)
POST /api/ai-engine/hf-repos/token/clear   {confirm:true}
POST /api/ai-engine/hf-repos/expose        {repoId, filename, confirm:true}
POST /api/ai-engine/hf-repos/delete        {repoId, confirm:true}
```
