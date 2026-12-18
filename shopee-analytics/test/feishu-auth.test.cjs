'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  ROLE_SUPER_ADMIN, ROLE_OPERATOR, loadFeishuAuthConfig, normalizeReturnPath,
  hashToken, parseCookies, cookieHeader, requestedShopIds, authorizedShopIds, assertShopAccess,
} = require('../src/feishu-auth');

assert.strictEqual(normalizeReturnPath('/ads?x=1'), '/ads?x=1');
assert.strictEqual(normalizeReturnPath('//evil.example'), '/');
assert.strictEqual(hashToken('same'), hashToken('same'));
assert.deepStrictEqual(parseCookies('a=1; shopee_ops_session=abc%201'), { a:'1', shopee_ops_session:'abc 1' });
const cookie = cookieHeader('session', 'secret', { secure:true, maxAgeSeconds:60 });
assert(cookie.includes('HttpOnly') && cookie.includes('Secure') && cookie.includes('SameSite=Lax'));

const disabled = loadFeishuAuthConfig({ FEISHU_AUTH_ENABLE:'NO' });
assert.strictEqual(disabled.enabled, false);
assert.throws(() => loadFeishuAuthConfig({ FEISHU_AUTH_ENABLE:'YES' }), /FEISHU_APP_ID/);
const enabled = loadFeishuAuthConfig({ FEISHU_AUTH_ENABLE:'YES', FEISHU_APP_ID:'cli_test', FEISHU_APP_SECRET:'secret', FEISHU_EXTERNAL_BASE_URL:'https://analytics.example.com' });
assert.strictEqual(enabled.sessionDays, 30);
assert.strictEqual(enabled.absoluteDays, 90);
assert.strictEqual(enabled.bootstrapFirstUser, false);
const firstUserBootstrap = loadFeishuAuthConfig({ FEISHU_AUTH_ENABLE:'YES', FEISHU_APP_ID:'cli_test', FEISHU_APP_SECRET:'secret', FEISHU_EXTERNAL_BASE_URL:'https://analytics.example.com', FEISHU_BOOTSTRAP_FIRST_USER:'YES' });
assert.strictEqual(firstUserBootstrap.bootstrapFirstUser, true);

const req = { path:'/shops/30/detail', query:{ shop_id:'10', shop_ids:'20,30' }, body:{ targetShopId:40 } };
assert.deepStrictEqual(requestedShopIds(req).sort((a,b) => a-b), [10,20,30,40]);
const operatorReq = { auth:{ enabled:true, role:ROLE_OPERATOR, shopIds:[10,20] } };
assert.deepStrictEqual(authorizedShopIds(operatorReq, []), [10,20]);
assert.deepStrictEqual(authorizedShopIds(operatorReq, [10]), [10]);
assert.throws(() => assertShopAccess(operatorReq, 30), error => error.status === 403 && error.code === 'SHOP_ACCESS_DENIED');
assert.deepStrictEqual(authorizedShopIds({ auth:{ enabled:true, role:ROLE_SUPER_ADMIN, shopIds:[] } }, []), []);

const root = path.join(__dirname, '..');
const schema = fs.readFileSync(path.join(root, 'schema.sql'), 'utf8');
for (const table of ['shopee_users','shopee_user_shops','shopee_auth_sessions','shopee_auth_login_states']) {
  assert(schema.includes(`CREATE TABLE IF NOT EXISTS ${table}`), `${table} must exist in schema`);
}
const server = fs.readFileSync(path.join(root, 'src', 'standalone-server.js'), 'utf8');
assert(server.includes("createFeishuAuth({ pool, reviewerAuth })"));
assert(server.includes("app.get('/auth/feishu/login', feishuAuth.handleLogin)"));
assert(server.includes("app.get('/auth/feishu/callback', feishuAuth.handleCallback)"));
assert(server.includes('feishuAuth.requireApiSession, feishuAuth.enforceShopAccess'));
assert(server.indexOf("app.get('/api/shopee-analytics/health'") < server.indexOf('feishuAuth.requireApiSession, feishuAuth.enforceShopAccess'), 'health endpoint must stay outside auth middleware for Docker healthchecks');
const ui = fs.readFileSync(path.join(root, 'web', 'auth-ui-v1.js'), 'utf8');
// 用户入口搬到了页面右上角
assert(ui.includes("querySelector('#appTopTools')"));
assert(ui.includes('/api/shopee-auth/admin/users'));
assert(ui.includes("role:'OPERATOR'"));

