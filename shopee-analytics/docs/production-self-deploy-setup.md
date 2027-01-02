# 生产机「自部署」安装清单（一次性操作）

> ⚠️ **已废弃（2027-01-02 归档）**：本文是 2026-12 时 Windows 台式机「自部署」的一次性安装清单。
> **现状是生产机 = Mac 本机（Docker Desktop），唯一部署入口是
> `deploy/desktop/runtime/deploy-gate.sh`**，下方 PowerShell 安装命令已全部作废。
> 请以 `docs/production-deploy.md` 为准。以下内容仅作历史归档，勿据此操作。

> ## ⚡ 最简路径：一条命令
>
> 在**生产机的管理员 PowerShell** 里执行这一行就够了：
>
> ```powershell
> irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/a78430b66fd68e66cbca6f4fb2ecde7dea8cf797/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex
> ```
>
> 它会：拉远端最新代码 → 装 OpenSSH Server → 注册计划任务 → **验证它真的会每 5 分钟重复触发** → 立刻自检部署一次。
>
> 仓库是**公开**的，所以这一步匿名就能拉，不需要任何凭据。
>
> > ⚠️ URL 里的 **commit SHA 是钉死的**，不要换成分支名 ——
> > `raw.githubusercontent.com` 对分支路径会走缓存，可能给你一份旧脚本。
> > 换了 commit 就换 SHA。（2026-12-08 那次翻车排查就吃过这个亏。）
>
> 想先看内容再执行（更稳）：
> ```powershell
> $u = 'https://raw.githubusercontent.com/Hitech-Global/psi-inventory/a78430b66fd68e66cbca6f4fb2ecde7dea8cf797/shopee-analytics/deploy/bootstrap-self-deploy.ps1'
> irm $u -OutFile "$env:TEMP\bs.ps1"; notepad "$env:TEMP\bs.ps1"; & "$env:TEMP\bs.ps1"
> ```
>
> 下面是从零开始的完整步骤（等价，但每步都写清楚）。

---

## ⚠️ 2026-12-08 事故记录：任务注册成功，但只触发了一次

**现象**：12-07 18:20 那次部署成功后，计划任务**再也没部署过任何东西**（19 小时内远端推了 8 个 commit，线上纹丝不动）。

**根因**：`New-ScheduledTaskTrigger` 只给了 `-RepetitionInterval`，没给 `-RepetitionDuration`。

MS 文档（New-ScheduledTaskTrigger）原文：

> **-RepetitionInterval**: "The task will run, wait for the time interval specified, and then run again.
> **This cycle continues for the time that you specify for the _RepetitionDuration_ parameter.**"
> **-RepetitionDuration**: 默认值 **None**。

→ 不给 Duration = 重复周期没有长度 = **只触发一次**。

**为什么肉眼完全看不出来**：

| 核对项 | 当时的显示 | 是不是真的正常 |
|---|---|---|
| 任务状态 | `Ready` | ✅ 正常 |
| 账户 / 权限 | `SYSTEM` / `Highest` | ✅ 正常 |
| 下次运行 | `12/07/2026 18:21:50` | ⚠️ **那是第一次触发时间，永远看起来是对的** |
| 上次结果 | `267011`（0x41303 = 尚未运行） | ⚠️ 正常，但也没暴露任何问题 |

→ 注册成功 ≠ 会重复触发。**只有两样东西能证明它会再来一次**：
① 任务 XML 里有 `<Repetition><Duration>`；② 跑完一轮后 `NextRunTime` 往后推了。

**已修**（commit `766a1d7c`）：

- 触发器补 `-RepetitionDuration ([TimeSpan]::MaxValue)`；
- 4/5 核对：导出任务 XML，没有 `<Duration>` 直接失败退出；
- 5/5 SYSTEM 实测：触发一次后检查 `NextRunTime` 有没有往后推，没有就失败退出；
- 新增本地测试 `test/self-deploy-repetition.test.cjs`，把这些变成会失败的断言（不推 CI 也能挡住）。

**同一轮还修掉的三个同源问题**：

| 问题 | 后果 | 修法 |
|---|---|---|
| 安装脚本盯的日志 ≠ 钩子写的日志 | 5/5 实测永远读不到 SYSTEM 的输出，被误判成「任务没跑」 | 两边统一到 `<repoRoot>\runtime\auto-deploy.log` |
| 钩子没有心跳 | 「任务没触发」和「触发了但失败」在日志里长得一样 | 钩子第一件事就是写心跳 |
| 拉代码排在 docker 之后 | docker 一挂，修复补丁永远上不了线（死锁） | 钩子先把工作区切到最新，再做依赖 docker 的重建 |

