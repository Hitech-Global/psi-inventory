'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ShopeeShopProfileRepository } = require('../src/shop-profile-repository');
const { normalizeShopProfile, runShopSyncCycle } = require('../src/shop-sync-runner');

function fixtureRuntime({ videoUserId = 987654321, livestreamUserId = 987654321, includeVideoClient = true } = {}) {
  const videoTokenCalls = [];
  const videoRequestPaths = [];
  const tokenStateLookups = [];
  const videoClient = {
    async getAccessToken(shopId) {
      videoTokenCalls.push(String(shopId));
      return 'video-token';
    },
    client: {
      async userRequest({ path }) {
        videoRequestPaths.push(path);
        return { response: {} };
      },
    },
  };
  const adsClient = {
    async getAccessToken() { return 'ads-token'; },
    client: {
      async shopRequest() { return { response: {} }; },
    },
  };
  const runtime = {
    tokenRepository: {
      async state({ appRole, shopId }) {
        tokenStateLookups.push({ appRole, shopId: String(shopId) });
        // 视频/直播令牌按主播 user_id 存，不是店铺 shop_id
        if (appRole === 'VIDEO' || appRole === 'ONLINE') {
          const owner = String(videoUserId || livestreamUserId || '');
          return owner && String(shopId) === owner ? { state: 'valid' } : { state: 'none' };
        }
        return { state: 'valid' };
      },
    },
    roleClients: {
      ADS: adsClient,
      ...(includeVideoClient ? { VIDEO: videoClient, ONLINE: videoClient } : {}),
    },
    queryRepository: {
      async listKnownGmsCampaignIds() { return []; },
      async listLatestMembershipItemIds() { return []; },
    },
    rawRepository: {
      async loadMembershipItemIds() { return []; },
      async insertRawSnapshot() {},
      async saveCampaignSettingsSnapshot() {},
      async markSyncSuccess() {},
      async markSyncFailure() {},
      async upsertCampaign() {},
    },
    campaignRepository: { async saveCampaignSettingsSnapshot() {} },
  };
  const shop = normalizeShopProfile({
    shopId: 123456,
    displayName: 'Fixture Shop',
    countryCode: 'ID',
    timezone: 'Asia/Jakarta',
    videoUserId,
    livestreamUserId,
  });
  return { runtime, shop, videoTokenCalls, videoRequestPaths, tokenStateLookups };
}

test('ShopeeShopProfileRepository.list 查出并映射主播 user_id', async () => {
  let sql = '';
  const pool = {
    async query(query) {
      sql = String(query);
      return {
        rows: [{
          shop_id: 123456,
          display_name: 'Fixture Shop',
          country_code: 'ID',
          video_user_id: 987654321,
          livestream_user_id: 987654322,
          active: true,
          gms_campaign_seed_ids: [],
          oauth_authorized: true,
          erp_authorized: true,
        }],
      };
    },
  };
  const list = await new ShopeeShopProfileRepository({ pool }).list({ activeOnly: true });
  assert.ok(sql.includes('p.video_user_id') && sql.includes('p.livestream_user_id'),
    '店铺列表查询必须查出主播 user_id，否则每日视频同步条件永远为假');
  assert.equal(list[0].videoUserId, 987654321);
  assert.equal(list[0].livestreamUserId, 987654322);
});

test('normalizeShopProfile 兼容 snake_case 主播字段', () => {
  const normalized = normalizeShopProfile({
    shopId: '123',
    timezone: 'Asia/Jakarta',
    video_user_id: '111',
    livestream_user_id: '222',
  });
  assert.equal(normalized.videoUserId, '111');
  assert.equal(normalized.livestreamUserId, '222');
});

test('daily 每日同步调用视频接口并按主播 user_id 自动续期', async () => {
  const savedEnv = process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE;
  delete process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE;
  try {
    const fx = fixtureRuntime();
    const summary = await runShopSyncCycle({
      runtime: fx.runtime,
      shop: fx.shop,
      mode: 'daily',
      now: new Date('2027-01-02T07:00:00Z'),
    });
    const videosStep = summary.steps.find(step => step.name === 'videos');
    assert.ok(videosStep, 'daily 同步必须包含 videos 步骤');
    assert.equal(videosStep.ok, true, `videos 步骤失败: ${videosStep.error || ''}`);
    assert.ok(fx.tokenStateLookups.some(l => l.appRole === 'VIDEO' && l.shopId === '987654321'),
      'VIDEO 令牌存在性必须按主播 user_id 查询，而不是店铺 ID');
    assert.deepEqual(fx.videoTokenCalls, ['987654321'],
      '视频令牌必须按主播 user_id 刷新（触发 access_token 自动续期）');
    assert.ok(fx.videoRequestPaths.length > 0, 'daily 同步必须真正调用视频 API');
    assert.ok(fx.videoRequestPaths.some(p => p.includes('video')), '应包含视频端点');
  } finally {
    if (savedEnv === undefined) delete process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE;
    else process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE = savedEnv;
  }
});

test('hourly 同步不抓视频；daily 缺主播 ID 时记录可观测跳过原因', async () => {
  const savedEnv = process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE;
  delete process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE;
  try {
    const hourly = fixtureRuntime();
    const hourlySummary = await runShopSyncCycle({
      runtime: hourly.runtime,
      shop: hourly.shop,
      mode: 'hourly',
      now: new Date('2027-01-02T07:00:00Z'),
    });
    assert.equal(hourly.videoTokenCalls.length, 0, 'hourly 不应调用视频接口');
    assert.ok(!hourlySummary.steps.some(s => s.name === 'videos'), 'hourly 不应有 videos 步骤');

    const missing = fixtureRuntime({ videoUserId: null, livestreamUserId: null });
    const dailySummary = await runShopSyncCycle({
      runtime: missing.runtime,
      shop: missing.shop,
      mode: 'daily',
      now: new Date('2027-01-02T07:00:00Z'),
    });
    assert.equal(missing.videoTokenCalls.length, 0);
    assert.equal(dailySummary.steps.find(s => s.name === 'videos').skipped, 'NO_VIDEO_USER_ID');
    assert.equal(dailySummary.steps.find(s => s.name === 'livestreams').skipped, 'NO_LIVESTREAM_USER_ID');
  } finally {
    if (savedEnv === undefined) delete process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE;
    else process.env.SHOPEE_ANALYTICS_DEPLOYMENT_MODE = savedEnv;
  }
});
