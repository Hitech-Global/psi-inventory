'use strict';

function chunkByteLength(chunk) {
  if (chunk === null || chunk === undefined) return 0;
  if (Buffer.isBuffer(chunk)) return chunk.length;
  if (typeof chunk === 'string') return Buffer.byteLength(chunk);
  if (ArrayBuffer.isView(chunk)) return chunk.byteLength;
  return 0;
}

function attachResponseTelemetry(req, res, options = {}) {
  const maxResponseBytes = Number.isFinite(options.maxResponseBytes) ? options.maxResponseBytes : 1024 * 1024;
  const maxHeapUsedBytes = Number.isFinite(options.maxHeapUsedBytes) ? options.maxHeapUsedBytes : 200 * 1024 * 1024;
  const maxExternalBytes = Number.isFinite(options.maxExternalBytes) ? options.maxExternalBytes : 96 * 1024 * 1024;
  const logger = typeof options.logger === 'function' ? options.logger : console.warn;
  let responseBytes = 0;

  const originalWrite = res.write;
  const originalEnd = res.end;
  res.write = function (...args) {
    responseBytes += chunkByteLength(args[0]);
    return originalWrite.apply(this, args);
  };
  res.end = function (...args) {
    responseBytes += chunkByteLength(args[0]);
    return originalEnd.apply(this, args);
  };

  res.once('finish', () => {
    const memory = process.memoryUsage();
    if (responseBytes < maxResponseBytes && memory.heapUsed < maxHeapUsedBytes && memory.external < maxExternalBytes) return;
    const method = String(req.method || 'UNKNOWN').toUpperCase();
    const routePath = String(req.path || req.url || '/').split('?')[0];
    logger(
      '[HTTP-RESOURCE] ' + method + ' ' + routePath +
      ' status=' + Number(res.statusCode || 0) +
      ' responseBytes=' + responseBytes +
      ' heapUsed=' + memory.heapUsed +
      ' external=' + memory.external +
      ' rss=' + memory.rss
    );
  });

  return { get responseBytes() { return responseBytes; } };
}

module.exports = { chunkByteLength, attachResponseTelemetry };
