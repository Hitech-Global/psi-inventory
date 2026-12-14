#!/usr/bin/env python3
"""Round 295 — DC 通道调试 11：队列(limit=50) + 设备侧执行历史(since)。"""

import json
import os
import sys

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


def main():
    dev, _ = dc._device_id()

    print("--- list_remote_tool_calls limit=50 ---", flush=True)
    out = tool("list_remote_tool_calls", {"limit": 50})
    try:
        arr = json.loads(out)
    except Exception:
        print(out[:500], flush=True)
        arr = []
    print(f"total={len(arr)}", flush=True)
    arr_sorted = sorted(arr, key=lambda c: c.get("created_at") or "")
    for c in arr_sorted:
        print(f"  {c.get('created_at')} {c.get('tool_name'):16s} {c.get('status')}", flush=True)

    print("\n--- get_recent_tool_calls since=2026-12-04T00:00:00Z ---", flush=True)
    out2 = tool("get_recent_tool_calls", {
        "deviceId": dev, "maxResults": 60, "since": "2026-12-04T00:00:00Z"})
    print(out2[:4000], flush=True)


if __name__ == "__main__":
    main()
