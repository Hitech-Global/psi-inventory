'use strict';

const crypto = require('crypto');
const { createStatusMetaCache } = require('./tiktok-status-meta-cache');

const ACCOUNT_TOKEN_URL = 'https://business-api.tiktok.com/open_api/v1.3/tt_user/oauth2/token/';
const ACCOUNT_REFRESH_URL = 'https://business-api.tiktok.com/open_api/v1.3/tt_user/oauth2/refresh_token/';
const TIKTOK_ACCOUNT_CALLBACK_PATH = '/api/shopee-analytics/tiktok/account/oauth/callback';
const STATE_TTL_SECONDS = 600;
// ★ 粉丝数、账号洞察、视频深度这三组数据各自要的 scope。
//   令牌里若少了其中任一项，接口会回 40130；状态接口提前把它标出来，
//   读者在授权页重新勾选即可，不用等抓数失败才发现。
const ACCOUNT_INSIGHT_SCOPES = Object.freeze(['user.info.stats', 'user.insights', 'video.insights']);

function accountError(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function resolveAccountRedirectUrl(env = process.env) {
  const explicit = String(env.TIKTOK_ACCOUNTS_REDIRECT_URL || '').trim();
  if (explicit) return explicit;
  const base = String(env.TIKTOK_ACCOUNTS_REDIRECT_BASE || '').trim()
    || String(env.PUBLIC_BASE_URL || '').trim();
  if (!base) throw accountError('TIKTOK_ACCOUNTS_REDIRECT_MISSING', 'TIKTOK_ACCOUNTS_REDIRECT_URL is required', 500);
  return `${base.replace(/\/$/, '')}${TIKTOK_ACCOUNT_CALLBACK_PATH}`;
}

function resolveAccountAuthorizeUrl(env = process.env) {
  const raw = String(env.TIKTOK_ACCOUNTS_AUTHORIZE_URL || '').trim();
  if (!raw) {
    throw accountError(
      'TIKTOK_ACCOUNTS_AUTHORIZE_URL_MISSING',
      'TIKTOK_ACCOUNTS_AUTHORIZE_URL is required; copy the account holder authorization URL from the TikTok developer portal',
      500,
    );
  }
  let url;
  try { url = new URL(raw); }
  catch { throw accountError('TIKTOK_ACCOUNTS_AUTHORIZE_URL_INVALID', 'TIKTOK_ACCOUNTS_AUTHORIZE_URL is invalid', 500); }
  if (url.protocol !== 'https:' || !/(^|\.)tiktok\.com$/i.test(url.hostname)) {
    throw accountError('TIKTOK_ACCOUNTS_AUTHORIZE_URL_INVALID', 'Authorization URL must be an HTTPS tiktok.com URL', 500);
  }
  return url;
}

function parseTokenPayload(payload) {
  const source = payload && payload.data ? payload.data : payload;
  if (!source || typeof source !== 'object') throw accountError('TIKTOK_ACCOUNT_TOKEN_MALFORMED', 'Malformed Accounts token response', 502);
  const accessToken = source.access_token || source.accessToken;
  const refreshToken = source.refresh_token || source.refreshToken;
  const openId = source.open_id || source.openId;
  if (!accessToken || !refreshToken || !openId) {
    throw accountError('TIKTOK_ACCOUNT_TOKEN_INCOMPLETE', 'Accounts token response is incomplete', 502);
  }
  const expiresIn = Number(source.expires_in || source.expiresIn || 86400);
  const refreshExpiresIn = Number(source.refresh_token_expires_in || source.refreshTokenExpiresIn || 0);
  const scopes = source.scope || source.scopes || [];
  return {
    accessToken, refreshToken, openId,
    expiresIn: expiresIn > 0 ? expiresIn : 86400,
    refreshExpiresIn,
    scopes: Array.isArray(scopes) ? scopes.map(String) : String(scopes).split(',').map(v => v.trim()).filter(Boolean),
  };
}

class TikTokAccountOAuthService {
  constructor({ tokenRepository, stateRepository, client = null, env = process.env, fetchImpl = global.fetch, now = () => new Date() }) {
    if (!tokenRepository || !stateRepository || !fetchImpl) throw new Error('tokenRepository, stateRepository and fetchImpl are required');
    this.tokenRepository = tokenRepository;
    this.stateRepository = stateRepository;
    const TikTokAccountClient = require('./tiktok-account-client').TikTokAccountClient;
    this.client = client || new TikTokAccountClient({ fetchImpl });
    // 状态卡展示名补全专用客户端：不做退避重试，避免网络异常时拖长后台任务。
    this.statusMetaClient = client || new TikTokAccountClient({ fetchImpl, retryOptions: { maxAttempts: 1 } });
    this.env = env;
    this.fetch = fetchImpl;
    this.now = now;
    this._accountMetaCache = createStatusMetaCache({
      emptyValue: { displayName: null },
      now: () => this.now().getTime(),
      fetchMeta: async (openId) => {
        const accessToken = await this._validAccessToken({ openId });
        const data = await this.statusMetaClient.businessGet({
          accessToken, businessId: openId, fields: ['display_name'],
        });
        const name = data && (data.display_name
          || (data.user && data.user.display_name)
          || (data.profile && data.profile.display_name));
        return name ? { displayName: String(name) } : null;
      },
    });
  }

  clientId() {
    const value = String(this.env.TIKTOK_ACCOUNTS_CLIENT_ID || '').trim();
    if (!value) throw accountError('TIKTOK_ACCOUNTS_CLIENT_ID_MISSING', 'TIKTOK_ACCOUNTS_CLIENT_ID is required', 500);
    return value;
  }

  clientSecret() {
    const value = String(this.env.TIKTOK_ACCOUNTS_CLIENT_SECRET || '').trim();
    if (!value) throw accountError('TIKTOK_ACCOUNTS_CLIENT_SECRET_MISSING', 'TIKTOK_ACCOUNTS_CLIENT_SECRET is required', 500);
    return value;
  }

  async beginAuthorization() {
    const clientId = this.clientId();
    const redirectUri = resolveAccountRedirectUrl(this.env);
    const url = resolveAccountAuthorizeUrl(this.env);
    // 门户生成的 URL 可能已带 client_key/client_id/redirect_uri；只补 state，避免改写平台参数。
    // TikTok Login/Accounts 门户用 client_key，旧版业务门户用 client_id；两者都视为已携带应用标识，
    // 避免在 client_key 已存在时再注入一个多余的 client_id 参数。
    const urlClientId = url.searchParams.get('client_key') || url.searchParams.get('client_id');
    if (urlClientId && urlClientId !== clientId) {
      throw accountError('TIKTOK_ACCOUNTS_CLIENT_MISMATCH', 'Authorization URL client_key/client_id does not match configured client_id', 500);
    }
    if (!urlClientId) url.searchParams.set('client_id', clientId);
    if (!url.searchParams.has('redirect_uri')) url.searchParams.set('redirect_uri', redirectUri);
    const saved = await this.stateRepository.create({
      provider: 'account', redirectUri, context: { clientId }, ttlSeconds: STATE_TTL_SECONDS,
    });
    url.searchParams.set('state', saved.state);
    return { state: saved.state, authorizationUrl: url.toString(), ttlSeconds: saved.ttlSeconds };
  }

  async completeAuthorization({ state, authCode, providerError }) {
    if (providerError) throw accountError('TIKTOK_ACCOUNT_PROVIDER_ERROR', String(providerError), 400);
    const savedState = await this.stateRepository.consume({ provider: 'account', state });
    if (!savedState) throw accountError('TIKTOK_ACCOUNT_STATE_INVALID', 'Authorization state is expired, invalid or already used', 400);
    if (!authCode) throw accountError('TIKTOK_ACCOUNT_AUTH_CODE_MISSING', 'auth_code is missing', 400);
    const clientId = this.clientId();
    if (savedState.context.clientId && savedState.context.clientId !== clientId) {
      throw accountError('TIKTOK_ACCOUNT_CLIENT_CHANGED', 'Accounts client changed during authorization', 400);
    }
    const payload = await this._post(ACCOUNT_TOKEN_URL, {
      client_id: clientId,
      client_secret: this.clientSecret(),
      grant_type: 'authorization_code',
      auth_code: authCode,
      redirect_uri: savedState.redirectUri,
    });
    const parsed = parseTokenPayload(payload);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + parsed.expiresIn * 1000);
    const refreshExpiresAt = parsed.refreshExpiresIn > 0
      ? new Date(now.getTime() + parsed.refreshExpiresIn * 1000) : null;
    await this.tokenRepository.save({
      clientId, openId: parsed.openId, accessToken: parsed.accessToken, refreshToken: parsed.refreshToken,
      expiresAt, refreshExpiresAt, scopes: parsed.scopes,
    });
    return { openId: parsed.openId, scopes: parsed.scopes, expiresAt, refreshExpiresAt };
  }

  async refresh({ clientId, openId }) {
    const clientIdValue = clientId || this.clientId();
    const existing = await this.tokenRepository.load({ clientId: clientIdValue, openId });
    if (!existing) throw accountError('TIKTOK_ACCOUNT_CREDENTIAL_MISSING', `No Accounts credential for ${openId}`, 404);
    const payload = await this._post(ACCOUNT_REFRESH_URL, {
      client_id: clientIdValue,
      client_secret: this.clientSecret(),
      grant_type: 'refresh_token',
      refresh_token: existing.refreshToken,
    });
    const parsed = parseTokenPayload(payload);
    if (parsed.openId !== openId) throw accountError('TIKTOK_ACCOUNT_IDENTITY_MISMATCH', 'Refreshed token belongs to another account', 502);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + parsed.expiresIn * 1000);
    const refreshExpiresAt = parsed.refreshExpiresIn > 0
      ? new Date(now.getTime() + parsed.refreshExpiresIn * 1000) : existing.refreshExpiresAt;
    await this.tokenRepository.save({
      clientId: clientIdValue, openId, accessToken: parsed.accessToken, refreshToken: parsed.refreshToken,
      expiresAt, refreshExpiresAt, scopes: parsed.scopes.length ? parsed.scopes : existing.scopes,
    });
    return { openId, expiresAt, refreshExpiresAt };
  }

  async refreshExpiring(options = {}) {
    const clientId = options.clientId || this.clientId();
    const entries = await this.tokenRepository.listExpiring({ clientId, marginSeconds: options.marginSeconds });
    const refreshed = [];
    const failed = [];
    for (const entry of entries) {
      try { refreshed.push(await this.refresh({ clientId, openId: entry.openId })); }
      catch (error) {
        await this.tokenRepository.markRefreshError({ clientId, openId: entry.openId, error }).catch(() => {});
        failed.push({ openId: entry.openId, error: error.message });
      }
    }
    return { refreshed, failed };
  }

  async _validAccessToken({ clientId, openId }) {
    const credential = await this.tokenRepository.load({ clientId: clientId || this.clientId(), openId });
    if (!credential) throw accountError('TIKTOK_ACCOUNT_CREDENTIAL_MISSING', `No Accounts credential for ${openId}`, 404);
    const expires = credential.expiresAt ? new Date(credential.expiresAt).getTime() : 0;
    if (expires && expires - 60 * 1000 <= this.now().getTime()) {
      await this.refresh({ clientId: credential.clientId, openId });
      return (await this.tokenRepository.load({ clientId: credential.clientId, openId })).accessToken;
    }
    return credential.accessToken;
  }

  async getBusinessInsights({
    openId,
    fields = ['display_name', 'followers_count', 'following_count', 'video_views', 'likes', 'comments', 'shares', 'daily_new_followers', 'daily_lost_followers'],
    startDate,
    endDate,
  }) {
    const accessToken = await this._validAccessToken({ openId });
    return this.client.businessGet({ accessToken, businessId: openId, fields, startDate, endDate });
  }

  async listBusinessVideos({ openId, fields, cursor, pageSize, maxCount, videoIds, adPostOnly }) {
    const accessToken = await this._validAccessToken({ openId });
    return this.client.businessVideoList({ accessToken, businessId: openId, fields, cursor, pageSize, maxCount, videoIds, adPostOnly });
  }

  async listBusinessComments({ openId, videoId, cursor, maxCount, includeReplies, status, sortField, commentIds }) {
    const accessToken = await this._validAccessToken({ openId });
    return this.client.businessCommentList({
      accessToken, businessId: openId, videoId, cursor, maxCount, includeReplies, status, sortField, commentIds,
    });
  }

  async listBusinessCommentReplies({ openId, videoId, commentId, cursor, maxCount }) {
    const accessToken = await this._validAccessToken({ openId });
    return this.client.businessCommentReplyList({
      accessToken, businessId: openId, videoId, commentId, cursor, maxCount,
    });
  }

  async status() {
    const clientId = String(this.env.TIKTOK_ACCOUNTS_CLIENT_ID || '').trim();
    if (!clientId) return { configured: false, clientId: null, accounts: [] };
    const accounts = await this.tokenRepository.list({ clientId });
    // ★ 展示名 / access token 刷新只在后台异步补，不 await：
    //   外部网络抖动不能把平台接入页卡在「检查中…」。
    //   补全成功后前端延时补拉一次即可看到昵称与最新到期时间。
    for (const account of accounts) this._accountMetaCache.schedule(account.openId);
    const enriched = accounts.map((account) => {
      const scopes = Array.isArray(account.scopes)
        ? account.scopes.map(String)
        : String(account.scopes || '').split(',').map(item => item.trim()).filter(Boolean);
      return {
        ...account,
        scopes,
        displayName: this._accountMetaCache.peek(account.openId).displayName,
        // 缺哪些洞察权限由后端算好 —— 前端只负责显示，两处各算一遍迟早对不上。
        missingScopes: ACCOUNT_INSIGHT_SCOPES.filter(scope => !scopes.includes(scope)),
      };
    });
    return { configured: true, clientId, accountCount: enriched.length, accounts: enriched };
  }

  /**
   * 读账号的展示名（display_name），带缓存与硬超时。
   * 状态接口只用 schedule 异步触发；此方法供后台任务与单测直接读取。
   */
  async _accountMeta(openId) {
    return this._accountMetaCache.load(openId);
  }

  async _post(url, body) {
    let response;
    try {
      response = await this.fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw accountError('TIKTOK_ACCOUNT_NETWORK_ERROR', `Accounts token endpoint unreachable: ${error.message}`, 502);
    }
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : {}; }
    catch { throw accountError('TIKTOK_ACCOUNT_TOKEN_NON_JSON', 'Accounts token endpoint returned non-JSON', 502); }
    if (!response.ok || (typeof payload.code === 'number' && payload.code !== 0)) {
      throw accountError('TIKTOK_ACCOUNT_TOKEN_FAILED', payload.message || `HTTP ${response.status}`, 502);
    }
    return payload.data !== undefined ? payload.data : payload;
  }
}

module.exports = {
  ACCOUNT_INSIGHT_SCOPES, ACCOUNT_REFRESH_URL, ACCOUNT_TOKEN_URL, STATE_TTL_SECONDS, TIKTOK_ACCOUNT_CALLBACK_PATH,
  TikTokAccountOAuthService, accountError, parseTokenPayload,
  resolveAccountAuthorizeUrl, resolveAccountRedirectUrl,
};
