'use strict';

/**
 * 静态资源缓存头（2026-12-14 加）
 * ============================================================================================
 * ★ 为什么值得单独写一个测试
 *   生产实测：所有静态资源都是 `Cache-Control: no-cache`，
 *   于是**每次打开页面都要重新下载全部 716 KB 脚本**（16 个文件）。
 *   跨境链路上这一下就是好几秒 —— 而且内容一个字都没变。
 *
 * ★ 为什么可以放心开长缓存
 *   index.html 里的静态资源引用已经带版本号 `?v=<assetVersion>`，
 *   而 assetVersion = Date.now().toString(36) —— 每次服务器启动都变。
 *   文件内容变了 ⇒ 进程重启了 ⇒ 版本号变了 ⇒ URL 变了 ⇒ 浏览器必然重新下载。
 *   URL 没变就说明文件没变，缓存命中是对的。
 *
 * ★ 但 HTML 页面**不能**长缓存
 *   about/privacy/login/connections 这些页面不带版本号，
 *   它们的内容会随部署变 —— 长缓存会让用户拿到旧页面引用旧脚本。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const SRC = path.join(__dirname, '..', 'src', 'standalone-server.js');

// ── 契约：源码里必须有的三件事 ──────────────────────────────────────
function testSourceContract() {
  const src = fs.readFileSync(SRC, 'utf8');

  assert.ok(
    /public, max-age=31536000, immutable/.test(src),
    '带版本号的静态资源必须设长缓存（immutable）—— 生产实测 no-cache 会让每次打开页面重下 716KB',
  );
  assert.ok(
    /req\.query\s*&&\s*req\.query\.v/.test(src),
    '长缓存必须**只**对带 ?v= 的请求生效 —— HTML 页面不带版本号，内容会随部署变',
  );
  assert.ok(
    /if \(!res\.getHeader\('Cache-Control'\)\)/.test(src),
    "express.static 的 setHeaders 不能覆盖中间件已设的头 —— 否则长缓存会被 no-cache 覆盖掉",
  );
  assert.ok(
    /assetVersion = Date\.now\(\)\.toString\(36\)/.test(src),
    'assetVersion 必须每次启动都变 —— 这是长缓存安全的前提（内容变了 URL 就会变）',
  );
}

// ── 真实启动一个 server，验证响应头 ────────────────────────────────
function testRealCacheHeaders() {
  const express = require('express');
  const app = express();

  // 与 standalone-server.js 相同的中间件顺序与逻辑
  app.use((req, res, next) => {
    const versioned = Boolean(req.query && req.query.v);
    const isAsset = /\.(js|css|png|jpe?g|gif|svg|ico|woff2?|ttf|map)$/i.test(req.path);
    if (versioned && isAsset) {
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
    next();
  });
  app.use(express.static(path.join(__dirname, '..', 'web'), {
    etag: true,
    maxAge: 0,
    index: 'index.html',
    setHeaders(res) {
      if (!res.getHeader('Cache-Control')) {
        res.set('Cache-Control', 'no-cache');
      }
    },
  }));

  const server = app.listen(0, '127.0.0.1', async () => {
    const port = server.address().port;
    const get = (p) => new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: p }, (res) => {
        res.resume();
        res.on('end', () => resolve(res));
      }).on('error', reject);
    });

    try {
      // ① 带版本号的脚本 → 长缓存
      const versioned = await get('/app.js?v=abc123');
      assert.strictEqual(versioned.statusCode, 200, '带版本的 app.js 必须能取到');
      assert.strictEqual(
        versioned.headers['cache-control'],
        'public, max-age=31536000, immutable',
        '带 ?v= 的静态资源必须给长缓存 —— 实测生产是 no-cache，每次开页面重下 716KB',
      );

      // ② 不带版本号的同一个脚本 → 仍然 no-cache（防止旧内容被长期缓存）
      const plain = await get('/app.js');
      assert.strictEqual(plain.statusCode, 200);
      assert.strictEqual(
        plain.headers['cache-control'],
        'no-cache',
        '不带 ?v= 的请求必须保持 no-cache —— 没有版本号就无法保证内容没变',
      );

      // ③ HTML 页面永远 no-cache
      const html = await get('/about.html');
      assert.ok(
        !/immutable/.test(String(html.headers['cache-control'])),
        'HTML 页面绝不能被长缓存 —— 它的内容会随部署变',
      );

      console.log('static asset cache headers: ok');
    } finally {
      server.close();
    }
  });
}

// ── 回归：HTML 里写死的旧 ?v= 也必须换成当前运行版本 ─────────────────
//   旧实现只识别「不带查询串」的 src/href，于是像
//   `/shop-content-ui-v1.js?v=20261218-all-fields` 这样的引用永远拿不到
//   assetVersion —— 浏览器按 immutable 缓存旧脚本一年，后端修好了页面
//   还是旧行为（内容页「未配置汇率」即由此复现）。
function testHardCodedVersionIsReplaced() {
  const { versionLocalAssets } = require('../src/standalone-server');
  const html = [
    '<link rel="stylesheet" href="/styles.css?v=20261218-all-fields">',
    '<script src="/shop-content-ui-v1.js?v=20261218-all-fields" defer></script>',
    '<script src="/app.js?v=old"></script>',
    '<script src="/plain.js"></script>',
    '<script src="https://cdn.example.com/x.js?v=1"></script>',
  ].join('\n');
  const out = versionLocalAssets(html, 'run42');
  assert.ok(out.includes('/styles.css?v=run42"'), '写死版本号的样式必须替换为运行版本');
  assert.ok(out.includes('/shop-content-ui-v1.js?v=run42"'), '写死版本号的脚本必须换成运行版本 —— 否则浏览器一年都拿旧 JS');
  assert.ok(out.includes('/app.js?v=run42"'));
  assert.ok(out.includes('/plain.js?v=run42"'));
  assert.ok(!out.includes('20261218-all-fields'), '旧版本号不能残留在 URL 中');
  assert.ok(!out.includes('?v=run42?v='), '不能拼出双重查询串');
  assert.ok(out.includes('https://cdn.example.com/x.js?v=1'), '外链资源不该被改写');
}
testHardCodedVersionIsReplaced();

testSourceContract();
testRealCacheHeaders();
