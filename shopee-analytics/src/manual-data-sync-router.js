'use strict';

const express = require('express');
const { randomUUID } = require('crypto');
const { createSyncRuntime } = require('./sync-runtime');
const { ShopeeShopProfileRepository } = require('./shop-profile-repository');
const { runBackfillShop } = require('./backfill-runner');
const { daysInclusive } = require('./backfill-utils');
const { assertOnlineOperationAllowed } = require('./deployment-mode');
const { assertShopAccess, ROLE_SUPER_ADMIN } = require('./feishu-auth');
const { TikTokSyncRunner, DEFAULT_ENDPOINTS } = require('./tiktok-sync-runner');

// Shopee 手动同步允许的数据源。
//
// ★ 每个来源要用哪个应用的令牌，是不一样的 ——
//   product-ads / gms  读广告，用 ADS 应用；
//   returns / shop-health / shop-bi 读店铺自己的数，各有各的应用。
//   所以授权是**按来源**查的，不是整店一刀切 ——
//   否则一家只接了 ERP 的店，在 ERP 页面上连「读取数据」都点不动。
const ALLOWED_SOURCES = new Set([
  'product-ads',
  'gms',
  'returns',
  'shop-health',
  'shop-bi',
  // ★ 联盟营销（AMS）——
  //   2026-12-05 实测：后台的 Affiliate Marketing 类应用授权之后，
  //   AMS 模块的端点全部可用（答的是「参数不对」，不是「没权限」）。
  //   ★ 这一组以前只能从卖家中心导出后导入。
  'affiliate',
]);

// 每个来源要哪个应用接上了。
//
// ★ 依据是 Shopee 官方的 App Category 能力表：
//   广告        → Ads Service
//   退货        → ERP System
//   店铺评分    → ERP System
//   店铺经营数据 → Brand Portal Service（品牌主体级）
const SOURCE_APPLICATIONS = Object.freeze({
  'product-ads': 'ADS',
  gms: 'ADS',
  returns: 'ERP',
  'shop-health': 'ERP',
  // ★ 店铺的访客/浏览/点击/转化率来自**品牌主体**那一类应用 ——
  //   v2.principal.get_shop_sales_performance_detail
  //   （官方公告写明 Indonesia 在支持站点内）。
  //   ★ 后台那个叫 Marketing 的应用（系统里 STORE_OPS_BRAIN，Live 2041936）
  //     **拿不到** —— 实测 15 个候选路径全是 error_not_found，
  //     而那个端点对它答的是「这个应用类别没有这个接口」。
  //   ★ 所以这里问的是 Brand Portal 有没有授权 ——
  //     问错应用，就等于「授权了也读不到」或者「没授权却显示有」。
  'shop-bi': 'BRAND_PORTAL',
  // ★ 联盟营销归后台的 Affiliate Marketing 类应用 ——
  //   系统里这个角色叫 MARKETING（Live 2045585）。
  //   ★ 别跟 STORE_OPS_BRAIN 弄混：那是 Marketing 类，能取店铺自然流量，
  //     而 AMS 模块只有 Affiliate 类能调。
  affiliate: 'MARKETING',
});

/**
 * TikTok 手动同步允许的数据源。
 *
 * 刻意**不含**广告相关的数据源：广告线（GMV Max / 整合报表）走的是
 * Marketing API —— 独立的 app 凭据、`Access-Token` 头、不签名，
 * 与本项目的 Shop Open API 客户端完全不兼容（见 src/tiktok-client.js 的
 * assertShopOpenApiPath）。在这里放行只会让请求必然失败并给出误导性的报错。
 */
const TIKTOK_ALLOWED_SOURCES = new Set(DEFAULT_ENDPOINTS);

const JOB_TTL_MS = 15 * 60 * 1000;

const STEP_LABELS = Object.freeze({
  'campaign-settings-current': '广告活动基础信息',
  'ads-token-for-product-ads-history': 'Shopee 广告授权',
  'product-ads-overview-history': 'Product Card 店铺汇总',
  'product-ads-campaign-history': '单品广告历史数据',
  'discover-known-gms': '全店推 Campaign 识别',
  'ads-token-for-gms': '全店推授权',
  'gms-discovery-history-window': '全店推 Campaign 自动发现',
  'coverage-check': '数据完整度检查',
  // ★ 联盟营销（AMS）——
  //   2026-12-05 起这一组从 AMS 应用接口同步，不再只靠卖家中心导出。
  'affiliate-history': '联盟营销历史数据（AMS）',
  affiliate: '联盟营销数据（AMS）',
});

