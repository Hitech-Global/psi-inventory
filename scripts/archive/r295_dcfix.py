#!/usr/bin/env python3
"""Round 295 — DC 通道修复层（不改动仓库里已跟踪的 scripts/dc.py）。

问题：Desktop Commander 远端 MCP 的异步提示语从
  "start_process is still running on ... after 5s"
变成了
  "Remote tool call <id> (read_file) is still executing. Call get_tool_result again later"
dc.py 里的轮询只认 "still running"，于是**第一次 poll 就提前退出**，
拿回来的是「还在执行」的提示而不是真正的结果 ⇒ 所有远程命令静默返回空。

修法：轮询时把 "still executing" 也当成未完成；并把最大轮询次数放宽。
用法：
  import r295_dcfix
  r295_dcfix.install()      # 猴补丁 dc.call
  dc.run_command(...)       # 此后走修正后的轮询
"""

import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

PENDING_MARKERS = ("still running", "still executing", "is executing")


def _is_pending(text):
    low = text.lower()
    return any(m in low for m in PENDING_MARKERS)


def call_fixed(name, args=None, timeout=60, max_polls=90):
    """dc.call 的修正版：正确识别新的「still executing」提示语。"""
    text = dc._tool(name, args, timeout)
    if "call_id=" in text:
        call_id = text.split('call_id="', 1)[1].split('"', 1)[0]
        for _ in range(max_polls):
            time.sleep(4)
            text = dc._tool("get_tool_result", {"call_id": call_id}, timeout)
            if not _is_pending(text):
                break
        else:
            text = text + "\n[轮询次数用尽，仍未完成]"
    return text


def install():
    dc.call = call_fixed
    return dc


if __name__ == "__main__":
    install()
    dev, _ = dc._device_id()
    print("device:", dev)
    out = dc.run_command("Write-Output 'DC-FIX-OK'; (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')", device=dev)
    print(out)
