'use strict';

// 边缘重试代理（edge-proxy）
// ─────────────────────────────────────────────────────────────────────────────
// 链路：cloudflared → 127.0.0.1:3095（本代理）→ app 容器 :3090
//
// 为什么需要它：
//   app 容器在每次部署（docker compose up -d / 重建 / 重启）时都会短暂不可用。
//   cloudflared 直连 3090 时，这几秒内的请求会立刻 connection refused，
//   Cloudflare 把它包装成 502 返回给浏览器 —— 页面上就是「HTTP 502」。
//   本代理跑在独立容器里，不随 app 重建；上游连不上时它把请求挂住并按
//   固定间隔重试，等新容器起来后照常把请求送进去、把响应原样返回。
//   对浏览器来说只是慢了一点，不再出现 502。
//
// 只重试「确定没送达上游」的错误：
//   - 传输层错误（ECONNREFUSED / 连接被重置等）且响应尚未开始；
//   - GET/HEAD/OPTIONS 这类幂等请求任何传输层错误都重试；
//   - 其它方法只有 ECONNREFUSED（连接都没建立，请求肯定没进上游）才重试，
//     避免上传类请求被重复执行。
//   - 不因 HTTP 状态码重试（app 自己返回的状态码是业务结果，必须原样透传）。
//
// 请求体先完整读进内存（上限 64MB，项目内上传接口上限 10MB），这样重试时
// 才能把同一个请求体再发一遍；响应则直接流式透传，导出 CSV、SSE 都不受影响。

const http = require('node:http');

const LISTEN_PORT = Number(process.env.EDGE_PROXY_PORT || 3095);
const UPSTREAM_HOST = process.env.EDGE_PROXY_UPSTREAM_HOST || 'app';
const UPSTREAM_PORT = Number(process.env.EDGE_PROXY_UPSTREAM_PORT || 3090);
// Cloudflare 等待源站的超时是 100 秒，留出余量后最多等 45 秒。
const RETRY_BUDGET_MS = Number(process.env.EDGE_PROXY_RETRY_BUDGET_MS || 45000);
const RETRY_DELAY_MS = Number(process.env.EDGE_PROXY_RETRY_DELAY_MS || 200);
const MAX_BUFFER_BYTES = Number(process.env.EDGE_PROXY_MAX_BUFFER_BYTES || 64 * 1024 * 1024);
const QUIET = process.env.EDGE_PROXY_QUIET === '1';

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
]);
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// 这些错误码说明请求没有送达上游（连接都没建立 / 被拒 / 解析失败）。
const NEVER_SENT_CODES = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN']);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const log = (...args) => {
  if (!QUIET) console.log(new Date().toISOString(), ...args);
};

function filterHeaders(rawHeaders, extra) {
  const headers = {};
  for (const [key, value] of Object.entries(rawHeaders || {})) {
    if (value === undefined) continue;
    if (HOP_BY_HOP.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  if (extra) Object.assign(headers, extra);
  return headers;
}

// 读请求体：超过上限就不再缓冲，直接回 413（项目上传上限 10MB，64MB 足够）。
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', chunk => {
      if (done) return;
      size += chunk.length;
      if (size > MAX_BUFFER_BYTES) {
        done = true;
        const error = new Error('request body too large');
        error.code = 'BODY_TOO_LARGE';
        reject(error);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', error => {
      if (done) return;
      done = true;
      reject(error);
    });
  });
}

function shouldRetry({ method, error }) {
  if (!error) return false;
  if (IDEMPOTENT_METHODS.has(method)) return true;
  // 非幂等请求只有在「连接都没建立」时才重试（请求肯定没进上游）；
  // 连接建立后断开的（ECONNRESET / socket hang up）不重试，避免重复执行。
  return NEVER_SENT_CODES.has(error.code);
}

const server = http.createServer(async (req, res) => {
  const method = String(req.method || 'GET').toUpperCase();
  const startedAt = Date.now();

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    if (error && error.code === 'BODY_TOO_LARGE') {
      res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'PAYLOAD_TOO_LARGE', message: '请求体超过 64MB 上限' }));
      return;
    }
    if (!res.headersSent) res.destroy();
    return;
  }

  let aborted = false;
  res.on('close', () => { if (!res.writableEnded) aborted = true; });

  const upstreamHeaders = filterHeaders(req.headers, {
    host: `${UPSTREAM_HOST}:${UPSTREAM_PORT}`,
    connection: 'close',
    'x-forwarded-by': 'shopee-edge-proxy',
  });
  if (body.length > 0 || method === 'POST' || method === 'PUT' || method === 'PATCH') {
    upstreamHeaders['content-length'] = String(body.length);
  }

  const deadline = Date.now() + RETRY_BUDGET_MS;
  let attempts = 0;
  let announcedWait = false;

  const attempt = () => {
    if (aborted) return;
    attempts += 1;
    const upstream = http.request({
      host: UPSTREAM_HOST,
      port: UPSTREAM_PORT,
      method,
      path: req.url,
      headers: upstreamHeaders,
      agent: false,
    });

    let settled = false;

    upstream.on('response', upstreamRes => {
      settled = true;
      if (aborted) { upstreamRes.destroy(); return; }
      const headers = filterHeaders(upstreamRes.headers);
      res.writeHead(upstreamRes.statusCode || 502, expressionSafeStatus(upstreamRes.statusMessage), headers);
      upstreamRes.pipe(res);
      upstreamRes.on('error', () => { if (!res.writableEnded) res.destroy(); });
      if (attempts > 1) {
        log(`recovered ${method} ${req.url} after ${attempts} attempts in ${Date.now() - startedAt}ms`);
      }
    });

    upstream.on('error', error => {
      if (settled) { upstream.destroy(); return; }
      settled = true;
      if (aborted) return;
      if (Date.now() < deadline && shouldRetry({ method, error })) {
        if (!announcedWait) {
          announcedWait = true;
          log(`waiting for upstream (${error.code || error.message}) ${method} ${req.url}`);
        }
        upstream.destroy();
        sleep(RETRY_DELAY_MS).then(() => { if (!aborted) attempt(); });
        return;
      }
      if (!res.headersSent) {
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'UPSTREAM_UNAVAILABLE', message: '服务暂时不可用，请稍后重试' }));
      } else if (!res.writableEnded) {
        res.destroy();
      }
      log(`failed ${method} ${req.url} (${error.code || error.message}) after ${attempts} attempts in ${Date.now() - startedAt}ms`);
    });

    if (body.length > 0) upstream.end(body);
    else upstream.end();
  };

  attempt();
});

// writeHead(statusCode, statusMessage, headers) 的 statusMessage 不能带换行等非法字符。
function expressionSafeStatus(message) {
  const text = String(message || '').replace(/[\r\n]/g, ' ').trim();
  return text || undefined;
}

server.on('upgrade', (req, socket) => {
  socket.destroy();
});

server.listen(LISTEN_PORT, '0.0.0.0', () => {
  log(`edge-proxy listening on :${LISTEN_PORT} -> http://${UPSTREAM_HOST}:${UPSTREAM_PORT} (retry budget ${RETRY_BUDGET_MS}ms)`);
});

function shutdown(signal) {
  log(`received ${signal}, shutting down`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
