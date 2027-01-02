# Shopee Analytics desktop deployment

> 复核时间：2027-01-02
> **生产机 = Mac 本机（macOS + Docker Desktop）。** 早期 Windows 台式机方案已废弃。

This is the production target for Shopee Analytics: an always-on Mac host running
Docker Desktop + Docker Compose.

## Topology

- Mac host: Docker Desktop + PostgreSQL primary database (no host port).
- `app`: read-only analytics UI/API, bound to `127.0.0.1:3090`.
- `oauth`: authorization service, bound to `127.0.0.1:3091`.
- `edge`: edge service, bound to `127.0.0.1:3095`.
- `worker` / `ad-group-import-worker`: scheduled Shopee API sync.
- PSI stays on its existing infrastructure and is not modified by this stack.

## ★ Production deploy policy (single controlled gateway)

All production deployments must go through the one controlled gateway:

```bash
/Users/martin/shopee/psi-inventory/shopee-analytics/deploy/desktop/runtime/deploy-gate.sh
```

Rules enforced by the gateway:

- Only commits already pushed to the mainline branch `fix/shopee-brand-portal-modern-oauth-20261027`
  can be deployed. Branch-only or local-only commits are rejected
  (`--commit=<sha>` is checked with `git merge-base --is-ancestor`).
- Deploys are serialized by an exclusive lock (`deploy-gate.lock`); concurrent deploys
  wait or fail instead of fighting over containers.
- The gateway builds from its own clean temporary worktree pinned to the candidate commit,
  so a dirty or switched shared checkout cannot block or contaminate a deploy.
- It runs `schema` + `preflight`, recreates `app / oauth / worker / ad-group-import-worker`
  with `SHOPEE_SOURCE_COMMIT`, checks health on 3090/3091/3095, and rolls back to the
  previous images on failure.

Do **not** run `docker compose up -d --build`, `docker build -t shopee-analytics-app:latest`,
or manual deploys from temporary worktrees against production. Merge to mainline first,
then run the gateway above (or wait up to ~5 minutes if the autodeploy scheduler is loaded).

## Deployment flow

```
本地分析需求
  → 修改 shopee-analytics/
  → 本地测试（node shopee-analytics/test/run-all.cjs）
  → git commit
  → git push origin fix/shopee-brand-portal-modern-oauth-20261027
  → bash .../deploy/desktop/runtime/deploy-gate.sh
  → 看 runtime/autodeploy.log 确认 SUCCESS
```

## Scheduled sync

Default worker schedule:

- hourly sync at minute 10 of each UTC hour
- daily sync at 02:30 UTC

02:30 UTC is 09:30 in Jakarta/Bangkok and 10:30 in Kuala Lumpur/Singapore.
Values are configurable in `runtime/.env`.

## Files that stay outside Git

Create `runtime/.env` from `runtime.env.example`. The whole `runtime/` directory is gitignored.

Never commit Partner Keys, access/refresh tokens, token master key, PostgreSQL password,
token bootstrap JSON, NAS credentials, or database dumps.

## NAS backup

The host backup job creates a PostgreSQL custom-format `pg_dump`, validates the archive with
`pg_restore --list`, copies it to the NAS, and updates `runtime/backup-status.json` for the
Data Health page.

Default retention:

- desktop local backups: 30 days
- NAS daily copies: 30 days
- NAS Sunday weekly copies: 90 days
- NAS day-1 monthly copies: 730 days

macOS command:

`sh ./backup-postgres.sh`

Use cron/launchd to run it at a fixed quiet-hour time, for example 03:00 local server time.
Do not put NAS passwords in `runtime/.env`.

## Restore verification

macOS:

`sh ./verify-restore.sh`

The verifier restores the newest local dump into a temporary PostgreSQL database, checks the
Shopee table count, removes the temporary database, and records `restoreVerifiedAt` in the
backup status file. Recommended cadence: monthly.

## Failure policy

- A failed backup must not delete older successful backups.
- A failed Shopee sync must not stop PostgreSQL or the UI.
- PostgreSQL has no host/public port in this compose file.
- NAS connectivity failure must not stop the primary database.
- Backup and restore status is visible in the application's Data Health view.
