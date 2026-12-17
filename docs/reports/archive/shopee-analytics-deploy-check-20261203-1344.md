# Shopee Analytics 生产部署核验报告 — 2026-12-03 13:44–14:05 (GMT+8)

## 结论

**无需部署 —— 生产已运行 fix 分支最新代码（`9daa2355`），本轮未执行任何部署动作。**

第 0 步比对时 origin tip 为 `16c6971`，生产已是该版本（线上 web 资源 + 容器内运行时文件
逐字节一致）。核验期间**另一个执行方连续两次部署**：13:39:48（→`16c6971`）与
13:50:46（→`9daa2355`），两次均为**手动 `docker build` + `up -d`，未走 ps1**
（无 pg_dump、无 schema 应用步骤）。最终生产 HEAD = `9daa2355` = origin tip。

按第 0 步规则「全部一致 → 直接结束，不执行任何部署动作」，本轮**没有运行
`deploy-analytics-windows.ps1`**，也没有手动 git pull / docker build / docker compose，
未触发已废弃的 `deploy-production.yml`。

---

## 1. 基准与版本

| 项 | 值 |
|---|---|
| 基准分支 | `fix/shopee-brand-portal-modern-oauth-20261027` |
| 远端 tip（`git ls-remote` 收尾复核） | `9daa2355d21b4ae472e0a4ef36684993f8a40d1e` |
| 本地 HEAD | `9daa235`（与 origin 一致，ahead/behind = 0/0） |
| 本地分支 | `fix/shopee-brand-portal-modern-oauth-20261027` ✅ |
| 本地已跟踪文件改动 | **0**（此前 2 个已跟踪改动已被并发执行方提交为 `9daa2355`） |
| 生产机 git HEAD | `9daa2355`，分支正确，已跟踪文件改动 **0** |
| 生产机 ps1 sha256 | `286c5f0f8817885a3bf209cac6d675f878feb04a478fcbf2277a25b805b53047`（与仓库字节一致） |

> ★ **本轮 tip 变了两次**：`16c6971`（13:39:08）→ `9daa2355`（约 13:50 前）。
> 每轮都要重新 `git ls-remote` 确认，不能沿用上一轮记下的 sha。

## 2. 线上静态资源逐文件比对（6 个，含新增文件）

线上取自 `https://analytics.hitechanalysis.top/<file>`，每个文件重试 3 次；基��为
origin tip `9daa2355`。

| 文件 | 线上 sha256 | 与 `9daa2355` 一致 |
|---|---|---|
| `web/app.js` | `c0f92753f067df3b76183ffb7878892a176d76bbff5a5a73200d6a73e52fd00c` | ✅ |
| `web/styles.css` | `cf30d1649516e8ce954f79ba07422b1f8e46c9c623fdaba66daa9c61425ceed5` | ✅ |
| `web/funnel-ui-v1.js`（本轮新增） | `d40207693f8602512a028ec6f4fe7f70113f8f657a1534db97a0c6f68a8e8a07` | ✅ |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | ✅ |
| `web/shop-health-ui-v1.js` | `911c5ba655c8aa54b444514e6c5768dcf9845c7bd1c773869840d157f0b652d3` | ✅ |
| `web/platform-connections-ui-v1.js` | `c4a28909bb4a8afcb87c13166534666c88054cee51cf68721700898d671debd0` | ✅ |
| `web/index.html` | 线上 `/index.html` 受登录态保护（302 → 登录页），改用容器内逐字节核验 → `9209567470553891d5e107e80470bc898b0f14230dd1508b799c09f75d6e4dcf` | ✅ |

## 3. 容器级全量对账（174 文件基准 × 3 容器）

容器内路径是 `/app/shopee-analytics/...`（**不是** `/app/...`，上一轮踩过这个坑）。

| 容器 | 镜像 CreatedAt | 容器 CreatedAt | vs origin tip `9daa2355` |
|---|---|---|---|
| `app-1` | 2026-12-03 13:50:46 | 13:50:49 | **174 一致 / 0 DIFF / 0 缺失 / 0 多出** ✅ |
| `worker-1` | 2026-12-03 13:50:46 | 13:50:49 | **174 一致 / 0 DIFF / 0 缺失 / 0 多出** ✅ |
| `oauth-1` | 2026-12-02 23:18:37（未重建） | 13:50:49 | 151 一致 / 19 DIFF / 4 缺失 |

### oauth 落后为何无影响（已逐项验证，非推断）

- oauth 容器实际执行的 `oauth-server.js` 的 require 闭包 = 11 个文件
  `{oauth-server, oauth-router, oauth-service, pg, config, token-crypto,
  token-repository, oauth-state-repository, auth-client, deployment-mode, oauth-security}`。
- **这 11 个文件与 tip 逐字节 100% 一致**（对账结果：closure ∩ oauth-DIFF = NONE，
  closure ∩ oauth-MISSING = NONE）。
- 闭包内**无动态 require**（全部字面量字符串，已逐文件 grep 确认）。
- 本轮变更集 `16c6971..9daa2355` ∩ 闭包 = **NONE**。
- 四个 OAuth 回调路由实现在 **app 容器**的 `src/http-router.js` + `src/app-oauth-service.js`
  —— 这两个文件在 app 容器内均已与 tip 一致。

→ **oauth 容器落后 19 个文件不影响功能。**

### 运行时行为层证明线上跑的是新代码