function stepLabel(name) {
  const match = /^gms-history-(\d+)$/.exec(String(name || ''));
  if (match) return `全店推历史数据（Campaign #${match[1]}）`;
  return STEP_LABELS[name] || name || '数据抓取';
}

function positiveInt(value, name) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error(`${name} must be a positive integer`);
  return number;
}

function isoDate(value, name) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`${name} must be YYYY-MM-DD`);
  return text;
}

function requestSources(value) {
  const raw = Array.isArray(value) && value.length ? value : ['product-ads', 'gms'];
  const sources = Array.from(new Set(raw.map(item => String(item).trim().toLowerCase()).filter(Boolean)));
  const invalid = sources.filter(source => !ALLOWED_SOURCES.has(source));
  if (invalid.length) throw new Error(`Unsupported manual sync source: ${invalid.join(', ')}`);
  return sources;
}

/**
 * TikTok 的店铺 ID 是**字符串**（Shop Open API 的 shop_id 不是数字），
 * 所以不能复用 Shopee 那边的 positiveInt 校验。
 */
function tiktokShopId(value, name) {
  const text = String(value ?? '').trim();
  if (!text) throw new Error(`${name} is required`);
  if (text.length > 64) throw new Error(`${name} is too long`);
  return text;
}

function requestTikTokSources(value) {
  const raw = Array.isArray(value) && value.length ? value : [...DEFAULT_ENDPOINTS];
  const sources = Array.from(new Set(raw.map(item => String(item).trim().toLowerCase()).filter(Boolean)));
  const invalid = sources.filter(source => !TIKTOK_ALLOWED_SOURCES.has(source));
  if (invalid.length) throw new Error(`Unsupported TikTok sync source: ${invalid.join(', ')}`);
  return sources;
}

