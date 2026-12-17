#!/usr/bin/env python3
"""Round 295 — DC 通道重试：单条 start_process + 设备侧历史，长轮询。"""

import json
import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402


def text_of(data):
    res = data.get("result", {})
    parts = [c.get("text", "") for c in res.get("content", []) if c.get("type") == "text"]
    return "\n".join(parts) if parts else json.dumps(res, ensure_ascii=False)


def tool(name, args, timeout=60):
    d = dc._post({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                  "params": {"name": name, "arguments": args}}, timeout)
    return text_of(d)


def poll_result(cid, tries=18, gap=6):
    for i in range(tries):
        time.sleep(gap)
        d = dc._post({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                      "params": {"name": "get_tool_result", "arguments": {"call_id": cid}}}, 40)
        t = text_of(d)
        low = t.lower()
        if "still executing" not in low and "still running" not in low:
            return t
    return None


def main():
    dev, _ = dc._device_id()

    print("=== A) start_process 直发 ===", flush=True)
    d = dc._post({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                  "params": {"name": "start_process", "arguments": {
                      "command": "cmd /c echo R295-RETRY-OK",
                      "timeout_ms": 5000,
                      "deviceId": dev}}}, 60)
    txt = text_of(d)
    print("initial:", txt[:300], flush=True)
    cid = txt.split('call_id="', 1)[1].split('"', 1)[0] if "call_id=" in txt else None
    if cid:
        res = poll_result(cid)
        print("RESULT:", (res or "[仍无结果]")[:600], flush=True)

    print("\n=== B) get_recent_tool_calls（设备侧执行史） ===", flush=True)
    d = dc._post({"jsonrpc": "2.0", "id": 6, "method": "tools/call",
                  "params": {"name": "get_recent_tool_calls", "arguments": {
                      "deviceId": dev, "maxResults": 40, "since": "2026-12-03T00:00:00Z"}}}, 60)
    txt = text_of(d)
    print("initial:", txt[:300], flush=True)
    cid2 = txt.split('call_id="', 1)[1].split('"', 1)[0] if "call_id=" in txt else None
    if cid2:
        res2 = poll_result(cid2)
        print("RESULT:", (res2 or "[仍无结果]")[:2500], flush=True)


if __name__ == "__main__":
    main()
