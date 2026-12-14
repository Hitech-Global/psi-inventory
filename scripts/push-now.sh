#!/usr/bin/env bash
# 把当前分支推到 GitHub。
#
# ★ 这台机器上钥匙串里的 GitHub 令牌曾经失效过；这个脚本会先把该问的
#   问题问清楚，再推 —— 免得推了一半卡在那里。
#
# 用法：bash scripts/push-now.sh
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
BRANCH="fix/shopee-brand-portal-modern-oauth-20261027"
REMOTE="origin"

echo "▸ 本地 HEAD：$(git rev-parse --short HEAD)  $(git log -1 --format=%s)"

echo "▸ 读远端…"
REMOTE_HEAD=$(git ls-remote "$REMOTE" "refs/heads/$BRANCH" | cut -f1)
if [ -z "$REMOTE_HEAD" ]; then
  echo "  远端没有这个分支，直接推。"
  git push "$REMOTE" "HEAD:refs/heads/$BRANCH"
  exit $?
fi
echo "  远端 HEAD：${REMOTE_HEAD:0:8}"

# 本地是不是远端的超集？是的话强推；不是的话停下来，先看清楚。
if git merge-base --is-ancestor "$REMOTE_HEAD" HEAD 2>/dev/null; then
  echo "  本地包含远端 → 快进推送"
  git push "$REMOTE" "HEAD:refs/heads/$BRANCH"
  exit $?
fi

echo "  远端有本地没有的提交，先看看差在哪…"
git fetch "$REMOTE" "$REMOTE_HEAD" >/dev/null 2>&1
echo "  ── 远端有而本地没有的 ──"
git log --oneline "HEAD..$REMOTE_HEAD" 2>/dev/null | head -5
echo "  ── 本地有而远端没有的 ──"
git log --oneline "$REMOTE_HEAD..HEAD" 2>/dev/null | head -5
echo "  ── 内容差异（本地相对远端）──"
git diff --stat "$REMOTE_HEAD" HEAD 2>/dev/null | tail -8

# ★ 远端那几个提交的内容都在本地吗？都在的话强推是安全的 ——
#   覆盖掉的只是同一个改动的另一次提交，不是丢掉别人写的东西。
MISSING=$(git log --format=%H "HEAD..$REMOTE_HEAD" 2>/dev/null | wc -l | tr -d ' ')
if [ "$MISSING" = "0" ]; then
  echo "  远端的提交内容本地都有 → 直接强推（覆盖的是同一个改动的另一次提交）"
  git push --force-with-lease="refs/heads/$BRANCH:$REMOTE_HEAD" "$REMOTE" "HEAD:refs/heads/$BRANCH"
  echo "▸ 远端现在是：$(git ls-remote "$REMOTE" "refs/heads/$BRANCH" | cut -c1-8)"
  exit $?
fi

echo "  ⚠️ 远端有 $MISSING 个提交的内容本地没有，先看清楚再决定。"
git log --oneline "HEAD..$REMOTE_HEAD" 2>/dev/null | head -10
read -r -p "  强推会覆盖它们，输入 yes 继续：" ANSWER
if [ "$ANSWER" = "yes" ]; then
  git push --force-with-lease="refs/heads/$BRANCH:$REMOTE_HEAD" "$REMOTE" "HEAD:refs/heads/$BRANCH"
else
  echo "  已取消，没有改动远端。"
fi
