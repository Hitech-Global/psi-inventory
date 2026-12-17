#!/usr/bin/env python3
"""把一个文件分块传到 Windows 机器上。

远端命令的长度是有限的 —— 一整段 base64 塞进去会超时。
所以这里切成小块，一块一块写，最后拼起来。

用法：python3 scripts/transfer-to-device.py <本地文件> <远端路径>
"""

import base64
import importlib.util
import os
import sys
import time

CHUNK = 6000


def load_dc():
    here = os.path.dirname(os.path.abspath(__file__))
    spec = importlib.util.spec_from_file_location("dc", os.path.join(here, "dc.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    local_path, remote_path = sys.argv[1], sys.argv[2]
    dc = load_dc()

    with open(local_path, "rb") as fh:
        payload = fh.read()
    encoded = base64.b64encode(payload).decode("ascii")

    # 先清掉远端旧文件，免得两块旧新混在一起。
    dc.run_command(
        f"if (Test-Path '{remote_path}') {{ Remove-Item -Force '{remote_path}' }}",
        shell="powershell",
        timeout_ms=120000,
    )

    chunks = [encoded[i:i + CHUNK] for i in range(0, len(encoded), CHUNK)]
    for index, chunk in enumerate(chunks, start=1):
        script = (
            "$ErrorActionPreference='Stop'\n"
            f"$b64='{chunk}'\n"
            "$bytes=[Convert]::FromBase64String($b64)\n"
            f"[IO.File]::AppendAllBytes('{remote_path}', $bytes)\n"
            f"Write-Output ('CHUNK {index}/{len(chunks)} ' + (Get-Item '{remote_path}').Length)\n"
        )
        dc.run_command(script, shell="powershell", timeout_ms=150000)
        time.sleep(0.5)

    verify = (
        "$ErrorActionPreference='Stop'\n"
        f"$expected={len(payload)}\n"
        f"$actual=(Get-Item '{remote_path}').Length\n"
        "Write-Output ('SIZE ' + $actual + '/' + $expected)\n"
        "if ($actual -ne $expected) { throw 'size mismatch' }\n"
    )
    dc.run_command(verify, shell="powershell", timeout_ms=120000)
    print(f"transferred {len(payload)} bytes to {remote_path}")


if __name__ == "__main__":
    main()
