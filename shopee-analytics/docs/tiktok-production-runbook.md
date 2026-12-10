# TikTok 生产机操作清单（照着做即可）

> 目标：把 TikTok Shop 店铺授权 + 广告线授权在生产机上真正跑通，并按需开启周期自动同步。
> 适用版本：提交 `21b8b0de` 之后的代码（`configure-tiktok.ps1` 已随自动部署同步到生产机）。
>
> ★ 全程不需要把任何密钥发到聊天里、不需要提交进 Git。

---

## 〇、先确认前提

| 事项 | 状态 | 说明 |
|---|---|---|
| 代码已同步到生产机 | ✅ | 自动部署已验证 `lastDeployedCommit = runningCommit = 21b8b0de` |
| `configure-tiktok.ps1` 已在生产机 | ✅ | 位于 `shopee-analytics\deploy\desktop\`，随每次发版同步 |
| 凭据 | ⬜ | 需要你本人在 TikTok 后台取，共 5 个（见第二节） |
| Docker Desktop 正在运行 | ⬜ | 脚本重建容器需要它 |

> ⚠️ **关于路径**：旧文档里的 `D:\电商数据分析系统\psi-inventory-feishu-auth\...` 是**上一台主机**的
> 绝对路径，服务器迁移后已失效。下面全部改用「仓库相对路径」，并在第 1 步教你怎么定位仓库。

---

## 1️⃣ 定位生产机上的仓库目录（必做，一次就够）

打开**管理员 PowerShell**（开始菜单搜 PowerShell → 右键「以管理员身份运行」）：

```powershell
# 找出 configure-tiktok.ps1 在哪（首次可能要点一次，几十秒）
Get-ChildItem -Path C:\ -Filter configure-tiktok.ps1 -Recurse -File -ErrorAction SilentlyContinue |
  Select-Object -First 3 -ExpandProperty FullName
```

输出形如：

```
C:\some\where\psi-inventory\shopee-analytics\deploy\desktop\configure-tiktok.ps1
```

**记下这个路径**。它的上溯目录（含 `shopee-analytics` 子目录的那一层）就是仓库根目录。

> 💡 记不住？把上一步的路径保存到本文件：`$Repo = 'C:\some\where\psi-inventory'`
> （后面每一步都可以用它；下面的命令我直接用 `$Repo` 代替具体路径。）

---

## 2️⃣ 取得 5 个凭据（只有你能取）

### 店铺授权线（Shop）—— Partner Center

入口：<https://partner.tiktokshop.com/> → 登录 → **App & Authorization** → 你的应用 → **App Detail**

| # | 要填的值 | 在哪找 | 填入脚本的提示 |
|---|---|---|---|
| ① | App Key | App Detail → Basic Information | ① Shop 应用 App Key |
| ② | App Secret | 同上 | ② Shop 应用 App Secret |
| ③ | Service ID | App Detail → **授权的 API 服务** | ③ Shop 应用 Service ID |

### 广告授权线（Marketing）—— TikTok for Business

入口：<https://business-api.tiktok.com/portal> → **My Apps**（这是**另一套独立应用**）

| # | 要填的值 | 填入脚本的提示 |
|---|---|---|
| ④ | App ID | ④ Marketing 应用 App ID |
| ⑤ | App Secret | ⑤ Marketing 应用 App Secret |

> ★ **两套凭据不能混用**，也不需要互相替代。Shop 侧是卖家授权，Marketing 侧是广告主授权。
>
> ★ **Service ID 填哪个**：取决于你申请了哪些 API 服务。至少要有
> `Shop Authorized Information`（拿店铺台账）、`Order`、`Product`、`Finance`、
> `TikTok Shop Analytics`。填了没申请的服务会被平台拒。

### 执行前必须确认的三件事

1. **回调地址已登记**：应用后台「授权回调地址」要登记下面这个（两个应用各登记各自的）：
   ```
   店铺授权：https://analytics.hitechanalysis.top/api/shopee-analytics/tiktok/oauth/callback
   广告授权：https://analytics.hitechanalysis.top/api/shopee-analytics/tiktok/marketing/oauth/callback
   ```
   脚本会**自动写入这两个值**，所以登记时必须用完全一样的字符串。
2. **测试版应用要加测试用户**：应用处于「测试版」时，要授权的店铺账号必须加进测试用户名单，
   否则授权页会提示「仅对 25 位授权用户开放」而失败。
3. **Marketing 应用要申请 Marketing API 产品**并等审核通过（基础权限通常几个工作日）。

---

## 3️⃣ 跑配置脚本

```powershell
cd $Repo\shopee-analytics\deploy\desktop
powershell -ExecutionPolicy Bypass -File .\configure-tiktok.ps1
```

脚本会依次做 5 件事：

1. **定位** `runtime\.env`（从当前目录向上逐级找，找不到会报错并给出搜索命令）；
2. **备份**成 `runtime\.env.bak.<时间戳>`；
3. **交互式**问你 5 个值（**输入不回显，屏幕不显示是正常的**，粘贴后直接回车）；
4. **写入** `runtime\.env`：只替换/追加那 8 个 TikTok 变量，其余配置原样保留；
   并自动补上两个回调地址与 `TIKTOK_REGION_GROUP=ROW`；
5. **重建容器** `app / oauth / worker`（环境变量是启动时读的，必须重建才生效），
   最后打印一张「已配置 / 未配置」自检表（**不显示任何密钥值**）。

### 预期输出

```
找到配置文件: C:\...\shopee-analytics\deploy\desktop\runtime\.env
已备份到: C:\...\runtime\.env.bak.20261210-171500

