# Shopee Analytics 生产部署检查报告

**执行时间**：2026-12-03 15:00–15:20 (GMT+8) · Round 293
**生产站点**：https://analytics.hitechanalysis.top
**基准分支**：`fix/shopee-brand-portal-modern-oauth-20261027`
**基准 tip**：`e57e406da3f246220366d9beaea40d37e434b074`（= 本地 HEAD = `git ls-remote` 远端 tip）

---

## 1. 结论：无需部署 —— 生产已是最新版本

第 0 步比对结果：**全部一致**。按任务规则「若全部一致 → 直接结束，不执行任何部署动作」，
本轮 **未执行 ps1、未执行任何 git pull / docker build / docker compose**。

原因：本轮自动化启动（15:00:36）**前约 1 分钟**，生产机已被另一个执行方重建部署
（镜像 14:59:13、容器 14:59:16-17），跑的就是 tip `e57e406`。

---

## 2. 文件比对（sha256）

### 线上静态资源 vs tip

| 文件 | 线上 sha256 | tip sha256 | 一致 |
|---|---|---|---|
| `web/app.js` | `c0f92753f067df3b76183ffb7878892a176d76bbff5a5a73200d6a73e52fd00c` | 同左 | ✅ |
| `web/index.html` | `9209567470553891d5e107e80470bc898b0f14230dd1508b799c09f75d6e4dcf` *(容器内取值)* | 同左 | ✅ |
| `web/styles.css` | `cec96ad7a5c77f782dffedbf73e4f26adf3456fb6c6c9fcdd3057bbf5200ce96` | 同左 | ✅ |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | 同左 | ✅ |
| `web/platform-connections-ui-v1.js` | `0be7e2a2abc37ad7642f37d9acd6c65b4198a8a04949ae3b46db78b56b363be0` | 同左 | ✅ |
| `web/shop-health-ui-v1.js` | `d0c4eeaac97f47d6c4ac0b468fb4153be90325b956b8119211391494c7d708ee` | 同左 | ✅ |
| `web/funnel-ui-v1.js` | `d7361d26147d5fc578af7b5b20a7579b33643e295467c06dcd814ef06db952f9` | 同左 | ✅ |

> `web/index.html` 线上受登录态保护（`/index.html` → 302 → 登录页），改用容器内逐字节核验。

### 运行时 src/ 文件（容器内 vs tip）

| 文件 | 容器 sha256 | 一致 |
|---|---|---|
| `src/http-router.js` | `6970e1adfc62298ff7b6bcf74ed06bd3548846314a06563ac6469feb7b7bcbb0` | ✅ |
| `src/app-oauth-service.js` | `dd752eaa2f47dc220a1c452df48f6eb1deb6e2a88810e2e6e21f0f72e2b51dc8` | ✅ |
| `src/shop-health-repository.js` | `84e9dac809b7c24a856c95eb3967d69e877d06bfcc9a8329dceb457f7a1b551e` | ✅ |

app 容器与 worker 容器均一致。

### 容器全量对账（430 基准）

```
tip 文件 430 / 线上 430  →  MATCH 425   DIFF 4   MISSING 1(+1 extra)
```

- **DIFF 4** 全部落在 `scripts/` 与 `test/`（非运行时，src/ 从不 require 它们）：
  `scripts/bootstrap-brand-portal-principal.cjs`、`test/ad-link-search.test.cjs`、
  `test/brand-portal-principal.test.cjs`、`test/skill-report-repository.test.cjs`。
  逐字节查清：每个文件与 tip **只差一个多余的 `\r` 字节**（Windows 混合换行产物），
  去掉 CR 后与 tip **完全一致**。自 Round 289 起持续存在，无功能影响。
- **MISSING 1 / EXTRA 1** 是同一个 `.env.example`（本地解析脚本用 `lstrip("./")` 误剥了前导点），非真实差异。
- ⇒ **`src/` 与 `web/` 运行时文件 100% 精确匹配。**

### 运行时行为硬证据（容器内 `node -e require(...)`）

| 判别器 | 结果 |
|---|---|
| app 容器 `AppOAuthService.prototype` | 含 **`checkRedirectDomain`**（`36b525e4` 新增）✅ |
| app / worker 容器 `ShopeeShopHealthRepository.prototype` | 含 **`importFacts`**（`e45ec98` 新增）✅ |
| OAuth 回调响应形态 | 返回 HTML「应用授权 授权未完成」（新 `respondWithOAuthOutcome()` 路径）✅ |

