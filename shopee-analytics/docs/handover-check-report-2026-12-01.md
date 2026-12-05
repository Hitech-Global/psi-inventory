# 电商数据分析系统接手检查报告

> 检查时间：2026-12-01 上午
> 范围：只读检查，未修改任何代码、数据库或部署配置
> 结论：**系统本身健康，唯一阻塞是 Desktop Commander 账号不匹配**

---

## 一、Desktop Commander 设备 —— ❌ 阻塞

### 实测结果

```
$ python3 scripts/dc.py devices
1. madingdezaochendeMacBook-Pro.local
   Status: Offline
   ID: 343f5de4-…   Last seen: 694h ago
```

**账号下只有这台 Mac，且离线。无任何设备在线。**

用存储的 Hitech台式 ID（`244d4a32-…`）直连，服务端明确返回：

```
No Desktop Commander device is currently online.
Registered devices:
- madingdezaochendeMacBook-Pro.local (id: 343f5de4-…, last seen 694h ago)
```

### 根因（不是新问题）

**★ `shopee-analytics/docs/remote-access.md`（11-01 复核）已记录同一结论**：

> 唯一阻塞是 Desktop Commander 账号不匹配。
> **Hitech 台式机配在了另一个 Desktop Commander 账号下。**
> 设备按账号隔离 —— 不在同一账号就既看不到也调不到。

| 项 | 值 |
|---|---|
| 本机 token 的 `who_am_i` | `martin0000118@gmail.com`（Google 登录）|
| 该账号下的设备 | 只有 `madingdezaochendeMacBook-Pro.local` |
| Hitech 台式 | 在**另一个**账号下 |

### 解法（文档已给出，选一条）

**方案 A（推荐）** —— 在 **Hitech 台式机**上：

```powershell
npx -y @wonderwhy-er/desktop-commander@latest remote --logout   # 若当前是别的账号
npx -y @wonderwhy-er/desktop-commander@latest remote
```
浏览器弹窗 → 用 **`martin0000118@gmail.com`** 登录 → 确认配对码 → **保持窗口运行**

**方案 B** —— 把**这台 Mac** 退出并登录台式机所在的那个账号：
```bash
npx -y @wonderwhy-er/desktop-commander@latest remote --logout
npx -y @wonderwhy-er/desktop-commander@latest remote
```

**★ 配好后**：`python3 scripts/remote-exec.py --list` 会返回两台 ✅

---

## 二、代码目录 / Git 分支 / 工作区 —— ✅（本地镜像）

**★ 这台 Mac 上是同一仓库的完整镜像** ✅（台式机上的状态待设备恢复后复核）

| 项 | 值 |
|---|---|
| 仓库 | `Hitech-Global/psi-inventory` |
| 目录 | `/Users/wwt46/WorkBuddy/2026-10-30-14-22-28` |
| 电商系统 | `shopee-analytics/`（与 PSI 库存系统分离）|
| 当前分支 | `fix/shopee-brand-portal-modern-oauth-20261027` |
| HEAD | `7ff60e2` feat(shopee): the platform window carries the shop connections |
| **已跟踪文件** | **全部干净 ✅（无他人未提交修改）** |
| 未跟踪文件 | 30 个（见下）|

### ⚠️ 未跟踪文件里有他人的工作 —— 未触碰

```
scripts/r268_step0_20261128_1135.py … r277_webtree_20261130_1256.py   ← 11-28～11-30 他人所做
shopee-analytics-14-commits.patch    ← 同账号 10-31～11-30 的 13 个 commit
psi-inventory-portability.patch
PR_DESCRIPTION.md
```

**★ 这批 `r268~r277` 是 11-28～11-30 期间由他人在这台 Mac 上并行完成的** ⚠️
**★ 已按要求全程只读，未修改、未删除、未提交其中任何内容** ✅

---

## 三、GitHub 访问权限 —— ⚠️ 读 ✅ / 写 ❌

| 权限 | 状态 | 说明 |
|---|---|---|
| 读取 | ✅ | `git ls-remote` 正常；远端 tip = `846b906b` |
| 写入 | ❌ | 钥匙串里的 PAT（`ghp_…`，账号 `martin0000118-dev`）**已失效**，API 返回 401 |
| SSH | ❌ | `~/.ssh/gh_deploy` 未注册到该账号（`Permission denied (publickey)`）|
| gh CLI | ❌ | 未安装 |

### ★★ 现成工具链已在本地 —— 不必重造

**★ `shopee-analytics-14-commits.patch` 里的 commit 06～13 显示，10-31～11-30 期间已专门做过一整套 PAT 推送工具** ⚠️ **且全部在本地** ✅：