下面逐项粘贴值后回车（屏幕不显示输入，属正常）。
① Shop 应用 App Key: ********
② Shop 应用 App Secret: ********
③ Shop 应用 Service ID（应用详情 → 授权的 API 服务）: ********
④ Marketing 应用 App ID（TikTok for Business 门户）: ********
⑤ Marketing 应用 App Secret: ********
已写入 8 个变量（其它配置未改动）。
...
=== 配置自检（不显示值）===
  TIKTOK_APP_KEY                          已配置
  TIKTOK_APP_SECRET                       已配置
  TIKTOK_SERVICE_ID                       已配置
  TIKTOK_REDIRECT_URL                     已配置
  TIKTOK_MARKETING_APP_ID                 已配置
  TIKTOK_MARKETING_APP_SECRET             已配置
  TIKTOK_MARKETING_REDIRECT_URL           已配置
  TIKTOK_REGION_GROUP                     已配置
```

**8 项全部显示「已配置」才算成功。** 有「★ 未配置」就重跑一次脚本。

### 出错了怎么办

| 现象 | 原因 | 处理 |
|---|---|---|
| `没找到 runtime\.env` | 不在仓库目录里 | 回第 1 步重新定位，或用 `-RepoRoot $Repo` |
| `找不到可用的 Docker Compose` | Docker Desktop 没运行 | 启动 Docker Desktop，等它完全起来再重跑（凭据已写入，不会丢） |
| `容器重建失败（退出码 xxx）` | 同上或端口占用 | 凭据**已写入** `.env`；启动 Docker 后手工执行：<br>`docker compose --env-file runtime/.env up -d --force-recreate app oauth worker` |
| 某项显示「★ 未配置」 | 那一步粘贴时是空的 | 重跑脚本（会先备份再覆盖，幂等） |

> 🔐 凭据只在生产机本地输入。**不要**把值发到聊天里、**不要**贴进 Git、
> **不要**截图分享 `runtime\.env` 的内容。

---

## 4️⃣ 验证配置已生效

### 4.1 平台接入页自检

浏览器打开 <https://analytics.hitechanalysis.top/connections> → **平台接入** → **TikTok Shop** tab：

- 应当看到 **TikTok Shop Open API** 卡片，配置清单显示全部已配置（或不再显示缺项）；
- **点「授权」** → 浏览器应跳到 TikTok 授权页（`services.tiktokshop.com`）。

### 4.2 接口层验证（需登录）

```
GET https://analytics.hitechanalysis.top/api/shopee-analytics/tiktok/config
```

应返回 `shop.ready = true`、`shop.missing = []`。该接口**只回「配没配」，不回密钥值**。

> ★ 关于回调地址的口径：`TIKTOK_REDIRECT_URL` **留空也能授权** ——
> 代码会用 `FEISHU_EXTERNAL_BASE_URL` 自动拼出回调地址。配置自检与授权入口现在共用同一份判定，
> 不会再出现「配置页说没配齐、但其实能授权」的矛盾。

---

## 5️⃣ 授权店铺

在 TikTok 授权页勾选要接入的店铺 → 同意 → 浏览器跳回本站（会 redirect 到
`/connections?tiktok=connected&shops=N`）→ **TikTok Shop tab 里应出现店铺台账**。

再点一次 **平台接入 → TikTok Shop tab → 授权**，走一遍 **Marketing 广告授权**
（独立应用、独立流程、独立 24 小时 token）。

### 授权失败对照表

| 现象 | 原因 | 处理 |
|---|---|---|
| 跳回来报「参数无效」 | 回调地址与应用后台登记的不一致（差一个字符也不行） | 两边逐字符核对 |
| 提示「仅对 25 位授权用户开放」 | 应用是测试版，店铺账号不在测试用户名单 | 去后台把店铺账号加进测试用户 |
| 报权限不足 / 40101 | App Key 与 App Secret 不是同一个应用的 | 重新从同一个应用复制 |
| 授权成功但没有店铺 | `TIKTOK_SERVICE_ID` 对应的服务不含 `Shop Authorized Information`，或未审核通过 | 去 App Detail 确认服务与审核状态 |
| 改了 `.env` 没生效 | 没重建容器 | 重跑脚本，或手工 `up -d --force-recreate` |

---

## 6️⃣（可选）开启 TikTok 周期自动同步

**默认是关闭的** —— 也就是说你现在什么都不做，系统的定时同步行为与接入 TikTok 之前**完全一样**。

想让它每天自动拉 TikTok 数据时，再做下面这一步。

### 6.1 打开总开关

```powershell
cd $Repo\shopee-analytics\deploy\desktop
# 在 runtime\.env 末尾追加（幂等：已存在就替换成 YES）
$envFile = Join-Path (Get-Location) 'runtime\.env'
Copy-Item $envFile "$envFile.bak.$(Get-Date -Format 'yyyyMMdd-HHmmss')" -Force
$content = Get-Content $envFile -Raw
if ($content -match '(?m)^TIKTOK_ANALYTICS_ENABLE_SCHEDULED_SYNC=') {
  $content = [regex]::Replace($content, '(?m)^TIKTOK_ANALYTICS_ENABLE_SCHEDULED_SYNC=.*$', 'TIKTOK_ANALYTICS_ENABLE_SCHEDULED_SYNC=YES')
} else {
  $content = $content.TrimEnd() + "`r`nTIKTOK_ANALYTICS_ENABLE_SCHEDULED_SYNC=YES`r`n"
}
[IO.File]::WriteAllText($envFile, $content, (New-Object System.Text.UTF8Encoding($false)))

