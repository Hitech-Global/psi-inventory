#!/usr/bin/env python3
"""Round 295 — DC 通道调试 12：取失败调用的错误详情。"""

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
    out = tool("list_remote_tool_calls", {"limit": 50})
    arr = json.loads(out)
    arr = sorted(arr, key=lambda c: c.get("created_at") or "")

    print("--- 最早 4 个调用的详情 ---", flush=True)
    for c in arr[:4]:
        print(f"\n### {c.get('created_at')} {c.get('tool_name')} status={c.get('status')}")
        print(f"  call_id={c.get('call_id')}")
        print(f"  error={c.get('error')}")
        d = tool("get_tool_result", {"call_id": c["call_id"]})
        print(f"  get_tool_result -> {d[:1500]}", flush=True)

    print("\n\n--- 最老的一个 stuck write_file ---", flush=True)
    stuck = [c for c in arr if c.get("status") == "executing"]
    if stuck:
        c = stuck[0]
        print(f"{c.get('created_at')} {c.get('tool_name')} {c.get('call_id')}", flush=True)
        d = tool("get_tool_result", {"call_id": c["call_id"]})
        print(f"  -> {d[:1200]}", flush=True)


if __name__ == "__main__":
    main()
