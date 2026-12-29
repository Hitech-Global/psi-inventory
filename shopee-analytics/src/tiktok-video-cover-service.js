'use strict';

/**
 * TikTok 广告视频封面解析（Marketing API 不提供封面时的兜底）。
 * ============================================================================================
 * 背景：短视频页的「广告视频」行来自 Marketing API 广告级整合报表 + /ad/get/ 广告元数据，
 * 元数据里只有 tiktok_item_id（作品 ID），没有任何封面图字段；Accounts API 自有账号作品
 * 才带 thumbnail_url。所以广告视频行默认没有封面，页面只能显示占位图。
 *
 * 这里按作品 ID 去 TikTok 公开页面解析封面（og:image / 页面 JSON 里的 cover）：
 *   1) oEmbed：https://www.tiktok.com/oembed?url=... （若返回 thumbnail_url 直接用）
 *   2) 作品页：https://www.tiktok.com/@_/video/{itemId}（TikTok 会按 ID 渲染，页头带 og:image）
 *   3) 嵌入页：https://www.tiktok.com/embed/v2/{itemId}
 *
 * 结果缓存到 tiktok_video_covers：
 *   - 解析成功：记 cover_url + 签名链接里的过期时间（x-expires），过期后允许重新解析；
 *   - 解析失败：记 last_error，15 分钟内不再重试（服务器访问不了 TikTok 时页面不会被拖慢）。
 *
 * ★ 本服务只读 TikTok 公开页面，不触碰店铺 token；任何网络失败都返回错误原因，不抛给调用方。
 */

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
  + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FETCH_TIMEOUT_MS = 4000;
const MAX_TOTAL_MS = 8000;
const FAILURE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_SUCCESS_TTL_MS = 12 * 3600 * 1000;
const CONCURRENCY = 4;

function isVideoId(value) {
  return /^\d{8,24}$/.test(String(value == null ? '' : value).trim());
}

function unescapeHtml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&quot;/g, '"')
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/');
}

/** 只要 TikTok 图床/CDN 上的图片地址，排除头像、音乐封面等非视频封面。 */
function isCoverUrl(value) {
  const url = String(value || '').trim();
  if (!/^https:\/\//i.test(url)) return false;
  let parsed;
  try {
    parsed = new URL(unescapeHtml(url));
  } catch (error) {
    return false;
  }
  if (!/(^|\.)(tiktokcdn\.com|tiktokcdn-us\.com|tiktokcdn-eu\.com|tiktokv\.com|byteoversea\.com|ibytedtos\.com|tiktok\.com)$/i.test(parsed.hostname)) {
    return false;
  }
  const path = parsed.pathname || '';
  if (/-avt-|avatar|profile_image|music|tplv-tiktokx-cropcenter/i.test(path)) return false;
  return true;
}

/**
 * 从页面 HTML 里找封面地址：优先 og:image，其次页面内嵌 JSON 的 cover/originCover/thumbnail_url。
 * 返回 null 表示没找到合法图片地址。
 */
function extractCoverFromHtml(html) {
  const source = String(html || '');
  if (!source) return null;
  const patterns = [
    /<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i,
    /"origin_cover"\s*:\s*\{[^{}]*"url_list"\s*:\s*\[\s*"([^"]+)"/i,
    /"originCover"\s*:\s*"([^"]+)"/,
    /"video_cover_url"\s*:\s*"([^"]+)"/,
    /"cover"\s*:\s*\{[^{}]*"url_list"\s*:\s*\[\s*"([^"]+)"/i,
    /"thumbnail_url"\s*:\s*"([^"]+)"/,
    /"poster_url"\s*:\s*"([^"]+)"/,
  ];
  for (const pattern of patterns) {
    const match = source.match(pattern);
    if (!match) continue;
    const candidate = unescapeHtml(match[1]);
    if (isCoverUrl(candidate)) return candidate;
  }
  return null;
}

function extractCoverFromJson(body) {
  let data;
  try {
    data = JSON.parse(String(body || ''));
  } catch (error) {
    return null;
  }
  for (const key of ['thumbnail_url', 'cover_url', 'cover']) {
    const value = data && typeof data === 'object' ? data[key] : null;
    if (typeof value === 'string' && isCoverUrl(value)) return value;
  }
  return null;
}

/** CDN 签名链接里的 x-expires（秒或毫秒）→ 毫秒时间戳；没有就按默认 TTL。 */
function expiryFromUrl(url, nowMs) {
  const match = String(url || '').match(/[?&](?:x-expires|expires)=(\d{9,13})/i);
  if (match) {
    let value = Number(match[1]);
    if (value < 1e12) value *= 1000;
    // 至少留 1 分钟、最多信 7 天，避免页面里写错时间。
    const min = nowMs + 60 * 1000;
    const max = nowMs + 7 * 24 * 3600 * 1000;
    return Math.min(Math.max(value, min), max);
  }
  return nowMs + DEFAULT_SUCCESS_TTL_MS;
}

class TikTokVideoCoverService {
  constructor({ pool = null, fetchImpl = null, now = () => Date.now() } = {}) {
    this.pool = pool && typeof pool.query === 'function' ? pool : null;
    this.fetchImpl = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    this.now = typeof now === 'function' ? now : () => Date.now();
  }

