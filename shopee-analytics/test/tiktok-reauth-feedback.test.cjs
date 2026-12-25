'use strict';

/**
 * 重新授权点击反馈与可复制授权链接的回归测试。
 *
 * 背景：TikTok 账号线授权页在 www.tiktok.com，出口网络可能 TLS 握手被重置，
 * 浏览器跳过去直接 ERR_CONNECTION_RESET，用户感觉「点了重新授权没反应」。
 * 修复后：
 *   1. /tiktok/{marketing,account}/oauth/start?format=json 返回带一次性 state 的授权链接；
 *   2. 原 302 跳转行为保持不变；
 *   3. 前端先展示跳转提示 + 打开/复制授权链接，再跳转，四语言文案齐备。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { test } = require('node:test');
const express = require('express');
const { createShopeeAnalyticsRouter } = require('../src/http-router');

const WEB = path.resolve(__dirname, '../web');
const ui = fs.readFileSync(path.join(WEB, 'platform-connections-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(WEB, 'styles.css'), 'utf8');

function listen(app) {
  return new Promise(resolve => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function get(base, urlPath) {
  return new Promise((resolve, reject) => {
    http.get(`${base}${urlPath}`, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

test('两条业务线授权入口都支持 ?format=json，且默认 302 行为不变', async () => {
  const makeResult = (url, state) => ({ authorizationUrl: url, state, ttlSeconds: 600 });
  const app = express();
  app.use((req, res, next) => { req.auth = { role: 'SUPER_ADMIN' }; next(); });
  app.use('/api/shopee-analytics', createShopeeAnalyticsRouter({
    tiktokMarketingOAuthService: {
      beginAuthorization: async () => makeResult('https://www.tiktok.com/v2/auth/authorize?client_key=M', 'state-m'),
    },
    tiktokAccountOAuthService: {
      beginAuthorization: async () => makeResult('https://www.tiktok.com/v2/auth/authorize?client_key=A', 'state-a'),
    },
  }));

  const { server, base } = await listen(app);
  try {
    for (const [prefix, state] of [['marketing', 'state-m'], ['account', 'state-a']]) {
      const json = await get(base, `/api/shopee-analytics/tiktok/${prefix}/oauth/start?format=json`);
      assert.equal(json.status, 200);
      const payload = JSON.parse(json.body);
      assert.equal(payload.state, state);
      assert.match(payload.authorizationUrl, /^https:\/\/www\.tiktok\.com\/v2\/auth\/authorize/);

      const redirect = await get(base, `/api/shopee-analytics/tiktok/${prefix}/oauth/start`);
      assert.equal(redirect.status, 302);
      assert.match(redirect.headers.location, /^https:\/\/www\.tiktok\.com\/v2\/auth\/authorize/);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('前端点击即提示并显示可打开/复制的授权链接，错误也有可见反馈', () => {
  const fn = ui.match(/function beginBusinessOAuth\(key, startPath\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 beginBusinessOAuth');
  const body = fn[0];
  assert.match(body, /setBusy\(true\)/, '点击后立即进入可见的忙碌状态');
  assert.match(body, /t\('oauthRedirecting'\)/, '按钮显示正在打开授权页');
  assert.match(body, /\?format=json/, '先向后端索要带 state 的授权链接');
  assert.match(body, /showBusinessOAuthNotice\(key,/, '在卡片内展示跳转提示');
  assert.match(body, /data-copy-value="\$\{esc\(url\)\}"/, '提供可复制的授权链接');
  assert.match(body, /<a class="apps-connect" href="\$\{esc\(url\)\}"/, '提供手动打开的授权链接');
  assert.match(body, /location\.href = url/, '保留原跳转行为');
  assert.match(body, /setBusy\(false\)[\s\S]*showBusinessOAuthNotice/, '失败时恢复按钮并显示错误');
  assert.match(css, /\.biz-oauth-notice\{/, '提示条有样式');

  for (const key of ['oauthRedirecting', 'oauthManualHint', 'oauthOpenLink', 'oauthCopyLink', 'oauthStartFailed']) {
    assert.equal((ui.match(new RegExp(`\\b${key}:`, 'g')) || []).length, 4, `${key} 四语言齐全`);
  }
});
