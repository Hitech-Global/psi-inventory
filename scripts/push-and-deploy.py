#!/usr/bin/env python3
"""
push → 等 CI 绿 → 立刻部署到生产机。

★ 为什么要有这个脚本
  生产机上有一个 SYSTEM 计划任务，每 5 分钟自己部署一次。
  但那是「最多等 5 分钟」—— 推完代码不能马上看到线上更新。
  这个脚本把整条链路串起来：推代码 → 等 CI 绿 → 立刻触发部署，
  全程在本地一条命令跑完，不需要人盯着。

★ 为什么必须等 CI 绿
  auto-deploy.ps1 有一道 CI 门槛：只有「精确到这一个 SHA」的 push 事件
  CI 跑绿了才允许部署。没绿就 defer（什么都不做，退出 0）。
  所以不等 CI 直接部署 = 白跑一趟。脚本在这里轮询 GitHub API 等它绿。

★ 为什么走 DC 触发而不是直接跑
  auto-deploy.ps1 自己负责「解析目标提交 → 下载归档 → 同步 → 重建 → 验证」，
  而且全程持有 runtime/auto-deploy.lock。DC 只是**触发者**，
  这样生产机那把锁仍然有效 —— 万一计划任务同时在跑，它会看到锁被占用而跳过。

★ 今天踩过的坑（都固化在这里了，别再踩一遍）
  ① github.com 的可达 IP 每次都变，且常常一个都不通；
     而 api.github.com 一直是通的。⇒ 必须**实测**出可达 IP 再 push。
  ② HTTP/2 的多路复用会被跨境链路中途重置（"HTTP2 framing layer" /
     "Empty reply from server"）⇒ 强制 http.version=HTTP/1.1。
  ③ 环境里的代理（WorkBuddy 注入的 127.0.0.1:64990）对 github.com 返回 502 ⇒ 绕过代理。
  ④ git 增量取码今天超时过（300 秒）；归档路径虽慢但有 codeload 备用 DNS 兜底
     ⇒ 默认走 archive，与计划任务保持一致。

用法
  python3 scripts/push-and-deploy.py                # 推送 + 等 CI + 立即部署
  python3 scripts/push-and-deploy.py --no-push      # 只等 CI + 立即部署（代码已推过）
  python3 scripts/push-and-deploy.py --force        # 强制重新部署（即使 commit 没变）
  python3 scripts/push-and-deploy.py --ci-timeout 900   # CI 最多等多久（默认 600 秒）
"""

import argparse
import base64
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BRANCH = "fix/shopee-brand-portal-modern-oauth-20261027"
GITHUB = "https://api.github.com"
REPO = "Hitech-Global/psi-inventory"
CI_WORKFLOW = "shopee-analytics-ci.yml"

# 代理必须绕开：WorkBuddy 注入的代理对 github.com 返回 502。
PROXY_ENV = ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy")


def log(msg):
    print(msg, flush=True)


# ── 找一个真正连得上的 github.com IP ───────────────────────────────
# GitHub 的公网 IP 会变，DNS 解析结果在几个地址之间摇摆，而且常常一个都不通。
# ClashX 开着时 DNS 还会被劫持成 fake-ip（198.18.x.x）—— 那条路依赖 ClashX 在跑。
# ⇒ 候选 = 动态解析 + 已知真实 IP 池，**逐个实测**，谁通用谁。
KNOWN_GITHUB_IPS = (
    "20.247.166.64",   # 亚太节点，今天多次实测可用
    "20.205.243.166",  # 亚太节点
    "140.82.116.4",    # 常见 GitHub A 记录
    "20.27.177.113",   # 常见 GitHub A 记录
    "20.205.243.166",
    "140.82.114.3",
)