---

## 3. 端点状态码

| 端点 | 状态码 | 备注 |
|---|---|---|
| `/connections.html` | **200** | ✅ |
| `/connections` | **302** | → `/login?return=%2Fconnections` ✅ |
| `/api/shopee-analytics/health` | **200** | `{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx77f8wr"}` |
| `/` | 302 | 跳登录页 |
| `/login.html` | 200 | |
| `/app.js` | 200 | |

`scriptRevision = mx77f8wr` 解 base36 = **2026-12-03 14:59:19** —— 正是当前 app 容器的启动时刻，
证明线上服务的就是 14:59 那次重建。

---

## 4. schema：已应用 ✅

| 项 | 值 |
|---|---|
| `tiktok_creator_daily` 是否存在 | **是**（`information_schema` 命中 1） |
| 列数 | **23**（ordinal 1–23，类型/NULL/默认值与 tip `schema.sql` 一致） |
| 行数 | 0 |
| public 表总数 | **61** |
| tip 区间 DDL 变更 | **无**（`git diff --name-only 9daa2355..e57e406 -- '*.sql'` 为空） |

> 任务描述中「远端 tip `520c65b` 之后新增 `tiktok_creator_daily`」是**过时引用** ——
> `520c65b` 不在任何分支上（悬空 ref）。该表早在 Round 289 之前就已存在于生产库，本轮无待应用 DDL。

---

## 5. 备份

**本轮未产生**（未执行部署）。

| 项 | 值 |
|---|---|
| 备份目录份数 | 38 |
| 目录总大小 | 4,045,758,989 B (3.77 GiB) |
| 最新一份 | `shopee-analytics-20261203-112733.dump` · 166,441,753 B (158.74 MiB) @ 11:27:49（Round 290 产出） |
| D 盘可用 | 11,365,724,160 B (10.58 GiB) |

⚠ **风险点**：14:59 那次部署是**手动 `docker build` + `up -d` 旁路**，**没有跑 pg_dump**，
所以 **11:27 之后没有新的回退点**（本次无 DDL，schema 侧无回退风险，数据侧有缺口）。

---

## 6. 需要留意（不阻塞本轮结论）

1. **oauth 容器镜像仍是 `2026-12-02 23:18:37` 的旧版**（14:59 只被 recreate，未 rebuild）。
   它的运行时**没有** `checkRedirectDomain`。**但无功能影响**，两条硬证据：
   - oauth 容器的传递依赖闭包 11 个文件
     （`oauth-server` / `oauth-router` / `oauth-service` / `oauth-security` / `auth-client` /
     `config` / `deployment-mode` / `oauth-state-repository` / `pg` / `token-crypto` / `token-repository`）
     与本轮 3 个变更的 src 文件 **交集为空**；
   - OAuth 回调路由由 **app 容器**（`http-router.js` + `app-oauth-service.js`）承载，两者已是 tip。
2. **存在绕过 ps1 的旁路**（手动 build + up），导致「无 pg_dump、无 schema 步骤」成为常态。
   建议收敛到 `deploy-analytics-windows.ps1` 作为唯一部署入口。
3. 生产机 ps1 与仓库 ps1 **字节一致**（sha256 `286c5f0f8817885a3bf209cac6d675f878feb04a478fcbf2277a25b805b53047`），
   未做任何改动。

---

## 7. 工作区与生产机 git 状态

| 位置 | 分支 | HEAD | 已跟踪改动 | 未跟踪 |
|---|---|---|---|---|
| 本地工作区 | `fix/shopee-brand-portal-modern-oauth-20261027` | `e57e406` | 0 | 仅本地辅助脚本（在仓库外） |
| 生产机 | `fix/shopee-brand-portal-modern-oauth-20261027` | `e57e406` | **0** | 0 |

⇒ ps1 第 4 步「工作区有已跟踪文件本地改动」的安全闸门**本轮不会触发**，下轮 ps1 可完整跑通。

---

## 8. 本轮未执行的动作

ps1 · 手动 `git pull` / `docker build` / `docker compose` · `deploy-production.yml` ·
`stash` / `checkout` / `reset` · 推送任何分支 · 修改生产机 ps1 · 任何 DDL。