function createManualDataSyncRouter({
  pool,
  runtimeFactory = () => createSyncRuntime({ pool }),
  tiktokRunnerFactory = null,
  env = process.env,
} = {}) {
  if (!pool) throw new Error('pool is required');
  const router = express.Router();
  const profileRepository = new ShopeeShopProfileRepository({ pool });
  const jobs = new Map();
  // request_id -> jobId：前端遇到瞬时 502 会用同一个 request_id 重试创建任务，
  // 这里保证重试拿到的是同一个任务，而不是把一次读取执行两遍。
  const jobIdsByRequestId = new Map();

  const resolveRequest = async body => {
    assertOnlineOperationAllowed('Manual Shopee data sync');
    const shopId = positiveInt(body?.shop_id ?? body?.shopId, 'shop_id');
    const startDate = isoDate(body?.start_date ?? body?.startDate, 'start_date');
    const endDate = isoDate(body?.end_date ?? body?.endDate, 'end_date');
    if (startDate > endDate) throw new Error('start_date must be <= end_date');
    const days = daysInclusive(startDate, endDate);
    if (days > 366) throw new Error('Manual data sync range cannot exceed 366 days');
    const sources = requestSources(body?.sources);
    const shops = await profileRepository.list({ activeOnly: false });
    const shop = shops.find(row => row.shopId === shopId);
    if (!shop) {
      const error = new Error(`Shop ${shopId} is not configured`);
      error.code = 'SHOP_NOT_CONFIGURED'; error.status = 404; throw error;
    }
    if (shop.dataSourceCapability === 'MANUAL_IMPORT_ONLY') {
      const error = new Error(`Shop ${shopId} is configured for manual import only`);
      error.code = 'MANUAL_IMPORT_ONLY'; error.status = 422; throw error;
    }
    // ★ 授权按来源查 ——
    //   每家店接的应用不一样：有的接了广告没接 ERP，有的反过来。
    //   一刀切地说「没有 ADS 授权就不许同步」，
    //   于是 ERP 页面上的「读取数据」对五家已接 ERP 的店按不动 ——
    //   而它们要取的正是 ERP 的数。
    //
    // ★ 没接的那个来源是跳过，不是错 ——
    //   这家店没接 Marketing，就不取经营数据，
    //   但它的退货与店铺评分照样取 —— 整次读取不该因为一项被挡在门外。
    const missing = [];
    const available = [];
    for (const source of sources) {
      const application = SOURCE_APPLICATIONS[source];
      if (!application) {
        available.push(source);
        continue;
      }
      // ★ 按应用各问各的，别兜底 ——
      //   Brand Portal 的令牌记在**品牌主体**上（principal_id），
      //   不是记在店铺上，所以它有自己的标志位。
      const authorized = application === 'ADS'
        ? shop.oauthAuthorized
        : application === 'ERP'
          ? shop.erpAuthorized
          : application === 'BRAND_PORTAL'
            ? shop.brandPortalAuthorized
            : shop.marketingAuthorized;
      if (authorized) available.push(source);
      else missing.push({ source, application });
    }
    if (!available.length) {
      const names = [...new Set(missing.map(item => item.application))].join('、');
      const error = new Error(
        `Shop ${shopId} has no ${names} authorization for: ${missing.map(item => item.source).join(', ')}`,
      );
      error.code = 'APPLICATION_TOKEN_REQUIRED';
      error.status = 422;
      error.missing = missing;
      throw error;
    }
    return { shopId, startDate, endDate, days, sources: available, shop };
  };

  const progressStepEnd = name => {
    if (name === 'campaign-settings-current') return 10;
    if (name === 'ads-token-for-product-ads-history') return 15;
    if (name === 'product-ads-overview-history') return 40;
    if (name === 'product-ads-campaign-history') return 60;
    if (name === 'discover-known-gms') return 65;
    if (name === 'ads-token-for-gms') return 70;
    if (name === 'gms-discovery-history-window') return 75;
    if (/^gms-history-\d+$/.test(String(name || ''))) return 95;
    if (name === 'coverage-check') return 99;
    return null;
  };

  const updateProgress = (job, event) => {
    let percent = job.progress.percent;
    let label = job.progress.label;
    let detail = job.progress.detail || '';
    const endpoint = String(event.endpointKey || '');
    const ranges = endpoint === 'BACKFILL_PRODUCT_ADS_OVERVIEW' ? [15, 40, 'Product Card 店铺汇总']
      : endpoint === 'BACKFILL_PRODUCT_ADS_CAMPAIGNS' ? [40, 60, '单品广告历史数据']
      : endpoint.startsWith('BACKFILL_GMS_') ? [75, 95, '全店推历史数据'] : null;
    if (ranges && (event.type === 'chunk-start' || event.type === 'chunk-complete')) {
      const total = Math.max(1, Number(event.totalChunks || 1));
      const completed = Math.max(0, Number(event.completedChunks || 0));
      percent = Math.max(percent, Math.floor(ranges[0] + ((ranges[1] - ranges[0]) * completed / total)));
      label = ranges[2];
      detail = `${completed}/${total} 个时间段`;
    } else if (event.type === 'step-start') {
      label = stepLabel(event.name);
      detail = '正在处理';
    } else if (event.type === 'step-complete') {
      const target = progressStepEnd(event.name);
      if (target != null) percent = Math.max(percent, target);
      label = stepLabel(event.name);
      detail = event.ok === false ? '该步骤失败，继续处理其他可用数据' : '已完成';
      if (event.ok === false) {
        job.failures.push({
          step: event.name,
          label,
          error: event.error || 'Shopee API 未返回具体错误',
          chunk: event.chunk || null,
        });
      }
    }
    job.progress = { percent: Math.min(99, percent), label, detail };
    job.updatedAt = new Date().toISOString();
  };

  /**
   * 把这个店**所有**应用的令牌都换一遍。
   *
   * ★ 在开放平台那边给一个应用重新授权，
   *   同一个店**其它**应用的旧 refresh_token 会一起作废 ——
   *   而我们只有等到某个令牌刷不动时才会发现，
   *   那时候数据已经断了一阵了。
   * ★ 所以在读数据之前先全部换一遍：
   *   读者刚在开放平台授权完，点一次「读取数据」，
   *   所有应用就都拿到新的令牌了 ——
   *   而不是每授权一个就作废上一个。
   *
   * ★ 刷不动的就让它刷不动 ——
   *   错误会记在令牌上，接入页会显示「授权已失效」，
   *   读者在那里点「重新授权」就行。
   */
  const refreshEveryToken = async (runtime, shopId) => {
    const roles = Object.keys(runtime.roleClients || {});
    for (const role of roles) {
      try {
        await runtime.tokenManager.refresh({ appRole: role, shopId });
      } catch (error) {
        // 刷不动不是这里要处理的事 —— 令牌上记着了，页面上会说话。
      }
    }
  };

  const runSync = async ({ shopId, startDate, endDate, sources, shop }, onProgress = null) => {
    const runtime = runtimeFactory();
    // ★ 先把令牌都换一遍（见上面的说明）
    await refreshEveryToken(runtime, shopId);
    const summary = await runBackfillShop({
      runtime,
      shop,
      startDate,
      endDate,
      sources,
      seededGmsCampaignIds: shop.gmsCampaignSeedIds || [],
      refreshCurrentMetadata: true,
      forceRefresh: true,
      onProgress,
    });
    return { ok: summary.ok, shopId, startDate, endDate, sources, summary };
  };

  router.post('/data/sync-range', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      const input = await resolveRequest(req.body);
      assertShopAccess(req, input.shopId);
      res.json(await runSync(input));
    } catch (error) { next(error); }
  });

  router.post('/data/sync-jobs', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      const input = await resolveRequest(req.body);
      assertShopAccess(req, input.shopId);
      // ★ 幂等键：前端创建任务的 POST 遇到瞬时 502 会自动重试，
      //   同一次读取带着同一个 request_id —— 命中已有任务就直接返回它。
      const requestId = String((req.body && req.body.request_id) || '').trim();
      if (requestId && requestId.length > 128) {
        res.status(400).json({ error: 'INVALID_REQUEST_ID', message: 'request_id is too long' });
        return;
      }
      const idempotencyKey = requestId ? `${input.shopId}:${requestId}` : null;
      if (idempotencyKey) {
        const existingId = jobIdsByRequestId.get(idempotencyKey);
        const existing = existingId ? jobs.get(existingId) : null;
        if (existing) {
          res.status(202).json({ jobId: existing.id, status: existing.status, progress: existing.progress });
          return;
        }
      }
      const jobId = randomUUID();
      const job = {
        id: jobId, status: 'RUNNING', input: { shopId: input.shopId, startDate: input.startDate, endDate: input.endDate },
        progress: { percent: 2, label: '准备读取数据', detail: `${input.days} 天` }, failures: [],
        result: null, error: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      jobs.set(jobId, job);
      if (idempotencyKey) jobIdsByRequestId.set(idempotencyKey, jobId);
      const forgetJob = () => {
        jobs.delete(jobId);
        if (idempotencyKey && jobIdsByRequestId.get(idempotencyKey) === jobId) {
          jobIdsByRequestId.delete(idempotencyKey);
        }
      };
      runSync(input, event => updateProgress(job, event)).then(result => {
        job.result = result;
        job.status = 'COMPLETED';
        job.progress = { percent: 100, label: '读取完成', detail: result.ok ? '全部数据步骤完成' : '部分数据步骤失败' };
        job.updatedAt = new Date().toISOString();
        setTimeout(forgetJob, JOB_TTL_MS).unref?.();
      }).catch(error => {
        job.status = 'FAILED';
        job.error = error && error.message ? error.message : String(error);
        job.progress = { percent: job.progress.percent, label: '读取失败', detail: job.error };
        job.updatedAt = new Date().toISOString();
        setTimeout(forgetJob, JOB_TTL_MS).unref?.();
      });
      res.status(202).json({ jobId, status: job.status, progress: job.progress });
    } catch (error) { next(error); }
  });

  router.get('/data/sync-jobs/:jobId', (req, res, next) => {
    try {
      const job = jobs.get(String(req.params.jobId || ''));
      if (!job) {
        res.status(404).json({ error: 'SYNC_JOB_NOT_FOUND', message: 'Data sync job was not found or has expired.' });
        return;
      }
      assertShopAccess(req, job.input.shopId);
      res.json(job);
    } catch (error) { next(error); }
  });

  // ---- TikTok Shop ----
  //
  // TikTok 的店铺标识是 (shop_id, shop_cipher) 二元组，而 shop_id 是**字符串**。
  // 它与 Shopee 的 BIGINT shop_id 是两套不同的编号空间，
  // 因此这里走独立的一组路由，不复用上面的 /data/... 路径 ——
  // 否则两套编号会混进同一个 jobs 表，一个店的作业可能被另一个店的人查到。
  //
  // 鉴权沿用平台接入页的规则：TikTok 侧的连接与数据读取只对超级管理员开放。
  // 原因：TikTok 的一次授权覆盖卖家名下**全部**店铺，
  // 目前没有"哪个操作员可以看哪个 TikTok 店铺"的映射，
  // 贸然放开会让任意登录用户读到别人品牌的数据。

  const tiktokJobs = new Map();

  const resolveTikTokRequest = async body => {
    assertOnlineOperationAllowed('Manual TikTok data sync');
    const shopId = tiktokShopId(body?.shop_id ?? body?.shopId, 'shop_id');
    const startDate = isoDate(body?.start_date ?? body?.startDate, 'start_date');
    const endDate = isoDate(body?.end_date ?? body?.endDate, 'end_date');
    if (startDate > endDate) throw new Error('start_date must be <= end_date');
    const days = daysInclusive(startDate, endDate);
    // 上限与 Shopee 侧一致（366 天）。runner 会按 30 天拆窗，
    // 所以超长区间是安全的，只是会跑得久。
    if (days > 366) throw new Error('Manual data sync range cannot exceed 366 days');
    const sources = requestTikTokSources(body?.sources);
    return { shopId, startDate, endDate, days, sources };
  };

  const createTikTokRunner = () => {
    if (tiktokRunnerFactory) return tiktokRunnerFactory();
    return new TikTokSyncRunner({ pool, env });
  };

  const runTikTokSync = async ({ shopId, startDate, endDate, sources }) => {
    const runner = createTikTokRunner();
    const summary = await runner.runShop({
      shopId,
      startDate,
      endDate,
      endpoints: sources,
    });
    return { ok: summary.ok, platform: 'tiktok', shopId, startDate, endDate, sources, summary };
  };

  router.post('/tiktok/data/sync-range', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can sync TikTok Shop data.' });
        return;
      }
      const input = await resolveTikTokRequest(req.body);
      res.json(await runTikTokSync(input));
    } catch (error) { next(error); }
  });

  router.post('/tiktok/data/sync-jobs', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can sync TikTok Shop data.' });
        return;
      }
      const input = await resolveTikTokRequest(req.body);
      const jobId = randomUUID();
      const job = {
        id: jobId, status: 'RUNNING', input: { shopId: input.shopId, startDate: input.startDate, endDate: input.endDate },
        progress: { percent: 2, label: '准备读取 TikTok 数据', detail: `${input.days} 天` }, failures: [],
        result: null, error: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      };
      tiktokJobs.set(jobId, job);
      runTikTokSync(input).then(result => {
        job.result = result;
        job.status = 'COMPLETED';
        job.progress = { percent: 100, label: '读取完成', detail: result.ok ? '全部数据步骤完成' : '部分数据步骤失败' };
        job.updatedAt = new Date().toISOString();
        setTimeout(() => tiktokJobs.delete(jobId), JOB_TTL_MS).unref?.();
      }).catch(error => {
        job.status = 'FAILED';
        job.error = error && error.message ? error.message : String(error);
        job.progress = { percent: job.progress.percent, label: '读取失败', detail: job.error };
        job.updatedAt = new Date().toISOString();
        setTimeout(() => tiktokJobs.delete(jobId), JOB_TTL_MS).unref?.();
      });
      res.status(202).json({ jobId, status: job.status, progress: job.progress });
    } catch (error) { next(error); }
  });

  router.get('/tiktok/data/sync-jobs/:jobId', (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can sync TikTok Shop data.' });
        return;
      }
      const job = tiktokJobs.get(String(req.params.jobId || ''));
      if (!job) {
        res.status(404).json({ error: 'SYNC_JOB_NOT_FOUND', message: 'Data sync job was not found or has expired.' });
        return;
      }
      res.json(job);
    } catch (error) { next(error); }
  });

  return router;
}

module.exports = {
  createManualDataSyncRouter,
  requestSources,
  requestTikTokSources,
  stepLabel,
  tiktokShopId,
};
