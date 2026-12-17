# Shopee Analytics 生产部署检查报告 — Round 296

**检查时间**：2026-12-04 11:22–11:40 (GMT+8)
**基准分支**：`fix/shopee-brand-portal-modern-oauth-20261027`
**基准 tip**：`d48f05e455a70aef3d5b083201f277e07bfdac28`
（`feat(shopee): several reports at once, and the shop is found in the name`，2026-12-04 11:20:02 +0800）
**生产站点**：https://analytics.hitechanalysis.top

---

## 1. 结论

> ## ✅ 无需部署 —— 生产已是最新版本
>
> **本轮未执行任何部署动作**（未跑 ps1、未手动 git pull / docker build / docker compose、
> 未触发 deploy-production.yml、未做任何 DDL）。

生产跑的代码与 fix 分支 tip **逐字节一致**（web + src 共 10 个文件全部吻合），
数据库 schema 与 tip 的 DDL **完全对齐**（61 表 = 61 表，集合无差异），
所有端点状态码符合预期。

### ⚠️ 但发现一个重要情况：11:22 那次上线**绕过了 ps1**

| 证据 | 值 | 含义 |
|---|---|---|
| 容器创建时刻 | `2026-12-04 11:22:03` | app / oauth / worker 三个容器同时重建 |
| 镜像构建时刻 | `2026-12-04 11:22:00` | app + worker 两个镜像新建 |
| `scriptRevision` | `mx8f3tb3` → **2026-12-04 11:22:08** | 容器启动时刻，与重建时间吻合 |
| 生产机 git reflog | `11:20:19 reset: moving to origin/fix/...` | 用的是 `git reset --hard` 而非 `git pull` |
| 备份目录最新文件 | `shopee-analytics-20261203-112733.dump` | **没有 2026-12-04 的 dump** |
| 备份目录 mtime | `2026年12月3日 11:27:54` | 11:22 那次上线没写备份 |
| schema 镜像 | `2026-12-02 23:18:37`（未重建） | schema 容器本次没跑 |
| schema 容器记录 | `docker ps -a --filter ancestor=...` 空 | 本次未执行 DDL |

⇒ **11:22 的上线是「手动 build + up」旁路，不是 ps1**：跳过了 pg_dump 备份，
也跳过了 schema 应用。本次无 DDL 变更（见第 4 节），所以 schema 侧无实际风险；
但**数据侧仍无回退点**（连续第 5 次无备份上线）。

---

## 2. 文件比对明细

### 线上静态资源（公网拉取，sha256）

| 文件 | 线上 sha256 | tip sha256 | 一致 |
|---|---|---|---|
| `web/app.js` | `f3d9d3b73aa9a2421d90208987bdf9e1f831388856f42943235177cfffdd7f49` | 同左 | ✅ |
| `web/styles.css` | `cec96ad7a5c77f782dffedbf73e4f26adf3456fb6c6c9fcdd3057bbf5200ce96` | 同左 | ✅ |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | 同左 | ✅ |
| `web/platform-connections-ui-v1.js` | `fbae5df170d91ca031c9d6d34a7fa974b6a61f41ffc69aa1859e1c86e08e447f` | 同左 | ✅ |
| `web/shop-traffic-import-ui.js` | `79846ec399d43d445f12336005ac6d2aca4d281f45ef4dc08373820d33c8f698` | 同左 | ✅ |
| `web/index.html` | 公网 **302**（需登录）→ 容器内 `439284c81e55cc782137572d237a979122ea5f1feafd969635844e2d8af9357d` | 同左 | ✅ |

> ★ `index.html` 在 tip `d48f05e` 里变了（`ec2abba5…` → `439284c8…`），但公网取不到，
> 已从容器内取 sha 核对 —— 一致。

### 容器内 src 文件（app + worker）

| 文件 | 容器内 sha256 | tip sha256 | 一致 |
|---|---|---|---|
| `src/http-router.js` | `5181ff3b8d38b2cd1a9df90447ce422bb63044bc2d05d1783a9f3dfd5238ce8e` | 同左 | ✅ |
| `src/shop-name-identification.js`（本轮新增） | `bd992606fff4b775e4a3326cb33424198347fdb40ca76f562f36243dd20ad8b7` | 同左 | ✅ |
| `src/catalog.js` | `1c267c9f6646cb4f40bad2bc23e4eb52706741d9655f3fee517ec35f98d434e9` | 同左 | ✅ |
| `src/backend-applications.js` | `82bec4268c208db47fc377e5e47e3851fc24ba269074acfb67b76532972bcaf2` | 同左 | ✅ |

### oauth 容器（旧镜像，但代码其实是最新的）

oauth 镜像时间戳是 `2026-12-02 23:18:37`（未重建），但其 **require 闭包 11 个文件**
（oauth-server / oauth-router / oauth-service / oauth-state-repository / config / pg /
token-crypto / token-repository / auth-client / deployment-mode / oauth-security）
逐一核对 sha256，**全部与 tip 一致**。闭包里**不含** `http-router.js` /
`catalog.js` / `backend-applications.js` / `shop-name-identification.js`
⇒ 本轮 src 变更对 oauth 无影响，旧镜像不构成问题。

### 运行时行为佐证