`metric-sources.js` 是 `16c6971` **新增**的文件（`fbdb6f8` 中不存在）。
app 容器内 `require` 该模块返回：
`SOURCE_LABELS,SOURCE_HINTS,metricSources,sourceSummary,sourceLabel,sourceHint,biIsImported`
—— 与 tip 的导出集合完全一致（`fbdb6f8` 版本为 0 个）。
→ 线上确实在跑 `9daa2355` 的代码，比文件 sha 更硬的证据。

## 4. 端点与 health（独立复核，非脚本自述）

| 路径 | 状态码 |
|---|---|
| `/connections.html` | **200** ✅ |
| `/connections` | **302** → `/login?return=%2Fconnections` ✅ |
| `/api/shopee-analytics/health` | **200** `{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx74z79y"}` ✅ |
| `/` | 302 → `/login?return=%2F` |
| `/login.html` | 200 |

`scriptRevision=mx74z79y` 解码 = **2026-12-03 13:50:51** → 即 13:50 那次容器重建时刻。

## 5. Schema

- `tiktok_creator_daily` **存在**，**23 列**，列序/类型/NULL 约束/默认值与
  `shopee-analytics/schema.sql` 第 1298 行的建表语句**完全一致**；主键
  `PRIMARY KEY (region_group, shop_id, creator_user_id, event_date, currency)`
  与 schema.sql 完全一致；0 行数据。
- public 表共 **61 张**。
- **全量列级核对**（tip 6 个 `.sql` 文件解析出的 61 张表 × 期望列集合 vs 库内实际列）：
  **缺表 = NONE；缺列 = NONE**。
  （初次脚本报的 3 处「缺列」是解析器把多行 `CHECK`/`UNIQUE` 约束与 ENUM 值列表
  误当成列名，已逐条回查 schema.sql 原文确认是误报。）
- 库内多出的 3 张表 `shopee_ad_group_import_jobs` /
  `shopee_product_ads_overview_evidence` / `shopee_product_ads_shop_daily`
  由 tip 的 `schema-import-jobs.sql` / `schema-product-ads-overview.sql` 创建，**符合预期**。
- **本轮变更范围 `fbdb6f8..9daa2355` 内无任何 `.sql` 变更** → 无待应用的 DDL。
- 历史坑复核：`schema.sql` 与 `schema-brand-portal-principal.sql` 对
  `shopee_oauth_states.app_role` 的 CHECK 约束，tip 两处已统一为同一份 8 值清单
  （`ADS, ERP, BRAND_PORTAL, MARKETING, STORE_OPS_BRAIN, ORDER_ANALYSIS, VIDEO, ONLINE`），
  不会再互相打架导致 schema 应用整体失败。

## 6. 备份

**本轮未产生新备份**（未执行部署）。13:39 与 13:50 两次手动重建**都没有做 pg_dump**
（其命令输出只有 build + up，无备份步骤）。

- 备份目录 `shopee-analytics/deploy/desktop/runtime/backups`：**38 份 / 4,045,758,989 B (3.77 GiB)**
- 最新一份：`shopee-analytics-20261203-112733.dump`，**166,441,753 B (158.74 MiB)**，
  2026-12-03 11:27:49（Round 290 的 ps1 运行生成）
- D 盘余量 **10.58 GiB (11,366,166,528 B)**

> ⚠ **回退点缺口**：当前生产无 11:27:49 之后的备份。两次手动部署不含 DDL 变更，
> schema 无回退风险；缺口只在数据侧（12:00 后的店铺同步数据）。

## 7. 本轮未执行的动作

- 未运行 `deploy-analytics-windows.ps1`
- 未手动 `git pull` / `docker build` / `docker compose`
- 未触发已废弃的 `deploy-production.yml`
- 未 stash / checkout / reset，未丢弃任何改动
- 未推送任何分支（推送由并发执行方完成）
- 未修改生产机上的 ps1
- 生产库 schema 只读核对，未执行任何 DDL

## 8. 下一步建议

1. **补一次带备份的正式部署**：下次有需要部署的变更时，用 ps1 走完整流程，
   顺带补上 11:27 之后缺失的 pg_dump 回退点。
2. **收敛部署通道**：目前存在「手动 build + up」绕过 ps1 的旁路，导致
   「无备份 / 无 schema 应用」成为常态。建议把 ps1 作为唯一入口。
3. **oauth 镜像择机重建**：功能上无影响，但已落后 tip 约 7 天、19 个文件，
   可在下一次 ps1 运行时一并重建以消除认知负担。

---

## 附：本轮使用的只读探针脚本

- `scripts/r292_probe.py` — git HEAD/分支/工作区、镜像与容器、容器内 sha、备份目录
- `scripts/r292_probe_b.py` — 容器内 sha（首版路径写错，本轮修正为 `/app/shopee-analytics/...`）
- `scripts/r292_probe_c.py` — 镜像 ID 与容器 ID 对账、挂载点、ps1 日志尾部
- `scripts/r292_probe_d.py` — 容器内运行时文件 sha（数组直传，避免 PowerShell 把路径 join 成单参数）
- `scripts/r292_recon.py` — 容器 ↔ tip 全量对账（174 文件 × 3 容器），产物 `r292_recon_out.json`
- `scripts/r292_schema.py` / `r292_schema_full.py` — schema 表级 + 列级核对，产物 `r292_schema_out.json`
- `scripts/r292_constraint.py` / `r292_apptype.py` — app_role CHECK 约束两文件一致性
- `scripts/r292_final.py` / `r292_recheck.py` / `r292_close.py` — 收尾确认
