# 亚洲边缘中转（Asia Edge Relay）

> 2026-12-15 立项并修复。本文档记录 Cloudflare Tunnel 502 的**真实根因**、现行架构、
> 运维手册，以及当晚踩过的所有坑。**动手改之前请先读完「三个真相」。**

```
中国侧可达率：0%  →  100%（实测 40/40 全通）
```

---

## 1. 分支约定

| 分支 | 用途 | 谁推 |
|---|---|---|
| `fix/shopee-brand-portal-modern-oauth-20261027` | **业务开发 + 部署分支**（`deploy-once.ps1` 监听这条） | 业务开发会话 |
| `ops/asia-edge-relay-20261215` | **隧道 / 边缘中转相关的一切改动** | 隧道维护会话 |

**为什么分开**：`deploy-once.ps1` 的 `$Branch` 指向 fix 分支，那条分支上业务提交很频繁。
两个会话往同一条 ref 推，会不断触发 `fetch + rebase`（当晚 rebase 了 4 次），
rebase 冲突时还容易把对方的改动踩掉。

**注意**：
- 部署分支**不改成**新分支 —— 新分支同样会被推，还是会互相踩。
- 当晚的修复**同时存在于两条分支**，所以部署从始至终都带着修复。
- 隧道改动落在新分支后，需要时再 cherry-pick 回 fix 分支（内容一致时 git 会识别）。

---

## 2. 现行架构

```
生产机 (深圳电信 14.127.7.157)              香港 VPS (47.82.102.145)
  cloudflared (config.yml)                    cloudflared --token 方式
  ingress 3090 / 3091  ──┐                    ingress 3090 / 3091（读云端）
  本地 3090 = 应用          │                    本地 3090/3091 来自 ↓
  本地 3091 = 飞书 OAuth    │                          生产机的 ssh -R 反向隧道
       ↑                   │
       └───── ssh -R 3090:127.0.0.1:3090 ────────┘
                    3091:127.0.0.1:3091

  tunnel: ec9f0c49-b503-4425-8ef8-bd7f0111847b (edge-relay)
  DNS: analytics/auth.hitechanalysis.top → CNAME → 该 tunnel（proxied）
```

### 各组件职责

| 组件 | 位置 | 作用 |
|---|---|---|
| `config-production.yml` | 生产机 `C:\cloudflared\.cloudflared\config.yml` | 生产机 connector 配置（纯 ASCII） |
| `config-asia.yml` | 香港 `/root/.cloudflared/config.yml` | 香港 connector 配置（纯 ASCII） |
| `keep-tunnel.ps1` | 生产机 `C:\cloudflared\` | 守护生产机 connector；**启动时必须带 DoH 参数** |
| `tunnel-relay.ps1` | 生产机 `C:\cloudflared\` | 建立 ssh -R 反向隧道（远端 3090/3091） |
| `tunnel-relay-keeper.ps1` | 生产机 `C:\cloudflared\` | 每分钟保活隧道；隧道不通时停掉香港 connector（消除毒源） |
| `install-cloudflared-asia.sh` | 香港 | 中转机侧安装脚本（幂等） |
| `reset-edge.ps1` | 生产机 `C:\cloudflared\` | 应急：清边缘缓存的死路由 |

### 香港侧为什么用 `--token` 方式

**每个 connector 启动都会把本地 `config.yml` 上报到云端**（Cloudflare API 里
`source: "local"`，`version` 一路上涨）。两个 connector 若 ingress 不一致就互相覆盖，
边缘拿到哪份配置就转哪份源站 ⇒ 拿到不通的那份就是 EOF ⇒ 502。

`--token` 方式下香港的 cloudflared **不读本地 config**，只读云端 ⇒ **永不覆盖云端**。

---

## 3. 三个真相（2026-12-15 实测）

### 真相 ①：DNS 污染 ⇒ connector 重启就起不来

生产机（深圳电信）的 DNS 对 `region1/region2.v2.argotunnel.com` 和 `api.cloudflare.com`
**只返回 IPv6**（`2606:4700:a0::7` 等），而这条线路的 **IPv6 7844/443 是被封的**
（IPv4 的 7844 全部通）。所有公共 DNS（阿里 / 腾讯 / Cloudflare / Google）返回的都是
同一个 IPv6 地址 ⇒ 这是**污染**，不是解析器好坏的问题。

**症状**：任何新启动的 cloudflared 都是 `est=0 / reg=0`，日志停在 `Starting tunnel` +
`Settings`，连 precheck 都不打印。

**修法**（两个都要）：
1. 命令行加 DoH：`--proxy-dns --proxy-dns-address https://dns.alidns.com/dns-query`
   - 阿里 DoH 国内 443 可达；**Cloudflare 自己的 `api.cloudflare.com:443` 从生产机不通**，
     所以 features 请求只能靠 DoH 才拿得到 A 记录。
   - ⚠ 这两个参数**只能走命令行**。写进 `config.yml` 在 2026.12.0 上不生效，
     反而让配置解析异常。
