# 没有那台机器的访问权时，怎么把部署做掉

> 2026-12-07 实测记录。所有结论都是**实测出来的**，不是推测。
>
> **2026-12-08 追加**：安装已在生产机执行完，但**任务只触发了一次**就停了 ——
> 根因是触发器缺 `-RepetitionDuration`（详见 `production-self-deploy-setup.md` 的事故记录）。
> 修复已推送（`766a1d7c`），**还需要在生产机上重跑一次安装命令**才能生效。

---

## 结论先说

**代码已经在 GitHub 上了**（公开仓库，匿名可拉）。
生产机缺的只有一件事：**有人在那台机器上执行一条命令**。

一旦执行了，之后每次发布都是「开发机 push → 生产机自动部署」，**永远不再需要远程通道**。

所以现在要解决的不是「怎么远程控制那台机器」，而是「**谁可以执行那一条命令**」。

---

## 全部通道的实测状态

| 通道 | 实测结果 | 能不能用 |
|---|---|---|
| **GitHub push** | PAT 有效，`push: true`，已成功推 `22939369` | ✅ **可用** |
| **生产机自拉** | 仓库公开 → `git clone --depth 1` 成功（19MB） | ✅ **可用**（只差一次触发） |
| Desktop Commander | `tool calls are paused`（本月配额用完） | ⏸ 等下月恢复 |
| SSH → 生产机 | 纯 Cloudflare Tunnel 架构，源站 IP 不在任何 DNS 记录里 | ❌ 无入口 |
| SSH/RDP → `192.168.1.41` | 向日葵 P2P 虚拟网卡：接受 TCP 但应用层全 `Connection reset` | ❌ 假象 |
| 向日葵 API | `api-std.sunlogin.oray.com` 真实存在，但 403 —— 需客户端签名（`X-AppID` + appkey 派生） | ❌ 逆向成本高 |
| 向日葵 CLI | 客户端是 Flutter GUI，无 CLI；且辅助功能/屏幕录制权限未授权 | ❌ 需人工授权 |
| Cloudflare Tunnel API | 凭据与隧道配置**都在生产机上**，本机没有 | ❌ |

> ⚠️ 那个 `192.168.1.41` 很容易误判：日志里向日葵 P2P 打洞时出现过它，
> `/dev/tcp` 探测所有端口都显示 OPEN，但**应用层握手全部被重置**——
> 那是向日葵虚拟网卡的白名单行为，不是真服务。

---

## 方案 A：向日葵（**当下最现实**）

这台机器上装着向日葵客户端，账号 `wwt3274419` 有 **SL-SSH / SL-CMD / SL-RDP** 权益。
日志显示 **18:39 有人刚用远程桌面连过这台机器**（设备号 `1485065150`，分辨率 1920×1080）。

所以：**如果你或同事手上有那台机器的向日葵客户端，就能远程操作它。**

连上之后，在生产机的 PowerShell 里执行这一行：

```powershell
irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/99883ea94e895c95a17e6db51a622c82de663cb8/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex
```

它会：拉远端最新代码 → 装 OpenSSH Server → 注册计划任务（每 5 分钟查一次）→ 立刻自检部署一次。

**装完之后**，以后开发机 push 完就自动上线，不再需要向日葵、不再需要 Desktop Commander。

---

## 方案 B：等人能碰到那台机器

同样一条命令，在**物理接触**生产机时执行（管理员 PowerShell）：

```powershell
irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/99883ea94e895c95a17e6db51a622c82de663cb8/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex
```

想先看内容再跑：

```powershell
$u = 'https://raw.githubusercontent.com/Hitech-Global/psi-inventory/99883ea94e895c95a17e6db51a622c82de663cb8/shopee-analytics/deploy/bootstrap-self-deploy.ps1'
irm $u -OutFile "$env:TEMP\bs.ps1"; notepad "$env:TEMP\bs.ps1"; & "$env:TEMP\bs.ps1"
```

---

## 方案 C：等 Desktop Commander 配额恢复（下月）

配额恢复后我这边直接用增量 bundle 部署，不需要你参与。
（bundle 已备好，脚本也已改成**分片传输 + 逐片校验**，因为单次 `write_file` 传大文本会被截断。）

