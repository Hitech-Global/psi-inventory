# 部署通道现状（含历史归档）

> 最后复核：2027-01-02
> 现状：**生产机 = Mac 本机（Docker Desktop）**，唯一部署入口是 `deploy-gate.sh`。
> 下方「历史归档」为 2026-12-07 时的排查记录，当时的 Windows 方案已全部废弃。

---

## 现状（2027-01-02）

| 项 | 结论 |
|---|---|
| 生产机 | **本机 Mac（macOS + Docker Desktop）**，不是 Windows 台式机，不是 Render |
| 唯一部署入口 | `shopee-analytics/deploy/desktop/runtime/deploy-gate.sh` |
| 部署分支 | `fix/shopee-brand-portal-modern-oauth-20261027`（仅远端提交） |
| 自动部署 | launchd `com.hitech.shopee-autodeploy`（300s），当前 `Disabled=true` |
| 健康守卫 | launchd `com.hitech.shopee-healthguard`（60s），当前 `Disabled=true` |
| 验证部署结果 | `docker inspect` 看 `SHOPEE_SOURCE_COMMIT`，或 `runtime/autodeploy.log` |

正确流程：`git push` → `bash .../runtime/deploy-gate.sh` → 看 `autodeploy.log` 确认 SUCCESS。

详见 `docs/production-deploy.md`（已更新为 Mac 本机方案）。

---

## 历史归档（2026-12-07，已废弃）

> 以下内容仅作历史记录，**不要据此操作**。当时生产机是 Windows 台式机，
> 通过 Cloudflare Tunnel 暴露，本机无任何远程通道，靠「有人在那台机器上执行一条命令」完成安装。
> 之后架构迁移到 Mac 本机 + Docker Desktop，以下 Windows 自部署方案全部作废。

- GitHub push：PAT 有效，可用
- 生产机自拉：仓库公开可 clone，但需一次手动触发
- Desktop Commander：配额用完，暂停
- SSH → 生产机：纯 Tunnel 架构，源站 IP 不在 DNS 里，无入口
- SSH/RDP → `192.168.1.41`：向日葵虚拟网卡白名单，应用层连接全被重置，是假象
- 向日葵 API / CLI：需客户端签名 / 人工授权，逆向成本高
- Cloudflare Tunnel API：凭据在生产机上，本机没有

当时的 Windows 自部署安装命令（已废弃，勿再使用）：

```powershell
irm https://raw.githubusercontent.com/Hitech-Global/psi-inventory/<sha>/shopee-analytics/deploy/bootstrap-self-deploy.ps1 | iex
```