  /** 读取封面缓存（含过期/失败状态）。返回 Map<itemId, 行>。 */
  async getState(ids = []) {
    const unique = [...new Set((ids || []).map(item => String(item == null ? '' : item).trim()).filter(isVideoId))];
    if (!unique.length || !this.pool) return new Map();
    try {
      const result = await this.pool.query(
        `SELECT item_id AS "itemId", cover_url AS "coverUrl", source,
                expires_at AS "expiresAt", last_error AS "lastError", updated_at AS "updatedAt"
           FROM tiktok_video_covers
          WHERE item_id = ANY($1::text[])`,
        [unique],
      );
      return new Map((result.rows || []).map(row => [String(row.itemId), row]));
    } catch (error) {
      // 表还没建（老库）或数据库异常：当作没有缓存，不影响页面。
      return new Map();
    }
  }

  /** 只读缓存里的封面地址（页面加载时用，不打外部网络）。 */
  async getCached(ids = []) {
    const state = await this.getState(ids);
    const map = new Map();
    for (const [itemId, row] of state) {
      if (row.coverUrl) map.set(itemId, row.coverUrl);
    }
    return map;
  }

  async #fetchText(url) {
    if (!this.fetchImpl) throw new Error('当前运行环境不支持网络请求');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'user-agent': DEFAULT_USER_AGENT,
          accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
        },
      });
      if (!response || !response.ok) throw new Error(`HTTP ${response ? response.status : 'ERR'}`);
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }

  async #resolveOne(itemId) {
    const sources = [
      { kind: 'oembed', url: `https://www.tiktok.com/oembed?url=${encodeURIComponent(`https://www.tiktok.com/video/${itemId}`)}` },
      { kind: 'page', url: `https://www.tiktok.com/@_/video/${itemId}` },
      { kind: 'embed', url: `https://www.tiktok.com/embed/v2/${itemId}` },
    ];
    let lastError = '';
    for (const source of sources) {
      let body;
      try {
        body = await this.#fetchText(source.url);
      } catch (error) {
        lastError = error && error.message ? error.message : String(error);
        // 网络层失败（DNS / 连接被拒 / 超时）说明当前环境根本到不了 TikTok，换地址也没用，直接返回。
        if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|abort|timed? ?out|network/i.test(lastError)) {
          return { error: lastError };
        }
        continue;
      }
      const coverUrl = source.kind === 'oembed' ? extractCoverFromJson(body) : extractCoverFromHtml(body);
      if (coverUrl) return { coverUrl, source: source.kind };
    }
    return { error: lastError || '页面未返回封面图' };
  }

  async #save(itemId, record) {
    if (!this.pool) return;
    try {
      await this.pool.query(
        `INSERT INTO tiktok_video_covers (item_id, cover_url, source, expires_at, last_error, updated_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (item_id) DO UPDATE
            SET cover_url = COALESCE(EXCLUDED.cover_url, tiktok_video_covers.cover_url),
                source = COALESCE(EXCLUDED.source, tiktok_video_covers.source),
                expires_at = COALESCE(EXCLUDED.expires_at, tiktok_video_covers.expires_at),
                last_error = EXCLUDED.last_error,
                updated_at = now()`,
        [
          itemId,
          record.coverUrl || null,
          record.source || null,
          record.expiresAt ? new Date(record.expiresAt).toISOString() : null,
          record.error || null,
        ],
      );
    } catch (error) {
      // 写缓存失败不影响本次返回。
    }
  }

  /**
   * 解析一批作品 ID 的封面，返回 { covers: {id: url}, errors: {id: reason}, resolved }。
   * 命中未过期缓存直接返回；15 分钟内失败过的跳过（避免反复超时）。
   */
  async resolve(ids = [], { limit = 24, force = false } = {}) {
    const unique = [...new Set((ids || []).map(item => String(item == null ? '' : item).trim()).filter(isVideoId))].slice(0, limit);
    const covers = {};
    const errors = {};
    if (!unique.length) return { covers, errors, resolved: 0 };
    const nowMs = this.now();
    const state = await this.getState(unique);
    const pending = [];
    for (const itemId of unique) {
      const row = state.get(itemId);
      const expiresAt = row && row.expiresAt ? new Date(row.expiresAt).getTime() : 0;
      const updatedAt = row && row.updatedAt ? new Date(row.updatedAt).getTime() : 0;
      if (row && row.coverUrl && expiresAt > nowMs) {
        covers[itemId] = row.coverUrl;
        continue;
      }
      if (!force && row && !row.coverUrl && row.lastError && updatedAt && nowMs - updatedAt < FAILURE_TTL_MS) {
        errors[itemId] = row.lastError;
        continue;
      }
      pending.push(itemId);
    }
    const started = nowMs;
    for (let index = 0; index < pending.length; index += CONCURRENCY) {
      if (this.now() - started > MAX_TOTAL_MS) {
        for (const itemId of pending.slice(index)) errors[itemId] = '解析超时（服务器访问 TikTok 过慢或被拦截）';
        break;
      }
      const batch = pending.slice(index, index + CONCURRENCY);
      const results = await Promise.all(batch.map(async itemId => {
        try {
          return { itemId, ...(await this.#resolveOne(itemId)) };
        } catch (error) {
          return { itemId, error: error && error.message ? error.message : String(error) };
        }
      }));
      for (const result of results) {
        if (result.coverUrl) {
          covers[result.itemId] = result.coverUrl;
          await this.#save(result.itemId, {
            coverUrl: result.coverUrl,
            source: result.source,
            expiresAt: expiryFromUrl(result.coverUrl, this.now()),
          });
        } else {
          const reason = result.error || '未取到封面';
          errors[result.itemId] = reason;
          await this.#save(result.itemId, { error: reason });
        }
      }
    }
    return { covers, errors, resolved: Object.keys(covers).length };
  }
}

module.exports = {
  TikTokVideoCoverService,
  isCoverUrl,
  extractCoverFromHtml,
  extractCoverFromJson,
  expiryFromUrl,
  isVideoId,
};
