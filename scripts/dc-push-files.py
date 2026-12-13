#!/usr/bin/env python3
"""
把本地文件按仓库相对路径同步到生产机（通过 Desktop Commander Remote）。

为什么需要它
  部署链路的改动（auto-deploy.ps1 / 引导脚本 / 回归测试）必须**在生产机上**
  验证才有意义：
    · 本地 Mac 的 pwsh 模块被系统清理过，跑不了 PowerShell 执行测试；
    · 生产机才是真正的部署环境（Windows + PowerShell 5.1 + git + Docker）。
  只在本地 Mac 验证，等于用「开发机环境」代表「生产环境」。

传输方式
  base64 逐文件传输 —— PowerShell 5.1 的 [IO.File]::WriteAllText 会按 ANSI
  码页写文件，脚本里的中文注释会被打乱；字节传输不会。

用法
  python3 scripts/dc-push-files.py --dest 'D:\\ShopeeCode\\_deploy_test' \\
      shopee-analytics/deploy/auto-deploy.ps1 shopee-analytics/test/xxx.test.cjs
"""

import argparse
import base64
import hashlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dc  # noqa: E402

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def pick_target_device():
    """选出生产机那台设备（在线优先）。"""
    text, devices, online = dc._devices()
    wanted = {c.lower() for c in dc.DEVICE_NAME_CANDIDATES}
    for name, dev_id in devices.items():
        if dev_id and online.get(name) and name.lower() in wanted:
            return dev_id, name
    others = [n for n in devices if online.get(n) and "macbook" not in n.lower()]
    if len(others) == 1:
        return devices[others[0]], others[0]
    raise SystemExit(
        "找不到在线的生产机设备。\n当前设备列表：\n%s" % text
    )


