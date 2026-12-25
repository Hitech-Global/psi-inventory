'use strict';

/**
 * 能力边界与 API 权限管理页：四个分区 + 真实数据渲染。
 *
 * 用最小 DOM 与真实形状的 API 响应跑一遍模块，验证：
 *   1) 摘要卡数字由真实令牌状态算出；
 *   2) 店铺能力矩阵按四态徽章呈现，异常店突出缺少的能力项；
 *   3) 「查看详情」与「重新授权」复用授权台入口；
 *   4) API 包与风险来自权威目录，高风险前置。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'web/capability-auth-ui-v1.js'), 'utf8');
const { buildCapabilityPackages, buildCapabilityRisks } = require(path.join(root, 'src/capability-packages.js'));

const ROLES = ['ERP', 'BRAND_PORTAL', 'MARKETING', 'STORE_OPS_BRAIN', 'VIDEO', 'ONLINE', 'ORDER_ANALYSIS', 'PRODUCT', 'ADS'];

function fixture(statusByShop) {
  const shops = [
    { shopId: 1101364305, countryCode: 'ID', countryName: '印度尼西亚', brandCode: 'REDRAGON', brandName: 'REDRAGON', displayName: 'Redragon Indonesia Official', operatorLabel: 'Redragon Indonesia Official', timezone: 'Asia/Jakarta', timezoneSource: 'country_code', currency: 'IDR' },
    { shopId: 1760289140, countryCode: 'MY', countryName: '马来西亚', brandCode: 'REDRAGON', brandName: 'REDRAGON', displayName: 'Redragon Malaysia Local', operatorLabel: 'Redragon Malaysia Local', timezone: 'Asia/Kuala_Lumpur', timezoneSource: 'country_code', currency: 'MYR' },
  ];
  const statuses = [];
  const connectionShops = [];
  for (const shop of shops) {
    const present = statusByShop[shop.shopId] || [];
    for (const role of ROLES) {
      if (role === 'ERP' || role === 'BRAND_PORTAL') continue;
      statuses.push({ shopId: shop.shopId, role, tokenPresent: present.includes(role), credentialConfigured: true });
    }
    connectionShops.push({
      shopId: shop.shopId,
      erp: { tokenPresent: present.includes('ERP'), credentialConfigured: true },
      brandPortal: { tokenPresent: present.includes('BRAND_PORTAL'), credentialConfigured: true },
      applicationAvailability: { ERP: 'usable', BRAND_PORTAL: 'usable', MARKETING: 'usable', STORE_OPS_BRAIN: 'usable', VIDEO: 'usable', ONLINE: 'usable', ORDER_ANALYSIS: 'usable', PRODUCT: 'usable', ADS: 'usable' },
      applicationUnavailable: {},
      applicationNames: {},
    });
  }
  const connections = { shops: connectionShops };
  return {
    '/api/shopee-analytics/capability-packages': { packages: buildCapabilityPackages(), risks: buildCapabilityRisks(), categoryScopes: [] },
    '/api/shopee-analytics/shops?include_inactive=1': { shops },
    '/api/shopee-analytics/app/status-all': { apps: statuses },
    '/api/shopee-analytics/shop-connections': connections,
  };
}

function createModule(data, buttons = []) {
  const host = {
    innerHTML: '',
    querySelectorAll: selector => (selector === '[data-capauth-tab]' ? buttons : []),
    querySelector: () => null,
  };
  const sandbox = {
    window: {},
    document: { getElementById: id => (id === 'shopeeCapabilityGuide' ? host : null) },
    fetch: async url => {
      const payload = data[url];
      if (!payload) throw new Error(`unexpected request ${url}`);
      return { ok: true, json: async () => payload };
    },
    console,
  };
  vm.runInNewContext(source, sandbox);
  return { api: sandbox.window.ShopeeCapabilityAuth, host };
}

test('capability catalog derives all permission pools from real endpoints', () => {
  const packages = buildCapabilityPackages();
  const backend = require(path.join(root, 'src/backend-applications.js'));
  const pools = new Set(Object.values(backend.CAPABILITY_ENDPOINTS).map(entry => entry.permissionPool).filter(Boolean));
  assert.deepStrictEqual(new Set(packages.map(pkg => pkg.name)), pools);
  assert(packages.some(pkg => pkg.name === 'BRAND_PORTAL' && pkg.risk === 'high'));
  assert(packages.some(pkg => pkg.name === 'BUSINESS_INSIGHTS' && pkg.unavailable));
  assert(buildCapabilityRisks().some(risk => risk.category === 'platform_unavailable'));
  assert(buildCapabilityRisks().some(risk => risk.category === 'sync_caliber_mismatch'));
});

test('four tabs and PRD sections are present', async () => {
  const { api, host } = createModule(fixture({ 1101364305: ROLES, 1760289140: ['ERP'] }));
  await api.load();
  assert.deepStrictEqual(Array.from(api.TABS, tab => tab.label), ['平台能力总览', '店铺能力适配', 'API包权限', '风险与限制']);
  assert.match(host.innerHTML, /完整接入/);
  assert.match(host.innerHTML, /能力缺口/);
  assert.match(host.innerHTML, /高风险/);
  assert.match(host.innerHTML, /商品管理/);
  assert.match(host.innerHTML, /订单管理/);
  assert.match(host.innerHTML, /财务数据/);
  assert.match(host.innerHTML, /营销能力/);
  assert.match(host.innerHTML, /直播能力/);
  assert.match(host.innerHTML, /data-auth-manage="1101364305"/);
  assert.match(host.innerHTML, /data-auth-badge="BRAND_PORTAL" data-shop-id="1760289140"/);
  assert.match(host.innerHTML, /缺少：Shopee Brand Portal/);
});

test('summary numbers reflect real authorization state, not hardcoded values', async () => {
  const data = fixture({ 1101364305: ROLES, 1760289140: ['ERP'] });
  const { api } = createModule(data);
  await api.load();
  const model = api.buildModel();
  assert.equal(model.totalShops, 2);
  assert.equal(model.complete, 1);
  assert.equal(model.withGap, 1);
  const brandPortal = model.packages.find(pkg => pkg.name === 'BRAND_PORTAL');
  assert.equal(brandPortal.authorizedShops, 1);
  assert.equal(brandPortal.status, 'partial');
  assert.equal(brandPortal.risk, 'high');
});

test('ERP and Brand Portal read from shop-connections like the auth console does', async () => {
  const { api } = createModule(fixture({ 1101364305: ROLES, 1760289140: ['ERP'] }));
  await api.load();
  const model = api.buildModel();
  assert.equal(model.shops[0].apps.ERP.tone, 'ready');
  assert.equal(model.shops[0].apps.BRAND_PORTAL.tone, 'ready');
  assert.equal(model.shops[1].apps.ERP.tone, 'ready');
  assert.equal(model.shops[1].apps.BRAND_PORTAL.tone, 'pending');
});

test('every tab renders without throwing', async () => {
  const data = fixture({ 1101364305: ['ERP', 'ADS'], 1760289140: [] });
  const buttons = ['overview', 'shops', 'packages', 'risks'].map(key => ({
    dataset: { capauthTab: key },
    addEventListener(_type, handler) { this.click = handler; },
  }));
  const { api, host } = createModule(data, buttons);
  await api.load();
  for (const button of buttons) {
    assert.equal(typeof button.click, 'function', 'tab click handler must be bound');
    button.click();
  }
  assert.match(host.innerHTML, /capauth-howto/);
  assert.match(host.innerHTML, /平台能力取不到/);
  assert.match(host.innerHTML, /店铺未授权/);
  assert.match(host.innerHTML, /数据同步口径不一致/);
});