// ── OAuth 回调必须在免鉴权名单里 ─────────────────────────────────
//
// ★ 2026-12-14 的真事：印尼红龙 TikTok 授权，平台侧显示「Authorized」，
//   我们的「已授权店铺」一直空着，一个台账都没建起来。
//   原因是 /tiktok/oauth/callback 没被加进 PUBLIC_API_PATHS ——
//   授权的最后一步被鉴权中间件挡在门外（401 AUTH_REQUIRED）。
//   起点 /tiktok/oauth/start 明明在 OAUTH_START_PATHS 里，
//   就差回调这一条 —— 链断在另一处而已。
//
// ★ 这条断言是**根治**：把 http-router.js 里所有 oauth 回调路由扫出来，
//   逐个断言它在豁免名单里。以后再加平台、或者改了路径，
//   漏了就在 CI 里被抓出来，而不是等卖家在平台那边授权完了才发现没台账。
const routerSource = fs.readFileSync(path.join(root, 'src', 'http-router.js'), 'utf8');
const authSource = fs.readFileSync(path.join(root, 'src', 'feishu-auth.js'), 'utf8');

const publicBlock = authSource.match(/const PUBLIC_API_PATHS = new Set\(\[([\s\S]*?)\]\);/);
assert.ok(publicBlock, 'PUBLIC_API_PATHS must be declared as a Set literal');
const publicPaths = new Set(
  (publicBlock[1].match(/'([^']+)'/g) || []).map(part => part.replace(/'/g, '')),
);

const callbackRoutes = new Set(
  (routerSource.match(/router\.get\('([^']*\/oauth\/callback)'/g) || [])
    .map(part => part.replace(/router\.get\('/, '').replace(/'$/, '')),
);
assert.ok(callbackRoutes.size >= 5, 'there should be several OAuth callbacks to guard');
for (const route of callbackRoutes) {
  assert.ok(publicPaths.has(route),
    `${route} must answer without a session: the seller comes back from the platform's page, `
    + 'and what proves the callback is ours is the state, not a session that may not be there');
}

// ★ 起点（有人点按钮的地方）与回调是两份名单 —— 别混。
const startBlock = authSource.match(/const OAUTH_START_PATHS = new Set\(\[([\s\S]*?)\]\);/);
assert.ok(startBlock, 'OAUTH_START_PATHS must be declared as a Set literal');
const startPaths = new Set(
  (startBlock[1].match(/'([^']+)'/g) || []).map(part => part.replace(/'/g, '')),
);
for (const route of callbackRoutes) {
  assert.ok(!startPaths.has(route),
    `${route} is a callback — it belongs in PUBLIC_API_PATHS, not in OAUTH_START_PATHS`);
}

