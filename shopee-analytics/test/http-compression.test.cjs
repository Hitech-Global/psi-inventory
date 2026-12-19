'use strict';

// 响应压缩中间件契约测试（2026-12-19）
// 背景：Cloudflare 回源那一段（cloudflared 隧道）此前拿的是未压缩的 1.36MB JS/CSS，
// 跨境上传要好几秒。app 出口按 Accept-Encoding 返回 br / gzip，隧道字节数降到约 1/4。

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');

const {
  createResponseCompression,
  pickEncoding,
  isCompressibleType,
} = require('../src/http-compression');

const SRC = path.join(__dirname, '..', 'src', 'standalone-server.js');

function request(port, reqPath, options = {}) {
  const method = options.method || 'GET';
  const headers = options.headers || {};
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error(`request timeout: ${reqPath}`)));
    req.end();
  });
}

function startServer(handler) {
  const middleware = createResponseCompression();
  const server = http.createServer((req, res) => {
    middleware(req, res, () => handler(req, res));
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ── 1. 编码协商（含 q 值）────────────────────────────────────────
function testPickEncoding() {
  assert.strictEqual(pickEncoding('gzip, deflate, br'), 'br', '同时支持 br 与 gzip 时优先 br');
  assert.strictEqual(pickEncoding('gzip'), 'gzip', '只支持 gzip 时返回 gzip');
  assert.strictEqual(pickEncoding('br;q=0.5, gzip'), 'gzip', 'gzip 权重更高时选 gzip');
  assert.strictEqual(pickEncoding('br;q=0, gzip'), 'gzip', 'br 明确 q=0 时不能选 br');
  assert.strictEqual(pickEncoding('br;q=0'), null, '全部 q=0 时不压缩');
  assert.strictEqual(pickEncoding(''), null, '没有 Accept-Encoding 时不压缩');
  assert.strictEqual(pickEncoding('deflate'), null, '只有不支持的编码时不压缩');
  assert.strictEqual(pickEncoding('*'), 'br', '* 表示接受任意编码，选 br');
}

// ── 2. 内容类型 ─────────────────────────────────────────────────
function testCompressibleTypes() {
  assert.strictEqual(isCompressibleType('application/javascript'), true);
  assert.strictEqual(isCompressibleType('text/html'), true);
  assert.strictEqual(isCompressibleType('application/json'), true);
  assert.strictEqual(isCompressibleType('text/css'), true);
  assert.strictEqual(isCompressibleType('text/event-stream'), false, 'SSE 不能压缩');
  assert.strictEqual(isCompressibleType('image/png'), false);
  assert.strictEqual(isCompressibleType('application/octet-stream'), false);
}

// ── 3. 真实 HTTP 行为 ───────────────────────────────────────────
async function testRealResponses() {
  const scriptBody = Buffer.from(
    Array.from({ length: 2500 }, (_, i) => `function handler_${i}() { return ${i}; }\n`).join(''),
  );
  const jsonBody = Buffer.from(JSON.stringify({
    items: Array.from({ length: 400 }, (_, i) => ({
      id: i,
      name: `店铺-${i}`,
      amount: i * 13.5,
      status: i % 2 === 0 ? 'active' : 'paused',
    })),
  }));
  assert.ok(scriptBody.length > 1024, '测试脚本应大于压缩阈值');

  const server = await startServer((req, res) => {
    if (req.url === '/script.js') {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Length', String(scriptBody.length));
      res.end(scriptBody);
      return;
    }
    if (req.url === '/api/data.json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Length', String(jsonBody.length));
      res.end(jsonBody);
      return;
    }
    if (req.url === '/small.json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Length', '11');
      res.end('{"ok":true}');
      return;
    }
    if (req.url === '/events') {
      res.setHeader('Content-Type', 'text/event-stream');
      res.write('data: one\n\n');
      res.end('data: two\n\n');
      return;
    }
    if (req.url === '/stream.js') {
      // 模拟 express.static / stream.pipe(res)：分块写入并尊重 drain 背压
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Content-Length', String(scriptBody.length));
      let offset = 0;
      const push = () => {
        while (offset < scriptBody.length) {
          const chunk = scriptBody.subarray(offset, offset + 16384);
          offset += chunk.length;
          if (!res.write(chunk)) {
            res.once('drain', push);
            return;
          }
        }
        res.end();
      };
      push();
      return;
    }
    if (req.url === '/preencoded') {
      const encoded = zlib.gzipSync(scriptBody);
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Content-Encoding', 'gzip');
      res.end(encoded);
      return;
    }
    if (req.url === '/no-transform') {
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Cache-Control', 'no-transform');
      res.end(scriptBody);
      return;
    }
    if (req.url === '/partial') {
      res.statusCode = 206;
      res.setHeader('Content-Type', 'application/javascript');
      res.setHeader('Content-Length', '11');
      res.end(scriptBody.subarray(0, 11));
      return;
    }
    if (req.url === '/not-modified') {
      res.statusCode = 304;
      res.end();
      return;
    }
    res.statusCode = 404;
    res.end('missing');
  });

  const port = server.address().port;
  try {
    // ① 浏览器同时接受 br/gzip → 返回 br，且保留业务头
    const brRes = await request(port, '/script.js', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
    assert.strictEqual(brRes.status, 200);
    assert.strictEqual(brRes.headers['content-encoding'], 'br', '支持 br 的客户端应收到 br');
    assert.ok(/accept-encoding/i.test(String(brRes.headers.vary)), '压缩响应必须带 Vary: Accept-Encoding');
    assert.strictEqual(
      brRes.headers['cache-control'],
      'public, max-age=31536000, immutable',
      '压缩不能丢掉静态资源长缓存头',
    );
    assert.strictEqual(brRes.headers['content-length'], undefined, '压缩后必须去掉原始 Content-Length');
    assert.ok(
      zlib.brotliDecompressSync(brRes.body).equals(scriptBody),
      'br 解压后内容必须与原文一致',
    );
    assert.ok(brRes.body.length < scriptBody.length / 2, 'br 压缩应显著减小体积');

    // ② 只接受 gzip → gzip
    const gzipRes = await request(port, '/script.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.strictEqual(gzipRes.headers['content-encoding'], 'gzip');
    assert.ok(zlib.gunzipSync(gzipRes.body).equals(scriptBody), 'gzip 解压后内容必须与原文一致');

    // ③ 不接受压缩 → 原样返回
    const plainRes = await request(port, '/script.js', { headers: {} });
    assert.strictEqual(plainRes.headers['content-encoding'], undefined, '客户端不支持时不能压缩');
    assert.strictEqual(plainRes.headers['content-length'], String(scriptBody.length));
    assert.ok(plainRes.body.equals(scriptBody));

    // ④ 大 JSON API 同样压缩
    const jsonRes = await request(port, '/api/data.json', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(jsonRes.headers['content-encoding'], 'br', '大 JSON 响应也应压缩');
    assert.ok(zlib.brotliDecompressSync(jsonRes.body).equals(jsonBody));

    // ⑤ 小响应不压缩
    const smallRes = await request(port, '/small.json', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(smallRes.headers['content-encoding'], undefined, '小于 1KB 的响应不压缩');
    assert.strictEqual(smallRes.body.toString('utf8'), '{"ok":true}');

    // ⑥ SSE 不能压缩（必须逐条即时下发）
    const sseRes = await request(port, '/events', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(sseRes.headers['content-encoding'], undefined, 'text/event-stream 绝不能被压缩');
    assert.strictEqual(sseRes.body.toString('utf8'), 'data: one\n\ndata: two\n\n');

    // ⑥b 分块写入 + drain 背压（express.static 的写文件方式）必须完整结束，不能挂起
    const streamRes = await request(port, '/stream.js', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(streamRes.status, 200);
    assert.strictEqual(streamRes.headers['content-encoding'], 'br');
    assert.ok(
      zlib.brotliDecompressSync(streamRes.body).equals(scriptBody),
      '流式写入的压缩响应必须完整且可解压（drain 背压不能把响应挂住）',
    );

    // ⑥c 客户端在下载中途断开（关页面/取消）不能把服务端打挂
    await new Promise(resolve => {
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/stream.js',
        headers: { 'Accept-Encoding': 'gzip, br' },
      }, res => {
        res.once('data', () => {
          req.destroy();
          resolve();
        });
        res.on('error', () => resolve());
      });
      req.on('error', () => resolve());
      req.setTimeout(3000, () => {
        req.destroy();
        resolve();
      });
      req.end();
    });
    await new Promise(resolve => setTimeout(resolve, 120));
    const afterAbort = await request(port, '/script.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.strictEqual(afterAbort.status, 200, '客户端中途断开后服务端必须继续正常响应');
    assert.ok(
      zlib.gunzipSync(afterAbort.body).equals(scriptBody),
      '断开后的新请求仍应返回完整的压缩响应',
    );

    // ⑦ 已经压缩过的上游响应不二次压缩
    const preRes = await request(port, '/preencoded', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(preRes.headers['content-encoding'], 'gzip', '已有 Content-Encoding 时应原样透传');
    assert.ok(zlib.gunzipSync(preRes.body).equals(scriptBody));

    // ⑧ no-transform 不压缩
    const ntRes = await request(port, '/no-transform', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(ntRes.headers['content-encoding'], undefined, 'Cache-Control: no-transform 时不能压缩');

    // ⑨ 206 Range 不压缩
    const partRes = await request(port, '/partial', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(partRes.status, 206);
    assert.strictEqual(partRes.headers['content-encoding'], undefined, '206 部分响应不能压缩');

    // ⑩ HEAD 不压缩；304 不带 encoding
    const headRes = await request(port, '/script.js', { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(headRes.headers['content-encoding'], undefined, 'HEAD 响应不压缩');
    const nmRes = await request(port, '/not-modified', { headers: { 'Accept-Encoding': 'gzip, br' } });
    assert.strictEqual(nmRes.status, 304);
    assert.strictEqual(nmRes.headers['content-encoding'], undefined);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

// ── 4. 接线契约：app 必须在静态资源与路由之前挂上压缩中间件 ────────
function testServerWiring() {
  const src = fs.readFileSync(SRC, 'utf8');
  assert.ok(
    /require\('\.\/http-compression'\)/.test(src),
    'standalone-server.js 必须引入 http-compression',
  );
  assert.ok(
    /app\.use\(createResponseCompression\(\)\)/.test(src),
    'standalone-server.js 必须在 app 上挂载 createResponseCompression()',
  );
  const compressionAt = src.indexOf('app.use(createResponseCompression())');
  const staticAt = src.indexOf('express.static(');
  assert.ok(compressionAt > 0 && staticAt > 0 && compressionAt < staticAt,
    '压缩中间件必须挂在 express.static 之前，否则静态 JS/CSS 不会被压缩');
}

async function main() {
  testPickEncoding();
  testCompressibleTypes();
  testServerWiring();
  await testRealResponses();
  console.log('http response compression: ok');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
