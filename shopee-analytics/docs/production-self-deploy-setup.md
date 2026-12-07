# 生产机「自部署」安装清单（一次性操作）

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

## 你需要做的（一次性，约 3 分钟）

### 第 1 步 · 更新代码

在生产 Windows 机器上打开 **PowerShell（管理员）**：

```powershell
Set-Location 'D:\电商数据分析系统\psi-inventory-feishu-auth'
git fetch origin
git reset --hard origin/fix/shopee-brand-portal-modern-oauth-20261027
```

> ⚠️ `reset --hard` 会丢掉**已跟踪文件**的本地改动（`runtime/` 是配置目录，不受 git 管理，不会被动）。

### 第 2 步 · 装自部署

```powershell
powershell -ExecutionPolicy Bypass -File 'D:\电商数据分析系统\psi-inventory-feishu-auth\shopee-analytics\deploy\install-self-deploy.ps1'
```

它做五件事：

1. **先强制部署一次**（备份 → 拉取 → 重建镜像 → 应用 schema → 验证）——
   这是自检：装好了却跑不通，等于没装。
2. 给 SYSTEM 账户写 git 的 `safe.directory` 豁免（见下面「为什么必须测 SYSTEM」）。
3. 注册计划任务 `ShopeeAnalytics AutoDeploy`：**SYSTEM 账户**、每 5 分钟、
   `IgnoreNew`（上一轮没跑完就跳过，不会两个部署同时改镜像和库）。
4. **以 SYSTEM 账户真跑一轮**，抓日志判断是否还有遗留问题。
5. 打印收尾信息（状态文件、日志路径、手动触发与卸载命令）。

> 自检那一步就是真部署，**跑 5~15 分钟**（重建镜像 + pg_dump）属于正常。
> 中途不要关窗口。结束后看到 `=== 5/5 完成 ===` 且最后一步显示
> `✅ SYSTEM 账户能正常访问仓库`，才算真的装好。

---

## 装好之后

开发机一句 `git push`，生产机最多 5 分钟自己部署。

| 想看什么 | 看哪里 |
|---|---|
| 部署日志 | `shopee-analytics\deploy\desktop\runtime\auto-deploy.log`（自动截到最近 2000 行） |
| 上次部署的 commit | `...\runtime\.last-deployed-commit` |
| 手动立刻触发 | `powershell -ExecutionPolicy Bypass -File '...\deploy\deploy-on-push.ps1' -Force` |
| 卸载 | `Unregister-ScheduledTask -TaskName 'ShopeeAnalytics AutoDeploy' -Confirm:$false` |

---

## 设计上几个刻意的选择

**① 只有部署成功才写状态文件。**
失败时保持旧记录 → 下一轮计划任务自动重试。
否则会出现「以为已经部署过了，其实没成」——这种状态最难查。

**② 所有 git 调用都用 `cmd /c` 包一层。**
PS 5.1 在 `$ErrorActionPreference='Stop'` 下会把 native command 的 **stderr 当成终止错误**，
而 git 的正常输出（`From https://github.com/...`）走的就是 stderr。
不包这层，**成功时也会误判失败**。同一个坑 docker compose 也有。

**③ 脚本必须存为 UTF-8 **BOM** + CRLF。**
无 BOM 时 PS 5.1 按系统 ANSI（GBK）读文件，中文字符串里的引号会被吞掉，
直接报「字符串缺少终止符」。实测过：无 BOM 版本两个文件都解析失败。

**④ 不开 SSH。**
这台机器是纯 Cloudflare Tunnel 架构，源站没有公网入站路径，
装 OpenSSH 只增加攻击面、不带来任何能力。计划任务是**纯出站**的，够用。
（原来打算装的 OpenSSH + 公钥那套已经去掉。）

**⑤ 所有 git 调用都带 `-c safe.directory=*`，而且必须在 SYSTEM 下实测。**
计划任务以 **SYSTEM** 账户运行，仓库目录却属于 `hitec` 用户 →
git 报 `detected dubious ownership` 并拒绝一切操作。
用户级 `~/.gitconfig` 里的豁免 SYSTEM 读不到（那是另一个账户的配置文件）；
系统级 `C:\Program Files\Git\etc\gitconfig` 要管理员才能改，
而 Git for Windows 只读它自己那一份。所以有**两道**保险：

- 脚本里每次 git 调用显式加 `-c safe.directory=*`（与账户、配置状态解耦）；
- 安装脚本再给 `C:\Windows\System32\config\systemprofile\.gitconfig` 写一份。

> **这里踩过的坑值得记住**：管理员账户下的自检**全部通过**，
> 部署也成功了（7/7 验证 200），但计划任务之后的每 5 分钟轮询**全在失败**。
> 原因就是自检在 `hitec` 账户下跑，轮询在 SYSTEM 下跑 —— **配置环境完全不同**。
> 所以安装脚本现在最后一步会用 SYSTEM 真跑一轮，不实测就等于没装。

**⑥ SYSTEM 账户还缺一样东西：PATH 里的 docker。**
Docker Desktop 装在**用户目录**下
`C:\Users\hitec\AppData\Local\Programs\DockerDesktop\resources\bin`，
那是用户级 PATH，SYSTEM 读不到 → 部署脚本第 2 步就报
「无法将"docker"项识别为 cmdlet」。所以有**三道**保险：

- 钩子脚本开头补全 `$env:PATH`（任务入口，子进程全部继承）；
- 部署脚本开头显式定位 docker，找不到就把候选目录加进本进程 PATH；
- 安装脚本把 docker 目录补进**机器级** PATH（所有账户共享）。

> 坑点：SYSTEM 下 `$env:LOCALAPPDATA` 指向 systemprofile 而非用户目录，
> 且 Docker 的卸载信息只在 `HKCU` 下（SYSTEM 读不到注册表）——
> 所以候选路径必须**写死**，不能靠环境变量或注册表推导。

---

## 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| `✗ 找不到 git` / `✗ 找不到 docker` | 计划任务以 SYSTEM 账户跑，PATH 与用户会话不同 | 确认 git、docker 装在 `C:\Program Files` 这类系统路径下；或用 `-NoTask` 只做自检 |
| `fatal: detected dubious ownership` | SYSTEM 账户读不到仓库目录所属用户的 git 配置 | 重跑安装脚本（会写 SYSTEM 的 `safe.directory`）；脚本内已用 `-c safe.directory=*` 兜底 |
| `无法将"docker"项识别为 cmdlet` | docker 装在用户目录，用户级 PATH，SYSTEM 读不到 | 重跑安装脚本（会补机器级 PATH）；脚本内也会自己补全 PATH |
| 计划任务「上次结果」是 `0x1` | 部署失败 | 看 `auto-deploy.log` 末尾的报错 |
| 一直不触发 | 远端 commit 与 `.last-deployed-commit` 相同 | 这是正常的（没有新代码）；要强制部署加 `-Force` |
| 部署成功但页面没变 | 浏览器缓存 / 镜像没重建 | `docker compose ... up -d --build app oauth worker` 再看 |
| `git fetch` 反复失败 | 代理抖动（CONNECT tunnel 502） | 部署脚本本身已带 5 次重试；仍失败说明网络断了 |
| 日志里路径显示成乱码（如 `鐢靛晢鏁版嵁`） | SYSTEM 账户按 GBK 读了 UTF-8 路径 | 只影响显示，不影响功能；脚本存成 UTF-8 BOM 可避免大部分问题 |