// ── 会话优先级：飞书登录必须压过残留的审阅 Cookie ──
// ★ 2026-12-18 的真事：浏览器里还留着 shopee_review_session（最长 14 天），
//   已登录飞书的超管被当成只读 REVIEWER，点「连接自有账号」直接 403。
(async () => {
  const { createFeishuAuth, ROLE_REVIEWER } = require('../src/feishu-auth');
  const feishuToken = 'feishu-session-token';
  const fakePool = {
    async query(sql, params) {
      if (/FROM shopee_auth_sessions s/.test(sql)) {
        if (params[0] !== hashToken(feishuToken)) return { rows: [] };
        return {
          rows: [{
            token_hash: params[0],
            expires_at: new Date(Date.now() + 86400000),
            absolute_expires_at: new Date(Date.now() + 86400000),
            last_seen_at: new Date(),
            id: 1, feishu_open_id: 'ou_test', feishu_union_id: null, feishu_user_id: 'u1',
            email: 'martin@example.com', name: 'Martin', avatar_url: null,
            role: ROLE_SUPER_ADMIN, status: 'ACTIVE', shop_ids: [],
          }],
        };
      }
      return { rows: [] };
    },
  };
  const reviewSession = {
    tokenHash: null,
    user: {
      id: null, name: 'Shopee Reviewer', email: null, avatarUrl: null,
      role: ROLE_REVIEWER, status: 'ACTIVE', shopIds: [1326456001], tiktokShopIds: [],
    },
  };
  const auth = createFeishuAuth({
    pool: fakePool,
    env: {
      FEISHU_AUTH_ENABLE: 'YES', FEISHU_APP_ID: 'cli_test', FEISHU_APP_SECRET: 'secret',
      FEISHU_EXTERNAL_BASE_URL: 'https://analytics.example.com',
    },
    reviewerAuth: { config: { enabled: true }, resolveSession: () => reviewSession },
  });
  const cookieName = auth.config.cookieName;
  // 1) 飞书会话有效 + 残留审阅 Cookie → 必须认出飞书超管
  const both = await auth.resolveRequestSession({
    headers: { cookie: `${cookieName}=${feishuToken}; shopee_review_session=stale-review` },
  });
  assert.strictEqual(both.user.role, ROLE_SUPER_ADMIN, 'feishu session must win over a stale review cookie');
  // 2) 只有审阅 Cookie（审阅者本来没有飞书账号）→ 照旧按审阅角色放行
  const reviewOnly = await auth.resolveRequestSession({
    headers: { cookie: 'shopee_review_session=stale-review' },
  });
  assert.strictEqual(reviewOnly.user.role, ROLE_REVIEWER, 'reviewer without feishu login must still get the review session');
  // 3) 飞书 Cookie 无效/已撤销 → 退回审阅会话
  const invalidFeishu = await auth.resolveRequestSession({
    headers: { cookie: `${cookieName}=revoked-token; shopee_review_session=stale-review` },
  });
  assert.strictEqual(invalidFeishu.user.role, ROLE_REVIEWER, 'invalid feishu cookie must fall back to review session');
  console.log('Feishu auth and shop authorization contract: ok');
})().catch(error => { console.error(error); process.exit(1); });

