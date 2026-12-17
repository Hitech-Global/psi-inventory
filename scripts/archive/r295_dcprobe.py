#!/usr/bin/env python3
"""Round 295 — DC 通道实验：一条 start_process 的完整生命周期 + 错误字段。"""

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


def status_of(call_id):
    out = tool("list_remote_tool_calls", {"limit": 50})
    try:
        arr = json.loads(out)
    except Exception:
        return "?"
    for c in arr:
        if c.get("call_id") == call_id:
            return c.get("status"), c.get("error"), c.get("completed_at")
    return "evicted", None, None


def main():
    dev, _ = dc._device_id()

    d = dc._post({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                  "params": {"name": "start_process", "arguments": {
                      "command": "cmd /c echo R295-PROBE-OK",
                      "timeout_ms": 5000,
                      "deviceId": dev}}}, 60)
    txt = text_of(d)
    print("initial:", txt[:400], flush=True)
    cid = None
    if "call_id=" in txt:
        cid = txt.split('call_id="', 1)[1].split('"', 1)[0]
    print("call_id:", cid, flush=True)

    for i in range(10):
        time.sleep(6)
        st = status_of(cid) if cid else "?"
        r = tool("get_tool_result", {"call_id": cid}) if cid else ""
        print(f"[{i}] status={st} -> {r[:300]}", flush=True)
        if isinstance(st, tuple) and st[0] in ("completed", "failed"):
            break

    print("\n--- list_sessions ---", flush=True)
    print(tool("list_sessions", {"deviceId": dev})[:1200], flush=True)

    print("\n--- get_config ---", flush=True)
    print(tool("get_config", {"deviceId": dev})[:1500], flush=True)


if __name__ == "__main__":
    main()
