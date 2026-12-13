#!/usr/bin/env python3
"""
通过 Desktop Commander Remote 在生产机上触发部署。

为什么走 DC 而不是直接跑部署脚本
  auto-deploy.ps1 自己就负责「解析目标提交 → 下载不可变归档 → 同步 → 重建 → 验证」，
  而且全程持有 runtime/auto-deploy.lock 文件锁。DC 只是**触发者**，
  这样生产机上的那把锁仍然有效 —— 万一生产机自己的定时任务同时在跑，
  它会看到锁被占用而跳过本轮，不会两套流程互相踩。

用法
  python3 scripts/dc-deploy.py                # 部署最新提交
  python3 scripts/dc-deploy.py --force        # 强制重新部署（即使 commit 没变）
  python3 scripts/dc-deploy.py --wait 2400    # 最多等 40 分钟（默认 30 分钟）
  python3 scripts/dc-deploy.py --source-mode git   # 强制走 git 增量取码

依赖
  · 生产机上的 DC device 在线（登录自启项：HKCU\\...\\Run\\DesktopCommanderRemote）
  · Mac 侧凭据：~/.desktop-commander-device/device.json（device 进程会自己续期写回）
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dc  # noqa: E402

# 生产机上的仓库路径。
#
# ★ 这是一个 **git 工作树**：生产机上已经跑过一次 bootstrap-git-source.ps1，
#   目录里有 .git，所以 auto-deploy 可以增量取码（只 fetch 变更的几 KB），
#   不必每次从 codeload 下载整个 4.66 MB 快照（跨境约 160 秒）。
#   没引导过的话 auto-deploy 会自动退回归档路径，不会中断部署。
DEFAULT_REPO_ROOT = r"D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027"
DEFAULT_BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"


def pick_target_device():
    """
    选出生产机那台设备。

    dc._device_id() 是「在线优先」的：先按候选名字命中且在线的，
    再按名字命中（离线会警告），最后兜底到唯一一台在线的非本机设备。
    设备列表里同时存在旧的离线同名设备，所以这个顺序不能省。
    """
    text, devices, online = dc._devices()
    wanted = {c.lower() for c in dc.DEVICE_NAME_CANDIDATES}
    for name, dev_id in devices.items():
        if dev_id and online.get(name) and name.lower() in wanted:
            return dev_id, name
    # 名字没命中就找唯一一台在线且不是本机的
    others = [n for n in devices if online.get(n) and "macbook" not in n.lower()]
    if len(others) == 1:
        return devices[others[0]], others[0]
    raise SystemExit(
        "找不到在线的生产机设备。\n当前设备列表：\n%s\n"
        "请确认生产机上的 DC device 在跑（登录自启项 DesktopCommanderRemote）。" % text
    )


def main():
    parser = argparse.ArgumentParser(description="通过 DC Remote 在生产机上触发部署")
    parser.add_argument("--force", action="store_true", help="强制重新部署，即使提交没变")
    parser.add_argument("--wait", type=int, default=1800, help="最多等待秒数（默认 1800）")
    parser.add_argument("--repo-root", default=DEFAULT_REPO_ROOT, help="生产机上的仓库根目录")
    parser.add_argument("--branch", default=DEFAULT_BRANCH, help="目标分支")
    parser.add_argument(
        "--source-mode",
        choices=("auto", "git", "archive"),
        default="auto",
        help="取码方式：auto=有 .git 就增量、没有就归档（默认）；git=强制增量；archive=强制归档",
    )
    args = parser.parse_args()

    device_id, device_name = pick_target_device()
    print("[目标设备] %s (%s)" % (device_name, device_id), file=sys.stderr)

    script = args.repo_root + r"\shopee-analytics\deploy\auto-deploy.ps1"
    # ★ DC_DEPLOY_TRIGGER 是放行标记。
    #   auto-deploy.ps1 现在只接受带这个环境变量的调用（见该脚本里的说明）：
    #   除 DC 之外还有一个外部触发源在每 5 分钟发起部署，它不在本机的任何
    #   计划任务里，定位不到来源，只能在脚本层面设闸挡住。
    #
    #   用环境变量而不是参数：参数会让还没升级的旧脚本报「找不到参数」
    #   而整个部署失败；环境变量对旧脚本透明，升级期间两版可以并存。
    command = (
        "$env:DC_DEPLOY_TRIGGER='DesktopCommander'; "
        "powershell -NoProfile -ExecutionPolicy Bypass -File \"%s\" "
        "-Branch \"%s\" -RepoRoot \"%s\" -SourceMode \"%s\""
        % (script, args.branch, args.repo_root, args.source_mode)
    )
    if args.force:
        command += " -Force"

    print("[执行] %s" % command, file=sys.stderr)
    print("[等待] 最多 %d 秒（部署含备份、构建镜像、应用 schema、验证）" % args.wait, file=sys.stderr)

    dc.run_command(command, device=device_id, shell="powershell", wait_seconds=args.wait)


if __name__ == "__main__":
    main()
