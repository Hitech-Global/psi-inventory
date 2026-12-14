#!/usr/bin/env python3
"""
通过 Desktop Commander Remote 在生产机上执行**一次性的 git 源引导**。

为什么需要这个脚本
  auto-deploy.ps1 现在支持两种取码方式：
    · git      —— 增量 fetch，只传变更的几 KB（实测 1–2 秒）
    · archive  —— 每次下载完整快照 4.66 MB（跨境 30–50 KB/s，约 160 秒）

  走 git 的前提是生产机的部署目录里有 .git。改造之前这个目录是
  归档展开的纯副本，没有 .git，所以要先引导一次。

引导会做三件事
  1. 把 deploy/bootstrap-git-source.ps1 送到生产机（改造后的版本还没上去过）
  2. 在部署目录里 git init + 加 origin remote
  3. fetch --depth=1 + checkout —— 顺便把生产机代码同步到远程最新提交

★ 引导期间会下载一份完整快照（十几 MB，跨境约 9 分钟），
  慢是一次性的：换来的���之后每次部署只传几 KB。

用法
  python3 scripts/dc-bootstrap-git.py                # 引导
  python3 scripts/dc-bootstrap-git.py --wait 1800    # 最多等 30 分钟
"""

import argparse
import base64
import importlib.util
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dc  # noqa: E402

DEFAULT_REPO_ROOT = r"D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027"
DEFAULT_BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
LOCAL_SCRIPT = os.path.join(
    os.path.dirname(SCRIPTS_DIR),
    "shopee-analytics", "deploy", "bootstrap-git-source.ps1",
)

# 复用 dc-push-files 的分块传输：整文件 base64 会撞上 Windows 命令行
# 8191 字符上限，必须一块一块传并校验长度与 SHA256。
_spec = importlib.util.spec_from_file_location(
    "dc_push_files", os.path.join(SCRIPTS_DIR, "dc-push-files.py")
)
_push_files = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_push_files)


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


def push_script(device_id, repo_root):
    """把引导脚本和它的 DNS 依赖送到生产机（分块 base64 传输，带长度与 SHA256 校验）。"""
    # ★ github-dns.ps1 必须一起传。
    #   引导脚本要靠它把 github.com 解析到可达的地址 ——
    #   生产机的系统 DNS 给的地址根本连不上。
    files = [
        "shopee-analytics/deploy/bootstrap-git-source.ps1",
        "shopee-analytics/deploy/github-dns.ps1",
    ]
    for relative in files:
        print("[上传] %s -> %s" % (relative, repo_root), file=sys.stderr)
        _push_files.push_file(device_id, repo_root, relative)


def main():
    parser = argparse.ArgumentParser(description="在生产机上引导 git 增量取码")
    parser.add_argument("--wait", type=int, default=1800, help="最多等待秒数（默认 1800）")
    parser.add_argument("--repo-root", default=DEFAULT_REPO_ROOT, help="生产机上的仓库根目录")
    parser.add_argument("--branch", default=DEFAULT_BRANCH, help="目标分支")
    parser.add_argument("--skip-upload", action="store_true", help="跳过上传，直接在生产机上执行")
    args = parser.parse_args()

    device_id, device_name = pick_target_device()
    print("[目标设备] %s (%s)" % (device_name, device_id), file=sys.stderr)

    if not args.skip_upload:
        push_script(device_id, args.repo_root)

    script = args.repo_root + r"\shopee-analytics\deploy\bootstrap-git-source.ps1"
    command = (
        "powershell -NoProfile -ExecutionPolicy Bypass -File \"%s\" "
        "-Branch \"%s\" -RepoRoot \"%s\"" % (script, args.branch, args.repo_root)
    )
    print("[执行] %s" % command, file=sys.stderr)
    print("[等待] 最多 %d 秒（首次引导要下载完整快照）" % args.wait, file=sys.stderr)
    dc.run_command(command, device=device_id, shell="powershell", wait_seconds=args.wait)


if __name__ == "__main__":
    main()