---

# 完整步骤

> 目标：装好之后，**代码推到 GitHub → 生产机自己发现 → 自己部署**。
> 不再依赖 Desktop Commander（它的配额会用完）、不再依赖 SSH 端口开放。

---

## 为什么需要它

这一轮的实际教训：Desktop Commander 到达**本月调用配额上限**，
两个 commit（Brand Ads 判定修正、3PF 多店分组与编辑）因此**上不了线**。

而这台生产机的架构决定了它**本来就能自己拉代码**：

| 事实 | 怎么确认的 | 意味着 |
|---|---|---|
| 仓库是**公开**的 | `api.github.com/repos/Hitech-Global/psi-inventory` → `private: false` | 生产机 `git fetch origin` **匿名可用**，不需要 PAT |
| 生产机能出网 | 它要主动连 Cloudflare Tunnel | 拉代码、装依赖都没问题 |
| 生产机已有 git | 部署脚本第 216 行就在用 `git fetch origin --prune` | 自举不需要装任何东西 |

**所以「部署」这件事本身不需要外部通道——缺的只是「谁触发」。**
下面这套东西就是把触发器装到生产机上。

---

## 你需要做的（一次性，约 5 分钟）

### 第 0 步 · 先把代码推上 GitHub（我来做）

先解决 push 凭据（见 `docs/github-write-access-setup.md`）。
推上去之后，生产机上就有了这两个新脚本。

### 第 1 步 · 在生产机上更新代码

在生产 Windows 机器上打开 **PowerShell（管理员）**，执行：

```powershell
Set-Location 'D:\电商数据分析系统\psi-inventory-feishu-auth'
git fetch origin
git reset --hard origin/fix/shopee-brand-portal-modern-oauth-20261027
```

> 这会拿到装了自部署脚本的新版本。
> ⚠️ 这一步会丢掉生产机上的**已跟踪文件的本地改动**（如有）。
> 部署目录里的 `runtime/` 是配置卷，不受 git 管理，不会被动。

### 第 2 步 · 安装自部署

继续在**同一个管理员 PowerShell**里执行：

```powershell
powershell -ExecutionPolicy Bypass -File 'D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\install-self-deploy.ps1'
```

它会做三件事：

1. **装 OpenSSH Server**（可选，但装了才能从外面 ssh 进来手动触发）
   - 设开机自启、启动服务、放行防火墙 TCP 22
   - 打印出该加哪把公钥（可跳过，不影响第 3 步）
2. **注册 Windows 计划任务** `ShopeeAnalytics AutoDeploy`
   - 每 5 分钟检查一次远端有没有新提交
   - **用 SYSTEM 账户跑** —— 没人登录时也能执行（SESSION 0）
3. **立刻自检一次**（会真的部署一次，顺便验证整条链路通）

### 第 3 步 · （可选）放公钥，让外面能 ssh 触发

在生产机上执行（把下面这行整行粘进去）：

```powershell
Add-Content -Path "$env:USERPROFILE\.ssh\authorized_keys" -Value 'ssh-ed25519 AAAAC3NzaC1lZTE5AAAAIEnUo4fZi7iujpzpXszx3vYEktsmTE9Imac4oI9T6ytC wwt46-workbuddy-github-deploy'
```

> 这把公钥同时也要加到 GitHub 账号（Settings → SSH keys），
> 这样「从开发机 push」和「ssh 到生产机」用的是同一把钥匙。

**关于 NAT / 路由器**：如果这台机器在路由器后面，
ssh 进来需要做端口映射（把外网某端口转到内网 22）。
**不做映射也完全没问题** —— 计划任务那条路是**纯出站**的，不受影响。

---

## 装好之后

### 发布代码的流程（以后就是这一句）

在开发机上：

```bash
cd /Users/wwt46/WorkBuddy/2026-10-30-14-22-28/shopee-analytics
git push origin HEAD:refs/heads/fix/shopee-brand-portal-modern-oauth-20261027
```

然后**什么都不用做** —— 生产机最多 5 分钟内自己发现并部署。

### 想立刻部署（不等 5 分钟）

生产机上：
```powershell
powershell -ExecutionPolicy Bypass -File 'D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\deploy-on-push.ps1' -Force
```

或者从开发机 ssh 过去（装了 OpenSSH 且做了端口映射时）：
```bash
ssh <生产机> "powershell -ExecutionPolicy Bypass -File 'D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\deploy-on-push.ps1' -Force"
```

### 看部署历史

生产机上：
```powershell
Get-Content 'D:\电商数据分析系统\psi-inventory-feishu-auth\runtime\auto-deploy.log' -Tail 50
```

