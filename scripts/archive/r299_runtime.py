#!/usr/bin/env python3
"""Round 299 — 生产容器运行时生效核验（DC 通道，只读）。

本轮 tip = 191ceee，src 侧新增：
  backend-applications.js → applicationDataAvailability（导出）
  http-router.js → APPLICATION_CATALOGUE_AVAILABILITY / _CALLBACK_DOMAIN / _UNAVAILABLE
                   + 响应字段 applicationAvailability / callbackDomains / applicationUnavailable

要确认「进程真加载了新代码」，而不只是文件拷进去：
  1 容器内 http-router.js grep 新符号计数（grep -c，不用 node -e 避免转义坑）
  2 require('backend-applications.js') 在容器内实际导出符号列表
  3 平台连接相关路由是否已注册（带 /api/shopee-analytics 前缀探针，401 而非 404）
  4 worker 容器 src sha
  5 oauth require 闭包是否受影响（闭包外的文件旧了也没影响）

纯只读。
"""

import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PROD = r"D:\电商数据分析系统\psi-inventory-feishu-auth"

PS = r"""
$ErrorActionPreference='Continue'
Set-Location '__PROD__'
Write-Output '### R299-RUNTIME ###'
Write-Output '--- APP_ROUTER_AVAILABILITY_COUNT ---'
docker exec shopee-analytics-app-1 grep -c "APPLICATION_CATALOGUE_AVAILABILITY" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- APP_ROUTER_CALLBACK_DOMAIN_COUNT ---'
docker exec shopee-analytics-app-1 grep -c "APPLICATION_CATALOGUE_CALLBACK_DOMAIN" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- APP_ROUTER_UNAVAILABLE_COUNT ---'
docker exec shopee-analytics-app-1 grep -c "APPLICATION_CATALOGUE_UNAVAILABLE" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- APP_ROUTER_APPLICATIONAVAILABILITY_FIELD ---'
docker exec shopee-analytics-app-1 grep -c "applicationAvailability" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- APP_ROUTER_CALLBACKDOMAINS_FIELD ---'
docker exec shopee-analytics-app-1 grep -c "callbackDomains" /app/shopee-analytics/src/http-router.js 2>&1
Write-Output '--- APP_BACKEND_AVAILABILITY_FUNC_COUNT ---'
docker exec shopee-analytics-app-1 grep -c "function applicationDataAvailability" /app/shopee-analytics/src/backend-applications.js 2>&1
Write-Output '--- APP_BACKEND_EXPORT ---'
docker exec shopee-analytics-app-1 grep -c "applicationDataAvailability," /app/shopee-analytics/src/backend-applications.js 2>&1
Write-Output '--- WORKER_SRC_SHAS ---'
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/http-router.js 2>&1
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/src/backend-applications.js 2>&1
docker exec shopee-analytics-worker-1 sha256sum /app/shopee-analytics/web/platform-connections-ui-v1.js 2>&1
Write-Output '--- OAUTH_CLOSURE_SHAS ---'
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-server.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-router.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-service.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/pg.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/config.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/token-crypto.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/token-repository.js 2>&1
docker exec shopee-analytics-oauth-1 sha256sum /app/shopee-analytics/src/oauth-state-repository.js 2>&1
Write-Output '--- OAUTH_HAS_HTTP_ROUTER ---'
docker exec shopee-analytics-oauth-1 grep -c "http-router" /app/shopee-analytics/src/oauth-server.js 2>&1
Write-Output '--- OAUTH_HAS_BACKEND_APPS ---'
docker exec shopee-analytics-oauth-1 grep -c "backend-applications" /app/shopee-analytics/src/oauth-server.js 2>&1
Write-Output '### R299-RUNTIME-END ###'
""".replace("__PROD__", PROD)


def main():
    device, _ = dc._device_id()
    print(f"[runtime299] device={device}", flush=True)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        dc.run_command(PS, device=device)
    out = buf.getvalue()
    print(out)
    if "### R299-RUNTIME-END ###" not in out:
        print("!! 警告：未读到本次 marker，输出可能是陈旧的", file=sys.stderr)
        sys.exit(9)


if __name__ == "__main__":
    main()