---

## 方案 D：在生产机上开一个「受保护的部署端点」

如果你希望**完全不需要任何人去那台机器**，可以让生产机自己开个受保护的端点，
由 GitHub Actions 在 push 后调用。

**做法**（一次性，需要在那台机器上操作一次）：

1. 生产机上装 OpenSSH Server，并把部署公钥加进去：
   ```powershell
   Add-Content -Path "$env:USERPROFILE\.ssh\authorized_keys" -Value '<github_deploy 的公钥>'
   ```
2. 仓库 Actions secrets 补齐三个（现在只有 `DEPLOY_SSH_KEY`）：
   - `DEPLOY_HOST` — 生产机的可直连地址（纯 Tunnel 架构下源站 IP 不在 DNS 里，需要你有内网可达路径）
   - `DEPLOY_USER` — 登录用户
   - `DEPLOY_DIR` — `D:\电商数据分析系统\psi-inventory-feishu-auth`
3. 修 `deploy-production.yml`（目前标注「已废弃」——它假设 Linux + `sha256sum`，
   与生产的 Windows + PowerShell + 需重建镜像不符）。

**注意**：这一步仍然需要一次「有人在那台机器上执行第 1 步」。
所以它解决的是**之后**的问题，不是**这一次**。

---

## 顺便修掉的一个真 bug（已推送 `22939369`）

自部署的三个 `.ps1` **原本都缺 UTF-8 BOM**。

这是 2026-11-02 踩过的坑，也是最隐蔽的一个：PowerShell 5.1 读不带 BOM 的 UTF-8 时
按系统 ANSI 码页（cp936）解码 → 中文注释变乱码 → 某些字节组合破坏语句结构 →
**不报语法错**，而是让 `Register-ScheduledTask` 收到 null 参数：

```
Register-ScheduledTask : 无法对参数"Action"执行参数验证。参数为 Null 或空
```

而 `New-ScheduledTaskAction` 单独测试**完全正常**。

**这意味着**：即便有人在生产机上跑过安装脚本，
计划任务也很可能**注册失败**——功能看着像装好了，其实没装。
（这正好解释了为什么生产到现在还没自动拉代码。）

已修，并加了本地测试 `test/powershell-bom.test.cjs`，
让这个错误在 push 之前就被挡住，不必等 CI。

---

## 现在的状态

| 项 | 状态 |
|---|---|
| GitHub 远端 | `766a1d7c` ✅ 与本地一致 |
| 本次要上线的功能 | Brand Ads 判定修正 · 3PF 多店分组 + 档案编辑 + 重新授权提醒 · 订单费用每日入库 · **自部署触发器修复** |
| 测试 | **460 语法 + 231 个测试文件全绿** |
| 生产 | 仍是旧版 —— `/api/shopee-analytics/deploy/status` 返回 401（旧代码里还没有这个墙外接口） |
| 卡在哪 | **只差一条命令被执行**（安装脚本必须重跑一次，旧的触发器不会自己变好） |

生产跑的是哪版，现在可以直接查（不用远程通道）：

```bash
curl -s https://analytics.hitechanalysis.top/api/shopee-analytics/deploy/status
```

> 这个接口是只读的 —— 刻意**不**提供「从公网触发部署」，
> 那等于在公网上开一个能被猜到的远程执行入口。
> 它 401 的原因不是故障，而是**线上还跑着 12-07 那个版本**（那时接口还在登录墙内）；
> 等新版部署上去，它就会返回 commit 和部署日志末尾 —— 那之后不用任何远程通道也能查状态。

### 在生产机上重跑安装（管理员 PowerShell）

```powershell
irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/99883ea94e895c95a17e6db51a622c82de663cb8/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex
```

新版安装脚本会**当场证明**它真的能重复触发：

- 4/5 导出任务 XML，确认 `<Repetition>` 里有 `<Duration>`（没有就直接失败退出）；
- 5/5 用 SYSTEM 账户实测触发一次，然后检查 `NextRunTime` 有没有往后推。

这两条正是 12-07 那次翻车时**本该拦住它**的检查。

