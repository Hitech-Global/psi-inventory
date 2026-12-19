
## Windows first-install shortcut

For the always-on Windows desktop, the normal path is now:

1. Install Git, Node.js LTS and Docker Desktop once.
2. Clone the repository and open PowerShell in `shopee-analytics/deploy/desktop`.
3. Run `.\\prepare-desktop.ps1`. It creates the gitignored runtime folders and generates the database/token-encryption secrets locally.
4. Fill the Shopee Partner credentials and the NAS backup path in `runtime/.env`, then rerun `.\\prepare-desktop.ps1` until the env check passes.
5. Configure the pilot shop profile and encrypted tokens.
6. Run `.\\install-desktop.ps1`. It starts PostgreSQL, applies the schema, runs preflight, and only starts app/worker after the gate passes.
7. Run `.\\install-backup-tasks.ps1` once from an elevated PowerShell. It schedules daily 03:30 backup and Sunday 04:30 restore verification, both with missed-run recovery.

Do not paste Partner Keys, access tokens, refresh tokens, database passwords, or the token master key into chat. They stay in `runtime/.env` or the encrypted token store on the desktop.

# Shopee Analytics desktop deployment

This is the production target for the always-on desktop + NAS architecture.

## Topology

- Desktop NVMe/SSD: Docker + PostgreSQL primary database.
- `app`: read-only analytics UI/API, bound to localhost port 3090.
- `worker`: scheduled Shopee API sync.
- NAS: backup destination only. PostgreSQL data files never run directly from the NAS.
- PSI stays on its existing infrastructure and is not modified by this stack.

## Files that stay outside Git

Create `runtime/.env` from `runtime.env.example`. The whole `runtime/` directory is gitignored.

Never commit Partner Keys, access/refresh tokens, token master key, PostgreSQL password, token bootstrap JSON, NAS credentials, or database dumps.

## First deployment sequence

From this directory:

1. Prepare the gitignored runtime directory: `SHOPEE_ANALYTICS_PREPARE_DESKTOP_RUNTIME=YES node ../../scripts/prepare-desktop-runtime.cjs`. This generates the local PostgreSQL password and token master key without printing their values.
2. Edit `runtime/.env`: fill the Shopee Partner credentials, desktop/NAS backup paths, and—when Skill reports are being enabled—the local Skill Runtime settings described below. Keep the generated PostgreSQL password and token master key.
3. Run the offline env check before starting containers: `node ../../scripts/validate-desktop-env.cjs runtime/.env`.
4. Start PostgreSQL only: `docker compose --env-file runtime/.env up -d postgres`.
5. Apply schema explicitly: `docker compose --env-file runtime/.env --profile tools run --rm schema`.
6. Configure shop profiles and per-shop strategy with the gated scripts.
7. Bootstrap encrypted shop token bundles.
8. Run the full deployment preflight: `docker compose --env-file runtime/.env --profile tools run --rm preflight`.
9. Start app + worker: `docker compose --env-file runtime/.env up -d app worker`.
10. Open `http://127.0.0.1:3090` on the desktop.
11. Run one real-shop sync and reconcile against Seller Centre.
12. Only after the pilot store passes reconciliation, run historical backfill.

The host port is intentionally bound to `127.0.0.1`. Later remote access should use a private layer such as Tailscale rather than exposing PostgreSQL or the web app directly to the public internet.

## Scheduled sync

Default worker schedule:

- hourly sync at minute 10 of each UTC hour
- daily sync at 02:30 UTC

02:30 UTC is 09:30 in Jakarta/Bangkok and 10:30 in Kuala Lumpur/Singapore. The values are configurable in `runtime/.env`.

## GMV Max Skill Runtime

The analytics app and worker use the same versioned runtime chain:

`Analysis Package -> Skill Executor -> Skill Runner -> shopee_skill_reports`

To enable real model-generated reports, configure one provider only in the gitignored `runtime/.env`.

Alibaba Cloud Model Studio Qwen example (recommended for fast production reports):

```dotenv
SHOPEE_SKILL_RUNTIME_PROVIDER=QWEN
SHOPEE_SKILL_QWEN_API_KEY=<local secret>
SHOPEE_SKILL_QWEN_BASE_URL=https://<WorkspaceId>.<region>.maas.aliyuncs.com/compatible-mode/v1
SHOPEE_SKILL_QWEN_MODEL=qwen3.7-plus
SHOPEE_SKILL_QWEN_MAX_OUTPUT_TOKENS=6000
SHOPEE_SKILL_QWEN_TIMEOUT_MS=120000
SHOPEE_SKILL_DAILY_WINDOW_DAYS=14
```

