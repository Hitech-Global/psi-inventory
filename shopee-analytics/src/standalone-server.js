'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const { createAnalyticsPool } = require('./pg');
const { createShopeeAnalyticsRouter } = require('./http-router');
const { readDeployStatus } = require('./deploy-status');
const { createAdGroupImportAsyncRouter } = require('./ad-group-import-async-router');
const { createProductAdsV2Router } = require('./product-ads-v2-router');
const { createProductAdSellerCentreRouter } = require('./product-ad-seller-centre-router');
const { createProductAdsOverviewEvidenceRouter } = require('./product-ads-overview-evidence-router');
const { createProductAdsSourceRouter } = require('./product-ads-source-router');
const { createManualDataSyncRouter } = require('./manual-data-sync-router');
const { createPlatformConnectionsConsoleRouter } = require('./platform-connections-console-router');
const { createOptimizationRouter } = require('./optimization-router');
const { createBackupStatusProvider } = require('./backup-status');
const { createConfiguredSkillProvider } = require('./skill-provider');
const { createSkillRuntime } = require('./skill-runtime');
const { ShopeeShopScopeRepository } = require('./shop-scope-repository');
const { ShopeeShopHealthRepository } = require('./shop-health-repository');
const { ShopeeShopBiRepository } = require('./shop-bi-repository');
const { ShopeeReturnRepository } = require('./return-repository');
const { ShopeeTokenRepository } = require('./token-repository');
const { ShopeeOrderDetailService } = require('./order-detail-service');
const { ShopeeOrderFeeRepository } = require('./order-fee-repository');
const { TikTokQueryRepository } = require('./tiktok-query-repository');
const { createFeishuAuth } = require('./feishu-auth');
const { BrandPortalOAuthService } = require('./brand-portal-oauth-service');
const { AppOAuthService } = require('./app-oauth-service');
const { ErpOAuthService } = require('./erp-oauth-service');
const { ShopOAuthService } = require('./shop-oauth-service');
const { TikTokOAuthService } = require('./tiktok-oauth-service');
const { TikTokMarketingTokenRepository } = require('./tiktok-marketing-token-repository');
const { TikTokAdsRepository } = require('./tiktok-ads-repository');
const { TikTokMarketingOAuthService } = require('./tiktok-marketing-oauth-service');
const { TikTokMarketingSyncRunner } = require('./tiktok-marketing-sync-runner');
const { TikTokMarketingExtrasService } = require('./tiktok-marketing-extras-service');
const { TikTokBusinessOAuthStateRepository } = require('./tiktok-business-oauth-state-repository');
const { TikTokAccountTokenRepository } = require('./tiktok-account-token-repository');
const { TikTokAccountOAuthService } = require('./tiktok-account-oauth-service');
const { TikTokClient } = require('./tiktok-client');
const { TikTokTokenRepository } = require('./tiktok-token-repository');
const { TikTokCreatorRepository, TikTokCreatorSyncRunner } = require('./tiktok-creator-repository');
const { TikTokPerformanceRepository, TikTokPerformanceSyncRunner } = require('./tiktok-performance-service');
const { TikTokHealthService } = require('./platforms/tiktok-health-service');
const { loadMasterKey } = require('./token-crypto');
const { loadTikTokRateLimitRetryOptions } = require('./tiktok-token-manager');
const { TikTokTokenManager } = require('./tiktok-token-manager');
const { TikTokLedgerService } = require('./tiktok-ledger-service');
const { TikTokOpenApiDetailsService } = require('./tiktok-openapi-details-service');
const { createReviewerAuth, ROLE_REVIEWER } = require('./reviewer-auth');
const { createResponseCompression } = require('./http-compression');
const { computeAssetVersion } = require('./asset-version');

function resolveBindAddress(env = process.env) {
  const requested = env.SHOPEE_ANALYTICS_HOST || '127.0.0.1';
  const isLoopback = requested === '127.0.0.1' || requested === 'localhost' || requested === '::1';
  if (!isLoopback && env.SHOPEE_ANALYTICS_ALLOW_REMOTE !== 'YES') {
    throw new Error('Refusing remote bind. Set SHOPEE_ANALYTICS_ALLOW_REMOTE=YES explicitly.');
  }
  return requested;
}

