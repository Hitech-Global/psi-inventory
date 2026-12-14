#!/usr/bin/env python3
"""Round 293f — 取出 app 容器内 4 个 DIFF 文件的内容（变量无关写法）。

PS 5.1 会把命令串里的 $f 当作 PowerShell 变量吃掉，所以这里逐文件写死路径，
并且不用任何 $ 变量。
"""

import base64
import contextlib
import io
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
import dc  # noqa: E402

OUT = "/tmp/r293_live"
FILES = [
    "test/ad-link-search.test.cjs",
    "test/brand-portal-principal.test.cjs",
    "test/skill-report-repository.test.cjs",
    "scripts/bootstrap-brand-portal-principal.cjs",
]


def main():
    os.makedirs(OUT, exist_ok=True)
    device, _ = dc._device_id()
    for rel in FILES:
        ps = (
            "Write-Output '### R293F ###'\n"
            f"docker exec shopee-analytics-app-1 sh -lc "
            f"'base64 -w0 /app/shopee-analytics/{rel}' 2>&1\n"
        )
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            dc.run_command(ps, device=device)
        out = buf.getvalue()
        b64 = []
        started = False
        for line in out.splitlines():
            s = line.strip()
            if s.startswith("### R293F ###"):
                started = True
                continue
            if not started:
                continue
            if s.startswith("[exit") or s.startswith("[超时"):
                break
            b64.append(s)
        try:
            data = base64.b64decode("".join(b64))
        except Exception as exc:
            print(f"{rel}: decode failed ({exc}); raw={out[:200]!r}")
            continue
        path = os.path.join(OUT, rel.replace("/", "__"))
        with open(path, "wb") as fh:
            fh.write(data)
        print(f"saved {rel}  {len(data)} bytes")


if __name__ == "__main__":
    main()
