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
// ── 密码这条路默认关着 ──
// ★ 密码明文已经没了，只剩一个哈希 ——
//   谁都不知道当初是什么，而它还开着。
//   → 现在进来的是一次性链接。
assert(/SHOPEE_REVIEW_PASSWORD_ENABLE/.test(reviewerAuth), 'the password route must be a switch');
assert(/passwordEnabled/.test(reviewerAuth), 'and it must be read from it');
assert(reviewerAuth.includes('if (!config.passwordEnabled)'), 'and it must actually be checked');
// ★ 但开关留着 ——
//   线上出急事时能临时打开，不用改代码也不用发版。
assert(/SHOPEE_REVIEW_PASSWORD_ENABLE=NO/.test(read('deploy/desktop/runtime.env.example')),
  'the example must have it off');
assert(reviewerAuth.includes('verifyCredentials(username,password)'), 'the check itself stays');

// ── 短地址 ──
assert(server.includes("app.get('/about'"), 'there must be a short address');
assert(server.includes("app.get('/review', reviewerAuth.handleEntry)"), 'and the review entry stays');

// ── 真的跑一遍 ──
/** 一个会记住「用掉了」的假库 */
function fakePool(rows) {
  return {
    async query(sql, params) {
      if (/UPDATE shopee_review_grants/.test(sql)) {
        const found = rows.find(row => row.token_hash === params[0] && !row.used_at && row.expires_at > Date.now());
        if (!found) return { rows: [] };
        found.used_at = new Date();
        return { rows: [{ id: found.id, shop_ids: found.shop_ids }] };
      }
      return { rows: [] };
    },
  };
}

function request(port, path, headers = {}, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers, method }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('error', reject);
    if (body) req.write(body);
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
  app.use('/api/shopee-review', auth.router);
  const serverInstance = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  const port = serverInstance.address().port;
  try {
    // ★ 登录接口也不受理 ——
    //   留着它只会让人以为「有账号就能登」。
    const login = await request(port, '/api/shopee-review/login', {
      'content-type': 'application/json',
    }, 'POST', JSON.stringify({ username: 'shopee_review', password: 'anything' }));
    assert.strictEqual(login.status, 404, 'the login endpoint must be shut too');
    assert(/REVIEW_PASSWORD_DISABLED/.test(login.body), 'and it must say why');

    // ★ 没有凭据 ——
    const anonymous = await request(port, '/review');
    assert.strictEqual(anonymous.status, 200, 'the reviewer must get a page, not a 401');
    assert(anonymous.body.includes('E-Commerce Operations System'), 'and it must be the about page');
    assert(!/Authentication required/.test(anonymous.body), 'no password prompt in the body');

    // ★ 走 Basic Auth 进来的 ——
    //   密码这条路已经关了，
    //   所以他不该再看到密码框，而该被告知走邀请链接。
    const wrong = await request(port, '/review', {
      authorization: `Basic ${Buffer.from('shopee_review:wrong').toString('base64')}`,
    });
    assert.strictEqual(wrong.status, 401, 'the password route must be shut');
    assert(/邀请链接/.test(wrong.body), 'and it must point at the invitation link');
    assert(
      !/E-Commerce Operations System/.test(wrong.body),
      'and it must not hand out the page to someone using the old route',
    );
    assert(
      !/www-authenticate/i.test(String(wrong.headers['www-authenticate'] || '')),
      'no password prompt may come back — there is no password to type',
    );
  } finally {
    await new Promise(resolve => serverInstance.close(resolve));
  }

  // ★ 开关打开时，密码这条路仍然能用 ——
  //   ★ 它是留着应急的，
  //     所以要确认它没被改坏 ——
  //   ★ 不然真出事的时候才发现它不能用，就晚了。
  const { hashReviewPassword } = require('../src/reviewer-auth');
  const salt = 'EGJ1aEEmT7SSvZuJtK6zPQ==';
  const password = 'the-one-that-works';
  const opened = createReviewerAuth({
    env: {
      SHOPEE_REVIEW_ENABLE: 'YES',
      SHOPEE_REVIEW_USERNAME: 'shopee_review',
      SHOPEE_REVIEW_PASSWORD_SALT: salt,
      SHOPEE_REVIEW_PASSWORD_HASH: hashReviewPassword(password, salt),
      SHOPEE_REVIEW_PASSWORD_ENABLE: 'YES',
      SHOPEE_REVIEW_SESSION_SECRET: 'ljNwxlrfmMGqlIyjgC6XRZAeardcjucb9CjrRB4TAWE=',
      SHOPEE_REVIEW_SHOP_IDS: '1326456001',
    },
    pool: fakePool([]),
  });
  assert(
    opened.verifyCredentials('shopee_review', password),
    'the password route must still work when the switch is on',
  );
  assert(
    !opened.verifyCredentials('shopee_review', 'wrong'),
    'and it must still check the password',
  );

  console.log('A reviewer without credentials gets a page, a wrong password gets nothing, and the emergency switch still works: ok');
})().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
