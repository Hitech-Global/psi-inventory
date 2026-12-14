#!/usr/bin/env python3
"""Round 295 — DC 通道调试 6：完整队列 + 设备心跳 + 设备侧最近调用。"""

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


def tool(name, args, timeout=45):
    d = dc._post({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                  "params": {"name": name, "arguments": args}}, timeout)
    return text_of(d)


def main():
    print("--- list_devices (heartbeat) ---", flush=True)
    print(tool("list_devices", {}), flush=True)

    print("\n--- list_remote_tool_calls (full) ---", flush=True)
    raw = tool("list_remote_tool_calls", {})
    try:
        arr = json.loads(raw)
    except Exception:
        print(raw[:3000], flush=True)
        arr = []
    print(f"total={len(arr)}", flush=True)
    if arr:
        print("OLDEST:", json.dumps(arr[-1], ensure_ascii=False), flush=True)
        print("NEWEST:", json.dumps(arr[0], ensure_ascii=False), flush=True)
        from collections import Counter
        print("status counts:", Counter(c.get("status") for c in arr), flush=True)
        print("tool counts:", Counter(c.get("tool_name") for c in arr), flush=True)
        print("earliest created_at:", min(c.get("created_at") or "" for c in arr), flush=True)
        print("latest created_at:", max(c.get("created_at") or "" for c in arr), flush=True)

    print("\n--- get_recent_tool_calls ---", flush=True)
    print(tool("get_recent_tool_calls", {"deviceId": dc._device_id()[0], "limit": 15})[:3000], flush=True)

    print("\n--- get_usage_stats ---", flush=True)
    print(tool("get_usage_stats", {"deviceId": dc._device_id()[0]})[:2000], flush=True)


if __name__ == "__main__":
    main()
