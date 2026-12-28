'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  ACCOUNT_BUSINESS_FIELDS,
  ACCOUNT_VIDEO_FIELDS,
  ACCOUNT_SCOPE_DEFS,
  ACCOUNT_COMMENT_ENDPOINTS,
  grantedFields,
  describeAccountScopes,
} = require('../src/tiktok-account-catalog');
const { TikTokAccountClient } = require('../src/tiktok-account-client');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('Accounts 目录覆盖官方 40 个账号字段与 34 个作品字段，且每个字段都有已声明的 scope', () => {
  assert.equal(ACCOUNT_BUSINESS_FIELDS.length, 40, '账号字段应为 40 个（以平台 allowed values 为准）');
  assert.equal(ACCOUNT_VIDEO_FIELDS.length, 34, '作品字段应为 34 个');
  assert.equal(new Set(ACCOUNT_BUSINESS_FIELDS.map(f => f.key)).size, 40, '账号字段不应重复');
  assert.equal(new Set(ACCOUNT_VIDEO_FIELDS.map(f => f.key)).size, 34, '作品字段不应重复');
  const scopeKeys = new Set(ACCOUNT_SCOPE_DEFS.map(item => item.key));
  for (const field of [...ACCOUNT_BUSINESS_FIELDS, ...ACCOUNT_VIDEO_FIELDS]) {
    assert.ok(scopeKeys.has(field.scope), `${field.key} 的 scope ${field.scope} 未在目录中声明`);
    assert.ok(field.label, `${field.key} 缺少中文标签`);
  }
  assert.ok(ACCOUNT_COMMENT_ENDPOINTS.some(ep => ep.path === '/business/comment/list/'));
  assert.ok(ACCOUNT_COMMENT_ENDPOINTS.some(ep => ep.path === '/business/comment/reply/list/'));
});

test('按 token scope 裁剪字段：只请求已授权字段，未授权字段单独列出', () => {
  const scopes = ['user.info.basic', 'video.list'];
  const grantedBiz = grantedFields(ACCOUNT_BUSINESS_FIELDS, scopes);
  assert.deepEqual(grantedBiz.sort(), ['display_name', 'has_advanced_access', 'profile_image'].sort());
  const desc = describeAccountScopes(scopes);
  assert.equal(desc.commentScopeGranted, false);
  assert.deepEqual(desc.grantedScopes, ['user.info.basic', 'video.list']);
  assert.ok(desc.missingBusinessFields.includes('followers_count'));
  assert.ok(desc.missingVideoFields.includes('reach'));
  assert.equal(desc.grantedBusinessFields.length + desc.missingBusinessFields.length, 40);
  assert.equal(desc.grantedVideoFields.length + desc.missingVideoFields.length, 34);
  assert.deepEqual(desc.grantedVideoFields.sort(), [
    'caption', 'comments', 'create_time', 'embed_url', 'is_ad', 'is_ai_generated', 'item_id',
    'likes', 'media_type', 'share_url', 'shares', 'thumbnail_url', 'video_duration', 'video_views',
  ].sort());
  // 补全 scope 后应全部可读
  const full = describeAccountScopes(ACCOUNT_SCOPE_DEFS.map(item => item.key));
  assert.equal(full.grantedBusinessFields.length, 40);
  assert.equal(full.grantedVideoFields.length, 34);
  assert.equal(full.commentScopeGranted, true);
});

test('作品列表按官方 max_count 与 filters 传参，并保留游标', async () => {
  let url;
  const client = new TikTokAccountClient({
    fetchImpl: async (target) => {
      url = new URL(target);
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { videos: [], has_more: true, cursor: 123 } }) };
    },
  });
  await client.businessVideoList({
    accessToken: 't', businessId: 'open-1', fields: ['item_id', 'caption'],
    cursor: '987', maxCount: 20, videoIds: ['111', '222'], adPostOnly: true,
  });
  assert.equal(url.pathname, '/open_api/v1.3/business/video/list/');
  assert.equal(url.searchParams.get('max_count'), '20');
  assert.equal(url.searchParams.get('cursor'), '987');
  assert.deepEqual(JSON.parse(url.searchParams.get('filters')), { video_ids: ['111', '222'], ad_post_only: true });
  assert.equal(url.searchParams.get('fields'), '["item_id","caption"]');
  await assert.rejects(
    client.businessVideoList({ accessToken: 't', businessId: 'open-1', maxCount: 21 }),
    /max_count must be between 1 and 20/,
  );
});

