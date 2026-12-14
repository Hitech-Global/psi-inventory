# Shopee Analytics 部署检查报告 — 2026-12-04 10:20 (GMT+8)

> 轮次：295
> 仓库：`Hitech-Global/psi-inventory`（本地 `/Users/wwt46/WorkBuddy/2026-10-30-14-22-28`）
> 生产站点：<https://analytics.hitechanalysis.top>
> 基准分支：**`fix/shopee-brand-portal-modern-oauth-20261027`**

---

## 1. 结论：**部署未能执行 —— 生产确实需要部署，但唯一的部署通道（Desktop Commander）已掉线**

- **需要部署：是。** 线上 `app.js` 与 `platform-connections-ui-v1.js` 均落后于 tip。
- **执行结果：未执行。** ps1 **一次都没有运行**；没有 `git pull`、没有 `docker build`、
  没有 `docker compose`、没有 schema 变更、没有新备份、没有触发 `deploy-production.yml`。
- **原因：生产 Windows 台式机的 Desktop Commander 远程代理不响应。**
  服务端把调用判为 `Timeout - no response from device`，随后直接判
  `No Desktop Commander device is currently online`。
- **本侧无替代接入路径**（已逐条排除，见 §6）。

---

## 2. 第 0 步：线上 vs tip 比对（基准 = fix 分支 tip `f09a0a9`）

远端 tip：`f09a0a92c9259e5cacfddec88ed99b7de8ca0dc7`
（`fix(shopee): the application names come from the console, and from one place`，2026-12-04）
本地 HEAD 与远端 tip **完全一致**（ahead/behind = 0/0）。

| 文件 | 线上 sha256 | tip sha256 | 判定 |
|---|---|---|---|
| `web/app.js` | `a18ba0a8f6574cef3e822453a5e1bd2f430d7dcbe90dddc359fac0f939ebd39d` | `f3d9d3b73aa9a2421d90208987bdf9e1f831388856f42943235177cfffdd7f49` | ❌ **DIFF** |
| `web/index.html` | 公网 302（需登录，sha 只能从容器内取） | `ec2abba5cdb76fe356d3f63f82be71347b5f3af226b6632403061cd6c8dbd2d8` | ⚠️ 不可比 |
| `web/styles.css` | `cec96ad7a5c77f782dffedbf73e4f26adf3456fb6c6c9fcdd3057bbf5200ce96` | `cec96ad7a5c77f782dffedbf73e4f26adf3456fb6c6c9fcdd3057bbf5200ce96` | ✅ SAME |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | ✅ SAME |
| `web/platform-connections-ui-v1.js` | `0be7e2a2abc37ad7642f37d9acd6c65b4198a8a04949ae3b46db78b56b363be0` | `fbae5df170d91ca031c9d6d34a7fa974b6a61f41ffc69aa1859e1c86e08e447f` | ❌ **DIFF** |
| `web/shop-traffic-import-ui.js` | `e12000121784999256d9c247e8ce2ad7a0b8e263b51fa25cbc28cc1de4867c00` | `e12000121784999256d9c247e8ce2ad7a0b8e263b51fa25cbc28cc1de4867c00` | ✅ SAME |

**线上实际运行的提交 = `4c0afe6` 或 `09eacd9`**（两者 web 产物完全相同；`09eacd9` 只改了
`src/shop-traffic-import.js` + 测试，web 侧无差别）。
定位依据：`shop-traffic-import-ui.js`（`4c0afe6` 新增）线上已是最新 sha ⇒ 生产 ≥ `4c0afe6`；
而 `app.js` / `platform-connections-ui-v1.js` 仍是 `4c0afe6`/`09eacd9` 的版本 ⇒ 生产 < `f09a0a9`。

**待部署的差异（`4c0afe6`/`09eacd9` → `f09a0a9`）**：
- `src/http-router.js` +27（应用名称改由 `backend-applications.js` 单一来源下发）
- `web/app.js` +43
- `web/platform-connections-ui-v1.js` 71 行改动

**`scriptRevision` = `mx7de2ub` ⇒ app 容器启动于 2026-12-03 17:46:22**
（`Date.now().toString(36)`，解码需除 1000）。即**上次上线是昨天 17:46**，
距本轮开始已约 16.5 小时；本轮**没有**任何部署动作。

---

## 3. 第 1 步：工作区与分支