The Qwen provider uses strict JSON Schema output and disables model thinking mode because the repository Skill already defines the reasoning workflow; this reduces latency and avoids paying for hidden reasoning tokens. API keys and API hosts are region/workspace-specific and must remain only in the gitignored runtime configuration.

Local Ollama example (no external model API key):

```dotenv
SHOPEE_SKILL_RUNTIME_PROVIDER=OLLAMA
SHOPEE_SKILL_OLLAMA_BASE_URL=http://ollama:11434
SHOPEE_SKILL_OLLAMA_MODEL=qwen3:8b
SHOPEE_SKILL_OLLAMA_NUM_CTX=16384
SHOPEE_SKILL_OLLAMA_MAX_OUTPUT_TOKENS=4096
SHOPEE_SKILL_OLLAMA_TIMEOUT_MS=900000
SHOPEE_SKILL_OLLAMA_KEEP_ALIVE=2m
SHOPEE_SKILL_DAILY_WINDOW_DAYS=14
```

OpenAI and local Ollama remain supported as optional providers by setting `SHOPEE_SKILL_RUNTIME_PROVIDER=OPENAI` and the existing `SHOPEE_SKILL_OPENAI_*` values. Never commit or paste a real API key into chat or logs.

The runtime reads `skills/shopee-gmv-max/SKILL.md` and its output schema from the deployed image, then sends that versioned skill plus the normalized Analysis Package to the configured provider. The Ollama provider strips transport-only `raw_json`/sync metadata and adds evidence-availability counts before inference so empty item/allocation arrays cannot be treated as evidence.

After each successful daily sync, the worker runs `DAILY_AUTO` reports for campaigns whose latest Shopee campaign status is `ONGOING`. Manual report generation uses the same runtime and reasoning contract with `trigger=MANUAL`.

If no provider is configured, report generation fails closed with an explicit runtime-configuration error; legacy diagnosis logic is never substituted as a Skill report. A Skill failure also does not convert an already-successful Shopee data sync into a failed sync slot.

## NAS backup

The host backup job creates a PostgreSQL custom-format `pg_dump`, validates the archive with `pg_restore --list`, copies it to the NAS, and updates `runtime/backup-status.json` for the Data Health page.

Default retention:

- desktop local backups: 30 days
- NAS daily copies: 30 days
- NAS Sunday weekly copies: 90 days
- NAS day-1 monthly copies: 730 days

Windows command:

`powershell -ExecutionPolicy Bypass -File .\backup-postgres.ps1`

Linux/macOS command:

`sh ./backup-postgres.sh`

Use Windows Task Scheduler or cron to run it at a fixed quiet-hour time, for example 03:00 local server time.

For a Windows NAS path, prefer a UNC path such as `\\NAS\Backups\ShopeeAnalytics` and store NAS authentication in Windows Credential Manager. Do not put NAS passwords in `runtime/.env`.

## Restore verification

A backup is not considered proven until it can be restored.

Windows:

`powershell -ExecutionPolicy Bypass -File .\verify-restore.ps1`

Linux/macOS:

`sh ./verify-restore.sh`

The verifier restores the newest local dump into a temporary PostgreSQL database, checks the Shopee table count, removes the temporary database, and records `restoreVerifiedAt` in the backup status file.

Recommended cadence: monthly, immediately after the monthly backup.

## Failure policy

- A failed backup must not delete older successful backups.
- A failed Shopee sync must not stop PostgreSQL or the UI.
- PostgreSQL has no host/public port in this compose file.
- NAS connectivity failure must not stop the primary database.
- Backup and restore status is visible in the application's Data Health view.


## Product Card drop folder

Until a complete item-level Business Insights API is verified, Product Card remains an export/import bridge.

The desktop worker can process a local drop folder automatically. Enable:

`SHOPEE_PRODUCT_CARD_INBOX_ENABLE=YES`

Use this filename convention so the worker can identify the shop and exact report period:

`shop-<shopId>__Product_Card.YYYYMMDD_YYYYMMDD.xlsx`

Example:

