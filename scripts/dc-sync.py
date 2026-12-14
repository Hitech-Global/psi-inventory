#!/usr/bin/env python3
"""
通过 Desktop Commander Remote 在生产机上**立刻**跑一轮数据同步。

为什么需要它
  页面上的数据来自定时同步，**不是**来自部署：
    · hourly —— 每小时第 10 分钟起，一轮约 7 分钟
    · daily  —— 每天 UTC 02:30（北京 10:30），一轮约 24 分钟
  所以「代码改完了、部署也成功了，页面数据却还是旧的」是正常的 ——
  那要等下一轮定时。部署完顺手跑一轮，就不用等。

  这条命令把「等下一轮」变成「现在就跑」，输出里直接给出
  几家成功、几家失败、日志在哪。

用法
  python3 scripts/dc-sync.py                  # 跑一轮 hourly
  python3 scripts/dc-sync.py --mode daily     # 跑一轮 daily（含 promotions/products/order-fees）
  python3 scripts/dc-sync.py --wait 2400      # 最多等 40 分钟（默认 40）
  python3 scripts/dc-sync.py --force          # 即使已有同步在跑也照跑（不建议）

要注意的两件事
  · 常驻的调度器每小时第 10 分钟也会自己跑一轮。
    **手动跑过之后，调度器仍会补跑当小时那一轮** —— 数据是幂等的，
    只是多花一次 API 配额。想彻底避开重复，就用 --mode daily：
    daily 只在 UTC 02:30 跑，手动跑过之后当天不会再有第二轮。
  · **一家店失败会让整轮 exit 1**（目前是 1691523559 的 ADS 授权 12-10 就失效了，
    刷新一直失败）。但其它店的数据其实已经写进去了 ——
    所以退出码非零不等于「这轮白跑了」。

依赖
  · 生产机上的 DC device 在线
  · Mac 侧凭据：~/.desktop-commander-device/device.json
"""

import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dc  # noqa: E402

DEFAULT_REPO_ROOT = r"D:\ShopeeCode\psi-inventory-fix-shopee-brand-portal-modern-oauth-20261027"
WORKER_CONTAINER = "shopee-analytics-worker-1"
SYNC_SCRIPT = "shopee-analytics/scripts/sync-all-shops.cjs"


def pick_target_device():
    """
    选出生产机那台设备。

    与 dc-deploy.py 同一套规矩：设备列表里可能同时存在旧的离线同名设备，
    所以必须「按名字找**在线的**那台」，不能只看名字。
    """
    text, devices, online = dc._devices()
    wanted = {c.lower() for c in dc.DEVICE_NAME_CANDIDATES}
    for name, dev_id in devices.items():
        if dev_id and online.get(name) and name.lower() in wanted:
            return dev_id, name
    others = [n for n in devices if online.get(n) and "macbook" not in n.lower()]
    if len(others) == 1:
        return devices[others[0]], others[0]
    raise SystemExit(
        "找不到在线的生产机设备。\n当前设备列表：\n%s\n"
        "请确认生产机上的 DC device 在跑（登录自启项 DesktopCommanderRemote）。" % text
    )


