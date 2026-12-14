import hashlib, http.cookiejar, json, subprocess, sys, time, urllib.request, urllib.error, re
REPO="/Users/wwt46/WorkBuddy/2026-10-30-14-22-28"; TIP="846b906bf152f3b11177c127fc5ab6c715dc2a50"
BASE="https://analytics.hitechanalysis.top"; UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
def sh(c): return subprocess.run(c,capture_output=True).stdout.decode("utf-8","replace")
def blob(ref,path):
    ls=sh(["git","-C",REPO,"ls-tree",ref,"--",path]).strip()
    return sh(["git","-C",REPO,"cat-file","-p",ls.split()[2]]).encode("utf-8","surrogateescape") if ls else None
def sha(b): return hashlib.sha256(b).hexdigest()
jar=http.cookiejar.CookieJar(); op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
def req(p,timeout=60,attempts=5):
    for i in range(attempts):
        try:
            r=urllib.request.Request(BASE+p,headers={"User-Agent":UA,"Accept":"*/*"})
            with op.open(r,timeout=timeout) as resp: return resp.read(),resp.status
        except urllib.error.HTTPError as e: return e.read(),e.code
        except Exception as e:
            time.sleep(2+2*i)
    return None,None
req("/api/shopee-review/login","POST")  # placeholder
# real login
data=json.dumps({"username":"shopee_review","password":"ShopeeReview942249!Aa"}).encode()
r=urllib.request.Request(BASE+"/api/shopee-review/login",data=data,headers={"User-Agent":UA,"Content-Type":"application/json","Origin":BASE,"Referer":BASE+"/"},method="POST")
with op.open(r,timeout=60) as resp: print("login",resp.status)
tree=sh(["git","-C",REPO,"ls-tree","-r","--name-only",TIP,"--","shopee-analytics/web"]).split()
same=[];diff=[];missing=[]
for p in tree:
    name=p.split("shopee-analytics/web/")[1]; tb=blob(TIP,p)
    lb,st=req("/"+name)
    if lb is None: missing.append(name); continue
    if lb==tb: same.append(name)
    else: diff.append((name,len(tb),len(lb),sha(tb)[:12],sha(lb)[:12]))
print("tip web/ files:",len(tree),"| identical:",len(same),"| diff:",len(diff),"| missing:",len(missing))
for d in diff: print("  DIFF",d)
print("  missing:",missing)