test('评论与回复客户端走 /business/comment 端点并透传参数', async () => {
  const calls = [];
  const client = new TikTokAccountClient({
    fetchImpl: async (target) => {
      const url = new URL(target);
      calls.push(url);
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { comments: [] } }) };
    },
  });
  await client.businessCommentList({
    accessToken: 't', businessId: 'open-1', videoId: 'v1', cursor: 'c1', maxCount: 30,
    includeReplies: true, status: 'ALL', sortField: 'likes', commentIds: ['cm1'],
  });
  assert.equal(calls[0].pathname, '/open_api/v1.3/business/comment/list/');
  assert.equal(calls[0].searchParams.get('video_id'), 'v1');
  assert.equal(calls[0].searchParams.get('max_count'), '30');
  assert.equal(calls[0].searchParams.get('include_replies'), 'true');
  assert.equal(calls[0].searchParams.get('sort_field'), 'likes');
  assert.deepEqual(JSON.parse(calls[0].searchParams.get('comment_ids')), ['cm1']);

  await client.businessCommentReplyList({ accessToken: 't', businessId: 'open-1', videoId: 'v1', commentId: 'cm1', maxCount: 20 });
  assert.equal(calls[1].pathname, '/open_api/v1.3/business/comment/reply/list/');
  assert.equal(calls[1].searchParams.get('comment_id'), 'cm1');
  await assert.rejects(client.businessCommentList({ accessToken: 't', businessId: 'open-1', videoId: 'v1', maxCount: 31 }), /max_count must be <= 30/);
});

test('OAuth 服务把视频扩展参数与评论方法转发到客户端', async () => {
  const { TikTokAccountOAuthService } = require('../src/tiktok-account-oauth-service');
  const calls = [];
  const fakeClient = {
    businessVideoList: async (args) => { calls.push(['videos', args]); return { videos: [] }; },
    businessCommentList: async (args) => { calls.push(['comments', args]); return { comments: [] }; },
    businessCommentReplyList: async (args) => { calls.push(['replies', args]); return { comments: [] }; },
    businessGet: async () => ({}),
  };
  const service = new TikTokAccountOAuthService({
    tokenRepository: {
      load: async () => ({ clientId: 'c1', openId: 'open-1', accessToken: 'tok', expiresAt: new Date('2099-01-01') }),
    },
    stateRepository: {},
    client: fakeClient,
    env: { TIKTOK_ACCOUNTS_CLIENT_ID: 'c1' },
    fetchImpl: async () => { throw new Error('unexpected fetch'); },
  });
  await service.listBusinessVideos({ openId: 'open-1', fields: ['item_id'], cursor: '1', maxCount: 20, videoIds: ['9'], adPostOnly: true });
  assert.equal(calls[0][1].businessId, 'open-1');
  assert.deepEqual(calls[0][1].videoIds, ['9']);
  assert.equal(calls[0][1].adPostOnly, true);
  await service.listBusinessComments({ openId: 'open-1', videoId: 'v1', maxCount: 30, includeReplies: true });
  assert.equal(calls[1][1].videoId, 'v1');
  assert.equal(calls[1][1].includeReplies, true);
  await service.listBusinessCommentReplies({ openId: 'open-1', videoId: 'v1', commentId: 'cm1' });
  assert.equal(calls[2][1].commentId, 'cm1');
});

test('路由新增字段目录、评论与回复接口，并保持超管权限与字段解析', () => {
  const router = read('src/http-router.js');
  for (const needle of [
    "router.get('/tiktok/account/catalog'",
    "router.get('/tiktok/account/comments'",
    "router.get('/tiktok/account/comment/replies'",
    "TikTokAccountOAuthService",
  ]) {
    if (needle === 'TikTokAccountOAuthService') continue;
    assert.ok(router.includes(needle), `缺少路由 ${needle}`);
  }
  assert.ok(router.includes('ACCOUNT_BUSINESS_FIELDS') && router.includes('describeAccountScopes'));
  assert.ok(router.includes("req.query.video_ids") && router.includes("req.query.max_count"));
  assert.ok(router.includes("listBusinessComments") && router.includes("listBusinessCommentReplies"));
  const commentsRoute = router.slice(router.indexOf("router.get('/tiktok/account/comments'"), router.indexOf("router.get('/tiktok/account/comment/replies'"));
  assert.ok(commentsRoute.includes('ROLE_SUPER_ADMIN'), '评论接口需超管权限');
  const catalogRoute = router.slice(router.indexOf("router.get('/tiktok/account/catalog'"), router.indexOf("router.get('/tiktok/account/videos'"));
  assert.ok(catalogRoute.includes('ROLE_SUPER_ADMIN'), '字段目录接口需超管权限');
});

