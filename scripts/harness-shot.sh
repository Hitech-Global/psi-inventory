#!/usr/bin/env bash
# 截本地工装的图。
#
# ★ 用 Chrome 的命令行截图，不用 CDP ——
#   本机沙箱会掐断 WebSocket，而 --screenshot 走的是完全不同的通道。
# ★ 用 file:// 直读，不必起静态服务 ——
#   后台进程在命令结束时会被回收。
#
# 用法： bash scripts/harness-shot.sh <输出png> [--open] [--tall] [--width=N] [--height=N]
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HARNESS="$REPO/shopee-analytics/.harness"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

OUTPUT="${1:-$REPO/outputs/platform-conn.png}"
[ "${1:-}" = "--open" ] && OUTPUT="$REPO/outputs/platform-conn.png"
HASH=""
WIDTH=1400
HEIGHT=1080
for arg in "$@"; do
  case "$arg" in
    --open) HASH="${HASH}open" ;;
    --tall) HASH="${HASH}tall" ;;
    --width=*) WIDTH="${arg#*=}" ;;
    --height=*) HEIGHT="${arg#*=}" ;;
  esac
done
[ -n "$HASH" ] && HASH="#$HASH"

mkdir -p "$(dirname "$OUTPUT")"
rm -f "$OUTPUT"

"$CHROME" --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
  --allow-file-access-from-files \
  --window-size="$WIDTH,$HEIGHT" --virtual-time-budget=8000 \
  --screenshot="$OUTPUT" "file://$HARNESS/index.html$HASH" 2>/dev/null

if [ -s "$OUTPUT" ]; then
  echo "✅ $OUTPUT"
else
  echo "✗ 没截到图"
  exit 1
fi
