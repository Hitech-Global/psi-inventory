#!/usr/bin/env python3
"""Round 295 — DC 通道调试 3：逐步 trace run_command。"""

import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import r295_dcfix  # noqa: E402

dc = r295_dcfix.install()


def main():
    dev, _ = dc._device_id()
    print("device:", dev, flush=True)

    out_file = r"C:\Users\hitech\dc-tmp\trace-out.txt"
    print("write via write_file...", flush=True)
    t0 = time.time()
    r = dc.call("write_file", {
        "path": out_file,
        "content": "DC-TRACE-OK\n__EXIT__0\n",
        "deviceId": dev,
    })
    print(f"  write_file -> {r[:400]!r}  ({time.time()-t0:.1f}s)", flush=True)

    print("read_file...", flush=True)
    t0 = time.time()
    r = dc.call("read_file", {"path": out_file, "deviceId": dev})
    print(f"  read_file -> {r[:600]!r}  ({time.time()-t0:.1f}s)", flush=True)

    print("start_process (echo)", flush=True)
    t0 = time.time()
    r = dc.call("start_process", {
        "command": "cmd /c echo DC-START-OK",
        "timeout_ms": 8000,
        "deviceId": dev,
    })
    print(f"  start_process -> {r[:500]!r}  ({time.time()-t0:.1f}s)", flush=True)


if __name__ == "__main__":
    main()