| 脚本 | 作用 |
|---|---|
| `scripts/save-github-pat-from-clipboard.sh` | **从剪贴板读 PAT** → 立即清空剪贴板 → 校验 scope → dry-run 推送 ✅ |
| `scripts/push-with-pat.sh` | 用 PAT 推送 ✅ |
| `scripts/diagnose-github-pat.sh` | PAT 权限诊断 ✅ |
| `scripts/save-github-pat.sh` | 从 `/dev/tty` 读并存进钥匙串 ✅ |
| `scripts/inject-github-pat.js` | 注入 git credential ✅ |
| `shopee-analytics/docs/create-pat-guide.md` | **权威指引** ✅ |

**★ 指南里两条我此前没掌握的关键事实** ✅：
1. **`Hitech-Global` 是个人账号**（不是组织），`martin0000118-dev` 是其 collaborator（实测 `push: true`）✅
2. **Classic PAT 必须同时勾 `repo` 和 `workflow`** ⚠️
   漏 `workflow` → GitHub 直接拒推：
   `refusing to allow a Personal Access Token to create or update workflow … without 'workflow' scope`
3. **令牌全程不经过聊天记录**（剪贴板读、立即清空）✅

### ★ 恢复推送的最短路径

```bash
cd /Users/wwt46/WorkBuddy/2026-10-30-14-22-28
# ① 在 GitHub 建 classic PAT（勾 repo + workflow），点「Copy token」
# ② 存进钥匙串（脚本会校验 scope 与仓库写权限，并 dry-run 推送）
bash scripts/save-github-pat-from-clipboard.sh
# ③ 推送
bash scripts/push-with-pat.sh
```

**★ 不需要 GitHub 凭据的备选**：仓库根目录已有 `shopee-modal-small.bundle`（**3.6KB**）
→ 传到台式机 → `git fetch <bundle> HEAD` + `git reset --hard FETCH_HEAD` → 重建容器 ✅

---

## 四、部署架构 / 运行环境 / 服务状态 / 访问地址 —— ✅

**★ compose 服务（8 个）**：`shopee-analytics/deploy/desktop/docker-compose.yml`

| 服务 | 作用 | 端口 |
|---|---|---|
| `postgres` | PostgreSQL 16.15-bookworm | 内部 |
| `ollama` | 本地大模型 | 内部 |
| `app` | 主服务（`src/http-router.js`）| `127.0.0.1:3090` |
| `oauth` | 授权回调服务 | `127.0.0.1:3091` |
| `worker` | 定时同步 | — |
| `ad-group-import-worker` | 广告组异步导入 | — |
| `schema` / `preflight` | 一次性任务 | — |

**★ 端口只绑 `127.0.0.1`** → 外部经反向代理访问 ✅
**★ 访问地址**：`https://analytics.hitechanalysis.top` ✅

### ★ 线上实测（公网，只读）

```
GET /api/shopee-analytics/health   → 200  {"ok":true,"module":"shopee-analytics","mode":"read-only"}
GET /api/shopee-analytics/shops    → 401  {"error":"AUTH_REQUIRED"}   ← 正常，需登录
```

### ★ 数据库可用性 —— 由既有门禁脚本实测证明

`scripts/r277_step0_20261130_1256.py`（**部署前门禁**）**8/8 检查全过** ✅：

```
✓ 多文件比对：app.js / index.html / styles.css / tiktok-ui-v1.js 与远端 tip 逐字节一致
✓ 变换判别力自证（transform 能分辨不同提交）
✓ schema：tiktok_creator_daily 表存在 —— 真实店铺 http=200，假店铺 http=403（权限先于查询）
✓ 匿名端点：/connections.html → 200，/connections → 302（登录态语义正确）
✓ health → 200
✓ app/status-all → 200，roles=[MARKETING, VIDEO, ONLINE, STORE_OPS_BRAIN, ORDER_ANALYSIS]
NEEDS_DEPLOY=False
```

**★ 真实店铺返回 200、假店铺返回 403 而非 500** ✅ —— 说明数据库连通、鉴权链正确、权限判断在查询之前 ✅

### ★ 隔离边界（已亲自复验）

| 方向 | 实测 |
|---|---|
| `shopee-analytics/` → PSI 服务端 | **无任何 `require('../../server\|lib\|src/')`** ✅ 完全独立 |
| PSI `server.js` → `shopee-analytics/` | **无引用** ✅ PSI 运行时未被侵入 |

**★ 符合「不影响 PSI」的要求** ✅

### ★ 四层结构

```
接入层  src/shopee-client.js · src/sync-*.js · src/shop-sync-runner.js
          25 端点 · 4 个 App 角色 · HMAC-SHA256 签名 · 分页游标
   ↓ 原始快照 → 归一化事实
数据层  schema.sql（39 张 shopee_* 表）· src/*-repository.js
          raw snapshots · 历史表 · 事件日历 · sync_state 断点续传
   ↓ 确定性计算 + 版本化输入
分析层  src/analysis-package.js → src/skill-*.js → shopee_skill_reports
          平台无关归一化 · Skill 版本绑定 · FACT/INFERENCE 分离
   ↓
呈现层  web/（原生 JS，零构建）· src/http-router.js（30 端点）
          Country → Brand → Shop → Campaign → SKU 五级下钻
```

