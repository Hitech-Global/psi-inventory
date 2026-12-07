# 生产机「自部署」安装清单（一次性操作）

> ## ⚡ 最简路径：一条命令
>
> 在**生产机的管理员 PowerShell** 里执行这一行就够了：
>
> ```powershell
> irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/fix/shopee-brand-portal-modern-oauth-20261027/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex
> ```
>
> 它会：拉远端最新代码 → 装 OpenSSH Server → 注册计划任务 → 立刻自检部署一次。
>
> 仓库是**公开**的，所以这一步匿名就能拉，不需要任何凭据。
>
> 想先看内容再执行（更稳）：
> ```powershell
> $u = 'https://raw.githubusercontent.com/Hitech-Global/psi-inventory/fix/shopee-brand-portal-modern-oauth-20261027/shopee-analytics/deploy/bootstrap-self-deploy.ps1'
> irm $u -OutFile "$env:TEMP\bs.ps1"; notepad "$env:TEMP\bs.ps1"; & "$env:TEMP\bs.ps1"
> ```
>
> 下面是从零开始的完整步骤（等价，但每步都写清楚）。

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
| 一直显示「没有新提交」 | 远端分支没推上去 | `git ls-remote https://github.com/Hitech-Global/psi-inventory.git refs/heads/fix/shopee-brand-portal-modern-oauth-20261027` 看 sha 是否变了 |
| fetch 失败 | 生产机网络 | `Get-Content runtime\auto-deploy.log -Tail 20` 看具体错误 |
| 部署失败 | 代码或环境问题 | 日志里有 deploy-analytics-windows.ps1 的完整输出；**状态文件未更新，下次会自动重试** |