test('前端面板覆盖四分区、CSV 导出与懒加载白名单', () => {
  const ui = read('web/tiktok-accounts-ui-v1.js');
  for (const needle of [
    '/tiktok/account/catalog',
    '/tiktok/account/insights',
    '/tiktok/account/videos',
    '/tiktok/account/comments',
    '/tiktok/account/comment/replies',
    '账号档案与日趋势',
    '作品明细',
    '评论明细',
    '字段与权限对照',
    'comment.list',
    'exportProfileCsv',
    'exportVideosCsv',
    'downloadCsv',
    '40130',
  ]) {
    assert.ok(ui.includes(needle), `Accounts 面板缺少 ${needle}`);
  }
  const openapiUi = read('web/tiktok-openapi-ui-v1.js');
  assert.ok(openapiUi.includes("lazyLoadScript('/tiktok-accounts-ui-v1.js')"), 'OpenAPI 页应懒加载 Accounts 面板');
  assert.ok(openapiUi.includes('window.TikTokAccountsUI'), 'OpenAPI 页应优先使用 Accounts 面板');
  assert.ok(openapiUi.includes('/tiktok/account/insights') && openapiUi.includes('/tiktok/account/videos'), '旧版兜底保留');
  const server = read('src/standalone-server.js');
  assert.ok(server.includes("'/tiktok-accounts-ui-v1.js'"), '新面板脚本需加入静态资源白名单');
  const css = read('web/styles.css');
  assert.ok(css.includes('.tk-acct-tabs') && css.includes('.tk-acct-cards'), '缺少面板样式');
});

test('路由端到端：字段目录按 scope 裁剪，视频与评论参数正确透传，非超管被拒', async () => {
  const express = require('express');
  const { createShopeeAnalyticsRouter } = require('../src/http-router');
  const calls = [];
  const fakeService = {
    status: async () => ({
      configured: true, clientId: 'c1', accountCount: 1,
      accounts: [{ openId: 'open-1', scopes: ['user.info.basic', 'video.list'], missingScopes: ['user.info.stats', 'user.insights', 'video.insights'] }],
    }),
    getBusinessInsights: async (args) => { calls.push(['insights', args]); return { display_name: 'Owned' }; },
    listBusinessVideos: async (args) => { calls.push(['videos', args]); return { videos: [{ item_id: '1' }], has_more: false }; },
    listBusinessComments: async (args) => { calls.push(['comments', args]); return { comments: [] }; },
    listBusinessCommentReplies: async (args) => { calls.push(['replies', args]); return { comments: [] }; },
  };
  const app = express();
  app.use(express.json());
  const router = createShopeeAnalyticsRouter({
    repository: { pool: {} },
    strategyRepository: null,
    queryRepository: null,
    tiktokAccountOAuthService: fakeService,
  });
  let role = 'SUPER_ADMIN';
  app.use('/api/shopee-analytics', (req, res, next) => {
    req.auth = { role };
    router(req, res, next);
  });
  app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
    res.status(error.status || 500).json({ error: error.code || 'ERROR', message: error.message });
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/shopee-analytics`;
  try {
    const catalogRes = await fetch(`${base}/tiktok/account/catalog`);
    assert.equal(catalogRes.status, 200);
    const catalog = await catalogRes.json();
    assert.equal(catalog.businessFields.length, 40);
    assert.equal(catalog.videoFields.length, 34);
    assert.equal(catalog.scopes.length, 9);
    const acct = catalog.accounts[0];
    assert.ok(acct.grantedBusinessFields.includes('display_name'));
    assert.ok(!acct.grantedBusinessFields.includes('followers_count'));
    assert.equal(acct.commentScopeGranted, false);
    assert.equal(acct.grantedBusinessFields.length, 3);
    assert.equal(acct.grantedVideoFields.length, 14);

    const videosRes = await fetch(`${base}/tiktok/account/videos?open_id=open-1&fields=${encodeURIComponent(JSON.stringify(['item_id', 'caption']))}&video_ids=111,222&max_count=20&ad_post_only=1`);
    assert.equal(videosRes.status, 200);
    const [, videoArgs] = calls.find(item => item[0] === 'videos');
    assert.deepEqual(videoArgs.fields, ['item_id', 'caption']);
    assert.deepEqual(videoArgs.videoIds, ['111', '222']);
    assert.equal(videoArgs.maxCount, 20);
    assert.equal(videoArgs.adPostOnly, true);

    const badRes = await fetch(`${base}/tiktok/account/videos?open_id=open-1&max_count=21`);
    assert.equal(badRes.status, 400);

    const commentsRes = await fetch(`${base}/tiktok/account/comments?open_id=open-1&video_id=v1&max_count=30&include_replies=1&sort_field=likes`);
    assert.equal(commentsRes.status, 200);
    const [, commentArgs] = calls.find(item => item[0] === 'comments');
    assert.equal(commentArgs.videoId, 'v1');
    assert.equal(commentArgs.maxCount, 30);
    assert.equal(commentArgs.includeReplies, true);
    assert.equal(commentArgs.sortField, 'likes');

    const repliesRes = await fetch(`${base}/tiktok/account/comment/replies?open_id=open-1&video_id=v1&comment_id=c1`);
    assert.equal(repliesRes.status, 200);
    const [, replyArgs] = calls.find(item => item[0] === 'replies');
    assert.equal(replyArgs.commentId, 'c1');

    role = 'OPERATOR';
    const forbidden = await fetch(`${base}/tiktok/account/catalog`);
    assert.equal(forbidden.status, 403);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
