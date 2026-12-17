'use strict';

/**
 * 联盟营销 · 内容封面解析。
 *
 * AMS 的 get_content_performance 只有内容编号、标题与业绩数字，不返回封面。
 * 但 Shopee Video 的公开分享页带有 og:image —— 就是这条视频的封面图，
 * 而分享页的 post_id 与 AMS 的数字内容编号是同一串编号的两种写法：
 *   post_id = base64( 内容编号的小端 uint64（8 字节） + 8 个 0 字节 )
 * 实测与 AMS 返回的 affiliate_username 对得上（页面标题就是「<账号> on Shopee Video」）。
 *
 * 这里只做三件事：拼分享页地址、读 og:image、校验账号名与封面地址；
 * 怎么存、什么时候跑，留给仓储和同步/回填脚本来定。
 */

// 分享页按站点分域名：同一串 post_id 只有在该站点才能打开对应视频，
// 拿印尼站去查马来/泰国的视频，页面标题是「undefined on Shopee Video」。
// 查不到站点时退回印尼站（最早接入、也是内容最多的站）。
const REGION_HOSTS = {
  ID: { shop: 'shopee.co.id', share: 'sv.shopee.co.id' },
  MY: { shop: 'shopee.com.my', share: 'sv.shopee.com.my' },
  TH: { shop: 'shopee.co.th', share: 'sv.shopee.co.th' },
  SG: { shop: 'shopee.sg', share: 'sv.shopee.sg' },
  PH: { shop: 'shopee.ph', share: 'sv.shopee.ph' },
  VN: { shop: 'shopee.vn', share: 'sv.shopee.vn' },
  BR: { shop: 'shopee.com.br', share: 'sv.shopee.com.br' },
  TW: { shop: 'shopee.tw', share: 'sv.shopee.tw' },
};
const SHARE_BASE = `https://${REGION_HOSTS.ID.share}/share-video/`;
const BRIDGE_BASE = `https://${REGION_HOSTS.ID.shop}/universal-link?redir=`;
const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
  + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 内容编号（十进制字符串）→ 分享页 post_id（base64）；不是数字编号就返回 null。 */
function postIdForContentId(contentId) {
  const text = String(contentId === null || contentId === undefined ? '' : contentId).trim();
  if (!/^\d{1,20}$/.test(text)) return null;
  let value;
  try {
    value = BigInt(text);
  } catch (error) {
    return null;
  }
  if (value <= 0n || value > 0xffffffffffffffffn) return null;
  const buffer = Buffer.alloc(16);
  buffer.writeBigUInt64LE(value, 0);
  return buffer.toString('base64');
}

/** 站点代码 → 分享页 / 跳转域名；不认识的站点按印尼站处理。 */
function hostsForRegion(region) {
  const key = String(region === null || region === undefined ? '' : region).trim().toUpperCase();
  return REGION_HOSTS[key] || REGION_HOSTS.ID;
}

function shareBaseForRegion(region = 'ID') {
  return `https://${hostsForRegion(region).share}/share-video/`;
}

function bridgeBaseForRegion(region = 'ID') {
  return `https://${hostsForRegion(region).shop}/universal-link?redir=`;
}

/** 内容编号 → Shopee 公开分享页地址（经对应站点的 universal-link 跳转，sv.* 只认这个入口）。 */
function shareUrlForContentId(contentId, { region = 'ID' } = {}) {
  const postId = postIdForContentId(contentId);
  if (!postId) return null;
  const shareBase = shareBaseForRegion(region);
  return `${bridgeBaseForRegion(region)}${encodeURIComponent(`${shareBase}${postId}`)}`;
}

/** 封面只要 suusercontent 图床上的地址；分享页的默认占位图（cf.shopee.co.id/file/…）不要。 */
function normalizeCoverUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  let text = rawUrl.trim();
  if (!text) return null;
  // 页面给的 og:image 带着缩放/水印变换（@resize_l500@imgwm_…），原图更干净也更通用。
  const at = text.indexOf('@');
  if (at > 0) text = text.slice(0, at);
  let parsed;
  try {
    parsed = new URL(text);
  } catch (error) {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!(host === 'susercontent.com' || host.endsWith('.susercontent.com'))) return null;
  if (/\/file\//.test(parsed.pathname)) return null;
  return parsed.toString();
}