def build_command(mode, repo_root, force, log, summary):
    """
    在生产机上执行的 PowerShell 片段。

    · 同步的完整输出可能有几百 KB（每家店二十来个步骤的明细），
      全部回传会撑爆 DC 的输出文件 —— 所以**先落到生产机的文件里**，
      只把摘要回传，细节留��本地查。
    · SHOPEE_ANALYTICS_ENABLE_SYNC_ALL_SHOPS=YES 是脚本自己的防误跑开关
      （sync-all-shops.cjs:75 没有它就拒绝执行），手动跑必须显式带上。
    """
    runtime = repo_root + r"\shopee-analytics\deploy\desktop\runtime"

    return r"""
$ErrorActionPreference = 'Continue'
$log = '%(log)s';
$runtime = '%(runtime)s';

# ── 并发检查：调度器正在跑的话就别再开一轮 ──
#   两轮并发会抢 API 配额、抢数据库连接，还会把对方的 state 搅乱。
$busy = $false;
try {
  $top = (& docker top %(container)s 2>&1) -join "`n";
  if ($top -match 'sync-all-shops') { $busy = $true }
} catch {}
if ($busy -and ('%(force)s' -ne 'true')) {
  Write-Output 'SYNC_ALREADY_RUNNING';
  Write-Output '调度器正在跑一轮同步。等它跑完再来，或加 --force 强制开一轮。';
  exit 2;
}

Write-Output ('LOG=' + $log);
# ★ 用 cmd 重定向，不要用 PowerShell 的 *>。
#   PowerShell 5.1 的 *> 会把原生命令的输出**缓冲起来**，命令结束才落盘 ——
#   中途被杀（退出码 137）时文件是空的，前面跑的那几分钟白跑。
#   cmd 的重定向是 OS 层的，输出边跑边写，原始字节（UTF-8），被杀也留得住。
$cmdLine = 'docker exec -e SHOPEE_ANALYTICS_ENABLE_SYNC_ALL_SHOPS=YES -w /app %(container)s node %(script)s %(mode)s > "%(log)s" 2>&1';
& cmd /c $cmdLine;
$code = $LASTEXITCODE;
Write-Output ('SYNC_EXIT=' + $code);

# ── 摘要 ──
#   顶层 JSON 的第一个键就是 mode，用它定位起点、最后一个 } 定位终点。
$txt = Get-Content $log -Raw -ErrorAction SilentlyContinue;
if ($null -eq $txt) { $txt = '' }
$m = [regex]::Match($txt, '(?s)\{\s*"mode":\s*"(hourly|daily)".*\}(?=\s*$)');
$summaryPath = '%(summary)s';
if ($m.Success) {
  try {
    $obj = $m.Value | ConvertFrom-Json;
    Write-Output ('SUMMARY mode=' + $obj.mode + ' shops=' + $obj.shopCount + ' ok=' + $obj.okShopCount + ' failed=' + $obj.failedShopCount + ' partial=' + $obj.partialFailure);
    foreach ($s in $obj.failedShops) {
      $names = @();
      foreach ($st in $s.failedSteps) { $names += ($st.name + '(' + $st.error + ')') }
      Write-Output ('  FAILED shop=' + $s.shopId + ' ' + $s.displayName + ' -> ' + ($names -join ', '));
    }
    # ★ 另存一份小文件：DC 的 read_file 会截断大文件
    #   （实测 157 KB 的日志只读回 29 KB），所以断连之后
    #   没法靠读日志取回摘要 —— 小文件不会被截断。
    [IO.File]::WriteAllText($summaryPath, ($m.Value));
    Write-Output ('SUMMARY_FILE=' + $summaryPath);
  } catch {
    Write-Output ('SUMMARY_PARSE_FAILED ' + $_.Exception.Message);
  }
} else {
  Write-Output 'SUMMARY_NOT_FOUND';
}

# ── 落库确认：这几张表有没有真拿到新数据 ──
$cfg = @{};
Get-Content (Join-Path $runtime '.env') | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') { $cfg[$matches[1]] = $matches[2].Trim() }
};
foreach ($t in @('shopee_shop_health_daily','shopee_orders','shopee_vouchers','shopee_discounts','shopee_products')) {
  try {
    $q = (& docker exec -e ('PGPASSWORD=' + $cfg['POSTGRES_PASSWORD']) shopee-analytics-postgres-1 psql -U $cfg['POSTGRES_USER'] -d $cfg['POSTGRES_DB'] -Atc ('SELECT count(*) FROM ' + $t) 2>&1) | Select-Object -First 1;
    Write-Output ('  ' + $t + ' = ' + ([string]$q).Trim());
  } catch { Write-Output ('  ' + $t + ' = ERR') }
}
""" % {
        "log": log,
        "summary": summary,
        "runtime": runtime,
        "container": WORKER_CONTAINER,
        "script": SYNC_SCRIPT,
        "mode": mode,
        "force": "true" if force else "false",
    }


