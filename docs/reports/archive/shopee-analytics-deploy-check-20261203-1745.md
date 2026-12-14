# Shopee Analytics 生产部署检查报告 — Round 294

- **时间**：2026-12-03 17:34–17:45 (GMT+8)
- **基准分支**：`fix/shopee-brand-portal-modern-oauth-20261027`
- **基准 tip**：`03d79842d24bd3fdfd97f35d2feef22ba85c628f`
  （`fix(shopee): no application can read the visitors, and it was asked with real tokens`，2026-12-03 15:16:38 +0800）
- **结论**：**无需部署 —— 生产已运行 tip `03d7984` 的全部代码。**

---

## 1. 为什么判定无需部署

第 0 步（比对线上 vs tip）**全部一致**，按规则直接结束，**本轮未执行任何部署动作**
（未跑 ps1、未 git pull、未 docker build / compose、未触发 deploy-production.yml、未做任何 DDL）。

### 1.1 基准确认

| 项 | 值 |
|---|---|
| 本地 HEAD | `03d79842` |
| `git ls-remote` 远端 tip | `03d79842` |
| ahead / behind | 0 / 0 |
| `git fetch` | 一次成功（API 兜底未用到） |
| 上一轮（Round 293）记录的 tip | `e57e406` → 本轮 tip 已前进 1 个提交 |

### 1.2 web/ 四文件比对（任务要求的 4 个）

| 文件 | 线上 sha256 | tip sha256 | 一致 |
|---|---|---|---|
| `web/app.js` | `c0f92753f067df3b76183ffb7878892a176d76bbff5a5a73200d6a73e52fd00c` | 同左 | ✅ |
| `web/index.html` | `f05113fde47871e01c2a4fcf43db1ebac06026d5a7cadd03aa13e10e38671bd1`（容器内） | 同左 | ✅ |
| `web/styles.css` | `cec96ad7a5c77f782dffedbf73e4f26adf3456fb6c6c9fcdd3057bbf5200ce96` | 同左 | ✅ |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | 同左 | ✅ |

`index.html` 公网直取返回 **302 → `/login?return=%2Findex.html`**（需登录），
故其 sha 从 app 容器内取（Round 293 同法）。

### 1.3 src/ 运行时文件比对（本轮变更实际落在 src/，额外加查）

| 文件 | app 容器 | worker 容器 | tip |
|---|---|---|---|
| `src/catalog.js` | `1c267c9f6646cb4f40bad2bc23e4eb52706741d9655f3fee517ec35f98d434e9` | 同左 | 同左 ✅ |
| `src/backend-applications.js` | `82bec4268c208db47fc377e5e47e3851fc24ba269074acfb67b76532972bcaf2` | 同左 | 同左 ✅ |

### 1.4 运行时行为硬证据（比 sha 更硬）

本轮 tip 给 `marketingHotListing` 加了 `unavailable`、给 capability 加了 `testedWith`
—— 这两个字段**在老版本里不存在**，是干净的判别器。生产容器实测：

```
ENDPOINTS.marketingHotListing.keys = app,method,path,permissionPool,unavailable,note
unavailable = "APP_CATEGORY_HAS_NO_PERMISSION"
CAPABILITY_ENDPOINTS['product-traffic'].testedWith
  = "2026-12-03 用 2041936 与 2045604 的真令牌实测过，两个类别都取不到"
```

⇒ 线上跑的确实是 tip 代码，不是「文件被拷过去但进程是旧的」。

（回传的中文在 ANSI 码页里显示为乱码，属传输解码问题；结构与 ASCII 值
`APP_CATEGORY_HAS_NO_PERMISSION` / `2041936` / `2045604` 足以证明是新代码。）

---

## 2. 部署是怎么上去的（不是本轮）

生产机侧实测：

