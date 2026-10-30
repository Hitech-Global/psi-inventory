#!/bin/bash
# 进销存系统 - 本地启动脚本（在 Mac 终端运行，常驻不受 WorkBuddy 沙箱影响）
set -e
cd "$(dirname "$0")"

# 优先用 WorkBuddy 托管的 node（与已编译的 better-sqlite3 ABI 匹配）；不存在则回退系统 node。
# 托管 node 的安装路径带机器/版本后缀，不能写死绝对路径 —— 用 glob 在 $HOME 下发现，
# 并校验主版本号与 .node-version 一致（node 22 = ABI 127，对应本仓库预编译的 better-sqlite3）。
NODE=""
for candidate in "$HOME"/.workbuddy/binaries/node/versions/*/bin/node; do
  if [ -x "$candidate" ] && [ "$("$candidate" -p 'process.versions.node.split(".")[0]')" = "22" ]; then
    NODE="$candidate"
    break
  fi
done
[ -n "$NODE" ] || NODE=node

PORT=3001 "$NODE" server.js
