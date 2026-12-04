'use strict';

/**
 * 审阅的人没有凭据时看到什么。
 *
 * ★ 那个地址是登记在 Shopee 后台的
 *   「Live Version of Your Business Product's URL」里的 ——
 *   审阅的人会自己去点它。
 * ★ 而他手上没有凭据。
 *   原来这里答的是 401 + 一个 Basic Auth 弹窗，
 *   他看到的是「Authentication required」——
 *   ★ 那看起来像是这个应用背后没有东西。
 *
 * → 所以没有凭据时给一页介绍。
 * → 有凭据的人照旧走原来那条路，一行都没变。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const reviewerAuth = read('src/reviewer-auth.js');
const server = read('src/standalone-server.js');
const about = read('web/about.html');

// ── 那一页存在，而且说清了三件事 ──
assert(about.includes('data-en='), 'the page must carry both languages');
assert(/Where the data comes from/.test(about), 'it must say where the data comes from');
assert(/Affiliate marketing/.test(about), 'it must say what the affiliate application is for');
assert(/Seller Centre/.test(about), 'and that imported figures come from Seller Centre');
assert(/authoris/i.test(about), 'and how access works');

// ★ 把「接口取的」与「导入的」分开写 ——
//   审阅的人要看得清数据是合规来的。
assert(/API/.test(about) && /IMPORT/.test(about), 'the two sources must be told apart');

// ── 没有凭据时给介绍页，不是 401 ──
assert(
  reviewerAuth.includes('readAboutPage()'),
  'without credentials it must show the page',
);
assert(
  !/if \(!raw\.startsWith\('Basic '\)\) \{ res\.setHeader\('WWW-Authenticate'/.test(reviewerAuth),
  'the bare 401 must go — the reviewer has no credentials to type',
);
// ★ 有凭据的那一步还在 ——
assert(reviewerAuth.includes("res.setHeader('WWW-Authenticate'"), 'the credential step stays');
assert(reviewerAuth.includes('verifyCredentials(username,password)'), 'and it still checks them');

// ── 短地址 ──
assert(server.includes("app.get('/about'"), 'there must be a short address');
assert(server.includes("app.get('/review', reviewerAuth.handleEntry)"), 'and the review entry stays');

// ── 真的跑一遍 ──
function request(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  const { createReviewerAuth } = require('../src/reviewer-auth');
  const auth = createReviewerAuth({
    env: {
      SHOPEE_REVIEW_ENABLE: 'YES',
      SHOPEE_REVIEW_USERNAME: 'shopee_review',
      SHOPEE_REVIEW_PASSWORD_SALT: 'EGJ1aEEmT7SSvZuJtK6zPQ==',
      SHOPEE_REVIEW_PASSWORD_HASH: 'ycoQIEUERnP6QCkIlK9HRNZLEvnRn44/M3QvwtFaShMV0rQLclg9QMoDhRAiC38DKgqSC+dbmU6l7TZOOyqmOw==',
      SHOPEE_REVIEW_SHOP_IDS: '1326456001',
      SHOPEE_REVIEW_SESSION_SECRET: 'ljNwxlrfmMGqlIyjgC6XRZAeardcjucb9CjrRB4TAWE=',
    },
  });

  const app = require('express')();
  app.get('/review', auth.handleEntry);
  const serverInstance = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  const port = serverInstance.address().port;
  try {
    // ★ 没有凭据 ——
    const anonymous = await request(port, '/review');
    assert.strictEqual(anonymous.status, 200, 'the reviewer must get a page, not a 401');
    assert(anonymous.body.includes('E-Commerce Operations System'), 'and it must be the about page');
    assert(!/Authentication required/.test(anonymous.body), 'no password prompt in the body');

    // ★ 凭据不对 ——
    const wrong = await request(port, '/review', {
      authorization: `Basic ${Buffer.from('shopee_review:wrong').toString('base64')}`,
    });
    assert.strictEqual(wrong.status, 401, 'wrong credentials must still be refused');
    assert(/Invalid review credentials/.test(wrong.body), 'and it must say why');

    // ★ 凭据不对也不该给数据 ——
    assert(!/E-Commerce Operations System/.test(wrong.body), 'no page on a bad password');
  } finally {
    await new Promise(resolve => serverInstance.close(resolve));
  }

  console.log('A reviewer without credentials gets a page, and a wrong password still gets nothing: ok');
})().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