function resolvePort(env = process.env) {
  const value = Number(env.SHOPEE_ANALYTICS_PORT || 3090);
  if (!Number.isSafeInteger(value) || value < 1 || value > 65535) {
    throw new Error('SHOPEE_ANALYTICS_PORT must be 1..65535');
  }
  return value;
}

/**
 * Write the revision into the page.
 *
 * The page carries a mark saying which revision of the script it is for,
 * and the script compares that with what the server reports. When they
 * differ, the browser is holding a cached copy and the page says so.
 *
 * The two attributes of the tag may be written in either order, and no
 * single pattern covers both — so the tag is found by name and its
 * content is rewritten wherever it sits. That is not fussiness: it was
 * written one way here and the other way in the file, and the mark
 * silently stayed as it was.
 *
 * @param {string} html the page
 * @param {string} revision the revision this server is running
 * @returns {string} the page with the mark written in
 */
function writeScriptRevision(html, revision) {
  let out = String(html || '').replace(
    /<meta\b[^>]*\bname="app-script-revision"[^>]*>/i,
    tag => tag.replace(/(\bcontent=")[^"]*(")/i, `$1${revision}$2`),
  );
  // A page without the mark cannot be compared with anything.
  if (!/name="app-script-revision"/i.test(out)) {
    out = out.replace(
      /(<body[^>]*>)/i,
      `$1<meta name="app-script-revision" content="${revision}">`,
    );
  }
  return out;
}

// The local scripts / stylesheets the page always leans on. Also tells the
// server's source check which files are allowed to be served from the page —
// e.g. '/shop-livestream-import-ui.js' is the import dialog's script.
const LOCAL_ASSETS = [
  '/styles.css', '/i18n-v1.js', '/currency-format-v1.js',
  '/shopee-metric-labels.js', '/app.js', '/ad-group-import-async.js',
  '/shop-traffic-import-ui.js', '/shop-livestream-import-ui.js',
  '/funnel-ui-v1.js', '/shop-health-ui-v1.js', '/shop-health-dashboard-ui-v1.js', '/shop-connections-ui-v1.js',
  '/platform-connections-ui-v1.js', '/tiktok-ui-v1.js', '/tiktok-openapi-ui-v1.js', '/tiktok-accounts-ui-v1.js',
  '/tiktok-promotions-ui-v1.js', '/tiktok-marketing-extras-ui-v1.js',
  '/tiktok-content-ui-v1.js',
];

/**
 * Give every local script / stylesheet in the page the running version.
 *
 * ★ 引用里可能已经写死旧版本号（例如 `?v=20261218-all-fields`）。
 *   只给不带查询串的引用补版本号会漏掉它们：浏览器拿着 immutable 的旧脚本
 *   缓存一年，后端修好了页面仍是旧行为（「未配置汇率」就是这么来的）。
 *   这里把旧的 ?v= 一并换成每次启动生成的 assetVersion。
 */
function versionLocalAssets(html, assetVersion) {
  const source = String(html || '');
  const assets = new Set(LOCAL_ASSETS);
  for (const match of source.matchAll(/(?:src|href)="(\/[a-z0-9._\/-]+\.(?:js|css))(?:[?#][^"]*)?"/gi)) {
    assets.add(match[1]);
  }
  let out = source;
  for (const asset of assets) {
    const escaped = asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(
      `((?:src|href)=")${escaped}(?:\\?[^"]*)?(")`,
      'gi',
    );
    out = out.replace(pattern, (match, prefix, suffix) => `${prefix}${asset}?v=${assetVersion}${suffix}`);
  }
  return out;
}

function createApp({ pool, skillProvider = null, importJobPool = null }) {
  const app = express();
  app.disable('x-powered-by');
  // ★ 响应压缩（2026-12-19）：Cloudflare 回源那一段（隧道）之前拿的是未压缩的
  //   1.36MB JS/CSS，跨境上传要好几秒。这里按 Accept-Encoding 返回 br / gzip，
  //   隧道字节数降到约 1/4。只压缩文本类、跳过 SSE / Range / 小响应。
  app.use(createResponseCompression());

  const {
    repository,
    strategyRepository,
    queryRepository,
    adPromotionRepository,
    skillReportRepository,
    runSkillAnalysis,
    runAdGroupSkillAnalysis,
  } = createSkillRuntime({ pool, skillProvider });
  const shopScopeRepository = new ShopeeShopScopeRepository({ pool });
  const shopHealthRepository = new ShopeeShopHealthRepository({ pool });
  // ERP 那一套的读：店铺经营数据与退货。
  const shopBiRepository = new ShopeeShopBiRepository({ pool });
  const returnRepository = new ShopeeReturnRepository({ pool });
  // 令牌表 —— 页面要能说出「这家店到底接没接这个应用」，
  // 就得去问令牌本身，而不是拿「有没有读数」当答案。
  const shopeeTokenRepository = new ShopeeTokenRepository({
    pool,
    masterKey: loadMasterKey(process.env),
  });
  // 订单明细弹窗：费用拆分走 ERP 的结算接口 ——
  //   先读每日抓存的那份（shopee_order_fees），读不到才现抓一次。
  const orderFeeRepository = new ShopeeOrderFeeRepository({ pool });
  const orderDetailService = new ShopeeOrderDetailService({
    pool,
    tokenRepository: shopeeTokenRepository,
    feeRepository: orderFeeRepository,
  });
  // TikTok 数据查询：落库层只管写，查询要单独一个 repository。
  const tiktokQueryRepository = new TikTokQueryRepository({ pool });
  const backupStatusProvider = createBackupStatusProvider();
  // ★ 通行证要在库里查 ——
  //   所以这个得拿到 pool。
  const reviewerAuth = createReviewerAuth({ pool });
  const feishuAuth = createFeishuAuth({ pool, reviewerAuth });
  const brandPortalOAuthService = new BrandPortalOAuthService({ pool });
  // The applications that came after the shop side and the ERP: the
  // affiliate marketing, the videos, the online shops, the operations
  // brain and the order analysis. They are authorized the same way, so
  // one service does it for whichever one asked.
  const appOAuthService = new AppOAuthService({ pool });
  const erpOAuthService = new ErpOAuthService({ pool });
  // The videos and the livestreams: each its own partner, each connected
  // the way a shop is connected to the returns role.
  const shopOAuthService = new ShopOAuthService({ pool });
  const tiktokOAuthService = new TikTokOAuthService({ pool });

  // TikTok Marketing API（广告线）：与 Shop 侧完全独立的凭据域。
  // 独立的应用 ID/密钥、独立的授权流程、独立的 24 小时 token 与刷新调度。
  const tiktokBusinessOAuthStateRepository = new TikTokBusinessOAuthStateRepository({ pool });
  const tiktokMarketingTokenRepository = new TikTokMarketingTokenRepository({ pool });
  const tiktokMarketingOAuthService = new TikTokMarketingOAuthService({
    tokenRepository: tiktokMarketingTokenRepository,
    stateRepository: tiktokBusinessOAuthStateRepository,
    // 广告户名称优先读已落库的 tiktok_ads_advertisers，外部出口异常时照样能显示名称
    advertiserMetaRepository: new TikTokAdsRepository({ pool }),
  });
  const tiktokAccountTokenRepository = new TikTokAccountTokenRepository({ pool });
  const tiktokAccountOAuthService = new TikTokAccountOAuthService({
    tokenRepository: tiktokAccountTokenRepository,
    stateRepository: tiktokBusinessOAuthStateRepository,
  });
  const tiktokMarketingExtrasService = new TikTokMarketingExtrasService({
    pool,
    client: tiktokMarketingOAuthService.client,
    env: process.env,
    accessTokenProvider: async ({ advertiserId }) => {
      if (typeof tiktokMarketingOAuthService._validAccessToken === 'function') {
        return tiktokMarketingOAuthService._validAccessToken({ advertiserId });
      }
      const appId = String(process.env.TIKTOK_MARKETING_APP_ID || '').trim();
      const credential = await tiktokMarketingTokenRepository.load({ appId, advertiserId });
      if (!credential) throw new Error(`No marketing credential for advertiser ${advertiserId}`);
      return credential.accessToken;
    },
  });
  const tiktokMarketingSyncRunner = new TikTokMarketingSyncRunner({
    pool,
    tokenRepository: tiktokMarketingTokenRepository,
    client: tiktokMarketingOAuthService.client,
    extrasService: tiktokMarketingExtrasService,
  });

  // TikTok Shop Open API 侧的服务：健康（SPS）与达人（Affiliate）。
  // ★ 与上面的 Marketing API 是两套凭据 —— 这里的客户端要签名、
  //   头是 x-tts-access-token，走的是 app_key/app_secret。
  const tiktokTokenRepository = new TikTokTokenRepository({ pool, masterKey: loadMasterKey(process.env) });
  const tiktokAppKey = String(process.env.TIKTOK_APP_KEY || '').trim();
  const tiktokShopClient = new TikTokClient({
    appKey: tiktokAppKey,
    appSecret: String(process.env.TIKTOK_APP_SECRET || ''),
    retryOptions: loadTikTokRateLimitRetryOptions(process.env),
  });
  const tiktokHealthService = new TikTokHealthService({
    client: tiktokShopClient,
    tokenRepository: tiktokTokenRepository,
    appKey: tiktokAppKey,
  });
  const tiktokCreatorRepository = new TikTokCreatorRepository({ pool });
  const tiktokCreatorSyncRunner = new TikTokCreatorSyncRunner({
    pool,
    creatorRepository: tiktokCreatorRepository,
    client: tiktokShopClient,
    tokenRepository: tiktokTokenRepository,
    appKey: tiktokAppKey,
  });
  const tiktokPerformanceRepository = new TikTokPerformanceRepository({ pool });
  const tiktokPerformanceSyncRunner = new TikTokPerformanceSyncRunner({
    client: tiktokShopClient,
    tokenRepository: tiktokTokenRepository,
    performanceRepository: tiktokPerformanceRepository,
    appKey: tiktokAppKey,
  });

  // TikTok 平台接入台账：连通检测 / 刷新 / 解绑 / 备注 / 操作日志 / cipher。
  // 店铺线用与定时刷新同一个 TokenManager；广告与账号线直接复用各自的授权服务。
  const tiktokTokenManager = new TikTokTokenManager({
    tokenRepository: tiktokTokenRepository,
    env: process.env,
    retryOptions: loadTikTokRateLimitRetryOptions(process.env),
  });
  const tiktokLedgerService = new TikTokLedgerService({
    pool,
    tokenRepository: tiktokTokenRepository,
    tokenManager: tiktokTokenManager,
    oauthService: tiktokOAuthService,
    marketingService: tiktokMarketingOAuthService,
    accountService: tiktokAccountOAuthService,
    appKey: tiktokAppKey,
  });
  const tiktokOpenApiDetailsService = new TikTokOpenApiDetailsService({
    pool,
    client: tiktokShopClient,
    tokenManager: tiktokTokenManager,
    env: process.env,
    appKey: tiktokAppKey,
    regionGroup: String(process.env.TIKTOK_REGION_GROUP || 'ROW').trim().toUpperCase(),
  });

  // The version this server is running.
  //
  // It has to be settled before the routes are mounted, because the
  // health endpoint answers with it — and the page compares that answer
  // against the mark in the page to tell whether the script the browser
  // has is the current one.
  //
  // A browser caches the script, and the page has no way of telling that
  // it is looking at yesterday's copy. Without this it would show a
  // message that was changed days ago and leave the reader to guess
  // whether anything had been done at all.
  // ★ 版本号来自 web/ 目录内容哈希：只重启后端不再让浏览器重下全部静态资源；
  //   前端文件一旦改动哈希必然变化，immutable 缓存不会挡住新版本。
  const webDir = path.join(__dirname, '..', 'web');
  const assetVersion = computeAssetVersion(webDir);
  const scriptRevision = assetVersion;

  // Docker/host health checks must remain available before auth middleware.
  // This endpoint exposes no shop, user, or business data.
  app.get('/api/shopee-analytics/health', (req, res) => {
    // The revision this server is running. The page compares it with the
    // mark in the page to tell whether the script the browser has is the
    // current one — a cached script cannot tell that by itself.
    res.json({
      ok: true,
      module: 'shopee-analytics',
      mode: 'read-only',
      scriptRevision,
    });
  });
  // ★ 介绍页的短地址 ——
  //   后台那个框里登记「产品网址」时，
  //   一个不带 .html 的地址比带后缀的更像产品网址。
  app.get('/about', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.redirect(301, '/about.html');
  });

  app.get('/review', reviewerAuth.handleEntry);
  app.use('/api/shopee-review', reviewerAuth.router);
  app.use('/api/shopee-auth', feishuAuth.router);
  // ★ 部署状态：**挂在登录墙外面** ——
  //   它的用途正是「远程通道坏了的时候还能问一句线上到哪了」，
  //   所以它必须在那条通道坏了之后依然可达。
  // ★ 为什么可以放在墙外 ——
  //   它只返回：部署到哪个 commit、最后一次部署的时间、部署日志的末尾若干行。
  //   全都是**部署过程的元信息**，不含任何业务数据、店铺名、金额、令牌。
  //   （对比：/shops、/funnel 那些仍然在墙后 —— 那些是业务数据。）
  // ★ 刻意**没有**「从这里触发部署」——
  //   那等于在公网上开一个能被猜到的远程执行入口。
  app.get('/api/shopee-analytics/deploy/status', (req, res) => {
    const status = readDeployStatus();
    res.set('Cache-Control', 'no-cache');
    res.json({
      ok: true,
      module: 'shopee-analytics',
      deployed: Boolean(status.lastDeployedCommit),
      lastDeployedCommit: status.lastDeployedCommit,
      runningCommit: status.runningCommit,
      lastLogAt: status.lastLogAt,
      logTail: status.logTail,
    });
  });

  app.use('/api/shopee-analytics', feishuAuth.requireApiSession, feishuAuth.enforceShopAccess, (req, res, next) => {
    if (req.auth?.role === ROLE_REVIEWER && !['GET','HEAD','OPTIONS'].includes(req.method)) {
      res.status(403).json({ error:'REVIEW_READ_ONLY', message:'Shopee reviewer access is read-only.' });
      return;
    }
    next();
  });

  if (importJobPool) {
    app.use('/api/shopee-analytics', createAdGroupImportAsyncRouter({ pool: importJobPool }));
  }

  app.use('/api/shopee-analytics', createManualDataSyncRouter({ pool }));
  // 平台接入弹窗：异步任务中心、消息通知与埋点（复用既有 data/sync-jobs 真实抓取）。
  app.use('/api/shopee-analytics/platform-connections', createPlatformConnectionsConsoleRouter({ pool }));
  app.use('/api/shopee-analytics', createOptimizationRouter({ pool, queryRepository }));
  app.use('/api/shopee-analytics', createProductAdsV2Router({ pool }));
  app.use('/api/shopee-analytics', createProductAdSellerCentreRouter({ pool }));
  app.use('/api/shopee-analytics', createProductAdsOverviewEvidenceRouter({ pool }));
  // Mounted before the legacy analytics router so Product Ads campaign lists
  // preserve Shopee's source daily precision while retaining the existing URL.
  app.use('/api/shopee-analytics', createProductAdsSourceRouter({ pool }));

  app.use('/api/shopee-analytics', createShopeeAnalyticsRouter({
    repository,
    strategyRepository,
    queryRepository,
    scriptRevision,
    adPromotionRepository,
    shopScopeRepository,
    backupStatusProvider,
    skillReportRepository,
    runSkillAnalysis,
    runAdGroupSkillAnalysis,
    brandPortalOAuthService,
    appOAuthService,
    erpOAuthService,
    shopOAuthService,
    tiktokOAuthService,
    shopHealthRepository,
    shopBiRepository,
    returnRepository,
    shopeeTokenRepository,
    tiktokQueryRepository,
    tiktokMarketingOAuthService,
    tiktokAccountOAuthService,
    tiktokMarketingTokenRepository,
    tiktokMarketingSyncRunner,
    tiktokMarketingExtrasService,
    tiktokHealthService,
    tiktokCreatorRepository,
    tiktokTokenRepository,
    tiktokCreatorSyncRunner,
    tiktokPerformanceRepository,
    tiktokPerformanceSyncRunner,
    tiktokLedgerService,
    tiktokOpenApiDetailsService,
    orderDetailService,
  }));

  const indexPath = path.join(webDir, 'index.html');
  const loginPath = path.join(webDir, 'login.html');
  const connectionsPath = path.join(webDir, 'connections.html');
  let indexHtml = fs.readFileSync(indexPath, 'utf8');
  const loginHtml = fs.readFileSync(loginPath, 'utf8');
  const connectionsHtml = fs.readFileSync(connectionsPath, 'utf8');
  // Put this version into the page, so the script can compare it with the
  // one the server reports and say when the copy in the browser is old.
  indexHtml = writeScriptRevision(indexHtml, scriptRevision);
  // Every local script and stylesheet carries the running version, so a
  // change to one of them is picked up rather than served from a browser's
  // cache — including references that already carry a hard-coded ?v=.
  indexHtml = versionLocalAssets(indexHtml, assetVersion);
  const injectedScripts = [
    '/date-range-picker-v2.js',
    '/product-card-ui-v2.js', '/product-card-copy-v2.js', '/ad-channel-ui-v3.js',
    '/product-card-data-contract-v3.js', '/product-card-coverage-v4.js', '/table-sort-v1.js',
    '/auth-ui-v1.js',
  ].map(src => `  <script src="${src}?v=${assetVersion}" defer></script>`).join('\n');
  indexHtml = indexHtml.replace('</body>', `${injectedScripts}\n</body>`);

  // ★ 隐私政策的固定地址 /Privacy ——
  //   应用审核（TikTok Shop 后台要登记这个 URL）、商户以及数据主体都必须能在
  //   不登录的情况下读到它，所以这条路由挂在登录墙外面，并且保持这个地址本身，
  //   不做重定向。内容是纯静态文档 web/privacy.html，没有业务数据、没有脚本。
  app.get(['/Privacy', '/privacy'], (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').sendFile(path.join(webDir, 'privacy.html'));
  });

  app.get('/login', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.type('html').send(loginHtml);
  });
  app.get('/auth/feishu/login', feishuAuth.handleLogin);
  app.get('/auth/feishu/callback', feishuAuth.handleCallback);

  // 平台接入：Shopee 与 TikTok 的开放平台授权入口。
  //
  // ★ 曾经这里是一整个独立页面 —— 读者要看授权状态，得离开正在看的东西，
  //   走一个来回，回来时又是另一个页面。
  // ★ 现在授权是在首页的一个窗口里做的：两个平台各占一页签，
  //   看完关掉，人还在原来那页上。
  //   这个地址仍然留着 —— 别人给过它一个链接 —— 但它把人送回首页，
  //   顺便把那个窗口打开。
  app.get('/connections', feishuAuth.requireWebSession, (req, res) => {
    res.set('Cache-Control', 'no-store');
    // ★ 带 legacy 来的，是首页那个窗口根本不在时的兜底 ——
    //   那时再把人送回首页只会绕圈，所以这一趟给回原来那个页面。
    if (req.query.legacy) {
      res.type('html').send(connectionsHtml);
      return;
    }
    res.redirect(302, '/?panel=connections');
  });

  app.get(['/', '/index.html'], feishuAuth.requireWebSession, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(indexHtml);
  });

  // ★★ 静态资源缓存（2026-12-14 实测优化）
  //   之前所有静态资源都是 `Cache-Control: no-cache`，
  //   于是**每次打开页面都要重新下载全部 716 KB 脚本**（16 个文件），
  //   哪怕内容一个字都没变 —— 跨境链路上这一下就是好几秒。
  //
  //   为什么现在可以放心地长缓存：
  //   index.html 里的静态资源引用**已经带版本号** `?v=<assetVersion>`，
  //   而 assetVersion = web/ 目录内容哈希 —— **文件内容变，版本号才变**。
  //   也就是说：文件内容变了 ⇒ 哈希变了 ⇒ URL 变了 ⇒ 浏览器必然重新下载；
  //   URL 没变就说明文件没变，缓存命中是对的（后端-only 重启也不必重下）。
  //
  //   ★ 只对**带 ?v= 的请求**开长缓存：
  //     HTML 页面（about/privacy/login/connections）不带版本号，
  //     它们的内容会随部署变，必须保持 no-cache，
  //     否则用户会拿到旧页面引用旧脚本。
  app.use((req, res, next) => {
    const versioned = Boolean(req.query && req.query.v);
    const isAsset = /\.(js|css|png|jpe?g|gif|svg|ico|woff2?|ttf|map)$/i.test(req.path);
    if (versioned && isAsset) {
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
    next();
  });

  // ★ 大词典分片传输：跨境隧道对 2~3MB 单次响应会中途断开，浏览器拿到半截脚本
  //   却正常触发 onload/onerror，导致整套译文静默失效。提供按字节切片读取，
  //   前端按序拼装后以 Blob URL 执行；词典源文件与全部内容断言保持不变。
  app.get(['/i18n-langs-v1.js', '/i18n-pt-es-v1.js'], (req, res, next) => {
    const chunk = req.query && req.query.chunk;
    if (chunk === undefined || chunk === '') return next();
    const name = req.path.slice(1);
    const idx = Number(chunk);
    const size = Math.min(262144, Math.max(32768, Number(req.query && req.query.size) || 196608));
    if (!Number.isInteger(idx) || idx < 0) return next();
    const file = path.join(webDir, name);
    if (!fs.existsSync(file)) return next();
    const buf = fs.readFileSync(file);
    const total = Math.ceil(buf.length / size);
    if (idx >= total) return res.status(404).end();
    const start = idx * size;
    const end = Math.min(buf.length, start + size);
    res.set({
      'Content-Type': 'application/javascript; charset=UTF-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Chunk-Index': String(idx),
      'X-Chunk-Total': String(total),
      'X-Chunk-Start': String(start),
      'X-Chunk-End': String(end),
      'X-Chunk-Size': String(buf.length),
    });
    res.end(buf.subarray(start, end));
  });

  app.use(express.static(webDir, {
    etag: true,
    maxAge: 0,
    index: 'index.html',
    setHeaders(res) {
      // ★ 只在**还没设过**的时候才写 no-cache ——
      //   上面那个中间件给带版本号的资源设了长缓存，这里不能把它覆盖掉。
      if (!res.getHeader('Cache-Control')) {
        res.set('Cache-Control', 'no-cache');
      }
    },
  }));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error.status)
      ? error.status
      : /must be|start_date|end_date|Invalid/.test(String(error.message)) ? 400 : 500;
    console.error('[Shopee Analytics]', error.stack || error);
    res.status(status).json({
      error: error.code || (status === 400 ? 'INVALID_REQUEST' : 'INTERNAL_ERROR'),
      message: error.message,
    });
  });

  return app;
}

