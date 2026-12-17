# Shopee Analytics 生产部署核验报告 — 2026-12-03 12:33 (GMT+8)

## 结论

**无需部署 —— 生产已运行 fix 分支最新代码（`fbdb6f8`），本轮未执行任何部署动作。**

本轮启动后第 0 步比对发现生产与本地 HEAD 存在 1 个运行时文件差异
（`web/platform-connections-ui-v1.js`）。在核实差异来源期间，**另一个执行方于
12:35:04 通过同一条 Desktop Commander 通道完成了部署**（重建 app/worker 镜像、
重建 app/oauth/worker 容器）。差异随即消失，生产转为最新。

按第 0 步规则「全部一致 → 直接结束，不执行任何部署动作」，本轮**没有运行
`deploy-analytics-windows.ps1`**，也没有手动 git pull / docker build / docker compose，
未触发已废弃的 `deploy-production.yml`。

---

## 1. 基准与版本

| 项 | 值 |
|---|---|
| 基准分支 | `fix/shopee-brand-portal-modern-oauth-20261027` |
| 远端 tip（`git ls-remote`） | `fbdb6f803c16d22db988b1e2fb3d43918dac9684` |
| 本地 HEAD | `fbdb6f8`（与远端一致，ahead/behind = 0/0） |
| 本地 HEAD 提交时间 | 2026-12-03 12:33:35 +0800（merge） |
| 生产机 git HEAD | `f2455ec`（工作区为 fbdb6f8 内容，未提交） |

> ★ **本轮远端 tip 变了**：此前 285–290 轮期间 origin tip 一直是 `f2455ec`。
> 本轮 12:33–12:35 之间该分支被**推送**到 GitHub
> （本地 reflog：`refs/remotes/origin/...@{0}: update by push` → `fbdb6f8`；
> `git ls-remote` 双向确认）。旧的「origin tip = f2455ec」引用已失效。

## 2. 线上静态资源逐文件比对（6 个）

线上取自 `https://analytics.hitechanalysis.top/<file>`；基���为本地 HEAD = 远端 tip `fbdb6f8`。

| 文件 | 线上 sha256 | 与 fbdb6f8 一致 |
|---|---|---|
| `web/app.js` | `e2d4da639a34ee05c088429d1cbacafe1b6b94bfc40eefb8c12cdba2548b8399` | ✅ |
| `web/index.html` | 线上 `/index.html` 受登录态保护（302 → 登录页），改为容器内逐字节核验 → `5c92a3cd7b238b19acb1a4ab3e7d771df3bba16bdf6b15bb0484393b1bb5b676` | ✅ |
| `web/styles.css` | `fc165ea20b23f1f022a0986cf177919a262ed98790633c38071e1d28a68c316a` | ✅ |
| `web/tiktok-ui-v1.js` | `36bba6af9d68026b2e4005b8a5b669cdef117ed92f8d86f82b94f373e4d1b12f` | ✅ |
| `web/shop-health-ui-v1.js` | `911c5ba655c8aa54b444514e6c5768dcf9845c7bd1c773869840d157f0b652d3` | ✅ |
| `web/platform-connections-ui-v1.js` | `c4a28909bb4a8afcb87c13166534666c88054cee51cf68721700898d671debd0` | ✅ |

> `platform-connections-ui-v1.js` 在本轮开始时线上仍是 `7eeb2d5e…`（= `c897a0c` 版本），
> 12:35 部署后变为 `c4a28909…`（= `fbdb6f8` 版本）—— 这正是本轮唯一的真实差异点。

## 3. 容器级全量对账（423 文件基准 × 3 容器）

| 容器 | 镜像创建时间 | vs 本地 HEAD `fbdb6f8` |
|---|---|---|
| `app-1` | 2026-12-03 12:35:04 | 416 一致 / 7 DIFF / 0 缺失 / 0 多出 |
| `worker-1` | 2026-12-03 12:35:04 | 416 一致 / 7 DIFF / 0 缺失 / 0 多出 |
| `oauth-1` | 2026-12-02 23:18:37 | 384 一致 / 27 DIFF / 12 缺失 |

- app/worker 的 7 个 DIFF **全部落在 `scripts/` 与 `test/`**（非运行时，src/ 不加载）：
  `scripts/bootstrap-brand-portal-principal.cjs`、`scripts/probe-shopee-apps.cjs`、
  `test/{ad-link-search, brand-portal-principal, erp-authorization-truth,
  skill-report-repository, stale-page-detection}.test.cjs`。
  → **`src/` 与 `web/` 运行时文件 100% 一致。**
