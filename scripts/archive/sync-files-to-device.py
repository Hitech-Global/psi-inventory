#!/usr/bin/env python3
"""把本地的文件逐个写到 Windows 机器上的同一个相对位置。

远端命令的长度是有限的 —— 一整段 base64 塞进去会超时。
所以这里一个文件一块地传，每块一次远端调用。

用法：python3 scripts/sync-files-to-device.py <仓库根> <远端根> <文件...>
"""

import base64
import importlib.util
import os
import sys

CHUNK = 6000


def load_dc():
    here = os.path.dirname(os.path.abspath(__file__))
    spec = importlib.util.spec_from_file_location("dc", os.path.join(here, "dc.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def transfer_file(dc, local_path, remote_path):
    """One file, in as few remote calls as the command length allows."""
    with open(local_path, "rb") as fh:
        payload = fh.read()
    encoded = base64.b64encode(payload).decode("ascii")

    # Clear the old file first, so a new chunk cannot mix with an old one.
    dc.run_command(
        f"if (Test-Path '{remote_path}') {{ Remove-Item -Force '{remote_path}' }}",
        shell="powershell",
        timeout_ms=90000,
    )

    chunks = [encoded[i:i + CHUNK] for i in range(0, len(encoded), CHUNK)]
    for chunk in chunks:
        script = (
            "$ErrorActionPreference='Stop'\n"
            f"$b64='{chunk}'\n"
            "$bytes=[Convert]::FromBase64String($b64)\n"
            f"[IO.File]::AppendAllBytes('{remote_path}', $bytes)\n"
            # The remote side waits for a line to come back, so it has to be
            # given one — otherwise the call hangs until it times out.
            "Write-Output 'CHUNK'\n"
        )
        dc.run_command(script, shell="powershell", timeout_ms=90000)

    verify = (
        "$ErrorActionPreference='Stop'\n"
        f"$expected={len(payload)}\n"
        f"$actual=(Get-Item '{remote_path}').Length\n"
        "Write-Output ('OK ' + '" + remote_path + "' + ' ' + $actual + '/' + $expected)\n"
        "if ($actual -ne $expected) { throw 'size mismatch' }\n"
    )
    dc.run_command(verify, shell="powershell", timeout_ms=90000)


def main():
    if len(sys.argv) < 4:
        raise SystemExit(__doc__)
    local_root, remote_root = sys.argv[1], sys.argv[2]
    files = sys.argv[3:]
    dc = load_dc()

    for relative in files:
        local_path = os.path.join(local_root, relative)
        remote_path = remote_root + "\\" + relative.replace("/", "\\")
        transfer_file(dc, local_path, remote_path)


if __name__ == "__main__":
    main()
