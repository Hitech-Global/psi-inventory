'use strict';

const crypto = require('crypto');

function signPublicRequest({ partnerId, partnerKey, path, timestamp }) {
  if (!partnerId || !partnerKey || !path || !timestamp) {
    throw new Error('Missing Shopee public signing input');
  }
  const baseString = `${partnerId}${path}${timestamp}`;
  return crypto.createHmac('sha256', partnerKey).update(baseString).digest('hex');
}

class ShopeeAuthClient {
  constructor({
    partnerId,
    partnerKey,
    baseUrl = 'https://partner.shopeemobile.com',
    fetchImpl = global.fetch,
  }) {
    if (!fetchImpl) throw new Error('fetch implementation is required');
    this.partnerId = String(partnerId || '');
    this.partnerKey = String(partnerKey || '');
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = fetchImpl;
  }

  async publicPost({ path, body }) {
    const timestamp = Math.floor(Date.now() / 1000);
    const sign = signPublicRequest({
      partnerId: this.partnerId,
      partnerKey: this.partnerKey,
      path,
      timestamp,
    });
    const params = new URLSearchParams({
      partner_id: this.partnerId,
      timestamp: String(timestamp),
      sign,
    });

    const response = await this.fetch(`${this.baseUrl}${path}?${params}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : {}; }
    catch { throw new Error(`Shopee auth returned non-JSON (${response.status})`); }

    if (!response.ok || payload.error) {
      const error = new Error(payload.message || payload.error || `Shopee auth HTTP ${response.status}`);
      error.status = response.status;
      error.code = payload.error || null;
      error.requestId = payload.request_id || null;
      throw error;
    }
    return payload;
  }

  async refreshAccessToken({ shopId, refreshToken }) {
    const path = '/api/v2/auth/access_token/get';
    return this.publicPost({ path, body: { refresh_token: refreshToken, partner_id: Number(this.partnerId), shop_id: Number(shopId) } });
  }

  /**
   * 刷新一个**属于人**的令牌。
   *
   * ★ 视频与直播的应用发的令牌绑的是那个人（主播）的编号，
   *   不是店铺编号。平台要求 shop_id / merchant_id / supplier_id /
   *   user_id 四个里**只能传一个** ——
   *   传错了一个，它答的是
   *   「shop_id or merchant_id or supplier_id or user_id is required」。
   * ★ 而拿 shop_id 去换真人令牌，平台答的是
   *   「Partner and shop has no linked.」——
   *   因为这个应用跟那家店根本没有关联，它跟**那个人**有关联。
   */
  async refreshUserAccessToken({ userId, refreshToken }) {
    const path = '/api/v2/auth/access_token/get';
    return this.publicPost({ path, body: { refresh_token: refreshToken, partner_id: Number(this.partnerId), user_id: Number(userId) } });
  }

  async refreshPrincipalAccessToken({ principalId, refreshToken }) {
    const path = '/api/v2/auth/access_token/get';
    return this.publicPost({ path, body: { refresh_token: refreshToken, partner_id: Number(this.partnerId), principal_id: Number(principalId) } });
  }

  buildAuthorizationUrl({ redirectUri, timestamp = Math.floor(Date.now() / 1000), authType = null }) {
    const path = '/api/v2/shop/auth_partner';
    if (!redirectUri) throw new Error('OAuth redirect URI is required');
    const sign = signPublicRequest({
      partnerId: this.partnerId,
      partnerKey: this.partnerKey,
      path,
      timestamp,
    });
    const params = new URLSearchParams({ partner_id: this.partnerId, timestamp: String(timestamp), redirect: redirectUri, sign });
    if (authType) params.set('auth_type', String(authType));
    return `${this.baseUrl}${path}?${params.toString()}`;
  }

  /**
   * 开放平台的新版授权链接。
   *
   * ★ 老的 `/api/v2/shop/auth_partner` 会把我们传的 `redirect` **丢掉** ——
   *   它把读者转到开放平台自己的一个中间回调，
   *   那个回调再跳到后台登记的地址。
   *   而后台登记的地址如果没填对，
   *   它就停在那个中间回调上，读者看到的是一行 JSON
   *   （`{"error":"error_expire"}`），
   *   而授权链接一次也没能回到我们这边。
   *
   * ★ 新版的固定地址直接收 `redirect_uri` ——
   *   授权完成后它就跳我们给的那个地址，
   *   带上 `code`（以及 `shop_id` 或 `main_account_id`）。
   *   官方公告：open.shopee.com/announcements/902
   *
   * ★ 新版**不签名** —— 它不是一次 API 调用，就是一条链接。
   *
   * @param {object} options
   * @param {string} options.redirectUri  收 code 的完整地址。
   * @param {string} options.authType     seller 或 supplier。
   * @param {string} [options.state]       原样带回来的随机串。
   * @param {string} [options.baseUrl]
   */
  buildOpenPlatformAuthorizationUrl({
    redirectUri,
    authType = 'seller',
    state = null,
    baseUrl = 'https://open.shopee.com',
  }) {
    if (!redirectUri) throw new Error('OAuth redirect URI is required');
    const partnerId = Number(this.partnerId);
    if (!Number.isSafeInteger(partnerId) || partnerId <= 0) throw new Error('Shopee partner_id is required');
    const params = new URLSearchParams({
      partner_id: String(partnerId),
      auth_type: String(authType || 'seller'),
      redirect_uri: String(redirectUri),
      response_type: 'code',
    });
    if (state) params.set('state', String(state));
    return `${String(baseUrl).replace(/\/$/, '')}/auth?${params.toString()}`;
  }

  async exchangeAuthorizationCode({ code, shopId, mainAccountId }) {
    const normalizedCode = String(code || '').trim();
    const partnerId = Number(this.partnerId);
    if (!normalizedCode) throw new Error('Shopee authorization code is required');
    if (!Number.isSafeInteger(partnerId) || partnerId <= 0) throw new Error('Shopee partner_id is required');

    const body = {
      code: normalizedCode,
      partner_id: partnerId,
    };
    if (shopId !== undefined && shopId !== null && shopId !== '') body.shop_id = Number(shopId);
    if (mainAccountId !== undefined && mainAccountId !== null && mainAccountId !== '') {
      body.main_account_id = Number(mainAccountId);
    }
    const path = '/api/v2/auth/token/get';
    return this.publicPost({
      path,
      body,
    });
  }
}

module.exports = { signPublicRequest, ShopeeAuthClient };