- `oauth-1` 落后，但**依赖闭包与本轮变更集交集为空**：
  `oauth-server.js` 的 require 闭包 = {config, oauth-router, oauth-server,
  oauth-service, oauth-state-repository, pg, token-crypto, token-repository}（8 个），
  与本轮 20 个 src/web 变更文件 **交集 = 0**。
  且四个 OAuth 回调路由（`/app/oauth/callback` 等）实现在 **app 容器**的
  `src/http-router.js` + `src/app-oauth-service.js`，两者均已更新。
  → **oauth 容器落后不影响功能。**

## 4. 端点与 health（独立复核，非脚本自述）

| 路径 | 状态码 |
|---|---|
| `/connections.html` | **200** ✅ |
| `/connections` | **302** → `/login?return=%2Fconnections` ✅ |
| `/api/shopee-analytics/health` | **200** `{"ok":true,"module":"shopee-analytics","mode":"read-only","scriptRevision":"mx729uu5"}` ✅ |
| `/` | 302 → `/login?return=%2F` |
| `/login.html` | 200 |
| `/app.js` | 200 |
| `/platform-connections-ui-v1.js` / `/tiktok-ui-v1.js` / `/styles.css` / `/shop-health-ui-v1.js` | 200 |

`scriptRevision=mx729uu5` 解码 = **2026-12-03 12:35:09** → 即 12:35 那次容器重建。

### 运行时层面确认线上跑的是新代码
`GET /api/shopee-analytics/app/oauth/callback?state=x&code=y` 返回 **HTML 页面**
（`<title>应用授权 授权未完成…`）。旧代码（`f2455ec`）在成功路径返回
`res.json({ok:true, role, shopId, shopIds})`；新代码改为 `respondWithOAuthOutcome()`
跳回 `/?panel=connections`。→ **线上确实在跑 `fbdb6f8` 的代码。**

## 5. Schema

- `tiktok_creator_daily` **存在**，**23 列**，列序/类型/默认值/主键与
  `shopee-analytics/schema.sql` 第 1298 行建表语句**完全一致**，0 行数据。
- public 表共 **61** 张。
- 本轮变更范围 `f2455ec..fbdb6f8` 内**没有任何 `.sql` 变更**（`git diff --name-only` 复核），
  故无待应用的 schema。

## 6. 备份

**本轮未产生新备份**（未执行部署）。

- 备份目录 `shopee-analytics/deploy/desktop/runtime/backups`：**38 份 / 4,045,758,989 B (3.77 GiB)**
- 最新一份：`shopee-analytics-20261203-112733.dump`，**166,441,753 B (158.74 MiB)**，
  2026-12-03 11:27:49（Round 290 生成），sha256 `81458580ae37f1ba3286d4f2380042b9079325444fbddc1f11096acbf21fbced`
- D 盘余量 **10.58 GiB (11,361,681,408 B)**

> 12:35 那次部署**没有做 pg_dump 备份**（其命令输出只有 build + up，无备份步骤）。
> 本轮变更范围无 DDL，schema 已是正确状态，无回退点缺口。

## 7. 生产机 git 状态（下一步部署前必须处理）

```
HEAD = f2455ec   分支 = fix/shopee-brand-portal-modern-oauth-20261027
已跟踪文件本地改动：23 个（工作区内容 = fbdb6f8）
```

`deploy-analytics-windows.ps1` 第 4 步的安全闸门（工作区有已跟踪文件本地改动 → 中止）
**仍会触发**。而现在 origin 已推进到 `fbdb6f8`，一旦这 23 个改动在生产机被
提交或清理，`git pull --ff-only` 就能正常快进，ps1 可完整跑通。
**建议**：在生产机把这 23 个文件提交（内容已等同 `fbdb6f8`），再执行 ps1。

## 8. 本轮未执行的动作

- 未运行 `deploy-analytics-windows.ps1`
- 未手动 `git pull` / `docker build` / `docker compose`
- 未触发已废弃的 `deploy-production.yml`
- 未 stash / checkout / reset，未丢弃任何改动
- 未推送任何分支（推送由并发执行方完成）
- 未修改生产机上的 ps1（sha256 `286c5f0f8817885a3bf209cac6d675f878feb04a478fcbf2277a25b805b53047`，与仓库字节一致）
