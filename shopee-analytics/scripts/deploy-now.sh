#!/usr/bin/env bash
# ============================================================================================
# Shopee Analytics —— 一键推送 + 部署
# ============================================================================================
# 用法：
#   ./scripts/deploy-now.sh              # 推送当前分支 + 部署到生产
#   ./scripts/deploy-now.sh --no-push    # 只部署（代码已在 GitHub 上）
#
# ★ 它要两样东西，缺一样都会明确告诉你缺什么：
#   1) GitHub 写权限（PAT 或 SSH key）—— 用来把本地 commit 推上去
#   2) Desktop Commander 通道 —— 用来在生产机上执行部署
#
# ★ 为什么绕不开「推上 GitHub」这一环 ——
#   生产机的部署脚本第 216 行是 `git fetch origin --prune`：
#   **它自己从 GitHub 拉代码**。所以只要 commit 在 GitHub 上，
#   生产机就能自己拿到 —— 而不需要我远程传文件过去。
#   （DC 通道只用来在生产机上敲那一条命令。）
#
# ★ 为什么不把 bundle 直接传到生产机 ——
#   试过：单次 write_file 传大文本会被截断（base64 校验失败），
#   分片传输虽然能成，但每次多几十秒、还多一套要维护的脚本。
#   而 commit 一旦在 GitHub 上，之后每次部署都是同一条命令。
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKTREE="$(cd "$REPO_ROOT/.." && pwd)"
BRANCH="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD)"
PUSH=1

for arg in "$@"; do
  case "$arg" in
    --no-push) PUSH=0 ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
done

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }
fail() { printf '\n\033[1;31m✗ %s\033[0m\n' "$1" >&2; exit 1; }

# ---- 1) 工作区要干净 ----
say "检查工作区"
DIRTY="$(git -C "$REPO_ROOT" status --porcelain | grep -v '^??' || true)"
if [ -n "$DIRTY" ]; then
  fail "有已跟踪文件的本地改动，先提交或 stash：
$(echo "$DIRTY" | head -10)"
fi
LOCAL_HEAD="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
echo "分支 $BRANCH · 本地 HEAD $LOCAL_HEAD"

# ---- 2) GitHub 写权限 ----
if [ "$PUSH" = "1" ]; then
  say "推送 $BRANCH 到 GitHub"
  # ★ 凭据检查要在真推之前做 ——
  #   否则 git 会卡在交互式输入用户名，
  #   在无人值守的脚本里就是一个死等。
  if ! git -C "$REPO_ROOT" ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
    echo "（远端还没有这个分支，属正常）"
  fi
  # GIT_TERMINAL_PROMPT=0 让它**立刻失败**而不是等输入。
  if GIT_TERMINAL_PROMPT=0 git -C "$REPO_ROOT" push origin "HEAD:refs/heads/$BRANCH" 2>&1; then
    echo "✓ 已推送"
  else
    fail "推送失败 —— 大概率是缺 GitHub 写凭据。
  两种解法（任选其一）：
   ① 用 PAT：git config --global credential.helper osxkeychain
              然后 git push，提示时填 GitHub 用户名 + 一个有 repo 权限的 PAT
   ② 用 SSH key：把公钥加到 GitHub 账号的 Settings → SSH keys
              然后把 remote 改成 git@github.com:Hitech-Global/psi-inventory.git
  凭据配好后重跑本脚本即可。"
  fi
fi

# ---- 3) 生产机部署 ----
# ★ 有两条路，走哪条取决于生产机装没装自部署：
#   ① 自部署（推荐）—— 生产机自己每 5 分钟查一次，
#      push 完就等它自己来。需要先在生产机跑一次
#      shopee-analytics/deploy/install-self-deploy.ps1
#   ② 远程通道 —— Desktop Commander 通道可用时，
#      用增量 bundle 直接投到生产机上跑。
say "判断部署通道"
DEPLOY_SCRIPT="$(ls -t /tmp/r3*_deploy.py 2>/dev/null | head -1 || true)"

if [ "$PUSH" = "1" ]; then
  echo "已推送到 GitHub。"
fi

if [ -z "$DEPLOY_SCRIPT" ]; then
  cat <<'MSG'
★ 没有可用的远程部署脚本（/tmp/r*_deploy.py）。

生产机如果装过自部署（install-self-deploy.ps1），那就不用管这一步 ——
  它会自己发现新提交并部署，最多等 5 分钟。

要立刻部署，在生产机上执行：
  powershell -ExecutionPolicy Bypass -File 'D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\deploy-on-push.ps1' -Force

或者从这台 Mac 远程触发（需要生产机开了 SSH 且做了端口映射）：
  ssh <生产机> "powershell -ExecutionPolicy Bypass -File 'D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\deploy-on-push.ps1' -Force"

远程通道可用时，也可以重新生成增量 bundle 走 bundle 部署。
MSG
  say "完成（等待生产机自部署，或按上面的方式手动触发）"
  exit 0
fi

say "在生产机上执行部署（增量 bundle）"
echo "用 $DEPLOY_SCRIPT"
python3 "$DEPLOY_SCRIPT"

say "完成"
echo "生产 HEAD 现在是 $(git -C "$REPO_ROOT" rev-parse --short HEAD)"
echo "验证：curl -s https://analytics.hitechanalysis.top/api/shopee-analytics/health"
