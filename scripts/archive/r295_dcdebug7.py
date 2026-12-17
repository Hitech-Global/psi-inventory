#!/usr/bin/env python3
"""Round 295 — DC 通道调试 7：查支持文档 + review 一个卡住的调用。"""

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
    print("--- review_device_call ---", flush=True)
    print(tool("review_device_call", {"call_id": "d81e61a7-0cb9-4dac-975d-b8e5ef023002"})[:2500], flush=True)

    for q in ("call stuck executing", "remote call not completing", "device online but tool never finishes",
              "pending approval", "start_process stuck"):
        print(f"\n--- search_remote_support: {q} ---", flush=True)
        print(tool("search_remote_support", {"query": q})[:2500], flush=True)


if __name__ == "__main__":
    main()
