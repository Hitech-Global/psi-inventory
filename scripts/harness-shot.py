#!/usr/bin/env python3
"""
用 Chrome 的 CDP 截本地工装的图。

★ 不装 Playwright —— 本机已有 Chrome，
  直接起一个带调试端口的实例，用 CDP 的 Page.captureScreenshot 就够了。

用法：
  python3 scripts/harness-shot.py <输出png> [--width 1400] [--height 1000] [--click]
"""

import base64
import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HARNESS = os.path.join(REPO, "shopee-analytics", ".harness")
PORT = 3099
CDP_PORT = 9333
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def free(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.6)
        return s.connect_ex(("127.0.0.1", port)) != 0


def wait_port(port: int, timeout: float = 25.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if not free(port):
            return True
        time.sleep(0.25)
    return False


def cdp(ws_url: str, method: str, params: dict, session_id: str = None) -> dict:
    """走一次 WebSocket。返回第一条匹配的答复。"""
    import websocket  # websocket-client

    ws = websocket.create_connection(ws_url, timeout=30)
    try:
        message = {"id": 1, "method": method, "params": params}
        if session_id:
            message["sessionId"] = session_id
        ws.send(json.dumps(message))
        while True:
            reply = json.loads(ws.recv())
            if reply.get("id") == 1:
                return reply
    finally:
        ws.close()


def main() -> int:
    output = sys.argv[1] if len(sys.argv) > 1 else os.path.join(REPO, "outputs", "harness.png")
    width = 1400
    height = 1000
    click = False
    for arg in sys.argv[2:]:
        if arg.startswith("--width="):
            width = int(arg.split("=", 1)[1])
        elif arg.startswith("--height="):
            height = int(arg.split("=", 1)[1])
        elif arg == "--click":
            click = True

    os.makedirs(os.path.dirname(output), exist_ok=True)

    # ── 静态服务 ──────────────────────────────────────────────
    server = None
    if free(PORT):
        server = subprocess.Popen(
            [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
            cwd=HARNESS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    if not wait_port(PORT, 20):
        print("✗ 静态服务没起来", flush=True)
        return 1

    # ── Chrome ───────────────────────────────────────────────
    profile = "/tmp/harness-chrome-profile"
    shutil.rmtree(profile, ignore_errors=True)
    chrome = None
    if free(CDP_PORT):
        chrome = subprocess.Popen(
            [CHROME, "--headless=new", f"--remote-debugging-port={CDP_PORT}",
             "--remote-allow-origins=*",
             f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
             "--hide-scrollbars", "--force-device-scale-factor=2",
             f"--window-size={width},{height}", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    if not wait_port(CDP_PORT, 25):
        print("✗ Chrome 没起来", flush=True)
        return 1

    try:
        import websocket  # noqa: F401
    except ImportError:
        print("✗ 缺 websocket-client（pip3 install websocket-client）", flush=True)
        return 1

    with urllib.request.urlopen(f"http://127.0.0.1:{CDP_PORT}/json/list", timeout=10) as response:
        targets = json.load(response)
    page = next((t for t in targets if t.get("type") == "page"), None)
    if not page:
        print("✗ 没有可用的页面", flush=True)
        return 1

    ws_url = page["webSocketDebuggerUrl"]
    cdp(ws_url, "Page.enable", {})
    cdp(ws_url, "Page.navigate", {"url": f"http://127.0.0.1:{PORT}/index.html"})
    time.sleep(2.0)

    if click:
        cdp(ws_url, "Runtime.evaluate", {
            "expression": "document.getElementById('harnessOpen').click()",
        })
        time.sleep(2.0)

    shot = cdp(ws_url, "Page.captureScreenshot", {"format": "png", "captureBeyondViewport": True})
    data = shot.get("result", {}).get("data")
    if not data:
        print("✗ 没截到图", flush=True)
        print(json.dumps(shot)[:800], flush=True)
        return 1
    with open(output, "wb") as handle:
        handle.write(base64.b64decode(data))
    print(f"✅ {output}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
