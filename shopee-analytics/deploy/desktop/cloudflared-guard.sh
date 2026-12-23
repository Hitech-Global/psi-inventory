#!/bin/bash
# cloudflared-guard.sh
#
# WHY THIS EXISTS
#   When the VPN (GoGoJumpVPN / ProxiPacketTunnel) is on, cloudflared resolves
#   Cloudflare's edge hostnames to the VPN's fake-IP range (198.18.0.0/15) and
#   holds long-lived HTTP/2 connections to them from the fake source 240.0.0.1.
#   When the VPN is switched or turned off, those sockets never receive a FIN/RST:
#   they simply become black-holed and cloudflared keeps waiting on them forever
#   (log goes silent, no reconnect). Cloudflare then returns 502 and later
#   530 (error code 1033, no healthy connector) for every request.
#
# WHAT THIS SCRIPT DOES (run every 2-5s by com.hitech.cloudflared-guard / guard loop)
#   1. Zombie check: cloudflared still has ESTABLISHED edge connections to
#      198.18.x / 198.19.x, but the route to that address is no longer on a
#      utun interface (i.e. the VPN is gone) and there is no real-IP edge
#      connection. -> restart cloudflared.
#   2. Path change check: the default-route interface changed (VPN on/off,
#      utunN -> en0 or utunN -> utunM).
#      - If every cloudflared edge connection already routes via a physical
#        interface (the VPN-bypass static routes are installed), the tunnel is
#        NOT affected by the VPN switch -> just record the new interface.
#      - Otherwise restart cloudflared so it dials again over the new path.
#   3. Edge starvation check: VPN node switches behind the same utun interface
#      (so the default route never changes) drop cloudflared's fake-IP edge
#      connections. Its automatic reconnect can stick to stale fake-IPs and take
#      60-90s, during which Cloudflare returns 502. If the log shows a lost edge
#      connection more recent than the last successful registration (within 60s),
#      restart cloudflared so it re-resolves fresh edge IPs immediately.
#   Restarts are throttled (8s for route changes, 45s for edge starvation).
#   State: ~/.cloudflared/guard-state ("<iface> <epoch>"). Log: ~/.cloudflared/guard.log

set -u

LABEL="${CLOUDFLARED_GUARD_LABEL:-gui/$(id -u)/com.hitech.cloudflared}"
STATE_FILE="${CLOUDFLARED_GUARD_STATE:-$HOME/.cloudflared/guard-state}"
LOG_FILE="${CLOUDFLARED_GUARD_LOG:-$HOME/.cloudflared/guard.log}"
CF_LOG_FILE="${CLOUDFLARED_ERR_LOG:-$HOME/.cloudflared/cloudflared.err.log}"
FAIL_FILE="${CLOUDFLARED_GUARD_FAIL_FILE:-$HOME/.cloudflared/guard-public-failures}"
PUBLIC_HEALTH_URL="${CLOUDFLARED_PUBLIC_HEALTH_URL:-https://analytics.hitechanalysis.top/api/shopee-analytics/health}"
LOCAL_HEALTH_URL="${CLOUDFLARED_LOCAL_HEALTH_URL:-http://127.0.0.1:3095/api/shopee-analytics/health}"
MIN_INTERVAL=8
STABILITY_SCRIPT="${SHOPEE_STABILITY_SCRIPT:-/Users/martin/shopee/psi-inventory/shopee-analytics/deploy/desktop/healthguard.sh}"
STABILITY_MARK="${SHOPEE_STABILITY_MARK:-$HOME/.cloudflared/shopee-stability.last}"

# 复用已加载的 2 秒巡检周期运行应用健康守卫，避免依赖额外的 LaunchAgent。
maybe_check_application() {
  [ -x "$STABILITY_SCRIPT" ] || return 0
  local now last
  now=$(date +%s)
  last=$(/usr/bin/cat "$STABILITY_MARK" 2>/dev/null || printf '0')
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  if [ $((now - last)) -ge 60 ]; then
    printf '%s\n' "$now" > "$STABILITY_MARK"
    /bin/bash "$STABILITY_SCRIPT" >/dev/null 2>&1 || true
  fi
}

log() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" >> "$LOG_FILE"
}

default_iface() {
  /sbin/route -n get default 2>/dev/null | /usr/bin/awk '/interface:/{print $2; exit}'
}

