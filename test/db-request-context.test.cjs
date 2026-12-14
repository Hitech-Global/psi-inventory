'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { setImmediate: immediate } = require('node:timers/promises');
const dbRequestContext = require('../db-request-context');

test('request-scoped DB context survives async boundaries and aggregates sync wait metrics', async () => {
  const trace = { req: { method: 'GET', route: { path: '/api/example' } }, dbCalls: 0, dbWaitMs: 0 };
  await dbRequestContext.run(trace, async () => {
    await immediate();
    const current = dbRequestContext.getStore();
    assert.equal(current, trace);
    current.dbCalls += 2;
    current.dbWaitMs += 375;
  });
  assert.equal(trace.dbCalls, 2);
  assert.equal(trace.dbWaitMs, 375);
});

test('server and sync DB bridge emit request-correlated diagnostics without SQL or bind values', () => {
  const server = fs.readFileSync('server.js', 'utf8');
  const db = fs.readFileSync('db.js', 'utf8');
  assert.match(server, /dbRequestContext\.run\(trace, next\)/);
  assert.match(server, /\[HTTP-DB-TRACE\]/);
  assert.match(server, /dbCalls=' \+ trace\.dbCalls/);
  assert.match(db, /dbRequestContext\.getStore\(\)/);
  assert.match(db, /\[DB-SYNC-WAIT\]/);
  assert.match(db, /requestContext\.dbWaitMs \+= waitMs/);
  const traceStart = db.indexOf("console.warn('[DB-SYNC-WAIT]");
  const traceEnd = db.indexOf('\n        }', traceStart);
  assert.ok(traceStart >= 0 && traceEnd > traceStart);
  assert.doesNotMatch(db.slice(traceStart, traceEnd), /sql|params/i);
});
