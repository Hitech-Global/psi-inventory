# 订单地区分布地图 —— 高德 Key 配置

订单页「订单地区分布」tab 的地图用**高德地图 JS API**（合规要求：境外区域渲染不能用 Google / OSM / Mapbox，只能用具备国内资质的服务商）。

当前仓库里 Key 是**占位符** `AMAP_KEY_PLACEHOLDER`，地图区会显示「地图未启用」，但右侧排名表、KPI、趋势图都不受影响。

## 1. 申请 Key（约 5 分钟）

1. 打开 <https://console.amap.com>，注册 / 登录（个人开发者即可）。
2. 左侧「应用管理」→「我的应用」→「创建新应用」，名称随意（如 `shopee-analytics`）。
3. 在新建应用下「添加 Key」：
   - Key 名称：如 `web-js`
   - 服务平台：**Web端（JS API）**
   - 域名白名单：填 `analytics.hitechanalysis.top`（本地调试再补 `127.0.0.1`、`localhost`）
4. 提交后复制生成的 Key（形如 `a1b2c3d4e5f6...`）。

> ⚠️ Key 属于凭据，**不要提交到仓库**。按下面第 3 步用环境变量注入，不要直接替换源码常量。

## 2. 为什么不能直接写进源码

前端 Key 会被任何人从浏览器拿到。即使有域名白名单，也应避免明文入库。本项目采用**构建 / 运行时注入**：页面加载一个生成的小脚本覆盖占位符常量。

## 3. 部署时注入（不入库）

应用在 Docker 里跑，前端是静态文件。两种做法任选其一：

**做法 A（已实现，环境变量注入）**
在 `deploy/desktop/runtime/.env` 增加：

```
AMAP_WEB_KEY=你的Key
AMAP_WEB_SECURITY_CODE=你的安全密钥
```

容器的启动入口 `deploy/desktop/docker-entrypoint.sh` 会在服务启动前，按这两个变量重新生成 `web/amap-key-runtime.js`（`window.__AMAP_KEY__` / `window.__AMAP_SECURITY_CODE__`）。前端在加载高德 SDK 前会把安全密钥写入 `window._AMapSecurityConfig`——2021-12 之后申请的 Web端(JS API) Key 必须成对配置，否则底图会被拒绝。

并在 `index.html` 的 `orders-insights-ui-v1.js` **之前**引入：

```html
<script src="/amap-key-runtime.js" defer></script>
```

然后改 `orders-insights-ui-v1.js` 的取值：

```js
const AMAP_KEY = (typeof window !== 'undefined' && window.__AMAP_KEY__) || AMAP_KEY_PLACEHOLDER;
```

并把高德 JS API 的 `<script>` 标签从占位符改为按 Key 动态加载。

**做法 B（临时，本地验证）**
直接在 `orders-insights-ui-v1.js` 把 `AMAP_KEY_PLACEHOLDER` 换成你的 Key，仅用于本地调试；**提交前务必改回占位符**。

## 4. 地图口径说明

- 只在**国家 / 省份中心点**画圆形标记，按订单量分级着色；**不自行绘制国界 / 省界**，避免口径与合规问题。
- 省份榜只有 TikTok 订单（Shopee 订单接口只返回国家码，没有省 / 市）。
- 金额按币种分开显示，不同币种不相加。
- 地图标记可点击，弹出该地区的订单量 / 销量 / 销售额。

## 5. 自包含边界

没有 Key 时：地图区显示「地图未启用」说明，排名表照常可用。所有数据都来自 `/orders/stats` 与 `/orders/regions`，与地图 Key 无关。
