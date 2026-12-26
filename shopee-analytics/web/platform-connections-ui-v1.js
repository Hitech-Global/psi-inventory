'use strict';

/**
 * The platform connections, in a window over the page.
 *
 * They were a page of their own, reached by leaving the system and coming
 * back afterwards — for a thing the reader only wants to glance at: which
 * platforms are connected, and which one is not. The shop connections
 * beside it are already a window over the page, and these belong with
 * them.
 *
 * The page is still there for the one moment that needs a page of its
 * own: coming back from the platform's own authorization page.
 */
(() => {
  const API = '/api/shopee-analytics';

  // ★ 后台 App List 的原样 —— 名字、类别、partner id。
  //   接口带来的，**按后台的应用**作键。
  //   ★ 跟 APPLICATION_DISPLAY_NAMES 不是一回事 ——
  //   那份是按**系统的角色**写的。
  //   ★ 两者混起来，就会把两个不同的应用显示成同一个名字。
  let applicationNamesByBackend = {};
  // ★ 店铺档案的当前值 ——
  //   编辑弹窗要用它来填表单（改之前是什么样）。
  //   数据只在 loadShopeeApps 里拿一次，所以记在这里。
  let shopArchive = new Map();
  // ★ 上一次读到的店铺 / 连接 / 状态 ——
  //   搜索与品牌筛选直接在本地重画，不再每敲一个字就重新请求接口。
  let lastShopeeData = null;
  let lastShopeeSummary = null;
  const SHOPEE_CACHE_KEY = 'platformShopeeBindingsSnapshot.v1';
  let searchTimer = 0;

  // 只缓存授权状态与店铺展示数据，不缓存 Token；仅当前标签页可读。
  // 页面刷新后遇到瞬时 502，也能先展示上次成功数据并明确标记读取失败。
  function rememberShopeeData(data) {
    lastShopeeData = data;
    try { sessionStorage.setItem(SHOPEE_CACHE_KEY, JSON.stringify(data)); } catch (error) { /* storage may be unavailable */ }
  }
  function restoreShopeeData() {
    if (lastShopeeData) return lastShopeeData;
    try {
      const cached = JSON.parse(sessionStorage.getItem(SHOPEE_CACHE_KEY) || 'null');
      if (cached && Array.isArray(cached.shops) && Array.isArray(cached.connections) && Array.isArray(cached.statuses)) {
        lastShopeeData = cached;
      }
    } catch (error) { /* invalid or unavailable cache is ignored */ }
    return lastShopeeData;
  }
  let applicationCategoriesByBackend = {};
  let applicationPartnerIds = {};
  // ★ 哪些应用授权了也拿不到数 ——
  //   它的能力在平台上压根没有端点，
  //   或者这个应用类别没有那个权限。
  let applicationUnavailable = {};
  // ★ 每个应用的数据从哪来 ——
  //   'usable' 授权后就能拿到数
  //   'platform_unavailable' 平台上实测取不到
  //   'not_integrated' 端点在，我们还没接
  let applicationAvailability = {};
  // ★ 角色在界面上的中文名 ——
  //   系统里的角色名是英文缩写（STORE_OPS_BRAIN），
  //   读者看到一串缩写不知道那是什么。
  let roleLabels = {};
  // ★ 回调域名 ——
  //   **从后端的配置里来**，
  //   不是从「他正在访问的地址」来 ——
  //   他可能通过 IP 或别名访问，
  //   照着显示的填就跟后台登记的对不上了。
  let callbackDomains = {};

  /**
 * The applications the shop holds beyond the shop side and the ERP.
 *
 * Each is a partner of its own, so each has its own line: whether its
 * credentials are set, and whether a shop has been authorized for it.
 */
  /**
 * Every connection a shop can have.
 *
 * ★ 以前这里有两套：一套是五个「应用角色」，另一套在下面那张卡片里
 *   （ERP、Brand Portal、视频、直播）。两套各说各的，同一家店出现两遍，
 *   视频与直播更是两边都有 —— 读者得自己在心里把它们对上。
 * ★ 现在是一套。每一行都是「一家店 × 一种连接」，
 *   说清楚它是什么、授权建起来没有、以及怎么把它连上。
 *
 * ★ 授权是怎么记的（两种粒度）：
 *   · 店铺级 —— 按 (app_role, shop_id) 记在 shopee_app_tokens。
 *     ERP、ADS、以及五个应用角色都是这一种。
 *   · 主体级 —— Brand Portal 授权给的是「品牌主体」而不是某一家店，
 *     记在 (BRAND_PORTAL, brand_portal_principal_id) 上。
 *     所以它的连接是给整个品牌用的，不是给单店。
 */
  const SHOPEE_CONNECTIONS = [
  // ★ 每一行写的都要是「这个类别真的拿得到的东西」——
  //   ERP System 类拿得到退货与绩效，但**拿不到** Business Insights 流量
  //   （官方 App Category 能力表如此写）。所以访客与转化率不在这一行里。
  // ★ ★ 而且名字一律照后台 App List 写 ——
  //   读者要能在自己的后台里对上号。
  //   后台 App List 上：
  //     Shopee ERP              Live 2045604  ERP System
  //     Shopee Brand Portal     Live 2045597  Brand Portal Service
  //     Affiliate Marketing    Live 2045585  Affiliate Marketing Solution Management
  //     Shopee Ads              Live 2045578  Ads Service
  //     Video                   Live 2042665  Shopee Video Management
  //     Livestream              Live 2042602  Livestream Management
  //     Marketing               Live 2041936  Marketing
  //     Order Analysis          Live 2041187  Order Management
  { role: 'ERP', backend: 'ERP', name: 'Shopee ERP', nameEn: 'Shopee ERP',
    category: '店铺评分与履约质量、退货退款、罚分与违规', kind: 'erp' },
  { role: 'BRAND_PORTAL', backend: 'BRAND_PORTAL', name: 'Shopee Brand Portal', nameEn: 'Brand Portal',
    category: '品牌主体级：品牌活动与品牌后台数据', kind: 'portal' },
  // ★ 后台叫 Affiliate Marketing，是联盟类 ——
  //   它管联盟活动、达人、佣金，**拿不到**店铺自然流量。
  { role: 'MARKETING', backend: 'AFFILIATE', name: 'Affiliate Marketing', nameEn: 'Affiliate Marketing',
    category: '联盟活动、达人列表、联盟渠道成交、联盟佣金与报表', kind: 'app' },
  // ★ 后台叫 Marketing，是营销类 ——
  //   它**原本**是能拿店铺流量（Business Insights）的那个应用，
  //   ★ 但实测（2026-12-03，真令牌）平台上取不到：
  //   一个端点压根不存在，另一个这个应用类别没有它的权限。
  //   → 所以说明不能写成「它能给你访客」，
  //     旁边已经标了「平台上没有这个端点」，
  //     这里再说一遍能拿，就是自己跟自己打架。
  { role: 'STORE_OPS_BRAIN', backend: 'MARKETING', name: 'Marketing', nameEn: 'Marketing',
    category: '原本是拿店铺流量（访客·转化率）的那个应用，但平台上取不到 —— 访客数据请连 Brand Portal',
    kind: 'app' },
  { role: 'VIDEO', backend: 'VIDEO', name: 'Video', nameEn: 'Video',
    category: '视频与直播表现', kind: 'app' },
  { role: 'ONLINE', backend: 'ONLINE', name: 'Livestream', nameEn: 'Livestream',
    category: '直播表现', kind: 'app' },
  { role: 'ORDER_ANALYSIS', backend: 'ORDER_ANALYSIS', name: 'Order Analysis', nameEn: 'Order Analysis',
    category: '订单表现与分析', kind: 'app' },
  // ★ 后台叫 Product Management（商品管理），是「商品刊登」那一类 ——
  //   它管商品本身：商品列表、刊登状态、类目、SKU 价格与库存。
  //   ★ 官方边界：拿不到订单、流量、广告、联盟、直播数据 ——
  //     所以这一行只写商品，不写「顺带也能拿订单」。
  { role: 'PRODUCT', backend: 'PRODUCT', name: 'Product Management', nameEn: 'Product Management',
    category: '商品列表、刊登状态、类目与 SKU 价格库存', kind: 'app' },
  { role: 'ADS', backend: 'ADS', name: 'Shopee Ads', nameEn: 'Shopee Ads',
    category: '广告投放、系列与效果', kind: 'app' },
];

/**
 * 每种连接在 Shopee 开放平台上登记的回调地址。
 *
 * ★ Shopee 只把授权结果送回「登记过的那个地址」——
 *   登记的域名和路径都得一模一样，差一个斜杠也不行。
 *   没登记就点「连接」，会走到 Shopee 的一句
 *   「回调地址的域名与后台声明的不一致」，看的人一头雾水。
 * ★ 所以在「连接」之前就告诉读者要去后台登记哪一个。
 */
/**
 * 系统角色 → 界面上显示的名字。
 *
 * ★ 名字照后台 App List 写 —— 读者要能在自己的后台里对上号。
 *   系统里的 MARKETING 用的是后台的 Affiliate Marketing（2045585）；
 *   STORE_OPS_BRAIN 用的才是后台的 Marketing（2041936）。
 *
 * ★ 这是**兜底** —— 接口回来之前页面先渲染一次；
 *   回来之后就被接口里的替换掉（后台改了名，这里跟着变）。
 */
let APPLICATION_DISPLAY_NAMES = {
  ADS: 'Shopee Ads',
  MARKETING: 'Affiliate Marketing',
  STORE_OPS_BRAIN: 'Marketing',
  VIDEO: 'Video',
  ONLINE: 'Livestream',
  ORDER_ANALYSIS: 'Order Analysis',
  PRODUCT: 'Product Management',
  ERP: 'Shopee ERP',
  BRAND_PORTAL: 'Shopee Brand Portal',
};

/**
 * 系统角色 → 后台 App List 上登记的 Redirect URL Domain。
 *
 * ★ 每个应用在后台**各自**登记一个域名 ——
 *   而我们发给平台的回调地址只有一个，
 * *   所以有的应用认，有的不认。
 */
const BACKEND_REDIRECT_DOMAINS = {
  // ★ Ads 原来登记的是 auth.hitechanalysis.top ——
  //   那是旧架构时代的回调地址，那套服务已经停用。
  //   2026-12-03 改成 analytics，与它的业务地址和其余应用一致。
  ADS: 'analytics.hitechanalysis.top',
  MARKETING: 'analytics.hitechanalysis.top',
  STORE_OPS_BRAIN: 'analytics.hitechanalysis.top',
  VIDEO: 'analytics.hitechanalysis.top',
  ONLINE: 'analytics.hitechanalysis.top',
  ORDER_ANALYSIS: 'analytics.hitechanalysis.top',
  // ★ 商品管理（Product Management）登记的也是同一个域名 ——
  //   它走应用授权那条路（/app/oauth/callback），域名与其它应用一致。
  PRODUCT: 'analytics.hitechanalysis.top',
};

const ERP_REDIRECT_PATH = '/api/shopee-analytics/erp/oauth/callback';
const PORTAL_REDIRECT_PATH = '/api/shopee-analytics/brand-portal/oauth/callback';
const SHOP_REDIRECT_PATH = '/api/shopee-analytics/shop/oauth/callback';
const APP_REDIRECT_PATH = '/api/shopee-analytics/app/oauth/callback';

function redirectPathFor(connection) {
  if (connection.kind === 'erp') return ERP_REDIRECT_PATH;
  if (connection.kind === 'portal') return PORTAL_REDIRECT_PATH;
  if (connection.role === 'VIDEO' || connection.role === 'ONLINE') return SHOP_REDIRECT_PATH;
  return APP_REDIRECT_PATH;
}

/**
 * 回调**域名** —— 开放平台里那个框要的就是这个。
 *
 * ★ ★ 别给完整的一串 ——
 *   那个框叫「Redirect URL **Domain**」，
 *   填带路径的会答
 *   「Invalid redirect url domain, please fill in a valid domain」。
 *   ★ 那是**一次真实的填错** ——
 *     照着「域名 + 路径」去填，平台不认。
 *   ★ Test 与 Live 两个框都填**这一个**。
 *
 * ★ 路径不是不填，是**填在别处** ——
 *   我们发给 Shopee 的 redirect_uri 是完整的一串（域名 + 路径），
 *   而它只要**域名部分**跟这个框一致。
 *   ★ 那串我们自己在配置里就是同一个域名 ✅
 *   → 域名对了，路径自然就对得上。
 */
function redirectDomain() {
  // ★ 从配置里来的那一份 ——
  //   它跟真正发给 Shopee 的 redirect_uri 同一个来源，
  //   所以域名必然一致。
  //   ★ 拿不到就退回他正在看的地址 ——
  //     总比什么都不给强。
  const known = Object.values(callbackDomains || {});
  if (known.length) {
    // ★ 八个应用一般是同一个域名 ——
    //   不一样的话就不在这里给一个笼统的了。
    const first = known[0];
    if (known.every(value => value === first)) return first;
  }
  const origin = typeof location !== 'undefined' && location.origin
    ? String(location.origin).replace(/\/$/, '')
    : '';
  return origin;
}

/**
 * Where to send the reader to make the connection.
 *
 * 每种连接各有各的入口 —— ERP 与 Brand Portal 走各自的，
 * 五个应用角色走应用授权那条。
 */
function connectUrl(connection, shopId) {
  const id = encodeURIComponent(shopId);
  if (connection.kind === 'erp') return `/api/shopee-analytics/erp/oauth/start?shop_id=${id}`;
  if (connection.kind === 'portal') return `/api/shopee-analytics/brand-portal/oauth/start?shop_id=${id}`;
  // ★ 视频与直播、短视频走它们自己的那条路。
  //   这两种连接在别处也是由那套服务管的（状态是那边读的），
  //   授权却指向了另一套 —— 读者点下去，进的不是那条路。
  if (connection.role === 'VIDEO' || connection.role === 'ONLINE') {
    return `/api/shopee-analytics/shop/oauth/start?app=${encodeURIComponent(connection.role)}&shop_id=${id}`;
  }
  return `/api/shopee-analytics/app/oauth/start?app=${encodeURIComponent(connection.role)}&shop_id=${id}`;
}

// ★ 这里原来还有一份应用清单（SHOPEE_APPS）——
//   定义了却从未被用过，而它里面的 ORDER_ANALYSIS 还写着「订单分析」，
//   那是后台改名前的旧称。后台叫 Order Analysis。
//   留着它，哪天有人用了它，
//   页面上的名字就跟后台对不上了 ——
//   读者要去错的应用里改。
//   ★ 应用的名字只有一处：后端 src/backend-applications.js，
//   接口把它带过来。

const TEXT = {
    zh: {
      title: '平台接入',
      sub: '授权 Shopee / TikTok Shop 开放平台应用；令牌状态与店铺台账一并记录。',
      checking: '检查中…',
      ready: '已连接',
      pending: '待授权',
      off: '未配置',
      error: '异常',
      connect: '连接店铺',
      refresh: '刷新状态',
      // ★ Marketing / Accounts 两张授权卡片（与店铺授权是三套独立凭据）。
      marketingName: 'TikTok Marketing API',
      marketingScope: '广告主授权 · 用 TikTok for Business 账号登录，拿 GMV Max / 广告报表',
      marketingConnect: '连接广告账户',
      accountName: 'TikTok Accounts API',
      accountScope: '自有账号授权 · 用你自己的 TikTok 账号登录，拿作品 / 自然流量洞察',
      accountConnect: '连接自有账号',
      marketingConnected: ({ count }) => `已连接 · ${count} 个广告账户`,
      accountConnected: ({ count }) => `已连接 · ${count} 个自有账号`,
      needsReauth: '需重新授权',
      accessIncomplete: '已连接 · 权限不完整',
      reauth: '重新授权',
      addAuth: '新增授权',
      tableScrollHint: '列较多时可左右滑动查看全部列 ⇄',
      tiktokConnectShop: '连接 TikTok 店铺',
      accountLabel: '账号',
      openIdLabel: 'open_id',
      scopesLabel: '授权范围',
      authorizedAt: '授权时间',
      lastRefreshLabel: '最近刷新',
      refreshTokenExpiresLabel: '刷新令牌至',
      tokenLongLived: '长期有效',
      accessTokenLabel: '访问令牌',
      tokenAutoRenew: ({ date }) => `访问令牌 ${date} 自动续期`,
      updatedAtLabel: ({ date }) => `更新于 ${date}`,
      scopeGapTitle: '洞察权限不足',
      scopeGapBody: ({ scopes, missing }) => `当前令牌只授权了 ${scopes}，缺少 ${missing}，粉丝数、账号洞察与视频深度数据取不到。请重新授权并全选权限。`,
      scopeGapNone: '未记录授权范围',
      copyId: '复制',
      copiedId: '已复制',
      oauthRedirecting: '正在打开 TikTok 授权页…',
      oauthManualHint: '若授权页打不开或提示「连接已重置」，可复制链接到能访问 TikTok 的浏览器打开：',
      oauthOpenLink: '打开授权页',
      oauthCopyLink: '复制授权链接',
      oauthStartFailed: '授权入口暂时不可用：',
      noAdvertisers: '还没有授权广告账户 —— 点「连接广告账户」走一次授权。',
      noAccounts: '还没有授权自有账号 —— 点「连接自有账号」走一次授权。',
      overviewShops: ({ count }) => `店铺 ${count}`,
      overviewAdvertisers: ({ count }) => `广告账户 ${count}`,
      overviewAccounts: ({ count }) => `自有账号 ${count}`,
      advertisers: '已授权广告账户',
      advertiserStores: '店铺名称',
      accounts: '已授权自有账号',
      configuredYes: '已配置',
      credential: '应用凭据',
      shops: '已授权店铺',
      token: '令牌状态',
      expires: '令牌到期',
      region: '区域组',
      sellerType: '卖家类型',
      cipher: 'cipher 绑定',
      none: '（无）',
      notConfigured: '尚未在服务端配置该平台的应用凭据。',
      // ★ 「凭据已配置」——
      //   以前这里写的是 ADS / STORE_OPS / ERP / BRAND_PORTAL，
      //   那是系统内部的角色代号，读者在后台 App List 上找不到。
      credentialReady: '已配置 · 8 种应用',
      shopeeNote: '上面显示的是整体可用性；ERP 与 Brand Portal 要按店铺逐个授权，在主表对应店铺的「连接」按钮里做。',
      tiktokNote: 'TikTok 的 auth_code 30 分钟内有效且只能用一次，兑换后会自动建立「店铺 ID + cipher」台账 —— cipher 是调用店铺级接口的必要凭据。',
      empty: '暂无店铺',
      noMatch: '没有符合条件的连接 —— 换个筛选，或清空搜索。',
      // ★★★ TikTok 店铺目录（格式跟 Shopee 的应用表一致）。
      tiktokShopsTitle: '已接入的 TikTok 店铺',
      tiktokShopsSub: '授权一次建一家店的「店铺 ID + cipher」台账。下面列的是每一家店各自的状态。',
      tiktokColShop: '店铺',
      tiktokColSellerType: '卖家类型',
      tiktokColCipher: 'cipher 绑定',
      tiktokColExpires: '访问令牌',
      tiktokColState: '状态',
      tiktokCipherBound: '已绑定',
      tiktokCipherMissing: '未绑定',
      tiktokAuthorized: '已授权',
      tiktokAuthorizationExpired: '令牌失效',
      tiktokNoShops: '还没有接入任何 TikTok 店铺 —— 点上面的「连接店铺」走一次授权，系统会自动建好这家店的台账。',
      close: '关闭',
      platformName: 'Shopee',
      registerRedirect: '要在 Shopee 开放平台这个应用的回调域名框里登记（域名见上方，路径不用填）',
      // ★ 授权发起了，平台却没把人送回来 ——
      //   这跟「还没授权」是两回事，
      //   而页面上光看「未授权」是看不出来的。
      unreturnedTitle: '授权没有走完 —— 浏览器没有回到这个系统',
      unreturnedCount: '尝试授权次数：{count}',
      unreturnedBody: '每一次浏览器都停在别处，没有回到我们的回调地址。如果它停在开放平台的页面上，说明那个应用在后台登记的「Redirect URL」不是我们的地址，它没地方可回。请把这个应用的「Redirect URL」登记成：',
      unreturnedNote: '（这里填完整地址，不是上面那个只填域名的框；域名在上方那个「回调域名」里。）',
      // ★ 回调回来了，我们自己没接住 ——
      //   跟上面那一类要分开说：上面是浏览器没回来，
      //   这一类是回来了而我们没接住，
      //   而它败在哪一步，后台记下来了。
      failedTitle: '授权回来了，但没有接住',
      failedBody: '浏览器回到了我们的回调地址，是我们这边没接住 —— 失败的环节：{code}。点「连接」重走一次。',
      callbackDomainTitle: '回调域名 —— 每个应用都是这一个',
      callbackDomainNote: '在 Shopee 开放平台这个应用的「Test Redirect URL Domain」与「Live Redirect URL Domain」两个框里，都填上面这个域名。框里只有域名，路径不填 —— 填了带路径的，平台会答「Invalid redirect url domain」。',
      callbackDomainNoteEn: 'Put the domain above into both the "Test Redirect URL Domain" and "Live Redirect URL Domain" boxes of this application in the Shopee console. The box takes the domain only — a path in it is refused with "Invalid redirect url domain".',
      neverAuthorizedNote: '每个应用在后台的 partner id 写在上面的「应用目录」里 —— 去后台的 App List 上核对这一个号。'
        + '（正式号是 204xxxx；测试号 124xxxx 在正式环境不能用，partner key 也要跟着换。）',
      filterAll: '全部',
      filterPending: '只看未授权',
      // ★ 按「数据从哪来」分三组 ——
      //   读者要决定的是「值不值得去授权」，
      //   而不是「授权了没有」。
      filterUsable: '能拿到数',
      filterPlatformUnavailable: '平台上取不到',
      filterNotIntegrated: '我们还没接',
      // ★ 顶部结论条：先给一句话的答案（还差多少、哪几家有问题），
      //   再把「只看待处理」放在旁边 —— 读者来这儿十有八九就是为这个。
      verdictReady: '全部已连接',
      verdictPending: ({ count }) => `待处理 ${count} 项`,
      verdictSummary: ({ shops, done, total }) => `${shops} 家店 · 已连 ${done} / ${total} 项`,
      verdictMissingTz: ({ count }) => `${count} 家店缺时区`,
      verdictAction: ({ count }) => `只看待处理 ${count} 项`,
      verdictAttention: ({ count }) => `需处理 ${count} 项`,
      verdictDetails: ({ count }) => `展开 ${count} 项待处理明细`,
      alertExpired: ({ count }) => `${count} 项授权已失效`,
      alertUnreturned: ({ count }) => `${count} 项授权未回跳`,
      alertFailed: ({ count }) => `${count} 项回调失败`,
      alertMissingTz: ({ count }) => `${count} 家店缺时区`,
      alertExpiredShort: '授权已失效',
      alertUnreturnedShort: '授权未回跳',
      alertFailedShort: '回调失败',
      alertTzShort: '缺时区',
      alertMore: ({ count }) => `还有 ${count} 项`,
      searchPlaceholder: '搜索店铺 / 应用 / 店号',
      brandAll: '全部品牌',
      advancedTitle: '高级信息',
      advancedNote: '应用目录 · 回调域名 · 说明（一般不用看）',
      refreshing: '刷新中…',
      refreshedAt: ({ time }) => `刷新于 ${time}`,
      refreshFailed: '刷新失败，已保留上次成功数据',
      refreshPartial: '部分状态刷新失败，已保留上次成功数据',
      refreshFailedNoData: '刷新失败，请稍后重试',
      shopGap: ({ count }) => `缺 ${count} 项`,
      groupsTitle: '这些应用的数据从哪来',
      // ★ 应用目录 ——
      //   App Category 与 partner id 是**应用的属性**，
      //   而下面是「店铺 × 应用」的表 ——
      //   同一个应用在 7 家店里就是同一行字写 7 遍。
      //   → 每个应用写一次，收在这里。
      catalogueTitle: '应用目录',
      catalogueCount: ({ count }) => `${count} 个应用`,
      catalogueNote: '每个应用的后台类别与 partner id —— 去后台 App List 核对号时用这里。',
      catColApp: '应用',
      catColScope: '覆盖什么',
      catColCategory: '后台类别',
      catColPartner: 'partner id',
      catColAvailability: '授权后能拿到什么',
      groupsUsable: '授权后就能拿到数',
      groupsUsableNote: '端点在，这个应用类别也有它的权限。值得去授权。',
      groupsPlatformUnavailable: '平台上实测取不到',
      groupsPlatformUnavailableNote: '端点压根不存在，或者这个应用类别没有它的权限 —— 勾权限也没用，不用去授权。',
      groupsNotIntegrated: '我们还没接',
      groupsNotIntegratedNote: '端点在 catalog 里，但我们还没写同步器 —— 这是我们的活，不是你的。授权之后可以试。',
      connectionsCount: ({ count }) => `${count} 种连接`,
      // ★ 这一家店连上了几样 ——
      //   读者来这里只有一个问题：**这家店还差哪几个**。
      //   以前要一行行数过去才知道。
      shopProgress: ({ done, total }) => `${done} / ${total} 已连`,
      // ★ 币种、时区、API 店铺名收在这里 ——
      //   它们各自都不短，而它们不换行，
      //   于是把店铺那一列撑到 718px，
      //   整张表比窗口宽一倍多。
      shopMetaMore: '币种 · 时区 · API 店铺名',
      // ★ 卖家账号分组（3PF）——
      //   同一个卖家账号下挂着好几个不同的店号，
      //   标题行里要把账号摆出来，读者才认得出这几家是同一个账号。
      accountGroupCount: ({ size }) => `同账号 ${size} 家`,
      accountGroupTitle: ({ group, size, names }) => `卖家账号：${group}\n这个账号下共 ${size} 家店：${names}\n`
        + '★ 重新授权时要在授权页把这个账号下的店全部勾上 —— '
        + '平台一次授权返回的令牌只覆盖被勾选的店，勾漏一家那家就没令牌。',
      editShop: '编辑',
      editShopTitle: '编辑这家店的档案',
      editShopSub: '改的是系统里记着的东西，不动平台上的店铺与授权。',
      editDisplayName: '显示名称',
      editBrandCode: '品牌代码',
      editBrandName: '品牌名称',
      editCountryCode: '国家/地区代码',
      editAccountGroup: '卖家账号分组',
      editAccountGroupHint: '3PF 场景：同一个卖家账号（同一套用户名密码）下的几家店填同一个值，'
        + '页面就会把它们归到一起。留空表示它不属于自己的账号分组。',
      editNote: '备注',
      editActive: '启用这家店',
      editSave: '保存',
      editCancel: '取消',
      editSaved: '已保存',
      editFailed: '保存失败',
      editRequired: '这一项不能为空',
      // ★ 增强编辑字段
      editCurrency: '币种',
      editSortOrder: '排序',
      editTimezone: '时区',
      editTimezoneHint: '留空 = 按国家自动推断时区；填了（如 Asia/Jakarta）就钉死为这个值。',
      editOperatorLabel: '运营标签（API 店铺名）',
      editImportSourceShopName: '导入源店铺名',
      editAnalyticsStartDate: '分析起始日期',
      editCurrencyHint: '三位字母代码，如 IDR / MYR / THB',
      // ★ 彻底删除店铺
      deleteShop: '删除',
      deleteTitle: '彻底删除店铺',
      deleteSub: '会永久删除这家店在本系统里的全部数据，不可撤销。',
      deleteWarning: '⚠️ 此操作不可逆：这家店的档案、授权令牌、以及所有历史数据都会从数据库永久清除。',
      deleteImpactTotal: ({ rows, tables }) => `将删除 ${tables} 张表、共 ${rows} 条记录：`,
      deleteImpactEmpty: '这家店在系统里没有查到关联数据（仅删除档案本身）。',
      deleteConfirmLabel: ({ name }) => `请输入店名「${name}」以确认删除：`,
      deleteConfirmPlaceholder: '输入店名',
      deleteConfirmBtn: '彻底删除',
      deleteCancel: '取消',
      deleteDeleting: '正在删除…',
      deleteDone: '已删除',
      deleteFailed: '删除失败',
      deleteNeedMatch: '店名不一致，无法删除',
      deleteBackupNote: ({ file }) => `删除前已备份：delete-backups/${file}`,
      // ★ 3PF 重新授权的提醒 ——
      //   平台一次授权返回的令牌**只覆盖被勾选的店**。
      //   同一个卖家账号下挂着好几家店时，
      //   在授权页只勾一家 —— 其它几家就变成「未授权」，
      //   而读者会以为是别的地方出了问题。
      //   所以点「重新授权」之前先说清该勾哪几个。
      reauthorizeGroupWarn: ({ group, size, names }) => `这家店属于卖家账号「${group}」，该账号下共 ${size} 家店：\n${names}\n\n`
        + '★ 点了之后会跳到平台的授权页 —— 请把这个账号下的店全部勾上再确认。\n'
        + '平台一次授权只返回被勾选的店的令牌，勾漏一家，那家就仍然是「未授权」。',
      colPlatform: '平台',
      boundShopsTitle: '已绑定的店铺',
      boundShopsSub: '系统里记着的每一家店：它在哪个国家哪个品牌、用什么币种和时区、数据是从 API 来的还是只能手工导入、授权有没有建起来。点一行，下面那张应用表就跳到这家店。',
      colShopId: '店铺号',
      colBrand: '品牌',
      colCurrency: '币种',
      colTimezone: '时区',
      colSource: '数据来源',
      colOauth: '授权',
      colApiShop: 'API 店铺',
      sourceApi: 'API + 手工导入',
      sourceManual: '只能手工导入',
      oauthYes: '已授权',
      oauthNo: '未授权',
      shopConnTitle: '店铺连接',
      shopConnSub: 'Brand Portal / ERP / 视频与直播按店铺单独授权。',
      appsTitle: '店铺应用连接',
      appsSub: '每个应用各自授权；默认只看还没连上的，可按品牌、店名或应用名搜索。',
      colCountry: '国家',
      colShop: '店铺',
      colApp: '应用名称',
      colScope: '说明',
      colState: '授权状态',
      colAction: '连接',
      pickShop: '选择店铺',
      connect: '连接',
      notConfigured: '未配置凭据',
      notAuthorized: '未授权',
      authorized: '已授权',
      // ★ 令牌在，但平台不认它了 —— 要重新授权，不是「已授权」。
      authorizationExpired: '授权已失效',
      refreshFailed: '自动续期失败，待重试',
      autoRenewNote: '访问令牌每 4 小时自动轮换，无需手动授权',
      reconnect: '重新授权',
      needToken: '需先在开放平台上线该应用',
    },
    en: {
      title: 'Platform connections',
      sub: 'Authorize the Shopee and TikTok Shop open platform APIs separately. The ledger and the tokens are recorded so that a failed sync can be traced.',
      checking: 'Checking…',
      ready: 'Connected',
      pending: 'Pending',
      off: 'Not configured',
      error: 'Error',
      connect: 'Connect shop',
      refresh: 'Refresh',
      marketingName: 'TikTok Marketing API',
      marketingScope: 'Advertiser auth · sign in with your TikTok for Business account for GMV Max / ad reports',
      marketingConnect: 'Connect ad account',
      accountName: 'TikTok Accounts API',
      accountScope: 'Own-account auth · sign in with your own TikTok account for videos / organic insights',
      accountConnect: 'Connect own account',
      marketingConnected: ({ count }) => `Connected · ${count} ad account${count === 1 ? '' : 's'}`,
      accountConnected: ({ count }) => `Connected · ${count} own account${count === 1 ? '' : 's'}`,
      needsReauth: 'Re-authorize',
      accessIncomplete: 'Connected · limited access',
      reauth: 'Authorize again',
      addAuth: 'Add authorization',
      tableScrollHint: 'Scroll sideways to see every column ⇄',
      tiktokConnectShop: 'Connect TikTok shop',
      accountLabel: 'Account',
      openIdLabel: 'open_id',
      scopesLabel: 'Scopes',
      authorizedAt: 'Authorized at',
      lastRefreshLabel: 'Last refresh',
      refreshTokenExpiresLabel: 'Refresh token until',
      tokenLongLived: 'Long-lived',
      accessTokenLabel: 'Access token',
      tokenAutoRenew: ({ date }) => `Access token auto-renews ${date}`,
      updatedAtLabel: ({ date }) => `Updated ${date}`,
      scopeGapTitle: 'Insight permissions missing',
      scopeGapBody: ({ scopes, missing }) => `This token only grants ${scopes} and lacks ${missing}, so followers, account insights and video-depth data cannot be read. Authorize again and tick every permission.`,
      scopeGapNone: 'No scopes recorded',
      copyId: 'Copy',
      copiedId: 'Copied',
      oauthRedirecting: 'Opening the TikTok authorization page…',
      oauthManualHint: 'If the authorization page does not open or shows “connection reset”, copy the link and open it in a browser that can reach TikTok:',
      oauthOpenLink: 'Open authorization page',
      oauthCopyLink: 'Copy authorization link',
      oauthStartFailed: 'Authorization entry is temporarily unavailable:',
      noAdvertisers: 'No ad account authorized yet — click “Connect ad account” to authorize once.',
      noAccounts: 'No own account authorized yet — click “Connect own account” to authorize once.',
      overviewShops: ({ count }) => `Shops ${count}`,
      overviewAdvertisers: ({ count }) => `Ad accounts ${count}`,
      overviewAccounts: ({ count }) => `Own accounts ${count}`,
      advertisers: 'Authorized ad accounts',
      advertiserStores: 'Store names',
      accounts: 'Authorized own accounts',
      configuredYes: 'Configured',
      credential: 'Credentials',
      shops: 'Authorized shops',
      token: 'Token',
      expires: 'Token expires',
      region: 'Region',
      sellerType: 'Seller type',
      cipher: 'Cipher',
      none: '(none)',
      notConfigured: 'The credentials for this platform have not been configured on the server.',
      credentialReady: 'Configured · 8 applications',
      shopeeNote: 'The ERP and Brand Portal on the Shopee side are authorized shop by shop, from the Connect button on each shop row in the table above; what is shown here is whether the side is available at all.',
      tiktokNote: "TikTok's auth_code is good for thirty minutes and can be used once; redeeming it establishes the shop and cipher ledger — the cipher is what the shop-level calls need.",
      empty: 'No shops',
      noMatch: 'Nothing matches this filter — clear the search or pick another filter.',
      tiktokShopsTitle: 'Connected TikTok shops',
      tiktokShopsSub: 'One authorization creates the “shop ID + cipher” ledger for a shop. Below is each shop\'s own status.',
      tiktokColShop: 'Shop',
      tiktokColSellerType: 'Seller type',
      tiktokColCipher: 'Cipher binding',
      tiktokColExpires: 'Access token',
      tiktokColState: 'Status',
      tiktokCipherBound: 'Cipher bound',
      tiktokCipherMissing: 'Cipher missing',
      tiktokAuthorized: 'Authorized',
      tiktokAuthorizationExpired: 'Token expired',
      tiktokNoShops: 'No TikTok shop connected yet — click “Connect TikTok shop” above to authorize once; the system creates the shop ledger automatically.',
      close: 'Close',
      platformName: 'Shopee',
      registerRedirect: 'Put the domain (above) into this app\'s redirect url domain box in the Shopee console — the path is not part of it',
      unreturnedTitle: 'The authorization did not finish — the browser never came back',
      unreturnedCount: 'Authorization attempts: {count}',
      unreturnedBody: 'Each time the browser ended somewhere else instead of at our callback. If it ended on the platform\'s own page, the "Redirect URL" registered for this application is not our address, so it had nowhere to send you. Register this in the application\'s "Redirect URL" box:',
      unreturnedNote: '(The full address goes here — not in the domain-only box above; the domain is the one shown further up.)',
      failedTitle: 'The authorization came back, but it was not accepted',
      failedBody: 'The browser did reach our callback — we did not take it. The step that failed: {code}. Click "Connect" once more.',
      callbackDomainTitle: 'Redirect domain — the same one for every application',
      callbackDomainNoteEn: 'Put the domain above into both the "Test Redirect URL Domain" and "Live Redirect URL Domain" boxes of this application in the Shopee console. The box takes the domain only — a path in it is refused with "Invalid redirect url domain".',
      neverAuthorizedNote: 'Each application\'s partner id is in the catalogue above — check that one against the App List in the console. '
        + '(The live ones are 204xxxx; the test ones, 124xxxx, do not work in production, and the partner key has to change with it.)',
      filterAll: 'All',
      filterPending: 'Not authorized yet',
      filterUsable: 'Fetches data',
      filterPlatformUnavailable: 'Not on the platform',
      filterNotIntegrated: 'Not integrated yet',
      verdictReady: 'All connected',
      verdictPending: ({ count }) => `${count} still pending`,
      verdictSummary: ({ shops, done, total }) => `${shops} shops · ${done} / ${total} connected`,
      verdictMissingTz: ({ count }) => `${count} shops without a timezone`,
      verdictAction: ({ count }) => `Show pending (${count})`,
      verdictAttention: ({ count }) => `${count} need attention`,
      verdictDetails: ({ count }) => `Show ${count} pending items`,
      alertExpired: ({ count }) => `${count} authorizations expired`,
      alertUnreturned: ({ count }) => `${count} never came back`,
      alertFailed: ({ count }) => `${count} callbacks failed`,
      alertMissingTz: ({ count }) => `${count} shops missing a timezone`,
      alertExpiredShort: 'authorization expired',
      alertUnreturnedShort: 'authorization never came back',
      alertFailedShort: 'callback failed',
      alertTzShort: 'missing timezone',
      alertMore: ({ count }) => `${count} more`,
      searchPlaceholder: 'Search shop / application / id',
      brandAll: 'All brands',
      advancedTitle: 'Advanced',
      advancedNote: 'Application catalogue · redirect domain · notes',
      refreshing: 'Refreshing…',
      refreshedAt: ({ time }) => `Refreshed at ${time}`,
      refreshFailed: 'Refresh failed; showing the last successful data',
      refreshPartial: 'Some statuses failed to refresh; showing the last successful data',
      refreshFailedNoData: 'Refresh failed; please try again shortly',
      shopGap: ({ count }) => `${count} missing`,
      groupsTitle: 'Where the data comes from',
      catalogueTitle: 'Application catalogue',
      catalogueCount: ({ count }) => `${count} applications`,
      catalogueNote: 'The console category and partner id of each application — use it to check the number against the App List.',
      catColApp: 'Application',
      catColScope: 'What it covers',
      catColCategory: 'Console category',
      catColPartner: 'partner id',
      catColAvailability: 'What it fetches',
      groupsUsable: 'Fetches data once authorised',
      groupsUsableNote: 'The endpoint is there and this category of application may use it. Worth authorising.',
      groupsPlatformUnavailable: 'Not on the platform',
      groupsPlatformUnavailableNote: 'There is no such endpoint, or this category of application has no permission for it — granting it changes nothing.',
      groupsNotIntegrated: 'Not integrated yet',
      groupsNotIntegratedNote: 'The endpoint is in the catalogue but we have not written the synchronisation for it — that is our work, not yours.',
      connectionsCount: ({ count }) => `${count} connections`,
      shopProgress: ({ done, total }) => `${done} / ${total} connected`,
      shopMetaMore: 'Currency · timezone · API shop name',
      accountGroupCount: ({ size }) => `${size} shops on this account`,
      accountGroupTitle: ({ group, size, names }) => `Seller account: ${group}\n${size} shops on this account: ${names}\n`
        + '★ When re-authorizing, tick every shop on this account — '
        + 'the token the platform returns only reaches the shops that were ticked.',
      editShop: 'Edit',
      editShopTitle: 'Edit this shop record',
      editShopSub: 'This changes what we keep on file. It does not touch the shop or its authorization.',
      editDisplayName: 'Display name',
      editBrandCode: 'Brand code',
      editBrandName: 'Brand name',
      editCountryCode: 'Country code',
      editAccountGroup: 'Seller account group',
      editAccountGroupHint: 'For 3PF shops: give every shop under the same seller account the same value '
        + 'and the page will group them together. Leave it empty if the shop is not part of a group.',
      editNote: 'Note',
      editActive: 'This shop is active',
      editSave: 'Save',
      editCancel: 'Cancel',
      editSaved: 'Saved',
      editFailed: 'Could not save',
      editRequired: 'This one cannot be empty',
      // Enhanced edit fields
      editCurrency: 'Currency',
      editSortOrder: 'Sort order',
      editTimezone: 'Timezone',
      editTimezoneHint: 'Leave empty to infer the timezone from the country; fill it in (e.g. Asia/Jakarta) to pin it.',
      editOperatorLabel: 'Operator label (API shop name)',
      editImportSourceShopName: 'Import source shop name',
      editAnalyticsStartDate: 'Analytics start date',
      editCurrencyHint: 'Three-letter code, e.g. IDR / MYR / THB',
      // Permanent shop deletion
      deleteShop: 'Delete',
      deleteTitle: 'Delete this shop permanently',
      deleteSub: 'Permanently removes every record of this shop in this system. This cannot be undone.',
      deleteWarning: '⚠️ This is irreversible: the shop profile, its authorization tokens and all historical data are permanently erased from the database.',
      deleteImpactTotal: ({ rows, tables }) => `This will delete ${rows} rows across ${tables} tables:`,
      deleteImpactEmpty: 'No related data was found for this shop (only the profile itself will be removed).',
      deleteConfirmLabel: ({ name }) => `Type the shop name "${name}" to confirm:`,
      deleteConfirmPlaceholder: 'Shop name',
      deleteConfirmBtn: 'Delete permanently',
      deleteCancel: 'Cancel',
      deleteDeleting: 'Deleting…',
      deleteDone: 'Deleted',
      deleteFailed: 'Could not delete',
      deleteNeedMatch: 'The name does not match',
      deleteBackupNote: ({ file }) => `Backed up before deletion: delete-backups/${file}`,
      reauthorizeGroupWarn: ({ group, size, names }) => `This shop is on the seller account "${group}", which has ${size} shops:\n${names}\n\n`
        + '★ You will be sent to the platform\'s authorization page — tick every shop on this account before confirming.\n'
        + 'The token the platform returns only reaches the shops that were ticked.',
      colPlatform: 'Platform',
      boundShopsTitle: 'Bound shops',
      boundShopsSub: 'Every shop on file: the country and brand, the currency and timezone, whether the figures come from the API or can only be imported, and whether it is authorized. Click a row and the table below jumps to that shop.',
      colShopId: 'Shop ID',
      colBrand: 'Brand',
      colCurrency: 'Currency',
      colTimezone: 'Timezone',
      colSource: 'Source',
      colOauth: 'Authorized',
      colApiShop: 'API shop',
      sourceApi: 'API + manual import',
      sourceManual: 'Manual import only',
      oauthYes: 'Authorized',
      oauthNo: 'Not authorized',
      shopConnTitle: 'Shop connections',
      shopConnSub: 'Brand Portal / ERP / the videos are authorized shop by shop.',
      appsTitle: 'Applications by shop',
      colCountry: 'Country',
      colShop: 'Shop',
      colApp: 'Application',
      colScope: 'What it covers',
      colState: 'Authorized',
      colAction: 'Connect',
      appsSub: 'Each application is a partner of its own and needs the shop authorized for it.',
      pickShop: 'Choose a shop',
      connect: 'Connect',
      notConfigured: 'Credentials not set',
      notAuthorized: 'Not authorized',
      authorized: 'Authorized',
      // ★ The token is there, but the platform no longer honours it —
      //   that needs another authorization, not a green dot.
      authorizationExpired: 'Authorization expired',
      refreshFailed: 'Automatic renewal failed; retry pending',
      autoRenewNote: 'Access tokens rotate every 4 hours automatically; no manual authorization needed',
      reconnect: 'Authorize again',
      needToken: 'The application must be live on the platform first',
    },
    pt: {
      title: "Conexões da plataforma",
      sub: "Autorize os aplicativos das APIs abertas da Shopee e do TikTok Shop; o status dos tokens e o registro de lojas ficam salvos juntos.",
      checking: "Verificando…",
      ready: "Conectado",
      pending: "Aguardando autorização",
      off: "Não configurado",
      error: "Erro",
      connect: "Conectar loja",
      refresh: "Atualizar status",
      marketingName: "TikTok Marketing API",
      marketingScope: "Autorização de anunciante · entre com uma conta TikTok for Business para obter GMV Max / relatórios de anúncios",
      marketingConnect: "Conectar conta de anúncios",
      accountName: "TikTok Accounts API",
      accountScope: "Autorização da própria conta · entre com sua conta TikTok para obter vídeos / insights de tráfego orgânico",
      accountConnect: "Conectar conta própria",
      marketingConnected: ({ count }) => `Conectado · ${count} conta(s) de anúncios`,
      accountConnected: ({ count }) => `Conectado · ${count} conta(s) própria(s)`,
      needsReauth: "Reautorizar",
      accessIncomplete: "Conectado · permissões incompletas",
      reauth: "Autorizar novamente",
      addAuth: "Adicionar autorização",
      tableScrollHint: "Deslize para os lados para ver todas as colunas ⇄",
      tiktokConnectShop: "Conectar loja TikTok",
      accountLabel: "Conta",
      openIdLabel: "open_id",
      scopesLabel: "Escopos",
      authorizedAt: "Autorizado em",
      lastRefreshLabel: "Última renovação",
      refreshTokenExpiresLabel: "Token de atualização até",
      tokenLongLived: "Longa duração",
      accessTokenLabel: "Token de acesso",
      tokenAutoRenew: ({ date }) => `Token de acesso renova automaticamente em ${date}`,
      updatedAtLabel: ({ date }) => `Atualizado em ${date}`,
      scopeGapTitle: "Faltam permissões de insights",
      scopeGapBody: ({ scopes, missing }) => `Este token concede apenas ${scopes} e falta ${missing}; seguidores, insights da conta e dados de vídeo não podem ser lidos. Autorize novamente e marque todas as permissões.`,
      scopeGapNone: "Nenhum escopo registrado",
      copyId: "Copiar",
      copiedId: "Copiado",
      oauthRedirecting: "Abrindo a página de autorização do TikTok…",
      oauthManualHint: "Se a página não abrir ou mostrar «conexão redefinida», copie o link e abra-o em um navegador com acesso ao TikTok:",
      oauthOpenLink: "Abrir página de autorização",
      oauthCopyLink: "Copiar link de autorização",
      oauthStartFailed: "A entrada de autorização está temporariamente indisponível:",
      noAdvertisers: "Nenhuma conta de anúncios autorizada ainda — clique em «Conectar conta de anúncios» para autorizar uma vez.",
      noAccounts: "Nenhuma conta própria autorizada ainda — clique em «Conectar conta própria» para autorizar uma vez.",
      overviewShops: ({ count }) => `Lojas ${count}`,
      overviewAdvertisers: ({ count }) => `Contas de anúncios ${count}`,
      overviewAccounts: ({ count }) => `Contas próprias ${count}`,
      advertisers: "Contas de anúncios autorizadas",
      advertiserStores: "Nomes das lojas",
      accounts: "Contas próprias autorizadas",
      configuredYes: "Configurado",
      credential: "Credenciais do aplicativo",
      shops: "Lojas autorizadas",
      token: "Status do token",
      expires: "Expiração do token",
      region: "Grupo de região",
      sellerType: "Tipo de vendedor",
      cipher: "Vínculo de cipher",
      none: "(nenhum)",
      notConfigured: "Credenciais não configuradas",
      credentialReady: "Configurado · 8 aplicativos",
      shopeeNote: "Acima aparece a disponibilidade geral; o ERP e o Brand Portal precisam ser autorizados loja a loja pelo botão «Conectar» de cada loja na tabela acima.",
      tiktokNote: "O auth_code do TikTok vale por 30 minutos e só pode ser usado uma vez; ao trocá-lo, cria-se automaticamente o registro «ID da loja + cipher» — o cipher é obrigatório para chamar as APIs da loja.",
      empty: "Nenhuma loja",
      noMatch: "Nenhuma conexão corresponde ao filtro — tente outro filtro ou limpe a busca.",
      tiktokShopsTitle: "Lojas TikTok conectadas",
      tiktokShopsSub: "Uma autorização cria o registro «ID da loja + cipher» de uma loja. Abaixo aparece o status de cada loja.",
      tiktokColShop: "Loja",
      tiktokColSellerType: "Tipo de vendedor",
      tiktokColCipher: "Vínculo de cipher",
      tiktokColExpires: "Token de acesso",
      tiktokColState: "Status",
      tiktokCipherBound: "Vinculado",
      tiktokCipherMissing: "Não vinculado",
      tiktokAuthorized: "Autorizado",
      tiktokAuthorizationExpired: "Token inválido",
      tiktokNoShops: "Nenhuma loja TikTok conectada ainda — clique em «Conectar loja» acima para fazer uma autorização; o sistema criará o registro da loja automaticamente.",
      close: "Fechar",
      platformName: "Shopee",
      registerRedirect: "Registre no campo de domínio de retorno deste aplicativo no console aberto da Shopee (o domínio está acima; não inclua o caminho)",
      unreturnedTitle: "A autorização não foi concluída — o navegador não retornou ao sistema",
      unreturnedCount: "Tentativas de autorização: ${count}",
      unreturnedBody: "Todas as vezes o navegador parou em outro lugar, sem voltar ao nosso endereço de retorno. Se ele parou na página da plataforma aberta, o «Redirect URL» registrado desse aplicativo no console não é o nosso endereço, então não há para onde voltar. Registre o «Redirect URL» deste aplicativo como:",
      unreturnedNote: "(Aqui vai o endereço completo, não é o campo acima que só aceita o domínio; o domínio é o que aparece em «Domínio de retorno» acima.)",
      failedTitle: "A autorização voltou, mas não foi recebida",
      failedBody: "O navegador voltou ao nosso endereço de retorno, mas algo falhou do nosso lado — etapa com falha: {code}. Clique em «Conectar» para tentar novamente.",
      callbackDomainTitle: "Domínio de retorno — o mesmo para cada aplicativo",
      callbackDomainNote: "Preencha o domínio acima nos dois campos «Test Redirect URL Domain» e «Live Redirect URL Domain» deste aplicativo no console aberto da Shopee. O campo aceita apenas o domínio, sem caminho — se incluir um caminho, a plataforma responde «Invalid redirect url domain».",
      callbackDomainNoteEn: "Preencha o domínio acima nos dois campos «Test Redirect URL Domain» e «Live Redirect URL Domain» deste aplicativo no console Shopee. O campo aceita apenas o domínio — um caminho é recusado com «Invalid redirect url domain».",
      neverAuthorizedNote: "O partner id de cada aplicativo está no «Catálogo de aplicativos» acima — use-o para conferir o número na App List do console. (O número oficial é 204xxxx; o de teste 124xxxx não funciona no ambiente oficial, e a partner key também precisa ser trocada.)",
      filterAll: "Todos",
      filterPending: "Só não autorizados",
      filterUsable: "Conseguem obter dados",
      filterPlatformUnavailable: "Indisponível na plataforma",
      filterNotIntegrated: "Ainda não integramos",
      verdictReady: "Todos conectados",
      verdictPending: ({ count }) => `${count} aguardando`,
      verdictSummary: ({ shops, done, total }) => `${shops} lojas · ${done} / ${total} conectadas`,
      verdictMissingTz: ({ count }) => `${count} lojas sem fuso horário`,
      verdictAction: ({ count }) => `Ver pendentes (${count})`,
      verdictAttention: ({ count }) => `${count} precisam de atenção`,
      verdictDetails: ({ count }) => `Mostrar ${count} detalhes pendentes`,
      alertExpired: ({ count }) => `${count} autorizações expiradas`,
      alertUnreturned: ({ count }) => `${count} autorizações sem retorno`,
      alertFailed: ({ count }) => `${count} retornos com falha`,
      alertMissingTz: ({ count }) => `${count} lojas sem fuso horário`,
      alertExpiredShort: "autorização expirada",
      alertUnreturnedShort: "autorização sem retorno",
      alertFailedShort: "falha no retorno",
      alertTzShort: "sem fuso horário",
      alertMore: ({ count }) => `mais ${count}`,
      searchPlaceholder: "Buscar loja / aplicativo / ID da loja",
      brandAll: "Todas as marcas",
      advancedTitle: "Informações avançadas",
      advancedNote: "Catálogo de aplicativos · domínio de retorno · observações (normalmente não é preciso ver)",
      refreshing: "Atualizando…",
      refreshedAt: ({ time }) => `Atualizado às ${time}`,
      shopGap: ({ count }) => `faltam ${count}`,
      groupsTitle: "De onde vêm os dados destes aplicativos",
      catalogueTitle: "Catálogo de aplicativos",
      catalogueCount: ({ count }) => `${count} aplicativos`,
      catalogueNote: "A categoria no console e o partner id de cada aplicativo — use aqui para conferir o número na App List do console.",
      catColApp: "Aplicativo",
      catColScope: "O que cobre",
      catColCategory: "Categoria no console",
      catColPartner: "partner id",
      catColAvailability: "O que obtém após autorizar",
      groupsUsable: "Obtém dados após autorizar",
      groupsUsableNote: "O endpoint existe e esta categoria de aplicativo tem permissão para ele. Vale a pena autorizar.",
      groupsPlatformUnavailable: "Não disponível na plataforma",
      groupsPlatformUnavailableNote: "O endpoint não existe, ou esta categoria de aplicativo não tem permissão para ele — marcar a permissão não adianta e não é preciso autorizar.",
      groupsNotIntegrated: "Ainda não integramos",
      groupsNotIntegratedNote: "O endpoint está no catálogo, mas ainda não escrevemos o sincronizador — isso é trabalho nosso, não seu. Dá para testar após autorizar.",
      connectionsCount: ({ count }) => `${count} tipos de conexão`,
      shopProgress: ({ done, total }) => `${done} / ${total} conectadas`,
      shopMetaMore: "Moeda · fuso horário · nome da loja na API",
      accountGroupCount: ({ size }) => `${size} lojas na mesma conta`,
      accountGroupTitle: ({ group, size, names }) => `Conta de vendedor: ${group}\nTotal de ${size} lojas nesta conta: ${names}\n★ Ao reautorizar, marque todas as lojas desta conta na página de autorização — o token retornado pela plataforma cobre apenas as lojas marcadas.`,
      editShop: "Editar",
      editShopTitle: "Editar o cadastro desta loja",
      editShopSub: "Altera o que o sistema tem registrado, sem mexer na loja nem na autorização na plataforma.",
      editDisplayName: "Nome de exibição",
      editBrandCode: "Código da marca",
      editBrandName: "Nome da marca",
      editCountryCode: "Código do país/região",
      editAccountGroup: "Grupo da conta de vendedor",
      editAccountGroupHint: "Cenário 3PF: lojas do mesmo vendedor (mesmo usuário e senha) recebem o mesmo valor e são agrupadas na página. Deixe em branco para não pertencer a nenhum grupo de conta.",
      editNote: "Observação",
      editActive: "Ativar esta loja",
      editSave: "Salvar",
      editCancel: "Cancelar",
      editSaved: "Salvo",
      editFailed: "Falha ao salvar",
      editRequired: "Este campo não pode ficar vazio",
      editCurrency: "Moeda",
      editSortOrder: "Ordem",
      editTimezone: "Fuso horário",
      editTimezoneHint: "Vazio = fuso inferido automaticamente pelo país; preenchido (ex.: Asia/Jakarta) = fixado neste valor.",
      editOperatorLabel: "Etiqueta do operador (nome da loja na API)",
      editImportSourceShopName: "Nome da loja de origem da importação",
      editAnalyticsStartDate: "Data de início da análise",
      editCurrencyHint: "Código de três letras, ex.: IDR / MYR / THB",
      deleteShop: "Excluir",
      deleteTitle: "Excluir a loja permanentemente",
      deleteSub: "Exclui permanentemente todos os dados desta loja neste sistema, sem possibilidade de desfazer.",
      deleteWarning: "⚠️ Operação irreversível: o cadastro da loja, os tokens de autorização e todo o histórico serão apagados permanentemente do banco de dados.",
      deleteImpactTotal: ({ rows, tables }) => `Serão excluídas ${tables} tabelas, com ${rows} registros no total:`,
      deleteImpactEmpty: "Nenhum dado relacionado encontrado para esta loja (apenas o cadastro será removido).",
      deleteConfirmLabel: ({ name }) => `Digite o nome da loja «${name}» para confirmar a exclusão:`,
      deleteConfirmPlaceholder: "Digite o nome da loja",
      deleteConfirmBtn: "Excluir permanentemente",
      deleteCancel: "Cancelar",
      deleteDeleting: "Excluindo…",
      deleteDone: "Excluída",
      deleteFailed: "Falha ao excluir",
      deleteNeedMatch: "O nome não confere; não é possível excluir",
      deleteBackupNote: ({ file }) => `Backup feito antes da exclusão: delete-backups/${file}`,
      reauthorizeGroupWarn: ({ group, size, names }) => `Esta loja pertence à conta de vendedor «${group}», que tem ${size} lojas:\n${names}\n\n★ Ao clicar, você será levado à página de autorização da plataforma — marque todas as lojas desta conta antes de confirmar.\nO token retornado pela plataforma cobre apenas as lojas marcadas; se faltar uma, ela continuará «Não autorizada».`,
      colPlatform: "Plataforma",
      boundShopsTitle: "Lojas vinculadas",
      boundShopsSub: "Cada loja registrada no sistema: em que país e marca está, qual moeda e fuso horário usa, se os dados vêm da API ou só podem ser importados manualmente, e se a autorização foi criada. Clique em uma linha para a tabela de aplicativos abaixo ir para aquela loja.",
      colShopId: "ID da loja",
      colBrand: "Marca",
      colCurrency: "Moeda",
      colTimezone: "Fuso horário",
      colSource: "Origem dos dados",
      colOauth: "Autorização",
      colApiShop: "Loja na API",
      sourceApi: "API + importação manual",
      sourceManual: "Somente importação manual",
      oauthYes: "Autorizada",
      oauthNo: "Não autorizada",
      shopConnTitle: "Conexões da loja",
      shopConnSub: "Brand Portal / ERP / Vídeos e lives são autorizados loja a loja.",
      appsTitle: "Conexões de aplicativos por loja",
      appsSub: "Cada aplicativo é autorizado separadamente; por padrão só aparecem os ainda não conectados, com busca por marca, nome da loja ou nome do aplicativo.",
      colCountry: "País",
      colShop: "Loja",
      colApp: "Nome do aplicativo",
      colScope: "Descrição",
      colState: "Status da autorização",
      colAction: "Conectar",
      pickShop: "Selecionar loja",
      notAuthorized: "Não autorizada",
      authorized: "Autorizada",
      authorizationExpired: "Autorização expirada",
      reconnect: "Autorizar novamente",
      needToken: "O aplicativo precisa estar publicado na plataforma primeiro",
    },
    es: {
      title: "Conexiones de la plataforma",
      sub: "Autoriza las aplicaciones de las API abiertas de Shopee y TikTok Shop; el estado de los tokens y el registro de tiendas se guardan juntos.",
      checking: "Comprobando…",
      ready: "Conectado",
      pending: "Pendiente de autorización",
      off: "No configurado",
      error: "Error",
      connect: "Conectar tienda",
      refresh: "Actualizar estado",
      marketingName: "TikTok Marketing API",
      marketingScope: "Autorización de anunciante · inicia sesión con una cuenta TikTok for Business para obtener GMV Max / informes de anuncios",
      marketingConnect: "Conectar cuenta de anuncios",
      accountName: "TikTok Accounts API",
      accountScope: "Autorización de cuenta propia · inicia sesión con tu cuenta TikTok para obtener vídeos / datos de tráfico orgánico",
      accountConnect: "Conectar cuenta propia",
      marketingConnected: ({ count }) => `Conectado · ${count} cuenta(s) publicitaria(s)`,
      accountConnected: ({ count }) => `Conectado · ${count} cuenta(s) propia(s)`,
      needsReauth: "Reautorizar",
      accessIncomplete: "Conectado · permisos incompletos",
      reauth: "Autorizar de nuevo",
      addAuth: "Agregar autorización",
      tableScrollHint: "Desliza hacia los lados para ver todas las columnas ⇄",
      tiktokConnectShop: "Conectar tienda TikTok",
      accountLabel: "Cuenta",
      openIdLabel: "open_id",
      scopesLabel: "Alcances",
      authorizedAt: "Autorizado el",
      lastRefreshLabel: "Última renovación",
      refreshTokenExpiresLabel: "Token de refresco hasta",
      tokenLongLived: "Larga duración",
      accessTokenLabel: "Token de acceso",
      tokenAutoRenew: ({ date }) => `El token de acceso se renueva automáticamente el ${date}`,
      updatedAtLabel: ({ date }) => `Actualizado el ${date}`,
      scopeGapTitle: "Faltan permisos de insights",
      scopeGapBody: ({ scopes, missing }) => `Este token solo concede ${scopes} y falta ${missing}; no se pueden leer seguidores, insights de cuenta ni datos de vídeo. Vuelve a autorizar y marca todos los permisos.`,
      scopeGapNone: "Sin alcances registrados",
      copyId: "Copiar",
      copiedId: "Copiado",
      oauthRedirecting: "Abriendo la página de autorización de TikTok…",
      oauthManualHint: "Si la página no abre o muestra «conexión restablecida», copia el enlace y ábrelo en un navegador con acceso a TikTok:",
      oauthOpenLink: "Abrir página de autorización",
      oauthCopyLink: "Copiar enlace de autorización",
      oauthStartFailed: "El acceso de autorización no está disponible temporalmente:",
      noAdvertisers: "Aún no hay ninguna cuenta publicitaria autorizada: pulsa «Conectar cuenta publicitaria» para autorizar una vez.",
      noAccounts: "Aún no hay ninguna cuenta propia autorizada: pulsa «Conectar cuenta propia» para autorizar una vez.",
      overviewShops: ({ count }) => `Tiendas ${count}`,
      overviewAdvertisers: ({ count }) => `Cuentas publicitarias ${count}`,
      overviewAccounts: ({ count }) => `Cuentas propias ${count}`,
      advertisers: "Cuentas de anuncios autorizadas",
      advertiserStores: "Nombres de tiendas",
      accounts: "Cuentas propias autorizadas",
      configuredYes: "Configurado",
      credential: "Credenciales de la aplicación",
      shops: "Tiendas autorizadas",
      token: "Estado del token",
      expires: "Caducidad del token",
      region: "Grupo de región",
      sellerType: "Tipo de vendedor",
      cipher: "Vinculación de cipher",
      none: "(ninguno)",
      notConfigured: "Credenciales no configuradas",
      credentialReady: "Configurado · 8 aplicaciones",
      shopeeNote: "Arriba se muestra la disponibilidad general; el ERP y Brand Portal deben autorizarse tienda a tienda desde el botón «Conectar» de cada tienda en la tabla superior.",
      tiktokNote: "El auth_code de TikTok vale 30 minutos y solo puede usarse una vez; al canjearlo se crea automáticamente el registro «ID de tienda + cipher» — el cipher es obligatorio para llamar a las API de la tienda.",
      empty: "Sin tiendas",
      noMatch: "Ninguna conexión coincide con el filtro: prueba otro filtro o borra la búsqueda.",
      tiktokShopsTitle: "Tiendas TikTok conectadas",
      tiktokShopsSub: "Una autorización crea el registro «ID de tienda + cipher» de una tienda. Abajo se muestra el estado de cada tienda.",
      tiktokColShop: "Tienda",
      tiktokColSellerType: "Tipo de vendedor",
      tiktokColCipher: "Vinculación de cipher",
      tiktokColExpires: "Token de acceso",
      tiktokColState: "Estado",
      tiktokCipherBound: "Vinculado",
      tiktokCipherMissing: "No vinculado",
      tiktokAuthorized: "Autorizado",
      tiktokAuthorizationExpired: "Token no válido",
      tiktokNoShops: "Aún no hay tiendas TikTok conectadas: haz clic en «Conectar tienda» arriba para realizar una autorización; el sistema creará el registro de la tienda automáticamente.",
      close: "Cerrar",
      platformName: "Shopee",
      registerRedirect: "Regístralo en el campo de dominio de retorno de esta aplicación en la consola abierta de Shopee (el dominio está arriba; no incluyas la ruta)",
      unreturnedTitle: "La autorización no se completó: el navegador no volvió al sistema",
      unreturnedCount: "Intentos de autorización: ${count}",
      unreturnedBody: "Cada vez el navegador terminó en otro lugar en lugar de volver a nuestra URL de retorno. Si terminó en la página de la plataforma abierta, el «Redirect URL» registrado para esta aplicación en la consola no es nuestra dirección, así que no hay a dónde volver. Registra el «Redirect URL» de esta aplicación como:",
      unreturnedNote: "(Aquí va la dirección completa, no el campo de arriba que solo acepta el dominio; el dominio es el que aparece en «Dominio de retorno» arriba.)",
      failedTitle: "La autorización volvió, pero no se recibió",
      failedBody: "El navegador volvió a nuestra URL de retorno, pero algo falló de nuestro lado: etapa fallida: {code}. Haz clic en «Conectar» para intentarlo de nuevo.",
      callbackDomainTitle: "Dominio de retorno — el mismo para cada aplicación",
      callbackDomainNote: "Rellena el dominio de arriba en los dos campos «Test Redirect URL Domain» y «Live Redirect URL Domain» de esta aplicación en la consola abierta de Shopee. El campo solo acepta el dominio, sin ruta: si incluyes una ruta, la plataforma responde «Invalid redirect url domain».",
      callbackDomainNoteEn: "Rellena el dominio de arriba en los dos campos «Test Redirect URL Domain» y «Live Redirect URL Domain» de esta aplicación en la consola de Shopee. El campo solo acepta el dominio: una ruta se rechaza con «Invalid redirect url domain».",
      neverAuthorizedNote: "El partner id de cada aplicación está en el «Catálogo de aplicaciones» de arriba: úsalo para comprobar el número en la App List de la consola. (El número oficial es 204xxxx; el de prueba 124xxxx no funciona en el entorno oficial, y la partner key también debe cambiarse.)",
      filterAll: "Todos",
      filterPending: "Solo no autorizados",
      filterUsable: "Obtienen datos",
      filterPlatformUnavailable: "No disponible en la plataforma",
      filterNotIntegrated: "Aún no integrado",
      verdictReady: "Todos conectados",
      verdictPending: ({ count }) => `${count} pendientes`,
      verdictSummary: ({ shops, done, total }) => `${shops} tiendas · ${done} / ${total} conectadas`,
      verdictMissingTz: ({ count }) => `${count} tiendas sin zona horaria`,
      verdictAction: ({ count }) => `Ver pendientes (${count})`,
      verdictAttention: ({ count }) => `${count} requieren atención`,
      verdictDetails: ({ count }) => `Mostrar ${count} detalles pendientes`,
      alertExpired: ({ count }) => `${count} autorizaciones caducadas`,
      alertUnreturned: ({ count }) => `${count} autorizaciones sin retorno`,
      alertFailed: ({ count }) => `${count} retornos con error`,
      alertMissingTz: ({ count }) => `${count} tiendas sin zona horaria`,
      alertExpiredShort: "autorización caducada",
      alertUnreturnedShort: "autorización sin retorno",
      alertFailedShort: "fallo en el retorno",
      alertTzShort: "sin zona horaria",
      alertMore: ({ count }) => `${count} más`,
      searchPlaceholder: "Buscar tienda / aplicación / ID de tienda",
      brandAll: "Todas las marcas",
      advancedTitle: "Información avanzada",
      advancedNote: "Catálogo de aplicaciones · dominio de retorno · notas (normalmente no hace falta ver)",
      refreshing: "Actualizando…",
      refreshedAt: ({ time }) => `Actualizado a las ${time}`,
      shopGap: ({ count }) => `faltan ${count}`,
      groupsTitle: "De dónde vienen los datos de estas aplicaciones",
      catalogueTitle: "Catálogo de aplicaciones",
      catalogueCount: ({ count }) => `${count} aplicaciones`,
      catalogueNote: "La categoría en la consola y el partner id de cada aplicación: úsalo aquí para comprobar el número en la App List de la consola.",
      catColApp: "Aplicación",
      catColScope: "Qué cubre",
      catColCategory: "Categoría en la consola",
      catColPartner: "partner id",
      catColAvailability: "Qué obtiene tras autorizar",
      groupsUsable: "Obtiene datos tras autorizar",
      groupsUsableNote: "El endpoint existe y esta categoría de aplicación tiene permiso para él. Merece la pena autorizar.",
      groupsPlatformUnavailable: "No disponible en la plataforma",
      groupsPlatformUnavailableNote: "El endpoint no existe, o esta categoría de aplicación no tiene permiso para él: marcar el permiso no sirve y no hace falta autorizar.",
      groupsNotIntegrated: "Aún no integrado",
      groupsNotIntegratedNote: "El endpoint está en el catálogo, pero aún no hemos escrito el sincronizador: es trabajo nuestro, no tuyo. Se puede probar tras autorizar.",
      connectionsCount: ({ count }) => `${count} tipos de conexión`,
      shopProgress: ({ done, total }) => `${done} / ${total} conectadas`,
      shopMetaMore: "Moneda · zona horaria · nombre de la tienda en la API",
      accountGroupCount: ({ size }) => `${size} tiendas en la misma cuenta`,
      accountGroupTitle: ({ group, size, names }) => `Cuenta de vendedor: ${group}\nTotal de ${size} tiendas en esta cuenta: ${names}\n★ Al volver a autorizar, marca todas las tiendas de esta cuenta en la página de autorización: el token que devuelve la plataforma solo cubre las tiendas marcadas.`,
      editShop: "Editar",
      editShopTitle: "Editar el registro de esta tienda",
      editShopSub: "Cambia lo que el sistema tiene registrado, sin tocar la tienda ni la autorización en la plataforma.",
      editDisplayName: "Nombre visible",
      editBrandCode: "Código de marca",
      editBrandName: "Nombre de la marca",
      editCountryCode: "Código de país/región",
      editAccountGroup: "Grupo de cuenta de vendedor",
      editAccountGroupHint: "Escenario 3PF: las tiendas del mismo vendedor (mismo usuario y contraseña) usan el mismo valor y se agrupan en la página. Déjalo en blanco si no pertenece a ningún grupo de cuenta.",
      editNote: "Nota",
      editActive: "Activar esta tienda",
      editSave: "Guardar",
      editCancel: "Cancelar",
      editSaved: "Guardado",
      editFailed: "No se pudo guardar",
      editRequired: "Este campo no puede estar vacío",
      editCurrency: "Moneda",
      editSortOrder: "Orden",
      editTimezone: "Zona horaria",
      editTimezoneHint: "Vacío = zona horaria inferida automáticamente por el país; relleno (p. ej. Asia/Jakarta) = fijada en este valor.",
      editOperatorLabel: "Etiqueta del operador (nombre de la tienda en la API)",
      editImportSourceShopName: "Nombre de la tienda de origen de la importación",
      editAnalyticsStartDate: "Fecha de inicio del análisis",
      editCurrencyHint: "Código de tres letras, p. ej. IDR / MYR / THB",
      deleteShop: "Eliminar",
      deleteTitle: "Eliminar la tienda permanentemente",
      deleteSub: "Elimina permanentemente todos los datos de esta tienda en este sistema; no se puede deshacer.",
      deleteWarning: "⚠️ Operación irreversible: el registro de la tienda, los tokens de autorización y todo el historial se borrarán permanentemente de la base de datos.",
      deleteImpactTotal: ({ rows, tables }) => `Se eliminarán ${tables} tablas, con ${rows} registros en total:`,
      deleteImpactEmpty: "No se encontraron datos relacionados para esta tienda (solo se eliminará el registro).",
      deleteConfirmLabel: ({ name }) => `Escribe el nombre de la tienda «${name}» para confirmar la eliminación:`,
      deleteConfirmPlaceholder: "Escribe el nombre de la tienda",
      deleteConfirmBtn: "Eliminar permanentemente",
      deleteCancel: "Cancelar",
      deleteDeleting: "Eliminando…",
      deleteDone: "Eliminada",
      deleteFailed: "No se pudo eliminar",
      deleteNeedMatch: "El nombre no coincide; no se puede eliminar",
      deleteBackupNote: ({ file }) => `Copia de seguridad creada antes de eliminar: delete-backups/${file}`,
      reauthorizeGroupWarn: ({ group, size, names }) => `Esta tienda pertenece a la cuenta de vendedor «${group}», que tiene ${size} tiendas:\n${names}\n\n★ Al hacer clic serás llevado a la página de autorización de la plataforma: marca todas las tiendas de esta cuenta antes de confirmar.\nEl token que devuelve la plataforma solo cubre las tiendas marcadas; si falta una, seguirá «No autorizada».`,
      colPlatform: "Plataforma",
      boundShopsTitle: "Tiendas vinculadas",
      boundShopsSub: "Cada tienda registrada en el sistema: en qué país y marca está, qué moneda y zona horaria usa, si los datos vienen de la API o solo pueden importarse manualmente, y si la autorización se creó. Haz clic en una fila para que la tabla de aplicaciones de abajo vaya a esa tienda.",
      colShopId: "ID de tienda",
      colBrand: "Marca",
      colCurrency: "Moneda",
      colTimezone: "Zona horaria",
      colSource: "Origen de datos",
      colOauth: "Autorización",
      colApiShop: "Tienda en la API",
      sourceApi: "API + importación manual",
      sourceManual: "Solo importación manual",
      oauthYes: "Autorizada",
      oauthNo: "No autorizada",
      shopConnTitle: "Conexiones de tienda",
      shopConnSub: "Brand Portal / ERP / Vídeos y directos se autorizan tienda a tienda.",
      appsTitle: "Conexiones de aplicaciones por tienda",
      appsSub: "Cada aplicación se autoriza por separado; por defecto solo se muestran las aún no conectadas, con búsqueda por marca, nombre de tienda o nombre de aplicación.",
      colCountry: "País",
      colShop: "Tienda",
      colApp: "Nombre de la aplicación",
      colScope: "Descripción",
      colState: "Estado de autorización",
      colAction: "Conectar",
      pickShop: "Seleccionar tienda",
      notAuthorized: "No autorizada",
      authorized: "Autorizada",
      authorizationExpired: "Autorización caducada",
      reconnect: "Autorizar de nuevo",
      needToken: "La aplicación debe estar publicada en la plataforma primero",
    },
    ja: {
      title: "プラットフォーム接続",
      sub: "Shopee／TikTok Shopオープンプラットフォームアプリを認証。トークン状態と店舗台帳を併せて記録します。",
      checking: "確認中…",
      ready: "接続済み",
      pending: "認証待ち",
      off: "未設定",
      error: "異常",
      connect: "接続",
      refresh: "状態を更新",
      marketingName: "TikTok Marketing API",
      marketingScope: "広告主認証 · TikTok for Businessアカウントでログインし、GMV Max／広告レポートを取得",
      marketingConnect: "広告アカウントを接続",
      accountName: "TikTok Accounts API",
      accountScope: "自社アカウント認証 · 自分のTikTokアカウントでログインし、作品／自然トラフィックのインサイトを取得",
      accountConnect: "自社アカウントを接続",
      needsReauth: "再認証が必要",
      accessIncomplete: "接続済み · 権限不完全",
      reauth: "再認証",
      addAuth: "新規認可",
      tableScrollHint: "列が多い場合は左右にスクロールしてすべての列を表示できます ⇄",
      tiktokConnectShop: "TikTok店舗を接続",
      accountLabel: "アカウント",
      openIdLabel: "open_id",
      scopesLabel: "認証範囲",
      authorizedAt: "認証時間",
      lastRefreshLabel: "直近更新",
      refreshTokenExpiresLabel: "トークン更新まで",
      tokenLongLived: "長期有効",
      accessTokenLabel: "アクセストークン",
      scopeGapTitle: "インサイト権限不足",
      scopeGapNone: "認証範囲未記録",
      copyId: "コピー",
      copiedId: "コピー済み",
      oauthRedirecting: "TikTok 認可ページを開いています…",
      oauthManualHint: "認可ページが開けない、または「接続がリセットされました」と表示される場合は、リンクをコピーして TikTok にアクセスできるブラウザで開いてください: ",
      oauthOpenLink: "認可ページを開く",
      oauthCopyLink: "認可リンクをコピー",
      oauthStartFailed: "認可入口は一時的に利用できません: ",
      noAdvertisers: "まだ広告アカウントを認証していません——「広告アカウントを接続」をクリックして認証してください。",
      noAccounts: "まだ自社アカウントを認証していません——「自社アカウントを接続」をクリックして認証してください。",
      advertisers: "広告アカウント認証済み",
      advertiserStores: "店舗名",
      accounts: "自社アカウント認証済み",
      configuredYes: "設定済み",
      credential: "アプリ資格情報",
      shops: "認証済み店舗",
      token: "トークン状態",
      expires: "トークン期限",
      region: "地域グループ",
      sellerType: "セラータイプ",
      cipher: "cipherバインド",
      none: "（なし）",
      notConfigured: "資格情報未設定",
      credentialReady: "設定済み · 8アプリ",
      shopeeNote: "上に表示されているのは全体的な可用性です；ERP と Brand Portal は店舗ごとに個別認可が必要で、メインテーブルの該当店舗の「接続」ボタンから行います。",
      tiktokNote: "TikTokのauth_codeは30分以内有効かつ1回のみ使用可能。交換後は自動的に「店舗ID + cipher」台帳を作成——cipherは店舗レベルインターフェース呼び出しに必要な資格情報です。",
      empty: "店舗なし",
      noMatch: "条件に一致する接続はありません——フィルターを変更するか、検索をクリアしてください。",
      tiktokShopsTitle: "接続済みのTikTok店舗",
      tiktokShopsSub: "一度の認証で1店舗の「店舗ID + cipher」台帳を作成します。下に各店舗の状態が表示されます。",
      tiktokColShop: "店舗",
      tiktokColSellerType: "セラータイプ",
      tiktokColCipher: "cipherバインド",
      tiktokColExpires: "アクセストークン",
      tiktokColState: "状態",
      tiktokCipherBound: "バインド済み",
      tiktokCipherMissing: "未バインド",
      tiktokAuthorized: "認証済み",
      tiktokAuthorizationExpired: "トークン失効",
      tiktokNoShops: "まだどのTikTok店舗にも接続していません——上の「店舗を接続」をクリックして認証すると、システムがこの店舗の台帳を自動的に作成します。",
      close: "閉じる",
      platformName: "Shopee",
      registerRedirect: "Shopeeオープンプラットフォームのこのアプリのコールバックドメイン欄に登録する必要があります（ドメインは上を参照、パスは不要）",
      unreturnedTitle: "認証が完了していません——ブラウザが本システムに戻りませんでした",
      unreturnedCount: "認証試行回数：{count}",
      unreturnedBody: "ブラウザは毎回別の場所に止まり、当社のコールバックアドレスに戻りませんでした。オープンプラットフォームのページに止まった場合は、そのアプリのバックエンドに登録された「Redirect URL」が当社のアドレスではないため、戻る先がありません。このアプリの「Redirect URL」を以下に登録してください：",
      unreturnedNote: "（ここには完全なアドレスを入力します。上にあるドメインのみのボックスではありません。ドメインは上の「コールバックドメイン」にあります。）",
      failedTitle: "認証は戻ってきましたが、受け取れませんでした",
      failedBody: "ブラウザは当社のコールバックアドレスに戻りましたが、当社側で受け取れませんでした——失敗リンク：{code}。「接続」をクリックしてもう一度実行してください。",
      callbackDomainTitle: "コールバックドメイン——各アプリともこれです",
      callbackDomainNote: "Shopeeオープンプラットフォームのこのアプリの「Test Redirect URL Domain」と「Live Redirect URL Domain」の両方の欄に、上のドメインを入力してください。欄にはドメインのみで、パスは入力しません——パス付きで入力すると、プラットフォームは「Invalid redirect url domain」と答えます。",
      callbackDomainNoteEn: "Put the domain above into both the \"Test Redirect URL Domain\" and \"Live Redirect URL Domain\" boxes of this application in the Shopee console. The box takes the domain only — a path in it is refused with \"Invalid redirect url domain\".",
      neverAuthorizedNote: "各アプリの partner id はバックエンドの「アプリディレクトリ」に記載されています——バックエンドの App List でこの番号を照合してください。（正式番号は204xxxx。テスト番号124xxxxは本番環境で使用できず、partner key も合わせて変更する必要があります。）",
      filterAll: "すべて",
      filterPending: "未認証のみ表示",
      filterUsable: "データ取得可能",
      filterPlatformUnavailable: "プラットフォームで取得不可",
      filterNotIntegrated: "当社はまだ接続していません",
      verdictReady: "すべて接続済み",
      alertExpiredShort: "認証が失効しました",
      alertUnreturnedShort: "認証がリダイレクトされませんでした",
      alertFailedShort: "コールバック失敗",
      alertTzShort: "タイムゾーン欠如",
      searchPlaceholder: "店舗／アプリ／店舗番号を検索",
      brandAll: "すべてのブランド",
      advancedTitle: "詳細情報",
      advancedNote: "アプリディレクトリ · コールバックドメイン · 説明（通常は見る必要ありません）",
      refreshing: "更新中…",
      refreshFailed: "自動更新に失敗し、再試行待ちです",
      refreshPartial: "一部状態の更新に失敗、前回成功データを保持しました",
      refreshFailedNoData: "更新失敗、後でもう一度お試しください",
      groupsTitle: "これらのアプリのデータの出所",
      catalogueTitle: "アプリディレクトリ",
      catalogueNote: "各アプリのバックエンドカテゴリとpartner id——バックエンドApp Listで番号を照合する際に使用します。",
      catColApp: "アプリ",
      catColScope: "カバー範囲",
      catColCategory: "バックエンドカテゴリ",
      catColPartner: "partner id",
      catColAvailability: "認証後に取得できるもの",
      groupsUsable: "認証後にデータ取得可能",
      groupsUsableNote: "エンドポイントがあり、このアプリカテゴリもその権限を持っています。認証する価値があります。",
      groupsPlatformUnavailable: "プラットフォームで実測すると取得不可",
      groupsPlatformUnavailableNote: "エンドポイントがそもそも存在しないか、このアプリカテゴリにその権限がありません——権限をチェックしても無駄で、認証する必要はありません。",
      groupsNotIntegrated: "当社はまだ接続していません",
      groupsNotIntegratedNote: "エンドポイントはcatalogにありますが、同期器をまだ書いていません——これは当社の仕事であり、あなたの仕事ではありません。認証後に試せます。",
      shopMetaMore: "通貨 · タイムゾーン · API店舗名",
      editShop: "編集",
      editShopTitle: "この店舗のプロファイルを編集",
      editShopSub: "変更されるのはシステムに記録されているものであり、プラットフォーム上の店舗と認証には影響しません。",
      editDisplayName: "表示名",
      editBrandCode: "ブランドコード",
      editBrandName: "ブランド名",
      editCountryCode: "国／地域コード",
      editAccountGroup: "セラーアカウントグループ",
      editAccountGroupHint: "3PF の場合：同じセラーアカウント（同じユーザー名とパスワード）に属する複数の店舗に同じ値を入力すると、ページ上で同じグループにまとめられます。空欄の場合はどのアカウントグループにも属しません。",
      editNote: "備考",
      editActive: "この店舗を有効化",
      editSave: "保存",
      editCancel: "キャンセル",
      editSaved: "保存済み",
      editFailed: "保存に失敗しました",
      editRequired: "この項目は空にできません",
      editCurrency: "通貨",
      editSortOrder: "並べ替え",
      editTimezone: "タイムゾーン",
      editTimezoneHint: "空欄 = 国で自動的にタイムゾーンを推測。入力すると（Asia/Jakartaなど）この値に固定されます。",
      editOperatorLabel: "運営タグ（API店舗名）",
      editImportSourceShopName: "インポート元店舗名",
      editAnalyticsStartDate: "分析開始日",
      editCurrencyHint: "3文字コード（IDR／MYR／THBなど）",
      deleteShop: "削除",
      deleteTitle: "店舗を完全削除",
      deleteSub: "この店舗の本システム内の全データを永久に削除し、元に戻せません。",
      deleteWarning: "⚠️ この操作は不可逆です：この店舗のプロファイル、認証トークン、およびすべての履歴データがデータベースから永久に削除されます。",
      deleteImpactEmpty: "この店舗に関連データがシステムに見つかりませんでした（プロファイル自体のみ削除）。",
      deleteConfirmPlaceholder: "店舗名を入力",
      deleteConfirmBtn: "完全削除",
      deleteCancel: "キャンセル",
      deleteDeleting: "削除中…",
      deleteDone: "削除済み",
      deleteFailed: "削除に失敗しました",
      deleteNeedMatch: "店舗名が一致せず、削除できません。",
      colPlatform: "プラットフォーム",
      boundShopsTitle: "バインド済み店舗",
      boundShopsSub: "システムに記録されている各店舗：どの国どのブランドか、どの通貨とタイムゾーンを使うか、データがAPIから来るか手動インポートのみか、認証が確立されているか。行をクリックすると下のアプリ表がこの店舗にジャンプします。",
      colShopId: "店舗番号",
      colBrand: "ブランド",
      colCurrency: "通貨",
      colTimezone: "タイムゾーン",
      colSource: "データソース",
      colOauth: "認証",
      colApiShop: "API店舗",
      sourceApi: "API + 手動インポート",
      sourceManual: "手動インポートのみ可能",
      oauthYes: "認証済み",
      oauthNo: "未認証",
      shopConnTitle: "店舗接続",
      shopConnSub: "Brand Portal／ERP／動画とライブ配信は店舗別に個別認証します。",
      appsTitle: "店舗アプリ接続",
      appsSub: "各アプリがそれぞれ認証。デフォルトでは未接続のみ表示し、ブランド・店舗名・アプリ名で検索できます。",
      colCountry: "国",
      colShop: "店舗",
      colApp: "アプリ名",
      colScope: "説明",
      colState: "認証状態",
      colAction: "接続",
      pickShop: "店舗を選択",
      notAuthorized: "未認証",
      authorized: "認証済み",
      authorizationExpired: "認証が失効しました",
      autoRenewNote: "アクセストークンは 4 時間ごとに自動更新されます。手動認可は不要です",
      reconnect: "再認証",
      needToken: "まずオープンプラットフォームでこのアプリを公開する必要があります",

      marketingConnected: ({ count }) => `接続済み · 広告アカウント ${count} 件`,
      accountConnected: ({ count }) => `接続済み · 自社アカウント ${count} 件`,
      tokenAutoRenew: ({ date }) => `アクセストークン ${date} 自動更新`,
      updatedAtLabel: ({ date }) => `更新日時 ${date}`,
      scopeGapBody: ({ scopes, missing }) => `現在のトークンは ${scopes} のみ認可され、${missing} が不足しています。フォロワー数・アカウントインサイト・動画詳細データを取得できません。再認可してすべての権限を選択してください。`,
      overviewShops: ({ count }) => `店舗 ${count}`,
      overviewAdvertisers: ({ count }) => `広告アカウント ${count}`,
      overviewAccounts: ({ count }) => `自社アカウント ${count}`,
      verdictPending: ({ count }) => `対応待ち ${count} 件`,
      verdictSummary: ({ shops, done, total }) => `${shops} 店舗 · 接続済み ${done} / ${total} 件`,
      verdictMissingTz: ({ count }) => `${count} 店舗でタイムゾーン未設定`,
      verdictAction: ({ count }) => `対応待ち ${count} 件のみ表示`,
      verdictAttention: ({ count }) => `要対応 ${count} 件`,
      verdictDetails: ({ count }) => `対応待ち ${count} 件の詳細を展開`,
      alertExpired: ({ count }) => `${count} 件の認可が失効`,
      alertUnreturned: ({ count }) => `${count} 件の認可がコールバック未完了`,
      alertFailed: ({ count }) => `${count} 件のコールバック失敗`,
      alertMissingTz: ({ count }) => `${count} 店舗でタイムゾーン未設定`,
      alertMore: ({ count }) => `他 ${count} 件`,
      refreshedAt: ({ time }) => `更新 ${time}`,
      shopGap: ({ count }) => `${count} 件不足`,
      catalogueCount: ({ count }) => `${count} 個のアプリ`,
      connectionsCount: ({ count }) => `${count} 種類の接続`,
      shopProgress: ({ done, total }) => `${done} / ${total} 接続済み`,
      accountGroupCount: ({ size }) => `同一アカウント ${size} 店舗`,
      accountGroupTitle: ({ group, size, names }) => `セラーアカウント：${group}\nこのアカウントには計 ${size} 店舗：${names}\n`
        + '★ 再認可の際は認可ページでこのアカウントの店舗をすべてチェックしてください —— プラットフォームは1回の認可でチェックした店舗のトークンのみ返すため、1店舗でも漏れるとその店舗にはトークンが付与されません。',
      deleteImpactTotal: ({ rows, tables }) => `${tables} テーブル、計 ${rows} 件のレコードを削除します：`,
      deleteConfirmLabel: ({ name }) => `削除を確認するため店舗名「${name}」を入力してください：`,
      deleteBackupNote: ({ file }) => `削除前にバックアップ済み：delete-backups/${file}`,
      reauthorizeGroupWarn: ({ group, size, names }) => `この店舗はセラーアカウント「${group}」に属し、同アカウントには計 ${size} 店舗があります：\n${names}\n\n`
        + '★ クリックするとプラットフォームの認可ページに移動します —— このアカウントの店舗をすべてチェックしてから確定してください。\nプラットフォームは1回の認可でチェックした店舗のトークンのみ返すため、1店舗でも漏れるとその店舗は「未認可」のままになります。',
    },
  };

  function locale() {
    const saved = localStorage.getItem('shopee-analytics-locale');
    if (saved === 'zh' || saved === 'en' || saved === 'pt' || saved === 'es' || saved === 'ja') return saved;
    // id / th / vi 尚无本模块词典：回退英文，避免出现中文，与主界面语言一致。
    if (saved === 'id' || saved === 'th' || saved === 'vi') return 'en';
    const lang = String(document.documentElement.lang || '').toLowerCase();
    if (lang.startsWith('pt')) return 'pt';
    if (lang.startsWith('es')) return 'es';
    if (lang.startsWith('ja')) return 'ja';
    if (lang.startsWith('id') || lang.startsWith('th') || lang.startsWith('vi')) return 'en';
    if (lang.startsWith('en')) return 'en';
    return 'zh';
  }

  /**
   * 一句文案。
   *
   * ★ 有些话里要带数字（「7 种连接」）—— 那样的文案在表里是一个函数，
   *   不是一段文字。直接取值会把函数本身显示出来：
   *   「({ count }) => `${count} 种连接`」就这么印在表格里了。
   * ★ 所以这里认得函数：给它变量，把它算成一句话再交出去。
   */
  function t(key, vars) {
    const pack = TEXT[locale()] || TEXT.zh;
    const value = pack[key] !== undefined ? pack[key] : (TEXT.zh[key] !== undefined ? TEXT.zh[key] : TEXT.en[key]);
    if (value === undefined) return key;
    return typeof value === 'function' ? value(vars || {}) : value;
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  async function request(path, options) {
    const response = await fetch(path, {
      headers: {
        accept: 'application/json',
        // ★ 带 body 的请求要声明类型 ——
        //   后端 express.json() 只在 Content-Type 是 json 时才解析，
        //   不写这一行的话 body 读出来是空的，
        //   表现是「保存了但什么都没改」。
        ...(options && options.body ? { 'content-type': 'application/json' } : {}),
      },
      ...options,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
    return payload;
  }

  function setRefreshHint(message, failed) {
    const hint = document.getElementById('platformRefreshHint');
    if (!hint) return;
    hint.textContent = message || '';
    hint.classList.toggle('is-error', Boolean(failed));
  }

  /**
   * The window itself.
   */
  function ensureModal() {
    let modal = document.getElementById('platformConnectionsModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'platformConnectionsModal';
    modal.className = 'connections-backdrop';
    modal.innerHTML = `
      <div class="connections-modal platform-modal" role="dialog" aria-modal="true"
           aria-labelledby="platformConnectionsTitle">
        <div class="connections-head">
          <div>
            <h2 id="platformConnectionsTitle"></h2>
            <p id="platformConnectionsSub"></p>
          </div>
          <div class="connections-head-actions">
            <span class="connections-refresh-hint" id="platformRefreshHint"></span>
            <button type="button" class="connections-refresh" id="platformConnectionsRefresh"></button>
            <!-- 放大：表格有十二列，小窗口里要横着拖才看得全。 -->
            <button type="button" class="connections-expand" id="platformConnectionsExpand"
                    aria-label="放大显示" title="放大显示">⛶</button>
            <button type="button" class="connections-close" id="platformConnectionsClose" aria-label="关闭">✕</button>
          </div>
        </div>
        <div class="connections-body" id="platformConnectionsBody">
          <!-- 两个平台各占一页：它们各有各的应用、各有各的凭据，
               并排放在一起时每一边都被压得很窄，而读者一次只会接一个。 -->
          <div class="platform-tabs" role="tablist" aria-label="选择平台">
            <button type="button" class="platform-tab is-active" role="tab" id="platformTabShopee"
                    data-platform-tab="shopee" aria-selected="true" aria-controls="platformPanelShopee">Shopee</button>
            <button type="button" class="platform-tab" role="tab" id="platformTabTiktok"
                    data-platform-tab="tiktok" aria-selected="false" aria-controls="platformPanelTiktok">TikTok</button>
          </div>
          <div class="platform-panel" role="tabpanel" id="platformPanelShopee" data-platform-panel="shopee">
          <!-- 合并进来的四块内容各有各的用途，全部平铺会拖出四千多像素。
               用二级分区一次只展示一块，区块之间不再互相挤压。 -->
          <nav class="shopee-subtabs" role="tablist" aria-label="Shopee 分区">
            <button type="button" class="shopee-subtab is-active" role="tab" id="shopeeSubTabAuth"
                    data-shopee-subtab="auth" aria-selected="true" aria-controls="shopeeSubAuth">授权与店铺</button>
            <button type="button" class="shopee-subtab" role="tab" id="shopeeSubTabOverview"
                    data-shopee-subtab="overview" aria-selected="false" aria-controls="shopeeSubOverview">数据概览</button>
            <button type="button" class="shopee-subtab" role="tab" id="shopeeSubTabMatrix"
                    data-shopee-subtab="matrix" aria-selected="false" aria-controls="shopeeSubMatrix">数据健康矩阵</button>
            <button type="button" class="shopee-subtab" role="tab" id="shopeeSubTabGuide"
                    data-shopee-subtab="guide" aria-selected="false" aria-controls="shopeeSubGuide">能力边界与说明</button>
          </nav>
          <section class="shopee-subpanel" role="tabpanel" id="shopeeSubAuth" data-shopee-subpanel="auth">
          <div class="connect-grid">
            <section class="platform-card" data-platform="shopee">
              <div class="platform-card-head">
                <div class="platform-card-title">
                  <h2 class="platform-name">Shopee Open Platform</h2>
                  <p class="platform-scope">8 种开放平台应用 · 按店铺逐个授权</p>
                </div>
              </div>
              <!-- ★ 连接状态与店铺/凭据指标归到同一组右对齐，
                   避免状态胶囊单独漂在中间、「说明」被挤到第二行。 -->
              <div class="platform-detail">
                <span class="platform-state off" id="platformShopeeState">
                  <span class="dot"></span><span class="label"></span>
                </span>
                <dl id="platformShopeeDetail"></dl>
                <details class="platform-help">
                  <summary>说明</summary>
                  <p class="platform-detail" id="platformShopeeNote"></p>
                </details>
              </div>
              <!-- ★ 不再放第二个「刷新状态」——
                   窗口头上已经有一个了，两个按钮做同一件事。
                   读者点上面那个就够了。 -->
            </section>

          <!-- ★ 新增店铺挪到最上面、压成一行 ——
               这一块以前收在页面最底下，找它要滚到底；
               而「授权后自动登记店铺」是读者来这儿最常见的第二个目的。
               默认收起、展开才出表单，所以常驻时只占一行。
               授权后系统会自动登记该店铺并建立连接。国家决定时区与币种。 -->
          <details class="apps shop-add" id="platformShopAdd">
            <summary class="apps-head">
              <h3>＋ 新增店铺</h3>
              <p>授权后自动登记并建立连接；国家决定时区与币种。</p>
            </summary>
            <div class="connections-add-fields">
              <label>国家
                <select id="shopAddCountry"></select>
              </label>
              <label>品牌
                <input type="text" id="shopAddBrand" placeholder="REDRAGON" autocomplete="off" />
              </label>
              <label>显示名
                <input type="text" id="shopAddName" placeholder="Redragon Indonesia Official" autocomplete="off" />
              </label>
              <button type="submit" class="connections-action primary" id="shopAddSubmit">开始授权</button>
            </div>
            <p class="connections-add-note" id="shopAddError" hidden></p>
          </details>

          <!-- ★ 这一段的内容由 ensureAppsShell 生成 ——
               模板里原来还有一份一模一样的，
               而模板先出现，构建器每次都提前返回，
               于是两份各写一遍，改一处就有一处对不上。
               → 这里只留一个空容器。 -->
          <div class="apps" id="platformShopeeApps"></div>

          </div>
          </section><!-- /#shopeeSubAuth -->

          <section class="shopee-subpanel hidden" role="tabpanel" id="shopeeSubOverview" data-shopee-subpanel="overview">
          <!-- ★ 原「ERP 数据 → 数据总览」迁到这里 ——
               能获取的信息 + 各店现在有的数，
               与能力边界、缺数指南同属 Shopee 授权与数据覆盖说明。 -->
          <div class="apps shopee-erp-overview" id="shopeeErpOverview">
            <div id="shopeeErpNotice" class="erp-notice hidden" role="status" aria-live="polite"></div>

            <section class="panel">
              <div class="apps-head">
                <h3>能获取的信息</h3>
                <p>每一项对应 Shopee 的一个接口。「已拿到」是实际落库的量（累计），「最近」是最后一条数据的日期 —— 两栏之间差得多，说明该补的是同步。点能力名可跳到对应明细。</p>
              </div>
              <div class="apps-table-wrap">
                <table class="apps-table" id="erpCapabilityTable">
                  <thead>
                    <tr>
                      <th scope="col">能力</th>
                      <th scope="col">应用类别</th>
                      <th scope="col">Shopee 接口</th>
                      <th scope="col">给出的字段</th>
                      <th scope="col">已拿到</th>
                      <th scope="col">最近</th>
                      <th scope="col">缺了怎么办</th>
                    </tr>
                  </thead>
                  <tbody id="erpCapabilityRows"></tbody>
                </table>
              </div>
            </section>

            <section class="panel">
              <div class="apps-head">
                <h3>各店现在有的数</h3>
                <p>每家店最新一天的值，以及它是哪一天的 —— 停更的店一眼看得出。退货 / 券 / 折扣 / 事件按顶部日期区间统计；未接入 ERP 的店这些列显示「—」。</p>
              </div>
              <div class="apps-table-wrap">
                <table class="apps-table" id="erpShopTable">
                  <!-- ★ 表头由脚本按「这些店接了哪些应用」生成 ——
                       营业额与访客归 Marketing 类，评分与退货归 ERP System 类，
                       两类授权分开接。没有那个应用的栏不出现，
                       而不是出现一个永远空着的格子。 -->
                  <thead id="erpShopHead">
                    <tr>
                      <th scope="col">国家</th>
                      <th scope="col">品牌</th>
                      <th scope="col">店铺</th>
                      <th scope="col">已接应用</th>
                      <th scope="col">营业额</th>
                      <th scope="col">访客</th>
                      <th scope="col">下单转化率</th>
                      <th scope="col">店铺评分</th>
                      <th scope="col">迟发率</th>
                      <th scope="col">退货单</th>
                      <th scope="col">退款金额</th>
                      <th scope="col">优惠券</th>
                      <th scope="col">折扣活动</th>
                      <th scope="col">绩效事件</th>
                      <th scope="col">数据日期</th>
                    </tr>
                  </thead>
                  <tbody id="erpShopRows"></tbody>
                </table>
              </div>
            </section>
          </div>
          </section><!-- /#shopeeSubOverview -->

          <!-- 数据健康度矩阵由 optimization-ui 动态挂载到这个宿主里。 -->
          <section class="shopee-subpanel hidden" role="tabpanel" id="shopeeSubMatrix" data-shopee-subpanel="matrix"></section>

          <section class="shopee-subpanel hidden" role="tabpanel" id="shopeeSubGuide" data-shopee-subpanel="guide">
          <!-- ★ 能力边界与 API 权限管理页：四个分区（总览/店铺适配/API包权限/风险与限制）
               由 capability-auth-ui-v1.js 按需加载，数据与授权台同源。 -->
          <div class="apps shopee-capability-guide" id="shopeeCapabilityGuide"></div>
          </section><!-- /#shopeeSubGuide -->
          </div><!-- /#platformPanelShopee -->

          <div class="platform-panel hidden" role="tabpanel" id="platformPanelTiktok" data-platform-panel="tiktok">
            <div class="platform-overview" id="platformTiktokOverview"></div>
            <!-- ★ 2026-12-25 增量：统计卡片组（点卡片一键筛选）+ 筛选栏 + 刷新全部 / 导出台账。
                 和 Shopee 台账控制台同一套 .auth-console / .auth-kpi / .auth-toolbar 样式。 -->
            <div class="auth-console tk-ledger-console" id="platformTiktokConsole">
              <div class="auth-kpis tk-ledger-kpis" id="platformTiktokKpis"></div>
              <div class="auth-toolbar" id="platformTiktokToolbar">
                <button type="button" class="auth-action" id="tkRefreshAll" title="逐条执行连通检测并回写台账状态">刷新全部状态</button>
                <button type="button" class="auth-action" id="tkExportLedger" title="按当前筛选导出 TikTok 授权台账 CSV">导出台账</button>
                <button type="button" class="auth-action primary hidden" id="tkAddShop" data-tk-add-shop="1" title="管理员手动录入已授权的 TikTok 店铺（填写凭据前会先向平台校验）">新增授权店铺</button>
                <select class="auth-select" id="tkSiteFilter" aria-label="站点筛选">
                  <option value="">全部站点</option>
                  <option value="MY">🇲🇾 MY 马来西亚</option>
                  <option value="TH">🇹🇭 TH 泰国</option>
                  <option value="ID">🇮🇩 ID 印度尼西亚</option>
                  <option value="SG">🇸🇬 SG 新加坡</option>
                </select>
                <select class="auth-select" id="tkKindFilter" aria-label="凭证类型筛选">
                  <option value="">全部凭证类型</option>
                  <option value="shop">TikTok 店铺（Shop Open API）</option>
                  <option value="advertiser">广告 BC 账户（Marketing API）</option>
                  <option value="account">自有达人账号（Accounts API）</option>
                </select>
                <select class="auth-select" id="tkStatusFilter" aria-label="状态筛选">
                  <option value="">全部状态</option>
                  <option value="ok">正常已授权</option>
                  <option value="expiring">即将到期预警</option>
                  <option value="incomplete">权限不全 / 连通异常</option>
                  <option value="expired">已过期 / 平台撤销</option>
                  <option value="bad">异常（权限不全 + 已过期）</option>
                </select>
                <input type="search" class="apps-search" id="tkKeyword" placeholder="搜索店铺名称 / shop_id / open_id" autocomplete="off" aria-label="搜索店铺名称 / shop_id / open_id" />
              </div>
              <div class="auth-toast hidden" id="tiktokToast" role="status" aria-live="polite"></div>
            </div>
            <div class="connect-grid">
            <section class="platform-card" data-platform="tiktok">
              <div class="platform-card-head">
                <div>
                  <h2 class="platform-name">TikTok Shop Open API</h2>
                  <p class="platform-scope" id="platformTiktokScope"></p>
                </div>
                <span class="platform-state off" id="platformTiktokState">
                  <span class="dot"></span><span class="label"></span>
                </span>
              </div>
              <div class="platform-detail">
                <dl id="platformTiktokDetail"></dl>
                <div id="platformTiktokConfig" class="platform-config hidden"></div>
              </div>
              <!-- 单店台账列表：站点 / ShopID / Cipher 独立复制 / 令牌到期 / 连通检测 / 备注 / 单行操作 -->
              <div class="tk-shop-list" id="platformTiktokShopList"></div>
              <div class="platform-actions">
                <button type="button" class="primary" id="platformTiktokConnect"></button>
                <button type="button" class="ghost" id="platformTiktokRefresh"></button>
              </div>
            </section>
            </div>

            <!-- ★★ Marketing / Accounts 两张独立授权卡片 ——
                 与上面的 TikTok Shop 是三套互不相通的凭据：
                 Shop 用 app_key 签名，Marketing 用 Access-Token（广告线），
                 Accounts 用自有账号 tt_user（内容线）。各自登录、各自连。
                 这一块和 Shop 卡片一样走 /tiktok/config 自检 + oauth/start。 -->
            <div class="connect-grid">
            <section class="platform-card" data-platform="tiktok-marketing">
              <div class="platform-card-head">
                <div>
                  <h2 class="platform-name" id="platformMarketingName"></h2>
                  <p class="platform-scope" id="platformMarketingScope"></p>
                </div>
                <div class="biz-head-tools">
                  <span class="platform-state off" id="platformMarketingState">
                    <span class="dot"></span><span class="label"></span>
                  </span>
                  <button type="button" class="tk-mini-btn is-primary" id="platformMarketingAddAuth" data-business-reauth="marketing"></button>
                </div>
              </div>
              <div class="platform-detail">
                <div id="platformMarketingDetail" class="platform-detail-body"></div>
                <div id="platformMarketingConfig" class="platform-config hidden"></div>
              </div>
              <div class="platform-actions">
                <button type="button" class="primary" id="platformMarketingConnect"></button>
              </div>
            </section>

            <section class="platform-card" data-platform="tiktok-account">
              <div class="platform-card-head">
                <div>
                  <h2 class="platform-name" id="platformAccountName"></h2>
                  <p class="platform-scope" id="platformAccountScope"></p>
                </div>
                <div class="biz-head-tools">
                  <span class="platform-state off" id="platformAccountState">
                    <span class="dot"></span><span class="label"></span>
                  </span>
                  <button type="button" class="tk-mini-btn is-primary" id="platformAccountAddAuth" data-business-reauth="account"></button>
                </div>
              </div>
              <div class="platform-detail">
                <div id="platformAccountDetail" class="platform-detail-body"></div>
                <div id="platformAccountConfig" class="platform-config hidden"></div>
              </div>
              <div class="platform-actions">
                <button type="button" class="primary" id="platformAccountConnect"></button>
              </div>
            </section>
            </div>

          </div>
          <p class="connect-note" id="platformConnectionsNote"></p>
        </div>
      </div>`;
    // ★ 平台接入不再弹窗 —— 内容内嵌到设置页的「平台接入」页签里。
    //   设置页还没渲染时（页面刚加载），先挂到 body 兜底；
    //   open() 会把它挪进设置页的面板容器里。
    const host = document.getElementById('settingsPanelPlatform') || document.body;
    host.appendChild(modal);
    wireAddShopForm();
    return modal;
  }

  /**
   * 显示 TikTok 的配置清单。
   *
   * ★ 只显示「配没配」，不显示值 —— 密钥不能出现在页面上。
   *
   * @param {object} config /tiktok/config 的返回
   */
  function renderTiktokConfig(config) {
    // ★ 三块配置各渲染各的 —— Shop、Marketing、Accounts 是三套独立凭据。
    //   哪一缺就只在那一块下面显示清单，不混到别处。
    renderConfigBlock('platformTiktokConfig', config && config.shop, '店铺授权');
    renderConfigBlock('platformMarketingConfig', config && config.marketing, '广告账户授权');
    renderConfigBlock('platformAccountConfig', config && config.account, '自有账号授权');
  }

  /**
   * 把一个平台的配置清单画进指定的容器。
   *
   * @param {string} hostId 容器的 DOM id
   * @param {object} block  /tiktok/config 中 shop/marketing/account 其中一块
   * @param {string} label  这一块的名字，只用于提示文字
   */
  function renderConfigBlock(hostId, block, label) {
    const host = document.getElementById(hostId);
    if (!host) return;
    const items = (block && block.items) || [];
    const missing = (block && block.missing) || [];
    // ★ 配齐了就不占地方 —— 缺项才有必要展开清单。
    if (!items.length || !missing.length) {
      host.innerHTML = '';
      host.classList.add('hidden');
      return;
    }
    const lines = items.map(item => `
      <li class="${item.configured ? 'ok' : 'missing'}">
        <span class="platform-config-key">${escapeHtml(item.key)}</span>
        <span class="platform-config-label">${escapeHtml(item.label)}</span>
        <span class="platform-config-where">${escapeHtml(item.where)}</span>
        <span class="platform-config-note">${escapeHtml(item.note || '')}</span>
      </li>`).join('');
    host.innerHTML = '<div class="platform-config-box">'
      + '<strong>' + escapeHtml(label) + '还差 ' + missing.length + ' 项配置</strong>'
      + '<p class="platform-config-lead">这些值要填进生产机 runtime/.env，然后重启 app 容器。填齐之前点「授权」只会报错。</p>'
      + '<ul class="platform-config-list">' + lines + '</ul>'
      + '</div>';
    host.classList.remove('hidden');
  }

  /**
   * 转义 HTML。
   *
   * ★ 本文件自带，不依赖别处的全局版本 ——
   *   app.js 里的 escapeHtml 是模块内的局部函数，没挂到 window，
   *   跨文件用它是未定义引用（会在渲染时才炸）。
   *
   * @param {*} value
   * @returns {string}
   */
  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function setState(element, kind, label) {
    if (!element) return;
    element.className = `platform-state ${kind}`;
    const text = element.querySelector('.label');
    if (text) text.textContent = label;
  }

  function renderRows(target, rows) {
    if (!target) return;
    target.innerHTML = rows
      .filter(row => row && row[1] !== null && row[1] !== undefined && row[1] !== '')
      .map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`)
      .join('');
  }

  async function loadShopee() {
    const state = document.getElementById('platformShopeeState');
    setState(state, 'off', t('checking'));
    try {
      const payload = await request(`${API}/shops`);
      const shops = payload && Array.isArray(payload.shops) ? payload.shops : [];
      const configured = shops.length > 0;
      lastShopeeSummary = { shops, configured };
      setState(state, configured ? 'ready' : 'pending', configured ? t('ready') : t('pending'));
      // ★ 这一块原来写的是「ADS / STORE_OPS / ERP / BRAND_PORTAL」——
      //   那是**系统内部的角色代号**，读者在后台 App List 上找不到它们，
      //   而后台上的名字是「Shopee Ads / Shopee Brand Portal / …」。
      //   → 换成读者认得的说法：8 种应用，凭据已配好。
      //   ★ 而且它跟上面那行 scope 是同一件事 ——
      //     以前两处都写「可用范围」，现在上面说「8 种开放平台应用」，
      //     这里说「凭据已配置」，各说各的，不重复。
      renderRows(document.getElementById('platformShopeeDetail'), [
        [t('shops'), configured ? String(shops.length) : t('none')],
        [t('credential'), configured ? t('credentialReady') : t('notConfigured')],
      ]);
      const note = document.getElementById('platformShopeeNote');
      if (note) note.textContent = t('shopeeNote');
      return true;
    } catch (error) {
      // ★ 502 / 网络抖动只说明「这次没读到」，不等于店铺或授权没了。
      //   已经读到过数据就保留原样，绝不能把一次失败画成「未授权」。
      if (lastShopeeSummary) {
        const { shops, configured } = lastShopeeSummary;
        setState(state, configured ? 'ready' : 'pending', configured ? t('ready') : t('pending'));
        renderRows(document.getElementById('platformShopeeDetail'), [
          [t('shops'), configured ? String(shops.length) : t('none')],
          [t('credential'), configured ? t('credentialReady') : t('notConfigured')],
        ]);
        return false;
      }
      setState(state, 'error', t('error'));
      renderRows(document.getElementById('platformShopeeDetail'), [[t('token'), error.message]]);
      return false;
    }
  }

  // ════════════════════════════════════════════════════════════════════════
  // TikTok 平台接入台账（2026-12-25 增量）
  // ------------------------------------------------------------------------
  // 在原有三区块 + 底部店铺汇总表之上补齐：
  //   1) 顶部 8 张统计卡片（点卡片一键筛选）、筛选栏、刷新全部状态、导出台账；
  //   2) 三区块的单行台账字段与操作（连通检测 / 刷新 / 重新授权 / 解绑 / 备注 / 日志）；
  //   3) 统一状态色标：绿=正常已授权｜黄=即将到期≤30天｜橙=权限不全·连通异常｜红=已过期·撤销｜灰=授权流程中；
  //   4) 异常行置顶（红 > 橙 > 黄 > 绿）。
  // ★ 所有状态都从真实数据推出来（令牌到期 / refreshError / 后端算好的 missingScopes /
  //   台账里回写的连通检测结果），不编造「已连通」。
  // ════════════════════════════════════════════════════════════════════════
  const TK = {
    meta: { shop: {}, advertiser: {}, account: {} },
    isAdmin: false,
    shopRows: [],
    adRows: [],
    accountRows: [],
    site: '',
    kind: '',
    status: '',
    kw: '',
    kpi: '',
    busy: false,
    autoChecking: false,
    autoTried: {},
  };

  // scope → 业务含义 + 下游报表影响（hover Tooltip 用）
  const TK_SCOPES = [
    { key: 'user.info.basic', label: '账号基础档案', impact: '达人账号昵称、头像与主页基础信息；缺失时账号卡片无法显示档案' },
    { key: 'video.list', label: '作品列表', impact: '达人作品列表、发布时间与视频基础信息；缺失时作品明细为空' },
    { key: 'user.info.stats', label: '粉丝数量、粉丝增长', impact: '粉丝总数、每日新增与流失趋势；缺失时粉丝增长报表无法采集' },
    { key: 'user.insights', label: '主页流量、账号自然洞察', impact: '主页访问量与账号自然流量报表；缺失时自然流量报表无法采集' },
    { key: 'video.insights', label: '视频播放、完播、互动明细', impact: '视频播放量、完播率、点赞评论分享；缺失时达人短视频看板无法采集' },
  ];
  const TK_SCOPE_SHORT = {
    'user.info.stats': '账号流量洞察',
    'user.insights': '账号流量洞察',
    'video.insights': '短视频深度数据',
  };

  function tkMetaOf(kind, id) {
    const bucket = TK.meta && TK.meta[kind];
    if (!bucket) return null;
    return bucket[String(id == null ? '' : id)] || null;
  }

  function isTikTokAdmin() {
    return Boolean(TK.isAdmin);
  }

  /** 后端 /tiktok/ledger/meta 的返回：补齐信息 + 当前访客是否管理员（决定解绑/备注/Cipher 是否显示）。 */
  function applyLedgerMeta(payload) {
    if (!payload) return;
    const meta = payload.meta || {};
    TK.meta = {
      shop: meta.shop || {},
      advertiser: meta.advertiser || {},
      account: meta.account || {},
    };
    if (payload.viewer && typeof payload.viewer.isAdmin === 'boolean') {
      TK.isAdmin = payload.viewer.isAdmin;
    }
  }

  /**
   * 统一状态判定：返回 { tone, label, key, rank, autoRenew }。
   * tone 对应 stateBadge 的 class：ready(绿) / warn(黄) / orange(橙) / error(红) / off(灰)。
   * 判定只看证据：令牌到期时间、refreshError、后端算好的 missingScopes、台账里回写的连通检测结果。
   *
   * ★ 到期预警口径（2026-12-25 修正）：
   *   店铺 / 广告的访问令牌有效期很短（店铺 7 天、广告 24 小时），由 refresh_token 自动续期；
   *   若仍按「剩余 ≤30 天即黄」，这些店每次打开都会永远停在黄色「即将到期预警」——全是假警报。
   *   所以：能自动续期的令牌即使剩余 ≤30 天也算正常（绿色 +「自动续期」标记），
   *   只有不能自动续期（无续期能力 / refresh 过期 / 刷新失败）或已过期时才黄 / 橙 / 红。
   */
  function tkStatusOf(kind, item, meta) {
    const m = meta || {};
    const now = Date.now();
    const rawExpires = item && (item.expiresAt || item.tokenExpiresAt);
    const expires = rawExpires ? new Date(rawExpires).getTime() : 0;
    const hasExpires = Boolean(expires) && Number.isFinite(expires);
    const checkResult = m.checkResult || '';
    const checkCode = m.checkCode || '';
    const refreshError = item && item.refreshError ? String(item.refreshError) : '';
    // 平台撤销 / 令牌失效的证据：刷新错误指向失效，或连通检测 401、店铺不在授权列表 / cipher 串店
    const revoked = /revoke|unauthor|invalid|expired|401|not\s*found|无权限/i.test(refreshError)
      || checkResult === '调用报错401'
      || (checkResult === '其他异常' && (checkCode === 'SHOP_NOT_IN_AUTHORIZED_LIST' || checkCode === 'SHOP_CIPHER_MISMATCH'));
    if (revoked) return { tone: 'error', label: '已过期/平台撤销', key: 'expired', rank: 4, autoRenew: false };
    // 刷新失败（网络 / 平台抖动等非撤销类错误）：橙色「刷新失败」
    if (refreshError) return { tone: 'orange', label: '刷新失败', key: 'incomplete', rank: 3, autoRenew: false };
    // 已过期且没有可用的自动续期
    if (hasExpires && expires <= now) return { tone: 'error', label: '已过期/平台撤销', key: 'expired', rank: 4, autoRenew: false };
    // 达人账号 refresh 令牌已过期：访问令牌还能用，但很快无法续期 → 黄色预警
    const accountRefreshExpires = kind === 'account' && item && item.refreshExpiresAt
      ? new Date(item.refreshExpiresAt).getTime() : 0;
    // 是否具备自动续期能力：店铺 / 广告有 refresh_token 且未报刷新错误；达人账号看 refresh 令牌未过期
    const autoRenew = kind === 'account'
      ? Boolean(accountRefreshExpires) && Number.isFinite(accountRefreshExpires) && accountRefreshExpires > now
      : true;
    // 橙：达人 scope 缺失 / 连通检测 403 与其他异常
    if (kind === 'account' && item && Array.isArray(item.missingScopes) && item.missingScopes.length) {
      return { tone: 'orange', label: '权限不全', key: 'incomplete', rank: 3, autoRenew: false };
    }
    if (checkResult === '调用报错403' || checkResult === '其他异常') {
      return { tone: 'orange', label: '连通异常', key: 'incomplete', rank: 3, autoRenew: false };
    }
    // 黄：剩余有效期 ≤ 30 天且不能自动续期；或达人 refresh 令牌已过期
    if (hasExpires && expires - now <= 30 * 24 * 3600 * 1000 && !autoRenew) {
      return { tone: 'warn', label: '即将到期预警', key: 'expiring', rank: 2, autoRenew: false };
    }
    if (kind === 'account' && item && item.refreshExpiresAt && !autoRenew) {
      return { tone: 'warn', label: '即将到期预警', key: 'expiring', rank: 2, autoRenew: false };
    }
    return { tone: 'ready', label: '正常已授权', key: 'ok', rank: 1, autoRenew: Boolean(hasExpires && autoRenew) };
  }

  /** 连通检测结果的展示：成功绿 / 401 红 / 403 与其他异常橙 / 未检测灰。 */
  function tkCheckText(meta) {
    const m = meta || {};
    if (!m.checkResult || m.checkResult === '未检测') return '<span class="tk-check is-none">未检测</span>';
    const tone = m.checkResult === '连通成功' ? 'ok' : (m.checkResult === '调用报错401' ? 'error' : 'warn');
    const when = m.checkedAt ? ` · ${formatDay(m.checkedAt)}` : '';
    const title = [m.checkCode ? `错误码 ${m.checkCode}` : '', m.checkMessage || ''].filter(Boolean).join(' · ');
    return `<span class="tk-check is-${tone}" title="${esc(title || m.checkResult)}">${esc(m.checkResult)}${esc(when)}</span>`;
  }

  /** 达人 scope 缺失的业务化告警文案（不再只贴英文 scope）。 */
  function tkScopeGapText(missing) {
    const list = Array.isArray(missing) ? missing : [];
    const names = list.map(scope => (scope === 'user.info.stats' ? '粉丝数据' : (TK_SCOPE_SHORT[scope] || scope))).join('、');
    return `当前缺失【${names}权限】，下游达人短视频看板、自然流量报表无法采集数据，请重新授权并勾选全部权限`;
  }

  function tkStatusBadge(status) {
    return stateBadge(status.label, status.tone);
  }

  /** 状态徽标 +（可自动续期时）「自动续期」小标记，解释为什么 ≤30 天也不标黄。 */
  function tkStatusChip(status) {
    const renew = status && status.autoRenew
      ? '<span class="tk-renew" title="令牌由 refresh_token 自动续期：到期前系统会自动刷新，不需要人工重新授权">自动续期</span>'
      : '';
    return `${tkStatusBadge(status)}${renew}`;
  }

  /** 单行操作按钮组：连通检测 / 刷新 / 重新授权 / 备注(管理员) / 解绑(管理员) / 查看日志。 */
  function tkActionButtons(kind, id) {
    const key = esc(String(id == null ? '' : id));
    const refreshLabel = kind === 'shop' ? '刷新状态' : '刷新令牌';
    const reauthKind = kind === 'shop' ? 'shop' : (kind === 'advertiser' ? 'marketing' : 'account');
    return `<div class="tk-ledger-actions">
      <button type="button" class="tk-mini-btn" data-tk-check="${esc(kind)}" data-tk-id="${key}">连通检测</button>
      <button type="button" class="tk-mini-btn" data-tk-refresh="${esc(kind)}" data-tk-id="${key}">${refreshLabel}</button>
      <button type="button" class="tk-mini-btn is-primary" data-business-reauth="${reauthKind}" data-tk-id="${key}">重新授权</button>
      ${isTikTokAdmin() ? `<button type="button" class="tk-mini-btn" data-tk-remark="${esc(kind)}" data-tk-id="${key}">备注</button>` : ''}
      ${isTikTokAdmin() ? `<button type="button" class="tk-mini-btn is-danger" data-tk-unbind="${esc(kind)}" data-tk-id="${key}">解绑</button>` : ''}
      <button type="button" class="tk-mini-btn" data-tk-logs="${esc(kind)}" data-tk-id="${key}">查看日志</button>
    </div>`;
  }

  function showTikTokToast(message, tone) {
    const node = document.getElementById('tiktokToast');
    if (!node) return;
    node.textContent = String(message || '');
    node.className = `auth-toast is-${tone || 'info'}`;
    clearTimeout(node._timer);
    node._timer = setTimeout(() => node.classList.add('hidden'), 4200);
  }

  function tkIdOf(kind, item) {
    if (!item) return '';
    if (kind === 'shop') return String(item.shopId || '');
    if (kind === 'advertiser') return String(item.advertiserId || '');
    return String(item.openId || '');
  }

  function tkStatusFor(kind, item) {
    return tkStatusOf(kind, item, tkMetaOf(kind, tkIdOf(kind, item)));
  }

  function tkMatchSite(kind, item) {
    if (!TK.site) return true;
    if (kind === 'shop') return String(item.region || '').toUpperCase() === TK.site;
    if (kind === 'advertiser') return String(item.country || '').toUpperCase() === TK.site;
    // 达人账号没有站点字段，站点筛选只约束店铺与广告账户。
    return true;
  }

  function tkMatchStatus(kind, item) {
    const st = TK.status;
    if (!st) return true;
    const status = tkStatusFor(kind, item);
    if (st === 'bad') return status.key === 'incomplete' || status.key === 'expired';
    return status.key === st;
  }

  function tkMatchKeyword(kind, item) {
    const kw = String(TK.kw || '').trim().toLowerCase();
    if (!kw) return true;
    const parts = kind === 'shop'
      ? [item.shopId, item.shopName, item.region, item.sellerType]
      : (kind === 'advertiser' ? [item.advertiserId, item.name, item.country] : [item.openId, item.displayName]);
    return parts.filter(Boolean).join(' ').toLowerCase().includes(kw);
  }

  function tkFilter(kind, items) {
    const list = (Array.isArray(items) ? items : []).filter(item => item
      && tkMatchSite(kind, item) && tkMatchStatus(kind, item) && tkMatchKeyword(kind, item));
    return list.slice().sort((a, b) => tkStatusFor(kind, b).rank - tkStatusFor(kind, a).rank);
  }

  /** 顶部 8 张统计卡片：店铺总数/正常/即将到期/失效 · 广告账户总数/异常 · 达人账号总数/权限不全。 */
  function renderTiktokKpis() {
    const host = document.getElementById('platformTiktokKpis');
    if (!host) return;
    const shopStats = { total: TK.shopRows.length, ok: 0, expiring: 0, expired: 0 };
    TK.shopRows.forEach(shop => {
      const status = tkStatusFor('shop', shop);
      if (status.key === 'ok') shopStats.ok += 1;
      else if (status.key === 'expiring') shopStats.expiring += 1;
      else if (status.key === 'expired') shopStats.expired += 1;
    });
    let advBad = 0;
    TK.adRows.forEach(advertiser => {
      const status = tkStatusFor('advertiser', advertiser);
      if (status.key === 'incomplete' || status.key === 'expired') advBad += 1;
    });
    let accGap = 0;
    TK.accountRows.forEach(account => {
      if (tkStatusFor('account', account).key === 'incomplete') accGap += 1;
    });
    const cards = [
      { key: 'all-shop', label: '店铺总数', value: shopStats.total, tone: 'neutral', hint: '全部已授权的 TikTok 店铺' },
      { key: 'ok-shop', label: '正常店铺', value: shopStats.ok, tone: 'good', hint: '令牌有效、连通正常（绿色）' },
      { key: 'expiring-shop', label: '即将到期店铺', value: shopStats.expiring, tone: 'warn', hint: '令牌剩余有效期 ≤ 30 天（黄色预警）' },
      { key: 'expired-shop', label: '失效店铺', value: shopStats.expired, tone: 'danger', hint: '令牌过期 / 平台撤销 / 连通检测报 401（红色）' },
      { key: 'all-advertiser', label: '广告账户总数', value: TK.adRows.length, tone: 'neutral', hint: '全部已授权的广告 BC 账户' },
      { key: 'bad-advertiser', label: '异常广告账户', value: advBad, tone: 'danger', hint: '权限不全（连通检测 403）或令牌过期 / 刷新失败' },
      { key: 'all-account', label: '达人账号总数', value: TK.accountRows.length, tone: 'neutral', hint: '全部已授权的自有达人账号' },
      { key: 'gap-account', label: '权限不全账号', value: accGap, tone: 'orange', hint: '缺少洞察类 scope，下游达人短视频看板、自然流量报表无法采集' },
    ];
    host.innerHTML = cards.map(card => `<button type="button" class="auth-kpi is-${card.tone}${TK.kpi === card.key ? ' is-active' : ''}" data-tk-kpi="${esc(card.key)}" title="${esc(card.hint)}">
        <span class="auth-kpi-label">${esc(card.label)}</span>
        <span class="auth-kpi-value">${esc(String(card.value))}</span>
      </button>`).join('');
    // 把当前筛选状态同步回筛选栏（点卡片筛选后下拉框跟着变）
    const sync = (id, value) => { const node = document.getElementById(id); if (node && node.value !== value) node.value = value; };
    sync('tkSiteFilter', TK.site);
    sync('tkKindFilter', TK.kind);
    sync('tkStatusFilter', TK.status);
    // 新增授权店铺：仅管理员可见（后端路由会再校验一次超管）
    const addBtn = document.getElementById('tkAddShop');
    if (addBtn) {
      addBtn.classList.toggle('hidden', !isTikTokAdmin());
      addBtn.classList.toggle('auth-action', true);
    }
  }

  /** 区块1 里的单店台账列表：站点 / ShopID / Cipher 独立复制 / 访问令牌（脱敏）/ 到期 / 连通检测 / 备注 / 操作。 */
  function renderTiktokShopList(shops) {
    const host = document.getElementById('platformTiktokShopList');
    if (!host) return;
    const list = Array.isArray(shops) ? shops : [];
    const addBtnHtml = isTikTokAdmin()
      ? '<button type="button" class="tk-mini-btn is-primary tk-list-add" data-tk-add-shop="1" title="管理员手动录入已授权的 TikTok 店铺">＋ 新增授权店铺</button>'
      : '';
    if (!list.length) {
      host.innerHTML = `<div class="tk-list-head"><strong>已授权店铺台账</strong>${addBtnHtml}</div>`
        + `<p class="biz-empty">${esc(TK.site || TK.status || TK.kw ? '当前筛选条件下没有 TikTok 店铺' : '暂无已授权店铺，点击「连接 TikTok 店铺」完成 OAuth 授权，或由管理员点「新增授权店铺」手动录入。')}</p>`;
      return;
    }
    const rows = list.map(shop => {
      const meta = tkMetaOf('shop', shop.shopId) || {};
      const flag = countryFlag(shop.region);
      const country = shop.region ? (window.CountryNames ? window.CountryNames.countryLabel(shop.region) : shop.region) : '—';
      const siteText = `${flag ? `<span class="apps-flag" aria-hidden="true">${flag}</span>` : ''}${esc(country)}${shop.region ? ` <small>${esc(shop.region)}</small>` : ''}`;
      const sellerLine = [shop.sellerType || '', shop.regionGroup && shop.regionGroup !== 'ROW' ? shop.regionGroup : ''].filter(Boolean).join(' · ');
      const cipherCell = `${shop.cipherBound ? '已绑定' : '未绑定'}${shop.shopId && shop.cipherBound && isTikTokAdmin() ? ` <button type="button" class="apps-copy" data-tk-cipher="${esc(shop.shopId)}" title="复制完整 Cipher（仅管理员，操作写入日志）">复制Cipher</button>` : ''}`;
      const status = tkStatusFor('shop', shop);
      return `<tr>
        <td class="tk-col-shop">
          <div class="apps-shop-id-row">
            <code class="apps-id">${esc(shop.shopId || '')}</code>
            ${shop.shopId ? `<button type="button" class="apps-copy" data-copy-value="${esc(shop.shopId)}">${esc(t('copyId'))}</button>` : ''}
          </div>
          <div class="tk-sub">Cipher：${cipherCell}${sellerLine ? ` · ${esc(sellerLine)}` : ''}</div>
        </td>
        <td class="tk-col-site">${siteText}</td>
        <td class="tk-col-token"><code class="tk-masked" title="访问令牌已脱敏：页面不展示明文，仅展示 ****">********</code></td>
        <td class="tk-col-expires">${shop.tokenExpiresAt ? esc(formatDay(shop.tokenExpiresAt)) : '—'}${shop.updatedAt ? `<div class="tk-sub">${esc(t('updatedAtLabel', { date: formatDay(shop.updatedAt) }))}</div>` : ''}</td>
        <td class="tk-col-check">${tkCheckText(meta)}<div class="tk-state-line">${tkStatusChip(status)}</div></td>
        <td class="tk-col-remark">${esc(meta.remark || '—')}</td>
        <td class="tk-col-action">${tkActionButtons('shop', shop.shopId)}</td>
      </tr>`;
    }).join('');
    host.innerHTML = `<div class="tk-list-head"><strong>已授权店铺台账</strong><span>共 ${list.length} 家 · 异常置顶（红 &gt; 橙 &gt; 黄 &gt; 绿）</span>${addBtnHtml}</div>
      <div class="biz-table-hint">${esc(t('tableScrollHint'))}</div>
      <div class="tk-ledger-wrap" tabindex="0" role="region" aria-label="已授权店铺台账">
        <table class="tk-ledger-table tk-shop-ledger">
          <thead><tr>
            <th scope="col">店铺 / ShopID · Cipher</th>
            <th scope="col">站点</th>
            <th scope="col">访问令牌</th>
            <th scope="col">令牌到期时间</th>
            <th scope="col">连通检测结果 / 状态</th>
            <th scope="col">备注</th>
            <th scope="col">操作</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  /** 一次重画整个 TikTok 台账：顶部统计卡 + TikTok Shop 卡片内的单店台账列表。 */
  function renderTiktokLedger() {
    renderTiktokKpis();
    renderTiktokShopList(tkFilter('shop', TK.shopRows));
  }

  // 后台异步补名称：首次缺名称时最多补拉一次，避免循环刷新。
  let tiktokMetaFollowupDone = false;

  async function loadTiktok() {
    const state = document.getElementById('platformTiktokState');
    setState(state, 'off', t('checking'));
    // 配置清单与三条状态独立取、独立渲染 ——
    // 任何一条链路变慢都不把另外两张卡一起卡在「检查中…」。
    const configTask = request(`${API}/tiktok/config`).catch(() => null);
    const metaTask = request(`${API}/tiktok/ledger/meta`).catch(() => null);
    const shopTask = (async () => {
      const payload = await request(`${API}/tiktok/status`);
      const shops = payload.shops || [];
      const configured = Boolean(payload.credentialsConfigured);
      TK.shopRows = shops;
      setState(state, configured ? 'ready' : 'off', configured ? t('ready') : t('off'));
      const scope = document.getElementById('platformTiktokScope');
      if (scope) scope.textContent = payload.scope || '';
      // ★ 应用级卡片只说整体：授权了几家、凭据配了没有。
      //   区域组 / 卖家类型 / cipher 绑定是**每家店**的属性，
      //   放在这里会显示成「（无）」—— 读者会以为没配好，
      //   其实是那些属性在下面每一家店那一行里。
      renderRows(document.getElementById('platformTiktokDetail'), [
        [t('shops'), shops.length ? String(shops.length) : t('none')],
        [t('credential'), configured ? (payload.credentialLabel || '') : t('notConfigured')],
      ]);
      return { shops, configured };
    })().catch(error => {
      setState(state, 'error', t('error'));
      // ★ 店铺表可能已经是上次读到的真实绑定；状态失败时保留它。
      const shopHost = document.getElementById('platformTiktokShopList');
      if (!shopHost || !shopHost.querySelector('table')) {
        renderRows(document.getElementById('platformTiktokDetail'), [[t('token'), error.message]]);
      }
      return { shops: TK.shopRows, configured: false };
    });
    const marketingTask = Promise.all([
      request(`${API}/tiktok/marketing/status`).catch(() => null),
      configTask,
      metaTask,
    ]).then(([status, config, meta]) => {
      if (meta) applyLedgerMeta(meta);
      renderBusinessStatus(status, config, 'platformMarketingState', 'platformMarketingDetail');
      return status;
    }).catch(() => null);
    const accountTask = Promise.all([
      request(`${API}/tiktok/account/status`).catch(() => null),
      configTask,
      metaTask,
    ]).then(([status, config, meta]) => {
      if (meta) applyLedgerMeta(meta);
      renderBusinessStatus(status, config, 'platformAccountState', 'platformAccountDetail');
      return status;
    }).catch(() => null);

    const [shopResult, config, marketingStatus, accountStatus, metaPayload] = await Promise.all([
      shopTask, configTask, marketingTask, accountTask, metaTask,
    ]);
    if (metaPayload) applyLedgerMeta(metaPayload);
    // 总览条：三套凭据各授权了多少，一眼扫完，不用去三张卡里分别找。
    const overview = document.getElementById('platformTiktokOverview');
    if (overview) {
      const marketingCount = Number((marketingStatus && marketingStatus.advertiserCount)
        || (marketingStatus && Array.isArray(marketingStatus.advertisers) ? marketingStatus.advertisers.length : 0) || 0);
      const accountCountValue = Number((accountStatus && accountStatus.accountCount)
        || (accountStatus && Array.isArray(accountStatus.accounts) ? accountStatus.accounts.length : 0) || 0);
      const pills = [
        t('overviewShops', { count: shopResult.shops.length }),
        t('overviewAdvertisers', { count: marketingCount }),
        t('overviewAccounts', { count: accountCountValue }),
      ];
      overview.innerHTML = pills
        .map(text => `<span class="platform-overview-pill">${esc(text)}</span>`).join('');
      overview.classList.remove('hidden');
    }
    if (config) renderTiktokConfig(config);
    // 统计卡片 / 区块1 单店台账 / 底部汇总表 —— 都从同一份状态与台账补充信息画出来。
    renderTiktokLedger();
    // 打开页签时把「未检测 / 超过 6 小时未检」的凭证串行补跑连通检测，避免状态列长期停在「未检测」
    scheduleTikTokAutoCheck();
    // 名称 / 昵称是后端异步补全的：首屏可能还是空，2 秒后补拉一次即可显示（最多一次）。
    const needsMeta = (marketingStatus && Array.isArray(marketingStatus.advertisers)
      && marketingStatus.advertisers.some(item => !item.name))
      || (accountStatus && Array.isArray(accountStatus.accounts)
        && accountStatus.accounts.some(item => !item.displayName));
    if (needsMeta && !tiktokMetaFollowupDone) {
      tiktokMetaFollowupDone = true;
      setTimeout(() => { loadTiktok().catch(() => {}); }, 2000);
    }
    return true;
  }

  // ── TikTok 台账交互：连通检测 / 刷新 / 解绑 / 备注 / 日志 / Cipher 复制 / 导出 / 弹窗 ──
  function tkFormatTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return String(value);
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  /** TikTok 台账接口调用：不吞错误码，失败时把后端返回的 error 码带出来给弹窗展示。 */
  async function tkApi(path, options) {
    const response = await fetch(path, {
      headers: {
        accept: 'application/json',
        ...(options && options.body ? { 'content-type': 'application/json' } : {}),
      },
      ...options,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.message || payload.error || `HTTP ${response.status}`);
      error.code = payload.error || '';
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function ensureTikTokModals() {
    if (document.getElementById('tkDialogModal')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `      <div class="connections-backdrop auth-backdrop hidden" id="tkDialogModal">
        <div class="connections-modal auth-logs-modal" role="dialog" aria-modal="true" aria-labelledby="tkDialogTitle">
          <div class="connections-head">
            <div><h2 id="tkDialogTitle">操作</h2><p id="tkDialogSub"></p></div>
            <button type="button" class="connections-close" data-tk-dialog-close aria-label="关闭">✕</button>
          </div>
          <div class="auth-manage-body" id="tkDialogBody"></div>
        </div>
      </div>`;
    while (wrap.firstElementChild) document.body.appendChild(wrap.firstElementChild);
  }

  function tkDialog(title, sub, html) {
    ensureTikTokModals();
    const modal = document.getElementById('tkDialogModal');
    if (!modal) return;
    const titleNode = document.getElementById('tkDialogTitle');
    const subNode = document.getElementById('tkDialogSub');
    const bodyNode = document.getElementById('tkDialogBody');
    if (titleNode) titleNode.textContent = title || '操作';
    if (subNode) subNode.textContent = sub || '';
    if (bodyNode) bodyNode.innerHTML = html || '';
    modal.classList.remove('hidden');
  }

  function closeTikTokDialog() {
    const modal = document.getElementById('tkDialogModal');
    if (modal) modal.classList.add('hidden');
    // 弹窗里可能出现凭据输入框（新增授权店铺）：关闭即清空 DOM，明文不残留
    const body = document.getElementById('tkDialogBody');
    if (body) body.innerHTML = '';
  }

  function tkKindLabel(kind) {
    return kind === 'shop' ? '店铺' : (kind === 'advertiser' ? '广告账户' : '达人账号');
  }

  async function tkOpenLogs(kind, id) {
    tkDialog('操作日志', `${tkKindLabel(kind)} ${id} · 最近 60 条（来自台账操作日志表）`, '<p class="biz-empty">加载中…</p>');
    try {
      const payload = await tkApi(`${API}/tiktok/ledger/logs?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`);
      const logs = Array.isArray(payload.logs) ? payload.logs : [];
      const html = logs.length
        ? `<ul class="auth-logs-list">${logs.map(item => `<li><time>${esc(tkFormatTime(item.createdAt))}</time><strong>${esc(item.action || '')}</strong><span>${esc([item.actor ? `操作人 ${item.actor}` : '', item.result ? `结果 ${item.result}` : '', item.detail || ''].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>`
        : '<p class="biz-empty">该账户暂无操作记录。</p>';
      tkDialog('操作日志', `${tkKindLabel(kind)} ${id} · 最近 60 条（来自台账操作日志表）`, html);
    } catch (error) {
      tkDialog('操作日志', String(id), `<p class="biz-inline-error">读取日志失败${error.code ? `（${esc(error.code)}）` : ''}：${esc(error.message)}</p>`);
    }
  }

  function tkOpenRemark(kind, id) {
    if (!isTikTokAdmin()) { showTikTokToast('仅管理员可以编辑备注', 'error'); return; }
    const meta = tkMetaOf(kind, id) || {};
    const tagField = kind === 'advertiser'
      ? `<label class="tk-field"><span>权限标签（默认「只读报表权限」：连通检测只验证了可读账户信息）</span>
           <select id="tkRemarkTag" class="auth-select">
             <option value="只读报表权限"${meta.permissionTag === '报表+投放权限' ? '' : ' selected'}>只读报表权限</option>
             <option value="报表+投放权限"${meta.permissionTag === '报表+投放权限' ? ' selected' : ''}>报表+投放权限</option>
           </select></label>`
      : '';
    tkDialog('编辑备注', `${tkKindLabel(kind)} ${id}`, `
      <div class="tk-form">
        ${tagField}
        <label class="tk-field"><span>备注（最多 200 字）</span>
          <textarea id="tkRemarkText" rows="3" maxlength="200" placeholder="例如：马来西亚主店 / 只投短视频 / 待运营确认">${esc(meta.remark || '')}</textarea>
        </label>
        <div class="tk-form-actions">
          <button type="button" class="auth-action primary" data-tk-remark-save="${esc(kind)}" data-tk-id="${esc(id)}">保存备注</button>
          <button type="button" class="auth-action" data-tk-dialog-close>取消</button>
        </div>
      </div>`);
  }

  function tkOpenUnbind(kind, id) {
    if (!isTikTokAdmin()) { showTikTokToast('仅管理员可以解绑凭证', 'error'); return; }
    tkDialog('确认解绑', `${tkKindLabel(kind)} ${id}`, `
      <div class="tk-form">
        <p class="tk-form-warn">解绑只删除本系统保存的令牌记录（平台侧授权需到 TikTok 开放平台后台撤销）。解绑后该账户从台账中移除，操作不可撤销。</p>
        <div class="tk-form-actions">
          <button type="button" class="auth-action danger" data-tk-unbind-confirm="${esc(kind)}" data-tk-id="${esc(id)}">确认解绑</button>
          <button type="button" class="auth-action" data-tk-dialog-close>取消</button>
        </div>
      </div>`);
  }

  async function tkDoCheck(kind, id) {
    showTikTokToast(`正在检测 ${id} …`, 'info');
    try {
      const result = await tkApi(`${API}/tiktok/ledger/check`, { method: 'POST', body: JSON.stringify({ kind, id }) });
      if (result.meta) {
        TK.meta[kind] = TK.meta[kind] || {};
        TK.meta[kind][String(id)] = result.meta;
      }
      showTikTokToast(result.ok ? `连通检测成功：${result.result}` : `连通检测失败：${result.result}`, result.ok ? 'ok' : 'error');
      tkDialog('连通检测结果', `${tkKindLabel(kind)} ${id} · 耗时 ${result.elapsedMs || 0}ms`, `
        <div class="tk-form">
          <div class="tk-result ${result.ok ? 'is-ok' : 'is-error'}">
            <strong>${result.ok ? '✓ 连通成功' : '✕ 连通失败'}</strong>
            <span>结果：${esc(result.result || '')}</span>
            ${result.code ? `<span>错误码：${esc(String(result.code))}</span>` : ''}
            ${result.message ? `<span>原因：${esc(result.message)}</span>` : ''}
            <span>检测时间：${esc(tkFormatTime(result.checkedAt))}</span>
          </div>
          <p class="biz-empty">检测结果已回写台账：403 记为「连通异常」（橙），401 记为「已过期/平台撤销」（红）。</p>
        </div>`);
      await loadTiktok();
    } catch (error) {
      showTikTokToast(`连通检测失败：${error.message}`, 'error');
      tkDialog('连通检测结果', String(id), `<div class="tk-form"><div class="tk-result is-error"><strong>✕ 请求失败</strong>${error.code ? `<span>错误码：${esc(error.code)}</span>` : ''}<span>原因：${esc(error.message)}</span></div></div>`);
    }
  }

  async function tkDoRefresh(kind, id) {
    showTikTokToast(`正在刷新 ${id} 的令牌 …`, 'info');
    try {
      const result = await tkApi(`${API}/tiktok/ledger/refresh`, { method: 'POST', body: JSON.stringify({ kind, id }) });
      if (result.ok) {
        showTikTokToast(result.skipped ? (result.message || '该账户无需刷新') : '刷新成功', result.skipped ? 'info' : 'ok');
      } else {
        showTikTokToast(`刷新失败：${result.message || ''}`, 'error');
        tkDialog('刷新令牌失败', `${tkKindLabel(kind)} ${id}`, `
          <div class="tk-form">
            <div class="tk-result is-error">
              <strong>✕ 刷新失败</strong>
              ${result.code ? `<span>错误码：${esc(String(result.code))}</span>` : ''}
              <span>原因：${esc(result.message || '')}</span>
            </div>
            <p class="biz-empty">如果错误码指向令牌失效 / 撤销，请点「重新授权」；普通网络抖动可稍后重试。</p>
          </div>`);
      }
      await loadTiktok();
    } catch (error) {
      showTikTokToast(`刷新失败：${error.message}`, 'error');
      await loadTiktok();
    }
  }

  async function tkRefreshAll() {
    if (TK.busy) return;
    const targets = [];
    TK.shopRows.forEach(shop => targets.push({ kind: 'shop', id: shop.shopId }));
    TK.adRows.forEach(advertiser => targets.push({ kind: 'advertiser', id: advertiser.advertiserId }));
    TK.accountRows.forEach(account => targets.push({ kind: 'account', id: account.openId }));
    if (!targets.length) { showTikTokToast('没有可检测的 TikTok 凭证', 'info'); return; }
    TK.busy = true;
    const button = document.getElementById('tkRefreshAll');
    if (button) button.disabled = true;
    let ok = 0;
    let failed = 0;
    // 逐条串行：尊重平台限流，不并发轰炸。
    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index];
      showTikTokToast(`刷新全部状态：${index + 1}/${targets.length} 连通检测中…`, 'info');
      try {
        const result = await tkApi(`${API}/tiktok/ledger/check`, { method: 'POST', body: JSON.stringify(target) });
        if (result.ok) ok += 1;
        else failed += 1;
      } catch (_error) { failed += 1; }
    }
    TK.busy = false;
    if (button) button.disabled = false;
    showTikTokToast(`刷新全部状态完成：连通 ${ok} 条，异常 ${failed} 条`, failed ? 'error' : 'ok');
    await loadTiktok();
  }

  function exportTiktokLedger() {
    const header = ['凭证类型', '账户ID', '名称', '站点', '卖家类型/权限标签', '令牌到期时间', '授权状态', '连通检测结果', '备注'];
    const lines = [header.map(csvCell).join(',')];
    const kind = TK.kind || 'shop';
    let rows = [];
    if (kind === 'shop') {
      rows = tkFilter('shop', TK.shopRows);
      for (const shop of rows) {
        const meta = tkMetaOf('shop', shop.shopId) || {};
        lines.push([
          'TikTok 店铺', shop.shopId, shop.shopName || '', shop.region || '', shop.sellerType || '',
          shop.tokenExpiresAt ? formatDay(shop.tokenExpiresAt) : '',
          tkStatusFor('shop', shop).label, meta.checkResult || '未检测', meta.remark || '',
        ].map(csvCell).join(','));
      }
    } else if (kind === 'advertiser') {
      rows = tkFilter('advertiser', TK.adRows);
      for (const advertiser of rows) {
        const meta = tkMetaOf('advertiser', advertiser.advertiserId) || {};
        lines.push([
          'TikTok 广告BC账户', advertiser.advertiserId, advertiser.name || '', advertiser.country || '', meta.permissionTag || '只读报表权限',
          advertiser.expiresAt ? formatDay(advertiser.expiresAt) : '长期有效',
          tkStatusFor('advertiser', advertiser).label, meta.checkResult || '未检测', meta.remark || '',
        ].map(csvCell).join(','));
      }
    } else {
      rows = tkFilter('account', TK.accountRows);
      for (const account of rows) {
        const meta = tkMetaOf('account', account.openId) || {};
        lines.push([
          'TikTok 达人账号', account.openId, account.displayName || '', '',
          (Array.isArray(account.missingScopes) && account.missingScopes.length) ? `缺失 ${account.missingScopes.join(' ')}` : '权限完整',
          account.expiresAt ? formatDay(account.expiresAt) : '',
          tkStatusFor('account', account).label, meta.checkResult || '未检测', meta.remark || '',
        ].map(csvCell).join(','));
      }
    }
    const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `TikTok授权台账-${formatDay(new Date().toISOString())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showTikTokToast(`已导出 ${rows.length} 条 TikTok 凭证台账`, 'ok');
  }

  // ── 自动补检：打开页签时，把「未检测」或超过 6 小时未检测的凭证串行跑一遍连通检测 ──
  const TK_CHECK_STALE_MS = 6 * 3600 * 1000;

  function tkStaleTargets() {
    const now = Date.now();
    const targets = [];
    const push = (kind, id) => {
      if (!id) return;
      const key = `${kind}:${id}`;
      const meta = tkMetaOf(kind, id) || {};
      const checked = meta.checkedAt ? new Date(meta.checkedAt).getTime() : 0;
      // 旧版把 Node 的原始报错直接落库（只有一句 fetch failed），看不出原因；
      // 这类历史记录当作过期，打开页签时自动重跑一次，把「网络不可达」等可读原因写回去。
      const legacyRawError = Boolean(meta.checkResult) && meta.checkResult !== '连通成功'
        && /^(fetch failed|failed to fetch|networkerror|load failed)$/i.test(String(meta.checkMessage || '').trim());
      if (!legacyRawError && Number.isFinite(checked) && checked && now - checked < TK_CHECK_STALE_MS) return;
      // 本次会话已经试过的（哪怕网络失败没写回台账）不反复重试，避免失败时循环请求
      if (TK.autoTried[key]) return;
      targets.push({ kind, id: String(id), key });
    };
    TK.shopRows.forEach(shop => push('shop', shop.shopId));
    TK.adRows.forEach(ad => push('advertiser', ad.advertiserId));
    TK.accountRows.forEach(account => push('account', account.openId));
    return targets;
  }

  async function runTikTokAutoCheck() {
    if (TK.autoChecking || TK.busy) return;
    const targets = tkStaleTargets();
    if (!targets.length) return;
    TK.autoChecking = true;
    const stamp = Date.now();
    targets.forEach(target => { TK.autoTried[target.key] = stamp; });
    let ok = 0;
    let failed = 0;
    try {
      for (let index = 0; index < targets.length; index += 1) {
        // 用户离开了平台接入页签就停手，不在后台继续打平台接口
        if (!document.getElementById('tiktokToast')) break;
        const target = targets[index];
        showTikTokToast(`自动连通检测中 ${index + 1}/${targets.length}（${tkKindLabel(target.kind)} ${target.id}）…`, 'info');
        try {
          const result = await tkApi(`${API}/tiktok/ledger/check`, { method: 'POST', body: JSON.stringify({ kind: target.kind, id: target.id }) });
          if (result && result.meta) {
            TK.meta[target.kind] = TK.meta[target.kind] || {};
            TK.meta[target.kind][String(target.id)] = result.meta;
          }
          if (result && result.ok) ok += 1; else failed += 1;
        } catch (_error) {
          failed += 1;
        }
      }
    } finally {
      TK.autoChecking = false;
    }
    showTikTokToast(`自动连通检测完成：成功 ${ok} 条${failed ? `，异常 ${failed} 条` : ''}`, failed ? 'error' : 'ok');
    renderTiktokLedger();
  }

  function scheduleTikTokAutoCheck() {
    // 稍等一拍，避免和首屏渲染抢带宽
    setTimeout(() => { runTikTokAutoCheck().catch(() => {}); }, 600);
  }

  // ── 管理员：手动新增授权店铺 ──
  function tkToLocalInputValue(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (!Number.isFinite(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function tkOpenAddShop() {
    if (!isTikTokAdmin()) { showTikTokToast('仅管理员可以新增授权店铺', 'error'); return; }
    const defaultExpires = tkToLocalInputValue(new Date(Date.now() + 7 * 24 * 3600 * 1000));
    tkDialog('新增授权店铺', '手动录入已授权的店铺凭据 · 先向平台校验通过，才加密写入令牌表', `
      <div class="tk-form" autocomplete="off">
        <p class="tk-form-note">适用于在其它渠道已拿到店铺凭据的场景（如 TikTok Shop Partner Center 或其它系统）。<br>普通授权请直接点【连接 TikTok 店铺】走 OAuth。凭据加密存入令牌表，不回显、不写日志。</p>
        <div class="tk-form-grid">
          <label class="tk-field"><span>店铺 ShopID *</span>
            <input id="tkAddShopId" type="text" inputmode="numeric" maxlength="25" placeholder="例如 7494571248313010153" autocomplete="off" /></label>
          <label class="tk-field"><span>站点 *</span>
            <select id="tkAddRegion">
              <option value="MY">🇲🇾 MY 马来西亚</option>
              <option value="TH">🇹🇭 TH 泰国</option>
              <option value="ID">🇮🇩 ID 印度尼西亚</option>
              <option value="SG">🇸🇬 SG 新加坡</option>
            </select></label>
          <label class="tk-field"><span>卖家类型 *</span>
            <select id="tkAddSellerType">
              <option value="LOCAL">LOCAL 本土店</option>
              <option value="CROSS_BORDER">CROSS_BORDER 跨境店</option>
            </select></label>
          <label class="tk-field"><span>令牌到期时间 *</span>
            <input id="tkAddExpires" type="datetime-local" value="${esc(defaultExpires)}" /></label>
        </div>
        <label class="tk-field"><span>Shop Cipher *</span>
          <input id="tkAddCipher" type="text" maxlength="256" placeholder="该店铺的 shop_cipher（与 ShopID 成对）" autocomplete="off" /></label>
        <label class="tk-field"><span>Access Token *</span>
          <input id="tkAddAccessToken" type="text" maxlength="2048" placeholder="访问令牌 access_token" autocomplete="off" /></label>
        <label class="tk-field"><span>Refresh Token *</span>
          <input id="tkAddRefreshToken" type="text" maxlength="2048" placeholder="刷新令牌 refresh_token" autocomplete="off" /></label>
        <div class="tk-result is-error hidden" id="tkAddShopError" role="alert"></div>
        <div class="tk-form-actions">
          <button type="button" class="auth-action primary" data-tk-add-shop-submit="1">校验并新增</button>
          <button type="button" class="auth-action" data-tk-dialog-close="1">取消</button>
        </div>
      </div>`);
  }

  function tkAddShopError(message) {
    const node = document.getElementById('tkAddShopError');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('hidden', !message);
  }

  async function tkSubmitAddShop(button) {
    const valueOf = id => String((document.getElementById(id) || {}).value || '').trim();
    const expiresRaw = valueOf('tkAddExpires');
    const payload = {
      shopId: valueOf('tkAddShopId'),
      region: valueOf('tkAddRegion'),
      sellerType: valueOf('tkAddSellerType'),
      shopCipher: valueOf('tkAddCipher'),
      accessToken: valueOf('tkAddAccessToken'),
      refreshToken: valueOf('tkAddRefreshToken'),
      expiresAt: expiresRaw ? new Date(expiresRaw).toISOString() : '',
    };
    if (!/^\d{5,25}$/.test(payload.shopId)) { tkAddShopError('店铺 ShopID 应为 5~25 位数字'); return; }
    if (!payload.shopCipher) { tkAddShopError('请填写 Shop Cipher'); return; }
    if (!payload.accessToken) { tkAddShopError('请填写 Access Token'); return; }
    if (!payload.refreshToken) { tkAddShopError('请填写 Refresh Token'); return; }
    if (!payload.expiresAt) { tkAddShopError('请填写令牌到期时间'); return; }
    tkAddShopError('');
    if (button) button.disabled = true;
    try {
      const result = await tkApi(`${API}/tiktok/ledger/shop`, { method: 'POST', body: JSON.stringify(payload) });
      const check = result.check || {};
      closeTikTokDialog();
      if (check.ok) {
        showTikTokToast(`已新增授权店铺 ${result.id}，连通检测通过`, 'ok');
      } else {
        showTikTokToast(`已新增授权店铺 ${result.id}，但连通检测未通过：${check.result || ''}`, 'error');
        tkDialog('连通检测结果', `店铺 ${result.id} 已保存`, `
          <div class="tk-form">
            <div class="tk-result is-error">
              <strong>✕ 连通失败</strong>
              <span>结果：${esc(check.result || '')}</span>
              ${check.code ? `<span>错误码：${esc(String(check.code))}</span>` : ''}
              ${check.message ? `<span>原因：${esc(check.message)}</span>` : ''}
            </div>
            <p class="biz-empty">店铺已写入令牌表并回写本次检测结果；可点该行「连通检测」重试，或「重新授权」刷新凭据。</p>
          </div>`);
      }
      await loadTiktok();
    } catch (error) {
      if (button) button.disabled = false;
      const message = `新增授权店铺失败${error.code ? `（${error.code}）` : ''}：${error.message}`;
      tkAddShopError(message);
      showTikTokToast(message, 'error');
    }
  }

  /** 复制按钮：4 个字符的 ID 列也能一键带走，不用自己拖选。 */
  function copyButtonHtml(value) {
    if (!value) return '';
    return `<button type="button" class="apps-copy" data-copy-value="${esc(value)}">${esc(t('copyId'))}</button>`;
  }

  /** 业务线表格列头：与 Shop 台账一致，用表头标清每一列，值行不再重复贴字段名。 */
  function bizTableHeadHtml(isMarketing) {
    const heads = isMarketing
      ? ['广告账户', t('advertiserStores'), t('authorizedAt'), t('accessTokenLabel'), '绑定广告子账户数量', '权限标签', '连通检测结果', '备注', t('lastRefreshLabel'), '操作']
      : ['账号', t('authorizedAt'), t('lastRefreshLabel'), t('refreshTokenExpiresLabel'), t('accessTokenLabel'), '连通检测结果', t('scopesLabel'), '备注', '操作'];
    return `<thead><tr>${heads.map((head, index) => `<th scope="col"${index === 0 ? ' class="biz-col-account"' : ''}>${esc(head)}</th>`).join('')}</tr></thead>`;
  }

  /** 表格外壳：列多时横向滚动（首列吸附），避免把列挤成一条缝。 */
  function bizTableOpenHtml(isMarketing) {
    return `<div class="biz-table-shell"><div class="biz-table-hint">${esc(t('tableScrollHint'))}</div><div class="biz-table-wrap" tabindex="0" role="region" aria-label="${esc(isMarketing ? t('marketingName') : t('accountName'))}"><table class="biz-table ${isMarketing ? 'is-marketing' : 'is-account'}">${bizTableHeadHtml(isMarketing)}<tbody>`;
  }

  /** 单格：默认转义；opts.html 直出（状态徽标等），opts.cls 追加类名。 */
  function bizCell(name, value, opts) {
    const o = opts || {};
    const text = String(value == null ? '' : value);
    const cls = o.cls ? ` class="${o.cls}"` : '';
    const title = o.html ? '' : ` title="${esc(text)}"`;
    return `<td${cls} data-label="${esc(name)}"${title}>${o.html ? text : esc(text)}</td>`;
  }

  /** 一条业务线里、单个营销广告账户的一行：账户 / 名称 / 授权 / 令牌 / 子账户数 / 权限标签 / 连通结果 / 备注 / 操作。 */
  function marketingAccountHtml(advertiser, meta) {
    const id = String(advertiser.advertiserId || '');
    const label = advertiser.name || advertiser.advertiserName || '';
    const nameText = [label, advertiser.country || ''].filter(Boolean).join(' · ') || id;
    const tokenText = advertiser.expiresAt
      ? t('tokenAutoRenew', { date: formatDay(advertiser.expiresAt) })
      : t('tokenLongLived');
    const m = meta || tkMetaOf('advertiser', advertiser.advertiserId) || {};
    const status = tkStatusOf('advertiser', advertiser, m);
    const subAccounts = m.subAccounts === null || m.subAccounts === undefined ? '未检测' : `${m.subAccounts} 个`;
    const permissionTag = m.permissionTag || '只读报表权限';
    const cells = [
      bizCell(t('advertiserStores'), nameText),
      bizCell(t('authorizedAt'), advertiser.updatedAt ? formatDay(advertiser.updatedAt) : '—'),
      bizCell(t('accessTokenLabel'), tokenText),
      bizCell('绑定广告子账户数量', subAccounts),
      bizCell('权限标签', permissionTag),
      bizCell('连通检测结果', tkCheckText(m), { html: true }),
      bizCell('备注', m.remark || '—', { cls: 'biz-col-note' }),
      bizCell(t('lastRefreshLabel'), advertiser.lastRefreshAt ? formatDay(advertiser.lastRefreshAt) : '—'),
    ].join('');
    const notes = [
      advertiser.refreshError ? `<div class="biz-inline-error">${esc(String(advertiser.refreshError).slice(0, 120))}</div>` : '',
      m.checkResult === '调用报错403' ? `<div class="biz-warn is-warn"><strong>连通异常（403）</strong><span>令牌可能仍在有效期内，但 BC 后台已回收该子账户 / 接口权限${m.checkMessage ? `：${esc(m.checkMessage)}` : ''}。请到 BC 后台核对权限后重新授权。</span></div>` : '',
      m.checkResult && m.checkResult !== '连通成功' && m.checkResult !== '未检测' && m.checkResult !== '调用报错403'
        ? `<div class="biz-warn ${m.checkResult === '调用报错401' ? 'is-error' : 'is-warn'}"><strong>${esc(m.checkResult)}${m.checkedAt ? ` · ${esc(formatDay(m.checkedAt))}` : ''}</strong><span>${esc(m.checkMessage || '接口调用失败，请稍后重试')}</span></div>`
        : '',
    ].filter(Boolean).join('');
    return `<tr class="biz-account-row" data-tk-row="advertiser:${esc(id)}">
      <td class="biz-col-account">
        <span class="biz-account-id"><code>${esc(id)}</code>${copyButtonHtml(id)}</span>
        <div class="biz-status-cell">${tkStatusChip(status)}</div>
      </td>
      ${cells}
      <td class="biz-col-actions">${tkActionButtons('advertiser', advertiser.advertiserId)}</td>
    </tr>${notes ? `<tr class="biz-detail-row"><td colspan="10">${notes}</td></tr>` : ''}`;
  }

  /** 一条业务线里、单个自有账号的一行：账号 / 授权 / 刷新与令牌 / 连通结果 / 授权范围 / 备注 / 操作。 */
  function accountAccountHtml(account, meta) {
    const label = account.displayName || account.openId || '';
    const m = meta || tkMetaOf('account', account.openId) || {};
    const status = tkStatusOf('account', account, m);
    const scopes = Array.isArray(account.scopes) ? account.scopes : [];
    const missing = Array.isArray(account.missingScopes) ? account.missingScopes : [];
    // scope 可视化标签：绿色=已获取，红色=缺失；hover 显示该 scope 对应的下游报表影响。
    // 格子宽度有限：chip 用短名（完整含义在 hover 的 Tooltip 里），6 个标签两行内排完，
    // 不再把「授权范围」列撑成四五行、整行高度全是空白。
    const scopeShort = {
      'user.info.basic': '基础档案',
      'video.list': '作品列表',
      'user.info.stats': '粉丝数据',
      'user.insights': '流量洞察',
      'video.insights': '短视频数据',
    };
    const scopeChips = scopes.length
      ? TK_SCOPES.map(def => {
        const granted = scopes.includes(def.key) && !missing.includes(def.key);
        const tip = `${def.key} · ${granted ? '已获取' : '缺失'}｜下游报表影响：${def.impact}`;
        return `<span class="biz-scope${granted ? ' is-granted' : ' is-missing'}" title="${esc(tip)}">${granted ? '✓' : '✕'} ${esc(scopeShort[def.key] || def.label)}</span>`;
      }).join('')
      : `<span class="biz-scope is-missing">${esc(t('scopeGapNone'))}</span>`;
    const cells = [
      bizCell(t('authorizedAt'), account.updatedAt ? formatDay(account.updatedAt) : '—'),
      bizCell(t('lastRefreshLabel'), account.lastRefreshAt ? formatDay(account.lastRefreshAt) : '—'),
      bizCell(t('refreshTokenExpiresLabel'), account.refreshExpiresAt ? formatDay(account.refreshExpiresAt) : '—'),
      bizCell(t('accessTokenLabel'), account.expiresAt ? t('tokenAutoRenew', { date: formatDay(account.expiresAt) }) : '—'),
      bizCell('连通检测结果', tkCheckText(m), { html: true }),
      bizCell(t('scopesLabel'), `<div class="biz-scopes">${scopeChips}</div>`, { html: true, cls: 'biz-col-scopes' }),
      bizCell('备注', m.remark || '—', { cls: 'biz-col-note' }),
    ].join('');
    // 权限缺口只在卡片底部那条橙色告警里说一次（带「重新授权」入口）；
    // 行内不再重复同一句红字，避免表格下方多出一整行空白。
    const notes = [
      account.refreshError ? `<div class="biz-inline-error">${esc(String(account.refreshError).slice(0, 120))}</div>` : '',
      m.checkResult && m.checkResult !== '连通成功' && m.checkResult !== '未检测'
        ? `<div class="biz-warn ${m.checkResult === '调用报错401' ? 'is-error' : 'is-warn'}"><strong>${esc(m.checkResult)}${m.checkedAt ? ` · ${esc(formatDay(m.checkedAt))}` : ''}</strong><span>${esc(m.checkMessage || '接口调用失败，请稍后重试')}</span></div>`
        : '',
    ].filter(Boolean).join('');
    return `<tr class="biz-account-row" data-tk-row="account:${esc(String(account.openId || ''))}">
      <td class="biz-col-account">
        <div class="biz-account-line">
          <strong class="biz-account-name" title="${esc(label)}">${esc(label)}</strong>
          <span class="biz-account-status">${tkStatusChip(status)}</span>
        </div>
        <span class="biz-account-id" title="${esc(account.openId || '')}"><code>${esc(account.openId || '')}</code>${copyButtonHtml(account.openId)}</span>
      </td>
      ${cells}
      <td class="biz-col-actions">${tkActionButtons('account', account.openId)}</td>
    </tr>${notes ? `<tr class="biz-detail-row"><td colspan="9">${notes}</td></tr>` : ''}`;
  }

  /** 业务线卡片内部的 HTML：凭据摘要 + 每个已授权账户 + 权限/刷新告警。 */
  function businessDetailHtml({ isMarketing, configured, items, count, connected, refreshBroken, hasGap }) {
    const meta = `<div class="biz-meta">
      <span class="biz-meta-item"><span>${esc(t('credential'))}</span><strong class="${configured ? '' : 'is-off'}">${esc(configured ? t('configuredYes') : t('notConfigured'))}</strong></span>
      <span class="biz-meta-item"><span>${esc(isMarketing ? t('advertisers') : t('accounts'))}</span><strong>${esc(String(count))}</strong></span>
    </div>`;
    if (!connected || !items.length) {
      const empty = isMarketing ? t('noAdvertisers') : t('noAccounts');
      return meta + `<p class="biz-empty">${esc(empty)}</p>`;
    }
    const cards = items.map(item => (isMarketing
      ? marketingAccountHtml(item, tkMetaOf('advertiser', item && item.advertiserId))
      : accountAccountHtml(item, tkMetaOf('account', item && item.openId)))).join('');
    let warning = '';
    if (isMarketing && refreshBroken) {
      const failures = items
        .filter(item => item && item.refreshError)
        .map(item => `${item.name || item.advertiserId || ''}: ${String(item.refreshError).slice(0, 80)}`)
        .join('；');
      warning = `<div class="biz-warn is-error">
        <strong>${esc(t('needsReauth'))}</strong>
        <span>${esc(failures)}</span>
      </div>`;
    }
    if (!isMarketing && hasGap) {
      const firstGap = items.find(item => item && Array.isArray(item.missingScopes) && item.missingScopes.length > 0) || {};
      const granted = Array.isArray(firstGap.scopes) && firstGap.scopes.length
        ? firstGap.scopes.join(', ') : t('scopeGapNone');
      const missing = Array.isArray(firstGap.missingScopes) ? firstGap.missingScopes.join(', ') : '';
      const shortMissing = Array.isArray(firstGap.missingScopes) ? firstGap.missingScopes : [];
      warning = `<div class="biz-warn is-warn">
        <strong>${esc(t('scopeGapTitle'))}</strong>
        <span title="${esc(t('scopeGapBody', { scopes: granted, missing }))}">${esc(tkScopeGapText(shortMissing))}</span>
        <button type="button" class="apps-connect" data-business-reauth="account">${esc(t('reauth'))}</button>
      </div>`;
    }
    const table = cards
      ? `${bizTableOpenHtml(isMarketing)}${cards}</tbody></table></div></div>`
      : '';
    return meta + `<div class="biz-accounts">${table}</div>` + warning;
  }

  /**
   * 渲染一条「业务线」（Marketing 或 Accounts）的连接状态与详情。
   *
   * status 接口返回 { configured, advertiserCount/accountCount, ... }；
   * configured 来自服务端有没有配 app_id/client_id，count 是已授权账户数 ——
   * 两者分开显示：配了凭据 ≠ 已授权账户，读者最容易被这一点绕晕。
   *
   * @param {object|null} status  /tiktok/marketing/status 或 /tiktok/account/status 的返回
   * @param {object|null} config  /tiktok/config 的返回（取对应块的 ready）
   * @param {string} stateId  状态徽标 DOM id
   * @param {string} detailId 详情容器 DOM id
   */
  function renderBusinessStatus(status, config, stateId, detailId) {
    const state = document.getElementById(stateId);
    const isMarketing = detailId === 'platformMarketingDetail';
    const key = isMarketing ? 'marketing' : 'account';
    const ready = Boolean(config && config[key] && config[key].ready);
    const configured = Boolean(status && status.configured) || ready;
    const items = status
      ? (isMarketing
        ? (Array.isArray(status.advertisers) ? status.advertisers : [])
        : (Array.isArray(status.accounts) ? status.accounts : []))
      : [];
    const count = Number((status && (isMarketing ? status.advertiserCount : status.accountCount)) || items.length || 0);
    const connected = configured && count > 0;
    const refreshBroken = items.some(item => item && item.refreshError);
    const scopeGaps = isMarketing
      ? []
      : items.filter(item => item && Array.isArray(item.missingScopes) && item.missingScopes.length > 0);
    const hasGap = scopeGaps.length > 0;
    // 台账里回写的连通检测结果：401 → 红（已过期/撤销）；403 / 其他异常 → 橙（连通异常）。
    const metaOfItem = item => (isMarketing
      ? tkMetaOf('advertiser', item && item.advertiserId)
      : tkMetaOf('account', item && item.openId)) || {};
    const meta401 = items.some(item => metaOfItem(item).checkResult === '调用报错401');
    const meta403 = !meta401 && items.some(item => {
      const result = metaOfItem(item).checkResult;
      return Boolean(result) && result !== '连通成功' && result !== '未检测' && result !== '调用报错401';
    });
    if (isMarketing) TK.adRows = items;
    else TK.accountRows = items;
    let tone = configured ? 'pending' : 'off';
    let label = configured ? t('pending') : t('off');
    if (refreshBroken || meta401) { tone = 'error'; label = t('needsReauth'); }
    else if (connected && hasGap) { tone = 'orange'; label = t('accessIncomplete'); }
    else if (connected && meta403) { tone = 'orange'; label = '连通异常'; }
    else if (connected) {
      tone = 'ready';
      label = isMarketing ? t('marketingConnected', { count }) : t('accountConnected', { count });
    }
    setState(state, tone, label);
    const host = document.getElementById(detailId);
    if (host) {
      host.innerHTML = businessDetailHtml({
        isMarketing, configured, items, count, connected, refreshBroken, hasGap,
      });
    }
    // 连上以后主按钮改成次要样式「重新授权」；权限缺口/刷新失败时高亮提醒。
    const button = document.getElementById(isMarketing ? 'platformMarketingConnect' : 'platformAccountConnect');
    if (button) {
      button.textContent = connected ? t('reauth') : (isMarketing ? t('marketingConnect') : t('accountConnect'));
      button.classList.toggle('is-reauth', connected && !refreshBroken && !hasGap && !meta401 && !meta403);
      button.classList.toggle('needs-reauth', connected && (refreshBroken || hasGap || meta401 || meta403));
      // 已连接后卡片头部右上角已有「新增授权」（同一个 data-business-reauth 入口，转发到本按钮）；
      // 底部这一行不再单独挂一枚孤零零的「重新授权」，省掉一整行空白。
      // 按钮仍留在 DOM 里（只是父容器隐藏），点击转发与文字状态照常工作。
      const actions = button.parentElement;
      if (actions && actions.classList.contains('platform-actions')) {
        actions.classList.toggle('hidden', connected);
      }
    }
  }

  /**
   * The applications beyond the shop side, one line each.
   *
   * The state says three things: whether the partner's credentials are
   * set here at all, whether this shop has been authorized for it, and
   * whether it is worth authorizing — an application that has not gone
   * live on the platform cannot be, whatever is set here.
   */
  /**
   * The little badge that says how an application stands.
   */
  function stateBadge(label, tone) {
    return `<span class="platform-state ${esc(tone)}"><span class="dot"></span>`
      + `<span class="label">${esc(label)}</span></span>`;
  }

  /**
   * Every shop this system knows about, and how it is bound.
   *
   * ★ 这是「绑定的店铺」的全貌 —— 一家店是谁、在哪个国家哪个品牌、
   *   用什么币种和时区、数据是从 API 来的还是只能手工导入、
   *   授权有没有建起来。
   * ★ 点一行，下面那张应用表就跳到这家店的行上 —— 两张表说的是
   *   同一批店，一上一下，不必自己对着 shop_id 找。
   */
  /**
   * Every application, for every shop, in one table.
   *
   * The rows are shop by shop and application by application, so that a
   * reader can see at a glance which shop is missing which connection
   * without having to pick a shop first and read one application at a
   * time.
   *
   * The columns are the country, the shop, the application, what it
   * covers, whether it is authorized, and the door to make it so.
   */
  /**
   * The shop connections of the Shopee side.
   *
   * Brand Portal, ERP, the videos and the livestreams are each
   * authorized shop by shop. The reading comes from the same place the
   * panel over the application uses, so the two cannot drift apart.
   */
  /**
   * 那张卡片区不再单独渲染。
   *
   * ★ 它说的内容（ERP、Brand Portal、视频、直播）现在都在下面那张表里 ——
   *   同一批店铺、两套展示，读的人得自己在心里把它们对上。
   * ★ 状态本身还在读（loadShopeeApps 会读那个接口），只是不再画一遍。
   */

  /* ══════════════════════════════════════════════════════════════════
   * 授权与店铺管理台（单层运营视图）
   *
   * 信息架构：看板指标（可点击筛选）→ 操作栏（搜索/筛选/视图/批量）
   *          → 快捷筛选 → 一店一行 + 应用状态徽章矩阵 → 底部日志/台账。
   * 所有状态均来自 /shops、/shop-connections、/app/status-all 的真实数据，
   * 不在前端臆造授权结果；平台受限应用一律置灰、不可点击授权。
   * ══════════════════════════════════════════════════════════════════ */

  const AUTH_CONSOLE_COLUMNS = [
    { key: 'check', label: '选择', required: true },
    { key: 'country', label: '国家' },
    { key: 'brand', label: '品牌' },
    { key: 'shop', label: '店铺 / ID', required: true },
    { key: 'config', label: '时区｜币种' },
    { key: 'apps', label: '应用授权矩阵', required: true },
    { key: 'summary', label: '汇总状态' },
    { key: 'actions', label: '操作', required: true },
  ];
  const AUTH_STORAGE_VIEWS = 'authConsoleSavedViews.v1';
  const AUTH_STORAGE_COLS = 'authConsoleColumns.v1';

  const AUTH = {
    viewMode: 'shop',
    quick: 'all',
    country: '',
    brand: '',
    app: '',
    status: '',
    issue: '',
    keyword: '',
    selected: new Set(),
    collapsed: new Set(),
    columns: null,
    savedViews: [],
    last: null,
    logs: [],
    countdown: null,
    timer: 0,
  };

  function loadAuthPrefs() {
    try {
      const cols = JSON.parse(localStorage.getItem(AUTH_STORAGE_COLS) || 'null');
      if (Array.isArray(cols) && cols.length) AUTH.columns = new Set(cols);
      const views = JSON.parse(localStorage.getItem(AUTH_STORAGE_VIEWS) || '[]');
      if (Array.isArray(views)) AUTH.savedViews = views;
      const link = JSON.parse(sessionStorage.getItem('authConsolePendingLink') || 'null');
      if (link && link.at && Date.now() - link.at < 30 * 60 * 1000) AUTH.countdown = link;
    } catch (error) { /* 浏览器禁用存储时按默认配置工作 */ }
    if (!AUTH.columns) AUTH.columns = new Set(AUTH_CONSOLE_COLUMNS.map(col => col.key));
  }
  loadAuthPrefs();

  function persistAuthPrefs() {
    try {
      localStorage.setItem(AUTH_STORAGE_COLS, JSON.stringify([...AUTH.columns]));
      localStorage.setItem(AUTH_STORAGE_VIEWS, JSON.stringify(AUTH.savedViews));
    } catch (error) { /* 忽略存储失败 */ }
  }

  function logAuthAction(action, detail) {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    AUTH.logs.unshift({ time, action, detail: String(detail || '') });
    AUTH.logs = AUTH.logs.slice(0, 100);
  }

  function showAuthToast(message, tone) {
    const node = document.getElementById('authToast');
    if (!node) return;
    node.textContent = String(message || '');
    node.className = `auth-toast is-${tone || 'info'}`;
    clearTimeout(node._timer);
    node._timer = setTimeout(() => node.classList.add('hidden'), 4200);
  }

  /** 授权链接倒计时：auth_code 一次性使用，30 分钟内必须完成回调。 */
  function startAuthCountdown(label) {
    const at = Date.now();
    AUTH.countdown = { at, label: label || '授权链接' };
    try { sessionStorage.setItem('authConsolePendingLink', JSON.stringify(AUTH.countdown)); }
    catch (error) { /* 忽略存储失败 */ }
    if (!AUTH.timer) {
      AUTH.timer = setInterval(renderAuthCountdown, 1000);
    }
    renderAuthCountdown();
  }

  function renderAuthCountdown() {
    const node = document.getElementById('authCountdown');
    if (!node) return;
    const text = document.getElementById('authCountdownText');
    if (!AUTH.countdown) { node.classList.add('hidden'); return; }
    const elapsed = Date.now() - AUTH.countdown.at;
    const left = Math.max(0, 30 * 60 * 1000 - elapsed);
    if (left <= 0) {
      if (text) text.textContent = `${AUTH.countdown.label}已超过 30 分钟时效，请重新发起授权。`;
      node.classList.remove('hidden');
      node.classList.add('is-expired');
      return;
    }
    const mm = String(Math.floor(left / 60000)).padStart(2, '0');
    const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, '0');
    if (text) text.textContent = `${AUTH.countdown.label}剩余 ${mm}:${ss}（30 分钟内有效 · auth_code 一次性使用）`;
    node.classList.remove('hidden', 'is-expired');
  }

  function dismissAuthCountdown() {
    AUTH.countdown = null;
    if (AUTH.timer) { clearInterval(AUTH.timer); AUTH.timer = null; }
    document.getElementById('authCountdown')?.classList.add('hidden');
    try { sessionStorage.removeItem('authConsolePendingLink'); } catch (error) { /* 忽略存储失败 */ }
  }

  function countryFlag(code) {
    const map = { ID: '🇮🇩', MY: '🇲🇾', TH: '🇹🇭', VN: '🇻🇳', PH: '🇵🇭', SG: '🇸🇬', TW: '🇨🇳', BR: '🇧🇷', MX: '🇲🇽' };
    return map[String(code || '').toUpperCase()] || '🌐';
  }

  function countryLabelOf(shop) {
    return window.CountryNames
      ? window.CountryNames.countryLabel(shop.countryCode, shop.countryName)
      : (shop.countryName || shop.countryCode || '—');
  }

  // ★ 品牌显示名不能因大小写而分裂：brand_code 是规范键（如 REDRAGON），
  //   若 brand_name 只是大小写不同（Redragon），统一按 brand_code 显示。
  function brandLabelOf(shop, fallback = '—') {
    const code = String(shop?.brandCode || '').trim();
    const name = String(shop?.brandName || '').trim();
    if (name && code && name.toUpperCase() === code.toUpperCase()) return code;
    return name || code || fallback;
  }

  /** 把三份接口的原始结果合成「每店一行 × 每应用一状态」。 */
  function buildAuthModel(statuses, shops, connections) {
    const shopList = shops || [];
    const byShopRole = new Map((statuses || []).map(entry => [`${entry.shopId}:${entry.role}`, entry]));
    const byShopConnection = new Map();
    for (const row of connections || []) {
      for (const key of ['erp', 'brandPortal', 'video', 'online']) {
        if (row[key]) byShopConnection.set(`${row.shopId}:${key}`, row[key]);
      }
    }
    return shopList.map(shop => {
      const apps = SHOPEE_CONNECTIONS.map(conn => {
        let status = {};
        if (conn.kind === 'erp') status = byShopConnection.get(`${shop.shopId}:erp`) || {};
        else if (conn.kind === 'portal') status = byShopConnection.get(`${shop.shopId}:brandPortal`) || {};
        else status = byShopRole.get(`${shop.shopId}:${conn.role}`) || {};
        const availability = applicationAvailability[conn.backend] || 'usable';
        const unavailable = availability === 'platform_unavailable';
        const missingCredential = status.credentialConfigured === false;
        const refreshBroken = Boolean(status.tokenRefreshError);
        const reauthRequired = status.tokenNeedsReauthorization === true;
        const failed = status.authorizationFailed;
        const unreturned = status.authorizationUnreturned;
        const callback = !status.tokenPresent && (
          Boolean(failed && failed.code)
          || Boolean(unreturned && unreturned.attempts > 0)
          || Boolean(status.tokenRefreshError)
        );
        const authorized = Boolean(status.tokenPresent) && !reauthRequired;
        const name = applicationName(conn);
        // ★ 四种徽章状态：绿=连通 / 红=待授权 / 黄=回调异常 / 灰=平台受限
        let tone = 'pending';
        if (unavailable) tone = 'disabled';
        else if (authorized) tone = 'ready';
        else if (callback) tone = 'callback';
        let tooltip;
        const capability = conn.category || '';
        if (unavailable) {
          const entry = applicationUnavailable[conn.backend] || {};
          const reasons = (entry.capabilities || []).map(cap => cap.note || cap.reason).filter(Boolean);
          tooltip = `${name} · ${capability} · 平台实测无法获取数据，不可授权${reasons.length ? '：' + reasons.join('、') : ''}`;
        } else if (missingCredential) {
          tooltip = `${name}：应用凭据未配置`;
        } else if (reauthRequired) {
          tooltip = `${name}：授权已失效，需重新授权${status.tokenRefreshError ? ' · ' + String(status.tokenRefreshError).slice(0, 120) : ''}`;
        } else if (callback) {
          const parts = [];
          if (failed && failed.code) parts.push(`回调失败(${failed.code})：${t('failedBody').replace('{code}', String(failed.code))}`);
          if (unreturned && unreturned.attempts > 0) {
            parts.push(`${t('unreturnedTitle')}(${unreturned.attempts} 次)：${t('unreturnedBody')}`
              + (status.redirectUrl ? ` · ${status.redirectUrl}` : ''));
          }
          if (status.tokenRefreshError) parts.push(`令牌刷新失败：${String(status.tokenRefreshError).slice(0, 120)}`);
          tooltip = parts.join(' | ') || `${name}：授权回调异常`;
        } else if (authorized) {
          tooltip = `${name} · 授权正常连通 · ${t('autoRenewNote')}`
            + (refreshBroken ? ` · 令牌刷新失败：${String(status.tokenRefreshError).slice(0, 120)}` : '');
        } else {
          tooltip = `${name} · ${capability} · 待授权，点击徽章直接发起授权`;
        }
        return {
          conn, status, name, tone, tooltip, capability, unavailable, authorized,
          disabled: unavailable,
          needsAction: !unavailable && (!authorized || reauthRequired),
          connectHref: unavailable ? '' : connectUrl(conn, shop.shopId),
          requiresReauth: reauthRequired,
          callback: tone === 'callback',
          lastAuthAt: status.lastAuthorizedAt || status.authorizedAt || '',
        };
      });
      const authorizable = apps.filter(item => !item.disabled);
      const readyCount = authorizable.filter(item => item.authorized).length;
      const missing = authorizable.filter(item => item.needsAction);
      const callbackCount = apps.filter(item => item.callback).length;
      // ★ 时区按国家推断即为有效值（后端 resolveShopTimezone 已给出），
      //   timezoneConfigured=false 只表示「档案里没单独钉死」，不等于缺失。
      //   只有真正推断不出时区（timezone 为空）才算 P0 阻断。
      const missingTz = !shop.timezone;
      const missingCurrency = !shop.currency;
      return {
        shop,
        apps,
        authorizable,
        readyCount,
        missing,
        callbackCount,
        missingTz,
        missingCurrency,
        hasConfigIssue: missingTz || missingCurrency,
        fullyAuthorized: authorizable.length > 0 && missing.length === 0
          && callbackCount === 0 && !missingTz && !missingCurrency,
      };
    });
  }

  function authStats(rows) {
    const pendingItems = rows.reduce((sum, row) => sum + row.apps.filter(a => a.needsAction).length, 0);
    const callbackItems = rows.reduce((sum, row) => sum + row.callbackCount, 0);
    const configShops = rows.filter(row => row.hasConfigIssue).length;
    return {
      total: rows.length,
      full: rows.filter(row => row.fullyAuthorized).length,
      pendingItems,
      callbackItems,
      configShops,
      todos: pendingItems + configShops,
    };
  }

  function authMatchesQuick(row, mode) {
    switch (mode) {
      case 'full': return row.fullyAuthorized;
      case 'pending': case 'all_pending':
        return row.apps.some(a => a.needsAction) || row.hasConfigIssue;
      case 'missing': return row.hasConfigIssue;
      case 'callback': return row.callbackCount > 0;
      case 'brand_portal':
        return row.apps.some(a => a.conn.role === 'BRAND_PORTAL' && a.needsAction);
      case 'limited': return row.apps.some(a => a.disabled);
      default: return true;
    }
  }

  function filterAuthRows(rows) {
    const kw = String(AUTH.keyword || '').trim().toLowerCase();
    return rows.filter(row => {
      const shop = row.shop;
      if (AUTH.country && String(shop.countryCode || '') !== AUTH.country) return false;
      if (AUTH.brand && String(shop.brandCode || '') !== AUTH.brand) return false;
      if (!authMatchesQuick(row, AUTH.quick)) return false;
      if (AUTH.app) {
        const hit = row.apps.find(a => a.conn.role === AUTH.app || a.conn.backend === AUTH.app);
        if (!hit) return false;
        if (AUTH.status === 'pending' && !hit.needsAction) return false;
        if (AUTH.status === 'ready' && !hit.authorized) return false;
        if (AUTH.status === 'callback' && !hit.callback) return false;
      } else if (AUTH.status) {
        if (AUTH.status === 'ready' && !row.fullyAuthorized) return false;
        if (AUTH.status === 'pending' && !row.apps.some(a => a.needsAction)) return false;
        if (AUTH.status === 'callback' && !row.callbackCount) return false;
        if (AUTH.status === 'limited' && !row.apps.some(a => a.disabled)) return false;
      }
      if (AUTH.issue === 'tz' && !row.missingTz) return false;
      if (AUTH.issue === 'currency' && !row.missingCurrency) return false;
      if (AUTH.issue === 'callback' && !row.callbackCount) return false;
      if (AUTH.issue === 'credential' && !row.apps.some(a => a.status.credentialConfigured === false)) return false;
      if (kw) {
        const haystack = [
          shop.displayName, shop.operatorLabel, shop.shopId, shop.brandCode, shop.brandName,
          shop.countryCode, shop.countryName, shop.apiShopName,
          ...row.apps.map(a => a.name),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(kw)) return false;
      }
      return true;
    });
  }

  function renderAuthKpis(stats) {
    const host = document.getElementById('authKpis');
    if (!host) return;
    const cards = [
      { key: 'all', label: '总店铺数', value: stats.total, tone: 'neutral', priority: '', hint: '全部在册店铺' },
      { key: 'full', label: '已全部授权店铺', value: stats.full, tone: 'good', priority: '', hint: '全部可授权应用连通且时区/币种齐全' },
      { key: 'pending', label: '待处理事项总数', value: stats.todos, tone: 'warn', priority: 'P1 待办', hint: `${stats.pendingItems} 项应用未授权 + ${stats.configShops} 家店配置缺失` },
      { key: 'callback', label: '授权回调异常', value: stats.callbackItems, tone: 'warn', priority: 'P2 异常', hint: '回调失败、未返回或令牌刷新失败' },
      { key: 'missing', label: '店铺时区/币种缺失', value: stats.configShops, tone: 'danger', priority: 'P0 阻断', hint: '缺失时区或币种会导致同步与结算异常，需优先补齐' },
    ];
    host.innerHTML = cards.map(card => `
      <button type="button" class="auth-kpi is-${card.tone}${AUTH.kpi === card.key ? ' is-active' : ''}"
              data-auth-kpi="${esc(card.key)}" title="${esc(card.hint)}">
        <span class="auth-kpi-label">${esc(card.label)}${card.priority ? `<em class="auth-priority is-${card.tone}">${esc(card.priority)}</em>` : ''}</span>
        <span class="auth-kpi-value">${esc(String(card.value))}</span>
      </button>`).join('');
  }

  function renderAuthToolbarOptions(rows) {
    const country = document.getElementById('authCountryFilter');
    const brand = document.getElementById('platformAppsBrand');
    const app = document.getElementById('authAppFilter');
    if (country) {
      const map = new Map();
      for (const row of rows) {
        const code = String(row.shop.countryCode || '').trim();
        if (code) map.set(code, countryLabelOf(row.shop));
      }
      country.innerHTML = `<option value="">全部国家</option>`
        + [...map.entries()].map(([code, label]) =>
          `<option value="${esc(code)}">${esc(countryFlag(code))} ${esc(label)} (${esc(code)})</option>`).join('');
      country.value = map.has(AUTH.country) ? AUTH.country : '';
      AUTH.country = country.value;
    }
    if (brand) {
      const map = new Map();
      for (const row of rows) {
        const code = String(row.shop.brandCode || '').trim();
        if (code) map.set(code, brandLabelOf(row.shop, code));
      }
      brand.innerHTML = `<option value="">${esc(t('brandAll'))}</option>`
        + [...map.entries()].map(([code, name]) =>
          `<option value="${esc(code)}">${esc(name)}</option>`).join('');
      brand.value = map.has(AUTH.brand) ? AUTH.brand : '';
      AUTH.brand = brand.value;
    }
    if (app) {
      const names = [...new Set(SHOPEE_CONNECTIONS.map(conn => `${conn.role}|${applicationName(conn)}`))];
      app.innerHTML = `<option value="">全部应用</option>`
        + names.map(pair => {
          const [role, name] = pair.split('|');
          return `<option value="${esc(role)}">${esc(name)}</option>`;
        }).join('');
      app.value = [...names.map(pair => pair.split('|')[0])].includes(AUTH.app) ? AUTH.app : '';
      AUTH.app = app.value;
    }
  }

  function renderAuthQuickBar(stats) {
    const host = document.getElementById('authQuickbar');
    if (!host) return;
    const chips = [
      { key: 'pending', label: '全部待处理', count: stats.todos },
      { key: 'missing', label: '时区缺失', count: stats.configShops },
      { key: 'callback', label: '回调失败', count: stats.callbackItems },
      { key: 'brand_portal', label: 'BrandPortal 未授权', count: 0 },
      { key: 'limited', label: '平台受限接口', count: SHOPEE_CONNECTIONS.filter(c => applicationAvailability[c.backend] === 'platform_unavailable').length },
    ];
    host.innerHTML = chips.map(chip => `
      <button type="button" class="auth-chip${AUTH.quick === chip.key ? ' is-on' : ''}" data-auth-quick="${esc(chip.key)}">
        ${esc(chip.label)}${chip.count ? `<span>${esc(String(chip.count))}</span>` : ''}
      </button>`).join('')
      + (AUTH.quick !== 'all' || AUTH.kpi || AUTH.issue
        ? `<button type="button" class="auth-chip-reset" data-auth-quick="all">清除筛选</button>` : '');
  }

  function renderAuthSavedViews() {
    const host = document.getElementById('authSavedViews');
    if (!host) return;
    if (!AUTH.savedViews.length) { host.innerHTML = ''; return; }
    host.innerHTML = `<span class="auth-saved-label">已存视图</span>`
      + AUTH.savedViews.map((view, index) => `
        <span class="auth-saved-item">
          <button type="button" data-auth-saved-apply="${esc(String(index))}" title="${esc(view.label)}">${esc(view.label)}</button>
          <button type="button" class="auth-saved-del" data-auth-saved-delete="${esc(String(index))}" aria-label="删除视图">✕</button>
        </span>`).join('');
  }

  function renderAuthBatchBar() {
    const bar = document.getElementById('authBatchBar');
    if (!bar) return;
    const count = AUTH.selected.size;
    bar.classList.toggle('hidden', count === 0);
    if (!count) return;
    const label = document.getElementById('authBatchCount');
    if (label) label.textContent = `已选 ${count} 家店铺`;
  }

  function renderAuthColumnPopover() {
    const host = document.getElementById('authColumnPopover');
    if (!host) return;
    host.innerHTML = `<div class="auth-popover-head">自定义列 <button type="button" id="authColumnClose">✕</button></div>`
      + AUTH_CONSOLE_COLUMNS.map(col => `
        <label class="auth-col-option${col.required ? ' is-locked' : ''}">
          <input type="checkbox" class="auth-col-check" data-auth-col="${esc(col.key)}"
                 ${AUTH.columns.has(col.key) ? 'checked' : ''} ${col.required ? 'disabled' : ''} />
          <span>${esc(col.label)}</span>
        </label>`).join('');
  }

  function renderAuthFooter(stats, visibleCount) {
    const node = document.getElementById('authFooterCount');
    if (node) node.textContent = `显示 ${visibleCount} / ${stats.total} 家店铺 · 告警分级：P0 阻断 / P1 待办 / P2 异常`;
  }

  function authBadge(row, item) {
    const symbol = { ready: '●', pending: '●', callback: '●', disabled: '●' }[item.tone];
    const tag = {
      ready: '已连通', pending: '待授权', callback: '回调异常', disabled: '平台受限',
    }[item.tone];
    const disabled = item.disabled;
    const attrs = disabled
      ? `aria-disabled="true" tabindex="-1"`
      : `role="button" tabindex="0" data-auth-badge="${esc(item.conn.role)}" data-shop-id="${esc(row.shop.shopId)}"`;
    return `<span class="auth-badge is-${item.tone}" ${attrs} title="${esc(item.tooltip)}">
      <i class="auth-badge-dot">${symbol}</i><span class="apps-app-name" title="${esc(roleTitleOf(item.conn))}">${esc(item.name)}</span><em>${esc(tag)}</em>
    </span>`;
  }

  function renderAuthTable(rows, stats, optionalShopId) {
    const head = document.querySelector('#platformAppsHead');
    const body = document.querySelector('#platformAppsTable');
    if (!head || !body) return;
    const cols = AUTH_CONSOLE_COLUMNS.filter(col => AUTH.columns.has(col.key));
    const has = key => cols.some(col => col.key === key);
    head.innerHTML = `<tr>
      ${has('check') ? `<th class="auth-col-check" scope="col"><input type="checkbox" id="authCheckAll" aria-label="全选当前列表" ${AUTH.selected.size && rows.every(r => AUTH.selected.has(String(r.shop.shopId))) ? 'checked' : ''} /></th>` : ''}
      ${has('country') ? '<th scope="col">国家</th>' : ''}
      ${has('brand') ? '<th scope="col">品牌</th>' : ''}
      ${has('shop') ? '<th scope="col">店铺 / ID</th>' : ''}
      ${has('config') ? '<th scope="col">时区｜币种</th>' : ''}
      ${has('apps') ? '<th scope="col">应用授权矩阵</th>' : ''}
      ${has('summary') ? '<th scope="col">汇总状态</th>' : ''}
      ${has('actions') ? '<th scope="col" class="auth-col-actions">操作</th>' : ''}
    </tr>`;

    const renderRow = row => {
      const shop = row.shop;
      const id = String(shop.shopId);
      const selected = AUTH.selected.has(id) ? ' checked' : '';
      const inferredTz = shop.timezoneSource === 'country_code';
      const tzCell = `${row.missingTz
        ? '<span class="auth-missing" title="店铺时区缺失（P0 阻断），请补配置">时区缺失</span>'
        : `<span title="${esc(shop.timezone + (inferredTz ? ' · 按国家推断，档案未单独钉死；如需固定在编辑店铺中填写' : ' · 档案已配置'))}">${esc(shop.timezone)}</span>${inferredTz ? '<em class="auth-inferred" title="按国家推断，档案未单独钉死">推断</em>' : ''}`}`
        + `<span class="auth-sep">｜</span>`
        + (row.missingCurrency ? '<span class="auth-missing" title="店铺币种缺失（P0 阻断），请补配置">币种缺失</span>' : esc(shop.currency));
      const summary = `<span class="auth-summary ${row.fullyAuthorized ? 'is-good' : ''}">${esc(row.readyCount)}/${esc(row.authorizable.length)} 项已连通${row.missing.length ? `，缺失：${esc(row.missing.map(a => a.name).join('、'))}` : ''}</span>`;
      return `<tr class="auth-shop-row${row.hasConfigIssue ? ' has-p0' : ''}${row.callbackCount ? ' has-p2' : ''}" data-shop-id="${esc(id)}">
        ${has('check') ? `<td class="auth-col-check"><input type="checkbox" class="auth-row-check" data-auth-check="${esc(id)}"${selected} aria-label="选择 ${esc(shop.operatorLabel || shop.displayName || id)}" /></td>` : ''}
        ${has('country') ? `<td class="auth-country" title="${esc(countryLabelOf(shop))}"><span class="auth-flag">${esc(countryFlag(shop.countryCode))}</span> ${esc(shop.countryCode || '—')}</td>` : ''}
        ${has('brand') ? `<td class="auth-brand">${esc(brandLabelOf(shop))}</td>` : ''}
        ${has('shop') ? `<td class="auth-shop"><div class="auth-shop-name" title="${esc(shop.displayName || '')}">${esc(shop.operatorLabel || shop.displayName || id)}</div><div class="auth-shop-id" title="店铺 ID">${esc(id)}${shop.apiShopName ? ` · ${esc(shop.apiShopName)}` : ''}</div>${shop.accountGroup ? `<span class="apps-shop-account" title="${esc(t('accountGroupTitle', { group: shop.accountGroup, size: shop.accountGroupSize || 1, names: (shop.accountGroupShops || []).map(item => item.displayName || item.shopId).join('、') }))}">${esc(shop.accountGroup)} · ${esc(t('accountGroupCount', { size: shop.accountGroupSize || 1 }))}</span>` : ''}</td>` : ''}
        ${has('config') ? `<td class="auth-config">${tzCell}</td>` : ''}
        ${has('apps') ? `<td class="auth-badges"><div class="auth-badge-row">${row.apps.map(item => authBadge(row, item)).join('')}</div></td>` : ''}
        ${has('summary') ? `<td class="auth-summary-cell">${summary}${row.callbackCount ? `<span class="auth-p2-tag" title="P2 异常：授权回调失败">P2 回调异常 ${esc(String(row.callbackCount))}</span>` : ''}</td>` : ''}
        ${has('actions') ? `<td class="auth-actions">
          <button type="button" class="auth-action primary" data-auth-manage="${esc(id)}">授权管理</button>
          <button type="button" class="auth-action" data-shop-edit="${esc(id)}">编辑</button>
          <button type="button" class="auth-action danger" data-shop-delete="${esc(id)}">删除</button>
        </td>` : ''}
      </tr>`;
    };

    const html = [];
    if (AUTH.viewMode === 'shop') {
      rows.forEach(row => html.push(renderRow(row)));
    } else {
      const groups = new Map();
      for (const row of rows) {
        const key = AUTH.viewMode === 'brand'
          ? String(row.shop.brandCode || row.shop.brandName || '未分组')
          : String(row.shop.countryCode || '未分组');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      groups.forEach((members, key) => {
        const collapsed = AUTH.collapsed.has(`${AUTH.viewMode}:${key}`);
        const label = AUTH.viewMode === 'brand'
          ? brandLabelOf(members[0].shop, key)
          : `${countryFlag(key)} ${countryLabelOf(members[0].shop)} (${key})`;
        const bad = members.filter(r => r.hasConfigIssue || r.callbackCount).length;
        html.push(`<tr class="auth-group-row" data-auth-group="${esc(key)}">
          <td colspan="${cols.length}">
            <button type="button" class="auth-group-toggle" data-auth-group-toggle="${esc(`${AUTH.viewMode}:${key}`)}" aria-expanded="${collapsed ? 'false' : 'true'}">${collapsed ? '▸' : '▾'}</button>
            <strong>${esc(label)}</strong>
            <span class="auth-group-count">${members.length} 家店铺</span>
            ${bad ? `<span class="auth-group-alert">${bad} 家需处理</span>` : ''}
          </td>
        </tr>`);
        if (!collapsed) members.forEach(row => html.push(renderRow(row)));
      });
    }
    if (optionalShopId != null) {
      const id = String(optionalShopId);
      const target = [...body.querySelectorAll('tr.auth-shop-row[data-shop-id]')]
        .find(node => node.dataset.shopId === id);
      const row = rows.find(r => String(r.shop.shopId) === id);
      if (target && row) {
        target.outerHTML = renderRow(row);
        return;
      }
    }
    body.innerHTML = html.join('')
      || `<tr><td class="empty" colspan="${cols.length}">没有符合条件的店铺，请调整筛选条件。</td></tr>`;
  }

  /** 每次渲染只重画当前作用域，不动页面其它区块。 */
  function renderShopeeApps(statuses, shops, connections, options) {
    const opts = options || {};
    const host = document.querySelector('#platformShopeeApps');
    if (!host) return;
    ensureAppsShell(host);
    const rows = buildAuthModel(statuses, shops, connections);
    AUTH.last = { statuses, shops, connections };
    const stats = authStats(rows);
    const visible = filterAuthRows(rows);
    renderAuthKpis(stats);
    renderAuthToolbarOptions(rows);
    renderAuthQuickBar(stats);
    renderAuthSavedViews();
    renderAuthBatchBar();
    renderAuthColumnPopover();
    renderAuthFooter(stats, visible.length);
    renderAuthTable(visible, stats, opts.onlyShopId);
    renderAuthCountdown();
    if (AUTH.countdown && !AUTH.timer) AUTH.timer = setInterval(renderAuthCountdown, 1000);

    // 旧版能力分组 / 应用目录 / 回调域名收进底部折叠参考区，保持数据仍然可查。
    renderFilterCounts(buildLegacyGroups(rows), visibleLegacyRows(rows));
    renderVerdictBar(buildLegacyGroups(rows));
    renderAvailabilityGroups(buildLegacyGroups(rows));
    const summaryHost = document.querySelector('#platformAppsSummary');
    if (summaryHost) {
      const unusableEntries = Object.entries(applicationUnavailable || {})
        .filter(([, entry]) => entry && entry.count);
      const hopelessCount = unusableEntries.filter(([, entry]) =>
        !(entry.capabilities || []).some(capability => capability.alternative)).length;
      const reroutableCount = unusableEntries.length - hopelessCount;
      summaryHost.textContent = `${stats.total} 家店 · ${SHOPEE_CONNECTIONS.length} 个应用 · 已连 ${rows.reduce((n, r) => n + r.readyCount, 0)} 项 · 待处理 ${stats.pendingItems} 项`;
      summaryHost.title = unusableEntries.length
        ? `${hopelessCount} 个平台上取不到（接了也没数） · ${reroutableCount} 个换个应用可以拿到`
        : '';
    }
    if (typeof checkRedirectDomains === 'function') checkRedirectDomains();
  }

  /** 兼容旧版按「连接项」统计的参考渲染函数。 */
  function buildLegacyGroups(rows) {
    return rows.map(row => ({
      shop: row.shop,
      rows: row.apps.map(item => ({
        connection: item.conn,
        state: stateBadge(item.tone === 'ready' ? t('authorized') : (item.callback ? t('refreshFailed') : t('notAuthorized')),
          item.tone === 'ready' ? 'ready' : (item.callback ? 'warn' : 'off')),
        action: item.disabled ? '' : (item.needsAction
          ? (item.requiresReauth
            ? `<button type="button" class="apps-connect" data-reconnect-shop="${esc(row.shop.shopId)}" data-reconnect-url="${esc(item.connectHref)}">${esc(t('reconnect'))}</button>`
            : `<a class="apps-connect" href="${esc(item.connectHref)}">${esc(t('connect'))}</a>`)
          : ''),
        detail: item.callback ? item.tooltip : '',
        pending: item.needsAction,
        authorized: item.authorized,
        configured: item.status.credentialConfigured !== false,
        refreshBroken: Boolean(item.status.tokenRefreshError),
        reauthRequired: item.requiresReauth,
        unreturnedFlag: Boolean(item.status.authorizationUnreturned && item.status.authorizationUnreturned.attempts > 0),
        failedFlag: Boolean(item.status.authorizationFailed && item.status.authorizationFailed.code),
        portalTimezoneMissing: item.conn.kind === 'portal' && item.status.timezoneConfigured === false,
        unreturnedNotice: '',
      })),
      portalTimezoneMissing: row.missingTz,
    }));
  }

  function visibleLegacyRows(rows) {
    return buildLegacyGroups(filterAuthRows(rows));
  }

  /** 发起单个应用授权；重新授权沿用账号分组提示。 */
  function beginShopeeOAuth(shopId, href, isReconnect) {
    if (!href) return;
    const shop = shopArchive.get(Number(shopId));
    const siblings = shop && shop.accountGroup && (shop.accountGroupShops || []).length
      ? shop.accountGroupShops : null;
    const url = href;
    const go = () => {
      startAuthCountdown('授权链接');
      logAuthAction('发起授权', `${shopId} ${url}`);
      window.location.href = url;
    };
    if (isReconnect && siblings) {
      const names = [shop.displayName || shopId]
        .concat(siblings.map(item => item.displayName || item.shopId)).join('、');
      const message = t('reauthorizeGroupWarn', {
        group: shop.accountGroup,
        size: shop.accountGroupSize || siblings.length + 1,
        names,
      });
      if (window.confirm(message)) go();
      return;
    }
    go();
  }

  /** 只刷新一家店的状态行，不整页重载、不重置筛选与滚动位置。 */
  async function refreshSingleShop(shopId) {
    if (!AUTH.last) return loadShopeeApps();
    try {
      const [statusPayload, connPayload, shopPayload] = await Promise.all([
        request('/api/shopee-analytics/app/status-all'),
        request('/api/shopee-analytics/shop-connections'),
        request('/api/shopee-analytics/shops?include_inactive=1'),
      ]);
      const statuses = (statusPayload && statusPayload.apps) || AUTH.last.statuses;
      const connections = (connPayload && connPayload.shops) || AUTH.last.connections;
      const shops = (shopPayload && shopPayload.shops) || AUTH.last.shops;
      const named = connections.find(row => row && row.applicationNames);
      if (named) {
        applicationNamesByBackend = { ...applicationNamesByBackend, ...named.applicationNames };
        applicationAvailability = { ...applicationAvailability, ...(named.applicationAvailability || {}) };
        applicationUnavailable = { ...applicationUnavailable, ...(named.applicationUnavailable || {}) };
      }
      rememberShopeeData({ statuses, shops, connections });
      const rows = buildAuthModel(statuses, shops, connections);
      const visible = filterAuthRows(rows);
      renderAuthTable(visible, authStats(rows), shopId);
      renderAuthKpis(authStats(rows));
      showAuthToast(`已刷新店铺 ${shopId} 的授权状态`, 'ok');
      return true;
    } catch (error) {
      showAuthToast(`刷新失败：${error.message || error}`, 'error');
      return false;
    }
  }

  function renderAuthManageModal(shopId) {
    const modal = document.getElementById('authManageModal');
    if (!modal || !AUTH.last) return;
    const rows = buildAuthModel(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
    const row = rows.find(item => String(item.shop.shopId) === String(shopId));
    if (!row) return;
    const shop = row.shop;
    const title = document.getElementById('authManageTitle');
    if (title) {
      title.textContent = `${shop.operatorLabel || shop.displayName || shop.shopId} · 授权管理`;
    }
    const meta = document.getElementById('authManageMeta');
    if (meta) {
      meta.textContent = `店铺 ID ${shop.shopId} · ${countryLabelOf(shop)} · ${row.missingTz ? '时区缺失' : shop.timezone + (shop.timezoneSource === 'country_code' ? '（推断）' : '')} ｜ ${row.missingCurrency ? '币种缺失' : shop.currency} · ${row.readyCount}/${row.authorizable.length} 项已连通`;
    }
    const list = document.getElementById('authManageList');
    if (list) {
      list.innerHTML = row.apps.map(item => `
        <div class="auth-manage-item${item.disabled ? ' is-disabled' : ''}">
          <div class="auth-manage-info">
            <strong title="${esc(roleTitleOf(item.conn))}">${esc(item.name)}</strong><span class="auth-capability" title="${esc(item.conn.category)}">能力说明</span>
            <span class="auth-badge is-${item.tone}" title="${esc(item.tooltip)}">
              <i class="auth-badge-dot">●</i><em>${esc({ ready: '已连通', pending: '待授权', callback: '回调异常', disabled: '平台受限' }[item.tone])}</em>
            </span>
            <p title="${esc(item.tooltip)}">${esc(item.tooltip)}${item.status.redirectUrl ? ` <code class="apps-unreturned-url">${esc(item.status.redirectUrl)}</code>` : ''}</p>
          </div>
          <div class="auth-manage-action">
            ${item.lastAuthAt ? `<small>最后授权：${esc(formatDay(item.lastAuthAt))}</small>` : ''}
            ${item.disabled
              ? '<button type="button" class="auth-action" disabled title="平台实测无法获取数据，不可授权">不可授权</button>'
              : (item.needsAction
                ? `<button type="button" class="auth-action primary" data-auth-manage-connect="${esc(item.conn.role)}" data-shop-id="${esc(shop.shopId)}"${item.requiresReauth ? ` data-auth-reconnect="1" data-auth-url="${esc(item.connectHref)}"` : ` data-auth-url="${esc(item.connectHref)}"`}>${item.requiresReauth ? '重新授权' : '连接'}</button>`
                : '<span class="auth-manage-ok">已连通</span>')}
          </div>
        </div>`).join('');
    }
    const tip = document.getElementById('authManageTip');
    if (tip) {
      const needsCheck = row.apps.some(a => !a.authorized && applicationPartnerId(a.conn));
      tip.textContent = needsCheck ? t('neverAuthorizedNote') : '';
      tip.hidden = !needsCheck;
    }
    modal.classList.remove('hidden');
    renderAuthCountdown();
  }

  function closeAuthModal(id) {
    const node = document.getElementById(id);
    if (node) node.classList.add('hidden');
  }

  function csvCell(value) {
    const text = String(value == null ? '' : value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  /** 导出授权台账：字段严格来自已拉取数据，操作人无来源时留空。 */
  function exportAuthLedger(rows) {
    const header = ['国家', '品牌', '店铺ID', '店铺名', '时区', '币种',
      ...SHOPEE_CONNECTIONS.map(conn => `${applicationName(conn)}授权状态`),
      '最后授权时间', '操作人'];
    const lines = [header.map(csvCell).join(',')];
    for (const row of rows) {
      const shop = row.shop;
      const lastAuth = row.apps.map(a => a.lastAuthAt).filter(Boolean).sort().pop() || '';
      const cells = [
        countryLabelOf(shop), brandLabelOf(shop, ''), shop.shopId,
        shop.displayName || shop.operatorLabel || '', shop.timezone || '', shop.currency || '',
        ...row.apps.map(a => ({ ready: '已连通', pending: '待授权', callback: '回调异常', disabled: '平台受限' }[a.tone])),
        lastAuth, '',
      ];
      lines.push(cells.map(csvCell).join(','));
    }
    const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Shopee授权台账-${formatDay(new Date().toISOString())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    logAuthAction('导出台账', `${rows.length} 家店铺`);
    showAuthToast(`已导出 ${rows.length} 家店铺的授权台账`, 'ok');
  }

  function renderAuthLogsModal() {
    const modal = document.getElementById('authLogsModal');
    if (!modal) return;
    const body = document.getElementById('authLogsList');
    if (body) {
      body.innerHTML = AUTH.logs.length
        ? AUTH.logs.map(item => `<li><time>${esc(item.time)}</time><strong>${esc(item.action)}</strong><span>${esc(item.detail)}</span></li>`).join('')
        : '<li class="auth-logs-empty">本次会话暂无授权操作记录。</li>';
    }
    modal.classList.remove('hidden');
  }

  function renderAuthBatchModal(action, selectedRows) {
    const modal = document.getElementById('authBatchModal');
    if (!modal || !AUTH.last) return;
    const title = document.getElementById('authBatchTitle');
    const body = document.getElementById('authBatchBody');
    const confirmWrap = document.getElementById('authBatchDeleteConfirm');
    if (confirmWrap) confirmWrap.classList.toggle('hidden', action !== 'batch_delete');
    const input = document.getElementById('authBatchDeleteInput');
    if (input) input.value = '';
    const confirmBtn = document.getElementById('authBatchConfirmDelete');
    if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.dataset.batchShops = selectedRows.map(r => String(r.shop.shopId)).join(','); }
    if (title) title.textContent = {
      batch_authorize: '批量唤起授权',
      batch_delete: '批量删除店铺',
    }[action] || '批量操作';
    if (!body) return;
    if (action === 'batch_authorize') {
      const items = [];
      for (const row of selectedRows) {
        for (const item of row.missing) {
          items.push(`<li>
            <strong>${esc(row.shop.operatorLabel || row.shop.displayName || row.shop.shopId)}</strong>
            <span>${esc(item.name)}</span>
            ${item.requiresReauth ? `<button type="button" class="auth-action primary" data-reconnect-shop="${esc(row.shop.shopId)}" data-reconnect-url="${esc(item.connectHref)}" data-reconnect-app="${esc(item.conn.role)}">重新授权</button>`
              : `<a class="auth-action primary" href="${esc(item.connectHref)}" data-auth-batch-link="${esc(item.connectHref)}">去授权</a>`}
          </li>`);
        }
      }
      body.innerHTML = items.length
        ? `<p class="auth-batch-hint">以下为所选店铺的待授权应用；点击链接逐项完成授权（auth_code 一次性使用，30 分钟内有效）。</p>
           <ul class="auth-batch-list">${items.join('')}</ul>
           <button type="button" class="auth-action" id="authBatchCopyLinks">复制全部授权链接</button>`
        : '<p class="auth-batch-hint">所选店铺没有待授权应用。</p>';
    } else {
      body.innerHTML = `<p class="auth-batch-hint">将逐家删除以下 ${selectedRows.length} 家店铺及其授权记录（每家按店名校验后删除，服务端自动备份）：</p>
        <ul class="auth-batch-list">${selectedRows.map(row =>
          `<li><strong>${esc(row.shop.operatorLabel || row.shop.displayName || row.shop.shopId)}</strong><span>${esc(row.shop.shopId)}</span></li>`).join('')}</ul>`;
    }
    modal.classList.remove('hidden');
  }

  async function runAuthBatchDelete(shopIds) {
    const ids = String(shopIds || '').split(',').filter(Boolean);
    let ok = 0;
    const failures = [];
    for (const id of ids) {
      const record = shopArchive.get(Number(id));
      const expected = record && record.displayName;
      if (!expected) { failures.push(`${id}: 档案名缺失`); continue; }
      try {
        await request(`${API}/shop-connections/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          body: JSON.stringify({ confirm: expected }),
        });
        ok += 1;
        AUTH.selected.delete(id);
      } catch (error) {
        failures.push(`${id}: ${error.message || error}`);
      }
    }
    closeAuthModal('authBatchModal');
    await loadShopeeApps();
    logAuthAction('批量删除', `成功 ${ok}，失败 ${failures.length}`);
    showAuthToast(failures.length
      ? `已删除 ${ok} 家，失败 ${failures.length} 家：${failures[0]}`
      : `已删除 ${ok} 家店铺`, failures.length ? 'error' : 'ok');
  }

  function runAuthBatchAction() {
    const select = document.getElementById('authBatchSelect');
    const action = select && select.value ? select.value : '';
    if (!action) { showAuthToast('请先选择批量操作', 'error'); return; }
    const rows = AUTH.last ? buildAuthModel(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections) : [];
    const selected = AUTH.selected.size
      ? rows.filter(row => AUTH.selected.has(String(row.shop.shopId)))
      : filterAuthRows(rows);
    if (!selected.length) { showAuthToast('没有可操作的店铺', 'error'); return; }
    logAuthAction('批量操作', `${action} · ${selected.length} 家店铺`);
    if (action === 'batch_authorize' || action === 'batch_delete') {
      renderAuthBatchModal(action, selected);
      return;
    }
    if (action === 'batch_refresh') {
      loadShopeeApps().then(() => showAuthToast(`已刷新 ${selected.length} 家店铺的授权回调状态`, 'ok'));
      return;
    }
    if (action === 'batch_fix_config') {
      const target = selected.find(row => row.hasConfigIssue);
      if (!target) { showAuthToast('所选店铺的时区与币种均已齐全', 'ok'); return; }
      openShopProfileEditor(target.shop.shopId);
      const rest = selected.filter(row => row.hasConfigIssue).length - 1;
      showAuthToast(`已打开 ${target.shop.operatorLabel || target.shop.shopId}${rest > 0 ? `，另有 ${rest} 家待补` : ''}`, 'info');
      return;
    }
    if (action === 'batch_export') {
      exportAuthLedger(selected);
    }
  }

  /**
   * 每个应用在后台登记的回调域名，跟我们发的是不是同一个。
   *
   * ★ 后台给每个应用**各自**登记了一个 Redirect URL Domain，
   *   而我们发给平台的回调地址只有一个 ——
   *   有的应用认，有的不认。
   *
   * ★ 不认的时候，平台是在登录页上回一句英文的 JSON：
   *   「The domain of redirect is not consistent with the Redirect URL
   *   Domain declared in console.」
   *   读者看到一屏英文，不知道该去后台改哪个应用、改成什么。
   *   所以这件事要在点「连接」之前就摆出来。
   */
  async function checkRedirectDomains() {
    const note = document.querySelector('#platformRedirectNote');
    if (!note) return;
    let checks = [];
    try {
      const payload = await request('/api/shopee-analytics/app/redirect-domains');
      checks = (payload && payload.checks) || [];
    } catch (error) {
      note.classList.add('hidden');
      return;
    }
    const wrong = checks.filter(item => item.ok === false);
    if (!wrong.length) {
      note.classList.add('hidden');
      note.innerHTML = '';
      return;
    }
    // ★ 说清是哪个应用、它要哪个域名、我们现在发的是哪个 ——
    //   这三样齐了，读者去后台改一次就好。
    const items = wrong.map(item => {
      const name = APPLICATION_DISPLAY_NAMES[item.role] || item.role;
      const backendDomain = BACKEND_REDIRECT_DOMAINS[item.role] || null;
      return `<li><strong>${esc(name)}</strong>`
        + ` —— 后台登记的回调域名是 <code>${esc(backendDomain || '(未知)')}</code>，`
        + `而我们发的是 <code>${esc(item.ourDomain || '(未配置)')}</code>，`
        + `点「连接」会被平台拦下。`
        + `去开放平台 → App Management → App List → 点开这个应用 → `
        + `把 <strong>Redirect URL Domain</strong> 改成 <code>${esc(item.ourDomain || '')}</code>。`
        + `</li>`;
    });
    note.innerHTML = `<strong>这几个应用的回调域名对不上</strong> —— `
      + `点「连接」会被平台拦下，页面只回一句英文的 JSON。`
      + `<ul class="redirect-domain-list">${items.join('')}</ul>`;
    note.classList.remove('hidden');
  }

  /**
   * 一个应用叫什么。
   *
   * ★ 名字从接口来 —— 接口那份是从后端 src/backend-applications.js 拿的，
   *   那里记着后台 App List 的原样。
   *   后台把应用改了名（2026-12-03 那个「运营大脑」改成了 Marketing），
   *   这里就跟着变，不用改三处。
   * ★ 接口还没回来时用兜底的那份 —— 页面先渲染出来，
   *   名字回来再换掉。
   */
  function applicationName(connection) {
    const backend = connection && connection.backend;
    // ★ 名字从接口来 ——
    //   接口那份是**按后台的应用**给的（BACKEND_APPLICATIONS 的键）。
    //   ★ 不能用 APPLICATION_DISPLAY_NAMES ——
    //   那份是按**系统的角色**写的：
    //   系统的 MARKETING 角色对应后台的 Affiliate Marketing，
    //   而 STORE_OPS_BRAIN 角色对应后台的 Marketing。
    //   ★ 拿错就变成两个「Affiliate Marketing」——
    //   而它们在后台里是两个不同的应用。
    const fromBackend = backend && applicationNamesByBackend[backend];
    if (locale() !== 'zh') {
      return (fromBackend && connection.nameEn) || connection.nameEn || connection.name;
    }
    return fromBackend || connection.name;
  }

  /**
   * 这个角色在界面上叫什么。
   *
   * ★ 两个都给出 ——
   *   中文名说清它是什么（营销类应用），
   *   系统角色名说清是哪一条（排查时日志与令牌表里都是它）。
   *   ★ 中文名**不写「运营大脑」** ——
   *     后台 2026-12-03 已经改叫 Marketing 了，
   *     页面再写旧名，读者会以为自己看错了。
   */
  function roleLabelOf(connection) {
    const role = connection && connection.role;
    if (!role) return '';
    const label = roleLabels[role];
    return label ? `${label} · ${role}` : role;
  }

  /**
   * 角色名的悬停提示。
   *
   * ★ 页面上不写长句子 ——
   *   那八行下面已经有很多字了。
   *   ★ 但读者看到「STORE_OPS_BRAIN」会问那是什么 ——
   *   所以把答案挂在悬停上：
   *   要问的时候鼠标停一下就有，
   *   不用问人的时候不占地方。
   */
  function roleTitleOf(connection) {
    const role = connection && connection.role;
    if (!role) return '';
    const label = roleLabels[role];
    const application = connection && connection.backend
      ? applicationNamesByBackend[connection.backend]
      : null;
    const parts = [];
    if (label) parts.push(label);
    if (application) parts.push(`后台那个应用叫「${application}」`);
    parts.push('这一行是系统内部的标识，Shopee 后台里没有它 —— 排查时要用');
    return parts.join(' · ');
  }

  /**
   * 这个应用在后台的 partner id 是多少。
   *
   * ★ 早先这里写的是「partner id 待确认」——
   *   那是靠「有没有授权过」去推断「partner id 填错了」。
   *   ★ 推断的依据不成立：
   *   配的号本来就是正式号（204xxxx），
   *   没授权只是因为**还没点「连接」**。
   *   ★ 而且那个标记出现在**每一行** ——
   *   包括那些压根还没授权的。
   *   → 现在直接把号显示出来：
   *   读者拿着它去后台 App List 上一眼能对上。
   */
  function applicationPartnerId(connection) {
    const backend = connection && connection.backend;
    const ids = backend && applicationPartnerIds[backend];
    return ids ? ids.live : null;
  }

  /**
   * 应用名下面那行小字：它在后台的 partner id。
   *
   * ★ 显示号而不是「待确认」——
   *   「待确认」是猜的，而号是可以核对的：
   *   拿着它去后台 App List 上一眼能对上。
   * ★ 授权了的不用再显示 ——
   *   授权过了就说明这个号是对的。
   */
  function partnerIdMarkup(connection) {
    // ★ 不管授权了没有都要显示 ——
    //   ★ partner id 是**这个应用的属性**，
    //   不是授权状态的一部分。
    //   ★ 早先「授权了就不显示」——
    //   于是已授权的那几行（Shopee Ads、ERP）partner id 是空的，
    //   而那恰恰是最该核对的地方。
    const partnerId = applicationPartnerId(connection);
    if (!partnerId) return '';
    // ★ 说清是**正式号** ——
    //   后台上有两个号：测试号（124xxxx）与正式号（204xxxx）。
    //   生产上用的是正式号。
    return `<small>live partner id ${esc(partnerId)}</small>`;
  }

  /**
   * 这个应用在后台的类别（App Category）。
   *
   * ★ 后台的 App List 上写着这一项 ——
   *   它决定这个应用能拿到什么：
   *   ERP System 那一类拿得到退货与绩效，
   *   而 Marketing 那一类**没有**店铺访客的接口。
   */
  function applicationCategoryMarkup(connection) {
    const backend = connection && connection.backend;
    const category = backend && applicationCategoriesByBackend[backend];
    if (!category) return '';
    return `<small>App Category: ${esc(category)}</small>`;
  }

  /**
   * 这个应用授权了也拿不到数 —— 说清楚。
   *
   * ★ 有些能力在平台上压根没有那个端点，
   *   或者这个应用类别没有它的权限。
   *   ★ 那时候「已授权」会误导 ——
   *   读者以为是自己哪里配错了，
   *   而实际上授权与不授权拿到的东西**一样**。
   */
  /**
   * 这个应用授权了以后能拿到什么 —— 一句话的结论。
   *
   * ★ 「平台取不到」这一类最要紧 ——
   *   读者若不知道，就会花时间去授权一个拿不到数的应用，
   *   然后发现数据还是不来，以为自己做错了什么。
   *   → 结论直接写在应用名下面，不必往下翻。
   */
  function availabilityMarkup(connection) {
    const backend = connection && connection.backend;
    const availability = backend && applicationAvailability[backend];
    if (availability === 'platform_unavailable') {
      // ★ 「接了也没数」这话**不能一概而论** ——
      //   有的应用是真的一点数也没有，
      //   有的只是缺一样东西（有替代路径，授权它也不是白搭）。
      //   ★ 一概而论会把「值得试」的应用也说成白搭，
      //     而读者正是照着这句话决定要不要去授权的。
      //   → 有替代路径的，说清楚「走哪条路」；
      //     真的没有替代路径的，才说「接了也没数」。
      const entry = backend && applicationUnavailable[backend];
      const alternatives = (entry && entry.capabilities || [])
        .map(capability => capability.alternative)
        .filter(Boolean);
      if (alternatives.length) {
        return '<span class="apps-verdict warn">这一项拿不到 · 走别的应用可以</span>';
      }
      return '<span class="apps-verdict warn">平台上取不到 · 接了也没数</span>';
    }
    if (availability === 'not_integrated') {
      return '<span class="apps-verdict pending">我们还没接 · 授权后可以试</span>';
    }
    if (availability === 'usable') {
      return '<span class="apps-verdict good">授权后就能拿到数</span>';
    }
    return '';
  }

  function unavailableMarkup(connection) {
    const backend = connection && connection.backend;
    const entry = backend && applicationUnavailable[backend];
    if (!entry || !entry.count) return '';
    const parts = entry.capabilities.map(capability => {
      // ★ 原因分三种，不是两种 ——
      //   「平台上没有这个端点」与「这个类别没权限」
      //   不是一回事，读者该知道的也不同。
      //
      // ★★ 而 note 要**优先**于这两句 ——
      //   那里面写着准确的说法（端点其实在、只是缺什么、
      //   或者该走哪条路），
      //   只显示「平台上没有这个端点」会把话说得太满：
      //   比如直播那个应用，它其实**能**按 session_id 查单场，
      //   只是列不出场次 —— 说成「没有这个端点」就不准了。
      if (capability.note) return capability.note;
      if (capability.reason === 'NO_SUCH_ENDPOINT') {
        return '平台上没有这个端点';
      }
      if (capability.reason === 'APP_CATEGORY_HAS_NO_PERMISSION') {
        return '这个应用类别没有它的权限';
      }
      return '平台上取不到';
    });
    // ★ 有替代路径就明说 ——
    //   读者看到「拿不到」时最想知道的是「那怎么办」，
    //   答案就在后端给的 alternative 里。
    const alternatives = [...new Set(entry.capabilities
      .map(capability => capability.alternative)
      .filter(Boolean))];
    const tail = alternatives.length
      ? ` —— 拿不到这 ${entry.count} 项，但走「${alternatives.join('、')}」可以`
      : ` —— 授权它也拿不到这 ${entry.count} 项`;
    return `<small class="apps-app-warn">${esc(parts.join('、'))}${esc(tail)}</small>`;
  }

  /**
   * 表格里用的一行短说法。
   *
   * ★ 完整的那一段有好几行 ——
   *   「平台上没有面向单店的访客接口；这一项由品牌主体（Brand Portal）
   *   的 get_shop_sales_performance_detail 提供，拿到品牌授权后自动取……」
   *   ★ 而它对八个应用里只有两个有意义 ——
   *   放进表格里，它把两行撑成八行高，
   *   而它本来就是**应用级**的说明。
   *   → 表格里只留一句「这一项拿不到」，
   *     完整的那一段在「应用目录」里（每个应用写一次）。
   */
  function unavailableShortOf(connection) {
    const backend = connection && connection.backend;
    const entry = backend && applicationUnavailable[backend];
    if (!entry || !entry.count) return '';
    const alternatives = [...new Set(entry.capabilities
      .map(capability => capability.alternative)
      .filter(Boolean))];
    const text = alternatives.length
      ? `这 ${entry.count} 项拿不到 · 走「${alternatives.join('、')}」可以`
      : `这 ${entry.count} 项拿不到 · 授权它也拿不到`;
    return `<small class="apps-app-warn">${esc(text)}</small>`;
  }

  /**
   * 这些应用的数据从哪来 —— 三组。
   *
   * ★ 读者要决定的是**值不值得去授权**：
   *   拿到数的值得去，平台给的不用去，
   *   ★ 而我们还没接的，**那是我们的活** ——
   *   让他知道差在哪，比让他白跑一趟强。
   *
   * ★ ★ 现在是**一行一组**，不是一张卡片一组 ——
   *   以前每组是一张卡：标题一行、名字一行、说明一行，
   *   三组摆下来占掉一百多像素，把下面那张表推到了屏幕外。
   *   ★ 而读者来这里最想看的是**哪几家店还差什么**——
   *     那张表才是答案。
   *   → 一行一组：哪一组、几个、都是谁。
   *     「为什么」挂在悬停上（title）——
   *     想知道的人鼠标停一下就有，不用的时候不占地方。
   */
  function renderAvailabilityGroups(groups) {
    const host = document.querySelector('#platformAppsGroups');
    if (!host) return;
    const availabilityOf = connection =>
      applicationAvailability[connection && connection.backend] || 'no_data';
    // ★ 每个应用只列一次 —— 一个应用在几家店里都是同一件事。
    const byBackend = new Map();
    for (const group of groups) {
      for (const row of group.rows) {
        const backend = row.connection && row.connection.backend;
        if (!backend || byBackend.has(backend)) continue;
        byBackend.set(backend, { connection: row.connection, availability: availabilityOf(row.connection) });
      }
    }
    const GROUPS = [
      { key: 'usable', title: 'groupsUsable', note: 'groupsUsableNote', cls: 'good' },
      { key: 'platform_unavailable', title: 'groupsPlatformUnavailable', note: 'groupsPlatformUnavailableNote', cls: 'warn' },
      { key: 'not_integrated', title: 'groupsNotIntegrated', note: 'groupsNotIntegratedNote', cls: 'pending' },
    ];
    const parts = [`<div class="apps-groups-title">${esc(t('groupsTitle'))}</div>`];
    for (const group of GROUPS) {
      const members = [...byBackend.values()].filter(entry => entry.availability === group.key);
      if (!members.length) continue;
      const names = members.map(entry => applicationName(entry.connection)).join('、');
      // ★ 说明挂在悬停上 ——
      //   它回答的是「为什么」，而读者多数时候不需要它；
      //   把它常驻在页面上，等于每组再占两行。
      parts.push(`<div class="apps-availability-row ${group.cls}" title="${esc(t(group.note))}">
        <span class="apps-group-dot"></span>
        <span class="apps-group-card-title">${esc(t(group.title))}</span>
        <span class="apps-group-card-count">${members.length}</span>
        <span class="apps-group-card-names">${esc(names)}</span>
      </div>`);
    }
    host.innerHTML = parts.join('');
    host.classList.toggle('hidden', parts.length <= 1);
  }

  /**
   * 筛选按钮上的计数 —— 点之前就知道会看到几行。
   *
   * ★ 口径与摘要一致 ——
   *   「全部」「只看未授权」数的是**连接项**（表里的行），
   *   「能拿到数」「平台上取不到」「我们还没接」数的是**应用**
   *   （同一个应用在几家店里是同一件事，数行会重复计）。
   * ★ 三个「数据来源」是**互斥**的 ——
   *   一个应用只落在一组里，所以它们的和正好等于应用总数。
   */
  function renderFilterCounts(groups, visible) {
    const host = document.querySelector('#platformAppsFilter');
    if (!host) return;
    const allRows = groups.flatMap(group => group.rows);
    const availabilityOf = connection =>
      applicationAvailability[connection && connection.backend] || 'no_data';
    const counts = {
      all: allRows.length,
      pending: allRows.filter(row => row.pending).length,
      usable: 0,
      platform_unavailable: 0,
      not_integrated: 0,
    };
    // 应用只算一次 ——
    const seen = new Set();
    for (const row of allRows) {
      const backend = row.connection && row.connection.backend;
      if (!backend || seen.has(backend)) continue;
      seen.add(backend);
      const availability = availabilityOf(row.connection);
      if (availability === 'usable') counts.usable += 1;
      else if (availability === 'platform_unavailable') counts.platform_unavailable += 1;
      else if (availability === 'not_integrated') counts.not_integrated += 1;
    }
    host.querySelectorAll('[data-apps-filter]').forEach(button => {
      const mode = button.dataset.appsFilter;
      const count = counts[mode];
      const slot = button.querySelector('.apps-filter-count');
      if (!slot) return;
      // ★ 「只看未授权」与三个「数据来源」是**两个维度** ——
      //   它们可以叠着看（哪些是还没连、且值得连的）。
      //   而「数据来源」那三个互斥，不能同时选两个。
      //   → 计数按**当前选中状态**算，
      //     读者看到的数字就是他点下去会看到的行数。
      const current = document.querySelector('#platformAppsFilter')?.dataset.mode || 'all';
      const availabilityModes = ['usable', 'platform_unavailable', 'not_integrated'];
      let shown = count;
      if (current !== 'all' && current !== mode) {
        if (availabilityModes.includes(current) && availabilityModes.includes(mode)) {
          // 两个互斥的来源同时选中 → 结果为空。
          shown = 0;
        } else if (current === 'pending' && availabilityModes.includes(mode)) {
          // 「还没连」×「某个来源」——
          shown = visibleCount(groups, current, mode);
        }
      }
      slot.textContent = shown === undefined ? '' : String(shown);
    });
  }

  /**
   * 顶部结论条 —— 一打开就知道「还差多少、哪几家有问题」。
   *
   * ★ 以前读者要自己把五十六行扫一遍才知道答案。
   * ★ 现在先说结论：几家店、已连几项、待处理几项；
   *   问题灯（授权失效 / 未回跳 / 回调失败 / 缺时区）直接列出来，
   *   旁边一个「只看待处理」的入口 —— 读者十有八九就是为这个来的。
   */
  function renderVerdictBar(groups) {
    const host = document.querySelector('#platformAppsVerdict');
    if (!host) return;
    const allRows = groups.flatMap(group => group.rows);
    const total = allRows.length;
    const done = allRows.filter(row => row.authorized).length;
    const pending = allRows.filter(row => row.pending).length;
    const missingTz = groups.filter(group => !group.shop.timezone || group.portalTimezoneMissing).length;
    const expired = allRows.filter(row => row.reauthRequired).length;
    const unreturned = allRows.filter(row => row.unreturnedFlag).length;
    const failed = allRows.filter(row => row.failedFlag).length;
    const attention = pending + missingTz + expired;
    const clean = attention === 0;
    const pillKind = clean ? 'good' : 'warn';
    const pillText = clean
      ? t('verdictReady')
      : (pending > 0
        ? t('verdictPending', { count: pending })
        : t('verdictAttention', { count: missingTz + expired }));
    // ★ 需要处理的具体店铺列成小标签 —— 读者不用自己去找是哪一家。
    const alerts = [];
    for (const group of groups) {
      const shopName = group.shop.operatorLabel || group.shop.displayName || group.shop.shopId;
      if (!group.shop.timezone || group.portalTimezoneMissing) {
        alerts.push(`<span class="apps-alert-chip is-warn">${esc(shopName)} · ${esc(t('alertTzShort'))}</span>`);
      }
      for (const row of group.rows) {
        if (row.reauthRequired) {
          alerts.push(`<span class="apps-alert-chip is-error">${esc(shopName)} · ${esc(applicationName(row.connection))} ${esc(t('alertExpiredShort'))}</span>`);
        } else if (row.unreturnedFlag) {
          alerts.push(`<span class="apps-alert-chip is-warn">${esc(shopName)} · ${esc(applicationName(row.connection))} ${esc(t('alertUnreturnedShort'))}</span>`);
        } else if (row.failedFlag) {
          alerts.push(`<span class="apps-alert-chip is-error">${esc(shopName)} · ${esc(applicationName(row.connection))} ${esc(t('alertFailedShort'))}</span>`);
        }
      }
    }
    const shownAlerts = alerts.slice(0, 8);
    if (alerts.length > shownAlerts.length) {
      shownAlerts.push(`<span class="apps-alert-chip">${esc(t('alertMore', { count: alerts.length - shownAlerts.length }))}</span>`);
    }
    host.className = `apps-verdictbar ${clean ? 'is-clear' : 'is-attention'}`;
    host.innerHTML = `<div class="apps-verdict-main">
        <span class="apps-verdict-pill ${pillKind}">${esc(pillText)}</span>
        <span class="apps-verdict-text">${esc(t('verdictSummary', { shops: groups.length, done, total }))}</span>
        ${expired ? `<span class="apps-verdict-chip is-error">${esc(t('alertExpired', { count: expired }))}</span>` : ''}
        ${unreturned ? `<span class="apps-verdict-chip is-warn">${esc(t('alertUnreturned', { count: unreturned }))}</span>` : ''}
        ${failed ? `<span class="apps-verdict-chip is-error">${esc(t('alertFailed', { count: failed }))}</span>` : ''}
        ${missingTz ? `<span class="apps-verdict-chip is-warn">${esc(t('alertMissingTz', { count: missingTz }))}</span>` : ''}
        ${pending > 0 ? `<button type="button" class="apps-verdict-action" id="platformVerdictPending">${esc(t('verdictAction', { count: pending }))}</button>` : ''}
      </div>
      ${shownAlerts.length ? `<details class="apps-verdict-details"><summary>${esc(t('verdictDetails', { count: alerts.length }))}</summary><div class="apps-verdict-alerts">${shownAlerts.join('')}</div></details>` : ''}`;
  }

  /**
   * 「还没连」与「某个数据来源」同时选中的行数。
   *
   * ★ 这是读者最常用的一问：
   *   **哪些应用我还没连，而且连了确实有数** ——
   *   「能拿到数」那一组里还没连上的那些。
   */
  function visibleCount(groups, pendingMode, availabilityMode) {
    const availabilityOf = connection =>
      applicationAvailability[connection && connection.backend] || 'no_data';
    return groups.flatMap(group => group.rows)
      .filter(row => row.pending && availabilityOf(row.connection) === availabilityMode).length;
  }

  /**
   * 应用目录 —— 每个应用**一次**，不是每家店一次。
   *
   * ★ ★ 这是这一页最大的重复 ——
   *   `App Category: ERP System` 与 `live partner id 2045604`
   *   是**应用的属性**，而表是「店铺 × 应用」——
   *   同一个应用在 7 家店里，就是同一行字写 7 遍。
   *   ★ 而那两行字还把应用列撑得很宽，
   *     于是「说明 / 授权状态 / 连接」三列被推出了屏幕 ——
   *     读者要横着拖才看得见「连接」按钮。
   *
   *   → 把它们收到这里：一个应用一行，写一次。
   *     表格里只留**每家店不同**的东西：名字、角色、状态、按钮。
   *
   * ★ 为什么读者还需要这些 ——
   *   他要去后台 App List 上核对那一个号（partner id 是要去核对的），
   *   而 App Category 决定这个应用能拿到什么。
   *   所以不能删，只是不能写七遍。
   */
  function renderApplicationCatalogue(groups) {
    const host = document.querySelector('#platformAppsCatalogueTable');
    const panel = document.querySelector('#platformAppsCatalogue');
    if (!host || !panel) return;
    const availabilityOf = connection =>
      applicationAvailability[connection && connection.backend] || 'no_data';
    // ★ 每个应用只列一次 —— 一个应用在几家店里都是同一件事。
    const byBackend = new Map();
    for (const group of groups) {
      for (const row of group.rows) {
        const backend = row.connection && row.connection.backend;
        if (!backend || byBackend.has(backend)) continue;
        byBackend.set(backend, { connection: row.connection, availability: availabilityOf(row.connection) });
      }
    }
    if (!byBackend.size) {
      panel.classList.add('hidden');
      if (typeof panel.setAttribute === 'function') panel.setAttribute('hidden', '');
      return;
    }
    // ★ ★ 要把 **hidden 属性**也去掉 ——
    //   模板里那一处是 `<details ... hidden>`，
    //   而 hidden 是 HTML 属性，不是 class ——
    //   只去掉 class 上的 hidden，它仍然 display:none，
    //   整个目录在页面上根本不存在。
    panel.classList.remove('hidden');
    if (typeof panel.removeAttribute === 'function') panel.removeAttribute('hidden');
    // ★ 收起的时候，读者也该知道里面有几个应用 ——
    //   否则那行字只是个标题，不知道点开值不值。
    const countSlot = document.querySelector('#platformAppsCatalogueCount');
    if (countSlot) countSlot.textContent = t('catalogueCount', { count: byBackend.size });
    const rows = [...byBackend.values()].map(entry => {
      const row = entry;
      const connection = row.connection;
      return `<tr>
        <td class="apps-cat-name">${esc(applicationName(connection))}
          <small>${esc(roleLabelOf(connection))}</small></td>
        <td class="apps-cat-scope">${esc(connection.category || '—')}</td>
        <td class="apps-cat-category">${esc(applicationCategoriesByBackend[connection.backend] || '—')}</td>
        <td class="apps-cat-partner">${partnerIdMarkup(connection)}</td>
        <td class="apps-cat-availability">${availabilityMarkup(connection)}${unavailableMarkup(row.connection)}</td>
      </tr>`;
    }).join('');
    host.innerHTML = `<p class="apps-cat-note">${esc(t('registerRedirect'))}</p>
      <table class="apps-cat-table">
      <thead><tr>
        <th scope="col">${esc(t('catColApp'))}</th>
        <th scope="col">${esc(t('catColScope'))}</th>
        <th scope="col">${esc(t('catColCategory'))}</th>
        <th scope="col">${esc(t('catColPartner'))}</th>
        <th scope="col">${esc(t('catColAvailability'))}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  /**
   * 回调域名 —— 一个，所有应用都是这一个。
   *
   * ★ 开放平台里每个应用都有两个框：
   *   Test Redirect URL Domain 与 Live Redirect URL Domain，
   *   ★ 两个都填**这一个域名**。
   *   ★ **框里只有域名，路径不填** ——
   *     填带路径的，平台答
   *     「Invalid redirect url domain, please fill in a valid domain」。
   *   ★ 而我们发给 Shopee 的 redirect_uri 是完整的一串，
   *     它只要域名部分跟这里一致 ——
   *     而那串就在配置里，域名本来就是同一个。
   *
   * ★ 为什么值得单独写一块 ——
   *   八个应用八个框，全是同一个域名。
   *   每行都写一遍是八份噪音，
   *   而读者真正需要的只有一份：填哪个。
   */
  function renderCallbackDomain() {
    const host = document.querySelector('#platformAppsCallbackDomain');
    if (!host) return;
    const domain = redirectDomain();
    if (!domain) { host.classList.add('hidden'); return; }
    host.classList.remove('hidden');
    host.innerHTML = `<div class="apps-callback-domain-title">${esc(t('callbackDomainTitle'))}</div>
      <div class="apps-callback-domain-value"><code>${esc(domain)}</code></div>
      <div class="apps-callback-domain-note">${esc(t('callbackDomainNote'))}</div>`;
  }

  function formatDay(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value || '');
    return date.toISOString().slice(0, 10);
  }

  /** 把两字母国家代码画成国旗；非法代码返回空串，不猜。 */
  function countryFlag(code) {
    const text = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(text)) return '';
    return String.fromCodePoint(...[...text].map(ch => 0x1f1e6 + ch.charCodeAt(0) - 65));
  }

  /**
   * The shops the reader may connect an application for, and the state of
   * each application for the shop chosen.
   */
  /**
   * 搭「其它应用」这一段的表格外壳。
   *
   * ★ 只搭一次 ——
   *   筛选按钮在哪个模式、能力分组写了什么、告警说了什么，
   *   都在这些容器里；每次刷新都重建它们，
   *   等于每次都把读者刚才的筛选与提示清掉。
   *
   * ★ ★ 这一段现在是**唯一的**来源 ——
   *   窗口模板里原来还有一份一模一样的内容，
   *   而模板先于构建器出现，
   *   于是构建器每次都提前返回（它看见表已经在那里了）——
   *   两份各写一遍，改一处就有一处对不上。
   *   → 模板里只留一个空容器，内容全在这里生成。
   *
   * ★ 顺序也是这里定的 ——
   *   筛选与摘要（读者要找的东西）在上，
   *   表（真正的答案）在中，
   *   能力分组与回调域名（参考与配置）在下。
   *   以前回调域名夹在分组与表之间，
   *   把答案推到了屏幕外面。
   */
  function ensureAppsShell(host) {
    if (host.querySelector('#platformAppsTable')) return;
    // ★ 新增店铺表单原本在模板里（源码顺序在 #platformShopeeApps 之前），
    //   这里把它搬进操作栏，保持「新增店铺」是主按钮、不另占一行。
    const addShop = document.getElementById('platformShopAdd');
    host.innerHTML = `
      <div class="auth-console" id="authConsole">
        <div class="auth-kpis" id="authKpis"></div>
        <div class="auth-toolbar" id="authToolbar">
          <div class="auth-toolbar-add" id="authAddShopSlot"></div>
          <input type="search" class="apps-search" id="platformAppsSearch" placeholder="搜索店铺名 / 品牌 / 店铺 ID" autocomplete="off" aria-label="搜索店铺名 / 品牌 / 店铺 ID" />
          <select class="auth-select" id="authCountryFilter" aria-label="国家筛选"></select>
          <select class="apps-brand-filter" id="platformAppsBrand" aria-label="${esc(t('brandAll'))}"></select>
          <select class="auth-select" id="authAppFilter" aria-label="应用名称筛选"></select>
          <select class="auth-select" id="authStatusFilter" aria-label="授权状态筛选">
            <option value="">全部状态</option>
            <option value="ready">全部已连通</option>
            <option value="pending">存在待授权</option>
            <option value="callback">回调异常</option>
            <option value="limited">含平台受限接口</option>
          </select>
          <select class="auth-select" id="authIssueFilter" aria-label="异常类型筛选">
            <option value="">全部异常</option>
            <option value="tz">时区缺失</option>
            <option value="currency">币种缺失</option>
            <option value="callback">回调失败</option>
            <option value="credential">凭据未配置</option>
          </select>
          <select class="auth-select" id="authViewMode" aria-label="视图切换">
            <option value="shop">按店铺视图</option>
            <option value="brand">按品牌分组视图</option>
            <option value="country">按国家站点分组视图</option>
          </select>
          <select class="auth-select" id="authBatchSelect" aria-label="批量操作">
            <option value="">批量操作</option>
            <option value="batch_authorize">批量唤起授权</option>
            <option value="batch_refresh">批量刷新授权回调</option>
            <option value="batch_fix_config">批量补时区配置</option>
            <option value="batch_export">批量导出台账</option>
            <option value="batch_delete">批量删除</option>
          </select>
          <button type="button" class="auth-action" id="authBatchRun">执行</button>
          <button type="button" class="auth-action" id="authColumnBtn" title="自定义列显示隐藏">列显示</button>
          <button type="button" class="auth-action" id="authSaveViewBtn" title="保存当前筛选条件为快捷视图">保存视图</button>
          <button type="button" class="auth-help" id="authHelpBtn" aria-label="平台能力边界文档" title="平台能力边界文档">ⓘ</button>
        </div>
        <div class="auth-column-popover hidden" id="authColumnPopover"></div>
        <div class="auth-countdown hidden" id="authCountdown" role="status">
          <span id="authCountdownText"></span>
          <button type="button" class="auth-countdown-close" id="authCountdownClose" aria-label="关闭授权倒计时提示" title="关闭">✕</button>
        </div>
        <div class="auth-quickbar" id="authQuickbar"></div>
        <div class="auth-saved-views" id="authSavedViews"></div>
        <div class="auth-batch-bar hidden" id="authBatchBar">
          <strong id="authBatchCount"></strong>
          <button type="button" class="auth-action" data-auth-batch="batch_authorize">批量唤起授权</button>
          <button type="button" class="auth-action" data-auth-batch="batch_refresh">刷新回调</button>
          <button type="button" class="auth-action" data-auth-batch="batch_fix_config">补时区配置</button>
          <button type="button" class="auth-action" data-auth-batch="batch_export">导出台账</button>
          <button type="button" class="auth-action danger" data-auth-batch="batch_delete">批量删除</button>
          <button type="button" class="auth-action" data-auth-batch="clear">取消选择</button>
        </div>
        <div class="auth-toast hidden" id="authToast" role="status" aria-live="polite"></div>
        <div class="apps-table-wrap auth-table-wrap">
          <table class="apps-table auth-table">
            <thead id="platformAppsHead"></thead>
            <tbody id="platformAppsTable"></tbody>
          </table>
        </div>
        <div class="auth-footer">
          <button type="button" class="auth-action" id="authLogsBtn">操作日志</button>
          <button type="button" class="auth-action primary" id="authExportBtn">导出台账</button>
          <span id="authFooterCount"></span>
        </div>
        <details class="auth-legacy-ref">
          <summary>参考信息：能力分组 / 应用目录 / 回调域名</summary>
          <div class="apps-verdictbar" id="platformAppsVerdict"></div>
          <p class="apps-summary" id="platformAppsSummary"></p>
          <div class="apps-filter" id="platformAppsFilter" data-mode="all">
            <button type="button" class="ghost is-on" data-apps-filter="all">全部<span class="apps-filter-count"></span></button>
            <button type="button" class="ghost" data-apps-filter="pending">未授权<span class="apps-filter-count"></span></button>
            <button type="button" class="ghost" data-apps-filter="usable">可用<span class="apps-filter-count"></span></button>
            <button type="button" class="ghost" data-apps-filter="platform_unavailable">平台受限<span class="apps-filter-count"></span></button>
            <button type="button" class="ghost" data-apps-filter="not_integrated">未接入<span class="apps-filter-count"></span></button>
          </div>
          <div class="apps-groups" id="platformAppsGroups"></div>
        </details>
      </div>`;
    const slot = document.getElementById('authAddShopSlot');
    if (slot && addShop) slot.appendChild(addShop);
    renderAuthColumnPopover();
    ensureAuthModals();
  }

  /**
   * 授权管理 / 批量操作 / 操作日志弹窗必须挂在 body 下，不能留在内嵌的
   * 「平台接入」面板里：内嵌容器有 .connections-backdrop.is-embedded 的
   * 专属样式（隐藏 .connections-close、宽度拉满），会连带把这些子弹窗的
   * 关闭按钮隐藏、弹窗撑成整片面板。
   */
  function ensureAuthModals() {
    if (document.getElementById('authManageModal')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `      <!-- 授权管理 / 批量操作 / 操作日志弹窗 -->
      <div class="connections-backdrop auth-backdrop hidden" id="authManageModal">
        <div class="connections-modal auth-manage-modal" role="dialog" aria-modal="true" aria-labelledby="authManageTitle">
          <div class="connections-head">
            <div><h2 id="authManageTitle">授权管理</h2><p id="authManageMeta"></p></div>
            <button type="button" class="connections-close" id="authManageClose" aria-label="关闭">✕</button>
          </div>
          <div class="auth-manage-body">
            <div class="auth-manage-list" id="authManageList"></div>
            <p class="apps-note" id="authManageTip" hidden></p>
          </div>
        </div>
      </div>
      <div class="connections-backdrop auth-backdrop hidden" id="authBatchModal">
        <div class="connections-modal auth-batch-modal" role="dialog" aria-modal="true" aria-labelledby="authBatchTitle">
          <div class="connections-head">
            <div><h2 id="authBatchTitle">批量操作</h2></div>
            <button type="button" class="connections-close" id="authBatchClose" aria-label="关闭">✕</button>
          </div>
          <div class="auth-manage-body">
            <div id="authBatchBody"></div>
            <div class="auth-batch-delete-confirm hidden" id="authBatchDeleteConfirm">
              <label>输入 <code>DELETE</code> 确认批量删除：<input type="text" id="authBatchDeleteInput" autocomplete="off" /></label>
              <button type="button" class="auth-action danger" id="authBatchConfirmDelete" disabled>确认删除</button>
            </div>
          </div>
        </div>
      </div>
      <div class="connections-backdrop auth-backdrop hidden" id="authLogsModal">
        <div class="connections-modal auth-logs-modal" role="dialog" aria-modal="true" aria-labelledby="authLogsTitle">
          <div class="connections-head">
            <div><h2 id="authLogsTitle">操作日志（本次会话）</h2><p>仅记录当前页面实际执行过的授权与运维操作，不虚构历史。</p></div>
            <button type="button" class="connections-close" id="authLogsClose" aria-label="关闭">✕</button>
          </div>
          <div class="auth-manage-body"><ul class="auth-logs-list" id="authLogsList"></ul></div>
        </div>
      </div>`;
    while (wrap.firstElementChild) document.body.appendChild(wrap.firstElementChild);
  }

  async function loadShopeeApps() {
    const host = document.querySelector('#platformShopeeApps');
    if (!host) return true;
    restoreShopeeData();
    let shops = [];
    let connections = [];
    let statuses = [];
    let degraded = false;
    try {
      const payload = await request('/api/shopee-analytics/shops?include_inactive=1');
      shops = Array.isArray(payload && payload.shops) ? payload.shops : [];
    } catch (error) {
      // ★ 页面已经显示过真实绑定时就重画缓存，不再把整块替换成 HTTP 502。
      if (lastShopeeData) {
        renderShopeeApps(lastShopeeData.statuses, lastShopeeData.shops, lastShopeeData.connections);
        setRefreshHint(t('refreshFailed'), true);
        return false;
      }
      host.innerHTML = `<p class="apps-empty">${esc(t('refreshFailedNoData'))}</p>`;
      return false;
    }
    // ★ ERP、Brand Portal、视频、直播这四种连接的状态在另一个接口里 ——
    //   现在和五种应用角色合成一张表，那个接口也得读。
    try {
      const payload = await request('/api/shopee-analytics/shop-connections');
      connections = Array.isArray(payload && payload.shops) ? payload.shops : [];
      // ★ 后台的应用名到了 ——
      //   名字只有一处（后端 src/backend-applications.js），
      //   后台改了名这里就跟着变。
      const named = connections.find(row => row && row.applicationNames);
      if (named) {
        // ★ 按**后台的应用**作键 ——
        //   这跟 APPLICATION_DISPLAY_NAMES（按系统角色）不是一回事。
        applicationNamesByBackend = { ...applicationNamesByBackend, ...named.applicationNames };
        applicationCategoriesByBackend = {
          ...applicationCategoriesByBackend, ...(named.applicationCategories || {}),
        };
        applicationPartnerIds = { ...applicationPartnerIds, ...(named.applicationPartnerIds || {}) };
        applicationUnavailable = { ...applicationUnavailable, ...(named.applicationUnavailable || {}) };
        applicationAvailability = { ...applicationAvailability, ...(named.applicationAvailability || {}) };
        roleLabels = { ...roleLabels, ...(named.roleLabels || {}) };
        callbackDomains = { ...callbackDomains, ...(named.callbackDomains || {}) };
      }
    } catch (error) {
      // ★ 没有缓存时不能把「读取失败」误画成每一项都「未授权」。
      if (!lastShopeeData) {
        host.innerHTML = `<p class="apps-empty">${esc(t('refreshFailedNoData'))}</p>`;
        return false;
      }
      connections = lastShopeeData.connections;
      degraded = true;
    }
    if (!shops.length) {
      host.innerHTML = `<p class="apps-empty">${esc(t('empty'))}</p>`;
      return true;
    }
    // ★ 这一段以前是把整个区块**覆盖**掉 ——
    //   于是模板里的筛选按钮、能力分组、回调域名与两条提示
    //   全被删掉了：代码都写着，页面上一个都没有，
    //   功能一直是死的（筛选点了没反应，分组根本不会出现）。
    //   → 现在只搭表格的壳，其余容器保留。
    ensureAppsShell(host);
    // ★ 第一次打开默认聚焦「未完成」——
    //   读者来这儿十有八九是为了看还差什么。
    //   从某家店跳进来时除外（那时要看全部，才找得到这家店）。
    const filterBox = host.querySelector('#platformAppsFilter');
    if (filterBox) {
      const modal = document.getElementById('platformConnectionsModal');
      const focusShop = modal && modal.dataset ? modal.dataset.focusShop : '';
      if (focusShop) {
        filterBox.dataset.mode = 'all';
        delete filterBox.dataset.userPicked;
        filterBox.querySelectorAll('[data-apps-filter]').forEach(item => {
          item.classList.toggle('is-on', item.dataset.appsFilter === 'all');
        });
      } else if (filterBox.dataset.userPicked !== '1') {
        filterBox.dataset.autoDefault = '1';
      }
    }
    try {
      // 一次读全部店铺 —— 表格要的就是这个，而不是一个店一个店地读。
      const payload = await request('/api/shopee-analytics/app/status-all');
      statuses = (payload && payload.apps) || [];
    } catch (error) {
      if (!lastShopeeData) {
        host.innerHTML = `<p class="apps-empty">${esc(t('refreshFailedNoData'))}</p>`;
        return false;
      }
      statuses = lastShopeeData.statuses;
      degraded = true;
    }
    // ★ 记下每家店的档案 —— 编辑弹窗要用它填表单。
    shopArchive = new Map();
    for (const shop of shops) {
      const row = connections.find(item => Number(item.shopId) === Number(shop.shopId));
      shopArchive.set(Number(shop.shopId), {
        shopId: Number(shop.shopId),
        displayName: shop.displayName || '',
        brandCode: shop.brandCode || '',
        brandName: shop.brandName || '',
        countryCode: shop.countryCode || '',
        // ★ 账号分组优先取连接接口那份 ——
        //   那是聚合过的（连同同账号下的其它店），
        //   /shops 那个接口不带这部分。
        accountGroup: (row && row.accountGroup) || shop.accountGroup || '',
        accountGroupShops: (row && row.accountGroupShops) || [],
        accountGroupSize: (row && row.accountGroupSize) || 0,
        note: shop.note || '',
        active: shop.active !== false,
        // ★ 增强编辑字段 —— /shops 接口已经带回来了。
        currency: shop.currency || '',
        timezone: shop.timezoneConfigured ? (shop.timezone || '') : '',
        timezoneConfigured: Boolean(shop.timezoneConfigured),
        timezoneInferred: shop.timezone || '',
        sortOrder: shop.sortOrder != null ? shop.sortOrder : 0,
        operatorLabel: shop.operatorLabel || '',
        importSourceShopName: shop.importSourceShopName || '',
        analyticsStartDate: shop.analyticsStartDate || '',
      });
    }
    rememberShopeeData({ statuses, shops, connections });
    renderShopeeApps(statuses, shops, connections);
    if (pendingHighlight) highlightShop(pendingHighlight);
    if (degraded) setRefreshHint(t('refreshPartial'), true);
    return !degraded;
  }

  // ★ 编辑店铺档案 ——
  //   3PF 场景下同一个卖家账号挂着好几家店，
  //   而显示名、品牌、账号分组都是我们自己记的 ——
  //   记错了只能改数据库，读者在页面上没法自己纠正。
  // ★ 改的是档案，不动平台上的店铺与授权。
  function openShopProfileEditor(shopId) {
    const modal = document.getElementById('shopProfileEditModal');
    if (!modal) return;
    const record = shopArchive.get(Number(shopId));
    if (!record) return;
    const set = (id, value) => {
      const node = document.getElementById(id);
      if (node) node.value = value == null ? '' : String(value);
    };
    const setText = (id, text) => {
      const node = document.getElementById(id);
      if (node) node.textContent = text;
    };
    const title = document.getElementById('shopProfileEditTitle');
    const sub = document.getElementById('shopProfileEditSub');
    const status = document.getElementById('shopProfileEditStatus');
    if (title) title.textContent = `${t('editShopTitle')} · ${record.displayName || record.shopId}`;
    if (sub) sub.textContent = t('editShopSub');
    if (status) { status.textContent = ''; status.className = 'shop-profile-edit-status'; }
    // ★ 标签用当前语言重写一遍 —— 原来这些写在 HTML 里是中文写死的。
    setText('shopProfileEditLabelDisplayName', t('editDisplayName'));
    setText('shopProfileEditLabelBrandCode', t('editBrandCode'));
    setText('shopProfileEditLabelBrandName', t('editBrandName'));
    setText('shopProfileEditLabelCountryCode', t('editCountryCode'));
    setText('shopProfileEditLabelCurrency', t('editCurrency'));
    setText('shopProfileEditLabelSortOrder', t('editSortOrder'));
    setText('shopProfileEditLabelTimezone', t('editTimezone'));
    setText('shopProfileEditLabelOperatorLabel', t('editOperatorLabel'));
    setText('shopProfileEditLabelImportSourceShopName', t('editImportSourceShopName'));
    setText('shopProfileEditLabelAnalyticsStartDate', t('editAnalyticsStartDate'));
    setText('shopProfileEditLabelAccountGroup', t('editAccountGroup'));
    setText('shopProfileEditLabelNote', t('editNote'));
    setText('shopProfileEditLabelActive', t('editActive'));
    set('shopProfileEditDisplayName', record.displayName);
    set('shopProfileEditBrandCode', record.brandCode);
    set('shopProfileEditBrandName', record.brandName);
    set('shopProfileEditCountryCode', record.countryCode);
    set('shopProfileEditCurrency', record.currency);
    setText('shopProfileEditCurrencyHint', t('editCurrencyHint'));
    set('shopProfileEditSortOrder', record.sortOrder != null ? record.sortOrder : 0);
    // ★ 时区：只有档案里真的钉死了才预填写回值；
    //   没钉死的留空，让读者知道「留空=按国家推断」，placeholder 给推断值。
    set('shopProfileEditTimezone', record.timezoneConfigured ? record.timezone : '');
    const tzHint = document.getElementById('shopProfileEditTimezoneHint');
    if (tzHint) {
      tzHint.textContent = t('editTimezoneHint')
        + (record.timezoneInferred ? ` （当前推断：${record.timezoneInferred}）` : '');
    }
    const tzInput = document.getElementById('shopProfileEditTimezone');
    if (tzInput) tzInput.placeholder = record.timezoneInferred || 'Asia/Jakarta';
    set('shopProfileEditOperatorLabel', record.operatorLabel);
    set('shopProfileEditImportSourceShopName', record.importSourceShopName);
    set('shopProfileEditAnalyticsStartDate', record.analyticsStartDate);
    set('shopProfileEditAccountGroup', record.accountGroup);
    set('shopProfileEditNote', record.note);
    const active = document.getElementById('shopProfileEditActive');
    if (active) active.checked = record.active !== false;
    // ★ 账号分组那一栏的说明 ——
    //   这条提示是 3PF 场景的关键：
    //   同一账号下的几家店填同一个值，重新授权时才知道该勾哪几个。
    const hint = document.getElementById('shopProfileEditAccountGroupHint');
    if (hint) {
      const siblings = (record.accountGroupShops || [])
        .map(item => item.displayName || item.shopId).join('、');
      hint.textContent = t('editAccountGroupHint')
        + (siblings ? `\n当前分组里的其它店：${siblings}` : '');
    }
    modal.classList.remove('hidden');
    modal.dataset.shopId = String(record.shopId);
  }

  function closeShopProfileEditor() {
    const modal = document.getElementById('shopProfileEditModal');
    if (!modal) return;
    modal.classList.add('hidden');
    delete modal.dataset.shopId;
  }

  async function saveShopProfile(event) {
    event.preventDefault();
    const modal = document.getElementById('shopProfileEditModal');
    const status = document.getElementById('shopProfileEditStatus');
    if (!modal) return;
    const shopId = Number(modal.dataset.shopId);
    if (!Number.isSafeInteger(shopId) || shopId <= 0) return;
    const value = id => {
      const node = document.getElementById(id);
      return node ? node.value.trim() : '';
    };
    const activeNode = document.getElementById('shopProfileEditActive');
    const payload = {
      shopId,
      displayName: value('shopProfileEditDisplayName'),
      brandCode: value('shopProfileEditBrandCode'),
      brandName: value('shopProfileEditBrandName'),
      countryCode: value('shopProfileEditCountryCode').toUpperCase(),
      accountGroup: value('shopProfileEditAccountGroup'),
      note: value('shopProfileEditNote'),
      active: activeNode ? Boolean(activeNode.checked) : true,
      // ★ 增强编辑字段
      currency: value('shopProfileEditCurrency').toUpperCase(),
      timezone: value('shopProfileEditTimezone'),
      sortOrder: value('shopProfileEditSortOrder'),
      operatorLabel: value('shopProfileEditOperatorLabel'),
      importSourceShopName: value('shopProfileEditImportSourceShopName'),
      analyticsStartDate: value('shopProfileEditAnalyticsStartDate'),
    };
    const setStatus = (text, cls) => {
      if (!status) return;
      status.textContent = text;
      status.className = 'shop-profile-edit-status' + (cls ? ` is-${cls}` : '');
    };
    const saveBtn = document.getElementById('shopProfileEditSaveBtn');
    if (saveBtn) saveBtn.disabled = true;
    try {
      await request(`${API}/shop-connections/profile`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setStatus(t('editSaved'), 'ok');
      closeShopProfileEditor();
      // ★ 立刻重画 —— 读者改完要马上看到结果，
      //   而不是关掉弹窗发现什么都没变。
      await loadShopeeApps();
    } catch (error) {
      const message = String((error && error.message) || error);
      setStatus(message || t('editFailed'), 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  // ★ 彻底删除店铺 ——
  //   1) 先读影响面（会删多少张表多少行），摆给操作人看；
  //   2) 强制输入店名，名字对不上「彻底删除」按钮不可点 —— 防误触；
  //   3) 后端还会再校验一遍名字 + 超管权限，并先备份再删。
  let pendingDelete = { shopId: null, expected: '' };

  async function openShopDeleteModal(shopId) {
    const modal = document.getElementById('shopDeleteModal');
    if (!modal) return;
    const record = shopArchive.get(Number(shopId));
    const status = document.getElementById('shopDeleteStatus');
    if (status) { status.textContent = ''; status.className = 'shop-profile-edit-status'; }
    const title = document.getElementById('shopDeleteTitle');
    const sub = document.getElementById('shopDeleteSub');
    const warn = document.getElementById('shopDeleteWarning');
    const labelNode = document.getElementById('shopDeleteConfirmLabel');
    const input = document.getElementById('shopDeleteConfirmInput');
    const confirmBtn = document.getElementById('shopDeleteConfirmBtn');
    if (title) title.textContent = t('deleteTitle');
    if (sub) sub.textContent = t('deleteSub');
    if (warn) warn.textContent = t('deleteWarning');
    if (input) input.value = '';
    if (confirmBtn) confirmBtn.disabled = true;
    pendingDelete = { shopId: Number(shopId), expected: record ? (record.displayName || '') : '' };
    // 先用本地已知的店名占位；影响面接口回来后以服务端为准再刷新一遍。
    if (labelNode) labelNode.textContent = t('deleteConfirmLabel', { name: pendingDelete.expected });
    if (input) input.placeholder = t('deleteConfirmPlaceholder');
    if (confirmBtn) confirmBtn.textContent = t('deleteConfirmBtn');
    modal.classList.remove('hidden');
    modal.dataset.shopId = String(shopId);
    // 读取影响面
    const impactBox = document.getElementById('shopDeleteImpact');
    if (impactBox) impactBox.innerHTML = '<span class="muted">…</span>';
    try {
      const impact = await request(`${API}/shop-connections/${encodeURIComponent(shopId)}/impact`);
      // ★ 以服务端算出的店名为准（跟它删除时比对的是同一个字段）。
      pendingDelete.expected = impact.displayName || pendingDelete.expected;
      if (labelNode) labelNode.textContent = t('deleteConfirmLabel', { name: pendingDelete.expected });
      if (input) input.placeholder = t('deleteConfirmPlaceholder');
      if (confirmBtn) confirmBtn.textContent = t('deleteConfirmBtn');
      // 以服务端店名为准后，重算一次按钮状态，避免用旧名字点开。
      if (confirmBtn && input) confirmBtn.disabled = input.value.trim() !== pendingDelete.expected;
      if (impactBox) {
        const tables = Object.entries(impact.tables || {}).filter(([, n]) => n > 0)
          .sort((a, b) => b[1] - a[1]);
        if (!impact.totalRows) {
          impactBox.innerHTML = `<div class="impact-total">${esc(t('deleteImpactEmpty'))}</div>`;
        } else {
          impactBox.innerHTML = `<div class="impact-total">${esc(t('deleteImpactTotal', {
            rows: impact.totalRows, tables: tables.length,
          }))}</div><div class="impact-table">${tables.map(([name, n]) =>
            `<code>${esc(name)}</code><span>${esc(String(n))}</span>`).join('')}</div>`;
        }
      }
    } catch (error) {
      if (impactBox) impactBox.innerHTML = `<div class="impact-total">${esc(String(error.message || error))}</div>`;
    }
  }

  function closeShopDeleteModal() {
    const modal = document.getElementById('shopDeleteModal');
    if (!modal) return;
    modal.classList.add('hidden');
    delete modal.dataset.shopId;
    pendingDelete = { shopId: null, expected: '' };
  }

  async function confirmShopDelete() {
    const modal = document.getElementById('shopDeleteModal');
    if (!modal || !pendingDelete.shopId) return;
    const input = document.getElementById('shopDeleteConfirmInput');
    const status = document.getElementById('shopDeleteStatus');
    const confirmBtn = document.getElementById('shopDeleteConfirmBtn');
    const typing = input ? input.value.trim() : '';
    if (typing !== pendingDelete.expected) {
      if (status) { status.textContent = t('deleteNeedMatch'); status.className = 'shop-profile-edit-status is-error'; }
      return;
    }
    if (status) { status.textContent = t('deleteDeleting'); status.className = 'shop-profile-edit-status'; }
    if (confirmBtn) confirmBtn.disabled = true;
    try {
      const result = await request(`${API}/shop-connections/${encodeURIComponent(pendingDelete.shopId)}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirm: typing }),
      });
      const backupName = result && result.backup && result.backup.file;
      closeShopDeleteModal();
      await loadShopeeApps();
      // ★ 删完给个回音 —— 顺带告诉读者备份落在哪，删错了还能找回来。
      const hint = document.getElementById('platformRefreshHint');
      if (hint) {
        hint.textContent = t('deleteDone')
          + (backupName ? ` · ${t('deleteBackupNote', { file: backupName })}` : '');
      }
    } catch (error) {
      const message = String((error && error.message) || error);
      if (status) { status.textContent = message || t('deleteFailed'); status.className = 'shop-profile-edit-status is-error'; }
      if (confirmBtn) confirmBtn.disabled = false;
    }
  }

  function label() {
    const modal = ensureModal();
    const title = modal.querySelector('#platformConnectionsTitle');
    const sub = modal.querySelector('#platformConnectionsSub');
    const refresh = modal.querySelector('#platformConnectionsRefresh');
    const shopeeRefresh = modal.querySelector('#platformShopeeRefresh');
    const tiktokRefresh = modal.querySelector('#platformTiktokRefresh');
    const tiktokConnect = modal.querySelector('#platformTiktokConnect');
    const marketingConnect = modal.querySelector('#platformMarketingConnect');
    const accountConnect = modal.querySelector('#platformAccountConnect');
    const marketingAddAuth = modal.querySelector('#platformMarketingAddAuth');
    const accountAddAuth = modal.querySelector('#platformAccountAddAuth');
    const marketingName = modal.querySelector('#platformMarketingName');
    const marketingScope = modal.querySelector('#platformMarketingScope');
    const accountName = modal.querySelector('#platformAccountName');
    const accountScope = modal.querySelector('#platformAccountScope');
    const note = modal.querySelector('#platformConnectionsNote');
    if (title) title.textContent = t('title');
    if (sub) sub.textContent = t('sub');
    if (refresh) refresh.textContent = t('refresh');
    if (shopeeRefresh) shopeeRefresh.textContent = t('refresh');
    if (tiktokRefresh) tiktokRefresh.textContent = t('refresh');
    if (tiktokConnect) tiktokConnect.textContent = t('tiktokConnectShop');
    if (marketingConnect) marketingConnect.textContent = t('marketingConnect');
    if (accountConnect) accountConnect.textContent = t('accountConnect');
    if (marketingAddAuth) marketingAddAuth.textContent = t('addAuth');
    if (accountAddAuth) accountAddAuth.textContent = t('addAuth');
    if (marketingName) marketingName.textContent = t('marketingName');
    if (marketingScope) marketingScope.textContent = t('marketingScope');
    if (accountName) accountName.textContent = t('accountName');
    if (accountScope) accountScope.textContent = t('accountScope');
    if (note) note.textContent = t('tiktokNote');
    const search = modal.querySelector('#platformAppsSearch');
    if (search) search.placeholder = t('searchPlaceholder');
  }

  /**
   * Which platform's page is being read.
   *
   * The last one read is remembered, so a reader who came to connect
   * TikTok yesterday finds TikTok there today rather than being put
   * back on the other platform.
   */
  function currentTab() {
    const active = document.querySelector('.platform-tab.is-active');
    return active ? active.dataset.platformTab : 'shopee';
  }

  /**
   * Show one platform's page.
   */
  function showTab(name) {
    const tab = name === 'tiktok' ? 'tiktok' : 'shopee';
    document.querySelectorAll('.platform-tab').forEach(button => {
      const on = button.dataset.platformTab === tab;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.platform-panel').forEach(panel => {
      panel.classList.toggle('hidden', panel.dataset.platformPanel !== tab);
    });
    try { sessionStorage.setItem('platformConnectionsTab', tab); } catch (error) { /* a browser that will not remember still gets a page */ }
    // 增强层的筛选/视图/列宽/任务通知按平台隔离，切换时先存当前平台再载入目标平台。
    window.PlatformConnectionsConsole?.setPlatform?.(tab);
    // 合并进来的 ERP 数据概览、能力边界与数据健康矩阵按需加载（已加载过则幂等跳过）。
    if (tab === 'shopee') {
      window.loadShopeeErpOverview?.();
      window.ShopeeOptimization?.ensureMatrixHost?.();
      window.ShopeeOptimization?.loadHealthMatrix?.(false);
      // 每次打开都从授权入口开始，避免停留在说明区让人以为授权表不见了。
      showShopeeSub('auth');
    }
  }

  /**
   * 平台接入弹窗的全局增强层（任务中心 / 消息铃铛 / 埋点 / 列拖拽 / 视图缓存 /
   * 只读角色 / 骨架屏 + 数据概览与矩阵增强）按需懒加载，已加载过则幂等跳过。
   * 增强层失败不影响弹窗本身的授权与数据展示。
   */
  function ensureConsole() {
    if (window.__platformConnectionsConsoleLoading) return;
    window.__platformConnectionsConsoleLoading = true;
    const version = '20261225-discount-merged-v8';
    Promise.all([
      lazyLoadScript(`/platform-connections-console-ui-v1.js?v=${version}`),
      lazyLoadScript(`/platform-connections-overview-ui-v1.js?v=${version}`),
      lazyLoadScript(`/platform-connections-matrix-ui-v1.js?v=${version}`),
    ]).then(() => {
      try { window.PlatformConnectionsConsoleInit?.(); }
      catch (error) { /* 增强层初始化失败时主流程照常可用 */ }
    });
  }

  /** Shopee 子页签内的二级分区：一次只展示一块，避免四张长表平铺。 */
  function showShopeeSub(name) {
    const tab = ['auth', 'overview', 'matrix', 'guide'].includes(name) ? name : 'auth';
    document.querySelectorAll('.shopee-subtab').forEach(button => {
      const on = button.dataset.shopeeSubtab === tab;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.shopee-subpanel').forEach(panel => {
      panel.classList.toggle('hidden', panel.dataset.shopeeSubpanel !== tab);
    });
    if (tab === 'overview') window.loadShopeeErpOverview?.();
    else if (tab === 'guide') {
      if (window.ShopeeCapabilityAuth) window.ShopeeCapabilityAuth.render();
      else lazyLoadScript('/capability-auth-ui-v1.js?v=20261225-platform-connections-console-v15')
        .then(() => window.ShopeeCapabilityAuth?.load?.());
    }
    else if (tab === 'matrix') {
      window.ShopeeOptimization?.ensureMatrixHost?.();
      window.ShopeeOptimization?.loadHealthMatrix?.(false);
    }
    // 增强层按分区切换骨架屏、表格增强与埋点（未加载时静默跳过）。
    window.PlatformConnectionsConsole?.setTab?.(tab);
  }

  /**
   * Read what the page being looked at holds.
   *
   * Only the page in front is read: the other one is not needed yet, and
   * asking for it would make the reader wait for something they are not
   * looking at.
   */
  function loadCurrentTab() {
    // ★ 刷新给个回音 —— 以前点了按钮没有任何变化，
    //   读者不知道是没点上还是在读。
    const refreshBtn = document.getElementById('platformConnectionsRefresh');
    setRefreshHint(t('refreshing'), false);
    if (refreshBtn) refreshBtn.disabled = true;
    const done = currentTab() === 'tiktok'
      ? Promise.resolve(loadTiktok())
      : Promise.all([loadShopee(), loadShopeeApps(), loadShopByShop()]);
    return Promise.resolve(done).catch(() => false).then(results => {
      if (refreshBtn) refreshBtn.disabled = false;
      const list = Array.isArray(results) ? results : [results];
      const failed = list.some(value => value === false);
      if (failed) {
        // 具体是哪一块失败，由那一块自己说明；这里不再盖成「刷新成功」。
        if (!document.getElementById('platformRefreshHint')?.textContent
          || document.getElementById('platformRefreshHint')?.textContent === t('refreshing')) {
          setRefreshHint(t('refreshFailed'), true);
        }
        return;
      }
      const now = new Date();
      const time = [now.getHours(), now.getMinutes()]
        .map(value => String(value).padStart(2, '0')).join(':');
      setRefreshHint(t('refreshedAt', { time }), false);
    });
  }

  /**
   * 按店铺授权的那一块 —— ERP、Brand Portal、视频、直播。
   *
   * ★ 渲染用的是**店铺接口页那一套**（window.ShopeeShopConnections.renderBody），
   *   不在这里重写一遍 ——
   *   两处各写一遍，迟早会写出两套不一样的。
   *   connections.html 那个页面也是用同一个函数渲染的。
   *
   * ★ 按钮的点击由这个窗口自己处理（见下面的委托）——
   *   那些按钮带 data-connect / data-connect-app，
   *   而这一块的 DOM 是别人的渲染器产的，
   *   所以事件要委托到窗口上。
   */
  async function loadShopByShop() {
    const host = document.querySelector('#platformShopByShopBody');
    if (!host) return;
    try {
      const response = await fetch('/api/shopee-analytics/shop-connections', {
        headers: { accept: 'application/json' },
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        location.href = `/login?return=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      if (!response.ok) throw new Error(payload.message || `HTTP ${response.status}`);
      const render = window.ShopeeShopConnections && window.ShopeeShopConnections.renderBody;
      host.innerHTML = render
        ? render(payload)
        : '<p class="apps-note-line">读取中…</p>';
      return true;
    } catch (error) {
      // ★ 已经有真实表格时保留它；第一次读取失败才显示错误。
      if (!host.querySelector('table')) {
        host.innerHTML = `<p class="apps-note-line">读取失败：${esc(error.message)}</p>`;
      }
      return false;
    }
  }

  /**
   * 打开这个窗口。
   *
   * ★ 给一个店铺号，就把那一家的那几行指出来 ——
   *   读者是从「这家店需要授权」走到这里的，一上来就该看见要连的是哪一家，
   *   而不是自己在一张几十行的表里找。
   */
  function open(shopId) {
    const modal = ensureModal();
    // 全局增强层只需在弹窗第一次打开时挂载一次（内部幂等）。
    ensureConsole();
    // ★ 平台接入内嵌在设置页的「平台接入」页签里 ——
    //   先把窗口挂进那个面板，再切到设置视图并点开那个页签。
    const host = document.getElementById('settingsPanelPlatform');
    if (host && modal.parentElement !== host) host.appendChild(modal);
    modal.classList.add('is-embedded');
    label();
    // ★ 切到设置视图 + 平台接入页签。
    //   switchView 在 app.js 里；没有它（老构建）就退化为直接显示面板。
    if (typeof window.switchView === 'function') window.switchView('settings');
    // ★ 内联切到「平台接入」页签的 UI 状态 —— 不经过 showSettingsTab，
    //   因为 showSettingsTab('platform') 会反过来调 open()，形成循环。
    //   这里只切页签的高亮与面板显隐，数据由本函数稍后 loadCurrentTab 读取。
    document.querySelectorAll('.settings-tab[data-settings-tab]').forEach(button => {
      const on = button.dataset.settingsTab === 'platform';
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.settings-panel[data-settings-panel]').forEach(panel => {
      panel.classList.toggle('hidden', panel.dataset.settingsPanel !== 'platform');
    });
    // ★ 从某家店跳进来时记住它 —— 表格默认看「全部」，
    //   高亮才找得到那一家；平常打开时回到「只看未完成」。
    if (shopId) modal.dataset.focusShop = String(shopId);
    else delete modal.dataset.focusShop;
    if (!shopId) {
      const filterBox = modal.querySelector('#platformAppsFilter');
      if (filterBox) delete filterBox.dataset.userPicked;
    }
    // 回到上次看的那一页；但带着店铺来的时候看的是 Shopee 那一页 ——
    // TikTok 页上没有这家店的行。
    let remembered = '';
    try { remembered = sessionStorage.getItem('platformConnectionsTab') || ''; } catch (error) { remembered = ''; }
    showTab(shopId ? 'shopee' : (remembered === 'tiktok' ? 'tiktok' : 'shopee'));
    loadCurrentTab();
    if (shopId) {
      pendingHighlight = Number(shopId);
      // 表格是异步读出来的，读完再指。
      setTimeout(() => highlightShop(pendingHighlight), 400);
    }
  }

  /** 要指出来的那家店，等表格读出来再用。 */
  let pendingHighlight = 0;

  /**
   * 把某一家店的那些行指出来。
   *
   * 不用滚动 —— 表格可能还没读完；行先染上颜色，读完再滚过去。
   */
  function highlightShop(shopId) {
    const id = Number(shopId);
    if (!id) return;
    const rows = document.querySelectorAll('#platformAppsTable tr[data-shop-id]');
    let found = false;
    rows.forEach(row => {
      const match = Number(row.dataset.shopId) === id;
      row.classList.toggle('is-highlighted', match);
      if (match && !found) { found = true; row.scrollIntoView({ block: 'center' }); }
    });
    if (found) pendingHighlight = 0;
  }

  /**
   * The markets a shop may trade in.
   *
   * ★ 与店铺接口页用的是同一份清单 ——
   *   两处各写一遍，迟早会写出两套不一样的国家。
   */
  const MARKETS = [
    { code: 'ID', label: '印度尼西亚' },
    { code: 'MY', label: '马来西亚' },
    { code: 'TH', label: '泰国' },
    { code: 'VN', label: '越南' },
    { code: 'PH', label: '菲律宾' },
    { code: 'SG', label: '新加坡' },
    { code: 'TW', label: '中国台湾' },
    { code: 'BR', label: '巴西' },
    { code: 'MX', label: '墨西哥' },
  ];

  /**
   * 新增一家还没在册的店。
   *
   * ★ 走的是 ERP 的授权链接（shopId=0 + register）——
   *   那一条路上，店铺编号要等授权码换回来才知道，
   *   所以表单里的国家、品牌、显示名一路带着走。
   */
  function wireAddShopForm() {
    const country = document.querySelector('#shopAddCountry');
    const brand = document.querySelector('#shopAddBrand');
    const name = document.querySelector('#shopAddName');
    const submit = document.querySelector('#shopAddSubmit');
    const error = document.querySelector('#shopAddError');
    if (!country || !brand || !name || !submit || !error) return;
    if (!country.options.length) {
      country.innerHTML = MARKETS
        .map(market => `<option value="${esc(market.code)}">${esc(market.label)}（${esc(market.code)}）</option>`)
        .join('');
    }
    submit.addEventListener('click', async event => {
      event.preventDefault();
      const payload = {
        country_code: (country.value || '').trim(),
        brand_code: (brand.value || '').trim(),
        display_name: (name.value || '').trim(),
      };
      if (!payload.country_code || !payload.brand_code || !payload.display_name) {
        error.hidden = false;
        error.textContent = '国家、品牌与显示名都要填。';
        return;
      }
      error.hidden = true;
      submit.disabled = true;
      submit.textContent = '正在跳转…';
      try {
        const response = await fetch('/api/shopee-analytics/shop-connections/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message || body.error || `HTTP ${response.status}`);
        location.href = body.authorizationUrl;
      } catch (submitError) {
        error.hidden = false;
        error.textContent = submitError.message || String(submitError);
        submit.disabled = false;
        submit.textContent = '开始授权';
      }
    });
  }

  function close() {
    // ★ 平台接入是设置页里的一个页签，没有「关闭」——切回系统设置页签即可。
    if (typeof window.showSettingsTab === 'function') window.showSettingsTab('system');
  }

  function togglePlatformExpand(force) {
    const backdrop = document.getElementById('platformConnectionsModal');
    if (!backdrop) return;
    const expanded = force === undefined ? !backdrop.classList.contains('is-expanded') : Boolean(force);
    backdrop.classList.toggle('is-expanded', expanded);
    const btn = document.getElementById('platformConnectionsExpand');
    if (btn) {
      btn.textContent = expanded ? '⤡' : '⛶';
      btn.setAttribute('aria-label', expanded ? '还原显示' : '放大显示');
      btn.title = expanded ? '还原显示' : '放大显示';
    }
  }

  document.addEventListener('click', event => {
    // 自定义列浮层：点浮层和「列显示」按钮以外的任何位置即收起
    const columnPopover = document.getElementById('authColumnPopover');
    if (columnPopover && !columnPopover.classList.contains('hidden')
      && !event.target.closest('#authColumnPopover') && !event.target.closest('#authColumnBtn')) {
      columnPopover.classList.add('hidden');
    }
    // ══ 授权与店铺管理台：新架构交互 ══════════════════════════════
    const authKpi = event.target.closest('[data-auth-kpi]');
    if (authKpi) {
      event.preventDefault();
      AUTH.quick = authKpi.dataset.authKpi;
      AUTH.kpi = AUTH.quick;
      AUTH.country = ''; AUTH.brand = ''; AUTH.app = ''; AUTH.status = ''; AUTH.issue = '';
      ['authCountryFilter', 'platformAppsBrand', 'authAppFilter', 'authStatusFilter', 'authIssueFilter']
        .forEach(id => { const n = document.getElementById(id); if (n) n.value = ''; });
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      return;
    }
    const authQuick = event.target.closest('[data-auth-quick]');
    if (authQuick) {
      event.preventDefault();
      AUTH.quick = authQuick.dataset.authQuick;
      AUTH.kpi = '';
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      return;
    }
    const authBadge = event.target.closest('[data-auth-badge]');
    if (authBadge) {
      event.preventDefault();
      if (authBadge.getAttribute('aria-disabled') === 'true') return;
      const id = String(authBadge.dataset.shopId || '');
      const role = authBadge.dataset.authBadge;
      const rows = AUTH.last
        ? buildAuthModel(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections)
        : [];
      const row = rows.find(r => String(r.shop.shopId) === id);
      const item = row && row.apps.find(a => a.conn.role === role);
      if (item && item.connectHref) beginShopeeOAuth(id, item.connectHref, item.requiresReauth);
      return;
    }
    const authManage = event.target.closest('[data-auth-manage]');
    if (authManage) {
      event.preventDefault();
      renderAuthManageModal(authManage.dataset.authManage);
      return;
    }
    const authManageConnect = event.target.closest('[data-auth-manage-connect]');
    if (authManageConnect) {
      event.preventDefault();
      const id = String(authManageConnect.dataset.shopId || '');
      const role = authManageConnect.dataset.authManageConnect;
      const rows = AUTH.last
        ? buildAuthModel(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections)
        : [];
      const row = rows.find(r => String(r.shop.shopId) === id);
      const item = row && row.apps.find(a => a.conn.role === role);
      if (item && item.connectHref) beginShopeeOAuth(id, item.connectHref, item.requiresReauth);
      return;
    }
    const groupToggle = event.target.closest('[data-auth-group-toggle]');
    if (groupToggle) {
      event.preventDefault();
      const key = groupToggle.dataset.authGroupToggle;
      if (AUTH.collapsed.has(key)) AUTH.collapsed.delete(key);
      else AUTH.collapsed.add(key);
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      return;
    }
    const savedApply = event.target.closest('[data-auth-saved-apply]');
    if (savedApply) {
      event.preventDefault();
      const view = AUTH.savedViews[Number(savedApply.dataset.authSavedApply)];
      if (!view) return;
      Object.assign(AUTH, view.filters);
      ['platformAppsSearch', 'authCountryFilter', 'platformAppsBrand', 'authAppFilter',
        'authStatusFilter', 'authIssueFilter', 'authViewMode'].forEach(id => {
        const node = document.getElementById(id);
        if (!node) return;
        if (id === 'platformAppsSearch') node.value = AUTH.keyword;
        else if (id === 'authViewMode') node.value = AUTH.viewMode;
        else node.value = ({ country: AUTH.country, brand: AUTH.brand, app: AUTH.app,
          status: AUTH.status, issue: AUTH.issue })[id === 'platformAppsBrand' ? 'brand' : id.slice(5)] || '';
      });
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      showAuthToast(`已应用视图「${view.label}」`, 'ok');
      return;
    }
    const savedDelete = event.target.closest('[data-auth-saved-delete]');
    if (savedDelete) {
      event.preventDefault();
      AUTH.savedViews.splice(Number(savedDelete.dataset.authSavedDelete), 1);
      persistAuthPrefs();
      renderAuthSavedViews();
      return;
    }
    if (event.target.closest('#authColumnBtn')) {
      event.preventDefault();
      document.getElementById('authColumnPopover')?.classList.toggle('hidden');
      return;
    }
    if (event.target.closest('#authColumnClose')) {
      event.preventDefault();
      document.getElementById('authColumnPopover')?.classList.add('hidden');
      return;
    }
    if (event.target.closest('#authCountdownClose')) {
      event.preventDefault();
      dismissAuthCountdown();
      return;
    }
    if (event.target.closest('#authSaveViewBtn')) {
      event.preventDefault();
      const label = window.prompt('给当前筛选视图起个名字（例：印尼Redragon未授权BrandPortal）', '');
      if (label == null || !String(label).trim()) return;
      const filters = {
        viewMode: AUTH.viewMode, quick: AUTH.quick, country: AUTH.country, brand: AUTH.brand,
        app: AUTH.app, status: AUTH.status, issue: AUTH.issue, keyword: AUTH.keyword,
      };
      AUTH.savedViews.push({ label: String(label).trim().slice(0, 40), filters });
      persistAuthPrefs();
      renderAuthSavedViews();
      logAuthAction('保存筛选视图', String(label).trim());
      showAuthToast(`已保存视图「${String(label).trim()}」`, 'ok');
      return;
    }
    if (event.target.closest('#authHelpBtn')) {
      event.preventDefault();
      showShopeeSub('guide');
      return;
    }
    if (event.target.closest('#authBatchRun')) {
      event.preventDefault();
      runAuthBatchAction();
      return;
    }
    const batchBarBtn = event.target.closest('[data-auth-batch]');
    if (batchBarBtn) {
      event.preventDefault();
      const action = batchBarBtn.dataset.authBatch;
      if (action === 'clear') {
        AUTH.selected.clear();
        if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
        return;
      }
      const select = document.getElementById('authBatchSelect');
      if (select) select.value = action;
      runAuthBatchAction();
      return;
    }
    if (event.target.closest('#authLogsBtn')) {
      event.preventDefault();
      renderAuthLogsModal();
      return;
    }
    if (event.target.closest('#authExportBtn')) {
      event.preventDefault();
      const rows = AUTH.last
        ? filterAuthRows(buildAuthModel(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections))
        : [];
      exportAuthLedger(rows);
      return;
    }
    if (event.target.closest('#authBatchCopyLinks')) {
      event.preventDefault();
      const links = [...document.querySelectorAll('[data-auth-batch-link]')].map(a => a.dataset.authBatchLink);
      if (links.length && navigator.clipboard) {
        navigator.clipboard.writeText(links.join('\n')).then(() => showAuthToast(`已复制 ${links.length} 条授权链接`, 'ok')).catch(() => {});
      }
      return;
    }
    if (event.target.closest('#authBatchConfirmDelete')) {
      event.preventDefault();
      const input = document.getElementById('authBatchDeleteInput');
      if (!input || input.value.trim() !== 'DELETE') return;
      runAuthBatchDelete(event.target.closest('#authBatchConfirmDelete').dataset.batchShops);
      return;
    }
    if (event.target && event.target.classList && event.target.classList.contains('auth-backdrop')) {
      closeAuthModal(event.target.id);
      return;
    }
    if (event.target.closest('#authManageClose')) { closeAuthModal('authManageModal'); return; }
    if (event.target.closest('#authBatchClose')) { closeAuthModal('authBatchModal'); return; }
    if (event.target.closest('#authLogsClose')) { closeAuthModal('authLogsModal'); return; }
    if (event.target.closest('#authSelectAll')) {
      event.preventDefault();
      const visible = AUTH.last
        ? filterAuthRows(buildAuthModel(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections))
        : [];
      if ([...AUTH.selected].length >= visible.length && visible.length) AUTH.selected.clear();
      else visible.forEach(row => AUTH.selected.add(String(row.shop.shopId)));
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      return;
    }
    // One entry opens both platforms: the window shows each of them, so
    // two entries would have opened the same window twice.
    const trigger = event.target.closest('[data-open-platform-connections]');
    if (trigger) {
      event.preventDefault();
      open();
      return;
    }
    // 放大 / 还原
    const expandBtn = event.target.closest('#platformConnectionsExpand');
    if (expandBtn) {
      event.preventDefault();
      togglePlatformExpand();
      return;
    }
    // 放大全屏时点遮罩空白（面板以外）还原为内嵌视图
    const mainBackdrop = document.getElementById('platformConnectionsModal');
    if (mainBackdrop && mainBackdrop.classList.contains('is-expanded')
      && event.target === mainBackdrop) {
      togglePlatformExpand(false);
      return;
    }
    // ★ 重新授权（令牌已失效）——
    //   先说清 3PF 账号下该勾哪几个店，再让他去平台页。
    const reconnectTrigger = event.target.closest('[data-reconnect-shop]');
    if (reconnectTrigger) {
      event.preventDefault();
      beginShopeeOAuth(reconnectTrigger.dataset.reconnectShop, reconnectTrigger.dataset.reconnectUrl, true);
      return;
    }
    // ★ 编辑店铺档案 ——
    //   标题行里的「编辑」按钮。
    const editTrigger = event.target.closest('[data-shop-edit]');
    if (editTrigger) {
      event.preventDefault();
      openShopProfileEditor(editTrigger.dataset.shopEdit);
      return;
    }
    // ★ 删除店铺按钮
    const deleteTrigger = event.target.closest('[data-shop-delete]');
    if (deleteTrigger) {
      event.preventDefault();
      openShopDeleteModal(deleteTrigger.dataset.shopDelete);
      return;
    }
    if (event.target.closest('#platformConnectionsClose')) {
      const backdrop = document.getElementById('platformConnectionsModal');
      if (backdrop && backdrop.classList.contains('is-expanded')) togglePlatformExpand(false);
      else close();
      return;
    }
    // 复制 ID（店铺 ID / open_id / 广告账户 ID）—— 长数字串不必自己拖选。
    const copyTrigger = event.target.closest('[data-copy-value]');
    if (copyTrigger) {
      event.preventDefault();
      const value = copyTrigger.dataset.copyValue || '';
      if (!value) return;
      const done = () => {
        copyTrigger.textContent = t('copiedId');
        copyTrigger.classList.add('is-copied');
        setTimeout(() => {
          copyTrigger.textContent = t('copyId');
          copyTrigger.classList.remove('is-copied');
        }, 1500);
      };
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(value).then(done).catch(() => {});
      }
      return;
    }
    // 卡片里的「重新授权」按钮 —— 复用卡片底部的授权按钮（先自检配置）。
    const bizReauth = event.target.closest('[data-business-reauth]');
    if (bizReauth) {
      event.preventDefault();
      const reauthKey = bizReauth.dataset.businessReauth;
      const targetId = reauthKey === 'account'
        ? 'platformAccountConnect'
        : (reauthKey === 'shop' ? 'platformTiktokConnect' : 'platformMarketingConnect');
      const target = document.getElementById(targetId);
      if (target) target.click();
      return;
    }
    const shopeeSubTab = event.target.closest('[data-shopee-subtab]');
    if (shopeeSubTab) {
      event.preventDefault();
      showShopeeSub(shopeeSubTab.dataset.shopeeSubtab);
      return;
    }
    if (event.target.closest('[data-platform-tab]')) {
      event.preventDefault();
      showTab(event.target.closest('[data-platform-tab]').dataset.platformTab);
      loadCurrentTab();
      return;
    }
    if (event.target.closest('#platformConnectionsRefresh, #platformShopeeRefresh, #platformTiktokRefresh')) {
      event.preventDefault();
      loadCurrentTab();
      return;
    }
    // ★ 「按店铺授权」那一块里的连接按钮 ——
    //   那些按钮是**店铺接口页的渲染器**产的，
    //   所以这一块自己处理不了它们的点击，
    //   得在这里接住 —— 不然点了没反应，
    //   而读者只会以为是自己点错了地方。
    const shopConnect = event.target.closest('#platformShopByShop [data-connect], #platformShopByShop [data-connect-app]');
    if (shopConnect) {
      event.preventDefault();
      const shopId = shopConnect.dataset.shopId;
      if (!shopId) return;
      if (shopConnect.dataset.connectApp) {
        location.href = `/api/shopee-analytics/shop/oauth/start?app=${encodeURIComponent(shopConnect.dataset.connectApp)}`
          + `&shop_id=${encodeURIComponent(shopId)}`;
      } else if (shopConnect.dataset.connect === 'erp') {
        location.href = `/api/shopee-analytics/erp/oauth/start?shop_id=${encodeURIComponent(shopId)}`;
      } else {
        location.href = `/api/shopee-analytics/brand-portal/oauth/start?shop_id=${encodeURIComponent(shopId)}`;
      }
      return;
    }
    // 筛选：全部 / 只看还没连上的
    const filterBtn = event.target.closest('[data-apps-filter]');
    if (filterBtn) {
      event.preventDefault();
      const box = document.querySelector('#platformAppsFilter');
      if (box) {
        box.dataset.userPicked = '1';
        box.dataset.mode = filterBtn.dataset.appsFilter;
        box.querySelectorAll('[data-apps-filter]').forEach(item => {
          item.classList.toggle('is-on', item === filterBtn);
        });
      }
      loadShopeeApps();
      return;
    }
    // ★ 顶部结论条上的「只看待处理」—— 等同于点了「只看未授权」那颗筛选。
    const verdictAction = event.target.closest('#platformVerdictPending');
    if (verdictAction) {
      event.preventDefault();
      const box = document.querySelector('#platformAppsFilter');
      if (box) {
        box.dataset.userPicked = '1';
        box.dataset.mode = 'pending';
        box.querySelectorAll('[data-apps-filter]').forEach(item => {
          item.classList.toggle('is-on', item.dataset.appsFilter === 'pending');
        });
      }
      loadShopeeApps();
      return;
    }
    // ★ 店铺目录里的「重新授权」—— 点它等于点上面那颗「连接店铺」，
    //   走的是同一条路（先自检配置齐不齐，再跳授权）。
    //   不复用的话，这一颗会跳过自检，读者点了只拿到一个读不懂的错误码。
    if (event.target.closest('[data-tiktok-authorize]')) {
      event.preventDefault();
      const trigger = document.getElementById('platformTiktokConnect');
      if (trigger) trigger.click();
      return;
    }
    if (event.target.closest('#platformTiktokConnect')) {
      event.preventDefault();
      // ★ 先看配置齐不齐。
      //   缺配置时留在这里、把缺哪几项和去哪拿说清楚 ——
      //   跳到平台的授权页只会得到一个读不懂的错误码。
      request(`${API}/tiktok/config`)
        .then(config => {
          const shop = (config && config.shop) || {};
          if (shop.ready) {
            // The platform's own authorization page is somewhere else entirely,
            // so where to come back to is kept before leaving.
            try {
              sessionStorage.setItem('platformConnectionsReturn', location.pathname + location.hash);
            } catch (error) { /* a browser that will not remember is not a reason to stop */ }
            location.href = `${API}/tiktok/oauth/start`;
            return;
          }
          renderTiktokConfig(config);
        })
        .catch(() => {
          // 连配置都取不到时不拦着 —— 让平台自己回错误，比这里猜要准。
          location.href = `${API}/tiktok/oauth/start`;
        });
    }
    // ★ 广告线「连接广告账户」—— 与店铺线同款自检：
    //   先看 config.marketing.ready，配齐才跳 oauth/start，缺项就展开清单。
    if (event.target.closest('#platformMarketingConnect')) {
      event.preventDefault();
      beginBusinessOAuth('marketing', '/tiktok/marketing/oauth/start');
    }
    // ★ 账号线「连接自有账号」—— 同上，只是用 account 那一块配置。
    if (event.target.closest('#platformAccountConnect')) {
      event.preventDefault();
      beginBusinessOAuth('account', '/tiktok/account/oauth/start');
    }
    // ══ TikTok 台账：统计卡点选 / 刷新全部 / 导出台账 / 行内操作 / 弹窗 ══
    const tkKpi = event.target.closest('[data-tk-kpi]');
    if (tkKpi) {
      event.preventDefault();
      const key = String(tkKpi.dataset.tkKpi || '');
      const map = {
        'all-shop': { kind: 'shop', status: '' },
        'ok-shop': { kind: 'shop', status: 'ok' },
        'expiring-shop': { kind: 'shop', status: 'expiring' },
        'expired-shop': { kind: 'shop', status: 'expired' },
        'all-advertiser': { kind: 'advertiser', status: '' },
        'bad-advertiser': { kind: 'advertiser', status: 'bad' },
        'all-account': { kind: 'account', status: '' },
        'gap-account': { kind: 'account', status: 'incomplete' },
      }[key];
      if (TK.kpi === key) {
        TK.kpi = ''; TK.kind = ''; TK.status = '';
      } else if (map) {
        TK.kpi = key; TK.kind = map.kind; TK.status = map.status;
      }
      renderTiktokLedger();
      return;
    }
    const tkAddShopBtn = event.target.closest('[data-tk-add-shop]');
    if (tkAddShopBtn) {
      event.preventDefault();
      tkOpenAddShop();
      return;
    }
    const tkAddShopSubmit = event.target.closest('[data-tk-add-shop-submit]');
    if (tkAddShopSubmit) {
      event.preventDefault();
      tkSubmitAddShop(tkAddShopSubmit).catch(() => {});
      return;
    }
    if (event.target.closest('#tkRefreshAll')) {
      event.preventDefault();
      tkRefreshAll().catch(() => {});
      return;
    }
    if (event.target.closest('#tkExportLedger')) {
      event.preventDefault();
      exportTiktokLedger();
      return;
    }
    if (event.target.closest('[data-tk-dialog-close]')) {
      event.preventDefault();
      closeTikTokDialog();
      return;
    }
    const tkCheck = event.target.closest('[data-tk-check]');
    if (tkCheck) {
      event.preventDefault();
      tkDoCheck(tkCheck.dataset.tkCheck, tkCheck.dataset.tkId).catch(() => {});
      return;
    }
    const tkRefresh = event.target.closest('[data-tk-refresh]');
    if (tkRefresh) {
      event.preventDefault();
      tkDoRefresh(tkRefresh.dataset.tkRefresh, tkRefresh.dataset.tkId).catch(() => {});
      return;
    }
    const tkLogs = event.target.closest('[data-tk-logs]');
    if (tkLogs) {
      event.preventDefault();
      tkOpenLogs(tkLogs.dataset.tkLogs, tkLogs.dataset.tkId).catch(() => {});
      return;
    }
    const tkRemark = event.target.closest('[data-tk-remark]');
    if (tkRemark) {
      event.preventDefault();
      tkOpenRemark(tkRemark.dataset.tkRemark, tkRemark.dataset.tkId);
      return;
    }
    const tkRemarkSave = event.target.closest('[data-tk-remark-save]');
    if (tkRemarkSave) {
      event.preventDefault();
      const kind = tkRemarkSave.dataset.tkRemarkSave;
      const id = tkRemarkSave.dataset.tkId;
      const textNode = document.getElementById('tkRemarkText');
      const tagNode = document.getElementById('tkRemarkTag');
      const body = { kind, id, remark: textNode ? textNode.value : '' };
      if (kind === 'advertiser' && tagNode) body.permissionTag = tagNode.value;
      tkApi(`${API}/tiktok/ledger/remark`, { method: 'POST', body: JSON.stringify(body) })
        .then(result => {
          if (result && result.meta) {
            TK.meta[kind] = TK.meta[kind] || {};
            TK.meta[kind][String(id)] = result.meta;
          }
          closeTikTokDialog();
          showTikTokToast('备注已保存', 'ok');
          return loadTiktok();
        })
        .catch(error => showTikTokToast(`保存备注失败${error.code ? `（${error.code}）` : ''}：${error.message}`, 'error'));
      return;
    }
    const tkUnbind = event.target.closest('[data-tk-unbind]');
    if (tkUnbind) {
      event.preventDefault();
      tkOpenUnbind(tkUnbind.dataset.tkUnbind, tkUnbind.dataset.tkId);
      return;
    }
    const tkUnbindConfirm = event.target.closest('[data-tk-unbind-confirm]');
    if (tkUnbindConfirm) {
      event.preventDefault();
      const kind = tkUnbindConfirm.dataset.tkUnbindConfirm;
      const id = tkUnbindConfirm.dataset.tkId;
      tkUnbindConfirm.disabled = true;
      tkApi(`${API}/tiktok/ledger/unbind`, { method: 'POST', body: JSON.stringify({ kind, id, confirm: 'UNBIND' }) })
        .then(() => {
          closeTikTokDialog();
          showTikTokToast(`已解绑 ${id}（平台侧授权仍建议到 TikTok 后台撤销）`, 'ok');
          return loadTiktok();
        })
        .catch(error => {
          tkUnbindConfirm.disabled = false;
          showTikTokToast(`解绑失败${error.code ? `（${error.code}）` : ''}：${error.message}`, 'error');
        });
      return;
    }
    const tkCipher = event.target.closest('[data-tk-cipher]');
    if (tkCipher) {
      event.preventDefault();
      const shopId = tkCipher.dataset.tkCipher;
      tkApi(`${API}/tiktok/ledger/cipher?shop_id=${encodeURIComponent(shopId)}`)
        .then(result => {
          const cipher = result && result.cipher ? String(result.cipher) : '';
          if (!cipher) { showTikTokToast('未取到该店铺的 Cipher', 'error'); return; }
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(cipher)
              .then(() => showTikTokToast('已复制完整 Cipher（操作已写入日志，日志不记明文）', 'ok'))
              .catch(() => showTikTokToast('浏览器拒绝写入剪贴板，请检查权限', 'error'));
          }
          return undefined;
        })
        .catch(error => showTikTokToast(`复制 Cipher 失败${error.code ? `（${error.code}）` : ''}：${error.message}`, 'error'));
      return;
    }
  });

  /** 在对应的业务线卡片里显示授权跳转提示 / 可手动打开的授权链接。 */
  function showBusinessOAuthNotice(key, html) {
    const card = document.querySelector(`.platform-card[data-platform="tiktok-${key}"]`);
    if (!card) return;
    let host = card.querySelector('.biz-oauth-notice');
    if (!host) {
      host = document.createElement('div');
      host.className = 'biz-oauth-notice';
      const detail = card.querySelector('.platform-detail');
      if (detail) detail.appendChild(host);
      else card.appendChild(host);
    }
    host.innerHTML = html;
    host.classList.remove('hidden');
  }

  /**
   * 业务线授权入口的统一自检 + 跳转。
   *
   * ★ 配置齐了才把人送去平台的授权页；缺配置时留在本页、展开清单，
   *   因为跳过去只会拿到一个读者看不懂的平台错误码。
   * ★ 先向后端索要带一次性 state 的授权链接并在卡片里显示「打开 / 复制」入口，
   *   再跳转：网络访问不了 www.tiktok.com 时页面不再「点了没反应」，
   *   返回后可直接复制链接到能访问 TikTok 的浏览器完成授权。
   *
   * @param {'marketing'|'account'} key  config 中对应的配置块
   * @param {string} startPath oauth/start 的接口路径
   */
  function beginBusinessOAuth(key, startPath) {
    const button = document.getElementById(key === 'account' ? 'platformAccountConnect' : 'platformMarketingConnect');
    const setBusy = busy => {
      if (!button) return;
      button.disabled = busy;
      button.textContent = busy ? t('oauthRedirecting') : t('reauth');
    };
    setBusy(true);
    request(`${API}/tiktok/config`)
      .then(async config => {
        const block = (config && config[key]) || {};
        if (!block.ready) {
          setBusy(false);
          renderTiktokConfig(config);
          return;
        }
        try {
          sessionStorage.setItem('platformConnectionsReturn', location.pathname + location.hash);
        } catch (error) { /* a browser that will not remember is not a reason to stop */ }
        const result = await request(`${API}${startPath}?format=json`);
        const url = result && result.authorizationUrl;
        if (!url) throw new Error('authorizationUrl missing');
        showBusinessOAuthNotice(key, `<strong>${esc(t('oauthRedirecting'))}</strong>`
          + `<span>${esc(t('oauthManualHint'))}</span>`
          + `<a class="apps-connect" href="${esc(url)}" target="_blank" rel="noopener">${esc(t('oauthOpenLink'))}</a>`
          + `<button type="button" class="apps-copy" data-copy-value="${esc(url)}">${esc(t('oauthCopyLink'))}</button>`);
        location.href = url;
      })
      .catch(error => {
        setBusy(false);
        showBusinessOAuthNotice(key, `<strong>${esc(t('oauthStartFailed'))}</strong>`
          + `<span>${esc((error && error.message) || String(error))}</span>`);
      });
  }

  // ★ 编辑档案弹窗的事件 ——
  const shopProfileForm = document.getElementById('shopProfileEditForm');
  if (shopProfileForm) {
    shopProfileForm.addEventListener('submit', saveShopProfile);
  }
  const shopProfileCloseBtn = document.getElementById('closeShopProfileEditBtn');
  if (shopProfileCloseBtn) {
    shopProfileCloseBtn.addEventListener('click', closeShopProfileEditor);
  }
  const shopProfileCancelBtn = document.getElementById('shopProfileEditCancelBtn');
  if (shopProfileCancelBtn) {
    shopProfileCancelBtn.addEventListener('click', closeShopProfileEditor);
  }
  const shopProfileBackdrop = document.getElementById('shopProfileEditModal');
  if (shopProfileBackdrop) {
    shopProfileBackdrop.addEventListener('click', event => {
      if (event.target === shopProfileBackdrop) closeShopProfileEditor();
    });
  }

  // ★ 删除确认弹窗的事件 ——
  const shopDeleteConfirmInput = document.getElementById('shopDeleteConfirmInput');
  if (shopDeleteConfirmInput) {
    // 输入和店名一致才放开「彻底删除」按钮 —— 防误触的第一道闸。
    shopDeleteConfirmInput.addEventListener('input', () => {
      const confirmBtn = document.getElementById('shopDeleteConfirmBtn');
      if (!confirmBtn) return;
      confirmBtn.disabled = shopDeleteConfirmInput.value.trim() !== pendingDelete.expected;
    });
  }
  const shopDeleteConfirmBtn = document.getElementById('shopDeleteConfirmBtn');
  if (shopDeleteConfirmBtn) {
    shopDeleteConfirmBtn.addEventListener('click', confirmShopDelete);
  }
  const shopDeleteCloseBtn = document.getElementById('closeShopDeleteBtn');
  if (shopDeleteCloseBtn) shopDeleteCloseBtn.addEventListener('click', closeShopDeleteModal);
  const shopDeleteCancelBtn = document.getElementById('shopDeleteCancelBtn');
  if (shopDeleteCancelBtn) shopDeleteCancelBtn.addEventListener('click', closeShopDeleteModal);
  const shopDeleteBackdrop = document.getElementById('shopDeleteModal');
  if (shopDeleteBackdrop) {
    shopDeleteBackdrop.addEventListener('click', event => {
      if (event.target === shopDeleteBackdrop) closeShopDeleteModal();
    });
  }

  // ★ 搜索与品牌筛选 —— 只用已经读到的那份数据重画，不再请求接口。
  document.addEventListener('input', event => {
    const target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('#platformAppsSearch')) {
      AUTH.keyword = String(target.value || '');
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      }, 120);
      return;
    }
    if (target.closest('#authBatchDeleteInput')) {
      const btn = document.getElementById('authBatchConfirmDelete');
      if (btn) btn.disabled = target.value.trim() !== 'DELETE';
    }
    if (target.closest('#tkKeyword')) {
      TK.kw = String(target.value || '');
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { renderTiktokLedger(); }, 120);
    }
  });
  document.addEventListener('change', event => {
    const target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('#authCheckAll')) {
      const visible = AUTH.last
        ? filterAuthRows(buildAuthModel(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections))
        : [];
      if (target.checked) visible.forEach(row => AUTH.selected.add(String(row.shop.shopId)));
      else visible.forEach(row => AUTH.selected.delete(String(row.shop.shopId)));
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      return;
    }
    if (target.closest('.auth-row-check')) {
      const id = String(target.dataset.authCheck || '');
      if (target.checked) AUTH.selected.add(id);
      else AUTH.selected.delete(id);
      renderAuthBatchBar();
      return;
    }
    if (target.closest('.auth-col-check')) {
      const key = target.dataset.authCol;
      if (target.checked) AUTH.columns.add(key);
      else AUTH.columns.delete(key);
      persistAuthPrefs();
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
      return;
    }
    if (target.closest('#tkSiteFilter')) { TK.site = String(target.value || ''); TK.kpi = ''; renderTiktokLedger(); return; }
    if (target.closest('#tkKindFilter')) { TK.kind = String(target.value || ''); TK.kpi = ''; renderTiktokLedger(); return; }
    if (target.closest('#tkStatusFilter')) { TK.status = String(target.value || ''); TK.kpi = ''; renderTiktokLedger(); return; }
    const map = {
      authCountryFilter: 'country', platformAppsBrand: 'brand', authAppFilter: 'app',
      authStatusFilter: 'status', authIssueFilter: 'issue', authViewMode: 'viewMode',
    };
    const key = map[target.id];
    if (key) {
      AUTH[key] = String(target.value || '');
      if (AUTH.last) renderShopeeApps(AUTH.last.statuses, AUTH.last.shops, AUTH.last.connections);
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    // ★ 从最上层往下逐层返回，一次 Esc 只关一层，不把下面的窗口一起关掉。
    const visible = id => {
      const node = document.getElementById(id);
      return node && !node.classList.contains('hidden');
    };
    if (visible('tkDialogModal')) { closeTikTokDialog(); return; }
    if (visible('shopDeleteModal')) { closeShopDeleteModal(); return; }
    if (visible('shopProfileEditModal')) { closeShopProfileEditor(); return; }
    for (const id of ['authBatchModal', 'authLogsModal', 'authManageModal']) {
      if (visible(id)) { closeAuthModal(id); return; }
    }
    if (visible('authColumnPopover')) {
      document.getElementById('authColumnPopover').classList.add('hidden');
      return;
    }
    const modal = document.getElementById('platformConnectionsModal');
    if (modal && modal.classList.contains('is-expanded')) { togglePlatformExpand(false); return; }
    if (modal && modal.classList.contains('is-embedded')) close();
  });

  // ★ 名单上每一个都得真的存在。
  //   写一个没有定义的名字，整个文件在读到这一行时就抛错，
  //   window.ShopeePlatformConnections 从来没有被赋值 ——
  //   点「平台接入」毫无反应，而且看不出哪里不对。
  window.ShopeePlatformConnections = { open, close, showTab, currentTab, loadShopee, highlightShop, loadTiktok, refreshSingleShop };
})();