---

## 安全上的几个设计

| 点 | 做法 | 为什么 |
|---|---|---|
| 计划任务用 SYSTEM 跑 | `New-ScheduledTaskPrincipal -UserId 'SYSTEM'` | 用户注销后任务仍执行；且计划任务不暴露交互式凭据 |
| 不覆盖失败状态 | 部署成功才写 `.last-deployed-commit` | 失败时保持旧记录，下次自动重试，不会「以为部署过了」 |
| fetch 用 `cmd /c` 包一层 | `cmd /c "git fetch origin --prune 2>&1"` | PowerShell 5.1 在 `$ErrorActionPreference='Stop'` 下会把 native command 的 stderr 当成 terminating error，而 git 的正常输出就走 stderr —— 不包这层会在成功时误判失败 |
| 部署逻辑只有一份 | 自部署脚本只调 `deploy-analytics-windows.ps1` | 备份 → 拉取 → 重建镜像 → 应用 schema → 验证，顺序不能颠倒，不在两处各写一遍 |
| 不做替换/清理 | `fetch --prune` 只清理远端已删的引用，不动本地文件 | 部署目录里有生产配置 |
| 单实例 | `-MultipleInstances IgnoreNew` | 上一轮还在跑时不会并发启第二轮 |

---

## 出问题怎么办

| 现象 | 原因 | 处理 |
|---|---|---|
| 任务不执行 | 计划任务创建时不是管理员 | 用管理员 PowerShell 重跑安装脚本 |
| **任务只跑了一次就不响了** | 触发器缺 `-RepetitionDuration`（2026-12-08 线上翻车根因） | 重跑安装脚本（新版会导出任务 XML 检查 `<Duration>`，并在实测后核对 `NextRunTime` 有没有往后推） |
| 一直显示「没有新提交」 | 远端分支没推上去 | `git ls-remote https://github.com/Hitech-Global/psi-inventory.git refs/heads/fix/shopee-brand-portal-modern-oauth-20261027` 看 sha 是否变了 |
| fetch 失败 | 生产机网络 | `Get-Content runtime\auto-deploy.log -Tail 20` 看具体错误 |
| 部署失败 | 代码或环境问题 | 日志里有 deploy-analytics-windows.ps1 的完整输出；**状态文件未更新，下次会自动重试** |
| 日志里出现 `docker 引擎不可达` | Docker Desktop 是**按用户**跑的桌面应用，SYSTEM 账户下常常是停的 | 登录后启动 Docker Desktop；日志里已给出同样的提示 |

---

## ★ 2026-12-08 架构调整：取代码不再走 git

这一整天的故障（单分支克隆缺远端跟踪引用 / origin 指向不明 / dubious ownership /
远端跟踪引用被 `fetch --prune` 清掉 / `cmd` 引号里的 `$null` 被 PowerShell 展开）
**全部出在同一层：生产机上那个 git 仓库**。

问题不在于某一条命令写错了，而在于**架构把「取代码」押在了那一个半残的仓库上**——
而修它本身又需要「先取到新代码」，形成死锁。于是只能靠人一次次手动补。

### 新链路（三段都不依赖 git）

| 段 | 做什么 | 为什么可靠 |
|---|---|---|
| `bootstrap-self-deploy.ps1` | 下载分支**归档 zip** → 解压 → 跑归档里那份安装脚本 | 匿名、免凭据、不碰本地仓库状态 |
| `install-self-deploy.ps1` | 把归档里的最新脚本复制进生产目录；注册计划任务，动作 = `auto-deploy.ps1` | 任务动作固定，内容每次被归档刷新 |
| `auto-deploy.ps1`（计划任务每次都跑） | 下载最新归档 → GitHub API 取该分支 sha → robocopy 同步源码 → 部署 | sha 由 API 给（判据可靠）；`runtime/` 配置卷、`.env`、`node_modules` 原样保留 |

### 为什么这样就长期不用再管

- **部署逻辑永远是最新的**：计划任务执行的文件每次都被归档刷新 → 修一次就长期生效，
  不需要任何人再回来跑一次安装脚本。
- **机器上的 git 只负责「构建」**，不再负责「取代码」。
- **失败自动重试**：只有部署成功才写状态文件；下一轮发现 sha 没变就跳过，没变就再试。

### 手动触发（排查用）

```powershell
powershell -ExecutionPolicy Bypass -File 'D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\auto-deploy.ps1' -Force
```

看日志：

```powershell
Get-Content 'D:\电商数据分析系统\psi-inventory-feishu-auth\runtime\auto-deploy.log' -Tail 50
```
