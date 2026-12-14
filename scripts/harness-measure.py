#!/usr/bin/env python3
"""
量一量工装页面上的实际尺寸。

★ 截图只能看出「看不见」，
  而看不见的原因是「表格比窗口宽」还是「某一列太宽」，
  要数字才说得清。

用法： python3 scripts/harness-measure.py
"""

import json
import os
import subprocess
import sys
import time
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HARNESS = os.path.join(REPO, "shopee-analytics", ".harness")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PORT = 9334

EXPR = r"""
(() => {
  const modal = document.querySelector('.connections-modal');
  const wrap = document.querySelector('.apps-table-wrap');
  const table = document.querySelector('.apps-table');
  const heads = [...document.querySelectorAll('.apps-table thead th')];
  const cols = heads.map(th => ({
    text: (th.textContent || '').trim(),
    w: Math.round(th.getBoundingClientRect().width),
  }));
  const rows = [...document.querySelectorAll('.apps-table tbody tr')].slice(0, 3);
  const rowCells = rows.map(tr => [...tr.children].map(td => ({
    cls: td.className,
    w: Math.round(td.getBoundingClientRect().width),
  })));
  return JSON.stringify({
    modal: modal ? Math.round(modal.getBoundingClientRect().width) : null,
    wrap: wrap ? {
      client: wrap.clientWidth,
      scroll: wrap.scrollWidth,
      overflow: wrap.scrollWidth > wrap.clientWidth,
    } : null,
    table: table ? Math.round(table.getBoundingClientRect().width) : null,
    cols,
    rowCells,
  });
})()
"""


def main() -> int:
    profile = "/tmp/harness-measure-profile"
    subprocess.run(["rm", "-rf", profile], check=False)
    chrome = subprocess.Popen(
        [CHROME, "--headless=new", "--disable-gpu", "--no-sandbox",
         f"--remote-debugging-port={PORT}", f"--user-data-dir={profile}",
         "--no-first-run", "--no-default-browser-check",
         "--hide-scrollbars", "--window-size=1400,1080", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    time.sleep(4)
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=10) as r:
            targets = json.load(r)
        page = next(t for t in targets if t["type"] == "page")
        ws = page["webSocketDebuggerUrl"]
        import websocket
        conn = websocket.create_connection(ws, timeout=30)

        def call(method, params, mid):
            conn.send(json.dumps({"id": mid, "method": method, "params": params}))
            while True:
                msg = json.loads(conn.recv())
                if msg.get("id") == mid:
                    return msg

        call("Page.enable", {}, 1)
        call("Runtime.enable", {}, 2)
        call("Page.navigate", {"url": f"file://{HARNESS}/index.html#open"}, 3)
        time.sleep(3)
        result = call("Runtime.evaluate",
                      {"expression": EXPR, "returnByValue": True}, 4)
        value = result.get("result", {}).get("result", {}).get("value")
        print(value)
        conn.close()
    finally:
        chrome.terminate()
    return 0


if __name__ == "__main__":
    sys.exit(main())
