# GitHub 写权限配置指引（Shopee Analytics 部署用）

## 背景：一句话

部署的代码已经在本地写好了（8 个 commit），但**推不到 GitHub**，所以生产机也拿不到。

原因不是网络 —— 我实测过，`github.com` 从这台 Mac 直连（不走代理）完全正常，
`git ls-remote` 匿名读取也成功。**只差「写入」这一步的凭据。**

---

## 方案 A：SSH 密钥（推荐，5 分钟，一次性）

我已经在本机生成了一把专用密钥，并写好了 `~/.ssh/config`。
**你只需要把一行公钥粘贴到 GitHub 网页上。**

### 第 1 步：复制公钥

打开这个文件，全选复制：

```
/Users/wwt46/.ssh/github_deploy.pub
```

内容是这一整行（复制时不要带换行）：

```
ssh-ed25519 AAAAC3NzaC1lZTE5AAAAIEnUo4fZi7iujpzpXszx3vYEktsmTE9Imac4oI9T6ytC wwt46-workbuddy-github-deploy
```

或者在终端里直接复制到剪贴板：

```bash
pbcopy < ~/.ssh/github_deploy.pub
```

### 第 2 步：粘贴到 GitHub

1. 打开：https://github.com/settings/ssh/new
2. **Title** 填：`WorkBuddy Mac 部署`
3. **Key** 粘贴上面那行
4. **Authentication key** 选 `Authentication key`
5. 点 **Add SSH key**

### 第 3 步：告诉我一声

我会做完剩下的：
- 把 remote 从 `https://` 改成 `git@github.com:`
- 推送 8 个 commit
- 触发生产部署

---

## 方案 B：Personal Access Token（PAT）

如果你更习惯 PAT，也可以。但 PAT 有个缺点：它是一个**能完全代表你的密码**，
泄露了就等于账号被交出去。SSH 密钥的权限范围小得多，而且可以随时在 GitHub 上一键吊销。

如果你仍要用 PAT：

### 第 1 步：生成 Token

打开：https://github.com/settings/personal-access-tokens/new

（注意选 **Fine-grained** 还是 **Tokens (classic)**，见下方说明）

**Classic 方式（简单）：**
- Note 填 `WorkBuddy deploy`
- Expiration 选个期限（比如 90 天 —— 到期后重新生成即可）
- 勾选 **`repo`** 权限（这一项就够了）
- 点 Generate token
- **复制 token**（只显示一次，关掉页面就再也看不到了）

**Fine-grained 方式（更安全，权限最小）：**
- Token name 填 `WorkBuddy deploy`
- Expiration 选期限
- Resource owner 选 `Hitech-Global`
- Repository access → Only select repositories → 选 `psi-inventory`
- Repository permissions → **Contents: Read and write**（只有这一项需要）
- Generate token

### 第 2 步：配置并推送

```bash
git config --global credential.helper osxkeychain
cd /Users/wwt46/WorkBuddy/2026-10-30-14-22-28/shopee-analytics
git push origin HEAD:refs/heads/fix/shopee-brand-portal-modern-oauth-20261027
```

提示时：
- Username：你的 GitHub 用户名
- Password：**粘贴那个 token**（不是账号密码）

之后凭据会存进 macOS 钥匙串，以后不用再输。

---

## 怎么选

| | 方案 A（SSH 密钥） | 方案 B（PAT） |
|---|---|---|
| 操作量 | 粘贴一行公钥 | 生成 token + 填两次 |
| 安全范围 | 只能操作这台机器的密钥 | token 权限 = 你的账号权限 |
| 吊销方式 | GitHub 一键删除该密钥 | 需要手动去删 token |
| 适合 | 长期在自己电脑用 | 一次性、临时 |

**建议 A。**

---

## 配好之后会发生什么

1. 我把 8 个 commit 推上 GitHub（含 Brand Ads 判定修正、3PF 多店分组与编辑功能、订单费用每日入库）
2. 生产机自己 `git fetch origin` 拿到新代码
3. 重建 Docker 镜像 → 应用 schema（建新表）→ 重启容器
4. 验证 `/health` 与关键文件 sha256 与本地一致

> 部署这一步仍然需要 **Desktop Commander 通道**（本机配额已用完，需等下月恢复）。
> 如果你希望**彻底不依赖 Desktop Commander**，可以在生产机上装 OpenSSH Server
> 并把 GitHub Actions 的部署密钥加到**生产机**（不是这台 Mac）——
> 那样以后 push 完 GitHub Actions 会自动部署。要不要我把这份操作清单也写出来？
