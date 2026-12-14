#!/usr/bin/env python3
"""
把这次改动部署到生产。

设备之前命令通道卡死（挂死的 git fetch 占着执行槽），
用 shutdown 重启了 agent —— 现在设备回来了。

★ 走 git bundle 而不是 git fetch ——
   设备访问 GitHub 不稳（那次挂死就是这么来的），
   而 bundle 走内网，稳。

用法：
   python3 scripts/deploy-now.py
"""

import base64
import importlib.util
import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

BUNDLE = "/tmp/deploy-inc.bundle"
REMOTE_BUNDLE = r"D:\电商数据分析系统\psi-inventory-feishu-auth\deploy.bundle"
REPO_ON_DEVICE = r"D:\电商数据分析系统\psi-inventory-feishu-auth"
DEPLOY_DIR = r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop"
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
EXPECTED = "df35ae92"


def run(command, timeout_ms=240000):
    print(f"\n$ {command[:110]}", flush=True)
    return dc.run_command(command, timeout_ms=timeout_ms)


def wait_for_device(attempts=40):
    print("等设备回来…", flush=True)
    for attempt in range(1, attempts + 1):
        try:
            result = dc.run_command("cmd /c echo DEVICE_ALIVE", timeout_ms=30000)
            if "DEVICE_ALIVE" in str(result):
                print(f"第 {attempt} 次：设备活了", flush=True)
                return True
        except Exception:
            pass
        print(f"第 {attempt} 次：还没活", flush=True)
        time.sleep(20)
    return False


def send_bundle():
    """把 bundle 传过去 —— 分块写，不一次塞太多。"""
    data = open(BUNDLE, "rb").read()
    encoded = base64.b64encode(data).decode("ascii")
    chunk_size = 700000
    chunks = [encoded[i:i + chunk_size] for i in range(0, len(encoded), chunk_size)]
    print(f"bundle {len(data)} 字节 → {len(chunks)} 块", flush=True)
    for index, chunk in enumerate(chunks):
        if index == 0:
            script = (
                "$ErrorActionPreference='Stop'\n"
                f"$b64='{chunk}'\n"
                "$bytes=[Convert]::FromBase64String($b64)\n"
                f"[IO.File]::WriteAllBytes('{REMOTE_BUNDLE}', $bytes)\n"
            )
        else:
            script = (
                "$ErrorActionPreference='Stop'\n"
                f"$b64='{chunk}'\n"
                "$bytes=[Convert]::FromBase64String($b64)\n"
                f"$fs=[IO.File]::OpenWrite('{REMOTE_BUNDLE}')\n"
                f"$fs.Seek({index * chunk_size},'Begin') | Out-Null\n"
                "$fs.Write($bytes,0,$bytes.Length)\n"
                "$fs.Close()\n"
            )
        dc.run_command(script, shell="powershell", timeout_ms=180000)
        print(f"  块 {index + 1}/{len(chunks)}", flush=True)
    print("bundle 传完", flush=True)


def main():
    if not wait_for_device():
        print("设备没回来 —— 需要手动重启那台机器上的 Desktop Commander")
        sys.exit(1)

    # 1) 传 bundle
    send_bundle()

    # 2) 从 bundle 取出代码
    #    —— 不 fetch，避开那条会挂死的路。
    run(
        f"cd '{REPO_ON_DEVICE}'; "
        f"git fetch deploy.bundle {BRANCH} 2>&1 | Select-Object -Last 1; "
        f"git reset --hard FETCH_HEAD 2>&1 | Select-Object -Last 1; "
        "Remove-Item -Force deploy.bundle -ErrorAction SilentlyContinue; "
        "git log --oneline -1"
    )

    # 3) 确认版本对
    result = run(f"cd '{REPO_ON_DEVICE}'; git log --oneline -1")
    if EXPECTED not in str(result):
        print(f"★ 版本不对 —— 应该是 {EXPECTED}，实际：{result}")
        print("★ 先不重建，看看为什么。")
        sys.exit(1)
    print(f"✓ 版本对：{EXPECTED}", flush=True)

    # 4) 重建
    run(
        f"cd '{DEPLOY_DIR}'; "
        "docker builder prune -f 2>&1 | Select-Object -Last 1; "
        "docker compose --env-file runtime/.env build --no-cache app worker 2>&1 | Select-Object -Last 3; "
        "docker compose --env-file runtime/.env up -d --force-recreate app oauth worker 2>&1 | Select-Object -Last 3"
    )

    # 5) 等它起来
    time.sleep(40)
    run(f"cd '{DEPLOY_DIR}'; docker compose --env-file runtime/.env ps --format '{{.Service}} {{.Status}}'")

    print("\n部署完成", flush=True)


if __name__ == "__main__":
    main()