- `git log --oneline -1` → `03d79842 fix(shopee): no application can read the visitors…`
- 分支 `fix/shopee-brand-portal-modern-oauth-20261027`，**已跟踪改动 0、未跟踪 0**（ps1 安全闸门畅通）
- 镜像 `shopee-analytics-app:latest` / `worker:latest` 创建于 **2026-12-03 15:17:14**
- 容器 `app-1` / `oauth-1` / `worker-1` 创建于 **2026-12-03 15:17:17**
- health `scriptRevision = mx782ejw` → base36 解码 `/1000` = **2026-12-03 15:17:19**（= app 容器启动时刻）

⇒ **在本轮开始前约 2 小时 17 分钟（15:17）已有一次部署把生产推到当前 tip。**

⚠ **该次部署是「手动 build + up」旁路，没有走 ps1** —— 证据：备份目录里没有 15:17 的 dump。
详见第 5 节。

---

## 3. 端点验证（公网，17:45 复查）

| 路径 | 状态码 | 备注 |
|---|---|---|
| `/connections.html` | **200** | ✅ |
| `/connections` | **302** | → `/login?return=%2Fconnections`（未登录）✅ |
| `/api/shopee-analytics/health` | **200** | `{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx782ejw"}` ✅ |
| `/` | 302 | → `/login?return=%2F` |
| `/login.html` | 200 | |
| `/app.js` | 200 | sha 与 tip 一致 |

---

## 4. schema 状态

- 本轮 tip 区间（`e57e406..03d7984`）**无任何 `.sql` 变更**；
  进一步回查分支历史，**自 2026-12-01 起无 `.sql` 变更** ⇒ 无待应用 DDL。
- 实测生产库：
  - `tiktok_creator_daily` **存在**（information_schema 命中 1）
  - 列数 **23**（与 tip 的 `schema.sql` 一致）
  - 行数 **0**
  - `public` 表总数 **61**
- schema 服务镜像仍是 2026-12-02 23:18:37 构建的，但因无 DDL 变更，**不影响正确性**。

---

## 5. 备份现状（⚠ 唯一遗留问题）

| 项 | 值 |
|---|---|
| 备份目录 | `…\shopee-analytics\deploy\desktop\runtime\backups` |
| 份数 / 总量 | **38 份 / 4,045,758,989 B (3.77 GiB)** |
| 最新一份 | `shopee-analytics-20261203-112733.dump`，**166,441,753 B**，2026-12-03 11:27:49 |
| D 盘余量 | 11,365,498,880 B (10.58 GiB) |

⚠ **11:27 之后没有新的 pg_dump 备份点**：15:17 那次上线绕过了 ps1（手动 build+up），
所以没有第 3 步的 pg_dump。11:27 与 15:17 之间的另两次手动部署（13:39 / 13:50）同样无备份。

风险评估：**本区间无 DDL，schema 侧无回退需求**；数据侧的缺口来自 11:27 之后的常规同步写入，
不是代码部署造成的。

**建议（未执行）**：下次有真实代码变更时，让 ps1 作为唯一入口跑完整 7 步，
顺带补一个 pg_dump 备份点；或单独手动跑一次备份脚本补齐回退点。
本轮按第 0 步规则「全部一致即结束」，**不执行任何部署动作**，故未产生新备份。

---

## 6. oauth 容器落后（无影响）

oauth 容器镜像仍是 2026-12-02 23:18:37（15:17 只 recreate 未 rebuild），
但闭包分析显示 `src/oauth-server.js` 的依赖链为
`config / oauth-router / oauth-service / oauth-state-repository / pg / token-crypto / token-repository`，
**不包含 `catalog.js` 或 `backend-applications.js`** ⇒ 本轮两处 src 变更对 oauth 无影响。

---

## 7. 本轮未执行的动作

ps1、手动 `git pull` / `docker build` / `docker compose`、deploy-production.yml、
stash / checkout / reset、推送分支、修改生产机 ps1（sha `286c5f0f…` 与仓库一致）、任何 DDL。

## 8. 本轮新增脚本

- `scripts/r294_preflight.py` — 部署前只读预检（git/容器/镜像/备份/磁盘/ps1 sha）
- `scripts/r294_verify_runtime.py` — 运行时 src sha + `require` 判别器 + schema 核对
