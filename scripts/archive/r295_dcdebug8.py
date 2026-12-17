#!/usr/bin/env python3
"""Round 295 — DC 通道调试 8：取 schema 并查支持文档。"""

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
    d = dc._post({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, 30)
    for t in d.get("result", {}).get("tools", []):
        if t["name"] in ("search_remote_support", "read_remote_support_article",
                         "get_config", "list_sessions", "get_file_info", "start_process", "read_file"):
            print(f"\n### {t['name']}")
            print(json.dumps(t.get("inputSchema", {}), ensure_ascii=False)[:1600])

    for kind, key in (("problem", "problem"), ("question", "question")):
        print(f"\n--- search_remote_support kind={kind} ---", flush=True)
        print(tool("search_remote_support", {
            "kind": kind,
            key: "remote tool calls stay in executing status forever on an online device, "
                 "results never come back (Desktop Commander app 0.3.4 on Windows)",
        })[:2500], flush=True)


if __name__ == "__main__":
    main()
