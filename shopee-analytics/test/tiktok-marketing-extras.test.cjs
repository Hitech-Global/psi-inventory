'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  DATASETS,
  TikTokMarketingExtrasService,
  splitWindows,
} = require('../src/tiktok-marketing-extras-service');
const { TikTokMarketingClient } = require('../src/tiktok-marketing-client');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

/** 假 fetch：记录 URL 并返回指定 data，用于验证客户端端点与参数。 */
function fakeFetch(responder) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options });
      const payload = responder(String(url));
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(payload || { code: 0, data: {} }),
      };
    },
  };
}

test('Marketing 客户端覆盖全部新增只读端点，storeProducts 必传 bc_id', async () => {
  const { calls, fetchImpl } = fakeFetch(() => ({ code: 0, data: { list: [] } }));
  const client = new TikTokMarketingClient({ fetchImpl });
  await client.storeProducts({ accessToken: 'T', advertiserId: 'A', storeId: 'S', bcId: 'BC' });
  await client.adgroups({ accessToken: 'T', advertiserId: 'A' });
  await client.ads({ accessToken: 'T', advertiserId: 'A' });
  await client.identities({ accessToken: 'T', advertiserId: 'A' });
  await client.advertiserList({ accessToken: 'T', appId: 'APP', secret: 'SEC' });
  await client.assetVideosSearch({ accessToken: 'T', advertiserId: 'A' });
  await client.assetImagesSearch({ accessToken: 'T', advertiserId: 'A' });
  await client.assetVideoInfo({ accessToken: 'T', advertiserId: 'A', videoIds: ['V1'] });
  await client.assetImageInfo({ accessToken: 'T', advertiserId: 'A', imageIds: ['I1'] });
  await client.videoPerformance({
    accessToken: 'T', advertiserId: 'A', dimensions: ['stat_time_day'],
    metrics: ['video_play_actions'], filtering: { ad_ids: ['AD1'] },
    startDate: '2026-12-01', endDate: '2026-12-10',
  });
  const paths = calls.map(c => c.url.split('?')[0].replace('https://business-api.tiktok.com/open_api/v1.3', ''));
  assert.deepEqual(paths, [
    '/store/product/get/', '/adgroup/get/', '/ad/get/', '/identity/get/',
    '/oauth2/advertiser/get/', '/file/video/ad/search/', '/file/image/ad/search/',
    '/file/video/ad/info/', '/file/image/ad/info/', '/report/video_performance/get/',
  ]);
  const storeUrl = new URL(calls[0].url);
  assert.equal(storeUrl.searchParams.get('bc_id'), 'BC');
  assert.equal(storeUrl.searchParams.get('store_id'), 'S');
  const videoUrl = new URL(calls[9].url);
  assert.equal(videoUrl.searchParams.get('filtering'), '{"ad_ids":["AD1"]}');
  assert.equal(calls[8].options.headers['Access-Token'], 'T');
});

test('报表时间窗按 30 天拆分', () => {
  const windows = splitWindows('2026-11-01', '2026-12-26');
  assert.equal(windows.length, 2);
  assert.equal(windows[0].startDate, '2026-11-01');
  assert.equal(windows[0].endDate, '2026-11-30');
  assert.equal(windows[1].endDate, '2026-12-26');
});

