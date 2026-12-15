# 亚洲边缘中转（Asia Edge Relay）

> 2026-12-15 立项。解决的是「中国/亚洲用户访问 `analytics.hitechanalysis.top` 偶发 502」。

## 一、问题是什么

**症状**：同一时刻，有的请求 200、有的 502；换个时间又好了。
502 的响应体只有 16 字节 `error code: 502` —— 这是 **Cloudflare 边缘的连接失败页**，
不是源站的错误页（源站的错误页有完整 HTML）。

**判定**：因为 `/api/shopee-analytics/health` 挂在**登录墙之外**，应用不可能对它返回 502
⇒ **502 一定来自 Cloudflare 边缘，不是我们的代码**。

## 二、根因（实测链条）

### 1. 隧道只连到了美西边缘

```
$ cloudflared tunnel info 05c600cd-...
CONNECTOR ID   CREATED               EDGE
06fa16cb       2026-12-14T00:49:17Z  1xlax01, 1xlax08, 1xlax13, 1xsjc06   ← 美西
185c9736       2026-12-15T00:10:12Z  2xlax13, 1xsjc01, 1xsjc06           ← 美西
```

全部在洛杉矶/圣何塞。**一个亚洲边缘都没有。**

### 2. 为什么落美西 —— 中国电信到 Cloudflare 的 BGP 绕美国

生产机在深圳电信（`14.127.7.157`），实测到 Cloudflare 各端点的 RTT：

| 目标 | RTT | 落点 |
|---|---|---|
| 隧道端点 IPv4 `198.41.192.23` | 164ms | 美国 |
| 隧道端点 IPv6 `2606:4700:a0::2` | **47ms** | **亚洲** |
| 代理层 IPv4 `104.21.74.178` | 202ms | 绕 |
| 代理层 IPv6 | 214ms | 绕 |

`config.yml` 里的 `edge-ip-version: "4"` 把隧道**钉死**在那个绕美国的 IPv4 池上。

### 3. 边缘缓存了指向「已死 connector」的路由 ← 这才是 502 的直接原因

Cloudflare 隧道轮换时，旧 connector 的进程被杀，但**边缘侧还缓存着指向它的路由**。
落到那个边缘的请求被转给一个死连接 ⇒ 502。

证据：把**所有** connector 停掉 90 秒（让边缘丢弃死映射），再只启动一个香港 connector：

```
之前: NRT 边缘 10/10 全 502
之后: NRT 边缘  6/6 全 200
```

### 4. 旧逻辑造成了恶性循环

`keep-tunnel.ps1` 原来有「公网探测失败 3 次 → 轮换」：

```
公网 502 → 轮换 → 杀掉当前 connector → 制造新的死 connector
        → 更多边缘缓存死路由 → 更多 502 → 继续轮换 → ...
```

**探测失败是边缘问题，轮换不但修不好它，还在 actively 制造新故障。**

## 三、方案

### 拓扑

```
   中国用户
      │
      ▼
Cloudflare 边缘 (NRT/HKG/AMS/...)
      │
      ├──► connector A（生产机，深圳）── 美西边缘 LAX/SJC
      │        └──► http://127.0.0.1:3090（应用）
      │             http://127.0.0.1:3091（飞书 OAuth）
      │
      └──► connector B（香港中转机）── 香港边缘 hkg01/hkg09/hkg13
               └──► http://127.0.0.1:13090 ─┐
                   http://127.0.0.1:13091 ─┴─ ssh -R 反向隧道 ──► 生产机
```

两个 connector 用**同一个 tunnel ID**，Cloudflare 在它们之间分流。

### 为什么用反向隧道（ssh -R）

生产机的源站只绑 `127.0.0.1`（`docker ps` 可见 `127.0.0.1:3090->3090/tcp`），
公网 `14.127.7.157:3090` 不通。

⇒ 生产机**主动出站**建立 `ssh -R 13090:127.0.0.1:3090 -R 13091:127.0.0.1:3091`：

