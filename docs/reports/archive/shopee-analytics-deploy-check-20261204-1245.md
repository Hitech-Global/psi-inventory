# Shopee Analytics 生产部署检查报告

- **检查时间**：2026-12-04 12:38–12:52 (GMT+8)
- **基准分支**：`fix/shopee-brand-portal-modern-oauth-20261027`
- **基准 tip**：`e65e0c9b03617dd8193c2cee378a54753ce37b76`
  （`git fetch` + GitHub API 免密路径双向确认，两者一致）
- **生产站点**：https://analytics.hitechanalysis.top

---

## 1. 结论

**无需部署 —— 生产已是最新版本。**

第 0 步的多文件比对全部一致（7 个文件逐字节相同），且新增的 schema 表
`shopee_traffic_import_history` 已在库中（13 列 + 2 个索引，与 tip 完全对齐）。
按规则触发「全部一致即结束」，**本轮未执行任何部署动作**。

⚠️ 但有一个需要留意的点：线上的这次上线**不是走 ps1 完成的**，而是手动旁路
（`git reset --hard` + 手动 build）。详见第 6 节。

---

## 2. 文件比对（线上 vs fix 分支 tip）

| 文件 | 线上 sha256 | 与 tip 一致 |
|---|---|---|
| `web/app.js` | `f12e24d2a34867df797af7b13924d52dd70ee91812a1c5d2fe7fbbb5f64c55a4` | ✅ |
| `web/index.html` | `ac4f68c272d4576ce394e90ef160558ba652b4c9005ef68d202fc27c045edbe7` | ✅ |
| `web/styles.css` | `cec96ad7a5c77f782dffedbf73e4f26adf3456fb6c6c9fcdd3057bbf5200ce96` | ✅ |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | ✅ |
| `web/shop-traffic-import-ui.js` | `02eb52605a908b236ff9d489a385991c7ae91c14bf7984a484ba6aeddd02e499` | ✅ |
| `src/http-router.js` | `7af5c205e7cc15bc012d93a50061354d35440ce96e51c9702a91e51b583bc1ba` | ✅ |
| `src/shop-traffic-import.js` | `db375548f9d915a9c5d688fc2b673341535468b6972b56cca102495b3234a7ce` | ✅ |

- 线上静态资源经 **2 次独立重拉**（12:41、12:49）逐字节比对，结果一致，未出现超时。
- `web/index.html` 公网 `/index.html` 返回 302（未登录跳登录页），改从 **app 容器内**取 sha。
- oauth 镜像时间戳仍是 12-02，但**其 require 闭包 11 个文件 sha 全部与 tip 一致**
  （oauth-server / oauth-router / oauth-service / oauth-state-repository / config / pg /
  token-crypto / token-repository / auth-client / deployment-mode / oauth-security）
  ⇒ oauth 代码不落后，本轮 src 变更不在其闭包内，无影响。
- worker 容器内 `http-router.js` / `shop-traffic-import.js` sha 与 app 一致，均等于 tip。

---

## 3. 端点状态码

| 端点 | 期望 | 实测 |
|---|---|---|
| `/connections.html` | 200 | **200** ✅ |
| `/connections` | 302 | **302** ✅（跳 `/login?return=%2Fconnections`） |
| `/api/shopee-analytics/health` | `{"ok":true,...}` | **200** ✅ `{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx8g536t"}` |
| `/app.js` | 200 | 200 ✅ |
| `/login.html` | 200 | 200 ✅ |
| `/index.html` | — | 302（未登录） |
| `/` | — | 302（未登录） |

---

## 4. Schema 状态

**新表已应用 ✅**

- `shopee_traffic_import_history`：**存在**，13 列，0 行
- 索引 3 个：`shopee_traffic_import_history_pkey`、`idx_shopee_traffic_import_history_shop`、
  `idx_shopee_traffic_import_history_time`
- 列顺序与 tip `schema-traffic-import-history.sql:14` 逐列一致：
  `id, shop_id, filename, source_shop_name, recognised_by_filename, recognition_confidence,
  period_start, period_end, day_count, overwritten_days, added_days, imported_by, created_at`