async function main() {
  const host = resolveBindAddress();
  const port = resolvePort();
  const pool = createAnalyticsPool();
  const asyncImports = process.env.SHOPEE_AD_GROUP_IMPORT_ASYNC === 'YES';
  const importJobPool = asyncImports ? createAnalyticsPool({ max: 1 }) : null;
  const skillProvider = createConfiguredSkillProvider();
  const app = createApp({ pool, skillProvider, importJobPool });

  const server = app.listen(port, host, () => {
    console.log(`Shopee Analytics V1: http://${host}:${port}`);
    console.log(`Ad Group imports: ${asyncImports ? 'dedicated-worker' : 'legacy-inline'}`);
  });

  // ★ 退出要快：部署时 docker compose 会先 SIGTERM 再等容器退出，
  //   如果还挂着 keep-alive / 长查询连接，容器会拖到被强杀，页面在这段时间全是 502。
  //   先关空闲连接，最多等 2 秒让在途请求收尾，然后强制断开并退出。
  const close = async signal => {
    console.log(`\nReceived ${signal}, shutting down...`);
    let finished = false;
    const shutdown = async () => {
      if (finished) return;
      finished = true;
      await Promise.all([
        pool.end().catch(() => {}),
        importJobPool ? importJobPool.end().catch(() => {}) : Promise.resolve(),
      ]);
      process.exit(0);
    };
    server.close(() => { shutdown(); });
    if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    setTimeout(() => {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      shutdown();
    }, 2000).unref();
  };
  process.on('SIGTERM', () => close('SIGTERM'));
  process.on('SIGINT', () => close('SIGINT'));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error);
    process.exitCode = 1;
  });
}

module.exports = { createApp, resolveBindAddress, resolvePort, writeScriptRevision, versionLocalAssets };
