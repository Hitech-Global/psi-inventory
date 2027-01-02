# Production 部署指南

> 复核时间：2027-01-02
> 适用架构：**Mac 本机（macOS + Docker Desktop）** → Docker Compose → Shopee Analytics
> （app `127.0.0.1:3090` / oauth `127.0.0.1:3091` / edge `127.0.0.1:3095`）

> ⚠️ **本机就是生产机。** 仓库里曾出现过 Windows 台式机 / Render / 远程服务器等旧方案，
> 均已废弃。以本文件与 `deploy/desktop/runtime/deploy-gate.sh` 为准。

---

## 一、部署拓扑

```
                         ┌──────────── Mac 本机（生产机）────────────┐
                         │                                           │
 analytics.hitechanalysis.top ──Cloudflare──►┐                       │
                         │                    │                      │
                         │              Cloudflare Tunnel             │
                         │                    │                      │
                         │                    ▼                      │
                         │        127.0.0.1:3090  app 容器           │
 auth.hitechanalysis.top ───Cloudflare──►    127.0.0.1:3091  oauth   │
                         │                   127.0.0.1:3095  edge     │
                         │                                           │
                         │   worker / ad-group-import-worker          │
                         │   postgres（无宿主端口）                    │
```

**Cloudflare Tunnel 已正常运行，普通代码部署不要重新配置 Cloudflare。**

---

## 二、部署分支与目录

| 项 | 值 |
|---|---|
| 仓库 | `Hitech-Global/psi-inventory` |
| 生产基线分支（mainline） | `fix/shopee-brand-portal-modern-oauth-20261027` |
| 生产目录（Mac） | `/Users/martin/shopee/psi-inventory` |
| 模块目录 | `/Users/martin/shopee/psi-inventory/shopee-analytics` |
| Compose 文件 | `shopee-analytics/deploy/desktop/docker-compose.yml` |
| 受控部署门禁 | `shopee-analytics/deploy/desktop/runtime/deploy-gate.sh` |

---

## 三、★ 唯一受控部署入口：deploy-gate.sh

**所有生产部署必须走 `deploy-gate.sh`，禁止手工 `docker compose up -d --build` 或
在临时 worktree 里对生产构建镜像。**

```bash
bash /Users/martin/shopee/psi-inventory/shopee-analytics/deploy/desktop/runtime/deploy-gate.sh
```

`deploy-gate.sh` 做的事：

1. 只接受**已 push 到 mainline 分支的远端提交**（`--commit=<sha>` 会用
   `git merge --is-ancestor` 校验；仅本地/仅分支未推送的提交会被拒绝）。
2. 全局独占锁（`deploy-gate.lock`）串行化部署，自动部署 / 手工部署 / 健康守卫纠偏
   不会互相踩容器。
3. 在**独立干净临时 worktree** 中按目标提交构建，不受共享工作区脏文件或分支切换影响。
4. 构建后跑 `schema` + `preflight`，重建 `app / oauth / worker / ad-group-import-worker`，
   注入 `SHOPEE_SOURCE_COMMIT`。
5. 健康检查 `3090 / 3091 / 3095`；失败自动回滚到上一版镜像。

### 完整上线流程

```
本地分析需求
  → 修改 shopee-analytics/
  → 本地测试（node shopee-analytics/test/run-all.cjs）
  → git commit
  → git push origin fix/shopee-brand-portal-modern-oauth-20261027
  → bash .../deploy/desktop/runtime/deploy-gate.sh
  → 看 runtime/autodeploy.log 确认 SUCCESS
  → 出问题 → 门禁自动回滚到上一版镜像
```

---

## 四、★ 为什么必须重建镜像（不是 git pull）

`docker-compose.yml` 的 volumes 只挂配置目录：

```yaml
app:   volumes: ["./runtime:/runtime:ro", "shopee_import_tmp:/import-tmp"]
oauth: volumes: ["./runtime:/runtime:ro"]
```

**代码是打进镜像的，不是从仓库目录读的。** 因此 `git pull` 之后若不重建镜像，
容器里仍是旧代码，线上看不到任何变化。`deploy-gate.sh` 内部已处理重建，
这也是它必须作为唯一入口的原因。

---

## 五、自动部署与健康守卫（当前状态）

| launchd 任务 | plist | 间隔 | 状态（2027-01-02 起） |
|---|---|---|---|
| 自动部署 | `com.hitech.shopee-autodeploy.plist` | 300s | **已启用**（重新登录/重启后自动加载） |
| 健康守卫 | `com.hitech.shopee-healthguard.plist` | 60s | **已启用**（重新登录/重启后自动加载） |
| 稳定守卫（旧） | `com.hitech.shopee-stability.plist` | 60s | 保持禁用 |
| 稳定守卫（旧 v2） | `com.hitech.shopee-stability-v2.plist` | 60s | 保持禁用 |
| 每日备份 | `com.hitech.shopee-backup.plist` | 03:30 | 已加载运行 |
| 恢复验证 | `com.hitech.shopee-restore-verify.plist` | 周日 04:30 | 已加载运行 |

> **注意**：`healthguard`、`stability`、`stability-v2` 三个 plist 都指向同一个
> `deploy/desktop/healthguard.sh`，**只能启用一个**，否则每 60s 会重复跑 3 次。
> 故只启用语义最清晰的 `healthguard`，其余两个保持禁用。
>
> 2027-01-02 已把 `autodeploy` / `healthguard` 的 `Disabled` 键删除并用
> `launchctl enable` 设为 enabled，plist 备份在
> `~/Library/LaunchAgents/backup-before-enable-20270102/`。
> **这两个任务在下次重新登录/重启后由 launchd 自动加载**；如需立即加载，
> 在用户自己的终端会话里执行：
> `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.hitech.shopee-autodeploy.plist`
> （healthguard 同理）。手动运行 `deploy-gate.sh` 始终可用，不依赖 launchd。