---

## 五、本地代码 vs GitHub —— ⚠️ 落后 4 个 commit

| | commit | 说明 |
|---|---|---|
| 远端 tip | `846b906b` | the other applications are read as one table（11-05）|
| 本地 HEAD | `7ff60e2` | the platform window carries the shop connections（11-30）|

**★ 本地领先 4 个 commit，全部已测试通过** ✅（350 语法 + 152 测试文件全绿 ✅）
**★ 生产跑的是远端 tip（11-05 那版）** ✅ —— 与线上文件指纹逐字节一致 ✅

**★ 这 4 个 commit 的内容**：
`7ff60e2` 弹窗化（入口改开弹窗 + 弹窗内加「店铺连接」区）
`66e4616` 其它应用六列表格 + `/app/status-all` 支持一次拿全部 + 补可见性过滤
`77c772d` 平台接入改两个 tab（Shopee / TikTok Shop）
`42752f8` / `06e9ecd` TikTok 授权自检与配置指引

**★ 远端与本地那 4 个「远端有」的提交，内容逐个比对完全一致** ✅（只是 hash 不同 —— 那几次用 GitHub API 推送，API 会重建 commit 树）

---

## 六、项目开发文档 —— ✅ 11 份

| 文档 | 内容 |
|---|---|
| `architecture-and-progress-report.md` | **架构与进度总纲**（四层结构、隔离边界、39 表 / 30 端点）✅ |
| `production-deploy.md` | 生产部署流程 ✅ |
| `create-pat-guide.md` | **PAT 创建与存储（两种方案）** ✅ |
| `remote-access.md` | **远程接入状态与账号不匹配的解法** ✅ |
| `psi-integration-gate.md` | 与 PSI 的集成门禁 ✅ |
| `public-product-and-oauth.md` | 对外商品与授权 ✅ |
| `skill-architecture.md` | Skill 分层 ✅ |
| `tiktok-authorization-setup.md` / `tiktok-shop-setup-guide.md` | TikTok 授权与配置 ✅ |
| `tiktok-shop-decision-checklist.md` / `tiktok-shop-integration-assessment.md` | TikTok 接入评估 ✅ |

**★ 开发流程**：四层结构，每层有独立测试；`node test/run-all.cjs` 一条命令跑全量（350 语法 + 152 测试）✅

---

## 七、后续能否独立完成 —— 取决于设备恢复

| 环节 | 现状 | 前提 |
|---|---|---|
| 本地改代码 | ✅ 可 | — |
| 本地测试 | ✅ 可（350+152 全绿）| — |
| GitHub 提交 | ⚠️ 需先恢复 PAT | `save-github-pat-from-clipboard.sh` 一次搞定 ✅ |
| 台式机部署 | ❌ 需先恢复设备 | **Desktop Commander 账号一致** ⚠️ |
| 部署后验证 | ✅ 可 | `r277_step0` 门禁脚本 + 公网 curl ✅ |

**★ 除设备外，其余环节本机已全部就绪** ✅

---

## 八、阻塞点汇总

| # | 阻塞 | 严重度 | 解决动作 | 谁做 |
|---|---|---|---|---|
| 1 | **Desktop Commander 账号不匹配** —— 台式机不在本账号下 | 🔴 阻断远程操作 | 在台式机上 `--logout` 后用 `martin0000118@gmail.com` 重新登录 | **需人操作台式机** |
| 2 | **GitHub PAT 失效**（401）| 🟡 阻断推送 | 建 classic PAT（勾 `repo`+`workflow`）→ `save-github-pat-from-clipboard.sh` → `push-with-pat.sh` | 用户 + 我 |
| 3 | 4 个 commit 未上线 | 🟢 有绕过方案 | 推送后常规部署；或用 3.6KB bundle 直传 | 用户 + 我 |

**★ 建议顺序**：先做 2（我这边立刻能完成）→ 再做 1（需人碰台式机）→ 然后 3 ✅

---

## 九、本次检查遵守的约束

| 约束 | 遵守情况 |
|---|---|
| 只读检查，不改代码/数据库/部署配置 | ✅ 全程只读 |
| 不重新安装现有电商系统 | ✅ |
| 不影响 Shopee API 授权及数据同步 | ✅ 未触碰 token 与同步任务 |
| 不修改 PSI 系统 | ✅ 已复验双向零引用 |
| 不覆盖他人未提交的代码 | ✅ 30 个未跟踪文件全部保留原样 |
| 不在聊天中输出 API Key / Token / 数据库密码 | ✅ 全部以「已隐藏 / 长度 / 账号名」形式表述 |