def read_summary_from_host(device_id, log_path):
    """
    从生产机把日志读回来，自己算出摘要。

    DC 的连接可能中途断掉（今天就遇到一次），而生产机上的命令**还在跑**。
    与其让用户只看到一个 traceback，不如重新连一次把日志取回来。

    日志里那个顶层 JSON 的第一个键是 mode，用它定位起点、
    最后一个 } 定位终点 —— 前面还有别的输出行也不怕。
    """
    try:
        raw = dc.call("read_file", {"path": log_path, "deviceId": device_id})
    except Exception as error:
        print("[取回日志失败] %s" % error, file=sys.stderr)
        return ""
    text = raw
    if text.startswith("[Reading"):
        text = "\n".join(text.splitlines()[1:])
    # 摘要文件本身就是一段 JSON；万一前面混进了别的行，再退回正则去找。
    try:
        obj = json.loads(text)
    except Exception:
        match = re.search(r'\{\s*"mode":\s*"(hourly|daily)".*\}(?=\s*$)', text, re.S)
        if not match:
            print("[摘要里找不到那段 JSON]", file=sys.stderr)
            return ""
        try:
            obj = json.loads(match.group(0))
        except Exception as error:
            print("[解析摘要失败] %s" % error, file=sys.stderr)
            return ""
    lines = [
        "SUMMARY mode=%s shops=%s ok=%s failed=%s partial=%s" % (
            obj.get("mode"), obj.get("shopCount"), obj.get("okShopCount"),
            obj.get("failedShopCount"), obj.get("partialFailure"))
    ]
    for shop in obj.get("failedShops") or []:
        steps = ", ".join(
            "%s(%s)" % (s.get("name"), s.get("error"))
            for s in (shop.get("failedSteps") or []))
        lines.append("  FAILED shop=%s %s -> %s" % (
            shop.get("shopId"), shop.get("displayName"), steps))
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="通过 DC Remote 在生产机上立刻跑一轮数据同步")
    parser.add_argument("--mode", choices=("hourly", "daily"), default="hourly",
                        help="同步模式：hourly=每小时那套（默认）；daily=每日那套，含 promotions/products/order-fees")
    parser.add_argument("--wait", type=int, default=2400, help="最多等待秒数（默认 2400，即 40 分钟）")
    parser.add_argument("--repo-root", default=DEFAULT_REPO_ROOT, help="生产机上的仓库根目录")
    parser.add_argument("--force", action="store_true", help="即使已有同步在跑也照跑")
    args = parser.parse_args()

    device_id, device_name = pick_target_device()
    print("[目标设备] %s (%s)" % (device_name, device_id), file=sys.stderr)

    stamp = __import__("time").strftime("%Y%m%d-%H%M%S")
    runtime = args.repo_root + r"\shopee-analytics\deploy\desktop\runtime"
    log_path = runtime + r"\dc-sync-%s-%s.log" % (args.mode, stamp)
    summary_path = runtime + r"\dc-sync-%s-%s.summary.json" % (args.mode, stamp)
    command = build_command(args.mode, args.repo_root, args.force, log_path, summary_path)

    # ★ DC 的 start_process 默认 120 秒就超时，**超时后它会把启动的进程杀掉**。
    #   一轮同步要 7～24 分钟，于是命令跑到两分钟左右就被 SIGKILL（退出码 137），
    #   日志停在半路、摘要找不到 —— 看起来像同步自己挂了，其实是被人掐断的。
    #   所以这里把启动超时按等待窗口放大（毫秒）。
    os.environ["DC_TIMEOUT_MS"] = str(max(args.wait, 1800) * 1000)

    print("[执行] 同步模式=%s，容器=%s" % (args.mode, WORKER_CONTAINER), file=sys.stderr)
    print("[等待] 最多 %d 秒（一轮 hourly 约 7 分钟、daily 约 24 分钟）" % args.wait, file=sys.stderr)

    print("[日志] %s" % log_path, file=sys.stderr)
    try:
        output = dc.run_command(command, device=device_id, shell="powershell", wait_seconds=args.wait)
    except Exception as error:
        # ★ DC 的连接断了，但生产机上的命令**多半还在跑**
        #   （start_process 是后台启动的，DC 断的是我们这边的等待）。
        #   实测过：连接断掉之后同步照样跑完，数据照样写进库里 ——
        #   只是我们没拿到摘要。于是别只甩一个 traceback，
        #   用一次新的连接把生产机上的日志读回来，自己把摘要算出来。
        print("\n[连接中断] %s" % error, file=sys.stderr)
        print("[提示] 生产机上的命令多半还在跑。日志在 %s" % log_path, file=sys.stderr)
        output = read_summary_from_host(device_id, summary_path)
        if not output:
            print("[未能取回摘要] 过几分钟看生产机那份日志，或重跑本命令。", file=sys.stderr)
            sys.exit(1)
    if not output:
        print("[超时] 同步未在预期时间内完成。完整日志在生产机的 runtime 目录下。", file=sys.stderr)
        sys.exit(1)
    if "SYNC_ALREADY_RUNNING" in output:
        sys.exit(2)
    # 退出码语义（见 shopee-analytics/src/sync-outcome.js）：
    #   0 = 全部成功
    #   3 = 部分失败 —— 有店失败，其余店都成了，成功的那些数据已经在库里了
    #   1 = 整体失败
    if "SYNC_EXIT=3" in output:
        print("\n[部分成功] 有的店没同步上，但其余店的数据已经写进库里了 —— "
              "不是整轮白跑。失败的是哪几家、哪几步，上面列着。", file=sys.stderr)


if __name__ == "__main__":
    main()
