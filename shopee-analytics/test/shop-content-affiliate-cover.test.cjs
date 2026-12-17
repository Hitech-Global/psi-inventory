'use strict';

/**
 * 联盟营销 · 内容封面解析。
 *
 * AMS 的 get_content_performance 不返回封面，页面上的「内容明细」就只剩占位块。
 * 封面从 Shopee Video 公开分享页的 og:image 取：
 *   内容编号（十进制）→ 16 字节（小端 uint64 + 8 个 0）→ base64 = 分享页 post_id
 * 这里锁住编码、页面解析、账号名校验、失败处理与落库/查询接线。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  postIdForContentId,
  shareUrlForContentId,
  normalizeCoverUrl,
  parseSharePage,
  resolveContentCover,
  backfillAffiliateContentCovers,
} = require('../src/affiliate-content-cover');
const { ShopeeAffiliateRepository } = require('../src/affiliate-repository');
const { ShopeeSyncService } = require('../src/sync-service');

const COVER_PAGE = `<!doctype html><html><head><title>elmdnia on Shopee Video</title>
<meta property="og:image" content="https://mms.img.susercontent.com/id-11134114-81zti-mexwj5n8sc1t35@resize_l500@imgwm_hcT_vcT_d90_uaWQtMTExMzQxMDItN3I5OG8tbGw0dG51dXVheHc0NWM=" />
</head><body></body></html>`;

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  };
}

test('内容编号编码成分享页 post_id：小端 uint64 + 8 个 0 字节', () => {
  assert.equal(postIdForContentId('2314809238749651'), '0wFmhk45CAAAAAAAAAAAAA==');
  assert.equal(postIdForContentId('2927451771815120'), '0MT0eoBmCgAAAAAAAAAAAA==');
  assert.equal(postIdForContentId(''), null);
  assert.equal(postIdForContentId('abc'), null);
  assert.equal(postIdForContentId('0'), null);
  assert.equal(postIdForContentId('xwOPeWNJCgBtwadaAAAAAA=='), null);
  assert.equal(postIdForContentId('99999999999999999999999'), null, '超出 uint64 不编码');

  const url = shareUrlForContentId('2314809238749651');
  assert.match(url, /^https:\/\/shopee\.co\.id\/universal-link\?redir=/);
  assert.match(decodeURIComponent(url), /https:\/\/sv\.shopee\.co\.id\/share-video\/0wFmhk45CAAAAAAAAAAAAA==$/);
  assert.equal(shareUrlForContentId('abc'), null);
});

test('解析分享页：账号名 + 封面原图（去掉缩放/水印变换）', () => {
  const parsed = parseSharePage(COVER_PAGE);
  assert.equal(parsed.username, 'elmdnia');
  assert.equal(parsed.coverImageUrl, 'https://mms.img.susercontent.com/id-11134114-81zti-mexwj5n8sc1t35');
  assert.match(parsed.title, /elmdnia on Shopee Video/);

  // 不存在的视频：页面标题是 undefined、封面退回默认占位图 —— 不能当封面用
  const missing = parseSharePage('<title>undefined on Shopee Video</title><meta property="og:image" content="https://cf.shopee.co.id/file/ea1c8e39a870b33aa8243ed34025bb91" />');
  assert.equal(missing.username, 'undefined');
  assert.equal(missing.coverImageUrl, null);

  // 只收 suusercontent 图床、只收 https
  assert.equal(normalizeCoverUrl('http://mms.img.susercontent.com/id-1'), null);
  assert.equal(normalizeCoverUrl('https://evil.example.com/id-1'), null);
  assert.equal(normalizeCoverUrl('https://cf.shopee.co.id/file/abc'), null);
  assert.equal(normalizeCoverUrl('https://down-id.img.susercontent.com/id-2@resize_l500'), 'https://down-id.img.susercontent.com/id-2');
});

test('取封面：成功；达人改名仍收封面；404/undefined 记为不存在；429 重试后放弃', async () => {
  const calls = [];
  const ok = await resolveContentCover({
    contentId: '2314809238749651',
    expectedUsername: 'elmdnia',
    fetchImpl: async (url, options) => { calls.push({ url, options }); return response(COVER_PAGE); },
  });
  assert.equal(ok.status, 'resolved');
  assert.equal(ok.coverImageUrl, 'https://mms.img.susercontent.com/id-11134114-81zti-mexwj5n8sc1t35');
  assert.equal(calls.length, 1);

  const mismatch = await resolveContentCover({
    contentId: '2314809238749651',
    expectedUsername: 'someone_else',
    fetchImpl: async () => response(COVER_PAGE),
  });
  assert.equal(mismatch.status, 'resolved', '达人改名（账号名对不上）不影响封面归属');
  assert.equal(mismatch.error, 'USERNAME_CHANGED');
  assert.equal(mismatch.coverImageUrl, 'https://mms.img.susercontent.com/id-11134114-81zti-mexwj5n8sc1t35');

  let shellCalls = 0;
  const notFound = await resolveContentCover({
    contentId: '2314809238749651',
    retryDelayMs: 0,
    fetchImpl: async () => { shellCalls += 1; return response('<title>undefined on Shopee Video</title>'); },
  });
  assert.equal(notFound.status, 'not_found');
  assert.equal(notFound.error, 'NO_VIDEO_ON_PAGE');
  assert.equal(shellCalls, 2, '通用壳页重试一次再判定');

  const gone = await resolveContentCover({
    contentId: '2314809238749651',
    fetchImpl: async () => response('', 404),
  });
  assert.equal(gone.status, 'not_found');

  let attempts = 0;
  const limited = await resolveContentCover({
    contentId: '2314809238749651',
    retryDelayMs: 0,
    fetchImpl: async () => { attempts += 1; return response('', 429); },
  });
  assert.equal(limited.status, 'not_found');
  assert.equal(limited.error, 'RATE_LIMITED');
  assert.equal(attempts, 2, '429 重试一次就收手');

  const network = await resolveContentCover({
    contentId: '2314809238749651',
    retryDelayMs: 0,
    fetchImpl: async () => { throw new Error('ETIMEDOUT'); },
  });
  assert.equal(network.status, 'failed');
  assert.match(network.error, /ETIMEDOUT/);
});

test('回填：逐条解析、写入封面缓存表，单条失败不影响其他条', async () => {
  const saved = [];
  const sleeps = [];
  const repository = {
    async listContentCoverCandidates({ shopIds, limit }) {
      assert.deepEqual(shopIds, [1520133690]);
      assert.equal(limit, 3);
      return [
        { contentId: '2314809238749651', shopId: 1520133690, channel: 'ShopeeVideo', affiliateUsername: 'elmdnia' },
        { contentId: '2927451771815120', shopId: 1520133690, channel: 'ShopeeVideo', affiliateUsername: 'batakjawa1993' },
        { contentId: '2191171417784334', shopId: 1520133690, channel: 'ShopeeVideo', affiliateUsername: 'heinugroho' },
      ];
    },
    async saveContentCover(row) { saved.push(row); },
  };
  const summary = await backfillAffiliateContentCovers({
    repository,
    shopIds: [1520133690],
    limit: 3,
    delayMs: 500,
    sleepFn: async ms => { sleeps.push(ms); },
    fetchImpl: async (url) => {
      if (url.includes('0MT0eoBmCg')) throw new Error('boom');
      if (url.includes('DsD/2dvIBw') || url.includes('DsD%2F2dvIBw')) return response('', 404);
      return response(COVER_PAGE);
    },
  });
  assert.equal(summary.checked, 3);
  assert.equal(summary.resolved, 1);
  assert.equal(summary.notFound, 1);
  assert.equal(summary.failed, 1);
  assert.equal(saved.length, 3);
  assert.equal(saved[0].coverImageUrl, 'https://mms.img.susercontent.com/id-11134114-81zti-mexwj5n8sc1t35');
  assert.equal(saved[2].status, 'not_found');
  // 最后一条后面不再等待
  assert.equal(sleeps.length, 2);
});

test('仓储与同步：候选查询挑没封面的视频内容；同步服务暴露封面补齐步骤', async () => {
  const queries = [];
  const pool = { async query(sql, params) { queries.push({ sql, params }); return { rows: [] }; } };
  const repo = new ShopeeAffiliateRepository({ pool });
  await repo.listContentCoverCandidates({ shopIds: [1], limit: 20 });
  assert.match(queries[0].sql, /LEFT JOIN shopee_affiliate_content_media/);
  assert.match(queries[0].sql, /c\.channel = 'ShopeeVideo'/);
  assert.match(queries[0].sql, /c\.content_id ~ '\^\[0-9\]\{1,20\}\$'/);
  assert.match(queries[0].sql, /m\.status = 'failed' AND m\.checked_at < now\(\) - interval '1 day'/);
  assert.match(queries[0].sql, /interval '7 days'/);

  await repo.saveContentCover({ contentId: '2314809238749651', shopId: 1520133690, channel: 'ShopeeVideo', coverImageUrl: 'https://mms.img.susercontent.com/x', status: 'resolved' });
  assert.match(queries[1].sql, /INSERT INTO shopee_affiliate_content_media/);
  assert.match(queries[1].sql, /ON CONFLICT \(content_id\) DO UPDATE/);
  assert.match(queries[1].sql, /COALESCE\(EXCLUDED\.cover_image_url, shopee_affiliate_content_media\.cover_image_url\)/);

  const service = new ShopeeSyncService({
    shopId: 1520133690,
    roleClients: {},
    affiliateRepository: {
      async listContentCoverCandidates() {
        return [{ contentId: '2314809238749651', shopId: 1520133690, channel: 'ShopeeVideo', affiliateUsername: 'elmdnia' }];
      },
      saved: [],
      async saveContentCover(row) { this.saved.push(row); },
    },
  });
  const summary = await service.syncAffiliateCovers({
    limit: 1,
    delayMs: 0,
    fetchImpl: async () => response(COVER_PAGE),
  });
  assert.equal(summary.resolved, 1);

  const noRepo = new ShopeeSyncService({ shopId: 1520133690, roleClients: {} });
  const skipped = await noRepo.syncAffiliateCovers();
  assert.equal(skipped.skipped, 'NO_AFFILIATE_REPOSITORY');
});

test('分享页按店铺站点选域名：马来/泰国视频不能被当成「不存在」', async () => {
  const myUrl = shareUrlForContentId('2678424211653891', { region: 'MY' });
  assert.match(myUrl, /^https:\/\/shopee\.com\.my\/universal-link\?redir=/);
  assert.match(decodeURIComponent(myUrl), /https:\/\/sv\.shopee\.com\.my\/share-video\/A4WxOwOECQAAAAAAAAAAAA==$/);

  const thUrl = shareUrlForContentId('2747349147665093', { region: 'th' });
  assert.match(thUrl, /^https:\/\/shopee\.co\.th\/universal-link\?redir=/);
  assert.match(decodeURIComponent(thUrl), /https:\/\/sv\.shopee\.co\.th\/share-video\/xUIFErPCCQAAAAAAAAAAAA==$/);

  // 未知站点退回印尼站，避免整类店铺取不到封面
  assert.match(shareUrlForContentId('2314809238749651', { region: 'XX' }), /^https:\/\/shopee\.co\.id\/universal-link\?redir=/);
  assert.match(shareUrlForContentId('2314809238749651'), /^https:\/\/shopee\.co\.id\/universal-link\?redir=/);

  const seen = [];
  const result = await resolveContentCover({
    contentId: '2678424211653891',
    region: 'MY',
    expectedUsername: 'muhdadibzawawi',
    fetchImpl: async (url) => {
      seen.push(url);
      return response(`<title>muhdadibzawawi on Shopee Video</title><meta property="og:image" content="https://mms.img.susercontent.com/my-11134114-820le@resize_l500" />`);
    },
  });
  assert.equal(result.status, 'resolved');
  assert.equal(result.coverImageUrl, 'https://mms.img.susercontent.com/my-11134114-820le');
  assert.match(seen[0], /shopee\.com\.my/);
  assert.doesNotMatch(seen[0], /shopee\.co\.id/);
});

test('候选查询带出店铺站点，回填按站点逐条取封面', async () => {
  const queries = [];
  const pool = {
    async query(sql, params) {
      queries.push({ sql, params });
      return {
        rows: [{ content_id: '2678424211653891', shop_id: 1760289140, channel: 'ShopeeVideo', affiliate_username: 'muhdadibzawawi', region: 'MY' }],
      };
    },
  };
  const repo = new ShopeeAffiliateRepository({ pool });
  const rows = await repo.listContentCoverCandidates({ limit: 5, retry: true });
  assert.match(queries[0].sql, /LEFT JOIN shopee_shops s ON s\.shop_id = c\.shop_id/);
  assert.match(queries[0].sql, /UPPER\(COALESCE\(s\.region, 'ID'\)\) AS region/);
  assert.equal(queries[0].params[2], true, 'retry 透传为 $3');
  assert.equal(rows[0].region, 'MY');

  const saved = [];
  const urls = [];
  const repository = {
    async listContentCoverCandidates() {
      return [
        { contentId: '2678424211653891', shopId: 1760289140, channel: 'ShopeeVideo', affiliateUsername: 'muhdadibzawawi', region: 'MY' },
        { contentId: '2747349147665093', shopId: 1802203712, channel: 'ShopeeVideo', affiliateUsername: 'cungmu876', region: 'TH' },
      ];
    },
    async saveContentCover(row) { saved.push(row); },
  };
  const summary = await backfillAffiliateContentCovers({
    repository,
    limit: 2,
    delayMs: 0,
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.includes('shopee.com.my')) return response('<title>muhdadibzawawi on Shopee Video</title><meta property="og:image" content="https://mms.img.susercontent.com/my-1" />');
      return response('<title>cungmu876 on Shopee Video</title><meta property="og:image" content="https://mms.img.susercontent.com/th-1" />');
    },
  });
  assert.equal(summary.resolved, 2);
  assert.match(urls[0], /shopee\.com\.my/);
  assert.match(urls[1], /shopee\.co\.th/);
  assert.equal(saved[0].coverImageUrl, 'https://mms.img.susercontent.com/my-1');
  assert.equal(saved[1].coverImageUrl, 'https://mms.img.susercontent.com/th-1');
});
