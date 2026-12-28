'use strict';

/**
 * TikTok Marketing API 授权（广告线）。
 *
 * 与 TikTok Shop、Accounts API 使用完全独立的应用凭据和 token 存储。
 * 端点以 TikTok 官方 business-api SDK 当前公开的 /open_api/v1.3 契约为准；
 * 如平台后续开放新版本，可通过 TIKTOK_MARKETING_API_VERSION 显式覆盖。
 *
 * 安全约束：
 * - state 由服务端生成、只存哈希、10 分钟过期、原子一次性消费；
 * - 不依赖 analytics 与 auth 子域之间的 cookie；
 * - 一个 token 覆盖的多个 advertiser 必须同事务更新；
 * - 日志与响应不输出 token、secret 或授权码。
 */

const crypto = require('crypto');
const { createStatusMetaCache } = require('./tiktok-status-meta-cache');

const MARKETING_AUTHORIZE_URL = 'https://ads.tiktok.com/marketing_api/auth';
const MARKETING_API_VERSION = String(process.env.TIKTOK_MARKETING_API_VERSION || 'v1.3').trim();
const MARKETING_TOKEN_URL = `https://business-api.tiktok.com/open_api/${MARKETING_API_VERSION}/oauth2/access_token/`;
const MARKETING_REFRESH_URL = `https://business-api.tiktok.com/open_api/${MARKETING_API_VERSION}/oauth2/refresh_token/`;
const MARKETING_ADVERTISER_URL = `https://business-api.tiktok.com/open_api/${MARKETING_API_VERSION}/oauth2/advertiser/get/`;
const TIKTOK_MARKETING_CALLBACK_PATH = '/api/shopee-analytics/tiktok/marketing/oauth/callback';
const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60;
const STATE_TTL_SECONDS = 600;

