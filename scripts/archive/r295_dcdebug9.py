#!/usr/bin/env python3
"""Round 295 — DC 通道调试 9：查支持库。"""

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


QUERIES = [
    "remote commands do nothing on my computer",
    "computer online but commands never run",
    "tool call stuck executing forever",
    "desktop commander remote stopped working",
    "device version too old remote",
]

def main():
    for q in QUERIES:
        print(f"\n===== {q} =====", flush=True)
        out = tool("search_remote_support", {"query": q, "kind": "problem"})
        print(out[:2200], flush=True)
        cid = None
        try:
            obj = json.loads(out)
            if isinstance(obj, dict):
                cid = obj.get("support_case_id")
        except Exception:
            pass
        if cid:
            print(f"  [case_id={cid}]", flush=True)


if __name__ == "__main__":
    main()
