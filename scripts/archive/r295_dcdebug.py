#!/usr/bin/env python3
"""Round 295 — DC 通道调试：列出可用工具并逐个试。"""

import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402


def raw(method, params, timeout=60):
    return dc._post({"jsonrpc": "2.0", "id": 9, "method": method, "params": params}, timeout)


def show(label, data, limit=2500):
    s = json.dumps(data, ensure_ascii=False, indent=2)
    if len(s) > limit:
        s = s[:limit] + "\n...[truncated]"
    print(f"\n===== {label} =====\n{s}")


def main():
    dev, _ = dc._device_id()
    print("device:", dev)

    show("tools/list", raw("tools/list", {}))

    show("start_process", raw("tools/call", {
        "name": "start_process",
        "arguments": {
            "command": "cmd /c echo DC-DEBUG-OK > C:\\Users\\hitec\\dc-tmp\\debug.txt",
            "timeout_ms": 8000,
            "deviceId": dev,
        },
    }))

    show("read_file", raw("tools/call", {
        "name": "read_file",
        "arguments": {"path": "C:\\Users\\hitec\\dc-tmp\\debug.txt", "deviceId": dev},
    }))

    show("list_directory", raw("tools/call", {
        "name": "list_directory",
        "arguments": {"path": "C:\\Users\\hitec\\dc-tmp", "deviceId": dev},
    }))


if __name__ == "__main__":
    main()