// ── 本地测试账号：用户名 + 密码登录 ────────────────────────────────
(async () => {
  const {
    createFeishuAuth, hashPassword, verifyPassword, isValidUsername, normalizeUsername,
    STATUS_ACTIVE,
  } = require('../src/feishu-auth');
  // 密码哈希不可逆、加盐、错密码必须拒绝
  const stored = hashPassword('TestPass123');
  assert.ok(stored.startsWith('scrypt$'), '密码必须以 scrypt 派生值保存');
  assert.ok(!stored.includes('TestPass123'), '不能保存明文密码');
  assert.notStrictEqual(stored, hashPassword('TestPass123'), '同一密码两次加盐结果必须不同');
  assert.strictEqual(verifyPassword('TestPass123', stored), true);
  assert.strictEqual(verifyPassword('WrongPass123', stored), false);
  assert.strictEqual(verifyPassword('TestPass123', 'plain-text'), false);
  assert.strictEqual(normalizeUsername('  Test.User '), 'test.user');
  assert.strictEqual(isValidUsername('test.user'), true);
  assert.strictEqual(isValidUsername('ab'), false);
  assert.strictEqual(isValidUsername('中文名'), false);

  // 登录接口：正确密码 → 建会话 + 写 Cookie；错误密码 → 401
  const localHash = hashPassword('TestPass123');
  const executed = [];
  const fakePool = {
    async query(sql, params) {
      executed.push({ sql, params });
      if (/FROM shopee_users/.test(sql) && /lower\(username\)/i.test(sql)) {
        return {
          rows: params[0] === 'test'
            ? [{ id: 9, feishu_open_id: null, feishu_user_id: null, email: null, username: 'test', name: '测试账号', avatar_url: null, role: ROLE_SUPER_ADMIN, status: STATUS_ACTIVE, password_hash: localHash }]
            : [],
        };
      }
      return { rows: [] };
    },
  };
  const auth = createFeishuAuth({
    pool: fakePool,
    env: {
      FEISHU_AUTH_ENABLE: 'YES', FEISHU_APP_ID: 'cli_test', FEISHU_APP_SECRET: 'secret',
      FEISHU_EXTERNAL_BASE_URL: 'https://analytics.example.com',
    },
  });
  const loginLayer = auth.router.stack.find(layer => layer.route && layer.route.path === '/login' && layer.route.methods.post);
  assert.ok(loginLayer, '必须提供 POST /api/shopee-auth/login');
  const handler = loginLayer.route.stack[0].handle;

  async function callLogin(body, ip = '127.0.0.1') {
    const result = { status: 200, headers: {}, body: null };
    const res = {
      set() { return this; },
      setHeader(key, value) { result.headers[String(key).toLowerCase()] = value; return this; },
      status(code) { result.status = code; return this; },
      json(payload) { result.body = payload; return this; },
    };
    await handler({ ip, body, headers: {} }, res, error => { throw error; });
    return result;
  }

  executed.length = 0;
  const ok = await callLogin({ username: ' TEST ', password: 'TestPass123', return: '/ads' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.ok, true);
  assert.strictEqual(ok.body.returnPath, '/ads');
  const setCookie = String(ok.headers['set-cookie'] || '');
  assert.ok(setCookie.startsWith('shopee_ops_session='), '登录成功必须写入与飞书登录相同的会话 Cookie');
  assert.ok(/HttpOnly/.test(setCookie), '会话 Cookie 必须 HttpOnly');
  assert.ok(executed.some(q => /INSERT INTO shopee_auth_sessions/.test(q.sql)), '登录成功必须落一条会话记录');
  assert.ok(executed.some(q => /SET last_login_at=now\(\)/.test(q.sql)), '登录成功必须更新 last_login_at');

  const wrong = await callLogin({ username: 'test', password: 'WrongPass123' }, '10.0.0.2');
  assert.strictEqual(wrong.status, 401);
  assert.strictEqual(wrong.body.error, 'INVALID_CREDENTIALS');
  assert.strictEqual(wrong.headers['set-cookie'], undefined, '密码错误不能发 Cookie');
  const unknown = await callLogin({ username: 'nobody', password: 'TestPass123' }, '10.0.0.3');
  assert.strictEqual(unknown.status, 401);

  // 用户管理 UI：可填写用户名 / 密码，列表显示 @username
  const ui = fs.readFileSync(path.join(root, 'web', 'auth-ui-v1.js'), 'utf8');
  assert.ok(ui.includes('name="username"'), '用户管理表单必须有用户名输入');
  assert.ok(ui.includes('name="password"'), '用户管理表单必须有密码输入');
  assert.ok(ui.includes('user.username'), '用户列表必须展示本地账号用户名');
  assert.ok(ui.includes('hasPassword'), '编辑时需知道是否已设置密码');
  // 登录页：提供账号密码表单并提交到新接口
  const loginPage = fs.readFileSync(path.join(root, 'web', 'login.html'), 'utf8');
  assert.ok(loginPage.includes('id="localLoginForm"'), '登录页必须有账号密码表单');
  assert.ok(loginPage.includes('/api/shopee-auth/login'), '登录页必须提交到账号密码登录接口');
  // schema：用户名、密码哈希列与唯一索引
  const schema = fs.readFileSync(path.join(root, 'schema.sql'), 'utf8');
  assert.ok(schema.includes('ADD COLUMN IF NOT EXISTS username TEXT'));
  assert.ok(schema.includes('ADD COLUMN IF NOT EXISTS password_hash TEXT'));
  assert.ok(schema.includes('idx_shopee_users_username_ci'));
  console.log('Local test account (username + password) contract: ok');
})().catch(error => { console.error(error); process.exit(1); });