2. hosts 钉 IPv4 兜底（见 §6 的 ASCII 警告）：
   ```
   198.41.192.107 region1.v2.argotunnel.com
   198.41.200.113 region2.v2.argotunnel.com
   104.18.24.129  update.argotunnel.com
   ```

### 真相 ②：两个 connector 互相覆盖 ingress 配置

见 §2「香港侧为什么用 --token 方式」。**这是当晚 502 反复出现的架构性根因。**

判定方法：`GET /accounts/{acct}/cfd_tunnel/{tid}/configurations` 看 `source` 与 `version`。
`source=local` 就说明被本地配置覆盖了。

### 真相 ③：边缘缓存了指向死 connector 的路由

Cloudflare 边缘会把 hostname → connector 的映射缓存下来。connector 一死，
那个边缘就持续 502，直到缓存过期。

**换一个新的 tunnel id** 是最干脆的解法（新 id 在边缘没有任何历史），
`cloudflared tunnel route dns --overwrite-dns <new-id> <hostname>` 即可改 CNAME。

**附：边缘落点的判定** —— `cf-ray` 响应头尾部就是边缘机房代码：
`NRT`=东京 `HKG`=香港 `AMS`=阿姆斯特丹 `LAX`=洛杉矶 `SJC`=圣何塞 `SIN`=新加坡。

⚠ **同一台机器的 cf-ray 会变**（anycast 按负载切换），所以「我这边能通」不等于
「所有人都能通」—— 必须多测几次看落点分布。

---

## 4. 502 的识别特征

- 响应体**只有 16 字节** `error code: 502`（Cloudflare **边缘**的连接失败页）
- 响应头 `server: cloudflare` + `cf-ray: xxx-XXX`
- 而源站的错误页是完整 HTML（几百字节）
- 同一时刻有的路径 200、有的 502；同一路径前后变 —— 典型的边缘路由问题

**判定**：因为 `/api/shopee-analytics/health` 挂在**登录墙之外**，应用不可能对它返回 502
⇒ **502 一定来自 Cloudflare 边缘，不是我们的代码**。

---

## 5. 日常运维

### 看状态

```bash
# 生产机 connector 的连接与注册
Get-Content C:\cloudflared\tunnel.err.log -Tail 20 | Select-String 'Registered tunnel|location='
Get-NetTCPConnection -OwningProcess (Get-Process cloudflared).Id -State Established |
  Where-Object { $_.RemotePort -eq 7844 }

# 隧道健康（真走一遍转发，不只看进程）
Get-Content C:\cloudflared\tunnel-relay.log -Tail 5

# 中转机：connector 是否活着、连到哪些边缘
ssh -i <key> root@<asia-host> \
  'systemctl is-active cloudflared-asia; journalctl -u cloudflared-asia -n 50 | grep location='

# 云侧（凭据在 cert.pem 里，见 §7）
GET /accounts/{acct}/cfd_tunnel/{tid}              → connections（哪些边缘有连接）
GET /accounts/{acct}/cfd_tunnel/{tid}/configurations → ingress

# 用户侧：落点与状态码
curl -s -D - -o /dev/null https://analytics.hitechanalysis.top/ | grep -i cf-ray
```

### 应急处理

| 现象 | 处理 |
|---|---|
| 中国侧大量 502 | 跑 `reset-edge.ps1`（停 connector → 等 90 秒 → 只起中转机 → 恢复生产机） |
| connector 起不来（est=0） | 检查 hosts 是否纯 ASCII、DoH 参数是否在、config.yml 是否被中文注释破坏 |
| 隧道反复断 | keeper 会自动重建；仍不行就查香港上是否占着 3090（残留 sshd 会话） |
| 云端 ingress 变成了 `13092/13093` | 香港 connector 在上报；把它的 unit 改回 `--token` 方式 |

`reset-edge.ps1` 实测能把 NRT 边缘从 10/10 全 502 拉回 6/6 全 200。

---

## 6. 踩坑清单（当晚全部中招）

1. **`.ps1` / `.yml` / `hosts` 里只写纯 ASCII。** 中文注释在 PS 5.1 / ANSI 下变乱码，
   而乱码里的非法字节会让解析整体失败：
   - hosts 乱码 ⇒ 解析整体失败 ⇒ connector 静默起不来（与真相 ① 症状完全一样，
     为此白查了三轮）；
   - config.yml 乱码 ⇒ 把后面的键吞进注释行 ⇒ `proxy-dns: true` 消失。
