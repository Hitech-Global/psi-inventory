#!/usr/bin/env python3
"""Round 295 — DC 通道调试 10：队列全量 + 设备侧执行历史。"""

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


def tool(name, args, timeout=45):
    d = dc._post({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                  "params": {"name": name, "arguments": args}}, timeout)
    return text_of(d)


def main():
    d = dc._post({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, 30)
    for t in d.get("result", {}).get("tools", []):
        if t["name"] in ("list_remote_tool_calls", "get_recent_tool_calls", "force_terminate",
                         "list_processes", "kill_process", "get_usage_stats", "shutdown",
                         "keep_tool_result"):
            print(f"### {t['name']}: {json.dumps(t.get('inputSchema', {}), ensure_ascii=False)[:700]}", flush=True)

    print("\n--- list_remote_tool_calls with limit ---", flush=True)
    for lim in (100, 500):
        out = tool("list_remote_tool_calls", {"limit": lim})
        try:
            arr = json.loads(out)
        except Exception:
            print(f"limit={lim}: {out[:400]}", flush=True)
            continue
        print(f"limit={lim}: total={len(arr)}", flush=True)
        if arr:
            times = sorted(c.get("created_at") or "" for c in arr)
            print(f"  oldest={times[0]}  newest={times[-1]}", flush=True)
            old = [c for c in arr if (c.get("created_at") or "") == times[0]]
            print("  OLDEST CALL:", json.dumps(old[0], ensure_ascii=False), flush=True)
        break

    print("\n--- 单独 get_tool_result 一个最早的 call ---", flush=True)
    out = tool("list_remote_tool_calls", {"limit": 100})
    try:
        arr = json.loads(out)
        arr = sorted(arr, key=lambda c: c.get("created_at") or "")
        for c in arr[:6]:
            t = tool("get_tool_result", {"call_id": c["call_id"]})
            print(f"  {c['created_at']} {c['tool_name']}: {t[:220]}", flush=True)
    except Exception as exc:
        print("  err", exc, flush=True)


if __name__ == "__main__":
    main()