- `tiktok_creator_daily`：存在（1）✅
- **表集合平价性**：tip 7 个 `.sql` 的 CREATE TABLE 集合 = 62，线上 `information_schema` 实际 = 62，
  **双向差集均为空** ⇒ schema 与 tip 完全对齐，无待应用 DDL。
- `git log 4a84506..e65e0c9 -- '*.sql'` 为空 ⇒ 最后两个提交无 DDL。

---

## 5. 运行时生效验证（不止比文件）

- app 容器内 `apply-schema.cjs` 已含 `schema-traffic-import-history`（`hasNewSchemaFile=true`）
- app 镜像内 `schema-traffic-import-history.sql` 存在（2051 bytes）
- `require('src/shop-traffic-import.js')` 导出 7 个符号，含新增的 `recordImport`、
  `readImportHistory` ⇒ 进程真加载了新代码
- 新路由 `router.get('/shop-traffic/imports', …)` 已在容器内 `http-router.js:2696` 注册
- `shopee:view-changed` 事件：`web/app.js` 派发 1 处、`web/shop-traffic-import-ui.js` 监听 1 处
- 该路由本地直连返回 **401**（而非 404）⇒ 路由存在且鉴权中间件生效
- 容器状态：app/oauth/worker 均 `Up 48 minutes (healthy)`；postgres/ollama `Up 13 days`

---

## 6. ⚠️ 遗留问题：本次上线绕过了 ps1（无备份回退点）

生产机 `git reflog` 全部是 `reset:` 而非 `pull:`：

```
e65e0c9b HEAD@{2026-12-04 11:50:55}: reset: moving to origin/fix/...
72b4fbfa HEAD@{2026-12-04 11:43:29}: reset: moving to origin/fix/...
4a84506b HEAD@{2026-12-04 11:40:07}: reset: moving to origin/fix/...
d48f05e4 HEAD@{2026-12-04 11:20:19}: reset: moving to origin/fix/...
```

⇒ 这几次上线是**手工 `git reset --hard` + 手动 docker build**，不是 ps1 的
`git pull --ff-only` + pg_dump 备份 + schema 应用 + 统一重建。

**证据与时间线**

| 时刻 | 事件 |
|---|---|
| 11:40:07 | reset → `4a84506`（引入 `schema-traffic-import-history.sql`） |
| 11:40:27 | schema 镜像重建 → **DDL 已执行**，新表建出来 ✅ |
| 11:43:29 | reset → `72b4fbf` |
| 11:50:55 | reset → `e65e0c9`（当前 tip） |
| 11:51:03 | app/worker 镜像重建 |
| 11:51:06 | app/oauth/worker 容器重建 |

**影响评估**

- **代码侧：无风险** —— 全部文件 sha 与 tip 一致，schema 已应用，功能完好。
- **数据侧：仍无回退点** —— 备份目录最新仍是 `shopee-analytics-20261203-112733.dump`
  （166,441,753 bytes），本次 11:40–11:51 的上线**没有 pg_dump 备份**。
  这是自 12-03 11:27 之后第 6 次无备份上线。

**建议**：下次真正需要部署时走 ps1（会自动备份 + 应用 schema + 统一重建），
让数据侧重新有回退点。本轮按规则不执行部署动作，故未补备份。

---

## 7. 生产机资源与备份现状

- `runtime\backups`：38 个 dump，合计 4,045,758,989 bytes（约 3.8 GiB）
- 最近 5 个：`20261203-112733`(166,441,753)、`20261203-094049`(165,135,811)、
  `20261203-002205`(163,469,729)、`20261202-231257`(162,837,723)、`20261202-215503`(162,099,239)
- D 盘剩余：11,289,427,968 bytes（约 10.5 GiB）
- 生产机工作区：已跟踪文件改动 **0 个**，HEAD = `e65e0c9`，分支正确

---

## 8. 本轮未执行的动作

未跑 ps1、未手动 git pull / docker build / docker compose、未触发 `deploy-production.yml`、
未 stash / checkout / reset、未改生产机 ps1（其 sha `286c5f0f…` 与仓库一致）、
未做任何 DDL、未推送分支、仓库已跟踪文件零改动。

新增的 4 个探针脚本均为**未跟踪**文件：`scripts/r297_{preflight,b_schema,c_runtime,d_route}.py`
