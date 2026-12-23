'use strict';
// 「偶尔 502」韧性契约：公网隧道短时抖动不应该把一次后台读取判成失败。
// 背景：数据抓取任务在服务端后台跑，页面每 650ms 轮询一次进度；
// 隧道瞬时断连时轮询撞上 502 —— 以前会立即弹出「API 抓取失败：HTTP 502」，
// 但任务其实还在跑。这里锁住前端重试、幂等键、服务端去重这三层兜底。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const app = read('web/app.js');
const router = read('src/manual-data-sync-router.js');

// ---- 前端：网关瞬时错误识别 ----
assert(app.includes('function isTransientGatewayError'), 'app must recognize transient gateway errors');
assert(app.includes('status === 502 || status === 503 || status === 504'),
  '502/503/504 must be treated as transient');
assert(app.includes('Failed to fetch|Load failed|NetworkError'),
  'browser fetch network failures must be treated as transient');
assert(app.includes('error.status = response.status'),
  'json/postJson errors must carry the HTTP status for classification');

// ---- 前端：轮询遇到瞬时 502 继续重试 ----
assert(app.includes('SYNC_JOB_POLL_RETRY_WINDOW_MS'),
  'job polling must keep retrying transient failures within a time budget');
assert(app.includes('isTransientGatewayError(error)'),
  'job polling must classify transient failures');
assert(app.includes("status: 'LOST'"),
  'a 404 (job lost after server restart) must not be reported as a fetch failure');
assert(app.includes('服务刚刚重启，读取进度已丢失'),
  'lost job must show a friendly notice instead of API failure');

// ---- 前端：创建任务带幂等键并可重试 ----
assert(app.includes('request_id: requestId'), 'sync job creation must send an idempotency key');
assert(app.includes('{ attempts: 5 }'), 'sync job creation must retry transient gateway failures');
assert(app.includes('window.crypto.randomUUID'), 'request id should be a random UUID');

// ---- 服务端：按 request_id 去重 ----
assert(router.includes('jobIdsByRequestId'), 'server must track job ids by request id');
assert(router.includes("String((req.body && req.body.request_id) || '').trim()"),
  'server must read request_id from the body');
assert(router.includes('const idempotencyKey = requestId ? `${input.shopId}:${requestId}` : null;'),
  'idempotency key must be scoped to the shop');
assert(router.includes('if (existing) {'), 'duplicate request_id must return the existing job');
assert(router.includes('jobIdsByRequestId.delete(idempotencyKey)'),
  'idempotency entries must be cleaned up with the job');

// ---- 错误文案：网关错误给友好解释，不再直接暴露 "HTTP 502" ----
assert(app.includes('服务网关瞬时不可用'), 'gateway errors must have a human-readable message');
assert(app.includes('^(HTTP )?50[234]$'), 'humanizeSyncError must match HTTP 502/503/504');

console.log('manual-data-sync-resilience: ok');
