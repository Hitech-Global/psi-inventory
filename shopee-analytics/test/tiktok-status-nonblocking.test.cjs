'use strict';

/**
 * 平台接入状态接口「不阻塞」回归测试（2026-12-25）
 *
 * 背景：/tiktok/marketing/status 与 /tiktok/account/status 原来同步请求
 *       TikTok 外部接口补账户名；出口网络异常 + 4 次退避重试会让冷缓存
 *       状态接口卡 10~13 秒，前端三张卡一起停在「检查中…」。
 *
 * 锁定：状态立即返回、外部补全后台异步 + 硬超时 + 不重试、失败冷却 5 分钟、
 *       前端三张卡独立渲染且首次缺名称时延时补拉一次。
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');

const { createStatusMetaCache, SUCCESS_TTL_MS, FAILURE_TTL_MS, DEFAULT_TIMEOUT_MS } = require('../src/tiktok-status-meta-cache');
const { TikTokMarketingOAuthService } = require('../src/tiktok-marketing-oauth-service');
const { TikTokAccountOAuthService } = require('../src/tiktok-account-oauth-service');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'web', 'platform-connections-ui-v1.js'), 'utf8');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

test('名称补全缓存：peek 不发请求、schedule 不阻塞、超时收敛、失败冷却 5 分钟', async () => {
  let clock = 1_000_000;
  let calls = 0;
  let behavior = () => new Promise(() => {}); // 永不返回，模拟网络挂死
  const cache = createStatusMetaCache({
    emptyValue: { name: null },
    now: () => clock,
    timeoutMs: 60,
    fetchMeta: async (id) => { calls += 1; return behavior(id); },
  });

  assert.deepEqual(cache.peek('a'), { name: null });
  assert.equal(calls, 0, 'peek 不能触发外部请求');

  const t0 = Date.now();
  cache.schedule('a');
  assert.ok(Date.now() - t0 < 50, 'schedule 必须立即返回');
  cache.schedule('a');
  await sleep(120);
  assert.equal(calls, 1, '同一键并发只跑一个在途任务');
  assert.deepEqual(cache.peek('a'), { name: null }, '超时后退回空值');
  assert.equal(FAILURE_TTL_MS, 5 * 60 * 1000, '失败冷却 5 分钟');

  // 冷却期内不再打平台
  cache.schedule('a');
  await sleep(20);
  assert.equal(calls, 1);
  clock += FAILURE_TTL_MS + 1;
  behavior = async () => ({ name: 'Redragon THShop' });
  cache.schedule('a');
  await sleep(20);
  assert.equal(calls, 2, '冷却过后可重新补全');
  assert.deepEqual(cache.peek('a'), { name: 'Redragon THShop' });
  assert.equal(SUCCESS_TTL_MS, 10 * 60 * 1000, '成功缓存 10 分钟');
  assert.equal(DEFAULT_TIMEOUT_MS, 1500, '默认硬超时 1.5 秒');
});

test('Marketing status 在外部接口挂起时仍立即返回，不影响账户数与口径字段', async () => {
  const service = new TikTokMarketingOAuthService({
    env: { TIKTOK_MARKETING_APP_ID: 'app-1' },
    stateRepository: {},
    tokenRepository: {
      async listAdvertisers() {
        return [{ advertiserId: '1001', tokenRefreshError: null }];
      },
      async load() {
        return { accessToken: 'AT', expiresAt: new Date('2099-01-01T00:00:00Z') };
      },
    },
    client: {
      async advertiserInfo() { return new Promise(() => {}); },
    },
    fetchImpl: async () => { throw new Error('unexpected fetch'); },
  });
  const t0 = Date.now();
  const status = await service.status();
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 200, `status 不应等待外部接口，实际 ${elapsed}ms`);
  assert.equal(status.configured, true);
  assert.equal(status.advertiserCount, 1);
  assert.equal(status.advertisers[0].advertiserId, '1001');
  assert.equal(status.advertisers[0].name, null);
  await sleep(30); // 让挂起的后台任务在测试结束前被超时清理
});

test('Account status 在外部接口挂起时仍立即返回，scopes 与缺口照常计算', async () => {
  const service = new TikTokAccountOAuthService({
    env: { TIKTOK_ACCOUNTS_CLIENT_ID: 'client-1' },
    stateRepository: {},
    tokenRepository: {
      async list() {
        return [{ openId: 'open-1', scopes: ['user.info.basic', 'video.list'], expiresAt: '2099-01-01' }];
      },
      async load() {
        return { accessToken: 'AT', expiresAt: new Date('2099-01-01T00:00:00Z') };
      },
    },
    client: {
      async businessGet() { return new Promise(() => {}); },
    },
    fetchImpl: async () => { throw new Error('unexpected fetch'); },
  });
  const t0 = Date.now();
  const status = await service.status();
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 200, `status 不应等待外部接口，实际 ${elapsed}ms`);
  assert.equal(status.accountCount, 1);
  assert.equal(status.accounts[0].displayName, null);
  assert.deepEqual(status.accounts[0].missingScopes, ['user.info.stats', 'user.insights', 'video.insights']);
  await sleep(30);
});

test('状态卡专用客户端不重试，避免网络错误触发 4 次指数退避', async () => {
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
  };
  const marketing = new TikTokMarketingOAuthService({
    env: { TIKTOK_MARKETING_APP_ID: 'app-1' },
    stateRepository: {},
    tokenRepository: {
      async listAdvertisers() { return [{ advertiserId: '1002' }]; },
      async load() { return { accessToken: 'AT', expiresAt: new Date('2099-01-01T00:00:00Z') }; },
    },
    fetchImpl,
  });
  const account = new TikTokAccountOAuthService({
    env: { TIKTOK_ACCOUNTS_CLIENT_ID: 'client-1' },
    stateRepository: {},
    tokenRepository: {
      async list() { return [{ openId: 'open-2', scopes: [] }]; },
      async load() { return { accessToken: 'AT', expiresAt: new Date('2099-01-01T00:00:00Z') }; },
    },
    fetchImpl,
  });
  assert.equal(marketing.statusMetaClient.retryOptions.maxAttempts, 1);
  assert.equal(account.statusMetaClient.retryOptions.maxAttempts, 1);
  await marketing.status();
  await account.status();
  await sleep(120);
  assert.equal(fetches, 2, '两个后台补全各只打一次，不重试');
});

test('前端三张卡独立渲染，名称为空时延时补拉一次', () => {
  const load = ui.match(/async function loadTiktok\(\)[\s\S]*?\n  \}/);
  assert.ok(load, '找不到 loadTiktok');
  const body = load[0];
  assert.match(body, /const shopTask = \(async \(\) =>/, '店铺卡独立取数');
  assert.match(body, /const marketingTask = Promise\.all/, '广告卡独立取数');
  assert.match(body, /const accountTask = Promise\.all/, '账号卡独立取数');
  assert.match(body, /renderBusinessStatus\(status, config, 'platformMarketingState'/, '广告卡在自身任务内渲染');
  assert.match(body, /renderBusinessStatus\(status, config, 'platformAccountState'/, '账号卡在自身任务内渲染');
  assert.match(body, /tiktokMetaFollowupDone/, '补拉只做一次，避免循环刷新');
  assert.match(body, /setTimeout\(\(\) => \{ loadTiktok\(\)\.catch/, '缺名称时延时补拉');
});

test('广告户名称优先取本地落库元数据，首屏即可显示且不打外部接口', async () => {
  let fetches = 0;
  const service = new TikTokMarketingOAuthService({
    env: { TIKTOK_MARKETING_APP_ID: 'app-1' },
    stateRepository: {},
    tokenRepository: {
      async listAdvertisers() {
        return [{ advertiserId: '7622924285014917140' }, { advertiserId: '7712770461486022662' }];
      },
      async load() { return { accessToken: 'AT', expiresAt: new Date('2099-01-01T00:00:00Z') }; },
    },
    advertiserMetaRepository: {
      async listAdvertisers({ advertiserIds }) {
        assert.deepEqual(advertiserIds, ['7622924285014917140', '7712770461486022662']);
        return [
          { advertiserId: '7622924285014917140', name: 'Redragon THShop', country: 'TH' },
          { advertiserId: '7712770461486022662', name: 'th 本土', country: 'TH' },
        ];
      },
    },
    fetchImpl: async () => { fetches += 1; throw new Error('ECONNRESET'); },
  });
  const t0 = Date.now();
  const status = await service.status();
  assert.ok(Date.now() - t0 < 200, '状态接口不等待任何外部请求');
  const byId = Object.fromEntries(status.advertisers.map(a => [a.advertiserId, a]));
  assert.equal(byId['7622924285014917140'].name, 'Redragon THShop');
  assert.equal(byId['7622924285014917140'].country, 'TH');
  assert.equal(byId['7712770461486022662'].name, 'th 本土');
  await sleep(80);
  assert.equal(fetches, 0, '本地已有名称时不再请求 business-api.tiktok.com');
});

test('官方接口刚补到的最新名称覆盖本地库，库异常时也能降级不阻塞', async () => {
  const service = new TikTokMarketingOAuthService({
    env: { TIKTOK_MARKETING_APP_ID: 'app-1' },
    stateRepository: {},
    tokenRepository: {
      async listAdvertisers() { return [{ advertiserId: '1003' }]; },
      async load() { return { accessToken: 'AT', expiresAt: new Date('2099-01-01T00:00:00Z') }; },
    },
    client: {
      async advertiserInfo() { return { list: [{ advertiser_id: '1003', name: '新名称', country: 'TH' }] }; },
    },
    advertiserMetaRepository: {
      async listAdvertisers() { return [{ advertiserId: '1003', name: '旧名称', country: 'TH' }]; },
    },
    fetchImpl: async () => { throw new Error('unexpected fetch'); },
  });
  assert.equal((await service.status()).advertisers[0].name, '旧名称');
  const fresh = await service._advertiserMeta('1003');
  assert.equal(fresh.name, '新名称');
  assert.equal((await service.status()).advertisers[0].name, '新名称');

  const broken = new TikTokMarketingOAuthService({
    env: { TIKTOK_MARKETING_APP_ID: 'app-1' },
    stateRepository: {},
    tokenRepository: {
      async listAdvertisers() { return [{ advertiserId: '1004' }]; },
      async load() { throw new Error('no credential'); },
    },
    advertiserMetaRepository: {
      async listAdvertisers() { throw new Error('relation does not exist'); },
    },
    fetchImpl: async () => { throw new Error('ECONNRESET'); },
  });
  const degraded = await broken.status();
  assert.equal(degraded.advertisers[0].name, null);
  assert.equal(degraded.advertiserCount, 1);
});
