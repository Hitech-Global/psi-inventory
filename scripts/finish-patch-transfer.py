#!/usr/bin/env python3
"""补传补丁里还没到远端的那几块，然后拼起来。

用法：python3 scripts/finish-patch-transfer.py <本地补丁> <远端补丁>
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


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    local_patch, remote_patch = sys.argv[1], sys.argv[2]
    dc = load_dc()

    with open(local_patch, "rb") as fh:
        payload = fh.read()
    encoded = base64.b64encode(payload).decode("ascii")
    pieces = [encoded[i:i + CHUNK] for i in range(0, len(encoded), CHUNK)]

    for index, chunk in enumerate(pieces):
        path = f"{remote_patch}.{index}"
        exists = dc.run_command(
            f"if (Test-Path '{path}') {{ (Get-Item '{path}').Length }} else {{ 'MISSING' }}",
            shell="powershell",
            timeout_ms=90000,
        )
        if str(exists).strip().splitlines()[-1] != "MISSING":
            print(f"块 {index} 已在远端，跳过")
            continue
        script = (
            "$ErrorActionPreference='Stop'\n"
            f"$b64='{chunk}'\n"
            "$bytes=[Convert]::FromBase64String($b64)\n"
            f"[IO.File]::WriteAllBytes('{path}', $bytes)\n"
            "Write-Output ('PIECE ' + '" + str(index) + "')\n"
        )
        dc.run_command(script, shell="powershell", timeout_ms=90000)
        print(f"块 {index} 已补传")

    # The pieces are named with a number, and the file system hands them
    # over in the order of the names — so ".10" would come before ".2".
    # They are put back in the order the numbers say.
    join = (
        "$ErrorActionPreference='Stop'\n"
        "$base = '" + remote_patch + "'\n"
        "$parts = @(Get-ChildItem ($base + '.*'))\n"
        "$ordered = @()\n"
        "for ($i = 0; $i -lt $parts.Count; $i++) {\n"
        "  $number = [int]($parts[$i].Name.Substring($base.Length + 1))\n"
        "  $ordered += ,@($number, $parts[$i])\n"
        "}\n"
        "$sorted = $ordered | Sort-Object { $_[0] }\n"
        "$stream = [IO.File]::Create($base)\n"
        "foreach ($entry in $sorted) {\n"
        "  $bytes = [IO.File]::ReadAllBytes($entry[1].FullName)\n"
        "  $stream.Write($bytes, 0, $bytes.Length)\n"
        "  Remove-Item -Force $entry[1].FullName\n"
        "}\n"
        "$stream.Close()\n"
        "Write-Output ('JOINED ' + (Get-Item $base).Length)\n"
    )
    dc.run_command(join, shell="powershell", timeout_ms=180000)

    verify = (
        "$ErrorActionPreference='Stop'\n"
        f"$expected={len(payload)}\n"
        f"$actual=(Get-Item '{remote_patch}').Length\n"
        "Write-Output ('PATCH ' + $actual + '/' + $expected)\n"
        "if ($actual -ne $expected) { throw 'size mismatch' }\n"
    )
    dc.run_command(verify, shell="powershell", timeout_ms=90000)


if __name__ == "__main__":
    main()