```
docker exec app-1 node -e "require('.../shop-name-identification.js')"
→ shopNameModuleExports=REPORT_TYPE_WORDS,normalizeShopName,isReportTypeWord,
  shopTokenFromFileName,nameSimilarity,namesOfShop,identifyShopFromFileName
```
`http-router.js` 源码内 `hasIdentifyRequire=true`、`hasListShopsForIdentification=true`
⇒ 线上进程确实加载了 tip 的新代码（不只是文件拷进去了）。

---

## 3. 端点状态码（公网）

| 端点 | 期望 | 实际 | |
|---|---|---|---|
| `/connections.html` | 200 | **200** | ✅ |
| `/connections` | 302（未登录） | **302** | ✅ |
| `/api/shopee-analytics/health` | 200 | **200** | ✅ |
| `/` | 302 | 302 | ✅ |
| `/login.html` | 200 | 200 | ✅ |
| `/app.js` | 200 | 200 | ✅ |
| `/index.html` | 302 | 302 | ✅ |

health 响应体：
```json
{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx8f3tb3"}
```
（`mx8f3tb3` = `Date.now().toString(36)` → **2026-12-04 11:22:08**，即容器启动时刻）

> 注：`/connections` 公网 302 是 auth 中间件所致；ps1 第 7 步探的是本机 127.0.0.1:3090（无 auth），
> 两个口径不同，不要混淆。

---

## 4. schema 是否已应用 ✅

**`tiktok_creator_daily` 存在，23 列，与 tip DDL 完全一致**：

```
region_group, shop_id, shop_cipher, creator_user_id, event_date, username, nickname,
avatar_url, selection_region, follower_count, brand_collaboration_count, units_sold,
currency, gmv, video_gmv, live_gmv, gpm, live_gpm, video_gpm,
ec_live_engagement_rate, content_type, raw_json, synced_at
```
- 表存在：**1** ✅
- 列数：**23**（与 tip `schema.sql:1298` 的 DDL 逐列一致）✅
- 行数：0（尚无数据，正常）
- public 表总数：**61**

**表集合平价性**（tip 6 个 .sql 文件的 CREATE TABLE 集合 vs 线上 actual）：
```
DDL tables (tip): 61    LIVE tables: 61
in DDL but NOT live:  (无)
live but NOT in DDL:  (无)
```
⇒ schema 与 tip **完全对齐**，无待应用 DDL。

**本区间无 .sql 变更**：`.sql` 文件最后一次改动是 `556fd58`（2026-12-01 14:57），
`git log --since="2026-12-02 23:00" -- '*.sql'` 为空 ⇒ 本轮 `f09a0a9..d48f05e`
区间及 schema 镜像构建后均无 DDL 变化。

---

## 5. 备份

**本轮未产生备份**（未执行部署）。

现状：
| 项 | 值 |
|---|---|
| 最新备份 | `shopee-analytics-20261203-112733.dump` |
| 大小 | 166,441,753 B（≈158.7 MiB） |
| 时间 | 2026/12/3 11:27:49 |
| 目录总份数 | 38 |
| 目录总量 | 4,045,758,989 B（≈3.77 GiB） |
| D 盘余量 | 11,289,845,760 B（≈10.51 GiB） |

⚠️ **备份缺口（持续）**：`2026-12-03 11:27` 之后的 **5 次上线**
（12-03 13:39 / 13:50 / 15:17 / 17:46，以及 12-04 11:22）**全部没有 pg_dump**，
目前**没有可回退点**。本轮区间无 DDL ⇒ schema 侧无风险；数据侧风险来自常规同步写入。
**ps1 仍是唯一该走的入口**，手动 build+up 旁路需要收敛掉。

---

## 6. 失败/异常项

无部署失败。本轮唯一的异常是 **11:22 那次上线绕过了 ps1**（详见第 1 节），
表现为：无新备份、无 schema 应用、使用了 `git reset --hard` 而非 `git pull`。

**下一步建议**：下次有代码变更时，用 ps1 走完整流程（备份 → 拉取 → 重建 → 应用 schema → 重建服务 → 验证），
顺带补上缺失的备份点。

---

## 附：本轮使用的验证脚本

| 脚本 | 用途 |
|---|---|
| `scripts/r296_preflight.py` | 生产机 git HEAD/分支/改动、容器与镜像、容器内 8 个文件 sha、备份目录、ps1 sha、磁盘余量 |
| `scripts/r296_schema.py` | 容器运行时文件 sha、schema 镜像/app 镜像的 schema.sql sha |
| `scripts/r296_pgenv.py` | 从 `runtime/.env` 读取 PG 角色（`shopee_analytics`），**不打印口令** |
| `scripts/r296_db.py` | 表存在性/列数/行数/列名/表清单/索引数 |
| `scripts/r296_parity.py` | 逐表列数、备份目录复核、镜像与容器 ID |
| `scripts/r296_oauth.py` | oauth 容器代码新旧判定、schema 服务日志 |
| `scripts/r296_final.py` | git reflog（定位 11:22 上线方式）、oauth 闭包逐文件 sha、运行时 require 验证 |

**未执行**：ps1、手动 git pull/docker build/docker compose、deploy-production.yml、
stash/checkout/reset、推送分支、修改生产机 ps1（sha `286c5f0f…` 与仓库一致）、任何 DDL、
仓库已跟踪文件零改动（本轮仅新增未跟踪的 `scripts/r296_*.py`）。
