# 本地独立开发测试环境（Mac）

> 建立日期：2026-12-10
> 适用范围：在 Mac 上开发 Shopee Analytics，与生产完全隔离。
> 本文件只记录**实测通过**的步骤与事实，不含任何密钥 / Partner Key / token。

## 为什么需要独立环境

生产服务器（`analytics.hitechanalysis.top`）是 Windows 台式机上的多容器栈
（Cloudflare Tunnel → Docker → PostgreSQL）。本地开发**不应连接生产数据库**，
也不应依赖生产容器是否在线。本方案在本机跑一个独立的 PostgreSQL 空库 + 只读服务，
与生产在网络、端口、凭据三个层面完全隔离。

## 实测环境前提

| 项 | 要求 | 本机实测 |
|---|---|---|
| Node.js | ≥ 22（生产镜像为 node:22-bookworm-slim） | v22.23.4 ✅ |
| npm | ≥ 9 | 10.9.9 ✅ |
| Docker / Homebrew / psql | **不需要** | 本机均无，环境照常跑通 ✅ |

关键发现：这套模块的绝大多数测试是**纯逻辑测试，不需要数据库**。
完整测试套件（`node shopee-analytics/test/run-all.cjs`）实测结果：
**463 项语法检查 + 233 个测试文件，全部通过，无需 PG、无需 Docker。**

## 两层本地环境

### 第一层：纯测试（零依赖，最快）

在仓库根目录执行：

```bash
node shopee-analytics/test/run-all.cjs
```

用途：改完任何 `src/` 逻辑后立即回归，秒级反馈。不需要数据库。

### 第二层：独立数据库 + 本地服务（完整）

本机没有 Docker / Homebrew / psql，采用 npm 包 `embedded-postgres` 提供
预编译 PostgreSQL 16 二进制（与生产 PG 版本一致），无需管理员权限。

#### 1. 建独立目录并安装

```bash
mkdir -p local-dev/pgdata && cd local-dev
npm init -y
npm install embedded-postgres@16.16.0-beta.19
```

`local-dev/` 已加入 `.gitignore`，不会入库。

#### 2. 启动独立 PG 空库

`embedded-postgres` 的 Node API 带 `exit-hook`，Node 进程退出会自动停库，
**不适合常驻**。改用其自带的 `pg_ctl` 二进制直接管理，数据库作为独立后台进程常驻：

```bash
cd local-dev
BIN="$PWD/node_modules/@embedded-postgres/darwin-arm64/native/bin"
LIB="$PWD/node_modules/@embedded-postgres/darwin-arm64/native/lib"

# 首次初始化（只需一次）
DYLD_LIBRARY_PATH="$LIB" "$BIN/initdb" -D "$PWD/pgdata" -U postgres --auth=trust

# 启动（监听 127.0.0.1:15432，避开生产 5432）
DYLD_LIBRARY_PATH="$LIB" "$BIN/pg_ctl" -D "$PWD/pgdata" \
  -l "$PWD/pgdata/server.log" -o "-p 15432 -h 127.0.0.1" -w start
```

> arm64 Mac 路径为 `darwin-arm64`；Intel Mac 改为 `darwin-x64`。

#### 3. 建开发库并应用 schema（空库，无生产数据）

```bash
# 用 node 的 pg 客户端建库（无需 psql）
node -e "
const {Client}=require('./node_modules/pg');
(async()=>{const c=new Client({host:'127.0.0.1',port:15432,user:'postgres',database:'postgres'});
await c.connect();await c.query('CREATE DATABASE shopee_analytics_dev');await c.end();})();
"

# 应用生产 schema 到空库（8 个 schema 文件，1456 行主 schema）
cd ..
SHOPEE_ANALYTICS_APPLY_SCHEMA=YES \
SHOPEE_ANALYTICS_DATABASE_URL='postgresql://postgres@127.0.0.1:15432/shopee_analytics_dev' \
node shopee-analytics/scripts/apply-schema.cjs
```

实测：应用后本地库建立 **64 张表**（`shopee_ad_campaign_daily` 等），
全部来自 schema DDL，**不含任何生产数据行**。

#### 4. 配置本地 `.env`（不入库）

在 `local-dev/.env.dev` 写入最小配置，要点：

- `SHOPEE_ANALYTICS_DATABASE_URL` 指向本地 `127.0.0.1:15432/shopee_analytics_dev`
- `FEISHU_AUTH_ENABLE=NO`（本地关闭登录，fail-closed）
- `SHOPEE_TOKEN_MASTER_KEY` 用本地生成的 32 字节 base64（仅本地自测用）
- 部署状态文件路径指向 `/tmp`，避免误读生产状态
- **不放任何生产 Partner Key / token / 密码**

#### 5. 启动本地服务并验证

```bash
cd <仓库根>
node -r dotenv/config shopee-analytics/src/standalone-server.js \
  dotenv_config_path=local-dev/.env.dev
```

实测结果：

| 接口 | 结果 |
|---|---|
| `GET /api/shopee-analytics/health` | 200 `{"ok":true,"mode":"read-only",...}` |
| `GET /` | 200，返回「电商运营系统」页面 |
| `GET /api/shopee-analytics/status` | 400（需 `shop_id` 参数，属正常） |

## 前端改动的即时生效

前端是**原生静态文件**（`shopee-analytics/web/` 下的 HTML/CSS/JS，无构建步骤），
由 `express.static(webDir)` 直接从磁盘读取。因此：

- 改 `web/` 下的文件 → 本地刷新浏览器即生效（必要时强刷绕过缓存）
- **不需要**重新构建镜像
- 线上则必须走「commit → push → 生产机重新构建镜像 → Cloudflare 缓存过期」才会更新

## 与生产的隔离保证

| 维度 | 本地开发 | 生产 |
|---|---|---|
| 数据库 | `127.0.0.1:15432` 独立空库 | Windows 台式机 PG（5432） |
| 端口 | 3090 / 3091 / 15432 | 经 Cloudflare Tunnel |
| 凭据 | 本地生成，无生产密钥 | 生产 `.env`（不入 Git） |
| 前端生效 | 刷新即生效 | 需重建镜像 |

## 安全边界

- 本地 `.env`、数据库目录均在 `.gitignore`，**绝不提交**
- 提交到 `dev/**` 分支不会触发生产部署：
  - `shopee-analytics-ci.yml` 仅对 `fix/**`、`feat/**` 的 push 触发测试
  - `shopee-desktop-deploy-safety.yml` 仅在 pull_request 触发
  - `deploy-production.yml` 已废弃，仅手动触发
  - 生产部署实际由 Windows 计划任务拉取，与本地分支无关
