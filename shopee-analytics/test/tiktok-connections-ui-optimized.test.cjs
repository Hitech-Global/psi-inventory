'use strict';

/**
 * 平台接入页 TikTok 状态卡片与表格优化（2026-12-23）的契约与行为测试。
 *
 * 覆盖三层：
 *   1. 后端 /tiktok/account/status 补展示名、归一化 scopes、算好缺口；
 *   2. 前端四语言文案齐全、卡片与表格渲染出新信息；
 *   3. 不改坏既有口径：缺权限只提示、不外推；刷新失败要显示需重新授权。
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');

const { TikTokAccountOAuthService, ACCOUNT_INSIGHT_SCOPES } = require('../src/tiktok-account-oauth-service');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'web', 'platform-connections-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web', 'styles.css'), 'utf8');

function makeService({ accounts, businessGet, load } = {}) {
  const calls = [];
  const service = new TikTokAccountOAuthService({
    env: { TIKTOK_ACCOUNTS_CLIENT_ID: 'client-1' },
    stateRepository: {},
    tokenRepository: {
      async list() { return accounts; },
      async load({ openId }) {
        if (load) return load(openId);
        return { clientId: 'client-1', openId, accessToken: 'AT', expiresAt: new Date('2099-01-01T00:00:00Z') };
      },
    },
    client: {
      async businessGet(args) {
        calls.push(args);
        if (businessGet) return businessGet(args);
        return { display_name: 'Redragon Malaysia OS' };
      },
    },
    fetchImpl: async () => { throw new Error('unexpected fetch'); },
  });
  return { service, calls };
}

test('账号状态立即返回，展示名后台异步补全并缓存', async () => {
  const { service, calls } = makeService({
    accounts: [{
      openId: 'open-1', scopes: ['user.info.basic', 'video.list'],
      expiresAt: '2099-01-01', refreshExpiresAt: '2100-01-01',
      lastRefreshAt: null, refreshError: null, updatedAt: '2026-12-18',
    }],
  });
  const status = await service.status();
  assert.equal(status.configured, true);
  assert.equal(status.accountCount, 1);
  const account = status.accounts[0];
  assert.equal(account.displayName, null, '冷缓存不能同步等外部接口');
  assert.deepEqual(account.scopes, ['user.info.basic', 'video.list']);
  assert.deepEqual(account.missingScopes, ['user.info.stats', 'user.insights', 'video.insights']);
  assert.equal(calls.length, 0, 'status 返回前不应打平台接口');

  // 等后台补全完成后再读，展示名从缓存出来
  const deadline = Date.now() + 2000;
  while (calls.length === 0 && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
  await new Promise(r => setTimeout(r, 20));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].fields, ['display_name']);
  assert.equal(calls[0].businessId, 'open-1');
  const enriched = await service.status();
  assert.equal(enriched.accounts[0].displayName, 'Redragon Malaysia OS');

  // 再次读取走缓存，不再打平台接口
  await service.status();
  assert.equal(calls.length, 1, '展示名应命中缓存');
});

test('scope 齐了就不报缺口', async () => {
  const { service } = makeService({
    accounts: [{
      openId: 'open-2',
      scopes: ['user.info.basic', 'user.info.profile', 'user.info.stats', 'user.insights', 'video.list', 'video.insights'],
      expiresAt: '2099-01-01',
    }],
  });
  const status = await service.status();
  assert.deepEqual(status.accounts[0].missingScopes, []);
  assert.equal(ACCOUNT_INSIGHT_SCOPES.length, 3);
});

test('取展示名失败不拖垮状态接口，缺口照样标出', async () => {
  const { service } = makeService({
    accounts: [{ openId: 'open-3', scopes: 'user.info.basic,video.list', refreshError: 'token invalid' }],
    businessGet: async () => { throw new Error('40130 scope required'); },
  });
  const status = await service.status();
  assert.equal(status.accountCount, 1);
  assert.equal(status.accounts[0].displayName, null, '取不到名称退回 null，不能编');
  assert.deepEqual(status.accounts[0].scopes, ['user.info.basic', 'video.list']);
  assert.deepEqual(status.accounts[0].missingScopes, ['user.info.stats', 'user.insights', 'video.insights']);
  assert.equal(status.accounts[0].refreshError, 'token invalid');
  await new Promise(r => setTimeout(r, 30));
});

test('新文案在五种语言里都定义了', () => {
  for (const key of [
    'marketingConnected', 'accountConnected', 'needsReauth', 'accessIncomplete', 'reauth',
    'tiktokConnectShop', 'accountLabel', 'openIdLabel', 'scopesLabel', 'authorizedAt',
    'lastRefreshLabel', 'refreshTokenExpiresLabel', 'tokenLongLived', 'accessTokenLabel',
    'tokenAutoRenew', 'updatedAtLabel', 'scopeGapTitle', 'scopeGapBody', 'scopeGapNone',
    'copyId', 'copiedId', 'noAdvertisers', 'noAccounts',
    'overviewShops', 'overviewAdvertisers', 'overviewAccounts',
  ]) {
    const occurrences = ui.split(new RegExp(`^\\s*${key}:`, 'm')).length - 1;
    assert.equal(occurrences, 5, `${key} 必须在 zh / en / pt / es / ja 各定义一次（实际 ${occurrences}）`);
  }
});

test('账号卡片显示昵称、open_id、刷新令牌到期与 scope 缺口', () => {
  const fn = ui.match(/function accountAccountHtml\([\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 accountAccountHtml');
  assert.match(fn[0], /account\.displayName/, '要显示账号昵称');
  assert.match(fn[0], /account\.openId/, '要显示 open_id');
  assert.match(fn[0], /t\('refreshTokenExpiresLabel'\)/, '要显示刷新令牌到期');
  assert.match(fn[0], /t\('scopesLabel'\)/, '要列出授权范围');
  assert.match(fn[0], /account\.missingScopes/, '要标出缺失 scope');
  assert.match(fn[0], /biz-scope is-missing/, '缺失权限要有醒目标记');
  assert.match(fn[0], /data-copy-value|copyButtonHtml\(account\.openId\)/, 'open_id 要能复制');
});

test('营销卡片显示店铺名称与令牌状态，刷新失败要说需重新授权', () => {
  const fn = ui.match(/function marketingAccountHtml\([\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 marketingAccountHtml');
  assert.match(fn[0], /t\('advertiserStores'\)/, '保留店铺名称行');
  assert.match(fn[0], /t\('tokenLongLived'\)/, '长期令牌不能编一个过期日');
  assert.match(fn[0], /advertiser\.refreshError/, '刷新失败要显示');

  const render = ui.match(/function renderBusinessStatus\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderBusinessStatus');
  assert.match(render[0], /item\.refreshError/, '状态徽标要看刷新错误');
  assert.match(render[0], /t\('needsReauth'\)/, '刷新失败显示需重新授权');
  assert.match(render[0], /item\.missingScopes/, '账号线要读后端算好的缺口');
  assert.match(render[0], /t\('accountConnected'/, '状态徽标带数量');
  assert.match(render[0], /t\('marketingConnected'/, '广告线状态徽标带数量');
  assert.match(render[0], /needs-reauth/, '有缺口/失败时高亮重新授权按钮');
  assert.match(render[0], /is-reauth/, '正常连接时主按钮降为次要样式');
});

test('账号卡片展示权限缺口告警并能就地重新授权', () => {
  const fn = ui.match(/function businessDetailHtml\([\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 businessDetailHtml');
  assert.match(fn[0], /t\('scopeGapTitle'\)/, '缺口告警要有标题');
  assert.match(fn[0], /t\('scopeGapBody'/, '缺口告警要列出已授权与缺失的 scope');
  assert.match(fn[0], /data-business-reauth="account"/, '告警里要能直接重新授权');
  assert.match(ui, /closest\('\[data-business-reauth\]'\)/, '重新授权按钮要有事件处理');
  assert.match(fn[0], /t\('noAdvertisers'\)|t\('noAccounts'\)/, '没有授权时要说清楚下一步');
});

test('总览条与复制按钮接上了', () => {
  assert.equal(ui.split('id="platformTiktokOverview"').length - 1, 1, '总览条 DOM id 必须唯一');
  const load = ui.match(/async function loadTiktok\(\)[\s\S]*?\n  \}/);
  assert.ok(load, '找不到 loadTiktok');
  assert.match(load[0], /t\('overviewShops'/, '总览要有店铺数');
  assert.match(load[0], /t\('overviewAdvertisers'/, '总览要有广告账户数');
  assert.match(load[0], /t\('overviewAccounts'/, '总览要有自有账号数');
  // 卡片仍只说整体：区域组/卖家类型/cipher 绑定不能回到卡片上。
  assert.doesNotMatch(load[0], /\[t\('region'\)/, '区域组是店铺级属性');
  assert.doesNotMatch(load[0], /\[t\('sellerType'\)/, '卖家类型是店铺级属性');
  assert.doesNotMatch(load[0], /\[t\('cipher'\)/, 'cipher 是店铺级属性');
  // 复制与历史回调
  assert.match(ui, /navigator\.clipboard\.writeText/, '复制按钮要用剪贴板');
  assert.match(ui, /t\('copiedId'\)/, '复制成功要有反馈');
  assert.match(ui, /t\('tiktokConnectShop'\)/, '店铺主按钮文案要区分三条线');
  // 样式：紧凑卡片与总览条
  assert.match(css, /\.platform-overview\{/, '总览条样式缺失');
  assert.match(css, /\.biz-account\{/, '业务账户卡片样式缺失');
  assert.match(css, /\.biz-warn\.is-warn\{/, '权限告警样式缺失');
  assert.match(css, /\.platform-actions button\.primary\.needs-reauth\{/, '重新授权高亮样式缺失');
});