def push_file(device_id, dest_root, relative_path):
    local_path = os.path.join(REPO_ROOT, relative_path)
    if not os.path.exists(local_path):
        raise SystemExit("本地文件不存在：%s" % local_path)
    with open(local_path, "rb") as fh:
        raw = fh.read()
    payload = base64.b64encode(raw).decode("ascii")
    # Windows 路径：仓库里的 / 换成 \
    remote_path = dest_root + "\\" + relative_path.replace("/", "\\")
    # ★ 目录要用 Windows 语义切，不能用 os.path.dirname ——
    #   os.path 是平台相关的：在 macOS 上它按 '/' 切分，
    #   对 "D:\ShopeeCode\...\deploy\auto-deploy.ps1" 会返回空串，
    #   于是 $dir=''、目录建不出来，文件自然写不进去。
    remote_dir = remote_path.rsplit("\\", 1)[0]

    # ★ 必须分块传。
    #   Windows 的命令行长度上限是 8191 字符，而 DC 是把整条命令交给
    #   powershell -EncodedCommand（UTF-16LE base64）执行的 ——
    #   一个 20 KB 的脚本转成 base64 已经 27 KB，再被 UTF-16LE 编码翻倍，
    #   整条命令会超过上限，命令根本起不来（表现为「调用一直没反应」）。
    #
    # ★ base64 文本先落到临时文件，最后统一解码成目标文件。
    #   不能直接 WriteAllText(path, [Convert]::FromBase64String(...)) ——
    #   那里的第二个参数是 byte[]，PowerShell 会把每个字节当成一个字符码点，
    #   再用 UTF-8 编码写盘，26 KB 的文件会变成 93 KB（>127 的字节占两字节）。
    chunk_size = 4096
    chunks = [payload[i:i + chunk_size] for i in range(0, len(payload), chunk_size)] or [""]
    temp_path = remote_path + ".b64.part"

    # ★ 先清干净上一轮的残留。
    #   分块传输是「覆盖第一块 + 追加其余块」，只要中间有一块没落盘，
    #   残留内容就会和新内容拼在一起 —— 结果既不是新文件也不是旧文件，
    #   字节数对不上却很难看出是哪一块出的问题。
    cleanup = (
        "Remove-Item -LiteralPath '%s','%s' -Force -ErrorAction Continue" % (temp_path, remote_path)
    )
    dc.run_command(cleanup, device=device_id, shell="powershell", wait_seconds=120)

    for index, chunk in enumerate(chunks):
        if index == 0:
            writer = "[IO.File]::WriteAllText('%s','%s',[Text.Encoding]::ASCII)" % (temp_path, chunk)
        else:
            writer = "[IO.File]::AppendAllText('%s','%s',[Text.Encoding]::ASCII)" % (temp_path, chunk)
        command = (
            "$dir='%s'; "
            "if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }; "
            "%s" % (remote_dir, writer)
        )
        dc.run_command(command, device=device_id, shell="powershell", wait_seconds=120)

    # 落地前先看 base64 文本的字符数对不对 —— 少了/多了一块在这一步就能看见。
    measure = (
        "$f='%s'; "
        "if (Test-Path -LiteralPath $f) { Write-Output ((Get-Item -LiteralPath $f).Length) } else { Write-Output 'MISSING' }"
        % temp_path
    )
    measured = _first_integer(dc.run_command(measure, device=device_id, shell="powershell", wait_seconds=120))
    if measured != len(payload):
        raise SystemExit(
            "传输失败：base64 文本长度应为 %d，生产机上是 %s（分块没落全或重复了）"
            % (len(payload), measured)
        )

    # 解码落盘，并校验字节数与源文件一致 —— 分块传输最怕中间丢一块。
    decode = (
        "$raw=[IO.File]::ReadAllText('%s',[Text.Encoding]::ASCII); "
        "[IO.File]::WriteAllBytes('%s',[Convert]::FromBase64String($raw)); "
        "Remove-Item -LiteralPath '%s' -Force -ErrorAction Continue; "
        "Write-Output ((Get-Item -LiteralPath '%s').Length)" % (temp_path, remote_path, temp_path, remote_path)
    )
    reported = dc.run_command(decode, device=device_id, shell="powershell", wait_seconds=180)
    size = _first_integer(reported)
    if size != len(raw):
        raise SystemExit(
            "传输校验失败：%s 期望 %d 字节，生产机上是 %s" % (relative_path, len(raw), size)
        )

    # 字节数相同还不够 —— 用 SHA256 确认内容真的逐字节一致。
    expected_sha = hashlib.sha256(raw).hexdigest()
    digest = (
        "(Get-FileHash -LiteralPath '%s' -Algorithm SHA256).Hash" % remote_path
    )
    reported_sha = _first_text(dc.run_command(digest, device=device_id, shell="powershell", wait_seconds=120))
    if reported_sha.lower() != expected_sha:
        raise SystemExit(
            "内容校验失败：%s\n  期望 SHA256 %s\n  生产机 %s" % (relative_path, expected_sha, reported_sha)
        )
    print("[校验] %s -> %d 字节，SHA256 一致" % (remote_path, len(raw)))
    return remote_path


def _first_integer(text):
    """从命令输出里取最后一个纯数字行（DC 会把退出标记等混在输出里）。"""
    value = None
    for line in (text or "").splitlines():
        stripped = line.strip()
        if stripped.isdigit():
            value = int(stripped)
    return value


def _first_text(text):
    """从命令输出里取第一个像十六进制摘要的行。"""
    for line in (text or "").splitlines():
        stripped = line.strip()
        if len(stripped) == 64 and all(c in "0123456789abcdefABCDEF" for c in stripped):
            return stripped
    return None


def main():
    parser = argparse.ArgumentParser(description="把本地文件同步到生产机")
    parser.add_argument("--dest", required=True, help="生产机上的目标根目录")
    parser.add_argument("files", nargs="+", help="相对仓库根的文件路径")
    args = parser.parse_args()

    device_id, device_name = pick_target_device()
    print("[目标设备] %s (%s)" % (device_name, device_id), file=sys.stderr)
    for relative in args.files:
        print("[上传] %s" % relative, file=sys.stderr)
        push_file(device_id, args.dest, relative)
    print("[完成] %d 个文件" % len(args.files), file=sys.stderr)


if __name__ == "__main__":
    main()
