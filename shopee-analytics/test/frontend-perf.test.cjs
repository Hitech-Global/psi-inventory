'use strict';

/**
 * 前端响应速度优化契约测试：
 *   1. 导航链路并行化 + 视图短时缓存 + 悬停预取 + 词典 8 路并发；
 *   2. 沙箱真实执行请求去重 / TTL / 非缓存接口排除 / 视图缓存失效。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'web/i18n-v1.js'), 'utf8');

test('导航加载并行化、视图缓存与脚本预取已接线', () => {
  assert.match(app, /async function jsonCached\(url, options = \{\}\)/, '缺少请求缓存层');
  assert.match(app, /const inflightJsonRequests = new Map\(\)/, '缺少在途请求去重');
  assert.match(app, /const VIEW_CACHE_TTL_MS = 45000/, '缺少视图短时缓存');
  assert.match(app, /function viewCacheHitOrClear\(allowCache\)/, '缺少导航缓存命中判断');
  assert.match(app, /loadCurrentView\(\{ allowCache: true \}\)/, '切页应允许命中视图缓存');
  assert.match(app, /viewCacheRemember\(cacheKey, true\)/, '加载成功后应记录视图缓存');
  assert.match(app, /viewCacheRemember\(cacheKey, false\)/, '加载失败后应失效视图缓存');
  assert.match(app, /const modulesReady = ensureViewModules\(state\.view\);/, '模块脚本应与数据请求并行发起');
  assert.match(app, /await Promise\.all\(\[loadTikTokData\(\), loadTikTokAds\(\), dashPromise\]\)/, 'TikTok 三路应并行');
  assert.match(app, /await Promise\.all\(\[\s*window\.loadCampaigns\?\.\(\),/, '广告两路应并行');
  assert.match(app, /const laneCount = Math\.min\(4, Math\.max\(1, shops\.length\)\)/, '逐店请求应 4 路并发');
  assert.match(app, /button\.addEventListener\('mouseenter', prefetch/, '侧边栏应悬停预取模块');
  assert.match(i18n, /Math\.min\(8, Math\.max\(0, first\.total - 1\)\)/, '大词典分片应 8 路并发');
});

test('请求去重、TTL 与视图缓存失效在沙箱中真实生效', async () => {
  const start = app.indexOf('const JSON_CACHE_TTL_MS = 20000;');
  const end = app.indexOf('function isTransientGatewayError');
  assert.ok(start > 0 && end > start, '找不到缓存层代码段');
  const snippet = app.slice(start, end);

  const filters = { startDate: '2026-12-01', endDate: '2027-01-02' };
  const state = { view: 'orders', shopId: '100', adsType: 'manual' };
  let calls = 0;
  const ctx = {
    state,
    $: (sel) => ({ value: filters[sel.slice(1)] || '' }),
    Date,
    structuredClone,
    Map,
    json: async (url) => { calls += 1; return { url, rows: [calls] }; },
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(snippet + '\nthis.api = { jsonCached, jsonResultCache, viewCacheKey, viewCacheValid, viewCacheRemember, viewCacheHitOrClear };', ctx);
  const api = ctx.api;

  const url = '/api/shopee-analytics/orders/summary?a=1';
  const [a, b, c] = await Promise.all([api.jsonCached(url), api.jsonCached(url), api.jsonCached(url)]);
  assert.equal(calls, 1, '同一 URL 的并发请求应合并为一次');
  assert.equal(a.rows[0], 1);
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  assert.notEqual(a, b, '返回副本，避免调用方修改共享缓存对象');

  const d = await api.jsonCached(url);
  assert.equal(calls, 1, 'TTL 内应复用缓存');
  assert.equal(d.rows[0], 1);

  await api.jsonCached(url, { cache: false });
  assert.equal(calls, 2, 'cache:false 应直达后端');

  await api.jsonCached('/api/shopee-analytics/data/sync-jobs/123');
  assert.equal(calls, 3, '同步任务轮询接口不得缓存');

  const key = api.viewCacheKey(state.view);
  api.viewCacheRemember(key, true);
  assert.equal(api.viewCacheValid(state.view), true);
  assert.equal(api.viewCacheHitOrClear(true), true, '导航命中视图缓存应跳过取数');
  assert.equal(api.viewCacheHitOrClear(false), false, '刷新是非导航调用，应强制重取');
  assert.equal(api.jsonResultCache.size, 0, '刷新前应清空 URL 结果缓存');
  assert.equal(api.viewCacheValid(state.view), true, '视图缓存本身不因刷新而失效');
  filters.startDate = '2026-12-20';
  assert.equal(api.viewCacheValid(state.view), false, '筛选变化后视图缓存应失效');
});
