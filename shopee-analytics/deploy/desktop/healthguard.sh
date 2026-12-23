#!/bin/bash
# Shopee Analytics 稳定性守卫。
# 原则：只恢复当前容器/镜像，绝不自动部署、换分支或覆盖已发布版本。
# 连续两次检查失败才动作；每个服务 30 分钟最多恢复 2 次；数据库优先恢复。
set -uo pipefail
RUNTIME="$(cd "$(dirname "$0")" && pwd)"
# 版本化脚本位于 deploy/desktop；实际运行数据与锁仍统一放在 runtime。
if [ -d "$RUNTIME/runtime" ]; then RUNTIME="$RUNTIME/runtime"; fi
LOG_FILE="$RUNTIME/healthguard.log"
LOCK_DIR="$RUNTIME/healthguard.lock"
STATE_DIR="$RUNTIME/.healthguard-state"
FAILS_NEEDED=2
APP_URL="http://127.0.0.1:3090/api/shopee-analytics/health"
OAUTH_URL="http://127.0.0.1:3091/health"
EDGE_URL="http://127.0.0.1:3095/api/shopee-analytics/health"
export PATH="$HOME/.docker/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
exec >>"$LOG_FILE" 2>&1
mkdir -p "$STATE_DIR"
log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
http_ok() { curl -fsS --max-time 8 "$1" >/dev/null 2>&1; }
container_ok() { [ "$(docker inspect "$1" --format '{{.State.Running}}' 2>/dev/null)" = "true" ]; }
health_ok() { [ "$(docker inspect "$1" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' 2>/dev/null)" != "unhealthy" ]; }

# 部署/恢复期间不竞争容器操作。
if [ -d "$RUNTIME/autodeploy.lock" ] || [ -d "$RUNTIME/deploy-gate.lock" ]; then exit 0; fi
if ! mkdir "$LOCK_DIR" 2>/dev/null; then exit 0; fi
trap 'rmdir "$LOCK_DIR" 2>/dev/null || true' EXIT

bump_failure() {
  local key="$1" file="$STATE_DIR/$1.fails" value=0
  [ -f "$file" ] && value="$(cat "$file" 2>/dev/null || echo 0)"
  case "$value" in ''|*[!0-9]*) value=0 ;; esac
  value=$((value + 1))
  printf '%s' "$value" > "$file"
  printf '%s' "$value"
}
clear_failure() { rm -f "$STATE_DIR/$1.fails"; }

recover_container() {
  local name="$1" key="$2" now last attempts
  now=$(date +%s)
  last=$(cat "$STATE_DIR/$key.last" 2>/dev/null || echo 0)
  attempts=$(cat "$STATE_DIR/$key.attempts" 2>/dev/null || echo 0)
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  case "$attempts" in ''|*[!0-9]*) attempts=0 ;; esac
  if [ $((now - last)) -ge 1800 ]; then last=0; attempts=0; fi
  if [ "$attempts" -ge 2 ]; then
    log "RECOVERY LIMITED: $name reached 2 restarts/30min; manual attention required"
    return 1
  fi
  log "RECOVER: restarting $name with its current image (attempt $((attempts + 1))/2)"
  if ! docker restart "$name" >/dev/null 2>&1; then
    log "RECOVERY FAILED: docker restart $name"
    return 1
  fi
  printf '%s' "$now" > "$STATE_DIR/$key.last"
  printf '%s' "$((attempts + 1))" > "$STATE_DIR/$key.attempts"
  return 0
}

if ! docker info >/dev/null 2>&1; then
  log "ERROR: Docker engine unavailable; no destructive action attempted"
  exit 0
fi

# 数据库不健康时优先恢复，避免应用反复重启。
PG_NAME="shopee-analytics-postgres-1"
if ! container_ok "$PG_NAME" || ! health_ok "$PG_NAME"; then
  count=$(bump_failure postgres)
  log "UNHEALTHY: postgres consecutive=$count/$FAILS_NEEDED"
  if [ "$count" -ge "$FAILS_NEEDED" ]; then
    recover_container "$PG_NAME" postgres || true
    clear_failure postgres
  fi
  exit 0
else
  clear_failure postgres
fi

# 边缘代理独立恢复；应用正常时不触碰应用容器。
if ! http_ok "$EDGE_URL"; then
  count=$(bump_failure edge)
  log "UNHEALTHY: edge consecutive=$count/$FAILS_NEEDED"
  if [ "$count" -ge "$FAILS_NEEDED" ]; then
    recover_container shopee-analytics-edge-1 edge || true
    clear_failure edge
  fi
  exit 0
else
  clear_failure edge
fi

APP_BAD=0
if ! container_ok shopee-analytics-app-1 || ! health_ok shopee-analytics-app-1 || ! http_ok "$APP_URL"; then APP_BAD=1; fi
OAUTH_BAD=0
if ! container_ok shopee-analytics-oauth-1 || ! health_ok shopee-analytics-oauth-1 || ! http_ok "$OAUTH_URL"; then OAUTH_BAD=1; fi
WORKER_BAD=0
if ! container_ok shopee-analytics-worker-1 || ! container_ok shopee-analytics-ad-group-import-worker-1; then WORKER_BAD=1; fi

if [ "$APP_BAD" -eq 1 ]; then
  count=$(bump_failure app)
  log "UNHEALTHY: app consecutive=$count/$FAILS_NEEDED"
  if [ "$count" -ge "$FAILS_NEEDED" ]; then recover_container shopee-analytics-app-1 app || true; clear_failure app; fi
else clear_failure app; fi
if [ "$OAUTH_BAD" -eq 1 ]; then
  count=$(bump_failure oauth)
  log "UNHEALTHY: oauth consecutive=$count/$FAILS_NEEDED"
  if [ "$count" -ge "$FAILS_NEEDED" ]; then recover_container shopee-analytics-oauth-1 oauth || true; clear_failure oauth; fi
else clear_failure oauth; fi
if [ "$WORKER_BAD" -eq 1 ]; then
  count=$(bump_failure worker)
  log "UNHEALTHY: worker consecutive=$count/$FAILS_NEEDED"
  if [ "$count" -ge "$FAILS_NEEDED" ]; then
    container_ok shopee-analytics-worker-1 || recover_container shopee-analytics-worker-1 worker || true
    container_ok shopee-analytics-ad-group-import-worker-1 || recover_container shopee-analytics-ad-group-import-worker-1 worker || true
    clear_failure worker
  fi
else clear_failure worker; fi

# 资源与备份只告警，不自动删除或改写业务数据。
FREE_GB=$(df -g "$HOME" 2>/dev/null | awk 'NR==2 {print $4}')
case "$FREE_GB" in ''|*[!0-9]*) FREE_GB=999 ;; esac
if [ "$FREE_GB" -lt 15 ]; then log "WARNING: disk free ${FREE_GB}GB below 15GB"; fi
BACKUP_STATUS="$RUNTIME/backup-status.json"
if [ -f "$BACKUP_STATUS" ]; then
  BACKUP_AT=$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).completedAt||'')}catch(e){}" "$BACKUP_STATUS" 2>/dev/null || true)
  if [ -n "$BACKUP_AT" ]; then
    BACKUP_EPOCH=$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$BACKUP_AT" +%s 2>/dev/null || echo 0)
    if [ "$BACKUP_EPOCH" -gt 0 ] && [ $(($(date +%s) - BACKUP_EPOCH)) -gt 129600 ]; then
      log "WARNING: last successful database backup is older than 36 hours"
    fi
  fi
fi
exit 0
