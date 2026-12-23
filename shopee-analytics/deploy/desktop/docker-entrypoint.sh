#!/bin/sh
# 容器启动入口：按环境变量生成前端高德 Key 运行时文件，再启动服务。
# Key / 安全密钥只放 runtime/.env，不提交仓库、不打进镜像。
set -e

cd /app

node -e '
const fs = require("fs");
const key = process.env.AMAP_WEB_KEY || "";
const securityCode = process.env.AMAP_WEB_SECURITY_CODE || "";
const target = "shopee-analytics/web/amap-key-runtime.js";
const body = "/* 由容器启动入口按环境变量生成，请勿手动编辑。 */\n"
  + "window.__AMAP_KEY__ = " + JSON.stringify(key) + ";\n"
  + "window.__AMAP_SECURITY_CODE__ = " + JSON.stringify(securityCode) + ";\n";
fs.writeFileSync(target, body, "utf8");
'

exec "$@"
