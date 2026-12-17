#!/usr/bin/env python3
"""Round 295 — DC 通道调试 5：看远端调用队列状态。"""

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


def main():
    # 打印所有工具名
    d = dc._post({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, 30)
    names = [t["name"] for t in d.get("result", {}).get("tools", [])]
    print("TOOLS:", names, flush=True)

    print("\n--- list_remote_tool_calls ---", flush=True)
    d = dc._post({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                  "params": {"name": "list_remote_tool_calls", "arguments": {}}}, 40)
    print(text_of(d)[:4000], flush=True)

    for tool in ("get_system_info", "get_config_value", "list_directory"):
        if tool in names:
            print(f"\n--- {tool} ---", flush=True)
            d = dc._post({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                          "params": {"name": tool, "arguments": {"path": "C:\\Users\\hitec\\dc-tmp", "key": "debug", "deviceId": dc._device_id()[0]}}}, 40)
            print(text_of(d)[:1200], flush=True)


if __name__ == "__main__":
    main()
