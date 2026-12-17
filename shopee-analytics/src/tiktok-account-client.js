'use strict';

/**
 * TikTok Accounts API 只读客户端。
 * 仅访问 OAuth 返回的自有 open_id；不提供第三方达人搜索、发布或媒体下载。
 */
const ACCOUNT_BASE_URL = 'https://business-api.tiktok.com';
const ACCOUNT_API_PREFIX = '/open_api/v1.3';

class TikTokAccountClient {
  constructor({ fetchImpl = global.fetch, baseUrl = ACCOUNT_BASE_URL, retryOptions = {} } = {}) {
    if (!fetchImpl) throw new Error('fetchImpl is required');
    this.fetch = fetchImpl;
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.retryOptions = { ...retryOptions };
  }

  async request({ path, accessToken, query = {} }) {
    if (!path || !accessToken) throw new Error('path and accessToken are required');
    if (!/^\/business\//.test(path)) throw new Error('Only Accounts business read endpoints are allowed');
    const { withRateLimitRetry } = require('./rate-limit-retry');
    return withRateLimitRetry(async () => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        params.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
      }
      const response = await this.fetch(`${this.baseUrl}${ACCOUNT_API_PREFIX}${path}?${params}`, {
        headers: { 'Access-Token': accessToken, accept: 'application/json' },
      });
      const text = await response.text();
      let payload;
      try { payload = text ? JSON.parse(text) : {}; }
      catch { throw new Error(`TikTok Accounts returned non-JSON (${response.status})`); }
      if (!response.ok || (typeof payload.code === 'number' && payload.code !== 0)) {
        const error = new Error(payload.message || `TikTok Accounts HTTP ${response.status}`);
        error.status = response.status;
        error.platformCode = payload.code;
        throw error;
      }
      return payload.data !== undefined ? payload.data : payload;
    }, this.retryOptions);
  }

  async businessGet({ accessToken, businessId, fields = [], startDate, endDate }) {
    if (!businessId) throw new Error('businessId is required');
    return this.request({
      path: '/business/get/', accessToken,
      query: { business_id: businessId, fields, start_date: startDate, end_date: endDate },
    });
  }

  async businessVideoList({ accessToken, businessId, fields = ['item_id', 'video_views', 'likes', 'comments', 'shares'], cursor, pageSize = 20, videoIds = [] }) {
    if (!businessId) throw new Error('businessId is required');
    if (pageSize > 20) throw new Error('Accounts video page_size must be <= 20');
    return this.request({
      path: '/business/video/list/', accessToken,
      query: {
        business_id: businessId, fields, cursor,
        page_size: pageSize,
        ...(videoIds.length ? { filters: { video_ids: videoIds } } : {}),
      },
    });
  }
}

module.exports = { ACCOUNT_API_PREFIX, ACCOUNT_BASE_URL, TikTokAccountClient };
