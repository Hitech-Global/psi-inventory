'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildShopContentTokenStatus,
  readShopContentTokenStatus,
} = require('../src/shop-content-token-status');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const NOW = new Date('2027-01-02T06:46:00Z');

const profiles = [
  { shopId: 102291996, displayName: 'ID Shop', video_user_id: '102293475', livestream_user_id: '102293475' },
  { shopId: 1770037299, displayName: 'MY Shop', video_user_id: '5964511093', livestream_user_id: '5964511093' },
];

test('Shopee 内容营销：VIDEO/ONLINE access_token 过期时给出可见告警并解释 4h / 365d 口径', () => {
  const tokens = [
    { appRole: 'VIDEO', shopId: '102293475', expiresAt: '2026-12-28T14:22:09Z', lastRefreshAt: '2026-12-28T10:22:09Z', refreshError: null },
    { appRole: 'VIDEO', shopId: '5964511093', expiresAt: '2026-12-28T14:29:27Z', lastRefreshAt: '2026-12-28T10:29:27Z', refreshError: null },
    { appRole: 'ONLINE', shopId: '102293475', expiresAt: '2026-12-28T14:30:42Z', lastRefreshAt: '2026-12-28T10:30:42Z', refreshError: null },
    { appRole: 'ONLINE', shopId: '5964511093', expiresAt: '2026-12-28T14:30:43Z', lastRefreshAt: '2026-12-28T10:30:43Z', refreshError: null },
  ];
  const status = buildShopContentTokenStatus({ profiles, tokens, now: NOW });
  assert.equal(status.roles.VIDEO.expiredCount, 2);
  assert.equal(status.roles.ONLINE.expiredCount, 2);
  assert.equal(status.warnings.length, 2);
  assert.ok(status.warnings.some(line => line.includes('Video 应用') && line.includes('4 小时')
    && line.includes('365 天是 refresh_token 的授权期') && line.includes('2026-12-28 10:29 UTC')),
  '应给出 4 小时 / 365 天口径与最后续期时间');
  assert.ok(status.warnings.some(line => line.includes('Livestream 应用') && line.includes('连接直播')));
});

test('Shopee 内容营销：token 有效时不告警；有连接但缺 token 行时如实告警', () => {
  const fresh = buildShopContentTokenStatus({
    profiles,
    tokens: [
      { appRole: 'VIDEO', shopId: '102293475', expiresAt: '2027-01-02T10:22:09Z', lastRefreshAt: '2027-01-02T06:22:09Z', refreshError: null },
      { appRole: 'VIDEO', shopId: '5964511093', expiresAt: '2027-01-02T10:29:27Z', lastRefreshAt: '2027-01-02T06:29:27Z', refreshError: null },
      { appRole: 'ONLINE', shopId: '102293475', expiresAt: '2027-01-02T10:30:42Z', lastRefreshAt: '2027-01-02T06:30:42Z', refreshError: null },
      { appRole: 'ONLINE', shopId: '5964511093', expiresAt: '2027-01-02T10:30:43Z', lastRefreshAt: '2027-01-02T06:30:43Z', refreshError: null },
    ],
    now: NOW,
  });
  assert.equal(fresh.roles.VIDEO.expiredCount, 0);
  assert.equal(fresh.warnings.length, 0, '有效令牌不应产生告警');

  const missing = buildShopContentTokenStatus({ profiles, tokens: [], now: NOW });
  assert.equal(missing.roles.VIDEO.missingCount, 2);
  assert.equal(missing.roles.ONLINE.missingCount, 2);
  assert.equal(missing.warnings.length, 2);
  assert.ok(missing.warnings[0].includes('找不到令牌记录'));
});

test('Shopee 内容营销：刷新报错进入告警，且只读查询命中 shopee_app_tokens', async () => {
  const seen = [];
  const pool = {
    async query(sql, params) {
      seen.push({ sql, params });
      return { rows: [
        { appRole: 'VIDEO', shopId: '102293475', expiresAt: '2026-12-28T14:22:09Z', lastRefreshAt: '2026-12-28T10:22:09Z', refreshError: 'SHOPEE_TOKEN_REFRESH_FAILED: Partner and shop has no linked.' },
      ] };
    },
  };
  const status = await readShopContentTokenStatus(pool, { profiles, now: NOW });
  assert.ok(seen[0].sql.includes('FROM shopee_app_tokens') && seen[0].sql.includes("('VIDEO', 'ONLINE')"));
  assert.equal(status.roles.VIDEO.refreshErrors.length, 1);
  assert.ok(status.warnings.some(line => line.includes('Partner and shop has no linked')));
});

test('Shopee 内容营销：后端与前端已接通 tokenWarnings 与脚本版本号', () => {
  const router = read('src/http-router.js');
  const ui = read('web/shop-content-ui-v1.js');
  const html = read('web/index.html');
  assert.ok(router.includes("require('./shop-content-token-status')"), '路由未引入 token 状态模块');
  assert.ok(router.includes('readShopContentTokenStatus(db'), '路由未读取 VIDEO/ONLINE 令牌状态');
  assert.ok(router.includes("['tokenStatus', 'tokenWarnings']"), 'includedFields 未声明新鲜度字段');
  assert.ok(ui.includes('data.tokenWarnings'), '前端未渲染授权过期提示');
  assert.ok(html.includes('shop-content-ui-v1.js?v=20270102-video-token-warning'), '前端脚本版本号未更新');
});