ip_iface() {
  /sbin/route -n get "$1" 2>/dev/null | /usr/bin/awk '/interface:/{print $2; exit}'
}

kick() {
  local iface="$1" reason="$2" cooldown="${3:-$MIN_INTERVAL}" now last
  now=$(date +%s)
  last=$(/usr/bin/awk '{print $2}' "$STATE_FILE" 2>/dev/null)
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  if [ $((now - last)) -lt "$cooldown" ]; then
    return 0
  fi
  log "restart cloudflared: $reason (default iface=${iface:-none})"
  if ! /bin/launchctl kickstart -k "$LABEL" 2>>"$LOG_FILE"; then
    pid=$(/usr/bin/pgrep -x cloudflared | head -1)
    [ -n "$pid" ] && kill "$pid" 2>/dev/null
  fi
  printf '%s %s\n' "${iface:-none}" "$now" > "$STATE_FILE"
}

# Fixed-width UTC ISO timestamps sort chronologically as strings.
utc_ago() {
  /bin/date -u -v-"${1}S" '+%Y-%m-%dT%H:%M:%SZ'
}

# Has the tunnel lost an edge connection within the last 60s without any
# successful re-registration since? (VPN node switch behind the same utun.)
edge_starved() {
  [ -f "$CF_LOG_FILE" ] || return 1
  local recent lost_reg cutoff
  recent=$(/usr/bin/tail -n 120 "$CF_LOG_FILE" 2>/dev/null)
  [ -n "$recent" ] || return 1
  cutoff=$(utc_ago 60)
  lost_reg=$(printf '%s\n' "$recent" | /usr/bin/awk '
    $1 ~ /^[0-9][0-9][0-9][0-9]-/ {
      if ($0 ~ /Lost connection with the edge|connection with edge closed/ && ($1 > lost || lost == "")) lost = $1
      if ($0 ~ /Registered tunnel connection/ && ($1 > reg || reg == "")) reg = $1
    }
    END { print lost " " reg }
  ')
  local last_lost="${lost_reg%% *}" last_reg="${lost_reg##* }"
  [ -n "$last_lost" ] || return 1
  if [ "$last_lost" = "$cutoff" ] || [[ "$last_lost" > "$cutoff" ]]; then
    if [ -z "$last_reg" ] || [[ "$last_lost" > "$last_reg" ]]; then
      return 0
    fi
  fi
  return 1
}

maybe_check_application

# Tunnel KeepAlive 负责进程退出恢复；这里补上守护自身未加载时的进程检查。
if ! /usr/bin/pgrep -x cloudflared >/dev/null 2>&1; then
  kick "unknown" "cloudflared process is not running" 10
  exit 0
fi

CUR_IFACE=$(default_iface)
if [ -z "$CUR_IFACE" ]; then
  log "WARNING: no default network route; skipping route-based checks"
  exit 0
fi

if [ -f "$STATE_FILE" ]; then
  read -r PREV_IFACE PREV_EPOCH < "$STATE_FILE" 2>/dev/null || true
else
  # First run: remember the current path; never restart on install.
  printf '%s 0\n' "$CUR_IFACE" > "$STATE_FILE"
  PREV_IFACE="$CUR_IFACE"
fi
PREV_IFACE=${PREV_IFACE:-$CUR_IFACE}

# ---- inspect cloudflared's current edge connections ----------------------
CF_PID=$(/usr/bin/pgrep -x cloudflared | head -1)
HAS_REAL=0
REAL_OFF_VPN=1
ZOMBIE_IP=""
if [ -n "$CF_PID" ]; then
  TARGETS=$(/usr/sbin/lsof -nP -a -p "$CF_PID" -iTCP -sTCP:ESTABLISHED -Fn 2>/dev/null \
    | /usr/bin/awk -F'->' '/^n/ && /->/ { split($2, a, ":"); print a[1] }')
  for ip in $TARGETS; do
    case "$ip" in
      198.18.*|198.19.*)
        iface=$(ip_iface "$ip")
        case "$iface" in
          utun*) ;;
          *) [ -z "$ZOMBIE_IP" ] && ZOMBIE_IP="$ip" ;;
        esac
        ;;
      *)
        HAS_REAL=1
        iface=$(ip_iface "$ip")
        case "$iface" in utun*) REAL_OFF_VPN=0 ;; esac
        ;;
    esac
  done