test('syncAdvertiser 落全量扩展数据集，失败端点如实记录且不写假成功', async () => {
  const queries = [];
  const pool = {
    query: async (sql, params = []) => {
      queries.push({ sql: String(sql), params });
      if (sql.includes('FROM tiktok_shop_daily')) return { rows: [{ currency: 'THB' }] };
      return { rows: [] };
    },
  };
  const client = {
    gmvMaxStoreList: async () => ({ store_list: [{ store_id: 'S1', store_authorized_bc_id: 'BC1' }] }),
    storeProducts: async ({ bcId }) => ({ store_products: [{ item_group_id: 'P1', title: 'Item', bc_id: bcId }] }),
    adgroups: async () => ({ list: [{ adgroup_id: 'G1', adgroup_name: 'Group' }] }),
    ads: async () => ({ list: [{ ad_id: 'AD1', ad_name: 'Ad' }] }),
    identities: async () => ({ identity_list: [{ identity_id: 'ID1', display_name: 'Page' }] }),
    advertiserList: async () => ({ list: [{ advertiser_id: 'ADV1', advertiser_name: 'Account' }] }),
    assetVideosSearch: async () => ({ list: [] }),
    assetImagesSearch: async () => ({ list: [] }),
    videoPerformance: async () => ({ list: [] }),
    integratedReport: async ({ dataLevel, reportType }) => {
      if (reportType === 'AUDIENCE') {
        return { list: [{ dimensions: { stat_time_day: '2026-12-01', age: '18-24' }, metrics: { spend: '10' } }] };
      }
      const dimKey = dataLevel === 'AUCTION_ADGROUP' ? 'adgroup_id' : 'ad_id';
      return { list: [{ dimensions: { stat_time_day: '2026-12-01', [dimKey]: 'X1' }, metrics: { spend: '12', impressions: '100' } }] };
    },
  };
  const service = new TikTokMarketingExtrasService({
    pool, client, env: { TIKTOK_MARKETING_APP_ID: 'APP', TIKTOK_MARKETING_APP_SECRET: 'SEC' },
    accessTokenProvider: async () => 'TOKEN',
    now: () => new Date('2026-12-28T10:00:00Z'),
  });
  const result = await service.syncAdvertiser({
    advertiserId: 'ADV1', startDate: '2026-12-01', endDate: '2026-12-05', includeAdvertiserList: true,
  });
  assert.equal(result.failedCount, 0);
  assert.equal(result.datasets.length, DATASETS.length);
  const statusInserts = queries.filter(q => q.sql.includes('INSERT INTO tiktok_marketing_sync_status'));
  assert.equal(statusInserts.length, DATASETS.length);
  const extrasInsert = queries.find(q => q.sql.includes('INSERT INTO tiktok_marketing_extras'));
  assert.ok(extrasInsert, '应写入元数据表');
  assert.ok(extrasInsert.params.some(p => p && p.store_id === 'S1' && p.bc_id === 'BC1'), 'storeProducts 应带 bc_id');
  const reportInsert = queries.find(q => q.sql.includes('INSERT INTO tiktok_marketing_report_rows'));
  assert.ok(reportInsert, '应写入报表行表');
  assert.ok(reportInsert.params.some(p => p === 'integrated_adgroup_daily'));
  assert.ok(reportInsert.params.some(p => p === 'integrated_ad_daily'));
  assert.ok(reportInsert.params.some(p => p === 'audience_daily'));

  // 单项失败：不伪造成功，状态表记录平台错误码
  const brokenPool = { query: async () => ({ rows: [] }) };
  const brokenClient = { ...client, adgroups: async () => { const e = new Error('permission denied'); e.code = 40001; throw e; } };
  const broken = new TikTokMarketingExtrasService({
    pool: brokenPool, client: brokenClient,
    accessTokenProvider: async () => 'TOKEN',
    now: () => new Date('2026-12-28T10:00:00Z'),
  });
  const failed = await broken.syncAdvertiser({ advertiserId: 'ADV1', startDate: '2026-12-01', endDate: '2026-12-05' });
  const adgroupsStatus = failed.datasets.find(item => item.dataset === 'adgroups');
  assert.equal(adgroupsStatus.ok, false);
  assert.equal(adgroupsStatus.code, '40001');
  assert.equal(adgroupsStatus.count, 0);
});

test('前端页面完整挂载 Marketing 全量数据面板与全部分区', () => {
  const html = read('web/index.html');
  const app = read('web/app.js');
  const ui = read('web/tiktok-marketing-extras-ui-v1.js');
  const css = read('web/styles.css');
  const router = read('src/http-router.js');
  const server = read('src/standalone-server.js');
  const schema = read('schema.sql');

  assert.match(html, /id="tiktokMarketingExtrasPanel"/);
  assert.match(html, /id="tiktokMarketingExtrasSyncBtn"/);
  assert.match(html, /id="tiktokMarketingExtrasExportBtn"/);
  assert.match(app, /'\/tiktok-marketing-extras-ui-v1\.js\?v=/);
  assert.match(app, /window\.TikTokMarketingExtrasUI\?\.load\(\)/);
  assert.match(server, /'\/tiktok-marketing-extras-ui-v1\.js'/);
  assert.match(server, /TikTokMarketingExtrasService/);
  assert.match(router, /router\.get\('\/tiktok\/marketing\/extras'/);
  assert.match(router, /bcId = String\(/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS tiktok_marketing_extras/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS tiktok_marketing_report_rows/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS tiktok_marketing_sync_status/);
  assert.match(css, /\.tk-mkt-table-wrap/);
  for (const dataset of DATASETS) {
    assert.ok(ui.includes(dataset), `前端分区应覆盖 ${dataset}`);
  }
  assert.match(ui, /exportCsv/);
  assert.match(ui, /rawDetails/);
});
