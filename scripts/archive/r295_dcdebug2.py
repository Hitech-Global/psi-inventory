#!/usr/bin/env python3
"""Round 295 — DC 通道调试 2：跟踪 call_id 轮询。"""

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


def call_raw(name, args, timeout=60):
    return dc._post({"jsonrpc": "2.0", "id": 7, "method": "tools/call",
                     "params": {"name": name, "arguments": args}}, timeout)


def poll(call_id, tries=12):
    for i in range(tries):
        time.sleep(4)
        d = call_raw("get_tool_result", {"call_id": call_id})
        t = text_of(d)
        print(f"--- poll {i+1} ---")
        print(t[:1500])
        if "still running" not in t.lower():
            return t
    return None


def main():
    dev, _ = dc._device_id()
    print("device:", dev)

    d = call_raw("read_file", {"path": "C:\\Users\\hitech\\dc-tmp\\debug.txt", "deviceId": dev})
    t = text_of(d)
    print("read_file initial:", t[:800])
    if "call_id=" in t:
        cid = t.split('call_id="', 1)[1].split('"', 1)[0]
        print("call_id:", cid)
        poll(cid)

    print("\n\n===== who_am_i =====")
    print(text_of(call_raw("who_am_i", {}))[:800])

    print("\n===== list_directory (dc-tmp) =====")
    d = call_raw("list_directory", {"path": "C:\\Users\\hitec\\dc-tmp", "deviceId": dev})
    t = text_of(d)
    print(t[:1200])
    if "call_id=" in t:
        cid = t.split('call_id="', 1)[1].split('"', 1)[0]
        poll(cid)


if __name__ == "__main__":
    main()
