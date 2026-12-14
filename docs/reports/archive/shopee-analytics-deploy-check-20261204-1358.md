# Shopee Analytics 生产部署核验报告 · 2026-12-04 13:46–13:58

## 1. 结论

**无需部署** —— 生产环境已经运行在 `fix/shopee-brand-portal-modern-oauth-20261027` 分支的
最新 tip `46da2953` 上，代码与 schema 全部对齐，本轮**未执行任何部署动作**。

关键背景：本轮 tip 在核验窗口内前进了两次（`1fa575f` @13:37 → `46da2953` @13:47:28Z），
两次都已被生产机部署。

---

## 2. 比对基准与文件 sha256

**基准分支**：`fix/shopee-brand-portal-modern-oauth-20261027`
**基准 tip**：`46da29533926f0b1b0a473187ffc2d8faf071f10`（git fetch + GitHub API 双向确认）

### 线上 vs tip（全部一致）

| 文件 | sha256 | 一致 |
|---|---|---|
| `web/app.js` | `f12e24d2a34867df797af7b13924d52dd70ee91812a1c5d2fe7fbbb5f64c55a4` | ✅ |
| `web/index.html` | `ac4f68c272d4576ce394e90ef160558ba652b4c9005ef68d202fc27c045edbe7` | ✅ |
| `web/styles.css` | `cec96ad7a5c77f782dffedbf73e4f26adf3456fb6c6c9fcdd3057bbf5200ce96` | ✅ |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | ✅ |
| `web/platform-connections-ui-v1.js` | `d1d44383da73c320fb7309ad64c7b035591b82a6e2e95432304c25d3e3ecb0ea` | ✅ |
| `src/http-router.js` | `be499626b04048dad6213d33efa6fc3d8f7ac440219a1b813aff7bef39eb52dc` | ✅ |
| `src/metric-sources.js` | `98323683ce2fd0c4725fc5aad422151c3ecd0d71c797cb19f634b605584e3f97` | ✅ |
| `src/query-repository.js` | `4e2daabaf1b04a6370d5c4d82ed272116366b145ff1ee32350f345b4c90996cc` | ✅ |
| `src/shop-bi-repository.js` | `fba096f9b68c093072f3f519bc7075732eabff3a7c61e461b05a39f35a4f1a87` | ✅ |
| `src/shop-funnel.js` | `cef0f8761243847a95f415b83d0b5384e6010237ba46a72725b6e36e0f48fba9` | ✅ |
| `src/shop-traffic-import.js` | `74df4a5995f10827114334470d4653b794ddb02c0a693205c103f871ec03e206` | ✅ |
| `schema.sql` | `2f26db2b6559ca41e07b67497665d2b48f9ffb436d4411fb68816393e42432ae` | ✅ |

> **本轮的关键判别点**：tip 的两个提交（`1fa575f`、`46da2953`）**只改了 `src/` 与 `schema.sql`，
> web 四个文件一个都没变**。因此只比对任务书列出的 4 个 web 文件会得出「已最新」的假结论 ——
> 本轮额外比对了 6 个 src 文件与 `schema.sql`，并直连容器内文件确认。

---

## 3. 端点状态码

| 端点 | 期望 | 实际 |
|---|---|---|
| `/connections.html` | 200 | **200** ✅ |
| `/connections` | 302（未登录） | **302** ✅（→ `/login?return=%2Fconnections`） |
| `/api/shopee-analytics/health` | `{"ok":true,...}` | **200** ✅ `{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx8kbkbi"}` |
| `/app.js` | 200 | **200** ✅ |
| `/platform-connections-ui-v1.js` | 200 | **200** ✅ |
| `/login.html` | 200 | **200** ✅ |
| `/index.html` | 302 | **302** ✅ |

公网静态资源做了 **2 次独立重拉**，逐字节 sha 完全一致。

---

## 4. schema 是否已应用 —— ✅ 已应用

tip `1fa575f` 带来 DDL（`shopee_shop_bi_daily` 新增 `data_source` 列 + 回填 UPDATE），
线上核验结果：

