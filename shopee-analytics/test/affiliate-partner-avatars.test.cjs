'use strict';

/**
 * 联盟营销 · 达人明细头像补齐。
 *
 * get_affiliate_performance 不返回头像 → 用明细达人 ID 批量查 query_affiliate_list
 * 补进档案表；listAffiliatePartners / getAffiliatePartnerHistory JOIN 档案表补
 * avatar_url；前端达人明细表显示真头像、达人档案删掉独立「头像」列。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

const querySrc = read('src/query-repository.js');
const campaignRepo = read('src/affiliate-campaign-repository.js');
const syncServiceSrc = read('src/sync-service.js');
const runnerSrc = read('src/shop-sync-runner.js');
const scriptSrc = read('scripts/backfill-affiliate-partner-avatars.cjs');
const uiSrc = read('web/shop-content-ui-v1.js');

const { ShopeeQueryRepository } = require('../src/query-repository');

function captureQuery(rowsQueue = []) {
  const calls = [];
  let index = 0;
  const repo = new ShopeeQueryRepository({
    pool: {
      async query(sql, params) {
        calls.push({ sql: String(sql), params });
        const rows = rowsQueue[index] || [];
        index += 1;
        return { rows };
      },
    },
  });
  return { repo, calls };
}

test('repository：取明细里缺头像的达人 ID，按天数和店铺限制', async () => {
  const { ShopeeAffiliateCampaignRepository } = require('../src/affiliate-campaign-repository');
  const calls = [];
  const repo = new ShopeeAffiliateCampaignRepository({
    pool: {
      async query(sql, params) {
        calls.push({ sql: String(sql), params });
        return { rows: [{ affiliate_id: '111' }, { affiliate_id: '222' }] };
      },
    },
  });
  const ids = await repo.listPartnerAffiliateIdsMissingAvatar({ shopId: 9, days: 30, limit: 500 });
  assert.deepEqual(ids, [111, 222]);
  assert.match(calls[0].sql, /shopee_affiliate_partner_daily/);
  assert.match(calls[0].sql, /shopee_affiliate_profile/);
  assert.match(calls[0].sql, /NULLIF\(p\.portrait_url, ''\) IS NULL/);
  assert.match(calls[0].sql, /d\.affiliate_id ~ '\^\[0-9\]\+\$'/);
  assert.deepEqual(calls[0].params, [9, 30, 500]);
});

test('查询：达人明细 JOIN 档案表补头像，且列引用带别名避免歧义', async () => {
  const { repo, calls } = captureQuery([[{
    total_count: '1', shop_id: '1', event_date: '2026-12-14', affiliate_id: '9',
    affiliate_name: 'Budi', affiliate_username: 'budi', avatar_url: 'id-11134233-abc123',
    sales: '100', orders: '2', items_sold: '2', clicks: '3', est_commission: '10', roi: '10',
    total_buyers: '2', new_buyers: '1',
  }]]);
  const partners = await repo.listAffiliatePartners({ shopIds: [1], limit: 10 });
  assert.equal(partners[0].avatarUrl, 'id-11134233-abc123');
  assert.match(calls[0].sql, /LEFT JOIN shopee_affiliate_profile p/);
  assert.match(calls[0].sql, /p\.affiliate_id::text = d\.affiliate_id/);
  assert.match(calls[0].sql, /NULLIF\(p\.portrait_url, ''\)/);
  // 所有明细列都带 d. 别名，避免与档案表同名字段歧义
  assert.match(calls[0].sql, /d\.shop_id, d\.event_date, d\.affiliate_id/);
  assert.doesNotMatch(calls[0].sql, /\n\s+shop_id, event_date, affiliate_id/);
});

test('查询：历史合作的明细也 JOIN 档案表补头像', async () => {
  const { repo, calls } = captureQuery([
    [{ shop_id: '1', event_date: '2026-12-14', affiliate_id: '9', affiliate_name: 'Budi', affiliate_username: 'budi', avatar_url: 'id-abc', sales: '100', orders: '2', items_sold: '3', clicks: '5', est_commission: '10', roi: '10', total_buyers: '2', new_buyers: '1' }],
    [], [], [],
  ]);
  const history = await repo.getAffiliatePartnerHistory({ shopId: 1, affiliateUsername: 'budi', affiliateId: '9' });
  assert.equal(history.partner.avatarUrl, 'id-abc');
  assert.match(calls[0].sql, /LEFT JOIN shopee_affiliate_profile p/);
  assert.match(calls[0].sql, /NULLIF\(p\.portrait_url, ''\)/);
});

test('sync-service：新增达人明细头像补齐方法并复用批量查询 + 档案写入', () => {
  assert.match(syncServiceSrc, /async syncAffiliatePartnerAvatars\(/);
  assert.match(syncServiceSrc, /listPartnerAffiliateIdsMissingAvatar/);
  // 在方法体内调用 query_affiliate_list 与 upsert（用宽松顺序匹配）
  const method = syncServiceSrc.slice(
    syncServiceSrc.indexOf('async syncAffiliatePartnerAvatars('),
    syncServiceSrc.indexOf('async syncAffiliatePartnerAvatars(') + 1400,
  );
  assert.match(method, /fetchAmsQueryAffiliates/);
  assert.match(method, /upsertAffiliateProfiles/);
  assert.match(method, /flag: 'is_queried'/);
});

test('runner + 脚本：daily 步骤与独立回填脚本已就位', () => {
  assert.match(runnerSrc, /affiliate-partner-avatars/);
  assert.match(runnerSrc, /syncAffiliatePartnerAvatars/);
  assert.match(scriptSrc, /listPartnerAffiliateIdsMissingAvatar/);
  assert.match(scriptSrc, /fetchAmsQueryAffiliates/);
  assert.match(scriptSrc, /--run/);
});

test('前端：达人明细用 avatarHtml 显示头像，达人档案删除独立头像列', () => {
  // 达人明细（partnerColumns）仍在达人列用 avatarHtml
  const partnerSeg = uiSrc.slice(uiSrc.indexOf('const partnerColumns'), uiSrc.indexOf('const contentColumns'));
  assert.match(partnerSeg, /avatarHtml\(row\)/);
  // 档案列定义里不再有「label: '头像'」的独立列
  const profileSeg = uiSrc.slice(uiSrc.indexOf('const profileColumns'), uiSrc.indexOf('const optimizationSuggestionColumns'));
  assert.doesNotMatch(profileSeg, /label: '头像'/);
  assert.doesNotMatch(profileSeg, /查看头像/);
  // 但达人名列仍用 avatarHtml 显示头像
  assert.match(profileSeg, /avatarHtml\(row\)/);
});
