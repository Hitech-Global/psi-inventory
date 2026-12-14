#!/usr/bin/env python3
"""把一个补丁文件传到 Windows 机器上。

比逐文件传快得多：一次传一个补丁，远端用 git apply 打上去。
补丁只含改动，不含整个文件。

用法：python3 scripts/transfer-patch-to-device.py <本地补丁> <远端补丁> <远端仓库根>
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
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    local_patch, remote_patch, remote_repo = sys.argv[1], sys.argv[2], sys.argv[3]
    dc = load_dc()

    with open(local_patch, "rb") as fh:
        payload = fh.read()
    encoded = base64.b64encode(payload).decode("ascii")

    # Each piece goes into its own file and the pieces are joined at the
    # end. Writing over a file works; appending to one does not — the
    # remote side waits for a line that never comes.
    pieces = [encoded[i:i + CHUNK] for i in range(0, len(encoded), CHUNK)]
    piece_paths = [f"{remote_patch}.{index}" for index in range(len(pieces))]
    for index, chunk in enumerate(pieces):
        script = (
            "$ErrorActionPreference='Stop'\n"
            f"$b64='{chunk}'\n"
            "$bytes=[Convert]::FromBase64String($b64)\n"
            f"[IO.File]::WriteAllBytes('{piece_paths[index]}', $bytes)\n"
            "Write-Output ('PIECE ' + '" + str(index) + "')\n"
        )
        dc.run_command(script, shell="powershell", timeout_ms=90000)

    join = (
        "$ErrorActionPreference='Stop'\n"
        "$parts = @()\n"
        f"$parts += Get-ChildItem '{remote_patch}.*' | Sort-Object Name\n"
        "$stream = [IO.File]::Create('" + remote_patch + "')\n"
        "foreach ($part in $parts) {\n"
        "  $bytes = [IO.File]::ReadAllBytes($part.FullName)\n"
        "  $stream.Write($bytes, 0, $bytes.Length)\n"
        "  Remove-Item -Force $part.FullName\n"
        "}\n"
        "$stream.Close()\n"
        "Write-Output ('JOINED ' + (Get-Item '" + remote_patch + "').Length)\n"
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

    # Apply it. The repository has one untracked probe file; a patch that
    # adds a file of the same name is refused by git, so it is removed
    # first — it is the very file this patch carries.
    apply_script = (
        "$ErrorActionPreference='Continue'\n"
        f"cd '{remote_repo}'\n"
        "if (Test-Path 'shopee-analytics/scripts/probe-erp-capability.cjs') "
        "{ Remove-Item -Force 'shopee-analytics/scripts/probe-erp-capability.cjs' }\n"
        f"git apply --whitespace=nowarn '{remote_patch}'\n"
        "Write-Output ('APPLY exit ' + $LASTEXITCODE)\n"
        "git status --short\n"
    )
    dc.run_command(apply_script, shell="powershell", timeout_ms=180000)


if __name__ == "__main__":
    main()