| 检查项 | 结果 |
|---|---|
| `shopee_shop_bi_daily.data_source` | **存在**，`text`，`NOT NULL`，default `'UNKNOWN'` ✅ |
| 回填 UPDATE 是否生效 | **生效**：93 行全部 = `SELLER_CENTRE_EXPORT`，`UNKNOWN` = **0** ✅ |
| 回填条件吻合度 | `raw_json ? 'visitors'` = 93 行，与被回填行数完全一致 ✅ |
| `tiktok_creator_daily` | **存在**，**23 列** ✅ |
| public 表数量 | 线上 62 = tip 7 个 `.sql` 的 CREATE TABLE 集合 62 |
| 表集合双向差集 | **均为空** ⇒ 无待应用 DDL ✅ |

运行时生效证据（容器内 grep）：`http-router.js` 含 `APPLICATION_CATALOGUE_NAMES`(2)、
`applicationPartnerIds`(1)；`query-repository.js` 含 `bi_data_source`(3)；
`shop-bi-repository.js` 含 `exported_rows`(2)；worker 容器 src sha 与 tip 一致。
路由 `/api/shopee-analytics/shop-traffic/imports` 返回 **401**（不是 404）⇒ 路由已注册且鉴权中间件生效。

---

## 5. 备份

**本轮未执行部署，因此没有新备份。** 备份目录现状：

- 最新备份：`shopee-analytics-20261203-112733.dump`，**166,441,753 B（约 158.8 MiB）**，2026/12/3 11:27:49

⚠️ **风险项（沿用前几轮结论）**：生产机 reflog 显示最近两次上线
（13:37:39 `reset→1fa575f`、13:47:57 `reset→46da2953`）都是**手动 `git reset --hard` 旁路**，
不是走 `deploy-analytics-windows.ps1`，因此**没有 pg_dump 备份**。
这是自 12-03 11:27 之后的**第 7 次无备份上线** —— 代码侧无风险（已逐文件校验一致），
但**数据侧仍无回退点**。下次若走 ps1 正式通道，备份会自动补上。

---

## 6. 失败项 / 遗留事项

本轮**没有失败步骤**（未执行部署）。需要知悉的遗留项：

1. **无备份上线（7 次）** —— 见上。代码可回滚（git），数据不可回滚。
2. **ps1 未被执行** —— 生产机 ps1 文件 sha `286c5f0f…b53047`，与仓库一致，未被改动。
3. **oauth 镜像较旧（12-02 23:18:37）但无影响** —— oauth 的 require 闭包
   （oauth-server / oauth-router / oauth-service / pg）4 个文件 sha 全部与 tip 一致，
   且 `oauth-server.js` 的 require 列表不含 `http-router` ⇒ 本轮 src 变更对 oauth 无影响。
4. **本机工作区有并发执行方的在建改动**（`http-router.js`、`platform-connections-ui-v1.js`、
   `platform-connections-render.test.cjs`）—— 这些内容**已包含在 `46da2953` 中**
   （sha 与 tip 逐一相同）。**未 stash / checkout / reset 覆盖**。

---

## 7. 本轮未执行的动作（按任务书约束）

- ❌ 未触发 `deploy-production.yml`（已废弃）
- ❌ 未执行 `git pull` / `docker build` / `docker compose` 等手动模拟部署
- ❌ 未在生产机执行任何修改性操作（全部为只读预检与核验）
- ❌ 未 stash / checkout / reset / push，未改生产机 ps1，未执行任何 DDL
- ❌ 仓库已跟踪文件零改动（仅新增 4 个未跟踪的 `scripts/r298_*.py` 核验脚本）

---

## 附：核验脚本

| 脚本 | 用途 |
|---|---|
| `scripts/r298_preflight.py` | 生产机 git/容器/镜像/文件 sha/备份目录 只读预检 |
| `scripts/r298_schema.py` | 生产库 schema 只读核验（列存在性、表集合、psql 角色从 `runtime\.env` 读） |
| `scripts/r298_verify.py` | 回填分布 + 运行时生效证据 + oauth 闭包 |
| `scripts/r298_final.py` | 收尾核验（正确挂载前缀的路由探针、最终 sha） |
