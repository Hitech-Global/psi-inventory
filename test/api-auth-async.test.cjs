'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

const server = fs.readFileSync('server.js', 'utf8');
const authStart = server.indexOf('function parseAuthDataScopeRow(row)');
const authEnd = server.indexOf('\nfunction requireApiPermission', authStart);
assert(authStart >= 0 && authEnd > authStart, 'async auth implementation must exist');

function createAuthContext(rows, options = {}) {
  const calls = [];
  const writes = [];
  const context = {
    crypto,
    process: { env: { DB_DRIVER: 'pg' } },
    PUBLIC_AUTH_PREFIXES: [],
    SESSION_COOKIE_NAME: 'sid',
    reqPath: req => req.path,
    parseCookies: req => req.cookies || {},
    tryRestoreFromPersistent: () => null,
    queryOne: () => { throw new Error('PostgreSQL auth must not use synchronous queryOne'); },
    run: () => { throw new Error('PostgreSQL auth must not use synchronous run'); },
    getUserDataScope: () => { throw new Error('PostgreSQL auth must not use synchronous data-scope reads'); },
    getRoleDataScope: () => { throw new Error('PostgreSQL auth must not use synchronous data-scope reads'); },
    withAsyncPoolClient: async fn => fn(
      async () => [],
      async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('FROM sessions')) return rows.session || null;
        if (sql.includes('FROM users')) return rows.user || null;
        if (sql.includes('FROM roles')) return rows.role || null;
        if (sql.includes('FROM user_data_scope')) return rows.userScope || null;
        if (sql.includes('FROM role_data_scope')) return rows.roleScope || null;
        throw new Error('Unexpected auth SQL: ' + sql);
      },
      async (sql, params) => { writes.push({ sql, params }); }
    )
  };
  vm.createContext(context);
  vm.runInContext(server.slice(authStart, authEnd), context, { timeout: 2000 });
  return { context, calls, writes };
}

function responseRecorder() {
  const state = { status: 200, body: null };
  const res = {
    status(code) { state.status = code; return res; },
    json(body) { state.body = body; return body; }
  };
  return { res, state };
}

(async () => {
  const { context, calls } = createAuthContext({
    session: { id: 's1', user_id: 'u1' },
    user: { id: 'u1', name: 'Test User', role_id: 'r1', status: 'active' },
    role: { id: 'r1', permissions: '["replenishment_view","sku_view"]' },
    userScope: null,
    roleScope: { countries: '["country-id"]', brands: '["Redragon"]', warehouses: '[]' }
  });
  const req = { path: '/api/replenishment-suggestions/revision', method: 'GET', cookies: { sid: 'session-token' }, headers: {} };
  const { res, state } = responseRecorder();
  let nextCalled = false;
  await context.apiAuth(req, res, () => { nextCalled = true; });
  assert.equal(state.status, 200);
  assert.equal(nextCalled, true);
  assert.equal(req.currentUserId, 'u1');
  assert.deepEqual(Array.from(req.currentUserPermissions), ['replenishment_view', 'sku_view']);
  assert.deepEqual(JSON.parse(JSON.stringify(req.currentUserDataScope)), {
    countries: ['country-id'], brands: ['Redragon'], warehouses: []
  });
  assert.equal(calls.length, 5, 'session, user, role, user-scope and role-scope must be read asynchronously');
  assert(calls.every(call => typeof call.sql === 'string'));

  const pending = createAuthContext({
    session: { id: 's2', user_id: 'u2' },
    user: { id: 'u2', name: 'Pending User', role_id: '', status: 'pending' }
  });
  const pendingReq = { path: '/api/me', method: 'GET', cookies: { sid: 'pending-token' }, headers: {} };
  const pendingResponse = responseRecorder();
  let pendingNext = false;
  await pending.context.apiAuth(pendingReq, pendingResponse.res, () => { pendingNext = true; });
  assert.equal(pendingResponse.state.status, 200);
  assert.equal(pendingNext, true);
  assert.deepEqual(Array.from(pendingReq.currentUserPermissions), []);
  assert.equal(pending.calls.length, 2, 'pending accounts must not load roles or data scopes');

  const denied = createAuthContext({
    session: { id: 's3', user_id: 'u3' },
    user: { id: 'u3', name: 'Pending User', role_id: '', status: 'pending' }
  });
  const deniedReq = { path: '/api/price-system/schemes', method: 'GET', cookies: { sid: 'pending-token' }, headers: {} };
  const deniedResponse = responseRecorder();
  let deniedNext = false;
  await denied.context.apiAuth(deniedReq, deniedResponse.res, () => { deniedNext = true; });
  assert.equal(deniedResponse.state.status, 403);
  assert.equal(deniedNext, false);

  const missing = createAuthContext({ session: null });
  const missingReq = { path: '/api/me', method: 'GET', cookies: { sid: 'expired-token' }, headers: {} };
  const missingResponse = responseRecorder();
  await missing.context.apiAuth(missingReq, missingResponse.res, () => {});
  assert.equal(missingResponse.state.status, 401);

  assert.match(server, /app\.use\('\/api', asyncHandler\(apiAuth\)\)/);
  console.log('api-auth-async: PASS');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
