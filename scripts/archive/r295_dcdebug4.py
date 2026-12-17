#!/usr/bin/env python3
"""Round 295 — DC 通道调试 4：测延迟、测 get_tool_result 单独调用。"""

import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402


def t(label, fn):
    t0 = time.time()
    try:
        r = fn()
        print(f"{label}: {time.time()-t0:.1f}s -> {str(r)[:400]}", flush=True)
        return r
    except Exception as exc:
        print(f"{label}: {time.time()-t0:.1f}s -> EXC {type(exc).__name__}: {exc}", flush=True)
        return None


def text_of(data):
    res = data.get("result", {})
    parts = [c.get("text", "") for c in res.get("content", []) if c.get("type") == "text"]
    return "\n".join(parts) if parts else str(data)[:400]


def main():
    dev, _ = dc._device_id()
    print("device:", dev, flush=True)

    t("who_am_i", lambda: text_of(dc._post({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                             "params": {"name": "who_am_i", "arguments": {}}}, 30)))

    t("start_process echo", lambda: text_of(dc._post({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                                                      "params": {"name": "start_process", "arguments": {
                                                          "command": "cmd /c echo HELLO",
                                                          "timeout_ms": 8000,
                                                          "deviceId": dev}}}, 30)))

    print("--- polling get_tool_result by hand ---", flush=True)
    d = dc._post({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                  "params": {"name": "start_process", "arguments": {
                      "command": "cmd /c echo HELLO2",
                      "timeout_ms": 8000,
                      "deviceId": dev}}}, 30)
    txt = text_of(d)
    print("initial:", txt[:300], flush=True)
    if "call_id=" in txt:
        cid = txt.split('call_id="', 1)[1].split('"', 1)[0]
        for i in range(8):
            time.sleep(3)
            tt = time.time()
            d2 = dc._post({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                           "params": {"name": "get_tool_result", "arguments": {"call_id": cid}}}, 30)
            print(f"poll {i+1} ({time.time()-tt:.1f}s): {text_of(d2)[:300]}", flush=True)

    print("--- write_file to D: runtime dir ---", flush=True)
    t("write_file D", lambda: text_of(dc._post({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                                                "params": {"name": "write_file", "arguments": {
                                                    "path": r"D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\desktop\runtime\probe.txt",
                                                    "content": "probe\n",
                                                    "deviceId": dev}}}, 30)))


if __name__ == "__main__":
    main()
