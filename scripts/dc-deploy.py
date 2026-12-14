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
import re
import sys
import time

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


def read_deployment_state(device_id, repo_root):
    """
    从生产机读部署状态。

    ★ 只取日志的**尾部**几行：auto-deploy.log 很大，
      而 DC 的 read_file 会截断大文件（实测 157 KB 只读回 29 KB），
      直接读整个文件会拿不到最后那几行 —— 那几行恰恰是结论。
    """
    runtime = repo_root + r"\shopee-analytics\deploy\desktop\runtime"
    ps = (
        "$last = (Get-Content '%s\\.last-deployed-commit' -Raw -ErrorAction SilentlyContinue);" % runtime
        + " Write-Output ('DEPLOYED=' + ([string]$last).Trim());"
        + " Get-Content '%s\\auto-deploy.log' -Encoding UTF8 -Tail 8 -ErrorAction SilentlyContinue"
        " | ForEach-Object { Write-Output ('LOG: ' + [string]$_) }" % runtime
    )
    try:
        out = dc.run_command(ps, device=device_id, shell="powershell", wait_seconds=90)
    except Exception:
        return None
    if not out:
        return None
    deployed = None
    lines = []
    for line in out.splitlines():
        if line.startswith("DEPLOYED="):
            deployed = line.split("=", 1)[1].strip()
        elif line.startswith("LOG:"):
            lines.append(line[4:].strip())
    return {"deployed": deployed, "lines": lines}


def wait_for_deployment(device_id, repo_root, wait_seconds):
    """
    DC 断了之后，去生产机把部署的结果问出来。

    ★ 为什么要有这个
    #   auto-deploy.ps1 是被 DC **后台启动**的（start_process）——
    #   DC 的连接断掉，只断了我们这边的等待，
    #   生产机上的部署照样在跑、照样会跑完。
    #   实测过两次：连接断在 09:41，部署 09:42 就 verified 了。
    #   没有这一步的话，一次网络抖动就会让部署看起来失败，
    #   而其实它早就成功了 —— 还可能因此重复部署一遍。
    """
    deadline = time.time() + max(60, wait_seconds)
    while time.time() < deadline:
        state = read_deployment_state(device_id, repo_root)
        if state:
            lines = state["lines"]
            # ★ 只看**本轮**：日志尾部可能混着上一轮的记录。
            #   上一轮 verified 过了、这一轮又 failed 了 —— 那样就会误判成成功。
            starts = [i for i, line in enumerate(lines) if "Deployment started" in line]
            current = lines[starts[-1]:] if starts else lines
            joined = "\n".join(current)
            # ★ 顺序有讲究：
            #   failed 要排在 verified 前面 —— 本轮的失败不能被上一轮的成功盖住。
            if "Deployment failed" in joined:
                return "DEPLOY_FAILED\n" + joined
            if "deferred" in joined:
                # worker 忙，部署没做，但也不是失败 —— 下一轮会自动补。
                return "DEPLOY_DEFERRED\n" + joined
            if "Deployment verified and committed" in joined:
                return "DEPLOY_OK\n" + joined + "\nDEPLOYED=" + str(state["deployed"])
            # ★ 已经是最新版本时会直接跳过，不写 verified —— 那也是成功。
            if "Already deployed" in joined:
                return "DEPLOY_OK\n" + joined + "\nDEPLOYED=" + str(state["deployed"])
        time.sleep(15)
    return "DEPLOY_UNKNOWN"


def main():
    parser = argparse.ArgumentParser(description="通过 DC Remote 在生产机上触发部署")
    parser.add_argument("--force", action="store_true", help="强制重新部署，即使提交没变")
    parser.add_argument("--wait", type=int, default=1800, help="最多等待秒数（默认 1800）")
    parser.add_argument("--repo-root", default=DEFAULT_REPO_ROOT, help="生产机上的仓库根目录")
    parser.add_argument("--branch", default=DEFAULT_BRANCH, help="目标分支")
    parser.add_argument(
        "--source-mode",
        choices=("auto", "git", "archive"),
        default="archive",
        help="取码方式：archive=下载 GitHub 归档（默认，与生产机计划任务一致）；"
             "git=用本机 git 工作树增量取码；auto=有 .git 就增量、没有就归档",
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

    try:
        dc.run_command(command, device=device_id, shell="powershell", wait_seconds=args.wait)
    except Exception as error:
        # ★ 连接断了 —— 但部署**多半还在生产机上跑着**。
        #   别把一次网络抖动当成部署失败，那会让人以为要重做一遍，
        #   而它其实早就跑完了。改成去生产机把结果问出来。
        print("\n[连接中断] %s" % error, file=sys.stderr)
        print("[提示] 部署多半仍在生产机上继续。去问它结果。", file=sys.stderr)
        state = wait_for_deployment(device_id, args.repo_root, args.wait)
        print(state)
        if state.startswith("DEPLOY_OK"):
            print("[结果] 部署成功。", file=sys.stderr)
            return
        if state.startswith("DEPLOY_FAILED"):
            print("[结果] 部署失败 —— 上面是生产机日志的结论。", file=sys.stderr)
            sys.exit(1)
        if state.startswith("DEPLOY_DEFERRED"):
            print("[结果] 部署被延后（worker 正忙），没有重启服务。下一轮会自动补。", file=sys.stderr)
            sys.exit(3)
        print("[结果] 没问出结果。去生产机看 runtime\\auto-deploy.log 的尾部。", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