2. **`.ps1` 文件必须存成 UTF-8 with BOM**（CI 的 `powershell-bom` 测试会查）。
   PowerShell 5.1 读无 BOM 的 UTF-8 会按 ANSI 解析，中文注释把语法直接搞崩。
3. **DoH 只能走命令行**，不能写进 `config.yml`（2026.12.0）。
4. **反引号在 PowerShell 双引号字符串里是转义符。** 构造含反引号的字符串用 `[char]96`，
   否则 `"...run ` " + $x` 这种写法直接把语法搞崩（`UnexpectedToken`）。
5. **含 bash 的字符串用 base64 传**：`echo '<b64>' | base64 -d > /tmp/x.sh; bash /tmp/x.sh`。
   ⚠ **不要套两层 base64** —— SSH 命令行会截断长载荷，远端 bash 会死于
   `set: - invalid option`。要传文件用 `scp`。
6. **给生产机传文件**：可靠模式 = `write_file` 传 `.b64` → `DC run` 里
   `[IO.File]::WriteAllBytes(dst,[Convert]::FromBase64String((Get-Content -LiteralPath ($root+'\x.b64') -Raw)))`。
   `start_process` 方式时灵时不灵。
7. **DC 会话（Administrator）读不到 SYSTEM 计划任务**：`Get-ScheduledTask` 返回空
   ≠ 任务不存在。判断 keeper 是否在跑要看日志文件有没有新行。
   `Register-ScheduledTask` 需要 RunAs。
8. **ssh 私钥 ACL 会被锁死**（连 `Get-Acl` 都拒绝）⇒ 只有 SYSTEM 上下文能修。
9. **家宽 NAT 会静默丢弃长连接** ⇒ ssh 心跳必须比 NAT 空闲超时更短
   （已设 `ServerAliveInterval=15` + `TCPKeepAlive=yes`）。
10. **`nc -z` 在这个网络环境下全是假阳性**（22/2222/3389/445 同时"可达"）。
    判断端口通不通必须用真实握手。
11. **`edge-ip-version` 在 YAML 里必须带引号**：`4` 会被解析成整数 ⇒
    `expected string found int for edge-ip-version` ⇒ cloudflared 拒绝启动。
12. **`--edge` 参数在 2026.12.0 会导致完全连不上**（est=0，连 curve preferences 都不打）。
    要固定边缘地址请用 hosts。
13. **`pkg.cloudflare.com/cloudflared-anywhere.gpg` 已 404** ⇒ 直接下官方二进制。
14. **git rebase 时 `git checkout --ours` 取的是「上游」不是「我的」** —— 我因此丢过一次修改。
15. **不要为了排查反复停/起 connector。** 每停一次，边缘就多缓存一次指向死 connector
    的路由，那些边缘随后就是 502。**先看日志，不要动运行中的 connector。**
    （当晚最贵的一课。）

---

## 7. Cloudflare API 速查

`cert.pem` 就是账号级凭据，**不用再问用户要 token**：

```
cert.pem = "-----BEGIN ARGO TUNNEL TOKEN-----" + base64(JSON)
JSON = { zoneID, accountID, apiToken }
zoneID    = b860443d1439f27e5399dd9fb781a3d9
accountID = 8b17998d82145792ea055149b5b3256e
token     = cfut_...        （隧道作用域）
```

**权限范围**：能读 tunnel 配置 / 连接分布、读写 DNS 记录、`route dns`；
**不能**读 zone settings（China Network 之类）。

⚠ 手抄 ID 错了会报 `7003 "Could not route to ..."`；抄对了才报 `10000` 权限错误。

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$ACCT/cfd_tunnel/$TID"
```

---

## 8. 遗留待办

1. **香港 connector 目前会反复起停**（`hkg connector down; starting it`），
   它最后一次上报把云端 ingress 写成了 `13092/13093`。当前可达率不受影响，
   但它持续制造死 connector。
   → 二选一：**要么**让它彻底稳定（香港本地 13092/13093 要有稳定转发），
   **要么**直接停掉它、只留生产机。
2. **NRT（东京）边缘仍无本地连接**，覆盖靠跨边缘转发。要真正覆盖需要一台从日本
   出去的机器（要花钱），或接受现状（实测已通）。
3. **家宽隧道会断**（NAT 掐断）。keeper 每分钟自愈已能兜住，根治建议
   **frp over TLS/QUIC** 替换裸 ssh。
