'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { chunkByteLength, attachResponseTelemetry } = require('../http-response-telemetry');

test('chunkByteLength counts strings, buffers and typed-array views without copying', () => {
  assert.equal(chunkByteLength('猫'), Buffer.byteLength('猫'));
  assert.equal(chunkByteLength(Buffer.from([1, 2, 3])), 3);
  assert.equal(chunkByteLength(new Uint8Array([1, 2])), 2);
  assert.equal(chunkByteLength(null), 0);
});

test('response telemetry preserves write/end arguments and reports large responses without storing body data', () => {
  class MockResponse extends EventEmitter {
    constructor() { super(); this.statusCode = 200; this.calls = []; }
    write(...args) { this.calls.push(['write', ...args]); return true; }
    end(...args) { this.calls.push(['end', ...args]); this.emit('finish'); return this; }
  }
  const response = new MockResponse();
  const reports = [];
  const req = { method: 'GET', path: '/api/test', url: '/api/test?secret=not-logged' };
  const telemetry = attachResponseTelemetry(req, response, {
    maxResponseBytes: 4,
    maxHeapUsedBytes: Number.MAX_SAFE_INTEGER,
    maxExternalBytes: Number.MAX_SAFE_INTEGER,
    logger: message => reports.push(message)
  });
  const callback = () => {};
  response.write('猫', 'utf8', callback);
  response.end(Buffer.from([1, 2]));
  assert.equal(telemetry.responseBytes, Buffer.byteLength('猫') + 2);
  assert.equal(response.calls[0][0], 'write');
  assert.equal(response.calls[0][3], callback);
  assert.equal(response.calls[1][0], 'end');
  assert.equal(reports.length, 1);
  assert.match(reports[0], /GET \/api\/test status=200 responseBytes=5/);
  assert.doesNotMatch(reports[0], /secret|not-logged/);
});

test('response telemetry stays quiet below response and memory thresholds', () => {
  class MockResponse extends EventEmitter {
    constructor() { super(); this.statusCode = 200; }
    write() { return true; }
    end() { this.emit('finish'); }
  }
  const reports = [];
  const response = new MockResponse();
  attachResponseTelemetry({ method: 'GET', path: '/small' }, response, {
    maxResponseBytes: 1024 * 1024,
    maxHeapUsedBytes: Number.MAX_SAFE_INTEGER,
    maxExternalBytes: Number.MAX_SAFE_INTEGER,
    logger: message => reports.push(message)
  });
  response.end('ok');
  assert.equal(reports.length, 0);
});