```
$ git status --porcelain | grep -v '^??'      # 已跟踪文件改动
（空 —— 无本地改动）
$ git rev-parse --abbrev-ref HEAD
fix/shopee-brand-portal-modern-oauth-20261027
$ git rev-parse HEAD
f09a0a92c9259e5cacfddec88ed99b7de8ca0dc7
```
分支正确、无已跟踪文件本地改动，**满足 ps1 第 4 步的安全闸门**（本地侧）。
生产机侧的 `git status` 本轮**无法读取**（通道掉线），留待通道恢复后预检。

---

## 4. 第 2 步：部署 —— **未执行（通道不可用）**

拟执行的命令（**通道恢复后**立即照此执行，不要改成手动 `git pull` + `docker build`）：

```powershell
# 生产机：D:\电商数据分析系统\psi-inventory-feishu-auth
powershell -ExecutionPolicy Bypass -File shopee-analytics\deploy\deploy-analytics-windows.ps1
```

- `shopee-analytics/deploy/deploy-analytics-windows.ps1` 的 sha256 与仓库一致
  （`286c5f0f…`，第 294 轮核对过），脚本未被人改过。
- **未触发 `deploy-production.yml`**（已废弃：它的 SSH→Linux / pm2 / sha256sum / find
  假设与 Windows + Cloudflare Tunnel + Docker 架构全部冲突）。

### 通道故障证据

| 时间 (UTC) | 观测 |
|---|---|
| 01:39–01:50 | `start_process` → `failed: Timeout - no response from device`（服务端 60s 超时） |
| 01:40 起 | `read_file` / `write_file` / `list_directory` / `get_recent_tool_calls` 全部卡在 `executing` |
| 01:51 起 | 服务端直接返回 `No Desktop Commander device is currently online` |
| 01:53 单条复测 | `start_process` → `failed: Timeout - no response from device`（90s 轮询全程无结果） |
| 02:03 | 队列 50 条：49 × `executing` + 1 × `failed`，**最早一条仍停在 01:40，队列从不被消费** |
| 10:05–10:11 | `list_devices` 的 `Last seen` 从 `2m ago` 一路老化到 `7m ago`，**锚点固定在 ~10:03 不刷新** ⇒ 设备没有在轮询 |
| 10:20–11:00 | 自建恢复循环 14 轮（约 40 分钟）全部失败 |
| 11:05（收尾复测） | `list_devices` 的状态位**已由 Online 翻成 Offline**，`Last seen: 18m ago`；`start_process` 直接返回 `No Desktop Commander device is currently online` |

**判定：生产机上的 `npx -y @wonderwhy-er/desktop-commander@latest remote` 进程已停止**
（与 2026-11-03 记录过的同型故障：token 正常、代理进程停摆、期间完全无法部署）。

**旁证（说明生产机本身是活的）**：站点全程正常 —— 静态资源 200、`/api/shopee-analytics/health`
200、`scriptRevision` 稳定 ⇒ `cloudflared` 隧道 + Docker 容器都在跑，**只有 DC 代理停了**
（大概率是机器重启后 cloudflared/Docker 自动拉起、手工启动的 DC 终端没有拉起）。

---

## 5. 第 4 步：线上独立验证（公网口径）

| 端点 | 状态码 | 期望 | 判定 |
|---|---|---|---|
| `/connections.html` | **200** | 200 | ✅ |
| `/connections` | **302** | 302（未登录） | ✅ |
| `/api/shopee-analytics/health` | **200** | `{"ok":true,…}` | ✅ |
| `/` | 302 | 302 | ✅ |
| `/login.html` | 200 | 200 | ✅ |
| `/app.js` | 200 | 200 | ✅ |
| `/index.html` | 302 | 302（需登录） | ✅ |

health body：`{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx7de2ub"}`

> 注：`/connections` 与 `/index.html` 公网必然 302（认证中间件在路由之前），
> 它们的 sha 只能从容器内取（`docker exec app-1 sha256sum …`）—— 本轮通道掉线，取不到。

---

## 6. schema 与备份

### schema
- `tiktok_creator_daily` 的 DDL 在 tip 的 `shopee-analytics/schema.sql:1298`
  （`CREATE TABLE IF NOT EXISTS`，23 列）。
- **`schema.sql` 自 `556fd58`（2026-12-01 14:57）起未再改动**，且该提交是 tip 的祖先
  ⇒ **本区间无任何待应用的 DDL**。
- 该表在第 294 轮（2026-12-03 17:34）已在生产库确认存在（23 列、0 行；public 共 61 表）。
  本轮**无法重新到库内复核**（通道掉线），但因 schema 文件未变，状态不变。
