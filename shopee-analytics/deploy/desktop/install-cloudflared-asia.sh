#!/bin/bash
# 在**亚洲中转机**上装第二个 cloudflared connector（同一个 tunnel ID）。
#
# ★ 它解决什么
#   生产机在深圳电信，出口到 Cloudflare 隧道端点的 IPv4 池 BGP 绕美国，
#   于是隧道只连到美西边缘（LAX/SJC）。落到东京（NRT）边缘的中国用户
#   碰到的是那个边缘到这个 tunnel 的坏路由 ⇒ 502。
#   实测：**香港（HKG）边缘的路由是好的**（这台机打站点 → cf-ray ...-HKG → 302）。
#   所以只要这台机器也跑一个 connector，隧道在亚洲边缘就有了直连。
#
# ★ 为什么源站指向 127.0.0.1:13090 / 13091
#   生产机的源站只绑 127.0.0.1（3090 应用、3091 飞书 OAuth），公网不通。
#   生产机主动 SSH 过来建立反向隧道（ssh -R），把这两个端口送到本机。
#   ★ 两个都要：config.yml 里有 analytics 与 auth 两个 hostname，少一个那个域名就 502。
#
# ★ 幂等：可以重复执行。
set -euo pipefail

TUNNEL_ID="05c600cd-10cf-4503-9488-1f0dba062df1"
CRED_DIR="/root/.cloudflared"
SERVICE_NAME="cloudflared-asia"

echo "==> 1/5 安装 cloudflared"
if command -v cloudflared >/dev/null 2>&1; then
  echo "    已存在：$(cloudflared --version 2>&1 | head -1)"
else
  # ★ 直接下官方二进制，不走 apt 源 ——
  #   pkg.cloudflare.com 的 GPG 路径这两年变过（cloudflared-anywhere.gpg 已经 404），
  #   装二进制一次到位，也不用管发行版。
  ARCH="$(uname -m)"
  case "$ARCH" in
    x86_64)  BIN="cloudflared-linux-amd64" ;;
    aarch64) BIN="cloudflared-linux-arm64" ;;
    *) echo "    ✗ 不支持的架构: $ARCH" >&2; exit 1 ;;
  esac
  echo "    下载 $BIN"
  curl -fsSL -o /usr/local/bin/cloudflared \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/$BIN"
  chmod +x /usr/local/bin/cloudflared
  echo "    已安装：$(/usr/local/bin/cloudflared --version 2>&1 | head -1)"
fi

echo "==> 2/5 放置凭证与配置"
install -d -m 0700 "$CRED_DIR"
for f in "$CRED_DIR/$TUNNEL_ID.json" "$CRED_DIR/config.yml"; do
  if [ ! -f "$f" ]; then echo "    ✗ 缺少 $f —— 先把凭证传上来" >&2; exit 1; fi
done
chmod 644 "$CRED_DIR/$TUNNEL_ID.json"
chmod 644 "$CRED_DIR/config.yml"

echo "==> 3/5 确认反向隧道的端口在监听（生产机的 ssh -R）"
for p in 13090 13091; do
  if ss -ltn 2>/dev/null | grep -q ":${p} "; then
    echo "    ✓ ${p} 在监听"
  else
    echo "    ! ${p} 还没监听 —— 先在生产机上起 ssh -R 隧道，否则请求会 502"
  fi
done

echo "==> 4/5 注册 systemd 服务"
cat > /etc/systemd/system/${SERVICE_NAME}.service <<EOF
[Unit]
Description=cloudflared tunnel (asia edge connector)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/cloudflared --no-autoupdate --config ${CRED_DIR}/config.yml tunnel run
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable ${SERVICE_NAME} >/dev/null 2>&1 || true
systemctl restart ${SERVICE_NAME}

echo "==> 5/5 等待注册"
ok=0
for i in $(seq 1 30); do
  sleep 4
  if journalctl -u ${SERVICE_NAME} --no-pager -n 300 2>/dev/null | grep -q "Registered tunnel connection"; then
    ok=1
    break
  fi
done

echo
echo "=== 服务状态 ==="
systemctl --no-pager --full status ${SERVICE_NAME} 2>&1 | head -10 || true
echo
echo "=== 注册到的边缘 ==="
journalctl -u ${SERVICE_NAME} --no-pager -n 400 2>/dev/null \
  | grep -E "location=|Registered tunnel connection" | tail -14 || true

if [ "$ok" = "1" ]; then
  echo
  echo "✓ 已注册。上面 EDGE 列里出现 1xhkg* / 1xnrt* 就是落亚洲了。"
else
  echo
  echo "✗ 120 秒内没看到注册 —— 用 journalctl -u ${SERVICE_NAME} 看具体报错。"
fi
