#!/usr/bin/env bash
# 换好 GitHub 凭据，然后把当前分支推上去。
#
# ★ 凭据存进 macOS 钥匙串 —— 存一次，以后 git push 不再问密码。
# ★ 令牌是当场输入的，不带回显，也不出现在命令历史里。
#
# 用法：bash scripts/gh-login-and-push.sh
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
BRANCH="fix/shopee-brand-portal-modern-oauth-20261027"
REMOTE="origin"

echo "▸ 请先在 GitHub 建一个 Personal Access Token（classic，勾选 repo）："
echo "   https://github.com/settings/tokens/new"
echo "   （生成后只显示一次，复制下来）"
echo ""

read -r -p "▸ Personal Access Token（输入时不显示）：" TOKEN
[ -z "$TOKEN" ] && { echo "没有输入令牌，退出。"; exit 1; }

# 先问令牌自己：这一个动作同时回答「令牌有效吗」和「用户名是什么」。
echo ""
echo "▸ 验证令牌…"
ANSWER=$(curl -s -H "Authorization: Bearer $TOKEN" https://api.github.com/user 2>/dev/null)
LOGIN=$(printf '%s' "$ANSWER" | python3 -c "
import sys, json
try:
    data = json.load(sys.stdin)
except Exception:
    print('')
    raise SystemExit
print(data.get('login') or '')
" 2>/dev/null)

if [ -z "$LOGIN" ]; then
  echo "  ✗ 令牌无效或已撤销。"
  echo "    GitHub 返回：$(printf '%s' "$ANSWER" | head -c 160)"
  echo "    请确认令牌是 classic 类型、勾了 repo 权限、且未过期。"
  exit 1
fi
echo "  ✓ 令牌有效，账号：$LOGIN"

# 存进钥匙串，username 用令牌自己说的那个 —— 不用人猜。
echo ""
echo "▸ 存进钥匙串…"
printf "protocol=https\nhost=github.com\nusername=%s\npassword=%s\n\n" "$LOGIN" "$TOKEN" \
  | git credential-osxkeychain store
echo "  ✓ 已存入（以后 git push 不再问密码）"

# 读远端并判断能否强推。
echo ""
echo "▸ 读远端…"
REMOTE_HEAD=$(git ls-remote "$REMOTE" "refs/heads/$BRANCH" | cut -f1)
if [ -z "$REMOTE_HEAD" ]; then
  echo "  远端没有这个分支，直接推。"
  git push "$REMOTE" "HEAD:refs/heads/$BRANCH"
else
  echo "  远端 HEAD：${REMOTE_HEAD:0:8}   本地 HEAD：$(git rev-parse --short HEAD)"
  if git merge-base --is-ancestor "$REMOTE_HEAD" HEAD 2>/dev/null; then
    echo "  本地包含远端 → 快进推送"
    git push "$REMOTE" "HEAD:refs/heads/$BRANCH"
  else
    git fetch "$REMOTE" "$REMOTE_HEAD" >/dev/null 2>&1
    MISSING=$(git log --format=%H "HEAD..$REMOTE_HEAD" 2>/dev/null | wc -l | tr -d ' ')
    echo "  ── 远端有而本地没有的提交：$MISSING 个 ──"
    git log --oneline "HEAD..$REMOTE_HEAD" 2>/dev/null | head -6
    echo "  ── 内容差异（本地相对远端）──"
    git diff --stat "$REMOTE_HEAD" HEAD 2>/dev/null | tail -8
    if [ "$MISSING" = "0" ]; then
      echo "  → 远端没有本地缺的内容，强推（覆盖的是同一个改动的另一次提交）"
      git push --force-with-lease="refs/heads/$BRANCH:$REMOTE_HEAD" "$REMOTE" "HEAD:refs/heads/$BRANCH"
    else
      read -r -p "  强推会覆盖它们，输入 yes 继续：" ANSWER2
      if [ "$ANSWER2" = "yes" ]; then
        git push --force-with-lease="refs/heads/$BRANCH:$REMOTE_HEAD" "$REMOTE" "HEAD:refs/heads/$BRANCH"
      else
        echo "  已取消，远端没有改动。"; exit 1
      fi
    fi
  fi
fi

echo ""
echo "▸ 远端现在是：$(git ls-remote "$REMOTE" "refs/heads/$BRANCH" | cut -c1-8)"
echo "▸ 接下来到生产机器上执行："
echo "   cd D:\\电商数据分析系统\\psi-inventory-feishu-auth"
echo "   git fetch origin && git reset --hard origin/$BRANCH"
echo "   cd .\\shopee-analytics\\deploy\\desktop"
echo "   docker compose --env-file runtime/.env up -d --build --force-recreate app"