# 重建 worker（调度器跑在 worker 容器里）
docker compose --env-file runtime/.env up -d --force-recreate worker
```

### 6.2 开启后会发生什么

| 任务 | 触发时机 | 说明 |
|---|---|---|
| Shop 数据同步 + Shop token 刷新 | 每天两次全量刷新（UTC 02:30 / 10:30，即印尼/泰国当地约 09:30 / 17:30） | 复用既有脚本，拉订单/商品/结算等 |
| Marketing token 刷新 | 同上 | 24 小时 token 是例行维护；只换凭据，不写业务数据 |
| Marketing 报表同步 | 同上 | **需要额外配置映射**，见 6.3 |

- 只在 daily 全量窗口跑，**不进**每小时增量；
- 只有 `PRODUCTION` 部署模式会跑（`OFFLINE_BASELINE` / `PILOT_GMV_MAX` 一律跳过）；
- 每个子任务失败**独立隔离**，不会影响 Shopee 主同步与 Skill 报告。

### 6.3 Marketing 报表需要人工映射（重要）

报表要落到具体店铺，需要 `advertiserId → (shopId, shopCipher)` 的对应关系。
**系统授权时只保存了 `advertiser_id`**，TikTok 也没有在授权响应里给出 `shop_cipher`，
所以这个映射**只能人工提供**。

不配的后果：**报表同步会自动跳过并输出「未同步 · 缺映射」告警，不写任何业务数据**
（不会拿 `advertiser_id` 冒充 `shop_id` 写库 —— 那是错误口径的假数据）。
上面两项（Shop 数据、token 刷新）照常跑，不受影响。

配法：在 `runtime\.env` 里加一行 JSON：

```
TIKTOK_MARKETING_ADVERTISER_STORE_MAP={"<advertiser_id>":{"storeIds":["<shop_id>"],"shopCipher":"<cipher>","regionGroup":"ROW"}}
```

- `advertiser_id`：Marketing 授权后可在开发者门户看到；
- `shop_id` / `shop_cipher`：Shop 授权后的店铺台账里（平台接入页 TikTok tab 的店铺列表）；
- `regionGroup`：`ROW`（东南亚）或 `US`。

**校验很严**：缺 `shopCipher` 或 `storeIds[0]` 的条目会被**拒绝**并逐条告警，不会被"猜测"补全。

> 这份映射是**人工配置**，系统日志里会明确标注来源为
> `manual operator config, not an API result`，不会冒充 API 抓取结果。

### 6.4 确认调度器确实在跑

```powershell
# 看 worker 容器日志里的 TikTok 事件
docker compose --env-file runtime/.env logs --tail 200 worker |
  Select-String -Pattern 'tiktok-scheduled'
