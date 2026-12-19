'use strict';

// 响应压缩中间件（零依赖，Node 内置 zlib）
// ─────────────────────────────────────────────────────────────────────────────
// 为什么在 app 层做：
//   浏览器 → Cloudflare → cloudflared 隧道 → 边缘代理 :3095 → app :3090。
//   Cloudflare 对客户端的响应会自己压（br/gzip），但 Cloudflare 回源那一段
//   （隧道）之前是未压缩的：首屏 29 个 JS/CSS 共 1.36MB 原样经隧道上传，
//   跨境链路上要花好几秒。这里按请求的 Accept-Encoding 在 app 出口直接
//   返回 br 或 gzip，隧道里的字节数降到约 1/4，Cloudflare 会直接透传。
//
// 只压缩文本类响应，以下一律跳过（原样透传）：
//   - 客户端未声明支持 br/gzip，或明确 q=0；
//   - HEAD / 206 Range / 304 / 204；
//   - 上游已经编码过（已有 Content-Encoding）；
//   - text/event-stream（SSE 必须逐条即时下发）、Cache-Control: no-transform；
//   - 已知体积小于 1KB 的响应（压缩收益为负）。
//
// 不改动调用方的状态码、Content-Type、Cache-Control、ETag 等头，
// 只在决定压缩时移除 Content-Length（改 chunked）、追加 Vary: Accept-Encoding。

const zlib = require('node:zlib');

const MIN_SIZE_BYTES = 1024;

const COMPRESSIBLE_EXACT_TYPES = new Set([
  'application/json',
  'application/javascript',
  'application/x-javascript',
  'application/xml',
  'application/manifest+json',
  'application/x-ndjson',
  'image/svg+xml',
  'text/csv',
  'text/plain',
  'text/html',
  'text/css',
  'text/javascript',
  'text/xml',
  'text/markdown',
]);

function isCompressibleType(type) {
  if (!type) return false;
  if (type === 'text/event-stream') return false;
  if (COMPRESSIBLE_EXACT_TYPES.has(type)) return true;
  return type.startsWith('text/');
}

// 解析 Accept-Encoding（含 q 值）：返回 'br' | 'gzip' | null。
function pickEncoding(headerValue) {
  const raw = String(headerValue || '').toLowerCase();
  if (!raw) return null;
  const weights = new Map();
  for (const part of raw.split(',')) {
    const pieces = part.trim().split(';');
    const token = pieces[0].trim();
    if (!token) continue;
    let q = 1;
    for (const param of pieces.slice(1)) {
      const match = /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(param);
      if (match) q = Number(match[1]);
    }
    if (!Number.isFinite(q) || q <= 0) {
      if (!weights.has(token)) weights.set(token, 0);
      continue;
    }
    weights.set(token, Math.max(weights.get(token) || 0, q));
  }
  const wildcard = weights.has('*') ? weights.get('*') : 0;
  const brWeight = weights.has('br') ? weights.get('br') : wildcard;
  const gzipWeight = weights.has('gzip')
    ? weights.get('gzip')
    : weights.has('x-gzip') ? weights.get('x-gzip') : wildcard;
  if (brWeight > 0 && brWeight >= gzipWeight) return 'br';
  if (gzipWeight > 0) return 'gzip';
  return null;
}

function createCompressor(encoding) {
  if (encoding === 'br') {
    return zlib.createBrotliCompress({
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      },
    });
  }
  return zlib.createGzip({ level: 6 });
}

function createResponseCompression(options = {}) {
  const threshold = Number.isFinite(options.threshold) ? options.threshold : MIN_SIZE_BYTES;

  return function responseCompression(req, res, next) {
    const encoding = pickEncoding(req.headers && req.headers['accept-encoding']);
    if (!encoding || req.method === 'HEAD' || (req.headers && req.headers.range)) {
      next();
      return;
    }

    const originalWrite = res.write;
    const originalEnd = res.end;
    let decided = false;
    let compressor = null;
    let finished = false;

    const eligible = () => {
      if (res.headersSent) return false;
      const status = res.statusCode || 200;
      if (status < 200 || status === 204 || status === 206 || status === 304) return false;
      if (res.getHeader('content-encoding')) return false;
      const type = String(res.getHeader('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!isCompressibleType(type)) return false;
      if (/no-transform/i.test(String(res.getHeader('cache-control') || ''))) return false;
      const lengthHeader = res.getHeader('content-length');
      if (lengthHeader !== undefined) {
        const length = Number(lengthHeader);
        if (Number.isFinite(length) && length < threshold) return false;
      }
      return true;
    };

    const decide = () => {
      decided = true;
      if (!eligible()) return;
      res.removeHeader('content-length');
      res.setHeader('Content-Encoding', encoding);
      const vary = res.getHeader('Vary');
      if (!vary) {
        res.setHeader('Vary', 'Accept-Encoding');
      } else if (!/accept-encoding/i.test(String(vary))) {
        res.setHeader('Vary', `${vary}, Accept-Encoding`);
      }
      compressor = createCompressor(encoding);
      compressor.on('data', chunk => {
        if (res.destroyed || res.writableEnded) {
          compressor.destroy();
          return;
        }
        try {
          if (!originalWrite.call(res, chunk)) compressor.pause();
        } catch (_) {
          compressor.destroy();
        }
      });
      // 上游（res.write 的调用方 / stream.pipe(res)）等的是 res 的 'drain'，
      // 但压缩后数据先进入 compressor 的可写缓冲；把 compressor 的 drain 转发到 res，
      // 否则大文件流式写入（静态文件）会在写入缓冲满后永久挂起。
      compressor.on('drain', () => res.emit('drain'));
      res.on('drain', () => {
        if (compressor) compressor.resume();
      });
      // 客户端中途断开（关闭页面 / 取消下载）时销毁压缩流，避免继续往已关闭的
      // response 写数据产生未捕获错误。
      res.once('close', () => {
        if (compressor && !finished) compressor.destroy();
      });
      compressor.on('end', () => {
        if (!finished) {
          finished = true;
          if (!res.destroyed) originalEnd.call(res);
        }
      });
      compressor.on('error', () => {
        if (!res.writableEnded && !res.destroyed) res.destroy();
      });
    };

    res.write = function write(chunk, writeEncoding, callback) {
      if (!decided) decide();
      if (!compressor) return originalWrite.call(res, chunk, writeEncoding, callback);
      if (res.destroyed || finished) return false;
      if (typeof writeEncoding === 'function') {
        callback = writeEncoding;
        writeEncoding = undefined;
      }
      return compressor.write(chunk, writeEncoding, callback);
    };

    res.end = function end(chunk, endEncoding, callback) {
      if (typeof chunk === 'function') {
        callback = chunk;
        chunk = undefined;
        endEncoding = undefined;
      } else if (typeof endEncoding === 'function') {
        callback = endEncoding;
        endEncoding = undefined;
      }
      if (!decided) decide();
      if (!compressor) {
        if (finished) return res;
        finished = true;
        originalEnd.call(res, chunk, endEncoding, callback);
        return res;
      }
      if (res.destroyed) return res;
      if (callback) res.once('finish', callback);
      if (chunk !== undefined && chunk !== null) compressor.write(chunk, endEncoding);
      compressor.end();
      return res;
    };

    next();
  };
}

module.exports = {
  createResponseCompression,
  pickEncoding,
  isCompressibleType,
  MIN_SIZE_BYTES,
};