fi

# ---- 1. zombie fake-IP connection check --------------------------------
if [ -n "$ZOMBIE_IP" ] && [ "$HAS_REAL" -eq 0 ]; then
  ZIFACE=$(ip_iface "$ZOMBIE_IP")
  kick "$CUR_IFACE" "zombie fake-IP connection ${ZOMBIE_IP}:7844 (route now via ${ZIFACE:-none}, not utun)"
  exit 0
fi

# ---- 2. default-route interface changed (VPN on/off/switch) -------------
if [ "$CUR_IFACE" != "$PREV_IFACE" ]; then
  # Tunnel egress pinned to the physical interface (bypass routes installed):
  # the VPN switch does not touch cloudflared's sockets -> no restart needed.
  if [ -n "$CF_PID" ] && [ "$HAS_REAL" -eq 1 ] && [ "$REAL_OFF_VPN" -eq 1 ]; then
    printf '%s %s\n' "$CUR_IFACE" "$PREV_EPOCH" > "$STATE_FILE"
    log "default iface changed ${PREV_IFACE} -> ${CUR_IFACE}; tunnel targets stay on physical interfaces, no restart"
    exit 0
  fi
  sleep 1
  if [ "$(default_iface)" = "$CUR_IFACE" ]; then
    kick "$CUR_IFACE" "default route interface changed ${PREV_IFACE} -> ${CUR_IFACE}"
    exit 0
  fi
fi

# ---- 3. edge connection starvation (VPN node switch / stale fake-IPs) ----
if edge_starved; then
  kick "$CUR_IFACE" "edge connections lost with no new registration in 60s" 45
  exit 0
fi

# ---- 4. public health probe ------------------------------------------------
# A tunnel can look established while its path is black-holed. Only restart
# when the local origin is healthy but the public Cloudflare route fails, so
# an application outage is never misdiagnosed as a tunnel outage.
LOCAL_FAIL_FILE="${CLOUDFLARED_GUARD_LOCAL_FAIL_FILE:-$HOME/.cloudflared/guard-local-failures}"
if ! /usr/bin/curl -fsS --max-time 5 "$LOCAL_HEALTH_URL" >/dev/null 2>&1; then
  local_failures=$(/usr/bin/cat "$LOCAL_FAIL_FILE" 2>/dev/null || printf '0')
  case "$local_failures" in ''|*[!0-9]*) local_failures=0 ;; esac
  local_failures=$((local_failures + 1))
  printf '%s\n' "$local_failures" > "$LOCAL_FAIL_FILE"
  if [ "$local_failures" -eq 3 ]; then
    log "WARNING: local origin unhealthy 3 times; tunnel will not be restarted for an application outage"
  fi
  printf '0\n' > "$FAIL_FILE"
  exit 0
fi
previous_local=$(/usr/bin/cat "$LOCAL_FAIL_FILE" 2>/dev/null || printf '0')
case "$previous_local" in ''|*[!0-9]*) previous_local=0 ;; esac
if [ "$previous_local" -gt 0 ]; then log "local origin recovered"; fi
printf '0\n' > "$LOCAL_FAIL_FILE"
if /usr/bin/curl -fsS --max-time 8 "$PUBLIC_HEALTH_URL" >/dev/null 2>&1; then
  previous_failures=$(/usr/bin/cat "$FAIL_FILE" 2>/dev/null || printf '0')
  case "$previous_failures" in ''|*[!0-9]*) previous_failures=0 ;; esac
  if [ "$previous_failures" -gt 0 ]; then log "public health recovered"; fi
  printf '0\n' > "$FAIL_FILE"
  exit 0
fi
failures=$(/usr/bin/cat "$FAIL_FILE" 2>/dev/null || printf '0')
case "$failures" in ''|*[!0-9]*) failures=0 ;; esac
failures=$((failures + 1))
printf '%s\n' "$failures" > "$FAIL_FILE"
if [ "$failures" -ge 3 ]; then
  log "public health failed ${failures} times while local origin is healthy"
  kick "$CUR_IFACE" "public health failed ${failures} times while local origin is healthy" 90
  printf '0\n' > "$FAIL_FILE"
fi
exit 0