`shop-1101364305__Product_Card.20260901_20260907.xlsx`

Files are imported transactionally into PostgreSQL, then moved from `runtime/product-card/inbox` to `archive`. Invalid or failed files are moved to `failed` with an adjacent error text file. The worker never guesses the shop from product data.


## First live-shop pilot gate

Use exactly one shop for the first real-data acceptance. Do not start historical backfill yet.

1. Run a daily sync filtered to the pilot shop.
2. Use a fixed 7-day period that has finished in the shop timezone.
3. Run `validation-report.cjs` and confirm there are no blocking token/source errors.
4. In Seller Centre, record the same fixed-period Shop BI Sales/Orders and Ads Broad/Direct metrics into a local copy of `config/seller-centre-reconciliation.example.json`.
5. Run `reconcile-seller-centre.cjs`. The default tolerance is 1% per supplied metric; any failure blocks backfill and must be explained by timezone, attribution, pagination, or source completeness before proceeding.
6. Import the Product Card export for exactly the same period, then rerun the validation report to validate item-level CVR/funnel coverage.
7. Record the pilot acceptance, which stores the four gate results as the artifact backfill is gated on:

```bash
SHOPEE_PILOT_SHOP_ID=<shopId> \
SHOPEE_PILOT_START_DATE=2026-09-01 \
SHOPEE_PILOT_END_DATE=2026-09-07 \
SHOPEE_PILOT_SYNC_REPORT=/secure/local/sync-report.json \
SHOPEE_PILOT_VALIDATION_REPORT=/secure/local/validation-report.json \
SHOPEE_PILOT_RECONCILIATION_REPORT=/secure/local/reconciliation-report.json \
node shopee-analytics/scripts/pilot-acceptance.cjs
```

The artifact is written per shop to `runtime/pilot-gate/shop-<shopId>.json` inside the gitignored
runtime directory, with mode `0600`. It records the source file and SHA-256 of each input report,
so a stored decision can be traced back to the exact reports it was computed from. The three
evidence reports must all identify the same shop; mismatched evidence is refused.

8. Only after the pilot acceptance passes should historical backfill be enabled.

The backfill runner enforces this itself: it refuses to run for a shop whose artifact is missing,
belongs to another shop, failed a gate, or is older than `SHOPEE_PILOT_GATE_MAX_AGE_DAYS`
(default 180 days). Enabling backfill therefore requires no manual trust decision — the runner
blocks until an acceptance exists.

Example:

```bash
SHOPEE_RECONCILE_SHOP_ID=<shopId> \
SHOPEE_RECONCILE_START_DATE=2026-09-01 \
SHOPEE_RECONCILE_END_DATE=2026-09-07 \
SHOPEE_RECONCILE_EXPECTED_FILE=/secure/local/seller-centre-expected.json \
node shopee-analytics/scripts/reconcile-seller-centre.cjs
```

The expected-values file is local acceptance evidence. Do not commit real shop exports, credentials, or token files.

## Production deploy policy on the Mac host (2026-12-18)

All production deployments on the Mac mini must go through the single controlled gateway:

```bash
/Users/martin/shopee/psi-inventory/shopee-analytics/deploy/desktop/runtime/deploy-gate.sh
```

Rules enforced by the gateway:

- Only commits already pushed to the mainline branch `fix/shopee-brand-portal-modern-oauth-20261027` can be deployed. Branch-only or local-only commits are rejected (`--commit=<sha>` is checked with `git merge-base --is-ancestor`).
- Deploys are serialized by an exclusive lock (`deploy-gate.lock`); concurrent deploys wait or fail instead of fighting over containers.
- The gateway builds from its own clean temporary worktree pinned to the candidate commit, so a dirty or switched shared checkout cannot block or contaminate a deploy.
- It runs `schema` + `preflight`, recreates `app / oauth / worker / ad-group-import-worker` with `SHOPEE_SOURCE_COMMIT`, checks health on 3090/3091/3095, and rolls back to the previous images on failure.

Do **not** run `docker compose up -d --build`, `docker build -t shopee-analytics-app:latest`, or manual deploys from temporary worktrees against production. Merge to mainline first, then either run the gateway above or wait up to ~5 minutes: the health guard (`healthguard.sh`, every 120s) syncs mainline through the gateway and also detects version drift (an app running a non-mainline or stale commit) and corrects it back to mainline.
