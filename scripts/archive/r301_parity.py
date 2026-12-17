#!/usr/bin/env python3
"""Round 301 — 容器全量对账（只读，带重试）。

比 tip 全部受管文件 vs 容器内实际文件 sha256。
app/worker 由 tip 源码构建，理论上应全等；oauth 是 12-02 旧镜像，
需靠「require 闭包不含变更文件」证明不落后。
"""
import base64, contextlib, io, json, os, subprocess, sys, time
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0,os.path.join(REPO,"scripts")); import dc  # noqa
BRANCH="fix/shopee-brand-portal-modern-oauth-20261027"
INNER="/app/shopee-analytics"
CONTAINERS=["shopee-analytics-app-1","shopee-analytics-worker-1","shopee-analytics-oauth-1"]
INNER_SH=("cd "+INNER+" || exit 1\n"
 "find . -type f | LC_ALL=C sort | while IFS= read -r f; do\n"
 "  s=$(sha256sum \"$f\" | cut -d' ' -f1)\n"
 "  printf '%s %s\\n' \"$s\" \"${f#./}\"\n"
 "done\n")
def sh(c): return subprocess.run(c,shell=True,capture_output=True,text=True).stdout
def run_dc(command,timeout_ms=240000):
    buf=io.StringIO()
    with contextlib.redirect_stdout(buf): dc.run_command(command,device=DEV,timeout_ms=timeout_ms)
    return buf.getvalue()
def container_shas(c):
    blob=base64.b64encode(INNER_SH.encode()).decode()
    cmd='docker exec {c} sh -c "echo {b} | base64 -d | sh"'.format(c=c,b=blob)
    last=""
    for attempt in range(1,6):
        try:
            out=run_dc(cmd,timeout_ms=300000)
        except Exception as e:
            out=""; print(f"    [dc retry {attempt}] {type(e).__name__}",flush=True); time.sleep(8); continue
        r={}
        for line in out.splitlines():
            line=line.strip()
            if " " not in line: continue
            sha,_,path=line.partition(" ")
            if len(sha)==64 and path: r[path]=sha
        if r: return r,out
        print(f"    [dc retry {attempt}] empty result, out[:120]={out[:120]!r}",flush=True)
        last=out; time.sleep(8)
    return {},last
def ref_manifest(ref):
    names=sh(f"git -C {REPO} ls-tree -r --name-only {ref} -- shopee-analytics").split()
    mf={}
    for n in names:
        if "/deploy/desktop/runtime/" in n or n.endswith(".dump"): continue
        s=sh(f'git -C {REPO} show "{ref}:{n}" | shasum -a 256 | cut -d" " -f1').strip()
        if s: mf[n.split("shopee-analytics/",1)[1]]=s
    return mf
def main():
    global DEV
    DEV,_=dc._device_id()
    tip=sh(f"git -C {REPO} rev-parse origin/{BRANCH}").strip()
    print(f"[parity301] tip={tip}",flush=True)
    mf=ref_manifest(f"origin/{BRANCH}")
    print(f"[parity301] 受管文件 {len(mf)}",flush=True)
    res={"tip":tip,"ref_files":len(mf),"containers":{}}
    for c in CONTAINERS:
        live,raw=container_shas(c)
        diffs=[];missing=[]
        for n,s in mf.items():
            if n not in live: missing.append(n)
            elif live[n]!=s: diffs.append({"file":n,"tip":s,"live":live[n]})
        extra=[n for n in live if n not in mf]
        e={"live_count":len(live),"match":len(live)-len(diffs)-len([m for m in missing if m in live]),
           "diff":diffs[:60],"diff_count":len(diffs),"missing":missing[:60],"missing_count":len(missing),
           "extra_count":len(extra),"extra":extra[:30]}
        res["containers"][c]=e
        print(f"  {c}: live={len(live)} diff={len(diffs)} missing={len(missing)} extra={len(extra)}",flush=True)
        for d in diffs[:60]: print(f"      DIFF {d['file']} tip={d['tip'][:12]} live={d['live'][:12]}",flush=True)
        for m in missing[:60]: print(f"      MISS {m}",flush=True)
    out=os.path.join(REPO,"..","r301_parity_out.json")
    json.dump(res,open(out,"w"),indent=2,ensure_ascii=False)
    print(f"[parity301] written {out}",flush=True)
if __name__=="__main__": main()