- ps1 第 6 步仍会跑一次幂等的 schema 应用 —— 无副作用，符合流程。

### 备份
- **本轮未产生备份**（ps1 未运行 ⇒ 第 3 步的 pg_dump 没执行）。
- 最新备份仍是 `shopee-analytics-20261203-112733.dump`（166,441,753 B，2026-12-03 11:27:49），
  为第 294 轮记录；备份目录 38 份 / 4,045,758,989 B。
- ⚠️ 缺口延续：11:27 之后的多次上线（12-03 13:39 / 13:50 / 15:17 / 17:46）**都没有 pg_dump**，
  没有回退点。

---

## 7. 本侧已排除的替代接入路径（全部不可行）

| 路径 | 结果 |
|---|---|
| GitHub Actions | `shopee-analytics-ci.yml` 跑 `ubuntu-latest` / `windows-latest`（GitHub 托管 runner），**无 self-hosted runner**；`deploy-production.yml` 已废弃且架构不匹配（secrets 里 `DEPLOY_HOST/USER/DIR` 全空，只有 `DEPLOY_SSH_KEY`） |
| SSH / 公网 IP | 生产机无公网 IP、无 SSH |
| Cloudflare 凭据 | 本机无 `~/.cloudflared`、无 `~/.wrangler`、keychain 无 cloudflare 项 ⇒ 无法自行加 tunnel ingress |
| 隧道其它主机名 | `desktop/admin/shopee/internal/pg/portainer/winrm/remote/…` 全部无 DNS 解析 |
| 应用自身 | `analytics` / `auth` 两个公网主机都在正常服务，**没有**任何执行命令的端点 |
| 路由探针 | `/api/shopee-analytics/shop-traffic/import` 与不存在路径同为 401（认证中间件在路由之前）⇒ 无判别力 |
| DC 内部工具 | `keep_tool_result` 只标记保留、不取回结果；`shutdown` 无意义（设备已离线） |

---

## 8. 下一步（**需要人在生产机现场**）

1. 在 **Hitech Windows 台式机**上重新拉起 DC 代理：
   ```powershell
   npx.cmd @wonderwhy-er/desktop-commander@latest remote
   ```
   （终端窗口需保持打开；如桌面有 “Desktop Commander Remote” 快捷方式，双击即可。）
2. 顺手确认 `cloudflared` 隧道进程在跑（站点已正常，说明它在跑，但请确认它是**独立进程**
   而非 docker compose 内服务 —— compose 里没有它）。
3. 通道恢复后，**重跑本自动化**（或手动执行）即可完成部署：
   ```powershell
   cd D:\电商数据分析系统\psi-inventory-feishu-auth
   powershell -ExecutionPolicy Bypass -File shopee-analytics\deploy\deploy-analytics-windows.ps1
   ```
   预期：`f09a0a9` → 备份 → 重建镜像 → 应用 schema → 重建 app/oauth/worker → 探针全绿。
4. 部署后请**确认备份文件真的生成了**（`shopee-analytics\deploy\desktop\runtime\backups\`
   下应出现 `shopee-analytics-20261204-*.dump`）—— 近 4 次上线都缺备份。
5. 建议给 DC 代理做**开机自启**（Windows 计划任务 / 启动文件夹），
   避免机器一重启就把唯一部署通道带下线。

---

## 9. 本轮未执行的动作（合规声明）

- 未运行 ps1；未执行 `git pull` / `docker build` / `docker compose`；
- 未触发 `deploy-production.yml`；未改任何分支、未推送；
- 未 `stash` / `checkout` / `reset`；未改生产机上的 ps1；未执行任何 DDL；
- 未修改仓库里任何已跟踪文件（本轮新增的全是未跟踪的辅助脚本）。

### 本轮新增脚本（均为未跟踪文件）
- `scripts/r295_preflight.py` —— 部署前只读预检（DC 通道）
- `scripts/r295_verify_public.py` —— 公网静态资源 sha + 端点状态码
- `scripts/r295_verify_dc.py` —— 容器内 sha + schema 表 + 备份目录（DC 通道）
- `scripts/r295_deploy.py` —— 经 DC 执行 ps1（日志落盘 + `__EXIT__` 标记轮询）
- `scripts/r295_dcfix.py` —— DC 轮询修正（识别新的 “still executing” 提示语）
- `scripts/r295_dcrecover.py` —— 通道恢复重试循环
- `scripts/r295_dcdebug*.py` —— 通道故障定位
