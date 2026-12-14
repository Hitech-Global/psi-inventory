#!/usr/bin/env python3
"""Round 295 — DC 通道恢复重试循环。

每轮发一条极轻的 start_process（写一个标记文件），轮询到成功/失败。
通道一恢复就打印 RECOVERED 并退出 0。
"""

import json
import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

MARK = "C:\\Users\\hitec\\dc-tmp\\r295-recover.txt"


def text_of(data):
    res = data.get("result", {})
    parts = [c.get("text", "") for c in res.get("content", []) if c.get("type") == "text"]
    return "\n".join(parts) if parts else json.dumps(res, ensure_ascii=False)


def tool(name, args, timeout=60):
    d = dc._post({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                  "params": {"name": name, "arguments": args}}, timeout)
    return text_of(d)


def try_once(dev, n):
    d = dc._post({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                  "params": {"name": "start_process", "arguments": {
                      "command": f'cmd /v:on /c "echo R295-OK-{n} > {MARK} & echo __EXIT__!ERRORLEVEL!>>{MARK}"',
                      "timeout_ms": 8000,
                      "deviceId": dev}}}, 60)
    txt = text_of(d)
    if "call_id=" not in txt:
        return False, txt[:200]
    cid = txt.split('call_id="', 1)[1].split('"', 1)[0]
    for _ in range(16):
        time.sleep(6)
        r = tool("get_tool_result", {"call_id": cid})
        low = r.lower()
        if "still executing" in low or "still running" in low:
            continue
        if "failed" in low:
            return False, r[:200]
        return True, r[:400]
    return False, "[轮询超时]"


def main():
    rounds = int(sys.argv[1]) if len(sys.argv) > 1 else 12
    dev, _ = dc._device_id()
    print(f"[recover] device={dev} rounds={rounds}", flush=True)
    for n in range(1, rounds + 1):
        try:
            ok, msg = try_once(dev, n)
        except Exception as exc:
            ok, msg = False, f"{type(exc).__name__}: {exc}"
        print(f"[recover] round {n}: {'OK' if ok else 'FAIL'} {msg}", flush=True)
        if ok:
            print("RECOVERED", flush=True)
            return 0
        time.sleep(45)
    print("NOT-RECOVERED", flush=True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