def resolve_github_ips():
    """从多个 DNS 源解析 github.com，合并去重（含已知 IP 池）。

    ★ DNS 给的地址常常连不通 —— 中国大陆的解析结果在几个 IP 之间摇摆，
      而且每个都不一定可用。所以解析结果只当**候选**，必须逐个实测。
    """
    ips = []
    for server in ("223.5.5.5", "119.29.29.29", "8.8.8.8", "1.1.1.1"):
        try:
            out = subprocess.run(
                ["dig", "+short", "github.com", "@" + server],
                capture_output=True, text=True, timeout=12,
            ).stdout
            for line in out.splitlines():
                line = line.strip()
                if re.match(r"^\d{1,3}(\.\d{1,3}){3}$", line) and line not in ips:
                    ips.append(line)
        except (OSError, subprocess.SubprocessError):
            continue
    try:
        for info in socket.getaddrinfo("github.com", 443, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    for ip in KNOWN_GITHUB_IPS:
        if ip not in ips:
            ips.append(ip)
    return ips


def ip_reachable(ip, timeout=12):
    """实测这个 IP 能不能真的握上手（curl --resolve 保持 SNI 与证书校验）。"""
    try:
        result = subprocess.run(
            ["curl", "-s", "-m", str(timeout), "--noproxy", "*",
             "--resolve", "github.com:443:" + ip,
             "-o", os.devnull, "-w", "%{http_code}", "https://github.com/"],
            capture_output=True, text=True, timeout=timeout + 5,
        )
        return result.stdout.strip() not in ("", "000")
    except (OSError, subprocess.SubprocessError):
        return False


def system_dns_works(timeout=12):
    """不指定 --resolve，让系统自己解析（ClashX fake-ip 模式下它会代理转发）。"""
    try:
        result = subprocess.run(
            ["curl", "-s", "-m", str(timeout), "--noproxy", "*",
             "-o", os.devnull, "-w", "%{http_code}", "https://github.com/"],
            capture_output=True, text=True, timeout=timeout + 5,
        )
        return result.stdout.strip() not in ("", "000")
    except (OSError, subprocess.SubprocessError):
        return False


def pick_reachable_ip():
    for ip in resolve_github_ips():
        log("  探测 %s …" % ip)
        if ip_reachable(ip):
            log("  ✓ 可达：%s" % ip)
            return ip
    return None


# ── 推送 ───────────────────────────────────────────────────────────
def git_push(ip=None):
    """ip=None 表示用系统 DNS（ClashX fake-ip 模式下同样能通）。"""
    env = dict(os.environ)
    for key in PROXY_ENV:
        env.pop(key, None)
    cmd = ["git", "-c", "http.version=HTTP/1.1",
           "-c", "http.proxy=", "-c", "https.proxy="]
    if ip:
        cmd += ["-c", "http.curloptResolve=github.com:443:" + ip]
    cmd += ["push", "origin", "HEAD:refs/heads/" + BRANCH]
    log("  $ git push（取码地址：%s）" % (ip or "系统 DNS"))
    result = subprocess.run(cmd, cwd=REPO_ROOT, env=env,
                            capture_output=True, text=True, timeout=600)
    sys.stdout.write(result.stdout)
    sys.stderr.write(result.stderr)
    return result.returncode == 0


# ── 等 CI ──────────────────────────────────────────────────────────
def api_get(path):
    req = urllib.request.Request(GITHUB + path, headers={"User-Agent": "push-and-deploy"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=30) as response:
        return json.loads(response.read().decode("utf-8"))


def wait_for_ci(sha, timeout):
    """等到「精确这一个 SHA」的 push 事件 CI 跑绿。

    ★ 必须按 head_sha 精确匹配，不能取分支上「最近一次绿的运行」——
      那可能是另一个 commit 的绿，会部署未经本次测试的代码。
    """
    deadline = time.time() + timeout
    path = "/repos/%s/actions/workflows/%s/runs?head_sha=%s&event=push&per_page=10" % (
        REPO, CI_WORKFLOW, sha)
    last_note = ""
    while time.time() < deadline:
        try:
            data = api_get(path)
        except (urllib.error.URLError, OSError, json.JSONDecodeError) as exc:
            note = "查询失败：%s" % exc
            if note != last_note:
                log("  %s" % note)
                last_note = note
            time.sleep(15)
            continue
        runs = data.get("workflow_runs", [])
        run = next((r for r in runs if r.get("head_sha") == sha and r.get("event") == "push"), None)
        if run is None:
            note = "还没有这个 SHA 的 CI 运行"
            if note != last_note:
                log("  %s…" % note)
                last_note = note
        elif run.get("status") != "completed":
            note = "CI 运行中（%s）" % run.get("status")
            if note != last_note:
                log("  %s…" % note)
                last_note = note
        elif run.get("conclusion") == "success":
            log("  ✓ CI 绿")
            return True
        else:
            log("  ✗ CI 结论是 %s —— 不部署" % run.get("conclusion"))
            return False
        time.sleep(10)
    log("  ✗ 等 CI 超时（%d 秒）" % timeout)
    return False


# ── 部署 ──────────────────────────────────────────────────────────
def deploy(force):
    cmd = [sys.executable, os.path.join(REPO_ROOT, "scripts", "dc-deploy.py"),
           "--source-mode", "archive"]
    if force:
        cmd.append("--force")
    log("  $ " + " ".join(cmd[1:]))
    env = dict(os.environ)
    env.setdefault("DC_TIMEOUT_MS", "120000")
    env.setdefault("DC_WAIT_SECONDS", "1500")
    result = subprocess.run(cmd, cwd=REPO_ROOT, env=env)
    return result.returncode == 0


def main():
    parser = argparse.ArgumentParser(description="push → 等 CI 绿 → 立即部署")
    parser.add_argument("--no-push", action="store_true", help="代码已推过，只等 CI + 部署")
    parser.add_argument("--force", action="store_true", help="强制重新部署（即使 commit 没变）")
    parser.add_argument("--ci-timeout", type=int, default=600, help="等 CI 的秒数上限（默认 600）")
    args = parser.parse_args()

    sha = subprocess.run(["git", "rev-parse", "HEAD"], cwd=REPO_ROOT,
                         capture_output=True, text=True).stdout.strip()
    log("▸ 本地 HEAD：%s  %s" % (sha[:8], subprocess.run(
        ["git", "log", "-1", "--format=%s"], cwd=REPO_ROOT,
        capture_output=True, text=True).stdout.strip()))

    if not args.no_push:
        log("▸ 推送…")
        ip = pick_reachable_ip()
        if ip:
            if not git_push(ip):
                log("✗ 推送失败")
                return 2
        else:
            # 一个 IP 都不通 —— 试试用系统 DNS（ClashX fake-ip 模式下它会代理转发）。
            log("  没有实测可达的 IP，改用系统 DNS…")
            if not system_dns_works():
                log("✗ github.com 完全连不上（IP 与系统 DNS 都不通）")
                log("  过几分钟再试 —— 这个 IP 会变。")
                return 2
            if not git_push(None):
                log("✗ 推送失败")
                return 2
        log("  ✓ 已推送")

    log("▸ 等 CI 绿（最多 %d 秒）…" % args.ci_timeout)
    if not wait_for_ci(sha, args.ci_timeout):
        log("✗ CI 没绿，不部署（auto-deploy 也会拒绝这个 commit）")
        return 1

    log("▸ 立即部署到生产机…")
    if not deploy(args.force):
        log("✗ 部署失败")
        return 1
    log("✓ 完成")
    return 0


if __name__ == "__main__":
    sys.exit(main())