```

正常会看到 `tiktok-scheduled-skip`（未开启时的说明）或 `tiktok-scheduled-start` /
`tiktok-scheduled-success`（开启后的实际执行）。

---

## 7️⃣ 一页速查

```
① 定位仓库    Get-ChildItem -Path C:\ -Filter configure-tiktok.ps1 -Recurse -File -EA SilentlyContinue | Select -First 3 FullName
② 配凭据      cd $Repo\shopee-analytics\deploy\desktop
              powershell -ExecutionPolicy Bypass -File .\configure-tiktok.ps1
              → 依次粘贴 5 个值（不回显），确认自检 8 项全「已配置」
③ 验证        GET /api/shopee-analytics/tiktok/config   → shop.ready = true
④ 授权店铺    平台接入 → TikTok Shop tab → 授权 → 勾选店铺 → 同意
⑤ 广告授权    平台接入 → TikTok Shop tab → 再点一次授权（Marketing，独立应用）
⑥ 开周期同步  runtime\.env 加 TIKTOK_ANALYTICS_ENABLE_SCHEDULED_SYNC=YES
              + 重建 worker；如需报表再加 TIKTOK_MARKETING_ADVERTISER_STORE_MAP=...
```

---

## 附：安全红线

- ❌ 密钥不要发到聊天里、不要贴进 Git、不要截图分享 `.env` 内容
- ❌ 不要手工改 `auto-deploy.ps1` 的排除规则（`/XD runtime /XF .env`）——
   它正是保证发版**不会覆盖**你写入的凭据的那道闸
- ✅ `runtime\.env` 已被 `.gitignore` 排除，脚本每次写入前都会自动备份
- ✅ 自动部署只同步代码，**永远不会**动 `runtime\.env` 与 `runtime\` 目录