* 生产机**不需要开任何新的入站端口**（连 sshd 都不用装）；
* 源站**不暴露公网**；
* 中转机上的端口只绑 `127.0.0.1`（sshd 默认 `GatewayPorts no`），外网访问不到。

**两个端口都要转** —— `config.yml` 里有 `analytics` 与 `auth` 两个 hostname，
少转一个，那个域名就 502（`auth` 是飞书 OAuth，挂了就是登录不了）。

### 为什么香港出口就够

实测：从香港用 `region1/region2.v2.argotunnel.com` 的**全部 20 个 IPv4 端点**，
落点全是 `hkg01/hkg09` —— 但香港边缘的路由本来就是好的
（实测从香港访问站点 → `cf-ray: ...-HKG` → 302 正常）。

⇒ **香港中转机一个就够**，不需要日本机。
（IPv6 在中转机上不通：`network is unreachable`，阿里云轻量未开通 IPv6；
生产机的 IPv6 到 7844 端口被封。）

## 四、文件

| 文件 | 位置 | 作用 |
|---|---|---|
| `config-asia.yml` | 中转机 `/root/.cloudflared/config.yml` | 中转机侧的 tunnel 配置 |
| `install-cloudflared-asia.sh` | 中转机 `/root/` | 一键装 cloudflared + 注册 systemd（幂等） |
| `tunnel-relay.ps1` | 生产机 `C:\cloudflared\` | 建立 ssh -R 反向隧道 |
| `tunnel-relay-keeper.ps1` | 生产机 `C:\cloudflared\` | 每分钟探活，断了重连 |
| `reset-edge.ps1` | 生产机 `C:\cloudflared\` | **应急**：清边缘缓存的死路由 |

## 五、日常操作

### 状态检查

```bash
# 中转机：connector 是否活着、连到哪些边缘
ssh -i <key> root@<asia-host> \
  'systemctl is-active cloudflared-asia; journalctl -u cloudflared-asia -n 50 | grep location='

# 生产机：隧道是否活着
Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" | Where-Object { $_.CommandLine -like '*13090*' }

# 用户侧：落点与状态码
curl -s -D - -o /dev/null https://analytics.hitechanalysis.top/ | grep -i cf-ray
```

### 应急：出现 502 时

**先判断是不是边缘问题**（看响应体是不是 16 字节的 `error code: 502`），
是的话跑：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\cloudflared\reset-edge.ps1
```

它会：停掉所有 connector → 等 90 秒 → 只启动香港那个 → 恢复生产机那个。
实测这一步能把 NRT 边缘从 10/10 502 变成 6/6 200。

## 六、踩过的坑（别再踩）

1. **`edge-ip-version` 必须带引号**。YAML 里 `edge-ip-version: 4` 会被解析成整数，
   cloudflared 直接拒绝启动：`expected string found int for edge-ip-version`。
2. **`.ps1` 文件必须存成 UTF-8 with BOM**。PowerShell 5.1 读无 BOM 的 UTF-8 会按 ANSI
   解析，中文注释会把语法直接搞崩（报「字符串缺少终止符」，错误信息里全是乱码）。
3. **`pkg.cloudflare.com/cloudflared-anywhere.gpg` 已经 404** —— 装 cloudflared 直接下
   官方二进制，别走 apt 源。
4. **DC 通道传文件**：引号在 `DC run` 里会被吃（三层 shell）。可靠做法是
   **base64 传输**：`echo <base64> | base64 -d > /path`（纯 ASCII，没有引号问题）。
5. **DC 会话（Administrator）读不到 SYSTEM 计划任务**，`Get-ScheduledTask` 返回空
   **≠ 任务不存在**。判断 keeper 是否在跑要看 `keep-tunnel.log` 有没有新行。
6. **守护脚本每 10 秒杀「多余的」cloudflared** ⇒ 做探针前**必须先停 keeper**，
   否则探针会被当成多余实例杀掉（会被误判成「配置问题」）。
7. **`nc -z` 在这个网络环境下全是假阳性**（22/2222/3389/445 同时「可达」）。
   判断端口通不通必须用**真实握手**。