function marketingError(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function resolveMarketingRedirectUrl(env = process.env) {
  const explicit = String(env.TIKTOK_MARKETING_REDIRECT_URL || '').trim();
  if (explicit) return explicit;
  const base = String(env.TIKTOK_MARKETING_REDIRECT_BASE || '').trim()
    || String(env.PUBLIC_BASE_URL || '').trim();
  if (!base) {
    throw marketingError(
      'TIKTOK_MARKETING_REDIRECT_MISSING',
      'TIKTOK_MARKETING_REDIRECT_URL or TIKTOK_MARKETING_REDIRECT_BASE is required',
      500,
    );
  }
  return `${base.replace(/\/$/, '')}${TIKTOK_MARKETING_CALLBACK_PATH}`;
}

function buildAuthorizationUrl({ appId, redirectUri, state, rid }) {
  if (!appId || !redirectUri || !state) throw new Error('appId, redirectUri and state are required');
  const url = new URL(MARKETING_AUTHORIZE_URL);
  url.searchParams.set('app_id', appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('rid', rid || crypto.randomUUID());
  return url.toString();
}

function parseTokenPayload(payload) {
  const source = payload && payload.data ? payload.data : payload;
  if (!source || typeof source !== 'object') {
    throw marketingError('TIKTOK_MARKETING_TOKEN_MALFORMED', 'Marketing token response is malformed', 502);
  }
  const accessToken = source.access_token || source.accessToken;
  const refreshToken = source.refresh_token || source.refreshToken;
  const advertiserIds = source.advertiser_ids || source.advertiserIds || [];
  const expiresIn = Number(source.expires_in || source.expiresIn || 0);
  if (!accessToken) {
    throw marketingError('TIKTOK_MARKETING_TOKEN_MISSING', 'Marketing token response has no access_token', 502);
  }
  return {
    accessToken,
    refreshToken: refreshToken || null,
    refreshable: Boolean(refreshToken),
    advertiserIds: Array.isArray(advertiserIds) ? advertiserIds.map(String).filter(Boolean) : [],
    // 官方广告主长期 token 不返回 expires_in；不要编造 24 小时到期时间。
    expiresIn: expiresIn > 0 ? expiresIn : 0,
  };
}

function tokenFingerprint(accessToken, refreshToken) {
  return crypto.createHash('sha256')
    .update(String(accessToken || '')).update('\n').update(String(refreshToken || ''))
    .digest('hex');
}

class TikTokMarketingOAuthService {
  constructor({ tokenRepository, stateRepository, client = null, env = process.env, fetchImpl = global.fetch, now = () => new Date(), advertiserMetaRepository = null }) {
    if (!tokenRepository) throw new Error('tokenRepository is required');
    if (!stateRepository) throw new Error('stateRepository is required');
    if (!fetchImpl) throw new Error('fetch implementation is required');
    this.tokenRepository = tokenRepository;
    this.stateRepository = stateRepository;
    // 广告账户名称的本地数据源（tiktok_ads_advertisers，由同步器从官方落库）。
    // 容器出口访问 business-api.tiktok.com 可能被重置，此时直接从库里拿已同步的名称，
    // 既准确又不打外部接口；没有本地名称时才走后台异步补全。
    this.advertiserMetaRepository = advertiserMetaRepository;
    const TikTokMarketingClient = require('./tiktok-marketing-client').TikTokMarketingClient;
    this.client = client || new TikTokMarketingClient({ fetchImpl });
    // 状态卡展示名补全专用客户端：不做退避重试，避免网络异常时拖长后台任务。
    this.statusMetaClient = client || new TikTokMarketingClient({ fetchImpl, retryOptions: { maxAttempts: 1 } });
    this.env = env;
    this.fetch = fetchImpl;
    this.now = now;
    // 广告账户名称缓存：后台异步补全，/status 只读缓存立即返回。
    this._advertiserMetaCache = createStatusMetaCache({
      emptyValue: { name: null, country: null },
      now: () => this.now().getTime(),
      fetchMeta: async (advertiserId) => {
        const accessToken = await this._validAccessToken({ advertiserId });
        const info = await this.statusMetaClient.advertiserInfo({ accessToken, advertiserId });
        const item = info && Array.isArray(info.list) ? info.list[0] : null;
        const name = item && (item.name || item.advertiser_name);
        return name ? { name: String(name), country: item.country ? String(item.country) : null } : null;
      },
    });
  }

  appId() {
    const value = String(this.env.TIKTOK_MARKETING_APP_ID || '').trim();
    if (!value) throw marketingError('TIKTOK_MARKETING_APP_ID_MISSING', 'TIKTOK_MARKETING_APP_ID is required', 500);
    return value;
  }

  appSecret() {
    const value = String(this.env.TIKTOK_MARKETING_APP_SECRET || '').trim();
    if (!value) throw marketingError('TIKTOK_MARKETING_APP_SECRET_MISSING', 'TIKTOK_MARKETING_APP_SECRET is required', 500);
    return value;
  }

  async beginAuthorization() {
    const appId = this.appId();
    const redirectUri = resolveMarketingRedirectUrl(this.env);
    const saved = await this.stateRepository.create({
      provider: 'marketing', redirectUri, context: { appId }, ttlSeconds: STATE_TTL_SECONDS,
    });
    return {
      state: saved.state,
      authorizationUrl: buildAuthorizationUrl({ appId, redirectUri, state: saved.state, rid: crypto.randomUUID() }),
      ttlSeconds: saved.ttlSeconds,
    };
  }

  async completeAuthorization({ state, authCode, providerError }) {
    if (providerError) throw marketingError('TIKTOK_MARKETING_PROVIDER_ERROR', String(providerError), 400);
    const savedState = await this.stateRepository.consume({ provider: 'marketing', state });
    if (!savedState) throw marketingError('TIKTOK_MARKETING_STATE_INVALID', 'Authorization state is expired, invalid or already used', 400);
    if (!authCode) throw marketingError('TIKTOK_MARKETING_AUTH_CODE_MISSING', 'auth_code is missing', 400);

    const appId = this.appId();
    if (savedState.context.appId && savedState.context.appId !== appId) {
      throw marketingError('TIKTOK_MARKETING_APP_CHANGED', 'Marketing app changed during authorization', 400);
    }
    const payload = await this._post(MARKETING_TOKEN_URL, {
      app_id: appId,
      secret: this.appSecret(),
      auth_code: authCode,
    });
    const parsed = parseTokenPayload(payload);
    let advertiserIds = parsed.advertiserIds;
    if (!advertiserIds.length) advertiserIds = await this._listAdvertiserIds(parsed.accessToken);

    if (!advertiserIds.length) {
      throw marketingError(
        'TIKTOK_MARKETING_NO_ADVERTISERS',
        'Marketing authorization returned no advertiser ids; no ad account was granted',
        502,
      );
    }

    const now = this.now();
    const expiresAt = parsed.expiresIn > 0 ? new Date(now.getTime() + parsed.expiresIn * 1000) : null;
    await this.tokenRepository.saveMany(advertiserIds.map(advertiserId => ({
      appId, advertiserId, accessToken: parsed.accessToken, refreshToken: parsed.refreshToken,
      expiresAt, lastRefreshAt: now,
    })));
    return { advertiserIds, advertiserCount: advertiserIds.length, expiresAt, expiresIn: parsed.expiresIn };
  }

  async refresh({ appId, advertiserId }) {
    if (!advertiserId) throw new Error('advertiserId is required');
    const appIdValue = appId || this.appId();
    const group = await this._loadSharedGroup({ appId: appIdValue, advertiserId });
    const existing = group.credentials.find(item => item.advertiserId === String(advertiserId));
    if (!existing) {
      throw marketingError('TIKTOK_MARKETING_CREDENTIAL_MISSING', `No credential for advertiser ${advertiserId}`, 404);
    }
    if (!existing.refreshToken) {
      throw marketingError(
        'TIKTOK_MARKETING_REFRESH_NOT_REQUIRED',
        'This Marketing credential is a long-term token and must not be refreshed',
        409,
      );
    }

    const payload = await this._post(MARKETING_REFRESH_URL, {
      app_id: appIdValue,
      secret: this.appSecret(),
      refresh_token: existing.refreshToken,
    }, existing.accessToken);
    const parsed = parseTokenPayload(payload);
    if (!parsed.refreshToken) parsed.refreshToken = existing.refreshToken;
    const now = this.now();
    const expiresAt = parsed.expiresIn > 0 ? new Date(now.getTime() + parsed.expiresIn * 1000) : null;
    // 刷新可能轮换 refresh_token；同一授权的全部 advertiser 必须一起替换。
    await this.tokenRepository.saveMany(group.credentials.map(item => ({
      appId: appIdValue,
      advertiserId: item.advertiserId,
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt,
      lastRefreshAt: now,
    })));
    return { advertiserIds: group.credentials.map(item => item.advertiserId), expiresAt, expiresIn: parsed.expiresIn };
  }

  async refreshExpiring(options = {}) {
    const appId = options.appId || this.appId();
    const marginSeconds = options.marginSeconds;
    const expiring = marginSeconds === undefined
      ? await this.tokenRepository.listExpiring({ appId })
      : await this.tokenRepository.listExpiring({ appId, marginSeconds });

    const groups = new Map();
    for (const entry of expiring) {
      try {
        const credential = await this.tokenRepository.load({ appId, advertiserId: entry.advertiserId });
        if (!credential) continue;
        const fingerprint = tokenFingerprint(credential.accessToken, credential.refreshToken);
        if (!groups.has(fingerprint)) groups.set(fingerprint, credential.advertiserId);
      } catch (error) {
        await this.tokenRepository.markRefreshError({ appId, advertiserId: entry.advertiserId, error }).catch(() => {});
      }
    }

    const refreshed = [];
    const failed = [];
    for (const advertiserId of groups.values()) {
      try {
        refreshed.push(await this.refresh({ appId, advertiserId }));
      } catch (error) {
        const group = await this._loadSharedGroup({ appId, advertiserId }).catch(() => null);
        for (const item of group ? group.credentials : [{ advertiserId }]) {
          await this.tokenRepository.markRefreshError({ appId, advertiserId: item.advertiserId, error }).catch(() => {});
        }
        failed.push({ advertiserId, error: error.message });
      }
    }
    return { refreshed, failed };
  }

  async _loadSharedGroup({ appId, advertiserId }) {
    const advertisers = await this.tokenRepository.listAdvertisers({ appId });
    const credentials = [];
    for (const entry of advertisers) {
      const credential = await this.tokenRepository.load({ appId, advertiserId: entry.advertiserId });
      if (credential) credentials.push(credential);
    }
    const selected = credentials.find(item => item.advertiserId === String(advertiserId));
    if (!selected) return { credentials: [] };
    const fingerprint = tokenFingerprint(selected.accessToken, selected.refreshToken);
    return {
      credentials: credentials.filter(item =>
        tokenFingerprint(item.accessToken, item.refreshToken) === fingerprint),
    };
  }

  async _listAdvertiserIds(accessToken) {
    const appId = this.appId();
    const url = new URL(MARKETING_ADVERTISER_URL);
    url.searchParams.set('app_id', appId);
    url.searchParams.set('secret', this.appSecret());
    let response;
    try {
      response = await this.fetch(url, { headers: { accept: 'application/json', 'Access-Token': accessToken } });
    } catch (error) {
      throw marketingError('TIKTOK_MARKETING_NETWORK_ERROR', `Marketing advertiser endpoint unreachable: ${error.message}`, 502);
    }
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : {}; }
    catch { throw marketingError('TIKTOK_MARKETING_ADVERTISER_NON_JSON', 'Marketing advertiser endpoint returned non-JSON', 502); }
    if (!response.ok || (typeof payload.code === 'number' && payload.code !== 0)) {
      throw marketingError('TIKTOK_MARKETING_ADVERTISER_FAILED', payload.message || `HTTP ${response.status}`, 502);
    }
    const data = payload.data || {};
    const list = data.list || data.advertiser_ids || data.advertiserIds || [];
    return Array.isArray(list)
      ? list.map(item => String((item && typeof item === 'object' ? item.advertiser_id : item) || '')).filter(Boolean)
      : [];
  }

  async _validAccessToken({ advertiserId }) {
    const appId = this.appId();
    const credential = await this.tokenRepository.load({ appId, advertiserId });
    if (!credential) throw marketingError('TIKTOK_MARKETING_CREDENTIAL_MISSING', `No credential for advertiser ${advertiserId}`, 404);
    if (credential.refreshable && credential.expiresAt
      && new Date(credential.expiresAt).getTime() - 60 * 1000 <= this.now().getTime()) {
      await this.refresh({ appId, advertiserId });
      return (await this.tokenRepository.load({ appId, advertiserId })).accessToken;
    }
    return credential.accessToken;
  }

  async advertiserInfo({ advertiserId }) {
    return this.client.advertiserInfo({ accessToken: await this._validAccessToken({ advertiserId }), advertiserId });
  }

  async gmvMaxStores({ advertiserId, page, pageSize }) {
    return this.client.gmvMaxStoreList({ accessToken: await this._validAccessToken({ advertiserId }), advertiserId, page, pageSize });
  }

  async campaigns({ advertiserId, page, pageSize, filtering }) {
    return this.client.campaigns({ accessToken: await this._validAccessToken({ advertiserId }), advertiserId, page, pageSize, filtering });
  }

  async storeProducts({ advertiserId, storeId, bcId, page, pageSize }) {
    return this.client.storeProducts({ accessToken: await this._validAccessToken({ advertiserId }), advertiserId, storeId, bcId, page, pageSize });
  }

  async sparkAdsVideos({ advertiserId, page, pageSize }) {
    return this.client.sparkAdsVideos({ accessToken: await this._validAccessToken({ advertiserId }), advertiserId, page, pageSize });
  }

  /**
   * 已授权广告账户列表。
   *
   * 除了 advertiserId 还补上广告账户的店铺名称（name）与国家（country），供后台
   * 「已授权广告账户」直接展示名称而不是只给一个数字。名称来源按优先级：
   *   1. 内存缓存（刚刚从官方接口补全过的最新结果）；
   *   2. 本地 tiktok_ads_advertisers 表（同步器从官方 /advertiser/info/ 落库的名称）；
   *   3. 两者都没有时，后台异步请求官方接口补全（1.5s 硬超时，不阻塞页面）。
   * 名称不可用时退回 null（前端回退显示 advertiserId），绝不让状态接口失败。
   *
   * @returns {Promise<{configured: boolean, appId: string|null, advertiserCount?: number, advertisers: Array<object>}>}
   */
  async status() {
    const appId = String(this.env.TIKTOK_MARKETING_APP_ID || '').trim();
    if (!appId) return { configured: false, appId: null, advertisers: [] };
    const advertisers = await this.tokenRepository.listAdvertisers({ appId });
    const dbMeta = await this._dbAdvertiserMeta(advertisers.map(item => item.advertiserId));
    // ★ 名称补全不 await：外部网络抖动不能把平台接入页卡在「检查中…」。
    //   本地已有名称的账户不再打外部接口，避免出口被重置时每 5 分钟空跑。
    for (const advertiser of advertisers) {
      const id = advertiser.advertiserId;
      if (!this._advertiserMetaCache.peek(id).name && !dbMeta[id]?.name) {
        this._advertiserMetaCache.schedule(id);
      }
    }
    const enriched = advertisers.map((advertiser) => {
      const cached = this._advertiserMetaCache.peek(advertiser.advertiserId) || {};
      const local = dbMeta[advertiser.advertiserId] || {};
      return {
        ...advertiser,
        name: cached.name || local.name || null,
        country: cached.country || local.country || null,
      };
    });
    return { configured: true, appId, advertiserCount: advertisers.length, advertisers: enriched };
  }

  /** 从本地落库的广告账户元数据读取名称/国家；任一异常都静默降级为空对象。 */
  async _dbAdvertiserMeta(advertiserIds) {
    const ids = Array.from(new Set((advertiserIds || []).map(String).filter(Boolean)));
    if (!ids.length || !this.advertiserMetaRepository
      || typeof this.advertiserMetaRepository.listAdvertisers !== 'function') return {};
    try {
      const rows = await this.advertiserMetaRepository.listAdvertisers({ advertiserIds: ids });
      const byId = {};
      for (const row of rows || []) {
        const id = String(row.advertiserId || row.advertiser_id || '');
        if (!id) continue;
        byId[id] = {
          name: row.name || null,
          country: row.country || null,
        };
      }
      return byId;
    } catch {
      return {};
    }
  }

  /**
   * 读取并缓存单个广告账户的名称/国家，带硬超时；供后台任务与单测使用。
   */
  async _advertiserMeta(advertiserId) {
    const fresh = await this._advertiserMetaCache.load(advertiserId);
    if (fresh && fresh.name) return fresh;
    const local = await this._dbAdvertiserMeta([advertiserId]);
    return local[advertiserId] || { name: null, country: null };
  }

  async _post(url, body, accessToken = null) {
    let response;
    try {
      response = await this.fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json', accept: 'application/json',
          ...(accessToken ? { 'Access-Token': accessToken } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw marketingError('TIKTOK_MARKETING_NETWORK_ERROR', `Marketing token endpoint unreachable: ${error.message}`, 502);
    }
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : {}; }
    catch { throw marketingError('TIKTOK_MARKETING_TOKEN_ENDPOINT_NON_JSON', 'Marketing token endpoint returned non-JSON', 502); }
    if (!response.ok || (typeof payload.code === 'number' && payload.code !== 0)) {
      const code = typeof payload.code === 'number' ? payload.code : null;
      const error = marketingError('TIKTOK_MARKETING_TOKEN_ENDPOINT_FAILED', payload.message || `HTTP ${response.status}`, 502);
      error.platformCode = code;
      if (code === 40001) error.code = 'TIKTOK_MARKETING_TOKEN_INVALID';
      if (code === 40105) error.code = 'TIKTOK_MARKETING_AUTH_CODE_INVALID';
      throw error;
    }
    return payload.data !== undefined ? payload.data : payload;
  }
}

module.exports = {
  ACCESS_TOKEN_TTL_SECONDS,
  MARKETING_ADVERTISER_URL,
  MARKETING_AUTHORIZE_URL,
  MARKETING_REFRESH_URL,
  MARKETING_TOKEN_URL,
  STATE_TTL_SECONDS,
  TIKTOK_MARKETING_CALLBACK_PATH,
  TikTokMarketingOAuthService,
  buildAuthorizationUrl,
  marketingError,
  parseTokenPayload,
  resolveMarketingRedirectUrl,
  tokenFingerprint,
};