function decodeHtml(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/** 解析分享页 HTML：标题里的账号名 + og:image 封面。 */
function parseSharePage(html) {
  const text = String(html || '');
  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtml(titleMatch[1]).trim() : '';
  const usernameMatch = title.match(/^(.+?)\s+on\s+Shopee\s+Video$/i);
  const username = usernameMatch ? usernameMatch[1].trim() : null;
  let imageMatch = text.match(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i);
  if (!imageMatch) {
    imageMatch = text.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
  }
  const rawImage = imageMatch ? decodeHtml(imageMatch[1]).trim() : null;
  const coverImageUrl = normalizeCoverUrl(rawImage);
  return { title, username, rawImage, coverImageUrl };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 取一条内容的封面。
 *
 * 返回 { status, coverImageUrl, username, error }：
 *   resolved   — 拿到了封面且账号名对得上（若给了预期账号）
 *   not_found  — 分享页没有这条视频（已删除/私密）或被平台限流
 *   failed     — 网络错误、账号名对不上等，过几天可以再试
 */
async function resolveContentCover({
  contentId,
  region = 'ID',
  expectedUsername = null,
  fetchImpl = fetch,
  timeoutMs = 15000,
  retryDelayMs = 1200,
} = {}) {
  const url = shareUrlForContentId(contentId, { region });
  if (!url) return { status: 'not_found', coverImageUrl: null, error: 'INVALID_CONTENT_ID' };
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        redirect: 'follow',
        headers: {
          'user-agent': DEFAULT_USER_AGENT,
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'en-US,en;q=0.9,id;q=0.8',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 429) {
        lastError = 'RATE_LIMITED';
        if (attempt === 0) { await sleep(retryDelayMs); continue; }
        return { status: 'not_found', coverImageUrl: null, error: lastError };
      }
      if (response.status === 404) {
        return { status: 'not_found', coverImageUrl: null, error: 'NOT_FOUND' };
      }
      if (!response.ok) {
        lastError = `HTTP_${response.status}`;
        if (attempt === 0 && response.status >= 500) { await sleep(retryDelayMs); continue; }
        return { status: 'failed', coverImageUrl: null, error: lastError };
      }
      const html = await response.text();
      const parsed = parseSharePage(html);
      if (!parsed.username || /^undefined$/i.test(parsed.username)) {
        // 分享页偶尔会先吐一版通用壳（标题 undefined），不一定是视频不存在；
        // 隔一下再取一次，仍取不到才记为不存在。
        lastError = 'NO_VIDEO_ON_PAGE';
        if (attempt === 0) { await sleep(retryDelayMs); continue; }
        return { status: 'not_found', coverImageUrl: null, error: lastError };
      }
      if (!parsed.coverImageUrl) {
        return { status: 'failed', coverImageUrl: null, error: 'NO_COVER_IN_PAGE' };
      }
      const expected = expectedUsername ? String(expectedUsername).trim().toLowerCase() : null;
      if (expected && parsed.username.toLowerCase() !== expected) {
        return {
          status: 'failed',
          coverImageUrl: null,
          username: parsed.username,
          error: 'USERNAME_MISMATCH',
        };
      }
      return {
        status: 'resolved',
        coverImageUrl: parsed.coverImageUrl,
        username: parsed.username,
        error: null,
      };
    } catch (error) {
      lastError = String((error && error.message) || error).slice(0, 160);
      if (attempt === 0) { await sleep(retryDelayMs); continue; }
    }
  }
  return { status: 'failed', coverImageUrl: null, error: lastError || 'FETCH_FAILED' };
}

/**
 * 给库里还没有封面的内容逐条解析封面。
 *
 * 串行 + 间隔，别把公开分享页打出限流；单条失败不影响其他条。
 */
async function backfillAffiliateContentCovers({
  repository,
  shopIds = null,
  limit = 50,
  delayMs = 900,
  retry = false,
  timeoutMs = 15000,
  fetchImpl = fetch,
  sleepFn = sleep,
  onResult = null,
} = {}) {
  if (!repository || typeof repository.listContentCoverCandidates !== 'function') {
    throw new Error('repository.listContentCoverCandidates is required');
  }
  const candidates = await repository.listContentCoverCandidates({ shopIds, limit, retry });
  const summary = { total: candidates.length, checked: 0, resolved: 0, notFound: 0, failed: 0, items: [] };
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const result = await resolveContentCover({
      contentId: candidate.contentId,
      region: candidate.region || 'ID',
      expectedUsername: candidate.affiliateUsername || null,
      fetchImpl,
      timeoutMs,
    });
    await repository.saveContentCover({
      contentId: candidate.contentId,
      shopId: candidate.shopId,
      channel: candidate.channel,
      coverImageUrl: result.coverImageUrl || null,
      status: result.status,
      error: result.error || null,
    });
    summary.checked += 1;
    if (result.status === 'resolved') summary.resolved += 1;
    else if (result.status === 'not_found') summary.notFound += 1;
    else summary.failed += 1;
    const item = {
      contentId: candidate.contentId,
      shopId: candidate.shopId,
      status: result.status,
      coverImageUrl: result.coverImageUrl || null,
      error: result.error || null,
    };
    summary.items.push(item);
    if (typeof onResult === 'function') onResult(item);
    if (delayMs > 0 && index < candidates.length - 1) await sleepFn(delayMs);
  }
  return summary;
}

module.exports = {
  postIdForContentId,
  shareUrlForContentId,
  hostsForRegion,
  shareBaseForRegion,
  bridgeBaseForRegion,
  REGION_HOSTS,
  normalizeCoverUrl,
  parseSharePage,
  resolveContentCover,
  backfillAffiliateContentCovers,
  SHARE_BASE,
  BRIDGE_BASE,
};