关键脚本职责：

- **`deploy-gate.sh`** — 唯一受控部署入口（见第三节）。
- **`mac-autodeploy.sh`** — 定时部署调度器，每轮只做一件事：把部署交给 deploy-gate。
- **`healthguard.sh`** — 稳定性守卫。**只恢复当前容器/镜像，绝不自动部署/换分支/覆盖已发布版本。**
  连续两次检查失败才动作；每服务 30 分钟最多恢复 2 次；数据库优先恢复。
  还会检测版本漂移（运行非 mainline 或陈旧 commit 时纠正回 mainline）。

---

## 六、Health Check

```bash
# 容器状态
docker ps --format 'table {{.Names}}\t{{.Ports}}\t{{.Status}}'

# 本机直连
curl http://127.0.0.1:3090/api/shopee-analytics/health
curl http://127.0.0.1:3091/health
curl http://127.0.0.1:3095/api/shopee-analytics/health

# 线上（经 Cloudflare + Tunnel）
curl https://analytics.hitechanalysis.top/api/shopee-analytics/health
curl https://auth.hitechanalysis.top/health
```

预期返回：

```json
{"ok":true,"module":"shopee-analytics","mode":"read-only"}
{"ok":true,"module":"shopee-oauth","mode":"oauth-only"}
```

### 确认线上版本

```bash
# 看容器环境变量里的 commit
docker inspect shopee-analytics-app-1 \
  --format '{{range .Config.Env}}{{println .}}{{end}}' | grep SHOPEE_SOURCE_COMMIT

# 或看部署日志末尾
tail -30 /Users/martin/shopee/psi-inventory/shopee-analytics/deploy/desktop/runtime/autodeploy.log
```

### 排查顺序

| 现象 | 先查 |
|---|---|
| 线上 502 | Cloudflare Tunnel 是否在跑；容器是否 running |
| 本机 3090 不通 | `docker ps` 里 app 的状态与端口 |
| 本机通、线上不通 | Tunnel 进程与 ingress 配置 |
| 本机通、线上是旧版本 | **没走 deploy-gate / 忘了重建镜像** —— 最常见 |
| 页面 404 但服务正常 | 路由没注册（确认运行的镜像版本） |

---

## 七、凭据

`runtime/.env` 整个目录被 gitignore，**不得提交、不得输出到聊天**。

| 变量 | 用途 |
|---|---|
| `SHOPEE_ADS_PARTNER_ID` / `_KEY` | 广告 API |
| `SHOPEE_STORE_OPS_PARTNER_ID` / `_KEY` | 优惠券、折扣 |
| `SHOPEE_ERP_PARTNER_ID` / `_KEY` | 退货、BusinessInsights |
| `SHOPEE_BRAND_PORTAL_PARTNER_ID` / `_KEY` | Brand Portal |
| `SHOPEE_TOKEN_MASTER_KEY` | token 加密主密钥（base64，32 字节） |
| `SHOPEE_ANALYTICS_PG*` | 专用 PostgreSQL 连接 |

### TikTok 两套独立凭据

TikTok 有**两套完全独立的应用凭据**，不要混：

| 变量 | 用途 | 凭据域 |
|---|---|---|
| `TIKTOK_APP_KEY` / `TIKTOK_APP_SECRET` | TikTok Shop 开放平台（卖家授权） | `open-api.tiktokglobalshop.com`，头 `x-tts-access-token`，**要签名** |
| `TIKTOK_MARKETING_APP_ID` / `TIKTOK_MARKETING_APP_SECRET` | TikTok for Business（广告主授权） | `business-api.tiktok.com`，头 `Access-Token`，**不签名** |
| `TIKTOK_MARKETING_REDIRECT_URL` | 广告授权的回调地址 | 必须与应用后台登记的完全一致 |

**Shopee Partner Key、access/refresh token、数据库口令、主密钥一律不进 Git、不进聊天记录。**

---

## 八、本地开发（只读实例）

```bash
# 起一个只读实例（用仓库自带的嵌入式 PostgreSQL，数据落 /tmp）
bash shopee-analytics/deploy/run-local.sh            # 起服务
bash shopee-analytics/deploy/run-local.sh --check    # 只验证路由
```

浏览器打开 `http://127.0.0.1:3091/connections`（端口与生产的 3090 区分开）。

**不要在 Production 机器上直接写代码。** 半成品代码只在本机产生，
经测试、提交、推送后才进入 Production。

---

## 九、数据库直连（排查用）

```bash
docker exec shopee-analytics-postgres-1 psql -U shopee_analytics -d shopee_analytics
```

常用表：`tiktok_products`、`tiktok_openapi_details`（含 `promotionActivityDetail` /
`promotionActivities` 等 dataset）。

---

## 十、不适用于 Production 的脚本

以下脚本保留作参考，**不要用于生产**：

| 脚本 | 为什么不用 |
|---|---|
| `deploy/deploy-analytics-web.sh` | 面向源码直跑；生产跑在容器里，必须重建镜像 |
| `deploy/deploy-analytics-windows.ps1` | Windows 台式机旧方案，已废弃 |
| `deploy/bootstrap-self-deploy.ps1` | Windows 自部署旧方案，已废弃 |
| `.github/workflows/deploy-production.yml` | 基于 SSH 部署，已废弃 |
| `deploy/find-deploy-info.sh`、`deploy/get-deploy-info.sh` | 找源站 IP；隧道架构下无源站 IP 概念 |

生产只用 `deploy/desktop/runtime/deploy-gate.sh`。
